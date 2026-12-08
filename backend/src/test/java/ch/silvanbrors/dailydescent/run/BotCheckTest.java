package ch.silvanbrors.dailydescent.run;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.PlayerController;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** Bots that ride the real game: a remote-controlled browser, analog steering, hundreds of daily runs. */
@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:botcheck;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false",
        "dd.anticheat.max-daily-starts=3"})
@AutoConfigureMockMvc
class BotCheckTest {

    @Autowired
    MockMvc mvc;
    @Autowired
    GameClock clock;
    final ObjectMapper json = new ObjectMapper();

    @Test
    void remoteControlledBrowserCannotStart() throws Exception {
        String token = player("Webdriver");
        start(token, "daily", today(), true).andExpect(status().isUnprocessableEntity());
        start(token, "daily", today(), false).andExpect(status().isOk());
    }

    @Test
    void dailyStartsAreLimitedPerDay() throws Exception {
        String token = player("Grinder");
        for (int i = 0; i < 3; i++) start(token, "daily", today(), false).andExpect(status().isOk());
        start(token, "daily", today(), false).andExpect(status().isTooManyRequests());
        start(token, "endless", clock.currentWeek(), false).andExpect(status().isOk());
        start(player("Other"), "daily", today(), false).andExpect(status().isOk());
    }

    @Test
    void analogSteeringIsRejected() throws Exception {
        String token = player("Analog");
        submit(token, runId(start(token, "daily", today(), false)), 120).andExpect(status().isUnprocessableEntity());
        submit(token, runId(start(token, "daily", today(), false)), 0).andExpect(status().isOk());
    }

    private String today() {
        return clock.today().toString();
    }

    private String player(String name) throws Exception {
        String body = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"" + name + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json.readTree(body).get("token").asText();
    }

    private ResultActions start(String token, String mode, String key, boolean automated) throws Exception {
        return mvc.perform(post("/api/runs/start").header(PlayerController.TOKEN_HEADER, token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"mode\":\"" + mode + "\",\"key\":\"" + key + "\",\"version\":" + RunRules.VERSION + ",\"automated\":" + automated + "}"));
    }

    private String runId(ResultActions started) throws Exception {
        JsonNode r = json.readTree(started.andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        return r.get("runId").asText();
    }

    /** a DNF right after the start: only the analog count matters */
    private ResultActions submit(String token, String runId, int analog) throws Exception {
        return mvc.perform(post("/api/runs/daily").header(PlayerController.TOKEN_HEADER, token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"runId\":\"" + runId + "\",\"value\":null,\"distance\":0,\"coins\":0,\"durationMs\":0,\"analog\":" + analog + "}"));
    }
}
