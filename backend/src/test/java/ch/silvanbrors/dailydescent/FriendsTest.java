package ch.silvanbrors.dailydescent;

import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.matchesPattern;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.run.RunRules;
import com.jayway.jsonpath.JsonPath;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:friends;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false",
        "dd.admin.token=test-admin-secret"})
@AutoConfigureMockMvc
class FriendsTest {

    @Autowired
    MockMvc mvc;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    GameClock clock;

    @Autowired
    ch.silvanbrors.dailydescent.player.PlayerStats stats;

    record P(String token, String id) {
    }

    @Test
    void requestAcceptLeaderboardRemove() throws Exception {
        P anna = player("Anna"), ben = player("Ben"), cleo = player("Cleo");
        String benCode = code(ben);

        // Anna asks Ben: Ben sees it as incoming, Anna as outgoing, nobody is a friend yet
        req(anna, benCode).andExpect(status().isOk()).andExpect(jsonPath("$.outgoing[0].name").value("Ben"));
        friends(ben).andExpect(jsonPath("$.incoming[0].name").value("Anna")).andExpect(jsonPath("$.friends", hasSize(0)));
        req(anna, benCode).andExpect(status().isConflict()); // already sent

        // Ben accepts: friends on both sides
        mvc.perform(post("/api/friends/" + anna.id() + "/accept").header("X-Player-Token", ben.token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.friends[0].name").value("Anna")).andExpect(jsonPath("$.incoming", hasSize(0)));
        friends(anna).andExpect(jsonPath("$.friends[0].name").value("Ben"));
        req(ben, code(anna)).andExpect(status().isConflict()); // already friends

        // friends leaderboard: Anna sees herself and Ben, not Cleo (not a friend)
        best(anna, 52000); best(ben, 48000); best(cleo, 40000);
        mvc.perform(get("/api/friends/leaderboard/daily").header("X-Player-Token", anna.token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].name").value("Ben")).andExpect(jsonPath("$[1].name").value("Anna"));

        // removing ends it on both sides
        mvc.perform(delete("/api/friends/" + ben.id()).header("X-Player-Token", anna.token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.friends", hasSize(0)));
        friends(ben).andExpect(jsonPath("$.friends", hasSize(0)));
    }

    @Test
    void roomWinsThisWeekForYouAndYourFriends() throws Exception {
        P a = player("Fritz"), b = player("Gina"), c = player("Hugo");
        req(a, code(b)).andExpect(status().isOk());
        req(b, code(a)).andExpect(status().isOk()); // friends
        UUID ia = UUID.fromString(a.id()), ib = UUID.fromString(b.id()), ic = UUID.fromString(c.id());
        stats.roomRace(java.util.List.of(ia, ib, ic), ib);
        stats.roomRace(java.util.List.of(ia, ib), ib);
        stats.roomRace(java.util.List.of(ia, ib), ia);
        mvc.perform(get("/api/friends/leaderboard/rooms").header("X-Player-Token", a.token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].name").value("Gina")).andExpect(jsonPath("$[0].value").value(2))
                .andExpect(jsonPath("$[1].name").value("Fritz")).andExpect(jsonPath("$[1].value").value(1));
    }

    @Test
    void askingBackMakesFriendsRightAway() throws Exception {
        P a = player("Dora"), b = player("Emil");
        req(a, code(b)).andExpect(status().isOk());
        req(b, code(a)).andExpect(status().isOk()).andExpect(jsonPath("$.friends[0].name").value("Dora"));
    }

    @Test
    void aFriendsCardHasTheirStats() throws Exception {
        P a = player("Lea"), b = player("Max"), stranger = player("Nora");
        req(a, code(b)).andExpect(status().isOk());
        mvc.perform(post("/api/friends/" + a.id() + "/accept").header("X-Player-Token", b.token())).andExpect(status().isOk());
        best(b, 1000); best(stranger, 45000); // other tests of this class add times today too: Max is surely the fastest
        jdbc.update("INSERT INTO daily_best (player_id, race_day, best_time_ms, attempts, updated_at) VALUES (?, ?, ?, 1, ?)",
                UUID.fromString(b.id()), clock.today().minusDays(1), 44000L, Timestamp.from(Instant.now()));
        mvc.perform(get("/api/friends/" + b.id() + "/stats").header("X-Player-Token", a.token()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.stats.name").value("Max"))
                .andExpect(jsonPath("$.stats.todayMs").value(1000))
                .andExpect(jsonPath("$.stats.todayRank").value(1))
                .andExpect(jsonPath("$.stats.bestDailyMs").value(1000))
                .andExpect(jsonPath("$.stats.dailies").value(2))
                .andExpect(jsonPath("$.stats.streak").value(2))
                .andExpect(jsonPath("$.look.jacket").exists());
        mvc.perform(get("/api/friends/" + stranger.id() + "/stats").header("X-Player-Token", a.token())).andExpect(status().isNotFound());
    }

    @Test
    void yourOwnCardCountsRunsAndDeaths() throws Exception {
        P me = player("Olga");
        // two daily runs: one does not reach the finish (a death), one is still open
        String run1 = JsonPath.read(mvc.perform(post("/api/runs/start").header("X-Player-Token", me.token()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"mode\":\"daily\",\"key\":\"" + clock.today() + "\",\"version\":" + RunRules.VERSION + "}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(), "$.runId");
        mvc.perform(post("/api/runs/start").header("X-Player-Token", me.token()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"mode\":\"daily\",\"key\":\"" + clock.today() + "\",\"version\":" + RunRules.VERSION + "}")).andExpect(status().isOk());
        mvc.perform(post("/api/runs/daily").header("X-Player-Token", me.token()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"runId\":\"" + run1 + "\",\"value\":null,\"distance\":20,\"coins\":0,\"durationMs\":1500}")).andExpect(status().isOk());
        jdbc.update("UPDATE players SET room_races = 5, room_wins = 2 WHERE id = ?", UUID.fromString(me.id()));
        mvc.perform(get("/api/friends/" + me.id() + "/stats").header("X-Player-Token", me.token())) // your own card: allowed
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.stats.played").value(2))
                .andExpect(jsonPath("$.stats.died").value(1))
                .andExpect(jsonPath("$.stats.roomRaces").value(5))
                .andExpect(jsonPath("$.stats.roomWins").value(2));
    }

    @Test
    void requestAPlayerYouRacedWith() throws Exception {
        P a = player("Jana"), b = player("Kai");
        mvc.perform(post("/api/friends/player/" + b.id()).header("X-Player-Token", a.token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.outgoing[0].name").value("Kai"));
        mvc.perform(post("/api/friends/player/" + a.id()).header("X-Player-Token", a.token())).andExpect(status().isBadRequest());
        mvc.perform(post("/api/friends/player/" + UUID.randomUUID()).header("X-Player-Token", a.token())).andExpect(status().isNotFound());
    }

    @Test
    void codesAndMistakes() throws Exception {
        P a = player("Finn"), b = player("Gina");
        String code = code(a);
        org.junit.jupiter.api.Assertions.assertEquals(code, code(a)); // stays the same
        friends(a).andExpect(jsonPath("$.code", matchesPattern("[A-HJKMNP-Z2-9]{6}")));
        req(a, code).andExpect(status().isBadRequest());                     // own code
        req(a, "ZZZZZZ").andExpect(status().isNotFound());                     // nobody has it (no Z-only codes are likely)
        req(a, " " + code(b).toLowerCase() + " ").andExpect(status().isOk());  // case and spaces do not matter
        mvc.perform(get("/api/friends")).andExpect(status().isUnauthorized()); // needs a player
        mvc.perform(post("/api/friends/" + UUID.randomUUID() + "/accept").header("X-Player-Token", b.token())).andExpect(status().isNotFound());
    }

    @Test
    void deletingAPlayerAlsoDeletesTheirFriendships() throws Exception {
        P a = player("Hugo"), b = player("Ida");
        req(a, code(b)).andExpect(status().isOk());
        mvc.perform(delete("/api/admin/players/" + a.id()).header("X-Admin-Token", "test-admin-secret"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.friendships").value(1));
        friends(b).andExpect(jsonPath("$.incoming", hasSize(0)));
    }

    private P player(String name) throws Exception {
        String body = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"" + name + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return new P(JsonPath.read(body, "$.token"), JsonPath.read(body, "$.playerId"));
    }

    private String code(P p) throws Exception {
        return JsonPath.read(friends(p).andExpect(status().isOk()).andReturn().getResponse().getContentAsString(), "$.code");
    }

    private ResultActions friends(P p) throws Exception {
        return mvc.perform(get("/api/friends").header("X-Player-Token", p.token()));
    }

    private ResultActions req(P p, String code) throws Exception {
        return mvc.perform(post("/api/friends").header("X-Player-Token", p.token()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"code\":\"" + code + "\"}"));
    }

    private void best(P p, long ms) {
        jdbc.update("INSERT INTO daily_best (player_id, race_day, best_time_ms, attempts, updated_at) VALUES (?, ?, ?, 1, ?)",
                UUID.fromString(p.id()), clock.today(), ms, Timestamp.from(Instant.now()));
    }
}
