package ch.silvanbrors.dailydescent.admin;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Data-protection requests: find a player, export everything stored about them (access / portability) and delete them
 * with all their results (erasure). Protected by the ADMIN_TOKEN environment variable, sent as header X-Admin-Token;
 * without ADMIN_TOKEN the endpoints answer 404. Usage: see backend/README.md.
 */
@RestController
@RequestMapping("/api/admin/players")
public class AdminController {

    static final String TOKEN_HEADER = "X-Admin-Token";
    /** Tables holding rows of a player (column player_id). Add new ones here, e.g. run traces, so deletion stays complete. */
    static final List<String> PLAYER_TABLES = List.of("run_sessions", "daily_best", "endless_best");

    private final JdbcTemplate jdbc;
    private final byte[] adminToken;

    public AdminController(JdbcTemplate jdbc, @Value("${dd.admin.token:}") String adminToken) {
        this.jdbc = jdbc;
        this.adminToken = adminToken.getBytes(StandardCharsets.UTF_8);
    }

    /** Players with this nickname (case-insensitive), as several can share one. */
    @GetMapping
    @Transactional(readOnly = true)
    public List<Map<String, Object>> find(@RequestHeader(value = TOKEN_HEADER, required = false) String token,
                                          @RequestParam String name) {
        check(token);
        return rows("SELECT p.id, p.name, p.coins, p.created_at, "
                + "(SELECT COUNT(*) FROM daily_best d WHERE d.player_id = p.id) AS daily_results, "
                + "(SELECT COUNT(*) FROM endless_best e WHERE e.player_id = p.id) AS endless_results "
                + "FROM players p WHERE LOWER(p.name) = LOWER(?) ORDER BY p.created_at", name.trim());
    }

    /** Everything stored about the player (the token hash is left out: it is a secret, not information about the person). */
    @GetMapping("/{id}")
    @Transactional(readOnly = true)
    public Map<String, Object> export(@RequestHeader(value = TOKEN_HEADER, required = false) String token, @PathVariable UUID id) {
        check(token);
        List<Map<String, Object>> player = rows(
                "SELECT id, name, coins, owned, loadout, created_at FROM players WHERE id = ?", id);
        if (player.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown player");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("player", player.get(0));
        for (String table : PLAYER_TABLES) {
            out.put(table, rows("SELECT * FROM " + table + " WHERE player_id = ?", id));
        }
        return out;
    }

    /** Deletes the player with all results and open runs. Returns the number of deleted rows per table. */
    @DeleteMapping("/{id}")
    @Transactional
    public Map<String, Integer> delete(@RequestHeader(value = TOKEN_HEADER, required = false) String token, @PathVariable UUID id) {
        check(token);
        Map<String, Integer> deleted = new LinkedHashMap<>();
        for (String table : PLAYER_TABLES) {
            deleted.put(table, jdbc.update("DELETE FROM " + table + " WHERE player_id = ?", id));
        }
        int players = jdbc.update("DELETE FROM players WHERE id = ?", id);
        if (players == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown player");
        deleted.put("players", players);
        return deleted;
    }

    /** Rows with lower-case column names, the same on H2 (upper case) and Postgres. */
    private List<Map<String, Object>> rows(String sql, Object... args) {
        return jdbc.queryForList(sql, args).stream().map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            r.forEach((k, v) -> m.put(k.toLowerCase(Locale.ROOT), v));
            return m;
        }).toList();
    }

    private void check(String token) {
        if (adminToken.length == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        if (token == null || !MessageDigest.isEqual(adminToken, token.getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Wrong admin token");
        }
    }
}
