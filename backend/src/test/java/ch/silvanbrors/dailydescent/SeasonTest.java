package ch.silvanbrors.dailydescent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.season.SeasonCatalog;
import ch.silvanbrors.dailydescent.season.SeasonService;
import com.jayway.jsonpath.JsonPath;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HexFormat;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:season;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false",
        "dd.pay.stripe-secret=sk_test_dummy", "dd.pay.webhook-secret=whsec_test", "dd.pay.api-base=http://127.0.0.1:9"})
@AutoConfigureMockMvc
class SeasonTest {

    @Autowired
    MockMvc mvc;

    @Autowired
    SeasonService seasons;

    @Autowired
    SeasonCatalog catalog;

    @Autowired
    JdbcTemplate jdbc;

    record P(String token, UUID id) {
    }

    @Test
    void xpFillsTiersAndClaimingPaysTheFreeTrackOnly() throws Exception {
        P p = player("Uma");
        long before = coins(p);
        seasons.addXp(p.id(), catalog.xpPerTier() * 3 + 10);
        mvc.perform(get("/api/season").header("X-Player-Token", p.token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.tier").value(3)).andExpect(jsonPath("$.premium").value(false))
                .andExpect(jsonPath("$.buyEnabled").value(true)).andExpect(jsonPath("$.tiers.length()").value(catalog.tiers()))
                .andExpect(jsonPath("$.packs.length()").value(catalog.packs().size()));
        mvc.perform(post("/api/season/claim").header("X-Player-Token", p.token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.got.length()").value(3)).andExpect(jsonPath("$.claimedFree").value(3))
                .andExpect(jsonPath("$.claimedPremium").value(0));
        long free = 0;
        for (int n = 1; n <= 3; n++) free += catalog.reward(seasons.current(), n, false).coins();
        assertEquals(before + free, coins(p));
        // nothing twice
        mvc.perform(post("/api/season/claim").header("X-Player-Token", p.token())).andExpect(jsonPath("$.got.length()").value(0));
        assertEquals(before + free, coins(p));
        // premium later: the premium tiers reached so far
        seasons.grantPremium(p.id(), seasons.current());
        mvc.perform(post("/api/season/claim").header("X-Player-Token", p.token())).andExpect(jsonPath("$.got.length()").value(3))
                .andExpect(jsonPath("$.claimedPremium").value(3));
    }

    @Test
    void seasonItemsAreNotForSaleAndPacksCostCoins() throws Exception {
        P p = player("Vera");
        jdbc.update("UPDATE players SET coins = 5000 WHERE id = ?", p.id());
        mvc.perform(post("/api/players/me/items").header("X-Player-Token", p.token()).contentType(MediaType.APPLICATION_JSON).content("{\"itemId\":\"jacket-aurora\"}"))
                .andExpect(status().isForbidden());
        SeasonCatalog.Pack pack = catalog.pack("pack-retro").orElseThrow();
        mvc.perform(post("/api/season/packs/pack-retro").header("X-Player-Token", p.token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.packs[?(@.id == 'pack-retro')].owned").value(true));
        assertEquals(5000 - pack.coins(), coins(p));
        String owned = jdbc.queryForObject("SELECT owned FROM players WHERE id = ?", String.class, p.id());
        for (String item : pack.items()) assertTrue(owned.contains(item), owned);
        mvc.perform(post("/api/season/packs/pack-retro").header("X-Player-Token", p.token())).andExpect(status().isConflict());
        jdbc.update("UPDATE players SET coins = 10 WHERE id = ?", p.id());
        mvc.perform(post("/api/season/packs/pack-gold").header("X-Player-Token", p.token())).andExpect(status().isConflict());
    }

    @Test
    void aPaidCheckoutGivesPremiumOnceAndBadSignaturesAreRefused() throws Exception {
        P p = player("Wim");
        String payload = "{\"type\":\"checkout.session.completed\",\"data\":{\"object\":{\"id\":\"cs_test_1\",\"payment_status\":\"paid\",\"amount_total\":290,\"currency\":\"chf\","
                + "\"metadata\":{\"player\":\"" + p.id() + "\",\"kind\":\"pass\",\"ref\":\"" + seasons.current() + "\"}}}}";
        mvc.perform(post("/api/pay/webhook").content(payload).contentType(MediaType.APPLICATION_JSON).header("Stripe-Signature", "t=1,v1=00"))
                .andExpect(status().isBadRequest());
        for (int i = 0; i < 2; i++) { // Stripe may send it twice
            mvc.perform(post("/api/pay/webhook").content(payload).contentType(MediaType.APPLICATION_JSON).header("Stripe-Signature", sign(payload)))
                    .andExpect(status().isOk());
        }
        mvc.perform(get("/api/season").header("X-Player-Token", p.token())).andExpect(jsonPath("$.premium").value(true));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM purchases WHERE stripe_session = 'cs_test_1'", Integer.class));
        // a pack bought for money: its items
        String pack = payload.replace("cs_test_1", "cs_test_2").replace("\"kind\":\"pass\"", "\"kind\":\"pack\"").replace("\"ref\":\"" + seasons.current() + "\"", "\"ref\":\"pack-neon\"");
        mvc.perform(post("/api/pay/webhook").content(pack).contentType(MediaType.APPLICATION_JSON).header("Stripe-Signature", sign(pack))).andExpect(status().isOk());
        assertTrue(jdbc.queryForObject("SELECT owned FROM players WHERE id = ?", String.class, p.id()).contains("trail-neon"));
        // unpaid (TWINT still pending): nothing yet
        String pending = payload.replace("cs_test_1", "cs_test_3").replace("\"paid\"", "\"unpaid\"");
        mvc.perform(post("/api/pay/webhook").content(pending).contentType(MediaType.APPLICATION_JSON).header("Stripe-Signature", sign(pending))).andExpect(status().isOk());
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM purchases WHERE stripe_session = 'cs_test_3'", Integer.class));
        // the payment page cannot be reached here: a clear error, nothing granted
        mvc.perform(post("/api/pay/checkout").header("X-Player-Token", p.token()).contentType(MediaType.APPLICATION_JSON).content("{\"kind\":\"pass\"}"))
                .andExpect(status().isBadGateway());
        assertFalse(jdbc.queryForObject("SELECT COUNT(*) FROM purchases", Integer.class) > 2);
    }

    private static String sign(String payload) throws Exception {
        long t = Instant.now().getEpochSecond();
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec("whsec_test".getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return "t=" + t + ",v1=" + HexFormat.of().formatHex(mac.doFinal((t + "." + payload).getBytes(StandardCharsets.UTF_8)));
    }

    private P player(String name) throws Exception {
        String body = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"" + name + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return new P(JsonPath.read(body, "$.token"), UUID.fromString(JsonPath.read(body, "$.playerId")));
    }

    private long coins(P p) {
        return jdbc.queryForObject("SELECT coins FROM players WHERE id = ?", Long.class, p.id());
    }
}
