package ch.silvanbrors.dailydescent.config;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.temporal.IsoFields;
import org.springframework.stereotype.Component;

/** Day and ISO week as the game sees them: UTC, the same for every player worldwide. */
@Component
public class GameClock {
    public static final ZoneId ZONE = ZoneOffset.UTC;

    public Instant now() {
        return Instant.now();
    }

    public LocalDate today() {
        return LocalDate.ofInstant(now(), ZONE);
    }

    public String week(LocalDate day) {
        int w = day.get(IsoFields.WEEK_OF_WEEK_BASED_YEAR);
        int y = day.get(IsoFields.WEEK_BASED_YEAR);
        return String.format("%d-W%02d", y, w);
    }

    public String currentWeek() {
        return week(today());
    }
}
