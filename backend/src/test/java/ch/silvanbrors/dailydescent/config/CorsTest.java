package ch.silvanbrors.dailydescent.config;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

/** The CrazyGames upload calls the API from crazygames.com subdomains; other sites may not. */
@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:cors;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false"})
@AutoConfigureMockMvc
class CorsTest {

    @Autowired
    MockMvc mvc;

    @Test
    void crazyGamesMayCallTheApi() throws Exception {
        for (String origin : new String[] {"https://games.crazygames.com", "https://outski.game-files.crazygames.com"}) {
            preflight(origin).andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Origin", origin));
        }
    }

    @Test
    void otherSitesMayNot() throws Exception {
        preflight("https://crazygames.com.evil.example").andExpect(status().isForbidden());
        preflight("https://example.com").andExpect(status().isForbidden());
    }

    private org.springframework.test.web.servlet.ResultActions preflight(String origin) throws Exception {
        return mvc.perform(options("/api/runs/start")
                .header("Origin", origin)
                .header("Access-Control-Request-Method", "POST")
                .header("Access-Control-Request-Headers", "Content-Type,X-Player-Token"));
    }
}
