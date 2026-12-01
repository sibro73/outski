package ch.silvanbrors.dailydescent.player;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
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

    public PlayerController(PlayerService service) {
        this.service = service;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public CreatedResponse create(@Valid @RequestBody NameRequest request) {
        PlayerService.Created created = service.create(request.name());
        return new CreatedResponse(created.player().getId(), created.token());
    }

    @GetMapping("/me")
    public PlayerResponse me(@RequestHeader(value = TOKEN_HEADER, required = false) String token) {
        return PlayerResponse.of(service.authenticate(token));
    }

    @PutMapping("/me")
    public PlayerResponse rename(@RequestHeader(value = TOKEN_HEADER, required = false) String token,
                                 @Valid @RequestBody NameRequest request) {
        return PlayerResponse.of(service.rename(token, request.name()));
    }

    public record NameRequest(
            @NotBlank @Size(min = 2, max = 16) @Pattern(regexp = "^[\\p{L}\\p{N} _.\\-]+$") String name) {
    }

    public record CreatedResponse(UUID playerId, String token) {
    }

    public record PlayerResponse(UUID playerId, String name, long coins) {
        static PlayerResponse of(Player p) {
            return new PlayerResponse(p.getId(), p.getName(), p.getCoins());
        }
    }
}
