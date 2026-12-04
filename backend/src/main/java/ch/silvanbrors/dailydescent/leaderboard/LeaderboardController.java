package ch.silvanbrors.dailydescent.leaderboard;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.run.DailyBestRepository;
import ch.silvanbrors.dailydescent.run.EndlessBestRepository;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/leaderboard")
public class LeaderboardController {

    private static final int LIMIT = 100;

    private final DailyBestRepository daily;
    private final EndlessBestRepository endless;
    private final GameClock clock;

    public LeaderboardController(DailyBestRepository daily, EndlessBestRepository endless, GameClock clock) {
        this.daily = daily;
        this.endless = endless;
        this.clock = clock;
    }

    /** Best times on a daily mountain, fastest first. key = YYYY-MM-DD, default today. */
    @GetMapping("/daily")
    @Transactional(readOnly = true)
    public List<Entry> daily(@RequestParam(required = false) String key) {
        LocalDate day;
        try {
            day = key == null ? clock.today() : LocalDate.parse(key);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid date");
        }
        return daily.findByDayAndPlayerBannedFalseOrderByBestTimeMsAsc(day, PageRequest.of(0, LIMIT)).stream()
                .map(b -> new Entry(b.getPlayer().getId(), b.getPlayer().getName(), b.getBestTimeMs()))
                .toList();
    }

    /** Best endless scores of an ISO week, highest first. key = YYYY-Www, default this week. */
    @GetMapping("/endless")
    @Transactional(readOnly = true)
    public List<Entry> endless(@RequestParam(required = false) String key) {
        String week = key == null ? clock.currentWeek() : key;
        return endless.findByWeekAndPlayerBannedFalseOrderByBestScoreDesc(week, PageRequest.of(0, LIMIT)).stream()
                .map(b -> new Entry(b.getPlayer().getId(), b.getPlayer().getName(), b.getBestScore()))
                .toList();
    }

    public record Entry(UUID playerId, String name, long value) {
    }
}
