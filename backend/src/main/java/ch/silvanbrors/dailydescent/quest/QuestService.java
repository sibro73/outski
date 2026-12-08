package ch.silvanbrors.dailydescent.quest;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.Player;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.UUID;
import java.util.function.ToLongFunction;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Daily quests: three a day, the same for everybody (picked from the date), counted on the server from the submitted runs
 * (RunFacts) and race-room races. A finished quest pays its coins at once; all three pay a bonus. Progress lives in
 * daily_quests (V8); the counters for the badges (flips_total, quests_done) in players.
 */
@Service
public class QuestService {

    /** How a quest counts: the best single run, or everything today added up. */
    enum Count { BEST_RUN, DAY }

    record Def(String id, String kind, Count count, long target, int reward, String text, ToLongFunction<RunFacts> measure) {
    }

    public static final int BONUS = 75;

    /** The pool; one quest per kind a day. A room quest counts race-room races (onRoomRace), not runs. */
    static final List<Def> POOL = List.of(
            new Def("flips2", "flips", Count.BEST_RUN, 2, 40, "Land 2 flips in one run", f -> f.flips()),
            new Def("flips4", "flips", Count.BEST_RUN, 4, 60, "Land 4 flips in one run", f -> f.flips()),
            new Def("tricks8", "tricks", Count.DAY, 8, 40, "Land 8 tricks today", f -> f.tricks()),
            new Def("tricks20", "tricks", Count.DAY, 20, 60, "Land 20 tricks today", f -> f.tricks()),
            new Def("close5", "close", Count.DAY, 5, 40, "Get 5 close calls today", f -> f.closeCalls()),
            new Def("gates6", "gates", Count.BEST_RUN, 6, 50, "Pass 6 gates in one run", f -> f.gates()),
            new Def("huge2", "huge", Count.DAY, 2, 50, "Get Huge Air 2 times today", f -> f.hugeAirs()),
            new Def("coins150", "coins", Count.DAY, 150, 40, "Collect 150 coins today", f -> f.coins()),
            new Def("coins400", "coins", Count.DAY, 400, 60, "Collect 400 coins today", f -> f.coins()),
            new Def("runs5", "runs", Count.DAY, 5, 30, "Play 5 runs today", f -> 1),
            new Def("finish", "finish", Count.DAY, 1, 50, "Reach the finish of today's daily", f -> f.mode().equals("daily") && f.finished() ? 1 : 0),
            new Def("dist1500", "dist", Count.BEST_RUN, 1500, 40, "Ride 1500 m in one endless run", f -> f.mode().equals("endless") ? f.distance() : 0),
            new Def("dist3000", "dist", Count.BEST_RUN, 3000, 70, "Ride 3000 m in one endless run", f -> f.mode().equals("endless") ? f.distance() : 0),
            new Def("room2", "room", Count.DAY, 2, 50, "Ride 2 race-room races", f -> 0));

    private final JdbcTemplate jdbc;
    private final GameClock clock;

