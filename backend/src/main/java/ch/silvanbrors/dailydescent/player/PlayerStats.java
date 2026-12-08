package ch.silvanbrors.dailydescent.player;

import java.util.Collection;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** The counters on the stats card (players.runs_played, runs_died, room_races, room_wins; see V6__player_stats.sql). */
@Component
public class PlayerStats {

    private final JdbcTemplate jdbc;

    public PlayerStats(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** A run was started. */
    public void played(UUID player) {
        jdbc.update("UPDATE players SET runs_played = runs_played + 1 WHERE id = ?", player);
    }

    /** A run ended in a death: a daily without the finish, any endless run. */
    public void died(UUID player) {
        jdbc.update("UPDATE players SET runs_died = runs_died + 1 WHERE id = ?", player);
    }

    /** A race-room race is over: everyone who rode it gets a race, the winner (if any) a win. */
    public void roomRace(Collection<UUID> riders, UUID winner) {
        for (UUID id : riders) {
            jdbc.update("UPDATE players SET room_races = room_races + 1, room_wins = room_wins + ? WHERE id = ?", id.equals(winner) ? 1 : 0, id);
        }
    }
}
