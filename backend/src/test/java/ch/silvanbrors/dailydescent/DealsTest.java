package ch.silvanbrors.dailydescent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.shop.DealService;
import ch.silvanbrors.dailydescent.shop.ShopCatalog;
import com.jayway.jsonpath.JsonPath;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:deals;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false"})
@AutoConfigureMockMvc
class DealsTest {

    @Autowired
    MockMvc mvc;

    @Autowired
    DealService deals;

    @Autowired
    ShopCatalog catalog;

    @Autowired
    JdbcTemplate jdbc;

    @Test
    void fourDealsADayTheSameForEveryoneWithinTheRules() {
        LocalDate day = LocalDate.of(2026, 12, 9);
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < 14; i++) {
            List<DealService.Deal> d = deals.dealsFor(day.plusDays(i));
            assertEquals(d, deals.dealsFor(day.plusDays(i)));
            assertEquals(4, d.size());
            assertEquals(4, d.stream().map(DealService.Deal::id).distinct().count());
            for (DealService.Deal x : d) {
                ShopCatalog.Item it = catalog.item(x.id()).orElseThrow();
                assertTrue(!it.pass() && it.price() >= 200 && it.price() == x.was(), x.toString());
                assertTrue(x.off() >= 20 && x.off() <= 40 && x.off() % 5 == 0, x.toString());
                assertEquals(0, x.price() % 5);
                assertTrue(x.price() < x.was());
                seen.add(x.id());
            }
        }
        assertTrue(seen.size() > 15, "two weeks bring variety: " + seen);
    }

    @Test
    void aDealCostsLessAndTheEndpointNeedsNoToken() throws Exception {
        mvc.perform(get("/api/shop/deals")).andExpect(status().isOk())
                .andExpect(jsonPath("$.deals.length()").value(4))
                .andExpect(jsonPath("$.endsInMs").isNumber());
        DealService.Deal d = deals.today().deals().get(0);
        String body = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"Dora\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String token = JsonPath.read(body, "$.token");
        UUID id = UUID.fromString(JsonPath.read(body, "$.playerId"));
        jdbc.update("UPDATE players SET coins = ? WHERE id = ?", d.price(), id); // just enough for the deal, not the full price
        mvc.perform(post("/api/players/me/items").header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"itemId\":\"" + d.id() + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.coins").value(0))
                .andExpect(jsonPath("$.owned[0]").value(d.id()));
    }
}
