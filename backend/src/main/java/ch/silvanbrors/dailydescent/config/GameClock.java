package ch.silvanbrors.dailydescent.config;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.IsoFields;
import org.springframework.stereotype.Component;

/** Day and ISO week as the game sees them (Swiss time). */
@Component
public class GameClock {
    public static final ZoneId ZONE = ZoneId.of("Europe/Zurich");

    public LocalDate today() {
        return LocalDate.now(ZONE);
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
