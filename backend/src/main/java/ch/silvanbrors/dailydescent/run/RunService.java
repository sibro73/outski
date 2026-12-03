package ch.silvanbrors.dailydescent.run;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.player.PlayerRepository;
import ch.silvanbrors.dailydescent.player.PlayerService;
import ch.silvanbrors.dailydescent.trace.TraceService;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class RunService {

    /** A run must be submitted within this time after its start. */
    static final Duration SESSION_TTL = Duration.ofHours(2);
    /** Allowed difference between the client's run duration and the server's wall clock (network latency of /start). */
    static final long CLOCK_SLACK_MS = 3_000;

    private final PlayerService playerService;
    private final PlayerRepository players;
    private final DailyBestRepository daily;
    private final EndlessBestRepository endless;
    private final RunSessionRepository sessions;
    private final GameClock clock;
    private final TraceService traces;

    public RunService(PlayerService playerService, PlayerRepository players, DailyBestRepository daily,
                      EndlessBestRepository endless, RunSessionRepository sessions, GameClock clock, TraceService traces) {
        this.playerService = playerService;
        this.players = players;
        this.daily = daily;
        this.endless = endless;
        this.sessions = sessions;
        this.clock = clock;
        this.traces = traces;
    }

    @Transactional
    public UUID start(String token, String mode, String key, int version) {
        if (version != RunRules.VERSION) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Outdated game version, please reload");
        }
        Player player = playerService.authenticate(token);
        LocalDate today = clock.today();
        if (mode.equals("daily")) {
            LocalDate day = parseDay(key);
            if (!day.equals(today) && !day.equals(today.minusDays(1))) {
                throw invalid("This mountain is closed");
            }
        } else if (!key.equals(clock.week(today)) && !key.equals(clock.week(today.minusDays(1)))) {
            throw invalid("This week is over");
        }
        return sessions.save(new RunSession(player, mode, key, clock.now())).getId();
    }

    // A rejected result still uses up its run, so the same run cannot be retried with other numbers.
    // All checks therefore happen before anything else is written.
    @Transactional(noRollbackFor = ResponseStatusException.class)
    public RunResult submitDaily(String token, RunRequest run) {
        Player player = playerService.authenticate(token);
        RunSession session = consume(player, "daily", run);
        checkDistanceAndCoins(run);
        if (run.value() != null) {
            long time = run.value();
            if (time < RunRules.DAILY_MIN_MS || time > RunRules.DAILY_MAX_MS) throw invalid("Implausible time");
            if (run.durationMs() + 1_000 < time) throw invalid("Run duration does not match the time");
            if (run.distance() < RunRules.DAILY_FINISH_M - 5) throw invalid("Finish not reached");
        }
        creditCoins(player, run);
        if (run.value() == null) { // DNF: only coins count
            return new RunResult(null, null, null, player.getCoins());
        }
        long time = run.value();
        LocalDate day = LocalDate.parse(session.getKey());
        DailyBest best = daily.findByPlayerAndDay(player, day).orElseGet(() -> new DailyBest(player, day, time));
        boolean improved = best.record(time);
        daily.save(best);
        long rank = daily.countByDayAndBestTimeMsLessThan(day, best.getBestTimeMs()) + 1;
        traces.onResult(player, session, run, improved, rank);
        return new RunResult(best.getBestTimeMs(), rank, daily.countByDay(day), player.getCoins());
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public RunResult submitEndless(String token, RunRequest run) {
        Player player = playerService.authenticate(token);
        RunSession session = consume(player, "endless", run);
        checkDistanceAndCoins(run);
        if (run.value() != null) {
            long score = run.value(), distance = run.distance();
            if (score < distance || score > distance + distance * RunRules.MAX_BONUS_PER_M + RunRules.BONUS_SLACK) {
                throw invalid("Implausible score");
            }
        }
        creditCoins(player, run);
        if (run.value() == null) {
            return new RunResult(null, null, null, player.getCoins());
        }
        String week = session.getKey();
        EndlessBest best = endless.findByPlayerAndWeek(player, week).orElseGet(() -> new EndlessBest(player, week));
        boolean improved = best.record(run.value(), run.distance());
        endless.save(best);
        long rank = endless.countByWeekAndBestScoreGreaterThan(week, best.getBestScore()) + 1;
        traces.onResult(player, session, run, improved, rank);
        return new RunResult(best.getBestScore(), rank, endless.countByWeek(week), player.getCoins());
    }

    @Scheduled(fixedRate = 1, timeUnit = TimeUnit.HOURS)
    @Transactional
    public void purgeExpiredSessions() {
        sessions.deleteStartedBefore(clock.now().minus(SESSION_TTL));
    }

    /** Uses up the run session and checks the claimed duration against the time since its start. */
    private RunSession consume(Player player, String mode, RunRequest run) {
        RunSession session = sessions.findById(run.runId())
                .filter(s -> s.getPlayer().getId().equals(player.getId()) && s.getMode().equals(mode))
                .orElseThrow(() -> invalid("Unknown run"));
        if (sessions.consume(session.getId()) == 0) throw invalid("Run already submitted");
        long elapsed = Duration.between(session.getStartedAt(), clock.now()).toMillis();
        if (elapsed > SESSION_TTL.toMillis()) throw invalid("Run expired");
        if (run.durationMs() > elapsed + CLOCK_SLACK_MS) throw invalid("Run is longer than the time since its start");
        return session;
    }

    /** Applies to every result, also a DNF: otherwise coins could be farmed with made-up distances. */
    private static void checkDistanceAndCoins(RunRequest run) {
        // steep sections (+15%) and boosts go above the top speed for a while, so allow 20% on average
        long maxDistance = (long) (run.durationMs() / 1000.0 * RunRules.MAX_SPEED * 1.2) + 50;
        if (run.distance() > maxDistance) throw invalid("Too fast for the run duration");
        if (run.coins() > RunRules.maxCoins(run.distance())) throw invalid("Too many coins");
    }

    private void creditCoins(Player player, RunRequest run) {
        player.addCoins(run.coins());
        players.save(player);
    }

    private static LocalDate parseDay(String key) {
        try {
            return LocalDate.parse(key);
        } catch (DateTimeParseException e) {
            throw invalid("Invalid date");
        }
    }

    private static ResponseStatusException invalid(String reason) {
        return new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, reason);
    }
}
