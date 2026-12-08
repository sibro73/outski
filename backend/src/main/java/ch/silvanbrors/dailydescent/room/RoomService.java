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
 * Race rooms: up to 10 players on one map, joined with a code. Kept in memory (one server instance; a deploy ends the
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

    public static final int MAX_PLAYERS = 10;
    static final int EMOTES = 6;              // the reactions in main.js EMOTES
    static final long EMOTE_EVERY_MS = 700;
    static final int MAX_ROOMS = 500;
    static final long COUNTDOWN_MS = 3000;          // 3 · 2 · 1 · go
    static final long POS_EVERY_MS = 60;            // positions faster than that are dropped
    static final long AFTER_END_MS = 8000;          // positions still come this long after a run ended (the fall, the body in the snow)
    static final long GONE_AFTER_MS = 60_000;       // a lost connection keeps the seat this long
    static final long IDLE_ROOM_MS = 2 * 3600_000L; // rooms without anything happening are closed
    static final long INVITE_MS = 10 * 60_000L;     // a room invite is shown this long
    static final int PUBLIC_RIDERS = 6;             // a quick race is filled up to this many riders with computer riders
    static final long PUBLIC_FIRST_MS = 20_000;     // a new quick race starts this long after its first rider came in
    static final long PUBLIC_FULL_MS = 5_000;       // … or this soon once PUBLIC_RIDERS people are in
    static final long PUBLIC_NEXT_MS = 15_000;      // the next round after the results
    static final long BOT_JOIN_MIN_MS = 1_500, BOT_JOIN_MAX_MS = 5_000; // computer riders come into the lobby one by one
    static final int BOT_LEAVE_PERCENT = 30;        // after a race some of them leave (and others come)
    static final Map<String, Long> RACE_LIMIT_MS = Map.of("daily", 5 * 60_000L, "endless", 45 * 60_000L);
    private static final String CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    /**
     * x, d: where; y: height over the snow; r, f, o: turn, flip, roll; b, h: body roll and height (lying in the snow);
     * v: 0 = hidden (buried); k: speed (m/s), a: metres ahead of the avalanche, m: run time (ms) or points (for spectators).
     */
    private static final Set<String> POS_KEYS = Set.of("x", "d", "y", "r", "f", "o", "b", "h", "v", "k", "a", "m");

    /** Sends a message to a player (if connected). */
    public interface Outbox {
        void send(UUID player, Map<String, Object> message);
    }

    public record PlayerInfo(UUID id, String name, Map<String, String> look) {
    }

    /** A computer rider for a quick race: a real run (trace.js, base64) ridden again under a made-up name. */
    public record BotProfile(String name, Map<String, String> look) {
    }

    /** Its run: the trace (trace.js, base64) played at 1/scale speed; ms = when it finishes (already scaled). */
    public record BotRun(long ms, String trace, double scale) {
    }

    /** Where the computer riders come from (TraceBots); never a run of the given players. */
    public interface BotSource {
        /** Are there runs to ride today at all? (Without them no computer riders come.) */
        boolean available();

        /** A made-up rider: name (not one of taken) and outfit. */
        BotProfile profile(java.util.Set<String> taken);

        /** n runs matched to these people's pace (only one or two as fast or a bit faster, the rest slower). */
        List<BotRun> runs(int n, java.util.Collection<UUID> people);
    }

    /** An invite into a room, for the popup of the invited friend. */
    public record Invite(String code, String mode, String from, long at) {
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
        long lastPos, doneAt, lastEmote;
        boolean bot;             // a computer rider (quick races): looks like everyone else to the players
        long botMs;              // its finish time
        long leaveAt;            // a computer rider that leaves the lobby then (0: stays)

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
        boolean pub;             // a quick race: anyone can be put in, it starts by itself, no host powers
        long autoStartAt;        // quick race: when the next round starts (0: not planned)
        long nextBotAt;          // quick race: when the next computer rider may come in
        List<Map<String, Object>> botRuns = List.of(); // the computer riders' runs of this round, for the go message

        Room(String code, String mode) {
            this.code = code;
            this.mode = mode;
        }
    }

    private final Map<String, Room> rooms = new HashMap<>();
    private final Map<UUID, String> roomOf = new HashMap<>();
    private final Map<UUID, Map<String, Invite>> invites = new HashMap<>(); // invited player -> room code -> invite
    private final SecureRandom random = new SecureRandom();
    private final LongSupplier clock;
    private Outbox outbox = (p, m) -> { };
    private BotSource bots = new BotSource() {
        public boolean available() { return false; }
        public BotProfile profile(java.util.Set<String> taken) { return new BotProfile("Rider", Map.of()); }
        public List<BotRun> runs(int n, java.util.Collection<UUID> people) { return List.of(); }
    };
    /** Told when a race is over: who rode it and who won (null: nobody, e.g. a daily where all crashed). */
    private java.util.function.BiConsumer<List<UUID>, UUID> raceOver = (riders, winner) -> { };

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

    public void setBots(BotSource bots) {
        this.bots = bots;
    }

    public void onRaceOver(java.util.function.BiConsumer<List<UUID>, UUID> raceOver) {
        this.raceOver = raceOver;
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

    /** Quick race: into the fullest open quick race that has a seat, or a new one (today's daily mountain). */
    public synchronized void quick(PlayerInfo p) {
        Room mine = roomFor(p.id());
        if (mine != null && mine.pub) { join(p, mine.code); return; }
        Room best = null;
        for (Room r : rooms.values()) {
            if (!r.pub || r.state == State.RACE || humans(r) >= MAX_PLAYERS) continue;
            if (best == null || humans(r) > humans(best)) best = r;
        }
        if (best != null) { join(p, best.code); return; }
        if (rooms.size() >= MAX_ROOMS) { error(p.id(), "Too many rooms right now, try again later"); return; }
        leave(p.id());
        String code;
        do code = randomCode(); while (rooms.containsKey(code));
        Room r = new Room(code, "daily");
        r.pub = true;
        r.host = p.id();
        r.members.put(p.id(), new Member(p));
        r.lastActive = now();
        r.autoStartAt = now() + PUBLIC_FIRST_MS;
        r.nextBotAt = now() + botGap();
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
            if (humans(r) >= MAX_PLAYERS) { error(p.id(), "This room is full (" + MAX_PLAYERS + " players)"); return; }
            if (!code.equals(roomOf.get(p.id()))) leave(p.id());
            r.members.put(p.id(), new Member(p));
            roomOf.put(p.id(), code);
        }
        r.lastActive = now();
        dismissInvite(p.id(), code);
        if (r.pub && r.state != State.RACE && humans(r) >= PUBLIC_RIDERS) r.autoStartAt = Math.min(r.autoStartAt, now() + PUBLIC_FULL_MS);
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
        if (humans(r) == 0) { rooms.remove(code); return; }
        if (player.equals(r.host)) r.host = r.members.values().stream().filter(m -> !m.bot).findFirst().orElseThrow().id;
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
        if (r.pub) { error(player, "A quick race starts by itself"); return; }
        if (!player.equals(r.host)) { error(player, "Only the host can start"); return; }
        if (r.state == State.RACE) { error(player, "The race is already on"); return; }
        startRace(r);
    }

    private void startRace(Room r) {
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
            m.doneAt = 0;
        }
        r.autoStartAt = 0;
        r.botRuns = List.of();
        if (r.pub) {
            // the computer riders in the lobby get runs matched to the people's pace; one without a run goes
            List<Member> inLobby = r.members.values().stream().filter(m -> m.bot).toList();
            List<UUID> people = r.members.values().stream().filter(m -> !m.bot).map(m -> m.id).toList();
            List<BotRun> picked;
            try { picked = inLobby.isEmpty() ? List.of() : bots.runs(inLobby.size(), people); } catch (RuntimeException e) { picked = List.of(); }
            List<Map<String, Object>> runs = new ArrayList<>();
            for (int i = 0; i < inLobby.size(); i++) {
                Member m = inLobby.get(i);
                if (i >= picked.size()) { r.members.remove(m.id); continue; }
                BotRun b = picked.get(i);
                m.botMs = b.ms(); m.leaveAt = 0; m.status = "racing";
                runs.add(Map.of("id", m.id.toString(), "trace", b.trace(), "k", b.scale()));
            }
            r.botRuns = runs;
        }
        Map<String, Object> go = go(r, COUNTDOWN_MS);
        for (Member m : r.members.values()) if (m.status.equals("racing")) outbox.send(m.id, go);
        broadcastRoom(r);
    }

    /** The host removes a player from the room (they can join again with the code). */
    public synchronized void kick(UUID host, String target) {
        Room r = roomFor(host);
        if (r == null) return;
        if (r.pub || !host.equals(r.host)) { error(host, "Only the host can remove players"); return; }
        UUID id;
        try { id = UUID.fromString(String.valueOf(target)); } catch (IllegalArgumentException e) { return; }
        if (id.equals(host) || !r.members.containsKey(id)) return;
        outbox.send(id, Map.of("t", "kicked", "code", r.code));
        leave(id);
    }

    /** Where a rider is (passed on to the others in the room). Only numbers, at most every POS_EVERY_MS. */
    public synchronized void position(UUID player, Map<String, Object> data) {
        Room r = roomFor(player);
        if (r == null || r.state == State.LOBBY) return;
        Member m = r.members.get(player);
        long t = now();
        boolean riding = m.status.equals("racing") || (m.doneAt > 0 && t - m.doneAt < AFTER_END_MS); // also the fall after the end
        if (!riding || t - m.lastPos < POS_EVERY_MS) return;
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

    /** A quick reaction (one of EMOTES, by number) to everyone in the room; at most one every EMOTE_EVERY_MS. */
    public synchronized void emote(UUID player, Object e) {
        Room r = roomFor(player);
        if (r == null || !(e instanceof Number n) || n.doubleValue() != n.intValue() || n.intValue() < 0 || n.intValue() >= EMOTES) return;
        Member m = r.members.get(player);
        long t = now();
        if (t - m.lastEmote < EMOTE_EVERY_MS) return;
        m.lastEmote = t;
        Map<String, Object> out = Map.of("t", "emote", "id", player.toString(), "e", n.intValue());
        for (Member o : r.members.values()) if (o.connected) outbox.send(o.id, out);
    }

    /** Your run ended: daily = time in ms (out: did not finish), endless = points. */
    public synchronized void done(UUID player, Number value, boolean out) {
        Room r = roomFor(player);
        if (r == null || r.state != State.RACE) return;
        Member m = r.members.get(player);
        if (!m.status.equals("racing")) return;
        m.status = "done";
        m.doneAt = now();
        m.out = out;
        m.value = value == null ? null : Math.max(0, Math.min(value.longValue(), 1_000_000_000L));
        r.lastActive = now();
        if (raceOver(r)) finishRace(r);
        broadcastRoom(r);
    }

    /** Invites a friend (checked by the caller) into your room; shown to them as a popup for INVITE_MS. */
    public synchronized void invite(UUID from, UUID friend) {
        Room r = roomFor(from);
        if (r == null || friend.equals(from)) return;
        if (r.members.containsKey(friend)) { error(from, "Already in the room"); return; }
        invites.computeIfAbsent(friend, k -> new HashMap<>()).put(r.code, new Invite(r.code, r.mode, r.members.get(from).name, now()));
        outbox.send(from, Map.of("t", "invited", "id", friend.toString()));
    }

    /** Your open invites: rooms that still exist and have a free seat, newest first. */
    public synchronized List<Invite> invitesFor(UUID player) {
        Map<String, Invite> mine = invites.get(player);
        if (mine == null) return List.of();
        long t = now();
        mine.values().removeIf(i -> {
            Room r = rooms.get(i.code());
            return t - i.at() > INVITE_MS || r == null || r.members.size() >= MAX_PLAYERS || r.members.containsKey(player);
        });
        if (mine.isEmpty()) invites.remove(player);
        return mine.values().stream().sorted(Comparator.comparingLong(Invite::at).reversed()).toList();
    }

    public synchronized void dismissInvite(UUID player, String code) {
        Map<String, Invite> mine = invites.get(player);
        if (mine != null) mine.remove(code == null ? "" : code.toUpperCase(Locale.ROOT));
    }

    // ---------- housekeeping ----------

    @Scheduled(fixedRate = 1000)
    public synchronized void tick() {
        long t = now();
        invites.values().forEach(m -> m.values().removeIf(i -> t - i.at() > INVITE_MS || !rooms.containsKey(i.code())));
        invites.values().removeIf(Map::isEmpty);
        for (Room r : new ArrayList<>(rooms.values())) {
            if (r.state == State.RACE && r.pub) {
                boolean changed = false;
                for (Member m : r.members.values()) if (m.bot && m.status.equals("racing") && t >= r.raceStart + m.botMs) { botDone(m, t); changed = true; }
                if (changed && raceOver(r)) finishRace(r);
                if (changed) broadcastRoom(r);
            }
            if (r.pub && r.state != State.RACE && humans(r) > 0) {
                if (botsComeAndGo(r, t)) broadcastRoom(r);
                if (r.autoStartAt == 0) { r.autoStartAt = t + PUBLIC_NEXT_MS; broadcastRoom(r); }
                else if (t >= r.autoStartAt && r.members.values().stream().anyMatch(m -> !m.bot && m.connected)) startRace(r);
            }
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

    /** Quick-race lobby: computer riders come in one by one up to PUBLIC_RIDERS riders, some leave after a race. */
    private boolean botsComeAndGo(Room r, long t) {
        boolean changed = r.members.values().removeIf(m -> m.bot && m.leaveAt > 0 && t >= m.leaveAt);
        List<Member> in = r.members.values().stream().filter(m -> m.bot).toList();
        int want = Math.max(0, PUBLIC_RIDERS - humans(r));
        if (in.size() > want) { r.members.remove(in.get(in.size() - 1).id); return true; } // people came: one makes room
        if (in.size() < want && t >= r.nextBotAt && bots.available()) {
            java.util.Set<String> taken = new java.util.HashSet<>();
            r.members.values().forEach(m -> taken.add(m.name));
            BotProfile p = bots.profile(taken);
            Member m = new Member(new PlayerInfo(UUID.randomUUID(), p.name(), p.look()));
            m.bot = true;
            r.members.put(m.id, m);
            r.nextBotAt = t + botGap();
            return true;
        }
        return changed;
    }

    private long botGap() {
        return BOT_JOIN_MIN_MS + random.nextInt((int) (BOT_JOIN_MAX_MS - BOT_JOIN_MIN_MS));
    }

    /** Over when nobody rides any more: in a quick race also the computer riders (they finish on their own time). */
    private boolean raceOver(Room r) {
        return r.members.values().stream().noneMatch(m -> m.status.equals("racing"));
    }

    private void botDone(Member m, long t) {
        m.status = "done"; m.value = m.botMs; m.out = false; m.doneAt = t;
    }

    private void finishRace(Room r) {
        r.state = State.RESULTS;
        for (Member m : r.members.values()) if (m.bot && m.status.equals("racing")) botDone(m, now());
        boolean daily = r.mode.equals("daily");
        Comparator<Member> order = daily
                ? Comparator.<Member, Boolean>comparing(m -> m.out || m.value == null).thenComparing(m -> m.value == null ? Long.MAX_VALUE : m.value)
                : Comparator.<Member, Long>comparing(m -> m.value == null ? Long.MIN_VALUE : m.value).reversed();
        List<Map<String, Object>> rows = new ArrayList<>();
        r.members.values().stream().filter(m -> m.status.equals("done")).sorted(order).forEach(m -> rows.add(row(m)));
        r.results = rows;
        List<UUID> riders = r.members.values().stream().filter(m -> !m.bot && m.status.equals("done")).map(m -> m.id).toList();
        Member first = r.members.values().stream().filter(m -> m.status.equals("done")).sorted(order).findFirst().orElse(null);
        UUID winner = first == null || first.bot || first.value == null || (daily && first.out) ? null : first.id; // beaten by a computer rider: no win
        try { raceOver.accept(riders, winner); } catch (RuntimeException e) { /* stats only: never stop the room */ }
        for (Member m : r.members.values()) if (m.status.equals("done")) m.status = "lobby";
        if (r.pub) { // some computer riders call it a day, others will come
            for (Member m : r.members.values()) if (m.bot && random.nextInt(100) < BOT_LEAVE_PERCENT) m.leaveAt = now() + 2_000 + random.nextInt(9_000);
            r.nextBotAt = now() + 4_000 + random.nextInt(4_000);
        }
    }

    private Map<String, Object> go(Room r, long inMs) {
        Map<String, Object> go = new LinkedHashMap<>();
        go.put("t", "go");
        go.put("round", r.round);
        go.put("mode", r.mode);
        if (r.seed != null) go.put("seed", r.seed);
        go.put("inMs", inMs);
        if (!r.botRuns.isEmpty()) go.put("bots", r.botRuns);
        return go;
    }

    private void broadcastRoom(Room r) {
        for (Member m : r.members.values()) {
            if (!m.connected || m.bot) continue;
            Map<String, Object> msg = new LinkedHashMap<>();
            msg.put("t", "room");
            if (r.pub) { msg.put("pub", true); if (r.autoStartAt > 0 && r.state != State.RACE) msg.put("startsIn", Math.max(0, r.autoStartAt - now())); }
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

    private static int humans(Room r) {
        return (int) r.members.values().stream().filter(m -> !m.bot).count();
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
