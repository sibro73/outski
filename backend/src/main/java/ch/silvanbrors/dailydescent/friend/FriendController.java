package ch.silvanbrors.dailydescent.friend;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.PlayerController;
import ch.silvanbrors.dailydescent.player.PlayerService;
import ch.silvanbrors.dailydescent.shop.ShopService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Friends of the signed-in player (header X-Player-Token):
 * GET /api/friends (your code, friends, requests in and out), POST /api/friends {code} (send a request),
 * POST /api/friends/player/{id} (send a request to a player you raced with),
 * POST /api/friends/{id}/accept, DELETE /api/friends/{id} (remove, decline or take back),
 * GET /api/friends/leaderboard/{daily|endless}?key= (you and your friends).
 */
@RestController
@RequestMapping("/api/friends")
public class FriendController {

    private final FriendService friends;
    private final PlayerService players;
    private final GameClock clock;
    private final ShopService shop;

    public FriendController(FriendService friends, PlayerService players, GameClock clock, ShopService shop) {
        this.friends = friends;
        this.players = players;
        this.clock = clock;
        this.shop = shop;
    }

    public record CodeRequest(@NotBlank @Size(max = 12) String code) {
    }

    @GetMapping
    public FriendService.Overview overview(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token) {
        return friends.overview(me(token));
    }

    @PostMapping
    public FriendService.Overview request(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token,
                                          @Valid @RequestBody CodeRequest body) {
        return friends.requestByCode(me(token), body.code());
    }

    /** A request to a player you met, e.g. in a race room (no code needed). */
    @PostMapping("/player/{id}")
    public FriendService.Overview requestPlayer(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token, @PathVariable UUID id) {
        return friends.request(me(token), id);
    }

    @PostMapping("/{id}/accept")
    public FriendService.Overview accept(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token, @PathVariable UUID id) {
        return friends.accept(me(token), id);
    }

    @DeleteMapping("/{id}")
    public FriendService.Overview remove(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token, @PathVariable UUID id) {
        return friends.remove(me(token), id);
    }

    /** A friend's card (stats); the outfit comes with it, for the 3D figure. */
    @GetMapping("/{id}/stats")
    public Map<String, Object> stats(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token, @PathVariable UUID id) {
        UUID me = me(token);
        FriendService.Stats s = friends.stats(me, id, clock.today(), clock.currentWeek());
        Map<String, Object> out = new java.util.LinkedHashMap<>();
        out.put("stats", s);
        out.put("look", shop.loadout(players.byId(id)));
        return out;
    }

    @GetMapping("/leaderboard/{mode}")
    public List<FriendService.Entry> leaderboard(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token,
                                                 @PathVariable String mode, @RequestParam(required = false) String key) {
        UUID me = me(token);
        return switch (mode) {
            case "daily" -> friends.daily(me, day(key));
            case "endless" -> friends.endless(me, key == null ? clock.currentWeek() : key);
            case "rooms" -> friends.roomWins(me, key == null ? clock.currentWeek() : key);
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown mode");
        };
    }

    private UUID me(String token) {
        return players.authenticate(token).getId();
    }

    private LocalDate day(String key) {
        try {
            return key == null ? clock.today() : LocalDate.parse(key);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid date");
        }
    }
}
