package ch.silvanbrors.dailydescent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.doReturn;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.run.RunRules;
import ch.silvanbrors.dailydescent.trace.TestTraces;
import ch.silvanbrors.dailydescent.trace.TraceService;
import com.jayway.jsonpath.JsonPath;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** Run traces: kept with the best run in the top 100, served to the video pipeline behind a token. */
@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:video;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false",
        "dd.video.token=test-video-token"})
@AutoConfigureMockMvc
class VideoApiTest {

    static final String TOKEN = "test-video-token";
    static final int FIN = RunRules.DAILY_FINISH_M;

    @Autowired
    MockMvc mvc;

    @Autowired
    TraceService traceService;

    @MockitoSpyBean
    GameClock clock;

    @Test
    void dailyTraceIsServedToTheVideoPipelineOnlyWithTheToken() throws Exception {
        String today = clock.today().toString(), player = createPlayer("Tracy");
        String trace = dailyTrace(today, 45);
        submitDaily(player, today, 45_000, trace).andExpect(status().isOk());

        mvc.perform(get("/api/video/daily/" + today)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/video/daily/" + today).header("X-Video-Token", "wrong")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/video/daily/not-a-date").header("X-Video-Token", TOKEN)).andExpect(status().isBadRequest());

        String board = board("daily", today);
        assertEquals(RunRules.dailySeed(clock.today()), JsonPath.read(board, "$.seed"));
        assertEquals(FIN, (int) JsonPath.read(board, "$.finishM"));
        Map<String, Object> e = entry(board, "Tracy");
        assertEquals(45_000, ((Number) e.get("value")).intValue());
        assertEquals(false, e.get("isFake"));
        Map<String, Object> t = trace(e);
        assertEquals(trace, t.get("data"), "the stored trace is what the game sent");
        assertEquals(RunRules.dailySeed(clock.today()), t.get("seed"));
        assertNull(t.get("suspect"));
        assertNotNull(t.get("runId"));
    }

    @Test
    void theTraceAlwaysBelongsToTheBestRun() throws Exception {
        String today = clock.today().toString(), player = createPlayer("Steady");
        String best = dailyTrace(today, 45);
        submitDaily(player, today, 45_000, best).andExpect(status().isOk());
        submitDaily(player, today, 50_000, dailyTrace(today, 50)).andExpect(status().isOk()); // slower: keeps the old trace
        assertEquals(best, trace(entry(board("daily", today), "Steady")).get("data"));
        submitDaily(player, today, 44_000, null).andExpect(status().isOk()); // faster, but no trace (old browser)
        Map<String, Object> e = entry(board("daily", today), "Steady");
        assertEquals(44_000, ((Number) e.get("value")).intValue());
        assertNull(e.get("trace"), "a trace of an older run must not be shown with the new best");
    }

    @Test
    void contradictingTraceIsMarkedBrokenOneIgnoredResultCountsEitherWay() throws Exception {
        String today = clock.today().toString();
        String liar = createPlayer("Shortcut"), broken = createPlayer("Garbled");
        // claims the finish but the trace stops halfway
        String half = TestTraces.encode(TestTraces.straight("daily", RunRules.dailySeed(clock.today()), RunRules.VERSION, 45, FIN / 2.0, "finish"));
        submitDaily(liar, today, 45_000, half).andExpect(status().isOk());
        submitDaily(broken, today, 46_000, "bm90IGEgdHJhY2U=").andExpect(status().isOk());
        String board = board("daily", today);
        assertEquals("trace does not reach the finish", trace(entry(board, "Shortcut")).get("suspect"));
        assertNull(entry(board, "Garbled").get("trace"));
    }

    @Test
    void endlessTraceHasItsOwnMap() throws Exception {
        String week = clock.week(clock.today()), player = createPlayer("Endla");
        String runId = startRun(player, "endless", week);
        secondsLater(65);
        String trace = TestTraces.encode(TestTraces.straight("endless", "endless-4242", RunRules.VERSION, 60, 1200, "lawine"));
        submit(player, "endless", runId, 5000, 1200, 60_000, trace).andExpect(status().isOk());
        String board = board("endless", week);
        assertNull(JsonPath.read(board, "$.seed"));
        assertEquals("endless-4242", trace(entry(board, "Endla")).get("seed"));
        assertNull(trace(entry(board, "Endla")).get("suspect"));
        mvc.perform(get("/api/video/endless/2026-49").header("X-Video-Token", TOKEN)).andExpect(status().isBadRequest());
    }

    @Test
    void tracesAreDeletedAfter14Days() throws Exception {
        String today = clock.today().toString(), player = createPlayer("Oldie");
        submitDaily(player, today, 45_000, dailyTrace(today, 45)).andExpect(status().isOk());
        assertNotNull(entry(board("daily", today), "Oldie").get("trace"));
        doReturn(Instant.now().plusSeconds(15 * 86_400)).when(clock).now();
        traceService.purgeOld();
        assertNull(entry(board("daily", today), "Oldie").get("trace"));
    }

    @Test
    void countsRealPeopleWhoPlayedOnADay() throws Exception {
        String today = clock.today().toString(), week = clock.week(clock.today());
        mvc.perform(get("/api/video/players/" + today)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/video/players/" + today + "?zone=Mars/Base").header("X-Video-Token", TOKEN)).andExpect(status().isBadRequest());
        String before = stats(today);

        String both = createPlayer("Allday"), endlessOnly = createPlayer("Loop");
        createPlayer("Lurker"); // never plays: not counted
        submitDaily(both, today, 45_000, null).andExpect(status().isOk());
        submitDaily(both, today, 44_000, null).andExpect(status().isOk()); // twice: still one person
        for (String p : List.of(both, endlessOnly)) {
            String runId = startRun(p, "endless", week);
            secondsLater(65);
            submit(p, "endless", runId, 5000, 1200, 60_000, null).andExpect(status().isOk());
        }

        String after = stats(today);
        assertEquals(2, delta(before, after, "players"));
        assertEquals(2, delta(before, after, "newPlayers"));
        assertEquals(1, delta(before, after, "dailyPlayers"));
        assertEquals(2, delta(before, after, "endlessPlayers"));
        assertEquals(0, ((Number) JsonPath.read(stats("2000-01-01"), "$.players")).intValue());
    }

    // ---------- helpers ----------

    private String stats(String day) throws Exception {
        return mvc.perform(get("/api/video/players/" + day + "?zone=UTC").header("X-Video-Token", TOKEN))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    private static int delta(String before, String after, String field) {
        return ((Number) JsonPath.read(after, "$." + field)).intValue() - ((Number) JsonPath.read(before, "$." + field)).intValue();
    }

    private String dailyTrace(String day, double seconds) {
        return TestTraces.encode(TestTraces.straight("daily", RunRules.dailySeed(java.time.LocalDate.parse(day)), RunRules.VERSION, seconds, FIN, "finish"));
    }

    private ResultActions submitDaily(String token, String day, long ms, String trace) throws Exception {
        String runId = startRun(token, "daily", day);
        secondsLater(ms / 1000 + 5);
        return submit(token, "daily", runId, ms, FIN, ms, trace);
    }

    private String board(String mode, String key) throws Exception {
        return mvc.perform(get("/api/video/" + mode + "/" + key).header("X-Video-Token", TOKEN))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    private static Map<String, Object> entry(String board, String name) {
        List<Map<String, Object>> found = JsonPath.read(board, "$.entries[?(@.name == '" + name + "')]");
        assertEquals(1, found.size(), name + " not on the board");
        return found.get(0);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> trace(Map<String, Object> entry) {
        assertTrue(entry.get("trace") instanceof Map, "no trace for " + entry.get("name"));
        return (Map<String, Object>) entry.get("trace");
    }

    private String createPlayer(String name) throws Exception {
        String body = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"" + name + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.token");
    }

    private String startRun(String token, String mode, String key) throws Exception {
        doReturn(Instant.now()).when(clock).now();
        String body = mvc.perform(post("/api/runs/start").header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"" + mode + "\",\"key\":\"" + key + "\",\"version\":" + RunRules.VERSION + "}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.runId");
    }

    private ResultActions submit(String token, String mode, String runId, long value, long distance, long durationMs, String trace) throws Exception {
        String t = trace == null ? "" : ",\"trace\":\"" + trace + "\"";
        return mvc.perform(post("/api/runs/" + mode).header("X-Player-Token", token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"runId\":\"" + runId + "\",\"value\":" + value + ",\"distance\":" + distance
                        + ",\"coins\":0,\"durationMs\":" + durationMs + t + "}"));
    }

    private void secondsLater(long seconds) {
        doReturn(Instant.now().plusSeconds(seconds)).when(clock).now();
    }
}
