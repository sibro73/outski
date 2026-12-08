package ch.silvanbrors.dailydescent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.player.PlayerRepository;
import ch.silvanbrors.dailydescent.quest.QuestService;
import ch.silvanbrors.dailydescent.quest.RunFacts;
import ch.silvanbrors.dailydescent.trace.TestTraces;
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

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:quests;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false"})
@AutoConfigureMockMvc
class QuestsTest {

    @Autowired
    MockMvc mvc;

    @Autowired
    QuestService quests;

    @Autowired
    PlayerRepository players;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    GameClock clock;

    @Test
    void tricksAreCountedFromTheAwardsInTheTrace() {
        String trace = TestTraces.encode(TestTraces.trace("daily", "s", 1, 20, 20, j -> new double[] {0, j, 0, 0, 0, 0}, List.of(
                List.of(100, "award", "Double Backflip + 360° to switch"), List.of(200, "award", "Backflip"),
                List.of(300, "award", "Air Roll left"), List.of(400, "award", "Close Call"), List.of(500, "award", "Gate"),
                List.of(600, "award", "Huge Air"), List.of(700, "award", "Big Air"), List.of(800, "crash", "Tree"))));
        RunFacts f = RunFacts.of("daily", false, 300, 12, trace);
        assertEquals(3, f.flips());
        assertEquals(3, f.tricks());
        assertEquals(1, f.closeCalls());
        assertEquals(1, f.gates());
        assertEquals(1, f.hugeAirs());
        RunFacts none = RunFacts.of("daily", false, 300, 12, "not a trace");
        assertEquals(0, none.tricks());
        assertEquals(12, none.coins());
    }

    @Test
    void threeQuestsADayTheSameForEveryoneOfDifferentKinds() throws Exception {
        LocalDate day = LocalDate.of(2026, 12, 9);
        var view = quests.today(newPlayer("Quinn"));
        assertEquals(3, view.quests().size());
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < 7; i++) {
            var a = questIds(day.plusDays(i));
            assertEquals(a, questIds(day.plusDays(i)));
            assertEquals(3, a.size());
            seen.addAll(a);
        }
        assertTrue(seen.size() > 5, "a week brings variety: " + seen);
        assertNotEquals(questIds(day), questIds(day.plusDays(1)));
    }

    @Test
    void finishedQuestsPayOnceAndAllThreePayTheBonus() throws Exception {
        UUID id = newPlayer("Rita");
        long before = coins(id);
        Player p = players.findById(id).orElseThrow();
        var done1 = quests.onRun(p, new RunFacts("daily", true, 3600, 500, 12, 40, 12, 12, 6));
        players.save(p);
        p = players.findById(id).orElseThrow();
        var done2 = quests.onRun(p, new RunFacts("endless", false, 3600, 0, 0, 0, 0, 0, 0));
        players.save(p);
        quests.onRoomRace(id);
        quests.onRoomRace(id);
        // runs5 needs five runs
        for (int i = 0; i < 4; i++) { p = players.findById(id).orElseThrow(); quests.onRun(p, new RunFacts("endless", false, 10, 0, 0, 0, 0, 0, 0)); players.save(p); }
        var view = quests.today(id);
        assertTrue(view.quests().stream().allMatch(QuestService.Quest::done), view.toString());
        assertTrue(view.bonusDone());
        int rewards = view.quests().stream().mapToInt(QuestService.Quest::reward).sum();
        assertEquals(before + rewards + QuestService.BONUS, coins(id));
        assertTrue(done1.size() + done2.size() >= 1);
        // nothing pays twice
        p = players.findById(id).orElseThrow();
        assertEquals(List.of(), quests.onRun(p, new RunFacts("daily", true, 3600, 500, 12, 40, 12, 12, 6)));
        players.save(p);
        assertEquals(before + rewards + QuestService.BONUS, coins(id));
        assertEquals(3, jdbc.queryForObject("SELECT quests_done FROM players WHERE id = ?", Integer.class, id));
        assertTrue(jdbc.queryForObject("SELECT flips_total FROM players WHERE id = ?", Integer.class, id) >= 24);
    }

    @Test
    void theEndpointShowsTodaysQuests() throws Exception {
        String token = JsonPath.read(mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"Sami\"}"))
                .andReturn().getResponse().getContentAsString(), "$.token");
        mvc.perform(get("/api/quests").header("X-Player-Token", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.day").value(clock.today().toString()))
                .andExpect(jsonPath("$.quests.length()").value(3))
                .andExpect(jsonPath("$.quests[0].progress").value(0))
                .andExpect(jsonPath("$.bonus").value(QuestService.BONUS));
        mvc.perform(get("/api/quests")).andExpect(status().isUnauthorized());
    }

    private List<String> questIds(LocalDate day) throws Exception {
        var m = QuestService.class.getDeclaredMethod("questsFor", LocalDate.class);
        m.setAccessible(true);
        return ((List<?>) m.invoke(null, day)).stream().map(d -> {
            try { var f = d.getClass().getDeclaredMethod("id"); f.setAccessible(true); return (String) f.invoke(d); } catch (Exception e) { throw new RuntimeException(e); }
        }).toList();
    }

    private UUID newPlayer(String name) throws Exception {
        String body = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"" + name + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return UUID.fromString(JsonPath.read(body, "$.playerId"));
    }

    private long coins(UUID id) {
        return jdbc.queryForObject("SELECT coins FROM players WHERE id = ?", Long.class, id);
    }
}
