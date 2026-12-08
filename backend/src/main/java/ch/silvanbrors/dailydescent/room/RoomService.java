package ch.silvanbrors.dailydescent.room;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.LongSupplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Race rooms: up to 8 players on one map, joined with a code. Kept in memory (one server instance; a deploy ends the
 * rooms, races are short). Everyone rides the same map with the normal game: daily = today's mountain, endless = one
 * map per round, picked here. Positions are only passed on to the others in the room (for drawing them); results that
 * count for the leaderboards still go through the normal run API and its checks. The room ranking is what the
 * players report and is only shown in the room.
 *
 * <p>Messages are maps (JSON over the WebSocket, see RoomSocket); {@link Outbox} sends them, so this class has no
 * network code and is tested on its own.
 */
@Service
public class RoomService {

    public static final int MAX_PLAYERS = 8;
    static final int MAX_ROOMS = 500;
    static final long COUNTDOWN_MS = 3500;
    static final long POS_EVERY_MS = 60;            // positions faster than that are dropped
    static final long GONE_AFTER_MS = 60_000;       // a lost connection keeps the seat this long
    static final long IDLE_ROOM_MS = 2 * 3600_000L; // rooms without anything happening are closed
    static final Map<String, Long> RACE_LIMIT_MS = Map.of("daily", 5 * 60_000L, "endless", 45 * 60_000L);
    private static final String CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    private static final Set<String> POS_KEYS = Set.of("x", "d", "y", "r", "f", "o", "s");

    /** Sends a message to a player (if connected). */
    public interface Outbox {
        void send(UUID player, Map<String, Object> message);
    }

    public record PlayerInfo(UUID id, String name, Map<String, String> look) {
    }

    enum State { LOBBY, RACE, RESULTS }

    static final class Member {
        final UUID id;
        String name;
        Map<String, String> look;
        boolean connected = true;
        long goneSince;
        String status = "lobby"; // lobby: waits for the next round · racing · done
        Long value;              // daily: ms, endless: points
        boolean out;             // daily: did not finish
        long lastPos;

        Member(PlayerInfo p) {
            id = p.id();
            name = p.name();
            look = p.look();
        }
    }

    static final class Room {
        final String code, mode;
        final LinkedHashMap<UUID, Member> members = new LinkedHashMap<>();
        UUID host;
        State state = State.LOBBY;
        int round;
        String seed;
        long raceStart, lastActive;
        List<Map<String, Object>> results = List.of();

        Room(String code, String mode) {
            this.code = code;
            this.mode = mode;
        }
    }

    private final Map<String, Room> rooms = new HashMap<>();
    private final Map<UUID, String> roomOf = new HashMap<>();
    private final SecureRandom random = new SecureRandom();
    private final LongSupplier clock;
    private Outbox outbox = (p, m) -> { };

    @Autowired
    public RoomService() {
        this(System::currentTimeMillis);
    }

    RoomService(LongSupplier clock) {
        this.clock = clock;
    }

    public void setOutbox(Outbox outbox) {
        this.outbox = outbox;
    }

    // ---------- player actions ----------

    public synchronized void create(PlayerInfo p, String mode) {
        if (!"daily".equals(mode) && !"endless".equals(mode)) { error(p.id(), "Unknown mode"); return; }
        if (rooms.size() >= MAX_ROOMS) { error(p.id(), "Too many rooms right now, try again later"); return; }
        leave(p.id());
        String code;
        do code = randomCode(); while (rooms.containsKey(code));
        Room r = new Room(code, mode);
        r.host = p.id();
        r.members.put(p.id(), new Member(p));
        r.lastActive = now();
        rooms.put(code, r);
        roomOf.put(p.id(), code);
        broadcastRoom(r);
    }

