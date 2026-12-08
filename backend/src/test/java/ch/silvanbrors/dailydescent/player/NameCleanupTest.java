package ch.silvanbrors.dailydescent.player;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:names;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false"})
class NameCleanupTest {

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    NameCleanup cleanup;

    @Test
    void renamesOnlyNamesThatAreNotAllowed() {
        UUID bad = insert("Huren Sohn", 120), good = insert("Lukas Hitz", 30);

        assertEquals(1, cleanup.cleanUp());

        assertEquals(NameCleanup.neutralName(bad), name(bad));
        assertEquals("Lukas Hitz", name(good));
        assertEquals(120L, jdbc.queryForObject("SELECT coins FROM players WHERE id = ?", Long.class, bad)); // keeps the rest
        assertEquals(0, cleanup.cleanUp()); // nothing left on the next start
    }

    private UUID insert(String name, long coins) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO players (id, name, token_hash, coins, created_at, owned, loadout, banned) "
                + "VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, '', '', FALSE)", id, name, id.toString().replace("-", ""), coins);
        return id;
    }

    private String name(UUID id) {
        return jdbc.queryForObject("SELECT name FROM players WHERE id = ?", String.class, id);
    }
}
