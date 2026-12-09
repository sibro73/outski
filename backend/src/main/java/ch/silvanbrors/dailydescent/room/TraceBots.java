package ch.silvanbrors.dailydescent.room;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.shop.ShopCatalog;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * The computer riders of quick races: real runs of today's daily mountain (the top-100 traces in run_trace, not suspect,
 * any game version: only positions, and the daily mountain of a day never changes) ridden again under a made-up name
 * and outfit, matched to the pace of the people in the room (runs), never a run of someone in the room.
 */
@Component
public class TraceBots implements RoomService.BotSource {

    /** Traces bigger than this are skipped (they all go to every rider in the go message). */
    static final int MAX_TRACE_BYTES = 40 * 1024;
    private final JdbcTemplate jdbc;
    private final GameClock clock;
    private final ShopCatalog shop;
    private final Random random = new Random();

    public TraceBots(JdbcTemplate jdbc, GameClock clock, ShopCatalog shop) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.shop = shop;
    }

    record Row(UUID player, long ms, byte[] trace) { }

    private List<Row> todays() {
        return jdbc.query(
                "SELECT player_id, result_value, trace FROM run_trace WHERE mode = 'daily' AND race_key = ? AND suspect IS NULL ORDER BY result_value",
                (rs, i) -> new Row(rs.getObject("player_id", UUID.class), rs.getLong("result_value"), rs.getBytes("trace")),
                clock.today().toString()).stream().filter(r -> r.trace().length <= MAX_TRACE_BYTES).toList();
    }

    @Override
    public boolean available() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM run_trace WHERE mode = 'daily' AND race_key = ? AND suspect IS NULL",
                Integer.class, clock.today().toString()) > 0;
    }

    @Override
    public RoomService.BotProfile profile(Set<String> taken) {
        String name;
        int tries = 0;
        do name = BotNames.make(random); while (taken.contains(name) && ++tries < 20);
        return new RoomService.BotProfile(name, look());
    }

    /** The people's pace in ms for today's mountain: their best today, else their best of the last week, else a middling time. */
    long pace(Collection<UUID> people, List<Row> runs) {
        List<Long> times = new ArrayList<>();
        for (UUID p : people) {
            Long today = one("SELECT best_time_ms FROM daily_best WHERE player_id = ? AND race_day = ?", p, clock.today());
            Long week = today != null ? null : one("SELECT CAST(AVG(best_time_ms) AS BIGINT) FROM daily_best WHERE player_id = ? AND race_day >= ?", p, clock.today().minusDays(7));
            if (today != null) times.add(today); else if (week != null) times.add(week);
        }
        if (!times.isEmpty()) { Collections.sort(times); return times.get(times.size() / 2); }
        long median = runs.isEmpty() ? 50_000 : runs.get(runs.size() / 2).ms();
        return Math.round(median * 1.12); // a new rider: a bit slower than the middle of the top runs
    }

    private Long one(String sql, Object... args) {
        List<Long> l = jdbc.queryForList(sql, Long.class, args);
        return l.isEmpty() ? null : l.get(0);
    }

    /**
     * n runs around the people's pace: one or two as fast or a little faster (up to 4 %), the others 3–18 % slower. Each
     * takes the real top run closest to its target time and plays it a little slower or faster to hit it (0.93–1.6x).
     */
    @Override
    public List<RoomService.BotRun> runs(int n, Collection<UUID> people) {
        if (n <= 0) return List.of();
        List<Row> rows = new ArrayList<>(todays());
        rows.removeIf(r -> people.contains(r.player()));
        if (rows.isEmpty()) return List.of();
        long pace = pace(people, rows);
        int better = Math.min(n, 1 + random.nextInt(2));
        List<Long> targets = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            double f = i < better ? 1 - 0.04 * random.nextDouble() : 1.03 + 0.15 * (i - better + random.nextDouble()) / Math.max(1, n - better);
            targets.add(Math.round(pace * f));
        }
        List<RoomService.BotRun> out = new ArrayList<>();
        Set<Row> used = new HashSet<>();
        for (long target : targets) {
            Row best = null;
            for (Row r : rows) if ((best == null || Math.abs(r.ms() - target) < Math.abs(best.ms() - target)) && (!used.contains(r) || used.size() >= rows.size())) best = r;
            used.add(best);
            double scale = Math.max(0.93, Math.min(1.6, (double) target / best.ms()));
            out.add(new RoomService.BotRun(Math.round(best.ms() * scale), Base64.getEncoder().encodeToString(best.trace()), Math.round(scale * 1000) / 1000.0));
        }
        Collections.shuffle(out, random); // which computer rider gets which pace: random
        return out;
    }

    /** A random outfit: mostly free things, now and then something from the shop. */
    private Map<String, String> look() {
        Map<String, String> look = new LinkedHashMap<>();
        for (String slot : shop.slots()) {
            List<ShopCatalog.Item> items = shop.itemsOf(slot).stream().filter(i -> !i.pass()).toList(); // season items are earned, not worn by strangers
            List<ShopCatalog.Item> free = items.stream().filter(ShopCatalog.Item::free).toList();
            List<ShopCatalog.Item> from = slot.equals("ride") ? (random.nextInt(4) == 0 ? items : free) : random.nextInt(3) == 0 ? items : free;
            look.put(slot, from.isEmpty() ? shop.defaults().get(slot) : from.get(random.nextInt(from.size())).id());
        }
        return look;
    }
}
