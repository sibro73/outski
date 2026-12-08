package ch.silvanbrors.dailydescent.run;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.player.PlayerRepository;
import ch.silvanbrors.dailydescent.player.PlayerService;
import ch.silvanbrors.dailydescent.player.PlayerStats;
import ch.silvanbrors.dailydescent.quest.QuestService;
import ch.silvanbrors.dailydescent.quest.RunFacts;
import ch.silvanbrors.dailydescent.season.SeasonService;
import ch.silvanbrors.dailydescent.trace.TraceService;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Starting and submitting runs. The server cannot see the run itself, so it checks what it can: the run was started
 * here (server time), is submitted once by the same player, and time, distance, score and coins fit the time that
 * really passed and the limits in {@link AntiCheatProperties}. Rejected results are logged (WARN) with the reason;
 * the client only gets a generic answer.
 */
@Service
public class RunService {

    private static final Logger log = LoggerFactory.getLogger(RunService.class);
    /** What the client sees for every rejected run: no hint which check failed. */
    static final String REJECTED = "Run not accepted";

    private final PlayerService playerService;
    private final PlayerRepository players;
    private final DailyBestRepository daily;
    private final EndlessBestRepository endless;
    private final RunSessionRepository sessions;
    private final GameClock clock;
    private final AntiCheatProperties limits;
    private final TraceService traces;
    private final PlayerStats stats;
    private final QuestService quests;
    private final SeasonService seasons;

