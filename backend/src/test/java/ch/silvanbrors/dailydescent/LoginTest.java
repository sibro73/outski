package ch.silvanbrors.dailydescent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.auth.Mailer;
import com.jayway.jsonpath.JsonPath;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:login;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false"})
@AutoConfigureMockMvc
class LoginTest {

    /** Keeps the mails instead of sending them. */
    static class FakeMailer extends Mailer {
        final List<String[]> sent = new ArrayList<>();

        FakeMailer() {
            super("re_test", "Outski <login@outski.ch>", "http://127.0.0.1:9");
        }

        @Override
        public boolean send(String to, String subject, String text, String html) {
            sent.add(new String[] {to, text});
            return true;
        }
    }

    @TestConfiguration
    static class Mail {
        @Bean
        @Primary
        FakeMailer fakeMailer() {
            return new FakeMailer();
        }
    }

    @Autowired
    MockMvc mvc;

    @Autowired
    FakeMailer mail;

    @Autowired
    JdbcTemplate jdbc;

    record P(String token, String id) {
    }

    P player(String name) throws Exception {
        String r = mvc.perform(post("/api/players").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"" + name + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return new P(JsonPath.read(r, "$.token"), JsonPath.read(r, "$.playerId"));
    }

    void ask(String token, String email, int expect) throws Exception {
        var req = post("/api/auth/link").contentType(MediaType.APPLICATION_JSON).content("{\"email\":\"" + email + "\"}");
        if (token != null) req = req.header("X-Player-Token", token);
        mvc.perform(req).andExpect(status().is(expect));
    }

    String lastLink(String to) {
        String[] m = mail.sent.get(mail.sent.size() - 1);
        assertEquals(to, m[0]);
        Matcher x = Pattern.compile("[?]login=([A-Za-z0-9_-]+)").matcher(m[1]);
        assertTrue(x.find(), m[1]);
        return x.group(1);
    }

    String verify(String secret, int expect) throws Exception {
        return mvc.perform(post("/api/auth/verify").contentType(MediaType.APPLICATION_JSON).content("{\"token\":\"" + secret + "\"}"))
                .andExpect(status().is(expect)).andReturn().getResponse().getContentAsString();
    }

    @Test
    void saveWithEmailThenLogInOnAnotherDevice() throws Exception {
        mvc.perform(get("/api/auth")).andExpect(jsonPath("$.enabled").value(true));
        P a = player("Ada");
        mvc.perform(get("/api/players/me").header("X-Player-Token", a.token()))
                .andExpect(jsonPath("$.email").doesNotExist()).andExpect(jsonPath("$.emailLogin").value(true));
        // save: the link confirms the email for this player
        ask(a.token(), " Ada@Example.CH ", 202);
        String first = lastLink("ada@example.ch");
        String r = verify(first, 200);
        assertEquals(a.id(), JsonPath.read(r, "$.playerId"));
        String deviceToken = JsonPath.read(r, "$.token");
        assertTrue(!deviceToken.equals(a.token()));
        mvc.perform(get("/api/players/me").header("X-Player-Token", deviceToken))
                .andExpect(jsonPath("$.playerId").value(a.id())).andExpect(jsonPath("$.email").value("ada@example.ch"));
        verify(first, 410); // once only
        // another device, no rider yet: the same email logs it in as Ada; the first device stays logged in
        ask(null, "ada@example.ch", 202);
        String phone = JsonPath.read(verify(lastLink("ada@example.ch"), 200), "$.token");
        mvc.perform(get("/api/players/me").header("X-Player-Token", phone)).andExpect(jsonPath("$.name").value("Ada"));
        mvc.perform(get("/api/players/me").header("X-Player-Token", a.token())).andExpect(status().isOk());
        // a device with another rider asking for Ada's email gets Ada (the other rider keeps no email)
        P b = player("Bea");
        ask(b.token(), "ada@example.ch", 202);
        assertEquals(a.id(), JsonPath.read(verify(lastLink("ada@example.ch"), 200), "$.playerId"));
        mvc.perform(get("/api/players/me").header("X-Player-Token", b.token())).andExpect(jsonPath("$.email").doesNotExist());
        // log out forgets that device only
        mvc.perform(post("/api/auth/logout").header("X-Player-Token", phone)).andExpect(status().isNoContent());
        mvc.perform(get("/api/players/me").header("X-Player-Token", phone)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/players/me").header("X-Player-Token", deviceToken)).andExpect(status().isOk());
    }

    @Test
    void refusesWhatItShould() throws Exception {
        ask(null, "nobody@example.ch", 404); // no rider with it and none asking
        ask(null, "not-an-email", 400);
        P c = player("Cleo");
        ask(c.token(), "cleo@example.ch", 202);
        String old = lastLink("cleo@example.ch");
        jdbc.update("UPDATE login_links SET expires_at = ? WHERE email = ?", java.sql.Timestamp.from(java.time.Instant.now().minusSeconds(60)), "cleo@example.ch");
        verify(old, 410); // expired
        verify("made-up-link", 410);
        ask(c.token(), "cleo@example.ch", 202);
        ask(c.token(), "cleo@example.ch", 202);
        ask(c.token(), "cleo@example.ch", 429); // three links in 15 minutes are enough
    }
}