    public synchronized void join(PlayerInfo p, String rawCode) {
        String code = rawCode == null ? "" : rawCode.trim().toUpperCase(Locale.ROOT);
        Room r = rooms.get(code);
        if (r == null) { error(p.id(), "No room with this code"); return; }
        Member m = r.members.get(p.id());
        if (m != null) { // back after a lost connection (or a second tab)
            m.connected = true;
            m.name = p.name();
            m.look = p.look();
        } else {
            if (r.members.size() >= MAX_PLAYERS) { error(p.id(), "This room is full (8 players)"); return; }
            if (!code.equals(roomOf.get(p.id()))) leave(p.id());
            r.members.put(p.id(), new Member(p));
            roomOf.put(p.id(), code);
        }
        r.lastActive = now();
        broadcastRoom(r);
        if (r.state == State.RACE && r.members.get(p.id()).status.equals("racing")) {
            outbox.send(p.id(), go(r, Math.max(0, r.raceStart - now()))); // reconnected mid-race: the race details again
        }
    }

    public synchronized void leave(UUID player) {
        String code = roomOf.remove(player);
        Room r = code == null ? null : rooms.get(code);
        if (r == null) return;
        r.members.remove(player);
        if (r.members.isEmpty()) { rooms.remove(code); return; }
        if (player.equals(r.host)) r.host = r.members.keySet().iterator().next();
        r.lastActive = now();
        if (r.state == State.RACE && raceOver(r)) finishRace(r);
        broadcastRoom(r);
    }

    /** The connection dropped: keep the seat for a minute; in a race you are out (your run cannot be followed). */
    public synchronized void disconnected(UUID player) {
        Room r = roomFor(player);
        if (r == null) return;
        Member m = r.members.get(player);
        m.connected = false;
        m.goneSince = now();
        if (r.state == State.RACE && m.status.equals("racing")) { m.status = "done"; m.out = true; }
        if (r.state == State.RACE && raceOver(r)) finishRace(r);
        broadcastRoom(r);
    }

    /** The host starts a round: everyone connected rides, the others wait for the next one. */
    public synchronized void start(UUID player) {
        Room r = roomFor(player);
        if (r == null) return;
        if (!player.equals(r.host)) { error(player, "Only the host can start"); return; }
        if (r.state == State.RACE) { error(player, "The race is already on"); return; }
        r.round++;
        r.seed = r.mode.equals("endless") ? "endless-" + random.nextInt(1_000_000_000) : null;
        r.state = State.RACE;
        r.raceStart = now() + COUNTDOWN_MS;
        r.lastActive = now();
        r.results = List.of();
        for (Member m : r.members.values()) {
            m.status = m.connected ? "racing" : "lobby";
            m.value = null;
            m.out = false;
        }
        Map<String, Object> go = go(r, COUNTDOWN_MS);
        for (Member m : r.members.values()) if (m.status.equals("racing")) outbox.send(m.id, go);
        broadcastRoom(r);
    }

    /** Where a rider is (passed on to the others in the room). Only numbers, at most every POS_EVERY_MS. */
    public synchronized void position(UUID player, Map<String, Object> data) {
        Room r = roomFor(player);
        if (r == null || r.state != State.RACE) return;
        Member m = r.members.get(player);
        long t = now();
        if (!m.status.equals("racing") || t - m.lastPos < POS_EVERY_MS) return;
        m.lastPos = t;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("t", "pos");
        out.put("id", player.toString());
        for (String k : POS_KEYS) {
            Object v = data.get(k);
            if (v instanceof Number n && Double.isFinite(n.doubleValue()) && Math.abs(n.doubleValue()) < 1e7) out.put(k, Math.round(n.doubleValue() * 100) / 100.0);
        }
        r.lastActive = t;
        for (Member o : r.members.values()) if (!o.id.equals(player) && o.connected) outbox.send(o.id, out);
    }

