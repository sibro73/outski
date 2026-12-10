package ch.silvanbrors.dailydescent.player;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Folds one player into another (email login on a device that already had its own rider): coins, bought items,
 * counters, purchases, season pass, quests, best results, race-room weeks and friends go to the target, then the
 * source is deleted. Where both have a row for the same day / week / season, the better or the sum is kept.
 * Plain JDBC: the target's JPA entity may be loaded in the same transaction, the caller must not save it afterwards.
 */
@Service
public class PlayerMerger {

    private final JdbcTemplate jdbc;

    public PlayerMerger(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public void merge(UUID from, UUID into) {
        if (from.equals(into)) return;
        Map<String, Object> s = jdbc.queryForMap("SELECT coins, owned, runs_played, runs_died, room_races, room_wins, flips_total, quests_done FROM players WHERE id = ?", from);
        String owned = jdbc.queryForObject("SELECT owned FROM players WHERE id = ?", String.class, into);
        jdbc.update("UPDATE players SET coins = coins + ?, owned = ?, runs_played = runs_played + ?, runs_died = runs_died + ?, room_races = room_races + ?, "
                        + "room_wins = room_wins + ?, flips_total = flips_total + ?, quests_done = quests_done + ? WHERE id = ?",
                s.get("coins"), union(owned, (String) s.get("owned")), s.get("runs_played"), s.get("runs_died"), s.get("room_races"),
                s.get("room_wins"), s.get("flips_total"), s.get("quests_done"), into);

        // purchases have no foreign key (kept for the accounting): they now belong to the target
        jdbc.update("UPDATE purchases SET player_id = ? WHERE player_id = ?", into, from);
        jdbc.update("UPDATE run_sessions SET player_id = ? WHERE player_id = ?", into, from);

        // best results: on the same day / week the better run stays (with its trace), the attempts add up
        best("daily_best", "race_day", "daily", "best_time_ms", true, from, into);
        best("endless_best", "week", "endless", "best_score", false, from, into);
        jdbc.update("DELETE FROM run_trace WHERE player_id = ? AND EXISTS (SELECT 1 FROM run_trace t WHERE t.player_id = ? AND t.mode = run_trace.mode AND t.race_key = run_trace.race_key)", from, into);
        jdbc.update("UPDATE run_trace SET player_id = ? WHERE player_id = ?", into, from);

        for (Map<String, Object> r : jdbc.queryForList("SELECT week, races, wins FROM room_weeks WHERE player_id = ?", from)) {
            if (jdbc.update("UPDATE room_weeks SET races = races + ?, wins = wins + ? WHERE player_id = ? AND week = ?", r.get("races"), r.get("wins"), into, r.get("week")) == 0) {
                jdbc.update("INSERT INTO room_weeks (player_id, week, races, wins) VALUES (?, ?, ?, ?)", into, r.get("week"), r.get("races"), r.get("wins"));
            }
        }
        jdbc.update("DELETE FROM room_weeks WHERE player_id = ?", from);

        for (Map<String, Object> r : jdbc.queryForList("SELECT quest_day, quest, progress, done FROM daily_quests WHERE player_id = ?", from)) {
            if (jdbc.update("UPDATE daily_quests SET progress = GREATEST(progress, ?), done = (done OR ?) WHERE player_id = ? AND quest_day = ? AND quest = ?",
                    r.get("progress"), r.get("done"), into, r.get("quest_day"), r.get("quest")) == 0) {
                jdbc.update("INSERT INTO daily_quests (player_id, quest_day, quest, progress, done) VALUES (?, ?, ?, ?, ?)",
                        into, r.get("quest_day"), r.get("quest"), r.get("progress"), r.get("done"));
            }
        }
        jdbc.update("DELETE FROM daily_quests WHERE player_id = ?", from);

        for (Map<String, Object> r : jdbc.queryForList("SELECT season, xp, premium, claimed_free, claimed_premium FROM season_progress WHERE player_id = ?", from)) {
            if (jdbc.update("UPDATE season_progress SET xp = xp + ?, premium = (premium OR ?), claimed_free = GREATEST(claimed_free, ?), "
                            + "claimed_premium = GREATEST(claimed_premium, ?) WHERE player_id = ? AND season = ?",
                    r.get("xp"), r.get("premium"), r.get("claimed_free"), r.get("claimed_premium"), into, r.get("season")) == 0) {
                jdbc.update("INSERT INTO season_progress (player_id, season, xp, premium, claimed_free, claimed_premium) VALUES (?, ?, ?, ?, ?, ?)",
                        into, r.get("season"), r.get("xp"), r.get("premium"), r.get("claimed_free"), r.get("claimed_premium"));
            }
        }
        jdbc.update("DELETE FROM season_progress WHERE player_id = ?", from);

        // friends: the target takes over the source's friendships, unless it already has one with that player (or it is itself)
        jdbc.update("DELETE FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)", from, into, into, from);
        for (Map<String, Object> r : jdbc.queryForList("SELECT requester_id, addressee_id, accepted, created_at FROM friendships WHERE requester_id = ? OR addressee_id = ?", from, from)) {
            UUID req = (UUID) r.get("requester_id"), adr = (UUID) r.get("addressee_id");
            UUID other = from.equals(req) ? adr : req;
            Integer has = jdbc.queryForObject("SELECT COUNT(*) FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)",
                    Integer.class, into, other, other, into);
            if (has == null || has == 0) {
                jdbc.update("INSERT INTO friendships (requester_id, addressee_id, accepted, created_at) VALUES (?, ?, ?, ?)",
                        from.equals(req) ? into : req, from.equals(adr) ? into : adr, r.get("accepted"), r.get("created_at"));
            }
        }
        jdbc.update("DELETE FROM friendships WHERE requester_id = ? OR addressee_id = ?", from, from);

        jdbc.update("UPDATE player_devices SET player_id = ? WHERE player_id = ?", into, from);
        jdbc.update("DELETE FROM login_links WHERE player_id = ?", from);
        jdbc.update("DELETE FROM players WHERE id = ?", from);
    }

    /** Same key in both: the better row stays in the target (lower daily time / higher endless score), attempts add up. */
    private void best(String table, String key, String mode, String value, boolean lowerWins, UUID from, UUID into) {
        for (Map<String, Object> r : jdbc.queryForList("SELECT s." + key + " AS k, s." + value + " AS sv, s.attempts AS sa, t." + value + " AS tv, t.attempts AS ta FROM "
                + table + " s JOIN " + table + " t ON t." + key + " = s." + key + " AND t.player_id = ? WHERE s.player_id = ?", into, from)) {
            Object k = r.get("k");
            long sv = ((Number) r.get("sv")).longValue(), tv = ((Number) r.get("tv")).longValue();
            long attempts = ((Number) r.get("sa")).longValue() + ((Number) r.get("ta")).longValue();
            boolean sourceWins = lowerWins ? sv < tv : sv > tv;
            UUID loser = sourceWins ? into : from;
            jdbc.update("DELETE FROM " + table + " WHERE player_id = ? AND " + key + " = ?", loser, k);
            jdbc.update("DELETE FROM run_trace WHERE player_id = ? AND mode = ? AND race_key = ?", loser, mode, String.valueOf(k));
            jdbc.update("UPDATE " + table + " SET player_id = ?, attempts = ? WHERE player_id = ? AND " + key + " = ?", into, attempts, sourceWins ? from : into, k);
        }
        jdbc.update("UPDATE " + table + " SET player_id = ? WHERE player_id = ?", into, from);
    }

    static String union(String a, String b) {
        Set<String> all = new LinkedHashSet<>();
        for (String s : List.of(a == null ? "" : a, b == null ? "" : b)) {
            for (String id : s.split(",")) if (!id.isBlank()) all.add(id.strip());
        }
        return String.join(",", all);
    }
}
