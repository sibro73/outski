package ch.silvanbrors.dailydescent.season;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Real-money purchases with Stripe Checkout (card and TWINT, CHF): the season pass and packs. Off until the keys are set
 * (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET); then the game shows the buy buttons. Stripe calls the webhook when a payment
 * went through; only then is anything granted, once per checkout session.
 */
@Service
public class PaymentService {

    private static final Logger log = LoggerFactory.getLogger(PaymentService.class);
    static final String STRIPE_VERSION = "2026-09-30.endive"; // pinned: a new account default cannot break the checkout again
    static final long TOLERANCE_S = 300; // webhook signatures older than this are refused
    private final String secret, webhookSecret, publicUrl, apiBase;
    private final boolean twint;
    private final JdbcTemplate jdbc;
    private final SeasonService seasons;
    private final SeasonCatalog catalog;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final ObjectMapper json = new ObjectMapper();

    public PaymentService(@Value("${dd.pay.stripe-secret:}") String secret, @Value("${dd.pay.webhook-secret:}") String webhookSecret,
                          @Value("${dd.pay.public-url:https://outski.ch}") String publicUrl, @Value("${dd.pay.api-base:https://api.stripe.com}") String apiBase,
                          @Value("${dd.pay.twint:false}") boolean twint, JdbcTemplate jdbc, SeasonService seasons, SeasonCatalog catalog) {
        this.secret = secret.strip(); // a space or line break copied along with the key would break every call
        this.webhookSecret = webhookSecret.strip();
        this.publicUrl = publicUrl;
        this.apiBase = apiBase;
        this.twint = twint;
        this.jdbc = jdbc;
        this.seasons = seasons;
        this.catalog = catalog;
    }

    public boolean enabled() {
        return !secret.isBlank() && !webhookSecret.isBlank();
    }

    /** A Stripe Checkout page for the season pass (kind "pass") or a pack (kind "pack", id); returns its URL. */
    public String checkout(UUID player, String kind, String id) {
        if (!enabled()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Payments are not set up yet");
        String ref, name;
        int cents;
        if ("pass".equals(kind)) {
            ref = seasons.current(); name = "Outski season pass: " + catalog.name(ref); cents = catalog.passCents();
        } else if ("pack".equals(kind)) {
            SeasonCatalog.Pack p = catalog.pack(String.valueOf(id)).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown pack"));
            ref = p.id(); name = "Outski pack: " + p.name(); cents = p.chfCents();
        } else throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown purchase");
        Map<String, String> f = new LinkedHashMap<>();
        f.put("mode", "payment");
        f.put("success_url", publicUrl + "/?pay=ok");
        f.put("cancel_url", publicUrl + "/?pay=cancel");
        f.put("client_reference_id", player.toString());
        // Stripe API 2026-09-30.endive removed payment_method_types; allowed_payment_method_types filters the Dashboard's methods
        f.put("allowed_payment_method_types[0]", "card");
        if (twint) f.put("allowed_payment_method_types[1]", "twint"); // only once TWINT is switched on in the Stripe account
        f.put("line_items[0][quantity]", "1");
        f.put("line_items[0][price_data][currency]", "chf");
        f.put("line_items[0][price_data][unit_amount]", String.valueOf(cents));
        f.put("line_items[0][price_data][product_data][name]", name);
        f.put("metadata[player]", player.toString());
        f.put("metadata[kind]", kind);
        f.put("metadata[ref]", ref);
        String body = f.entrySet().stream().map(e -> enc(e.getKey()) + "=" + enc(e.getValue())).collect(Collectors.joining("&"));
        try {
            HttpResponse<String> res = http.send(HttpRequest.newBuilder(URI.create(apiBase + "/v1/checkout/sessions"))
                    .header("Authorization", "Bearer " + secret).header("Stripe-Version", STRIPE_VERSION).header("Content-Type", "application/x-www-form-urlencoded")
                    .timeout(Duration.ofSeconds(20)).POST(HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.ofString());
            JsonNode j = json.readTree(res.body());
            if (res.statusCode() / 100 != 2 || !j.hasNonNull("url")) {
                log.warn("Stripe checkout failed: {} {}", res.statusCode(), j.path("error").path("message").asText());
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The payment page could not be opened, try again later");
            }
            return j.get("url").asText();
        } catch (IOException | IllegalArgumentException e) {
            log.warn("Stripe checkout failed: {}", e.toString()); // the reason (never the key) for the server log
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The payment page could not be opened, try again later");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Try again");
        }
    }

    /** Stripe's call: checks the signature, then grants a paid checkout once. */
    @Transactional
    public void webhook(String payload, String signature) {
        if (!enabled()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Payments are not set up");
        if (!validSignature(payload, signature, webhookSecret, Instant.now().getEpochSecond())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Bad signature");
        JsonNode ev;
        try { ev = json.readTree(payload); } catch (IOException e) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Bad payload"); }
        String type = ev.path("type").asText();
        if (!type.equals("checkout.session.completed") && !type.equals("checkout.session.async_payment_succeeded")) return;
        JsonNode s = ev.path("data").path("object");
        if (!"paid".equals(s.path("payment_status").asText())) return; // TWINT may confirm later (async_payment_succeeded)
        fulfil(s.path("id").asText(), s.path("metadata"), s.path("amount_total").asInt(), s.path("currency").asText("chf"));
    }

    void fulfil(String session, JsonNode meta, int cents, String currency) {
        UUID player;
        try { player = UUID.fromString(meta.path("player").asText()); } catch (IllegalArgumentException e) { log.warn("checkout {} without a player", session); return; }
        String kind = meta.path("kind").asText(), ref = meta.path("ref").asText();
        if (jdbc.queryForObject("SELECT COUNT(*) FROM purchases WHERE stripe_session = ?", Integer.class, session) > 0) return; // sent twice
        jdbc.update("INSERT INTO purchases (stripe_session, player_id, kind, ref, amount_cents, currency, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                session, player, kind, ref, cents, currency, Timestamp.from(Instant.now()));
        if (kind.equals("pass")) seasons.grantPremium(player, ref);
        else if (kind.equals("pack")) seasons.grantPack(player, ref);
        log.info("purchase {} {} for {}: {} {}", kind, ref, player, cents, currency);
    }

    /** Stripe-Signature: "t=<unix>,v1=<hex hmac-sha256 of t.payload>" (several v1 possible), not older than TOLERANCE_S. */
    static boolean validSignature(String payload, String header, String secret, long now) {
        if (header == null || secret.isBlank()) return false;
        long t = -1;
        java.util.List<String> sigs = new java.util.ArrayList<>();
        for (String part : header.split(",")) {
            String[] kv = part.trim().split("=", 2);
            if (kv.length != 2) continue;
            if (kv[0].equals("t")) try { t = Long.parseLong(kv[1]); } catch (NumberFormatException e) { return false; }
            if (kv[0].equals("v1")) sigs.add(kv[1]);
        }
        if (t < 0 || Math.abs(now - t) > TOLERANCE_S) return false;
        byte[] want;
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            want = mac.doFinal((t + "." + payload).getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            return false;
        }
        for (String s : sigs) {
            try { if (MessageDigest.isEqual(want, HexFormat.of().parseHex(s))) return true; } catch (IllegalArgumentException ignored) { }
        }
        return false;
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }
}
