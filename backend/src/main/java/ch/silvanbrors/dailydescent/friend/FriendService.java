package ch.silvanbrors.dailydescent.friend;

import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Friends: a request goes to the player with a friend code (or straight to a player id, e.g. from a race room); the
 * other player accepts or declines. Friends see each other on the friends leaderboard. Banned players do not show up.
 */
@Service
public class FriendService {

    /** No 0/O, 1/I/L: easy to read out and type. */
    static final String CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    static final int CODE_LENGTH = 6;
    /** Friends plus requests sent, per player. */
    static final int MAX_FRIENDS = 100;

    private final JdbcTemplate jdbc;
    private final SecureRandom random = new SecureRandom();

    public FriendService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Friend(UUID playerId, String name) {
    }

    public record Overview(String code, List<Friend> friends, List<Friend> incoming, List<Friend> outgoing) {
    }

    public record Entry(UUID playerId, String name, long value) {
    }

    @Transactional
    public Overview overview(UUID me) {
        return new Overview(code(me),
                friends("SELECT p.id, p.name FROM friendships f JOIN players p ON p.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END "
                        + "WHERE (f.requester_id = ? OR f.addressee_id = ?) AND f.accepted AND p.banned = FALSE ORDER BY LOWER(p.name)", me, me, me),
                friends("SELECT p.id, p.name FROM friendships f JOIN players p ON p.id = f.requester_id "
                        + "WHERE f.addressee_id = ? AND NOT f.accepted AND p.banned = FALSE ORDER BY f.created_at", me),
                friends("SELECT p.id, p.name FROM friendships f JOIN players p ON p.id = f.addressee_id "
                        + "WHERE f.requester_id = ? AND NOT f.accepted AND p.banned = FALSE ORDER BY f.created_at", me));
    }

    /** The player's friend code, made on first use. */
    @Transactional
    public String code(UUID me) {
        String code = jdbc.queryForObject("SELECT friend_code FROM players WHERE id = ?", String.class, me);
        while (code == null) {
            // checked before writing: a failed insert would abort the whole transaction on Postgres (31^6 codes, so a
            // clash is rare anyway; the unique index still guards against two players drawing the same one at once)
            String fresh = randomCode();
            Integer taken = jdbc.queryForObject("SELECT COUNT(*) FROM players WHERE friend_code = ?", Integer.class, fresh);
            if (taken != null && taken > 0) continue;
            jdbc.update("UPDATE players SET friend_code = ? WHERE id = ? AND friend_code IS NULL", fresh, me);
            code = jdbc.queryForObject("SELECT friend_code FROM players WHERE id = ?", String.class, me);
        }
        return code;
    }

    /** Sends a request to the player with this code. If they already asked you, you are friends right away. */
    @Transactional
    public Overview requestByCode(UUID me, String rawCode) {
        String code = rawCode == null ? "" : rawCode.trim().toUpperCase(Locale.ROOT).replace(" ", "");
        List<UUID> found = jdbc.queryForList("SELECT id FROM players WHERE friend_code = ? AND banned = FALSE", UUID.class, code);
        if (found.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No player with this friend code");
        return request(me, found.get(0));
    }

    @Transactional
    public Overview request(UUID me, UUID other) {
        if (me.equals(other)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "That is your own code");
        if (jdbc.queryForList("SELECT id FROM players WHERE id = ? AND banned = FALSE", UUID.class, other).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown player");
        }
        List<Map<String, Object>> mine = jdbc.queryForList("SELECT accepted FROM friendships WHERE requester_id = ? AND addressee_id = ?", me, other);
        if (!mine.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, Boolean.TRUE.equals(mine.get(0).get("accepted")) ? "You are already friends" : "Request already sent");
        }
        List<Map<String, Object>> theirs = jdbc.queryForList("SELECT accepted FROM friendships WHERE requester_id = ? AND addressee_id = ?", other, me);
        if (!theirs.isEmpty()) {
            if (Boolean.TRUE.equals(theirs.get(0).get("accepted"))) throw new ResponseStatusException(HttpStatus.CONFLICT, "You are already friends");
            jdbc.update("UPDATE friendships SET accepted = TRUE WHERE requester_id = ? AND addressee_id = ?", other, me); // they asked first
            return overview(me);
        }
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM friendships WHERE requester_id = ? OR (addressee_id = ? AND accepted)", Integer.class, me, me);
        if (count != null && count >= MAX_FRIENDS) throw new ResponseStatusException(HttpStatus.CONFLICT, "Your friend list is full");
        jdbc.update("INSERT INTO friendships (requester_id, addressee_id, accepted, created_at) VALUES (?, ?, FALSE, ?)", me, other, Timestamp.from(Instant.now()));
        return overview(me);
    }

    @Transactional
    public Overview accept(UUID me, UUID other) {
        if (jdbc.update("UPDATE friendships SET accepted = TRUE WHERE requester_id = ? AND addressee_id = ? AND NOT accepted", other, me) == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No request from this player");
        }
        return overview(me);
    }

    /** Removes a friend, declines a request or takes back your own request. */
    @Transactional
    public Overview remove(UUID me, UUID other) {
        int n = jdbc.update("DELETE FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)", me, other, other, me);
        if (n == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Not on your list");
        return overview(me);
    }

    public boolean areFriends(UUID a, UUID b) {
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM friendships WHERE accepted AND ((requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?))",
                Integer.class, a, b, b, a);
        return n != null && n > 0;
    }

