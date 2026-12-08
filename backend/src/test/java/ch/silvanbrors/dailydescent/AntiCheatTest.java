package ch.silvanbrors.dailydescent;

import static org.mockito.Mockito.doReturn;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.run.RunRules;
import com.jayway.jsonpath.JsonPath;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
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
 * Made-up results sent straight to the API (curl) must not reach the leaderboard. The clock is moved instead of
 * waiting: T0 is a fixed noon UTC, so no test crosses midnight.
 */
@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:anticheat;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false",
        "dd.admin.token=admin-secret"})
@AutoConfigureMockMvc
class AntiCheatTest {

    static final String ADMIN = "X-Admin-Token", SECRET = "admin-secret", REJECTED = "Run not accepted";

    @Autowired
    MockMvc mvc;

    @MockitoSpyBean
    GameClock clock;

    /** Noon UTC on a fixed day: a different day per test class run is not needed, every player is new. */
    Instant t0 = LocalDate.now(ZoneOffset.UTC).atTime(12, 0).toInstant(ZoneOffset.UTC);

    @AfterEach
    void resetClock() {
        Mockito.reset(clock);
    }

    @Test
    void legitimateRunGoesThroughWithItsDetails() throws Exception {
        at(t0);
        String token = createPlayer("Honest");
        String runId = startRun(token, "daily", today());
        at(t0.plusSeconds(52)); // intro + 45.2 s run + a moment for the result
        submit(token, "daily", runId, 45_200, 960, 30, 45_600)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.best").value(45_200));
        mvc.perform(get("/api/admin/leaderboard/daily").param("key", today()).header(ADMIN, SECRET))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.name == 'Honest')].time_ms").value(45_200))
                .andExpect(jsonPath("$[?(@.name == 'Honest')].best_duration_ms").value(45_600))
                .andExpect(jsonPath("$[?(@.name == 'Honest')].best_started_at").isNotEmpty())
                .andExpect(jsonPath("$[?(@.name == 'Honest')].best_finished_at").isNotEmpty());
    }

    @Test
    void timeFasterThanTheMinimumIsRejected() throws Exception {
        at(t0);
        String token = createPlayer("Zoomer");
        String runId = startRun(token, "daily", today());
        at(t0.plusSeconds(34)); // waited like a real run would take, but 33.6 s is below the 38 s minimum
        submit(token, "daily", runId, 33_600, 960, 0, 33_600)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(status().reason(REJECTED)); // generic: no hint which check failed
        assertNotOnLeaderboard("Zoomer");
    }

    @Test
    void durationLongerThanTheTimeSinceTheStartIsRejected() throws Exception {
        at(t0);
        String token = createPlayer("Hasty");
        String runId = startRun(token, "daily", today());
        at(t0.plusSeconds(10)); // claims a 45 s run 10 s after the start
        submit(token, "daily", runId, 45_000, 960, 0, 45_000).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void runSubmittedFarLaterThanItsDurationIsRejected() throws Exception {
        at(t0);
        String token = createPlayer("Sleeper");
        String runId = startRun(token, "daily", today());
        at(t0.plusSeconds(3 * 3600)); // 45 s run, but 3 hours since the start: more than any pause (a 20 min pause is fine, BotCheckTest)
        submit(token, "daily", runId, 45_000, 960, 0, 45_000).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void secondFinishOfTheSameRunIsRejected() throws Exception {
        at(t0);
        String token = createPlayer("Twice");
        String runId = startRun(token, "daily", today());
        at(t0.plusSeconds(50));
        submit(token, "daily", runId, 46_000, 960, 0, 46_500).andExpect(status().isOk());
        submit(token, "daily", runId, 45_000, 960, 0, 46_500).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void runOfAnotherPlayerIsRejectedAndStaysUsableForItsOwner() throws Exception {
        at(t0);
        String owner = createPlayer("Owner"), thief = createPlayer("Thief");
        String runId = startRun(owner, "daily", today());
        at(t0.plusSeconds(50));
        submit(thief, "daily", runId, 45_000, 960, 0, 46_000).andExpect(status().isUnprocessableEntity());
        submit(owner, "daily", runId, 47_000, 960, 0, 47_500).andExpect(status().isOk());
    }

    @Test
    void expiredRunIsRejected() throws Exception {
        at(t0);
        String token = createPlayer("Latecomer");
        String runId = startRun(token, "endless", clock.currentWeek());
        at(t0.plus(2, ChronoUnit.HOURS).plusSeconds(60));
        submit(token, "endless", runId, 1200, 1000, 10, 7_200_000).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void endlessDistanceMustFitTheTime() throws Exception {
        at(t0);
        String token = createPlayer("Rocket");
        String runId = startRun(token, "endless", clock.currentWeek());
        at(t0.plusSeconds(60));
        // 60 s at 29 m/s x 1.2 is ~2100 m at most
        submit(token, "endless", runId, 5000, 5000, 0, 60_000).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void onlyTheNewestThreeRunsStayOpen() throws Exception {
        at(t0);
        String token = createPlayer("Hoarder");
        String first = startRun(token, "daily", today());
        at(t0.plusSeconds(1));
        String second = startRun(token, "daily", today());
        startRun(token, "daily", today());
        startRun(token, "daily", today()); // fourth open run: the first one is dropped
        at(t0.plusSeconds(55));
        submit(token, "daily", first, 46_000, 960, 0, 46_500).andExpect(status().isUnprocessableEntity());
        submit(token, "daily", second, 46_000, 960, 0, 46_500).andExpect(status().isOk());
    }

    @Test
    void yesterdaysMountainOnlyShortlyAfterMidnight() throws Exception {
        Instant midnight = LocalDate.now(ZoneOffset.UTC).atStartOfDay().toInstant(ZoneOffset.UTC);
        String yesterday = LocalDate.now(ZoneOffset.UTC).minusDays(1).toString();
        at(midnight.plusSeconds(10 * 60));
        String token = createPlayer("Nightowl");
        startRun(token, "daily", yesterday); // tab opened before midnight
        at(midnight.plusSeconds(45 * 60));
        start(token, "daily", yesterday, RunRules.VERSION).andExpect(status().isUnprocessableEntity());
        start(token, "daily", LocalDate.now(ZoneOffset.UTC).plusDays(1).toString(), RunRules.VERSION).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void bannedPlayerIsHiddenAndCannotStart() throws Exception {
        at(t0);
        String token = createPlayer("Banme");
        String playerId = playerId(token);
        String runId = startRun(token, "daily", today());
        at(t0.plusSeconds(50));
        submit(token, "daily", runId, 39_000, 960, 0, 46_000).andExpect(status().isOk());

        mvc.perform(put("/api/admin/players/" + playerId + "/ban").header(ADMIN, SECRET)).andExpect(status().isOk());
        assertNotOnLeaderboard("Banme");
        start(token, "daily", today(), RunRules.VERSION).andExpect(status().isForbidden());
        mvc.perform(get("/api/admin/leaderboard/daily").param("key", today()).header(ADMIN, SECRET))
                .andExpect(jsonPath("$[?(@.name == 'Banme')].banned").value(true));

        mvc.perform(delete("/api/admin/players/" + playerId + "/ban").header(ADMIN, SECRET)).andExpect(status().isOk());
        mvc.perform(get("/api/leaderboard/daily").param("key", today()))
                .andExpect(jsonPath("$[?(@.name == 'Banme')]").exists());
    }

    @Test
    void adminCanDeleteASingleResult() throws Exception {
        at(t0);
        String token = createPlayer("Deleteme");
        String runId = startRun(token, "daily", today());
        at(t0.plusSeconds(50));
        submit(token, "daily", runId, 44_000, 960, 0, 46_000).andExpect(status().isOk());
        String board = mvc.perform(get("/api/admin/leaderboard/daily").param("key", today()).param("limit", "500").header(ADMIN, SECRET))
                .andReturn().getResponse().getContentAsString();
        Number entryId = JsonPath.<java.util.List<Number>>read(board, "$[?(@.name == 'Deleteme')].entry_id").get(0);
        mvc.perform(delete("/api/admin/scores/daily/" + entryId).header(ADMIN, SECRET)).andExpect(status().isOk());
        mvc.perform(delete("/api/admin/scores/daily/" + entryId).header(ADMIN, SECRET)).andExpect(status().isNotFound());
        assertNotOnLeaderboard("Deleteme");
        mvc.perform(get("/api/admin/leaderboard/daily").header(ADMIN, "wrong")).andExpect(status().isUnauthorized());
    }

    // ---------- helpers ----------

    private void at(Instant now) {
        doReturn(now).when(clock).now();
    }

    private String today() {
        return clock.today().toString();
    }

    private void assertNotOnLeaderboard(String name) throws Exception {
        mvc.perform(get("/api/leaderboard/daily").param("key", today()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.name == '" + name + "')]").doesNotExist());
    }

    private String createPlayer(String name) throws Exception {
        String body = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"" + name + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.token");
    }

    private String playerId(String token) throws Exception {
        String body = mvc.perform(get("/api/players/me").header("X-Player-Token", token)).andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.playerId");
    }

    private ResultActions start(String token, String mode, String key, int version) throws Exception {
        return mvc.perform(post("/api/runs/start").header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"mode\":\"" + mode + "\",\"key\":\"" + key + "\",\"version\":" + version + "}"));
    }

    private String startRun(String token, String mode, String key) throws Exception {
        String body = start(token, mode, key, RunRules.VERSION).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.runId");
    }

    private ResultActions submit(String token, String mode, String runId, long value, long distance, int coins, long durationMs) throws Exception {
        return mvc.perform(post("/api/runs/" + mode).header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"runId\":\"" + runId + "\",\"value\":" + value + ",\"distance\":" + distance
                        + ",\"coins\":" + coins + ",\"durationMs\":" + durationMs + "}"));
    }
}
