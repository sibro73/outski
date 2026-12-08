package ch.silvanbrors.dailydescent.season;

import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.player.PlayerController;
import ch.silvanbrors.dailydescent.player.PlayerService;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/**
 * GET /api/season (your pass), POST /api/season/claim (take all reached tiers), POST /api/season/packs/{id} (a pack for
 * coins), POST /api/pay/checkout {kind: pass | pack, id} (a Stripe payment page: {url}), POST /api/pay/webhook (Stripe).
 */
@RestController
public class SeasonController {

    private final SeasonService seasons;
    private final PaymentService payments;
    private final PlayerService players;

    public SeasonController(SeasonService seasons, PaymentService payments, PlayerService players) {
        this.seasons = seasons;
        this.payments = payments;
        this.players = players;
    }

    @GetMapping("/api/season")
    public Map<String, Object> season(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token) {
        return seasons.view(players.authenticate(token), payments.enabled());
    }

    @PostMapping("/api/season/claim")
    public Map<String, Object> claim(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token) {
        Player p = players.authenticate(token);
        List<SeasonCatalog.Reward> got = seasons.claim(p);
        Map<String, Object> view = new java.util.LinkedHashMap<>(seasons.view(players.authenticate(token), payments.enabled()));
        view.put("got", got);
        return view;
    }

    @PostMapping("/api/season/packs/{id}")
    public Map<String, Object> pack(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token, @PathVariable String id) {
        seasons.buyPackWithCoins(players.authenticate(token), id);
        return seasons.view(players.authenticate(token), payments.enabled());
    }

    public record CheckoutRequest(String kind, String id) {
    }

    @PostMapping("/api/pay/checkout")
    public Map<String, String> checkout(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token, @RequestBody CheckoutRequest req) {
        return Map.of("url", payments.checkout(players.authenticate(token).getId(), req.kind(), req.id()));
    }

    @PostMapping("/api/pay/webhook")
    public Map<String, String> webhook(@RequestBody String payload, @RequestHeader(value = "Stripe-Signature", required = false) String signature) {
        payments.webhook(payload, signature);
        return Map.of("ok", "true");
    }
}