    public RunService(PlayerService playerService, PlayerRepository players, DailyBestRepository daily,
                      EndlessBestRepository endless, RunSessionRepository sessions, GameClock clock, AntiCheatProperties limits,
                      TraceService traces, PlayerStats stats, QuestService quests, SeasonService seasons) {
        this.playerService = playerService;
        this.players = players;
        this.daily = daily;
        this.endless = endless;
        this.sessions = sessions;
        this.clock = clock;
        this.limits = limits;
        this.traces = traces;
        this.stats = stats;
        this.quests = quests;
        this.seasons = seasons;
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public UUID start(String token, String mode, String key, int version) {
        if (version != RunRules.VERSION) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Outdated game version, please reload");
        }
        Player player = playerService.authenticate(token);
        if (player.isBanned()) {
            log.warn("Rejected start: player {} ({}) is banned", player.getId(), player.getName());
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Not allowed");
        }
        Instant now = clock.now();
        // today / this week; the previous one only shortly after it ended (a tab opened before midnight UTC)
        LocalDate today = clock.today(), graceDay = LocalDate.ofInstant(now.minus(limits.keyGrace()), GameClock.ZONE);
        boolean open = mode.equals("daily")
                ? key.equals(today.toString()) || key.equals(graceDay.toString())
                : key.equals(clock.week(today)) || key.equals(clock.week(graceDay));
        if (!open) {
            log.warn("Rejected start: player {} ({}): {} {} is not open", player.getId(), player.getName(), mode, key);
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, REJECTED);
        }
        // at most maxOpenRuns open runs: drop the oldest (a quick "again" while a result is still on its way keeps working)
        List<RunSession> openRuns = sessions.findOpen(player.getId());
        int drop = openRuns.size() - limits.maxOpenRuns() + 1;
        if (drop > 0) sessions.deleteAll(openRuns.subList(0, drop));
        UUID id = sessions.save(new RunSession(player, mode, key, now)).getId();
        stats.played(player.getId());
        return id;
    }

    // A rejected result still uses up its run, so the same run cannot be retried with other numbers.
    // All checks therefore happen before anything else is written.
    @Transactional(noRollbackFor = ResponseStatusException.class)
    public RunResult submitDaily(String token, RunRequest run) {
        Player player = playerService.authenticate(token);
        Check c = consume(player, "daily", run);
        checkDistanceAndCoins(c);
        if (run.value() != null) {
            long time = run.value();
            if (time < limits.dailyMinMs()) c.reject("time below the minimum of " + limits.dailyMinMs() + " ms");
            if (time > limits.dailyMaxMs()) c.reject("time above the maximum");
            if (time > run.durationMs() + limits.timeOverDurationMs()) c.reject("time longer than the run duration");
            if (run.distance() < RunRules.DAILY_FINISH_M - 5) c.reject("finish not reached");
        }
        List<QuestService.Done> done = quests.onRun(player, RunFacts.of("daily", run.value() != null, run.distance(), run.coins(), run.trace()));
        seasons.addXp(player.getId(), xpFor(run, done));
        creditCoins(player, run);
        if (run.value() == null) { // DNF: only coins count
            stats.died(player.getId());
            return new RunResult(null, null, null, player.getCoins(), done);
        }
        long time = run.value();
        LocalDate day = LocalDate.parse(c.session.getKey());
        DailyBest best = daily.findByPlayerAndDay(player, day).orElseGet(() -> new DailyBest(player, day, time));
        boolean improved = best.record(time, c.session.getStartedAt(), c.now, run.durationMs());
        daily.save(best);
        long rank = daily.countByDayAndPlayerBannedFalseAndBestTimeMsLessThan(day, best.getBestTimeMs()) + 1;
        traces.onResult(player, c.session, run, improved, rank);
        return new RunResult(best.getBestTimeMs(), rank, daily.countByDayAndPlayerBannedFalse(day), player.getCoins(), done);
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public RunResult submitEndless(String token, RunRequest run) {
        Player player = playerService.authenticate(token);
        Check c = consume(player, "endless", run);
        checkDistanceAndCoins(c);
        stats.died(player.getId()); // every endless run ends with a crash or the avalanche
        if (run.value() != null) {
            long score = run.value(), distance = run.distance();
            if (score < distance) c.reject("score below the distance");
            if (score > distance + distance * limits.endlessBonusPerM() + limits.endlessBonusSlack()) c.reject("bonus too high for the distance");
        }
        List<QuestService.Done> done = quests.onRun(player, RunFacts.of("endless", false, run.distance(), run.coins(), run.trace()));
        seasons.addXp(player.getId(), xpFor(run, done));
        creditCoins(player, run);
        if (run.value() == null) {
            return new RunResult(null, null, null, player.getCoins(), done);
        }
        String week = c.session.getKey();
        EndlessBest best = endless.findByPlayerAndWeek(player, week).orElseGet(() -> new EndlessBest(player, week));
        boolean improved = best.record(run.value(), run.distance(), c.session.getStartedAt(), c.now, run.durationMs());
        endless.save(best);
        long rank = endless.countByWeekAndPlayerBannedFalseAndBestScoreGreaterThan(week, best.getBestScore()) + 1;
        traces.onResult(player, c.session, run, improved, rank);
        return new RunResult(best.getBestScore(), rank, endless.countByWeekAndPlayerBannedFalse(week), player.getCoins(), done);
    }

    @Scheduled(fixedRate = 1, timeUnit = TimeUnit.HOURS)
    @Transactional
    public void purgeExpiredSessions() {
        sessions.deleteStartedBefore(clock.now().minus(limits.sessionTtl()));
    }

    /** A submitted run being checked: a rejection is logged with all numbers and answered with a generic 422. */
    private static final class Check {
        final Player player;
        final String mode;
        final RunRequest run;
        final RunSession session;
        final Instant now;
        final long elapsedMs;

        Check(Player player, String mode, RunRequest run, RunSession session, Instant now) {
            this.player = player;
            this.mode = mode;
            this.run = run;
            this.session = session;
            this.now = now;
            this.elapsedMs = session == null ? -1 : Duration.between(session.getStartedAt(), now).toMillis();
        }

        void reject(String reason) {
            log.warn("Rejected {} run {} of player {} ({}): {} [value={}, distance={}, coins={}, durationMs={}, elapsedMs={}]",
                    mode, run.runId(), player.getId(), player.getName(), reason, run.value(), run.distance(), run.coins(),
                    run.durationMs(), elapsedMs);
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, REJECTED);
        }
    }

    /** Uses up the run session and checks the claimed duration against the server time since its start. */
    private Check consume(Player player, String mode, RunRequest run) {
        Instant now = clock.now();
        RunSession session = sessions.findById(run.runId()).orElse(null);
        Check c = new Check(player, mode, run, session, now);
        if (player.isBanned()) c.reject("player is banned");
        if (session == null) c.reject("unknown or expired run");
        if (!session.getPlayer().getId().equals(player.getId())) c.reject("run belongs to player " + session.getPlayer().getId());
        if (!session.getMode().equals(mode)) c.reject("run was started as " + session.getMode());
        if (sessions.finish(session.getId(), now) == 0) c.reject("run already submitted");
        if (c.elapsedMs > limits.sessionTtl().toMillis()) c.reject("run expired");
        if (run.durationMs() > c.elapsedMs + limits.clockSlackMs()) c.reject("duration longer than the time since the start");
        if (c.elapsedMs - run.durationMs() > limits.maxIdleMs()) c.reject("duration far shorter than the time since the start");
        return c;
    }

    /** Applies to every result, also a DNF: otherwise coins could be farmed with made-up distances. */
    private void checkDistanceAndCoins(Check c) {
        RunRequest run = c.run;
        long maxDistance = (long) (run.durationMs() / 1000.0 * RunRules.MAX_SPEED * limits.speedFactor()) + limits.distanceSlackM();
        if (run.distance() > maxDistance) c.reject("too far for the run duration (max " + maxDistance + " m)");
        if (run.coins() > (long) (run.distance() * limits.coinsPerM()) + limits.coinsSlack()) c.reject("too many coins for the distance");
    }

    /** Season XP of a run: 10, plus 1 per 100 m (up to 20), plus 50 per quest it finished. */
    static int xpFor(RunRequest run, List<QuestService.Done> done) {
        return 10 + (int) Math.min(20, run.distance() / 100) + 50 * (int) done.stream().filter(d -> !d.id().equals("bonus")).count();
    }

    private void creditCoins(Player player, RunRequest run) {
        player.addCoins(run.coins());
        players.save(player);
    }
}
