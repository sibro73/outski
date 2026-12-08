package ch.silvanbrors.dailydescent.room;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

/**
 * /ws/rooms for the race rooms. Browsers may open it from the game's own site and from the same origins the API
 * allows (dd.cors), e.g. the CrazyGames upload.
 */
@Configuration
@EnableWebSocket
public class RoomSocketConfig implements WebSocketConfigurer {

    private final RoomSocket socket;
    private final List<String> patterns = new ArrayList<>();

    public RoomSocketConfig(RoomSocket socket, @Value("${dd.cors.allowed-origins}") String[] origins,
                            @Value("${dd.cors.allowed-origin-patterns:}") String[] originPatterns) {
        this.socket = socket;
        // the game's own site: behind Render's proxy the server may see http while the browser says https, so it is
        // listed rather than left to the same-origin check
        patterns.addAll(List.of("https://outski.ch", "https://www.outski.ch"));
        patterns.addAll(Arrays.stream(origins).filter(o -> !o.isBlank()).toList());
        patterns.addAll(Arrays.stream(originPatterns).filter(o -> !o.isBlank()).toList());
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(socket, "/ws/rooms").setAllowedOriginPatterns(patterns.toArray(String[]::new));
    }
}
