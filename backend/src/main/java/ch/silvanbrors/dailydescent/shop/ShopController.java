package ch.silvanbrors.dailydescent.shop;

import ch.silvanbrors.dailydescent.player.PlayerController;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.Map;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/players/me")
public class ShopController {
    private final ShopService shop;
    private final PlayerController players;

    public ShopController(ShopService shop, PlayerController players) {
        this.shop = shop;
        this.players = players;
    }

    /** Buy an item with coins → the updated profile. */
    @PostMapping("/items")
    public PlayerController.PlayerResponse buy(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token,
                                               @Valid @RequestBody BuyRequest request) {
        return players.response(shop.buy(token, request.itemId()));
    }

    /** Wear owned or free items, e.g. {"jacket": "jacket-green"} → the updated profile. */
    @PutMapping("/loadout")
    public PlayerController.PlayerResponse equip(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token,
                                                 @RequestBody @Size(max = 24) Map<String, String> loadout) {
        return players.response(shop.equip(token, loadout));
    }

    public record BuyRequest(@NotBlank @Size(max = 32) String itemId) {
    }
}
