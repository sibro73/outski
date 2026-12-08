package ch.silvanbrors.dailydescent.room;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.TextWebSocketHandler;

/** The room protocol over a real WebSocket: sign in, create, join, start, positions, and which sites may connect. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"spring.datasource.url=jdbc:h2:mem:rooms;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false"})
class RoomSocketTest {

    @LocalServerPort
    int port;

    @Autowired
    TestRestTemplate http;

    final ObjectMapper json = new ObjectMapper();

    class Client extends TextWebSocketHandler {
        final BlockingQueue<Map<String, Object>> inbox = new LinkedBlockingQueue<>();
        WebSocketSession session;

        @Override
        protected void handleTextMessage(WebSocketSession s, TextMessage m) throws Exception {
            inbox.add(json.readValue(m.getPayload(), new TypeReference<>() { }));
        }

        Client open(String origin) throws Exception {
            WebSocketHttpHeaders h = new WebSocketHttpHeaders();
            h.setOrigin(origin);
            session = new StandardWebSocketClient().execute(this, h, URI.create("ws://localhost:" + port + "/ws/rooms")).get(5, TimeUnit.SECONDS);
            return this;
        }

        void send(Object... kv) throws Exception {
            Map<String, Object> m = new java.util.LinkedHashMap<>();
            for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
            session.sendMessage(new TextMessage(json.writeValueAsString(m)));
        }

        /** The next message of this type (others are skipped). */
        Map<String, Object> next(String type) throws Exception {
            long end = System.currentTimeMillis() + 5000;
            while (System.currentTimeMillis() < end) {
                Map<String, Object> m = inbox.poll(200, TimeUnit.MILLISECONDS);
                if (m != null && type.equals(m.get("t"))) return m;
            }
            throw new AssertionError("no " + type + " message");
        }
    }

    String token(String name) {
        @SuppressWarnings("unchecked")
        Map<String, Object> r = http.postForObject("/api/players", Map.of("name", name), Map.class);
        return (String) r.get("token");
    }

    @Test
    @SuppressWarnings("unchecked")
    void twoPlayersRaceInARoom() throws Exception {
        Client a = new Client().open("http://localhost:5173"), b = new Client().open("http://localhost:5173");
        a.send("t", "hello", "token", token("Anna"));
        b.send("t", "hello", "token", token("Ben"));
        a.next("hello"); b.next("hello");

        a.send("t", "create", "mode", "daily");
        String code = (String) a.next("room").get("code");
        b.send("t", "join", "code", code);
        Map<String, Object> room = b.next("room");
        List<Map<String, Object>> players = (List<Map<String, Object>>) room.get("players");
        assertEquals(List.of("Anna", "Ben"), players.stream().map(p -> p.get("name")).toList());
        assertTrue(((Map<String, Object>) players.get(0).get("look")).containsKey("jacket")); // the others' outfit, to draw them

        a.send("t", "start");
        assertEquals(1, b.next("go").get("round"));
        a.send("t", "pos", "x", 1.5, "d", 40, "y", 0.2, "r", 0.1);
        Map<String, Object> pos = b.next("pos");
        assertEquals(40.0, ((Number) pos.get("d")).doubleValue());

        a.send("t", "done", "value", 51000, "out", false);
        b.send("t", "done", "value", 0, "out", true);
        Map<String, Object> res;
        do res = a.next("room"); while (!"results".equals(res.get("state")));
        assertEquals("Anna", ((List<Map<String, Object>>) res.get("results")).get(0).get("name"));
    }

    @Test
    void unknownPlayersAndOtherSitesAreTurnedAway() throws Exception {
        Client c = new Client().open("http://localhost:5173");
        c.send("t", "hello", "token", "not-a-token");
        assertEquals("Unknown player", c.next("error").get("message"));
        assertThrows(Exception.class, () -> new Client().open("https://evil.example"));
        new Client().open("https://games.crazygames.com").session.close(); // the CrazyGames upload may connect
    }
}
