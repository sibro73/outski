package ch.silvanbrors.dailydescent.player;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.quest.QuestService;
import ch.silvanbrors.dailydescent.season.SeasonService;
import java.util.Collection;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** The counters on the stats card (players.runs_played, runs_died, room_races, room_wins; see V6__player_stats.sql). */
@Component
public class PlayerStats {

    private final JdbcTemplate jdbc;
    private final GameClock clock;
    private final QuestService quests;
    private final SeasonService seasons;

    public PlayerStats(JdbcTemplate jdbc, GameClock clock, QuestService quests, SeasonService seasons) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.quests = quests;
        this.seasons = seasons;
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
    public synchronized void roomRace(Collection<UUID> riders, UUID winner) {
        String week = clock.currentWeek();
        for (UUID id : riders) {
            int win = id.equals(winner) ? 1 : 0;
            jdbc.update("UPDATE players SET room_races = room_races + 1, room_wins = room_wins + ? WHERE id = ?", win, id);
            // this week's line (friends board): add to it, or start it
            if (jdbc.update("UPDATE room_weeks SET races = races + 1, wins = wins + ? WHERE player_id = ? AND week = ?", win, id, week) == 0) {
                jdbc.update("INSERT INTO room_weeks (player_id, week, races, wins) VALUES (?, ?, 1, ?)", id, week, win);
            }
            quests.onRoomRace(id);
            seasons.addXp(id, 15 + 25 * win); // season XP: a race, more for a win
        }
    }
}
