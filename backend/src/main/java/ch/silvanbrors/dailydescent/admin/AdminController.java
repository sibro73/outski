package ch.silvanbrors.dailydescent.admin;

import ch.silvanbrors.dailydescent.config.GameClock;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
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
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Admin endpoints, protected by the ADMIN_TOKEN environment variable (sent as header X-Admin-Token; without ADMIN_TOKEN
 * they answer 404). Usage: see backend/README.md.
 * <ul>
 *   <li>Data-protection requests: find a player, export everything stored about them, delete them with all results.</li>
 *   <li>Cheating: leaderboard with details of each best run, delete single results, ban / unban players
 *       (banned players are hidden from the leaderboards and cannot start runs).</li>
 * </ul>
 */
@RestController
@RequestMapping("/api/admin")
public class AdminController {

    static final String TOKEN_HEADER = "X-Admin-Token";
    /** Tables holding rows of a player (column player_id). Add new ones here, e.g. run traces, so deletion stays complete. */
    static final List<String> PLAYER_TABLES = List.of("run_sessions", "daily_best", "endless_best", "run_trace", "room_weeks", "daily_quests", "season_progress", "login_links", "player_devices");

    private final JdbcTemplate jdbc;
    private final GameClock clock;
    private final byte[] adminToken;

    public AdminController(JdbcTemplate jdbc, GameClock clock, @Value("${dd.admin.token:}") String adminToken) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.adminToken = adminToken.getBytes(StandardCharsets.UTF_8);
    }

    /** Players with this nickname (case-insensitive), as several can share one. */
    @GetMapping("/players")
    @Transactional(readOnly = true)
    public List<Map<String, Object>> find(@RequestHeader(value = TOKEN_HEADER, required = false) String token,
                                          @RequestParam String name) {
        check(token);
        return rows("SELECT p.id, p.name, p.banned, p.coins, p.created_at, "
                + "(SELECT COUNT(*) FROM daily_best d WHERE d.player_id = p.id) AS daily_results, "
                + "(SELECT COUNT(*) FROM endless_best e WHERE e.player_id = p.id) AS endless_results "
                + "FROM players p WHERE LOWER(p.name) = LOWER(?) OR p.email = LOWER(?) ORDER BY p.created_at", name.trim(), name.trim()); // a request may name the email
    }

    /** Everything stored about the player (the token hash is left out: it is a secret, not information about the person). */
    @GetMapping("/players/{id}")
    @Transactional(readOnly = true)
    public Map<String, Object> export(@RequestHeader(value = TOKEN_HEADER, required = false) String token, @PathVariable UUID id) {
        check(token);
        List<Map<String, Object>> player = rows(
                "SELECT id, name, email, banned, coins, owned, loadout, created_at FROM players WHERE id = ?", id);
        if (player.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown player");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("player", player.get(0));
        for (String table : PLAYER_TABLES) {
            out.put(table, rows("SELECT * FROM " + table + " WHERE player_id = ?", id));
        }
        out.put("friendships", rows("SELECT * FROM friendships WHERE requester_id = ? OR addressee_id = ?", id, id));
        return out;
    }

    /** Deletes the player with all results and open runs. Returns the number of deleted rows per table. */
    @DeleteMapping("/players/{id}")
    @Transactional
    public Map<String, Integer> delete(@RequestHeader(value = TOKEN_HEADER, required = false) String token, @PathVariable UUID id) {
        check(token);
        Map<String, Integer> deleted = new LinkedHashMap<>();
        for (String table : PLAYER_TABLES) {
            deleted.put(table, jdbc.update("DELETE FROM " + table + " WHERE player_id = ?", id));
        }
        deleted.put("friendships", jdbc.update("DELETE FROM friendships WHERE requester_id = ? OR addressee_id = ?", id, id));
        int players = jdbc.update("DELETE FROM players WHERE id = ?", id);
        if (players == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown player");
        deleted.put("players", players);
        return deleted;
    }

    /**
     * Leaderboard of a day (daily, key YYYY-MM-DD, default today) or ISO week (endless, key YYYY-Www, default this
     * week), banned players included and marked, with the details of each best run: when it was started and submitted
     * (server time), its reported duration, attempts, when the player was created. entry_id is for deleting a result.
     */
    @GetMapping("/leaderboard/{mode}")
    @Transactional(readOnly = true)
    public List<Map<String, Object>> leaderboard(@RequestHeader(value = TOKEN_HEADER, required = false) String token,
                                                 @PathVariable String mode, @RequestParam(required = false) String key,
                                                 @RequestParam(defaultValue = "30") int limit) {
        check(token);
        int n = Math.max(1, Math.min(limit, 500));
        List<Map<String, Object>> list = switch (mode) {
            case "daily" -> rows("SELECT d.id AS entry_id, d.best_time_ms AS time_ms, d.attempts, d.best_started_at, d.best_finished_at, "
                    + "d.best_duration_ms, d.updated_at AS last_attempt_at, p.id AS player_id, p.name, p.banned, p.created_at AS player_created_at "
                    + "FROM daily_best d JOIN players p ON p.id = d.player_id WHERE d.race_day = ? ORDER BY d.best_time_ms LIMIT ?",
                    day(key), n);
            case "endless" -> rows("SELECT e.id AS entry_id, e.best_score AS score, e.best_distance AS distance, e.attempts, e.best_started_at, "
                    + "e.best_finished_at, e.best_duration_ms, e.updated_at AS last_attempt_at, p.id AS player_id, p.name, p.banned, "
                    + "p.created_at AS player_created_at FROM endless_best e JOIN players p ON p.id = e.player_id WHERE e.week = ? "
                    + "ORDER BY e.best_score DESC LIMIT ?", key == null ? clock.currentWeek() : key, n);
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown mode");
        };
        for (int i = 0; i < list.size(); i++) list.get(i).put("position", i + 1);
        return list;
    }

    /** Deletes one result (entry_id from the admin leaderboard); the player keeps the rest. */
    @DeleteMapping("/scores/{mode}/{entryId}")
    @Transactional
    public Map<String, Object> deleteScore(@RequestHeader(value = TOKEN_HEADER, required = false) String token,
                                           @PathVariable String mode, @PathVariable long entryId) {
        check(token);
        String table = switch (mode) {
            case "daily" -> "daily_best";
            case "endless" -> "endless_best";
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown mode");
        };
        if (jdbc.update("DELETE FROM " + table + " WHERE id = ?", entryId) == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown entry");
        }
        return Map.of("deleted", entryId);
    }

    /** Bans a player: hidden from all leaderboards, cannot start runs, open runs are dropped. Results are kept (unban restores them). */
    @PutMapping("/players/{id}/ban")
    @Transactional
    public Map<String, Object> ban(@RequestHeader(value = TOKEN_HEADER, required = false) String token, @PathVariable UUID id) {
        check(token);
        setBanned(id, true);
        jdbc.update("DELETE FROM run_sessions WHERE player_id = ?", id);
        return Map.of("playerId", id, "banned", true);
    }

    @DeleteMapping("/players/{id}/ban")
    @Transactional
    public Map<String, Object> unban(@RequestHeader(value = TOKEN_HEADER, required = false) String token, @PathVariable UUID id) {
        check(token);
        setBanned(id, false);
        return Map.of("playerId", id, "banned", false);
    }

    private void setBanned(UUID id, boolean banned) {
        if (jdbc.update("UPDATE players SET banned = ? WHERE id = ?", banned, id) == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown player");
        }
    }

    private LocalDate day(String key) {
        if (key == null) return clock.today();
        try {
            return LocalDate.parse(key);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid date");
        }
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
