package ch.silvanbrors.dailydescent.room;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class RoomServiceTest {

    record Sent(UUID to, Map<String, Object> msg) {
    }

    long now = 1_000_000;
    final List<Sent> sent = new ArrayList<>();
    RoomService rooms;

    @BeforeEach
    void setUp() {
        rooms = new RoomService(() -> now);
        rooms.setOutbox((to, msg) -> sent.add(new Sent(to, msg)));
    }

    RoomService.PlayerInfo player(String name) {
        return new RoomService.PlayerInfo(UUID.randomUUID(), name, Map.of("jacket", "jacket-red"));
    }

    Map<String, Object> last(UUID to, String type) {
        for (int i = sent.size() - 1; i >= 0; i--) if (sent.get(i).to().equals(to) && type.equals(sent.get(i).msg().get("t"))) return sent.get(i).msg();
        return null;
    }

    @SuppressWarnings("unchecked")
    List<Map<String, Object>> list(Map<String, Object> room, String key) {
        return (List<Map<String, Object>>) room.get(key);
    }

    String create(RoomService.PlayerInfo host, String mode) {
        rooms.create(host, mode);
        return (String) last(host.id(), "room").get("code");
    }

    @Test
    void createJoinStartRaceResults() {
        var anna = player("Anna"); var ben = player("Ben");
        String code = create(anna, "daily");
        assertTrue(code.matches("[A-HJKMNP-Z2-9]{6}"), code);
        rooms.join(ben, code.toLowerCase());
        assertEquals(2, list(last(anna.id(), "room"), "players").size());
        assertEquals(anna.id().toString(), last(ben.id(), "room").get("host"));

        rooms.start(ben.id()); // not the host
        assertEquals("Only the host can start", last(ben.id(), "error").get("message"));
        rooms.start(anna.id());
        Map<String, Object> go = last(ben.id(), "go");
        assertEquals(1, go.get("round"));
        assertEquals(RoomService.COUNTDOWN_MS, go.get("inMs"));
        assertNull(go.get("seed")); // daily: today's mountain
        assertEquals("race", last(anna.id(), "room").get("state"));

        // positions go to the others only, numbers only, not too often
        sent.clear();
        rooms.position(anna.id(), Map.of("x", 1.234, "d", 50.5, "y", 0, "hack", "<script>"));
        assertEquals(1, sent.size());
        Map<String, Object> pos = sent.get(0).msg();
        assertEquals(ben.id(), sent.get(0).to());
        assertEquals(1.23, pos.get("x"));
        assertNull(pos.get("hack"));
        rooms.position(anna.id(), Map.of("x", 2));
        assertEquals(1, sent.size()); // within 60 ms: dropped
        now += 100;
        rooms.position(anna.id(), Map.of("x", 2));
        assertEquals(2, sent.size());

        // both finish: results, fastest first, a DNF last
        rooms.done(anna.id(), 52_000, false);
        assertEquals("race", last(ben.id(), "room").get("state"));
        rooms.done(ben.id(), 30_000, true);
        Map<String, Object> room = last(anna.id(), "room");
        assertEquals("results", room.get("state"));
        List<Map<String, Object>> res = list(room, "results");
        assertEquals("Anna", res.get(0).get("name"));
        assertEquals(true, res.get(1).get("out"));
    }

    @Test
    void emotesGoToEveryoneButNotTooOften() {
        var a = player("A"); var b = player("B");
        String code = create(a, "endless");
        rooms.join(b, code);
        rooms.emote(a.id(), 3);
        assertEquals(3, last(b.id(), "emote").get("e"));
        assertEquals(a.id().toString(), last(a.id(), "emote").get("id"));
        int before = sent.size();
        rooms.emote(a.id(), 1);          // too soon
        rooms.emote(b.id(), 9);          // no such emote
        rooms.emote(b.id(), "x");
        assertEquals(before, sent.size());
        now += 800;
        rooms.emote(a.id(), 1);
        assertEquals(1, last(b.id(), "emote").get("e"));
    }

    @Test
    void aFinishedRaceIsCountedForEveryRiderAndTheWinner() {
        List<Object[]> told = new ArrayList<>();
        rooms.onRaceOver((riders, winner) -> told.add(new Object[] {riders, winner}));
        var a = player("A"); var b = player("B"); var late = player("Late");
        String code = create(a, "daily");
        rooms.join(b, code);
        rooms.start(a.id());
        rooms.join(late, code); // joins during the race: not in it
        rooms.done(a.id(), 50_000, false);
        rooms.done(b.id(), 0, true);
        assertEquals(1, told.size());
        assertEquals(List.of(a.id(), b.id()), told.get(0)[0]);
        assertEquals(a.id(), told.get(0)[1]);
        // a daily where everybody crashed has no winner
        rooms.start(a.id());
        rooms.done(a.id(), 0, true); rooms.done(b.id(), 0, true); rooms.done(late.id(), 0, true);
        assertNull(told.get(1)[1]);
    }

    @Test
    void endlessRoundsHaveTheirOwnMapAndHighestScoreWins() {
        var a = player("A"); var b = player("B");
        String code = create(a, "endless");
        rooms.join(b, code);
        rooms.start(a.id());
        String seed1 = (String) last(b.id(), "go").get("seed");
        assertTrue(seed1.matches("endless-\\d+"), seed1);
        rooms.done(a.id(), 1200, true);
        rooms.done(b.id(), 5400, true);
        assertEquals("B", list(last(a.id(), "room"), "results").get(0).get("name"));
        rooms.start(a.id()); // next round
        assertEquals(2, last(a.id(), "go").get("round"));
        assertNotNull(last(a.id(), "go").get("seed"));
    }

    @Test
    void fullRoomsHostHandoverAndCleanup() {
        var host = player("Host");
        String code = create(host, "daily");
        List<RoomService.PlayerInfo> others = new ArrayList<>();
        for (int i = 0; i < RoomService.MAX_PLAYERS - 1; i++) { var p = player("P" + i); others.add(p); rooms.join(p, code); }
        var late = player("Late");
        rooms.join(late, code);
        assertEquals("This room is full (" + RoomService.MAX_PLAYERS + " players)", last(late.id(), "error").get("message"));
        rooms.join(late, "NOPE22");
        assertEquals("No room with this code", last(late.id(), "error").get("message"));

        rooms.leave(host.id()); // the next one becomes host
        assertEquals(others.get(0).id().toString(), last(others.get(1).id(), "room").get("host"));

        // a lost connection keeps the seat for a minute, then the player is gone; empty rooms close
        rooms.disconnected(others.get(1).id());
        rooms.tick();
        assertEquals(RoomService.MAX_PLAYERS - 1, list(last(others.get(0).id(), "room"), "players").size());
        now += RoomService.GONE_AFTER_MS + 1;
        rooms.tick();
        assertEquals(RoomService.MAX_PLAYERS - 2, list(last(others.get(0).id(), "room"), "players").size());
        for (var p : others) rooms.leave(p.id());
        assertEquals(0, rooms.roomCount());
    }

    @Test
    void theHostKicksAndTheKickedMayComeBack() {
        var host = player("Host"); var troll = player("Troll"); var ok = player("Ok");
        String code = create(host, "daily");
        rooms.join(troll, code); rooms.join(ok, code);
        rooms.kick(ok.id(), troll.id().toString()); // not the host
        assertEquals("Only the host can remove players", last(ok.id(), "error").get("message"));
        rooms.kick(host.id(), troll.id().toString());
        assertNotNull(last(troll.id(), "kicked"));
        assertEquals(2, list(last(host.id(), "room"), "players").size());
        rooms.join(troll, code); // no ban: back in with the code
        assertEquals(3, list(last(host.id(), "room"), "players").size());
    }

    @Test
    void positionsGoOnShortlyAfterARunEnded() { // the others see the fall and where the body lies
        var a = player("A"); var b = player("B");
        String code = create(a, "daily");
        rooms.join(b, code);
        rooms.start(a.id());
        rooms.done(a.id(), 0, true);
        sent.clear();
        now += 100;
        rooms.position(a.id(), Map.of("x", 1, "d", 2, "b", 1.4, "h", -0.4, "v", 1));
        assertEquals(1.4, sent.get(0).msg().get("b"));
        now += RoomService.AFTER_END_MS + 1;
        rooms.position(a.id(), Map.of("x", 1));
        assertEquals(1, sent.size()); // too late
    }

    @Test
    void invitesForFriendsShowUntilJoinedOrOld() {
        var a = player("Anna"); var b = player("Ben");
        String code = create(a, "endless");
        rooms.invite(a.id(), b.id());
        var inv = rooms.invitesFor(b.id());
        assertEquals(1, inv.size());
        assertEquals("Anna", inv.get(0).from());
        assertEquals("endless", inv.get(0).mode());
        rooms.join(b, code); // joining uses it up
        assertTrue(rooms.invitesFor(b.id()).isEmpty());
        var c = player("Cleo");
        rooms.invite(a.id(), c.id());
        now += RoomService.INVITE_MS + 1;
        assertTrue(rooms.invitesFor(c.id()).isEmpty()); // too old
        rooms.invite(a.id(), c.id());
        rooms.dismissInvite(c.id(), code.toLowerCase());
        assertTrue(rooms.invitesFor(c.id()).isEmpty()); // declined
    }

    @Test
    void aRiderWhoDropsOutOrIdlesDoesNotHoldUpTheRace() {
        var a = player("A"); var b = player("B");
        String code = create(a, "daily");
        rooms.join(b, code);
        rooms.start(a.id());
        rooms.done(a.id(), 50_000, false);
        rooms.disconnected(b.id()); // b is out, the race is over
        assertEquals("results", last(a.id(), "room").get("state"));

        rooms.start(a.id()); // b is not connected: only a rides
        now += RoomService.RACE_LIMIT_MS.get("daily") + RoomService.COUNTDOWN_MS + 1;
        rooms.tick(); // a never reports: the race ends anyway
        assertEquals("results", last(a.id(), "room").get("state"));
    }
}
