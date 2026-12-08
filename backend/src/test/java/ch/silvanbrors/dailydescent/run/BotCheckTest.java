package ch.silvanbrors.dailydescent.run;

import static org.mockito.Mockito.doReturn;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.PlayerController;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/**
 * Bots that ride the real game: a remote-controlled browser, analog steering, hundreds of whole daily runs.
 * People must not be caught: quick restarts and long pauses are fine. The clock is moved instead of waiting.
 */
@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:botcheck;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false",
        "dd.anticheat.max-daily-runs=3"})
@AutoConfigureMockMvc
class BotCheckTest {

    @Autowired
    MockMvc mvc;
    @MockitoSpyBean
    GameClock clock;
    final ObjectMapper json = new ObjectMapper();
    /** noon UTC, so no test crosses midnight */
    final Instant t0 = LocalDate.now(ZoneOffset.UTC).atTime(12, 0).toInstant(ZoneOffset.UTC);

    @AfterEach
    void resetClock() {
        Mockito.reset(clock);
    }

    @Test
    void remoteControlledBrowserCannotStart() throws Exception {
        String token = player("Webdriver");
        start(token, "daily", true).andExpect(status().isUnprocessableEntity());
        start(token, "daily", false).andExpect(status().isOk());
    }

    @Test
    void wholeDailyRunsAreLimitedPerDay() throws Exception {
        at(t0);
        String token = player("Grinder");
        Instant t = t0;
        for (int i = 0; i < 3; i++) { // three whole runs: 40 s each
            String runId = runId(start(token, "daily", false));
            t = t.plusSeconds(40); at(t);
            submit(token, runId, 39_000, 0).andExpect(status().isOk());
        }
        start(token, "daily", false).andExpect(status().isTooManyRequests());
        start(token, "endless", false).andExpect(status().isOk());
        start(player("Other"), "daily", false).andExpect(status().isOk());
    }

    @Test
    void quickRestartsDoNotCount() throws Exception {
        at(t0);
        String token = player("Restarter");
        Instant t = t0;
        for (int i = 0; i < 20; i++) { // crashed after a few seconds, pressed R
            String runId = runId(start(token, "daily", false));
            t = t.plusSeconds(5); at(t);
            submit(token, runId, 4_000, 0).andExpect(status().isOk());
        }
        for (int i = 0; i < 10; i++) runId(start(token, "daily", false)); // R mid-run: replaced, never submitted
        start(token, "daily", false).andExpect(status().isOk());
    }

    @Test
    void longPauseIsFine() throws Exception {
        at(t0);
        String token = player("Pauser");
        String runId = runId(start(token, "daily", false));
        at(t0.plusSeconds(45 * 60)); // 45 s of riding with a 44 min lunch break in the middle
        submit(token, runId, 45_000, 0).andExpect(status().isOk());
    }

    @Test
    void analogSteeringIsRejected() throws Exception {
        String token = player("Analog");
        submit(token, runId(start(token, "daily", false)), 0, 120).andExpect(status().isUnprocessableEntity());
        submit(token, runId(start(token, "daily", false)), 0, 0).andExpect(status().isOk());
    }

    private void at(Instant now) {
        doReturn(now).when(clock).now();
    }

    private String player(String name) throws Exception {
        String body = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"" + name + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json.readTree(body).get("token").asText();
    }

    private ResultActions start(String token, String mode, boolean automated) throws Exception {
        String key = mode.equals("daily") ? clock.today().toString() : clock.currentWeek();
        return mvc.perform(post("/api/runs/start").header(PlayerController.TOKEN_HEADER, token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"mode\":\"" + mode + "\",\"key\":\"" + key + "\",\"version\":" + RunRules.VERSION + ",\"automated\":" + automated + "}"));
    }

    private String runId(ResultActions started) throws Exception {
        return json.readTree(started.andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("runId").asText();
    }

    /** a DNF: only duration and the analog count matter */
    private ResultActions submit(String token, String runId, long durationMs, int analog) throws Exception {
        return mvc.perform(post("/api/runs/daily").header(PlayerController.TOKEN_HEADER, token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"runId\":\"" + runId + "\",\"value\":null,\"distance\":0,\"coins\":0,\"durationMs\":" + durationMs + ",\"analog\":" + analog + "}"));
    }
}
