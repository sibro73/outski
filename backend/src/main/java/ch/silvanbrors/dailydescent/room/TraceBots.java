package ch.silvanbrors.dailydescent.room;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.run.RunRules;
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
 * this game version) ridden again under a made-up name and outfit. Good riders: picked from the faster part of the day
 * (ranks 10–40 % when there are enough), never a run of someone in the room.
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

    @Override
    public List<RoomService.BotRun> pick(int n, Collection<UUID> exclude) {
        if (n <= 0) return List.of();
        record Row(UUID player, long ms, byte[] trace) { }
        List<Row> rows = new ArrayList<>(jdbc.query(
                "SELECT player_id, result_value, trace FROM run_trace WHERE mode = 'daily' AND race_key = ? AND suspect IS NULL AND game_version = ? ORDER BY result_value",
                (rs, i) -> new Row(rs.getObject("player_id", UUID.class), rs.getLong("result_value"), rs.getBytes("trace")),
                clock.today().toString(), RunRules.VERSION));
        rows.removeIf(r -> exclude.contains(r.player()) || r.trace().length > MAX_TRACE_BYTES);
        // the faster part of the field, if it is big enough; else everyone
        int from = rows.size() / 10, to = Math.max(from + n, (int) Math.ceil(rows.size() * 0.4));
        List<Row> band = rows.size() >= 2 * n ? new ArrayList<>(rows.subList(Math.min(from, rows.size()), Math.min(to, rows.size()))) : rows;
        Collections.shuffle(band, random);
        List<RoomService.BotRun> out = new ArrayList<>();
        Set<String> names = new HashSet<>();
        for (Row r : band.subList(0, Math.min(n, band.size()))) {
            String name;
            do name = BotNames.make(random); while (!names.add(name));
            out.add(new RoomService.BotRun(name, look(), r.ms(), Base64.getEncoder().encodeToString(r.trace())));
        }
        return out;
    }

    /** A random outfit: mostly free things, now and then something from the shop. */
    private Map<String, String> look() {
        Map<String, String> look = new LinkedHashMap<>();
        for (String slot : shop.slots()) {
            List<ShopCatalog.Item> items = shop.itemsOf(slot);
            List<ShopCatalog.Item> free = items.stream().filter(ShopCatalog.Item::free).toList();
            List<ShopCatalog.Item> from = slot.equals("ride") ? (random.nextInt(4) == 0 ? items : free) : random.nextInt(3) == 0 ? items : free;
            look.put(slot, from.isEmpty() ? shop.defaults().get(slot) : from.get(random.nextInt(from.size())).id());
        }
        return look;
    }
}
