package ch.silvanbrors.dailydescent.player;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class PlayerService {

    private final PlayerRepository players;
    private final SecureRandom random = new SecureRandom();
    private final NameFilter nameFilter = NameFilter.load();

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

    @Transactional(readOnly = true)
    public Player byId(UUID id) {
        return players.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown player"));
    }

    @Transactional
    public Player rename(String token, String name) {
        Player player = authenticate(token);
        checkName(name);
        player.setName(name.trim());
        return players.save(player);
    }

    /** Rejects names the filter does not allow (word list and rules: blocked-names.txt, NameFilter). */
    void checkName(String name) {
        if (!nameFilter.allowed(name)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "This name is not allowed");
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
