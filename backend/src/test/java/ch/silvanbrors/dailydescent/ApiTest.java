package ch.silvanbrors.dailydescent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.doReturn;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.run.RunRules;
import com.jayway.jsonpath.JsonPath;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:test;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false"})
@AutoConfigureMockMvc
class ApiTest {

    @Autowired
    MockMvc mvc;

    @MockitoSpyBean
    GameClock clock;

    @Test
    void dailyRunLandsOnLeaderboard() throws Exception {
        String token = createPlayer("Silvan");
        String today = clock.today().toString(); // before moving the clock, which could cross midnight
        String runId = startRun(token, "daily", today);
        secondsLater(100);

        String res = submit(token, "daily", runId, 91234, 2200, 12, 92000)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rank").value(1))
                .andReturn().getResponse().getContentAsString();
        assertEquals(12 + questRewards(res), (int) JsonPath.read(res, "$.coins"), "run coins plus the rewards of quests the run finished");

        mvc.perform(get("/api/leaderboard/daily").param("key", today))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].name").value("Silvan"))
                .andExpect(jsonPath("$[0].value").value(91234));
    }

    @Test
    void impossibleTimeIsRejected() throws Exception {
        String token = createPlayer("Cheater");
        String runId = startRun(token, "daily", clock.today().toString());
        secondsLater(10);
        submit(token, "daily", runId, 5000, 2200, 0, 5000).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void runLongerThanTimeSinceStartIsRejected() throws Exception {
        String token = createPlayer("Hasty");
        String runId = startRun(token, "daily", clock.today().toString());
        submit(token, "daily", runId, 91234, 2200, 0, 92000).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void runCanBeSubmittedOnlyOnce() throws Exception {
        String token = createPlayer("Twice");
        String runId = startRun(token, "endless", clock.currentWeek());
        secondsLater(60);
        submit(token, "endless", runId, 1500, 1200, 10, 50000).andExpect(status().isOk());
        submit(token, "endless", runId, 1500, 1200, 10, 50000).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void madeUpDistanceOnDnfIsRejected() throws Exception {
        String token = createPlayer("Farmer");
        String runId = startRun(token, "daily", clock.today().toString());
        mvc.perform(post("/api/runs/daily").header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"runId\":\"" + runId + "\",\"value\":null,\"distance\":15000,\"coins\":5000,\"durationMs\":0}"))
                .andExpect(status().isUnprocessableEntity());
    }

    @Test
    void unknownTokenOnSubmitIsUnauthorized() throws Exception {
        submit("nope", "daily", "00000000-0000-0000-0000-000000000000", 91234, 2200, 0, 92000)
                .andExpect(status().isUnauthorized());
    }

    @Test
    void closedMountainCannotBeStarted() throws Exception {
        String token = createPlayer("Late");
        start(token, "daily", clock.today().minusDays(2).toString(), RunRules.VERSION)
                .andExpect(status().isUnprocessableEntity());
    }

    @Test
    void outdatedGameVersionIsRefused() throws Exception {
        String token = createPlayer("Oldtab");
        start(token, "daily", clock.today().toString(), RunRules.VERSION - 1).andExpect(status().isConflict());
        mvc.perform(get("/api/runs/version")).andExpect(jsonPath("$.version").value(RunRules.VERSION));
    }

    @Test
    void blockedNameIsRejected() throws Exception {
        mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"Sh1t_Head\"}"))
                .andExpect(status().isBadRequest());
        createPlayer("Lukas Hitz"); // words are checked one by one, "lukashitz" would contain a blocked word
    }

    @Test
    void strongTrickRunIsAcceptedAbsurdScoreIsRejected() throws Exception {
        String token = createPlayer("Trickster");
        String week = clock.week(clock.today());
        // 1500 m with ~150 bonus points per metre: a strong run with many flips and spins
        String runId = startRun(token, "endless", week);
        secondsLater(70);
        submit(token, "endless", runId, 226_500, 1500, 40, 70_000).andExpect(status().isOk());
        // 1500 m with 2,000,000 points cannot come from the game
        String cheat = startRun(token, "endless", week);
        secondsLater(140);
        submit(token, "endless", cheat, 2_000_000, 1500, 40, 70_000).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void shopBuyAndEquip() throws Exception {
        String token = createPlayer("Shopper");
        mvc.perform(get("/api/players/me").header("X-Player-Token", token))
                .andExpect(jsonPath("$.owned.length()").value(0))
                .andExpect(jsonPath("$.loadout.jacket").value("jacket-red"));
        // no coins yet
        buy(token, "jacket-green").andExpect(status().isConflict());
        // earn 200 coins with a daily run
        String runId = startRun(token, "daily", clock.today().toString());
        secondsLater(95);
        String res = submit(token, "daily", runId, 91_234, 2200, 200, 92_000).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        buy(token, "jacket-green").andExpect(status().isOk())
                .andExpect(jsonPath("$.coins").value(140 + questRewards(res)))
                .andExpect(jsonPath("$.owned[0]").value("jacket-green"));
        buy(token, "jacket-green").andExpect(status().isConflict());       // already owned
        buy(token, "jacket-red").andExpect(status().isConflict());         // free items cannot be bought
        buy(token, "trail-rainbow").andExpect(status().isConflict());      // 1500 coins, not enough
        buy(token, "no-such-item").andExpect(status().isBadRequest());
        equip(token, "{\"jacket\":\"jacket-green\",\"skis\":\"skis-white\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.loadout.jacket").value("jacket-green"))
                .andExpect(jsonPath("$.loadout.helmet").value("helmet-navy"));
        equip(token, "{\"helmet\":\"helmet-gold\"}").andExpect(status().isForbidden());   // not owned
        equip(token, "{\"helmet\":\"jacket-blue\"}").andExpect(status().isBadRequest());  // wrong slot
        mvc.perform(get("/api/players/me").header("X-Player-Token", token))
                .andExpect(jsonPath("$.coins").value(140))
                .andExpect(jsonPath("$.loadout.jacket").value("jacket-green"));
    }

    @Test
    void videoDataDoesNotExistWithoutVideoToken() throws Exception {
        mvc.perform(get("/api/video/daily/" + clock.today()).header("X-Video-Token", "")).andExpect(status().isNotFound());
        mvc.perform(get("/api/video/endless/" + clock.currentWeek())).andExpect(status().isNotFound());
    }

    @Test
    void missingTokenIsUnauthorized() throws Exception {
        mvc.perform(get("/api/players/me")).andExpect(status().isUnauthorized());
    }

    /** Coins of the daily quests a run finished (in a run response): which quests a day has depends on the date. */
    private static int questRewards(String runResponse) {
        List<Integer> rewards = JsonPath.read(runResponse, "$.quests[*].reward");
        return rewards.stream().mapToInt(Integer::intValue).sum();
    }

    private String createPlayer(String name) throws Exception {
        String body = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"" + name + "\"}"))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.token");
    }

    private ResultActions start(String token, String mode, String key, int version) throws Exception {
        return mvc.perform(post("/api/runs/start").header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"mode\":\"" + mode + "\",\"key\":\"" + key + "\",\"version\":" + version + "}"));
    }

    private String startRun(String token, String mode, String key) throws Exception {
        String body = start(token, mode, key, RunRules.VERSION).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.runId");
    }

    private ResultActions submit(String token, String mode, String runId, long value, long distance, int coins,
                                 long durationMs) throws Exception {
        return mvc.perform(post("/api/runs/" + mode).header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"runId\":\"" + runId + "\",\"value\":" + value + ",\"distance\":" + distance
                        + ",\"coins\":" + coins + ",\"durationMs\":" + durationMs + "}"));
    }

    private ResultActions buy(String token, String itemId) throws Exception {
        return mvc.perform(post("/api/players/me/items").header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"itemId\":\"" + itemId + "\"}"));
    }

    private ResultActions equip(String token, String loadout) throws Exception {
        return mvc.perform(put("/api/players/me/loadout").header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON).content(loadout));
    }

    private void secondsLater(long seconds) {
        doReturn(Instant.now().plusSeconds(seconds)).when(clock).now();
    }
}
