package ch.silvanbrors.dailydescent.auth;

import ch.silvanbrors.dailydescent.player.PlayerController;
import ch.silvanbrors.dailydescent.player.PlayerService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Email login (LoginService): POST /api/auth/link {email} sends a link (header X-Player-Token optional: this device's
 * player gets the email if nobody has it yet); POST /api/auth/verify {token} or {email, code} logs this device in (its
 * own rider is merged in); POST /api/auth/logout
 * forgets this device's token.
 */
@RestController
@RequestMapping("/api/auth")
public class LoginController {

    private final LoginService logins;
    private final PlayerService players;

    public LoginController(LoginService logins, PlayerService players) {
        this.logins = logins;
        this.players = players;
    }

    public record LinkRequest(@NotBlank @Size(max = 254) String email) {
    }

    /** token: the secret from the link; or email + code from the mail. */
    public record VerifyRequest(@Size(max = 100) String token, @Size(max = 254) String email, @Size(max = 12) String code) {
    }

    /** Whether login links can be sent at all (a new device asks before it has a player). */
    @GetMapping
    public Map<String, Boolean> status() {
        return Map.of("enabled", logins.enabled());
    }

    @PostMapping("/link")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public Map<String, Boolean> link(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token, @Valid @RequestBody LinkRequest req) {
        logins.requestLink(req.email(), token);
        return Map.of("sent", true);
    }

    @PostMapping("/verify")
    public LoginService.Login verify(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String device, @Valid @RequestBody VerifyRequest req) {
        if (req.code() != null && !req.code().isBlank()) return logins.verifyCode(req.email(), req.code(), device);
        return logins.verify(req.token(), device);
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token) {
        players.dropDevice(token);
    }
}
