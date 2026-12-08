package ch.silvanbrors.dailydescent.room;

import ch.silvanbrors.dailydescent.friend.FriendService;
import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.player.PlayerService;
import ch.silvanbrors.dailydescent.player.PlayerStats;
import ch.silvanbrors.dailydescent.shop.ShopService;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.handler.TextWebSocketHandler;

/**
 * The room protocol at /ws/rooms, JSON text messages with a type "t". The first message signs you in with your player
 * token (not in the URL, so it does not end up in logs): {t:"hello", token}. Then:
 * <pre>
 *   create {mode: daily|endless} · join {code} · start (host) · kick {id} (host) · invite {id} (a friend) · pos {x, d, y, r, f, o,
 *   b, h, v} · done {value, out} · leave · ping
 * </pre>
 * The server answers with room (the whole room, after every change), go (the race starts in inMs; endless: seed), kicked, invited,
 * pos (another rider), error {message} and pong. One connection per player: a second one replaces the first.
 */
@Component
public class RoomSocket extends TextWebSocketHandler implements RoomService.Outbox {

    private static final Logger log = LoggerFactory.getLogger(RoomSocket.class);
    private static final int MAX_MESSAGE = 2048;
    private static final String PLAYER = "player";

    private final RoomService rooms;
    private final PlayerService players;
    private final ShopService shop;
    private final FriendService friends;
    private final ObjectMapper json = new ObjectMapper();
    private final Map<UUID, WebSocketSession> sessions = new ConcurrentHashMap<>();

    public RoomSocket(RoomService rooms, PlayerService players, ShopService shop, FriendService friends, PlayerStats stats, TraceBots bots) {
        this.rooms = rooms;
        this.players = players;
        this.shop = shop;
        this.friends = friends;
        rooms.setOutbox(this);
        rooms.setBots(bots); // computer riders for quick races
        rooms.onRaceOver(stats::roomRace); // races and wins for the stats card
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        session.setTextMessageSizeLimit(MAX_MESSAGE);
    }

    @Override
    protected void handleTextMessage(WebSocketSession raw, TextMessage message) throws IOException {
        if (message.getPayloadLength() > MAX_MESSAGE) return;
        Map<String, Object> m;
        try {
            m = json.readValue(message.getPayload(), new TypeReference<>() { });
        } catch (IOException e) {
            return; // not JSON: ignored
        }
        String type = String.valueOf(m.get("t"));
        RoomService.PlayerInfo me = (RoomService.PlayerInfo) raw.getAttributes().get(PLAYER);
        if (me == null) {
            if (type.equals("hello")) hello(raw, m.get("token"));
            else raw.close(CloseStatus.POLICY_VIOLATION.withReason("Say hello first"));
            return;
        }
        UUID id = me.id();
        switch (type) {
            case "create" -> rooms.create(me, String.valueOf(m.get("mode")));
            case "join" -> rooms.join(me, String.valueOf(m.get("code")));
            case "quick" -> rooms.quick(me);
            case "start" -> rooms.start(id);
            case "kick" -> rooms.kick(id, String.valueOf(m.get("id")));
            case "invite" -> invite(id, m.get("id"));
            case "pos" -> rooms.position(id, m);
            case "emote" -> rooms.emote(id, m.get("e"));
            case "done" -> rooms.done(id, m.get("value") instanceof Number n ? n : null, Boolean.TRUE.equals(m.get("out")));
            case "leave" -> rooms.leave(id);
            case "ping" -> send(id, Map.of("t", "pong"));
            default -> { }
        }
    }

    /** Only friends can be invited. */
    private void invite(UUID me, Object other) {
        UUID friend;
        try { friend = UUID.fromString(String.valueOf(other)); } catch (IllegalArgumentException e) { return; }
        if (friends.areFriends(me, friend)) rooms.invite(me, friend);
        else send(me, Map.of("t", "error", "message", "You can only invite friends"));
    }

    private void hello(WebSocketSession raw, Object token) throws IOException {
        Player p;
        try {
            p = players.authenticate(token == null ? null : String.valueOf(token));
        } catch (RuntimeException e) {
            raw.sendMessage(new TextMessage("{\"t\":\"error\",\"message\":\"Unknown player\"}"));
            raw.close(CloseStatus.POLICY_VIOLATION.withReason("Unknown player"));
            return;
        }
        if (p.isBanned()) { raw.close(CloseStatus.POLICY_VIOLATION.withReason("Banned")); return; }
        RoomService.PlayerInfo me = new RoomService.PlayerInfo(p.getId(), p.getName(), shop.loadout(p));
        raw.getAttributes().put(PLAYER, me);
        WebSocketSession safe = new ConcurrentWebSocketSessionDecorator(raw, 5000, 256 * 1024);
        WebSocketSession old = sessions.put(p.getId(), safe);
        if (old != null && old.isOpen() && old != safe) {
            try { old.close(CloseStatus.NORMAL.withReason("Opened somewhere else")); } catch (IOException ignored) { }
        }
        send(p.getId(), Map.of("t", "hello", "you", p.getId().toString()));
    }

    @Override
    public void afterConnectionClosed(WebSocketSession raw, CloseStatus status) {
        RoomService.PlayerInfo me = (RoomService.PlayerInfo) raw.getAttributes().get(PLAYER);
        if (me == null) return;
        WebSocketSession current = sessions.get(me.id());
        // only when this was the player's current connection (a replaced one closing does not count)
        if (current instanceof ConcurrentWebSocketSessionDecorator d && d.getDelegate() == raw) {
            sessions.remove(me.id());
            rooms.disconnected(me.id());
        }
    }

    @Override
    public void send(UUID player, Map<String, Object> message) {
        WebSocketSession s = sessions.get(player);
        if (s == null || !s.isOpen()) return;
        try {
            s.sendMessage(new TextMessage(json.writeValueAsString(message)));
        } catch (IOException | IllegalStateException e) {
            log.debug("send to {} failed: {}", player, e.getMessage());
        }
    }
}
