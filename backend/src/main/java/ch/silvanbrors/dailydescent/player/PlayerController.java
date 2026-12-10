package ch.silvanbrors.dailydescent.player;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import ch.silvanbrors.dailydescent.auth.Mailer;
import ch.silvanbrors.dailydescent.shop.ShopService;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/players")
public class PlayerController {

    public static final String TOKEN_HEADER = "X-Player-Token";

    private final PlayerService service;
    private final ShopService shop;
    private final Mailer mailer;

    public PlayerController(PlayerService service, ShopService shop, Mailer mailer) {
        this.service = service;
        this.shop = shop;
        this.mailer = mailer;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public CreatedResponse create(@Valid @RequestBody NameRequest request) {
        PlayerService.Created created = service.create(request.name());
        return new CreatedResponse(created.player().getId(), created.token());
    }

    @GetMapping("/me")
    public PlayerResponse me(@RequestHeader(value = TOKEN_HEADER, required = false) String token) {
        return response(service.authenticate(token));
    }

    @PutMapping("/me")
    public PlayerResponse rename(@RequestHeader(value = TOKEN_HEADER, required = false) String token,
                                 @Valid @RequestBody NameRequest request) {
        return response(service.rename(token, request.name()));
    }

    public record NameRequest(
            @NotBlank @Size(min = 2, max = 16) @Pattern(regexp = "^[\\p{L}\\p{N} _.\\-]+$") String name) {
    }

    public record CreatedResponse(UUID playerId, String token) {
    }

    /**
     * Profile incl. bought shop items and what the player wears (one item id per slot); email: the one saved for logging
     * in elsewhere (null: none yet), emailLogin: whether the server can send login links at all.
     */
    public record PlayerResponse(UUID playerId, String name, long coins, List<String> owned, Map<String, String> loadout, String email, boolean emailLogin) {
    }

    public PlayerResponse response(Player p) {
        return new PlayerResponse(p.getId(), p.getName(), p.getCoins(), shop.owned(p), shop.loadout(p), p.getEmail(), mailer.enabled());
    }
}