    /** Your run ended: daily = time in ms (out: did not finish), endless = points. */
    public synchronized void done(UUID player, Number value, boolean out) {
        Room r = roomFor(player);
        if (r == null || r.state != State.RACE) return;
        Member m = r.members.get(player);
        if (!m.status.equals("racing")) return;
        m.status = "done";
        m.out = out;
        m.value = value == null ? null : Math.max(0, Math.min(value.longValue(), 1_000_000_000L));
        r.lastActive = now();
        if (raceOver(r)) finishRace(r);
        broadcastRoom(r);
    }

    // ---------- housekeeping ----------

    @Scheduled(fixedRate = 5000)
    public synchronized void tick() {
        long t = now();
        for (Room r : new ArrayList<>(rooms.values())) {
            if (r.state == State.RACE && t - r.raceStart > RACE_LIMIT_MS.get(r.mode)) {
                for (Member m : r.members.values()) if (m.status.equals("racing")) { m.status = "done"; m.out = true; }
                finishRace(r);
                broadcastRoom(r);
            }
            for (Member m : new ArrayList<>(r.members.values())) if (!m.connected && t - m.goneSince > GONE_AFTER_MS) leave(m.id);
            if (rooms.containsKey(r.code) && t - r.lastActive > IDLE_ROOM_MS) {
                for (UUID id : new ArrayList<>(r.members.keySet())) roomOf.remove(id);
                rooms.remove(r.code);
            }
        }
    }

    synchronized int roomCount() {
        return rooms.size();
    }

    // ---------- inside ----------

    private boolean raceOver(Room r) {
        return r.members.values().stream().noneMatch(m -> m.status.equals("racing"));
    }

    private void finishRace(Room r) {
        r.state = State.RESULTS;
        boolean daily = r.mode.equals("daily");
        Comparator<Member> order = daily
                ? Comparator.<Member, Boolean>comparing(m -> m.out || m.value == null).thenComparing(m -> m.value == null ? Long.MAX_VALUE : m.value)
                : Comparator.<Member, Long>comparing(m -> m.value == null ? Long.MIN_VALUE : m.value).reversed();
        List<Map<String, Object>> rows = new ArrayList<>();
        r.members.values().stream().filter(m -> m.status.equals("done")).sorted(order).forEach(m -> rows.add(row(m)));
        r.results = rows;
        for (Member m : r.members.values()) if (m.status.equals("done")) m.status = "lobby";
    }

    private Map<String, Object> go(Room r, long inMs) {
        Map<String, Object> go = new LinkedHashMap<>();
        go.put("t", "go");
        go.put("round", r.round);
        go.put("mode", r.mode);
        if (r.seed != null) go.put("seed", r.seed);
        go.put("inMs", inMs);
        return go;
    }

    private void broadcastRoom(Room r) {
        for (Member m : r.members.values()) {
            if (!m.connected) continue;
            Map<String, Object> msg = new LinkedHashMap<>();
            msg.put("t", "room");
            msg.put("code", r.code);
            msg.put("mode", r.mode);
            msg.put("host", r.host.toString());
            msg.put("state", r.state.name().toLowerCase(Locale.ROOT));
            msg.put("round", r.round);
            msg.put("you", m.id.toString());
            msg.put("players", r.members.values().stream().map(this::row).toList());
            msg.put("results", r.results);
            outbox.send(m.id, msg);
        }
    }

    private Map<String, Object> row(Member m) {
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("id", m.id.toString());
        p.put("name", m.name);
        p.put("look", m.look);
        p.put("status", m.status);
        p.put("connected", m.connected);
        if (m.value != null) p.put("value", m.value);
        p.put("out", m.out);
        return p;
    }

    private Room roomFor(UUID player) {
        String code = roomOf.get(player);
        return code == null ? null : rooms.get(code);
    }

    private void error(UUID player, String message) {
        outbox.send(player, Map.of("t", "error", "message", message));
    }

    private String randomCode() {
        StringBuilder b = new StringBuilder(6);
        for (int i = 0; i < 6; i++) b.append(CODE_CHARS.charAt(random.nextInt(CODE_CHARS.length())));
        return b.toString();
    }

    private long now() {
        return clock.getAsLong();
    }
}
