package ch.silvanbrors.dailydescent.run;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.player.PlayerRepository;
import ch.silvanbrors.dailydescent.player.PlayerService;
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

    public RunService(PlayerService playerService, PlayerRepository players, DailyBestRepository daily,
                      EndlessBestRepository endless, RunSessionRepository sessions, GameClock clock, AntiCheatProperties limits,
                      TraceService traces) {
        this.playerService = playerService;
        this.players = players;
        this.daily = daily;
        this.endless = endless;
        this.sessions = sessions;
        this.clock = clock;
        this.limits = limits;
        this.traces = traces;
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public UUID start(String token, String mode, String key, int version, boolean automated) {
        if (version != RunRules.VERSION) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Outdated game version, please reload");
        }
        Player player = playerService.authenticate(token);
        if (player.isBanned()) {
            log.warn("Rejected start: player {} ({}) is banned", player.getId(), player.getName());
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Not allowed");
        }
        if (automated) {
            log.warn("Rejected start: player {} ({}) plays in a remote-controlled browser (navigator.webdriver)", player.getId(), player.getName());
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, REJECTED);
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
        if (mode.equals("daily") && countedRuns(player, mode, key) >= limits.maxDailyRuns()) {
            log.warn("Rejected start: player {} ({}) already rode {} daily runs on {}", player.getId(), player.getName(), limits.maxDailyRuns(), key);
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "That's all runs for today, come back tomorrow");
        }
        // at most maxOpenRuns open runs: drop the oldest (a quick "again" while a result is still on its way keeps working)
        List<RunSession> openRuns = sessions.findOpen(player.getId());
        int drop = openRuns.size() - limits.maxOpenRuns() + 1;
        if (drop > 0) sessions.drop(openRuns.subList(0, drop).stream().map(RunSession::getId).toList());
        return sessions.save(new RunSession(player, mode, key, now)).getId();
    }

    /** Submitted runs that lasted at least countedRunMs: restarting after an early crash is free. */
    private long countedRuns(Player player, String mode, String key) {
        return sessions.findFinished(player.getId(), mode, key).stream()
                .filter(s -> Duration.between(s.getStartedAt(), s.getFinishedAt()).toMillis() >= limits.countedRunMs())
                .count();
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
        creditCoins(player, run);
        if (run.value() == null) { // DNF: only coins count
            return new RunResult(null, null, null, player.getCoins());
        }
        long time = run.value();
        LocalDate day = LocalDate.parse(c.session.getKey());
        DailyBest best = daily.findByPlayerAndDay(player, day).orElseGet(() -> new DailyBest(player, day, time));
        boolean improved = best.record(time, c.session.getStartedAt(), c.now, run.durationMs());
        daily.save(best);
        long rank = daily.countByDayAndPlayerBannedFalseAndBestTimeMsLessThan(day, best.getBestTimeMs()) + 1;
        traces.onResult(player, c.session, run, improved, rank);
        return new RunResult(best.getBestTimeMs(), rank, daily.countByDayAndPlayerBannedFalse(day), player.getCoins());
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public RunResult submitEndless(String token, RunRequest run) {
        Player player = playerService.authenticate(token);
        Check c = consume(player, "endless", run);
        checkDistanceAndCoins(c);
        if (run.value() != null) {
            long score = run.value(), distance = run.distance();
            if (score < distance) c.reject("score below the distance");
            if (score > distance + distance * limits.endlessBonusPerM() + limits.endlessBonusSlack()) c.reject("bonus too high for the distance");
        }
        creditCoins(player, run);
        if (run.value() == null) {
            return new RunResult(null, null, null, player.getCoins());
        }
        String week = c.session.getKey();
        EndlessBest best = endless.findByPlayerAndWeek(player, week).orElseGet(() -> new EndlessBest(player, week));
        boolean improved = best.record(run.value(), run.distance(), c.session.getStartedAt(), c.now, run.durationMs());
        endless.save(best);
        long rank = endless.countByWeekAndPlayerBannedFalseAndBestScoreGreaterThan(week, best.getBestScore()) + 1;
        traces.onResult(player, c.session, run, improved, rank);
        return new RunResult(best.getBestScore(), rank, endless.countByWeekAndPlayerBannedFalse(week), player.getCoins());
    }

    @Scheduled(fixedRate = 1, timeUnit = TimeUnit.HOURS)
    @Transactional
    public void purgeExpiredSessions() {
        // kept for the daily start limit while their day can still be played (a day + the grace after midnight)
        Duration keep = Duration.ofHours(24).plus(limits.keyGrace()).plusHours(1);
        sessions.deleteStartedBefore(clock.now().minus(keep.compareTo(limits.sessionTtl()) > 0 ? keep : limits.sessionTtl()));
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
        if (run.analog() > 0) c.reject(run.analog() + " ticks with analog steering (keys and touch only give -1, 0, 1: a script steered)");
        return c;
    }

    /** Applies to every result, also a DNF: otherwise coins could be farmed with made-up distances. */
    private void checkDistanceAndCoins(Check c) {
        RunRequest run = c.run;
        long maxDistance = (long) (run.durationMs() / 1000.0 * RunRules.MAX_SPEED * limits.speedFactor()) + limits.distanceSlackM();
        if (run.distance() > maxDistance) c.reject("too far for the run duration (max " + maxDistance + " m)");
        if (run.coins() > (long) (run.distance() * limits.coinsPerM()) + limits.coinsSlack()) c.reject("too many coins for the distance");
    }

    private void creditCoins(Player player, RunRequest run) {
        player.addCoins(run.coins());
        players.save(player);
    }
}
