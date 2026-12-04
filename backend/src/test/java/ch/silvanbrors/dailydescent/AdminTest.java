package ch.silvanbrors.dailydescent;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.run.RunRules;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:admin;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false",
        "dd.admin.token=test-admin-secret"})
@AutoConfigureMockMvc
class AdminTest {

    static final String ADMIN = "X-Admin-Token";

    @Autowired
    MockMvc mvc;

    @Autowired
    GameClock clock;

    @Test
    void playerCanBeFoundExportedAndDeletedWithAllResults() throws Exception {
        String created = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"Forget Me\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String token = JsonPath.read(created, "$.token"), id = JsonPath.read(created, "$.playerId");
        // an open run session, so deletion has to clean up more than the player row
        mvc.perform(post("/api/runs/start").header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"daily\",\"key\":\"" + clock.today() + "\",\"version\":" + RunRules.VERSION + "}"))
                .andExpect(status().isOk());

        mvc.perform(get("/api/admin/players").param("name", "forget me").header(ADMIN, "test-admin-secret"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(id));
        mvc.perform(get("/api/admin/players/" + id).header(ADMIN, "test-admin-secret"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.player.name").value("Forget Me"))
                .andExpect(jsonPath("$.run_sessions.length()").value(1));

        mvc.perform(delete("/api/admin/players/" + id).header(ADMIN, "test-admin-secret"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.players").value(1))
                .andExpect(jsonPath("$.run_sessions").value(1));

        mvc.perform(get("/api/players/me").header("X-Player-Token", token)).andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/admin/players/" + id).header(ADMIN, "test-admin-secret")).andExpect(status().isNotFound());
    }

    @Test
    void wrongOrMissingAdminTokenIsRejected() throws Exception {
        mvc.perform(get("/api/admin/players").param("name", "x")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/admin/players").param("name", "x").header(ADMIN, "guess")).andExpect(status().isUnauthorized());
    }
}