    public QuestService(JdbcTemplate jdbc, GameClock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /** Today's three, the same for everyone: a shuffle of the pool seeded with the day, one per kind. */
    static List<Def> questsFor(LocalDate day) {
        List<Def> pool = new ArrayList<>(POOL);
        java.util.Collections.shuffle(pool, new Random(day.toEpochDay() * 1_000_003L + 17));
        List<Def> out = new ArrayList<>();
        List<String> kinds = new ArrayList<>();
        for (Def d : pool) {
            if (kinds.contains(d.kind())) continue;
            kinds.add(d.kind()); out.add(d);
            if (out.size() == 3) break;
        }
        return out;
    }

    public record Quest(String id, String text, long target, long progress, int reward, boolean done) {
    }

    public record Today(String day, long endsInMs, List<Quest> quests, int bonus, boolean bonusDone) {
    }

    /** A quest (or the bonus) finished by this run: shown on the result screen. */
    public record Done(String id, String text, int reward) {
    }

    @Transactional(readOnly = true)
    public Today today(UUID player) {
        LocalDate day = clock.today();
        Map<String, long[]> rows = rows(player, day);
        List<Quest> out = new ArrayList<>();
        int done = 0;
        for (Def d : questsFor(day)) {
            long[] r = rows.getOrDefault(d.id(), new long[] {0, 0});
            out.add(new Quest(d.id(), d.text(), d.target(), Math.min(r[0], d.target()), d.reward(), r[1] == 1));
            if (r[1] == 1) done++;
        }
        long ends = Duration.between(clock.now(), day.plusDays(1).atStartOfDay(GameClock.ZONE).toInstant()).toMillis();
        return new Today(day.toString(), ends, out, BONUS, done == 3);
    }

    /** A submitted run: counts it, pays finished quests into the player (saved by the caller), returns what was finished. */
    @Transactional
    public List<Done> onRun(Player player, RunFacts f) {
        if (f.flips() > 0) jdbc.update("UPDATE players SET flips_total = flips_total + ? WHERE id = ?", f.flips(), player.getId());
        return count(player.getId(), d -> d.measure().applyAsLong(f), player::addCoins);
    }

    /** A race-room race ridden (also when lost or crashed). Coins are paid straight into the table here. */
    @Transactional
    public void onRoomRace(UUID player) {
        count(player, d -> d.kind().equals("room") ? 1 : 0, coins -> jdbc.update("UPDATE players SET coins = coins + ? WHERE id = ?", coins, player));
    }

    private List<Done> count(UUID player, ToLongFunction<Def> value, java.util.function.LongConsumer pay) {
        LocalDate day = clock.today();
        List<Def> defs = questsFor(day);
        Map<String, long[]> rows = rows(player, day);
        List<Done> finished = new ArrayList<>();
        int doneBefore = 0, doneAfter = 0;
        for (Def d : defs) {
            long[] r = rows.getOrDefault(d.id(), new long[] {0, 0});
            boolean was = r[1] == 1;
            if (was) doneBefore++;
            long v = value.applyAsLong(d);
            if (!was && v > 0) {
                long progress = d.count() == Count.DAY ? r[0] + v : Math.max(r[0], v);
                boolean now = progress >= d.target();
                if (jdbc.update("UPDATE daily_quests SET progress = ?, done = ? WHERE player_id = ? AND quest_day = ? AND quest = ?", progress, now, player, day, d.id()) == 0) {
                    jdbc.update("INSERT INTO daily_quests (player_id, quest_day, quest, progress, done) VALUES (?, ?, ?, ?, ?)", player, day, d.id(), progress, now);
                }
                if (now) {
                    pay.accept(d.reward());
                    finished.add(new Done(d.id(), d.text(), d.reward()));
                    jdbc.update("UPDATE players SET quests_done = quests_done + 1 WHERE id = ?", player);
                }
                was = now;
            }
            if (was) doneAfter++;
        }
        if (doneBefore < 3 && doneAfter == 3) {
            pay.accept(BONUS);
            finished.add(new Done("bonus", "All three quests today", BONUS));
        }
        return finished;
    }

    private Map<String, long[]> rows(UUID player, LocalDate day) {
        Map<String, long[]> rows = new HashMap<>();
        jdbc.query("SELECT quest, progress, done FROM daily_quests WHERE player_id = ? AND quest_day = ?",
                rs -> { rows.put(rs.getString("quest"), new long[] {rs.getLong("progress"), rs.getBoolean("done") ? 1 : 0}); }, player, day);
        return rows;
    }

    /** Old days are of no use: gone after a week. */
    @org.springframework.scheduling.annotation.Scheduled(initialDelay = 1, fixedRate = 6, timeUnit = java.util.concurrent.TimeUnit.HOURS) // not at start-up: tests move the clock then
    @Transactional
    public void purgeOld() {
        if (clock.now() == null) return; // a mocked clock in tests
        jdbc.update("DELETE FROM daily_quests WHERE quest_day < ?", clock.today().minusDays(7));
    }
}
