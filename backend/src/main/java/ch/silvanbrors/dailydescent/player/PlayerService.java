package ch.silvanbrors.dailydescent.player;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class PlayerService {

    private final PlayerRepository players;
    private final SecureRandom random = new SecureRandom();
    private final List<String> blockedNames = loadBlockedNames();

    public PlayerService(PlayerRepository players) {
        this.players = players;
    }

    /** Creates a player and returns it together with the plain token (shown to the client once). */
    @Transactional
    public Created create(String name) {
        checkName(name);
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        Player player = players.save(new Player(name.trim(), hash(token)));
        return new Created(player, token);
    }

    // noRollbackFor: callers with noRollbackFor would otherwise fail with UnexpectedRollbackException (500) instead of 401
    @Transactional(readOnly = true, noRollbackFor = ResponseStatusException.class)
    public Player authenticate(String token) {
        if (token == null || token.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Missing token");
        }
        return players.findByTokenHash(hash(token))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Unknown player"));
    }

    @Transactional
    public Player rename(String token, String name) {
        Player player = authenticate(token);
        checkName(name);
        player.setName(name.trim());
        return players.save(player);
    }

    /** Rejects names where a word contains an entry of blocked-names.txt, also when written with digits. */
    void checkName(String name) {
        String n = name.toLowerCase(Locale.ROOT)
                .replace('0', 'o').replace('1', 'i').replace('3', 'e').replace('4', 'a')
                .replace('5', 's').replace('7', 't');
        // per word (split at space _ . -), so first and last name do not merge: "Lukas Hitz" is fine
        if (Arrays.stream(n.split("[^\\p{L}]+")).anyMatch(w -> blockedNames.stream().anyMatch(w::contains))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "This name is not allowed");
        }
    }

    private static List<String> loadBlockedNames() {
        try (InputStream in = PlayerService.class.getResourceAsStream("/blocked-names.txt")) {
            if (in == null) {
                throw new IllegalStateException("blocked-names.txt missing from the classpath");
            }
            return new String(in.readAllBytes(), StandardCharsets.UTF_8).lines()
                    .map(String::trim)
                    .filter(l -> !l.isEmpty() && !l.startsWith("#"))
                    .map(l -> l.toLowerCase(Locale.ROOT))
                    .toList();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    static String hash(String token) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public record Created(Player player, String token) {
    }
}
