package ch.silvanbrors.dailydescent;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.config.GameClock;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:test;DB_CLOSE_DELAY=-1")
@AutoConfigureMockMvc
class ApiTest {

    @Autowired
    MockMvc mvc;

    @Autowired
    GameClock clock;

    @Test
    void dailyRunLandsOnLeaderboard() throws Exception {
        String body = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Silvan\"}"))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        String token = JsonPath.read(body, "$.token");
        String today = clock.today().toString();

        mvc.perform(post("/api/runs/daily").header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"key\":\"" + today + "\",\"value\":91234,\"distance\":2200,\"coins\":12,\"durationMs\":92000}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rank").value(1))
                .andExpect(jsonPath("$.coins").value(12));

        mvc.perform(get("/api/leaderboard/daily").param("key", today))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].name").value("Silvan"))
                .andExpect(jsonPath("$[0].value").value(91234));
    }

    @Test
    void impossibleTimeIsRejected() throws Exception {
        String body = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Cheater\"}"))
                .andReturn().getResponse().getContentAsString();
        String token = JsonPath.read(body, "$.token");
        mvc.perform(post("/api/runs/daily").header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"key\":\"" + clock.today() + "\",\"value\":5000,\"distance\":2200,\"coins\":0,\"durationMs\":5000}"))
                .andExpect(status().isUnprocessableEntity());
    }

    @Test
    void missingTokenIsUnauthorized() throws Exception {
        mvc.perform(get("/api/players/me")).andExpect(status().isUnauthorized());
    }
}
