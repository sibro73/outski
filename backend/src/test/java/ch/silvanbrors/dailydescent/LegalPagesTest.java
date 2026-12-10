package ch.silvanbrors.dailydescent;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.forwardedUrl;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:legal;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false"})
@AutoConfigureMockMvc
class LegalPagesTest {

    @Autowired
    MockMvc mvc;

    @Test
    void imprintAndPrivacyPagesAnswer() throws Exception {
        page("/impressum", "Imprint");
        page("/datenschutz", "Privacy policy");
        page("/imprint", "Imprint");
        page("/privacy", "Privacy policy");
        page("/de/impressum", "Impressum");
        page("/de/datenschutz", "Datenschutzerklärung");
    }

    @Test
    void gamePagesAreTheGame() throws Exception {
        for (String p : new String[] {"/shop", "/season", "/quests", "/badges", "/friends", "/room", "/account", "/settings"}) {
            mvc.perform(get(p)).andExpect(status().isOk()).andExpect(forwardedUrl("/index.html"));
        }
        mvc.perform(get("/nothing-here")).andExpect(status().isNotFound());
    }

    @Test
    void aboutPageAnswers() throws Exception {
        mvc.perform(get("/about"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_HTML))
                .andExpect(content().string(containsString("<title>About")))
                .andExpect(content().string(containsString("Endless")))
                .andExpect(content().string(not(containsString("<script"))));
    }

    /** AdSense reads https://outski.ch/ads.txt: plain text, exactly this line. */
    @Test
    void adsTxtIsServedAsPlainText() throws Exception {
        mvc.perform(get("/ads.txt"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_PLAIN))
                .andExpect(content().string("google.com, pub-7470573943745887, DIRECT, f08c47fec0942fa0\n"));
    }

    /** Search engines: robots.txt points to the sitemap, the sitemap lists the pages with absolute URLs. */
    @Test
    void robotsAndSitemapAreServed() throws Exception {
        mvc.perform(get("/robots.txt"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_PLAIN))
                .andExpect(content().string(containsString("Disallow: /api/")))
                .andExpect(content().string(containsString("Sitemap: https://outski.ch/sitemap.xml")));
        mvc.perform(get("/sitemap.xml"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("<loc>https://outski.ch/</loc>")))
                .andExpect(content().string(containsString("<loc>https://outski.ch/about</loc>")));
    }

    @Test
    void stylesheetIsServed() throws Exception {
        mvc.perform(get("/legal.css")).andExpect(status().isOk());
    }

    /** Plain pages: they must not pull in the game bundle (Three.js) or anything from other sites. */
    private void page(String path, String title) throws Exception {
        mvc.perform(get(path))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_HTML))
                .andExpect(content().string(containsString("<title>" + title)))
                .andExpect(content().string(containsString("Silvan Brors")))
                .andExpect(content().string(containsString("2026")))
                .andExpect(content().string(not(containsString("<script"))))
                .andExpect(content().string(not(containsString("googleapis"))));
    }
}
