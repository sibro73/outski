package ch.silvanbrors.dailydescent.player;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * On startup: players whose name the current filter does not allow (names from before a stricter blocked-names.txt)
 * get a neutral name, "Skier" plus four digits from their id. Results, coins and items stay; the player can pick a
 * new name in the settings.
 */
@Component
public class NameCleanup implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(NameCleanup.class);

    private final JdbcTemplate jdbc;
    private final NameFilter filter = NameFilter.load();

    public NameCleanup(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        int renamed = cleanUp();
        if (renamed > 0) log.info("Renamed {} player(s) whose name is not allowed", renamed);
    }

    /** Renames every player with a name that is not allowed; returns how many. */
    int cleanUp() {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT id, name FROM players");
        int n = 0;
        for (Map<String, Object> r : rows) {
            String name = (String) r.get("name"); // column names are case-insensitive in these maps
            if (filter.allowed(name)) continue;
            UUID id = (UUID) r.get("id");
            String fresh = neutralName(id);
            jdbc.update("UPDATE players SET name = ? WHERE id = ?", fresh, id);
            log.info("Player {}: name \"{}\" not allowed, now \"{}\"", id, name, fresh);
            n++;
        }
        return n;
    }

    static String neutralName(UUID id) {
        return "Skier" + String.format("%04d", Math.floorMod(id.hashCode(), 10000));
    }
}
