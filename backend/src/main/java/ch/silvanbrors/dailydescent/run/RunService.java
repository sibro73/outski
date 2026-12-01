package ch.silvanbrors.dailydescent.run;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.player.PlayerRepository;
import ch.silvanbrors.dailydescent.player.PlayerService;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class RunService {

    private final PlayerService playerService;
    private final PlayerRepository players;
    private final DailyBestRepository daily;
    private final EndlessBestRepository endless;
    private final GameClock clock;

    public RunService(PlayerService playerService, PlayerRepository players, DailyBestRepository daily,
                      EndlessBestRepository endless, GameClock clock) {
        this.playerService = playerService;
        this.players = players;
        this.daily = daily;
        this.endless = endless;
        this.clock = clock;
    }

    @Transactional
    public RunResult submitDaily(String token, RunRequest run) {
        Player player = playerService.authenticate(token);
        LocalDate day = parseDay(run.key());
        LocalDate today = clock.today();
        if (!day.equals(today) && !day.equals(today.minusDays(1))) {
            throw invalid("This mountain is closed");
        }
        creditCoins(player, run);
        if (run.value() == null) { // DNF: only coins count
            return new RunResult(null, null, null, player.getCoins());
        }
        long time = run.value();
        if (time < RunRules.DAILY_MIN_MS || time > RunRules.DAILY_MAX_MS) throw invalid("Implausible time");
        if (run.durationMs() + 1_000 < time) throw invalid("Run duration does not match the time");
        if (run.distance() < RunRules.DAILY_FINISH_M - 5) throw invalid("Finish not reached");

        DailyBest best = daily.findByPlayerAndDay(player, day).orElseGet(() -> new DailyBest(player, day, time));
        best.record(time);
        daily.save(best);
        long rank = daily.countByDayAndBestTimeMsLessThan(day, best.getBestTimeMs()) + 1;
        return new RunResult(best.getBestTimeMs(), rank, daily.countByDay(day), player.getCoins());
    }

    @Transactional
    public RunResult submitEndless(String token, RunRequest run) {
        Player player = playerService.authenticate(token);
        String week = run.key();
        LocalDate today = clock.today();
        if (!week.equals(clock.week(today)) && !week.equals(clock.week(today.minusDays(1)))) {
            throw invalid("This week is over");
        }
        creditCoins(player, run);
        if (run.value() == null) {
            return new RunResult(null, null, null, player.getCoins());
        }
        long score = run.value(), distance = run.distance();
        long maxDistance = (long) (run.durationMs() / 1000.0 * RunRules.MAX_SPEED) + 50;
        if (distance > maxDistance) throw invalid("Too fast for the run duration");
        if (score < distance || score > distance + distance * RunRules.MAX_BONUS_PER_M + 1_000) {
            throw invalid("Implausible score");
        }

        EndlessBest best = endless.findByPlayerAndWeek(player, week).orElseGet(() -> new EndlessBest(player, week));
        best.record(score, distance);
        endless.save(best);
        long rank = endless.countByWeekAndBestScoreGreaterThan(week, best.getBestScore()) + 1;
        return new RunResult(best.getBestScore(), rank, endless.countByWeek(week), player.getCoins());
    }

    private void creditCoins(Player player, RunRequest run) {
        if (run.coins() > RunRules.maxCoins(run.distance())) throw invalid("Too many coins");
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