    /** A friend's card (or your own): today, this week, best ever, activity, runs and deaths, room races. Only for friends and yourself. */
    public record Stats(UUID playerId, String name, Instant since, Long todayMs, Integer todayRank, Long weekScore,
                        Long bestDailyMs, Long bestEndless, int dailies, int streak, int played, int died, int roomRaces, int roomWins,
                        int flips, int questsDone, int friends) {
    }

    @Transactional(readOnly = true)
    public Stats stats(UUID me, UUID other, LocalDate today, String week) {
        if (!me.equals(other) && !areFriends(me, other)) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Not your friend");
        List<Map<String, Object>> p = jdbc.queryForList("SELECT name, created_at, runs_played, runs_died, room_races, room_wins, flips_total, quests_done FROM players WHERE id = ? AND banned = FALSE", other);
        if (p.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown player");
        Long todayMs = one("SELECT best_time_ms FROM daily_best WHERE player_id = ? AND race_day = ?", other, today);
        Integer rank = todayMs == null ? null : jdbc.queryForObject("SELECT COUNT(*) + 1 FROM daily_best d JOIN players q ON q.id = d.player_id "
                + "WHERE d.race_day = ? AND q.banned = FALSE AND d.best_time_ms < ?", Integer.class, today, todayMs);
        Long week1 = one("SELECT best_score FROM endless_best WHERE player_id = ? AND week = ?", other, week);
        Long bestDaily = one("SELECT MIN(best_time_ms) FROM daily_best WHERE player_id = ?", other);
        Long bestEndless = one("SELECT MAX(best_score) FROM endless_best WHERE player_id = ?", other);
        List<LocalDate> days = jdbc.queryForList("SELECT race_day FROM daily_best WHERE player_id = ? ORDER BY race_day DESC", LocalDate.class, other);
        return new Stats(other, (String) p.get(0).get("name"), toInstant(p.get(0).get("created_at")), todayMs, rank, week1,
                bestDaily, bestEndless, days.size(), streak(days, today), num(p.get(0).get("runs_played")), num(p.get(0).get("runs_died")),
                num(p.get(0).get("room_races")), num(p.get(0).get("room_wins")), num(p.get(0).get("flips_total")), num(p.get(0).get("quests_done")),
                num(jdbc.queryForObject("SELECT COUNT(*) FROM friendships WHERE accepted AND (requester_id = ? OR addressee_id = ?)", Integer.class, other, other)));
    }

    /** Days in a row with a finished daily, up to today (or up to yesterday, if today is still open). */
    static int streak(List<LocalDate> newestFirst, LocalDate today) {
        if (newestFirst.isEmpty()) return 0;
        LocalDate expect = newestFirst.get(0).equals(today) ? today : today.minusDays(1);
        int n = 0;
        for (LocalDate d : newestFirst) {
            if (!d.equals(expect)) break;
            n++;
            expect = expect.minusDays(1);
        }
        return n;
    }

    private static int num(Object v) {
        return v instanceof Number n ? n.intValue() : 0;
    }

    private Long one(String sql, Object... args) {
        List<Long> r = jdbc.queryForList(sql, Long.class, args);
        return r.isEmpty() ? null : r.get(0);
    }

    private static Instant toInstant(Object v) {
        if (v instanceof Timestamp t) return t.toInstant();
        if (v instanceof java.time.OffsetDateTime o) return o.toInstant();
        return v instanceof Instant i ? i : null;
    }

    /** You and your friends on a daily mountain, fastest first. */
    @Transactional(readOnly = true)
    public List<Entry> daily(UUID me, LocalDate day) {
        return board("SELECT p.id, p.name, d.best_time_ms AS v FROM daily_best d JOIN players p ON p.id = d.player_id "
                + "WHERE d.race_day = ? AND p.banned = FALSE AND " + MINE + " ORDER BY d.best_time_ms LIMIT 100", day, me);
    }

    /** You and your friends in an endless week, highest first. */
    @Transactional(readOnly = true)
    public List<Entry> endless(UUID me, String week) {
        return board("SELECT p.id, p.name, e.best_score AS v FROM endless_best e JOIN players p ON p.id = e.player_id "
                + "WHERE e.week = ? AND p.banned = FALSE AND " + MINE + " ORDER BY e.best_score DESC LIMIT 100", week, me);
    }

    /** You and your friends: race-room wins in a week, most first (fewer races first on a tie). */
    @Transactional(readOnly = true)
    public List<Entry> roomWins(UUID me, String week) {
        return board("SELECT p.id, p.name, w.wins AS v FROM room_weeks w JOIN players p ON p.id = w.player_id "
                + "WHERE w.week = ? AND p.banned = FALSE AND " + MINE + " ORDER BY w.wins DESC, w.races, p.name LIMIT 100", week, me);
    }

    private static final String MINE = "(p.id = ? OR p.id IN (SELECT addressee_id FROM friendships WHERE requester_id = ? AND accepted) "
            + "OR p.id IN (SELECT requester_id FROM friendships WHERE addressee_id = ? AND accepted))";

    private List<Entry> board(String sql, Object key, UUID me) {
        return jdbc.query(sql, (rs, i) -> new Entry(rs.getObject("id", UUID.class), rs.getString("name"), rs.getLong("v")), key, me, me, me);
    }

    private List<Friend> friends(String sql, Object... args) {
        return jdbc.query(sql, (rs, i) -> new Friend(rs.getObject("id", UUID.class), rs.getString("name")), args);
    }

    private String randomCode() {
        StringBuilder b = new StringBuilder(CODE_LENGTH);
        for (int i = 0; i < CODE_LENGTH; i++) b.append(CODE_CHARS.charAt(random.nextInt(CODE_CHARS.length())));
        return b.toString();
    }
}
