package ch.silvanbrors.dailydescent;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.doReturn;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.player.PlayerRepository;
import ch.silvanbrors.dailydescent.run.DailyBest;
import ch.silvanbrors.dailydescent.run.DailyBestRepository;
import ch.silvanbrors.dailydescent.run.EndlessBest;
import ch.silvanbrors.dailydescent.run.EndlessBestRepository;
import ch.silvanbrors.dailydescent.site.DailyTheme;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;

/** Public results pages (/daily, /endless) and the generated sitemap. "Today" is 2026-12-14 (week 2026-W51). */
@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:site;DB_CLOSE_DELAY=-1", "dd.rate-limit.enabled=false"})
@AutoConfigureMockMvc
class SitePagesTest {

    static final LocalDate TODAY = LocalDate.of(2026, 12, 14), YESTERDAY = TODAY.minusDays(1);

    @Autowired
    MockMvc mvc;
    @Autowired
    PlayerRepository players;
    @Autowired
    DailyBestRepository daily;
    @Autowired
    EndlessBestRepository endless;
    @MockitoSpyBean
    GameClock clock;

    @BeforeEach
    void seed() {
        doReturn(Instant.parse("2026-12-14T10:00:00Z")).when(clock).now();
        if (daily.count() > 0) return;
        Player alpine = player("Alpine", false), carver = player("<i>Carver", false), cheat = player("Cheaty", true);
        daily.save(new DailyBest(alpine, YESTERDAY, 60_000));
        daily.save(new DailyBest(carver, YESTERDAY, 61_500));
        daily.save(new DailyBest(cheat, YESTERDAY, 20_000));
        EndlessBest e = new EndlessBest(alpine, "2026-W50");
        e.record(12_345, 2_100, Instant.parse("2026-12-10T10:00:00Z"), Instant.parse("2026-12-10T10:05:00Z"), 300_000);
        endless.save(e);
    }

    private Player player(String name, boolean banned) {
        Player p = new Player(name, UUID.randomUUID().toString().replace("-", ""));
        p.setBanned(banned);
        return players.save(p);
    }

    @Test
    void dayPageShowsThemeAndResultsWithoutBannedPlayers() throws Exception {
        mvc.perform(get("/daily/" + YESTERDAY))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_HTML))
                .andExpect(content().string(containsString("<title>Mountain #13 – Golden Hour – 13 Dec 2026 – Outski</title>")))
                .andExpect(content().string(containsString("<link rel=\"canonical\" href=\"https://outski.ch/daily/2026-12-13\">")))
                .andExpect(content().string(containsString("Final results")))
                .andExpect(content().string(containsString("Alpine won Mountain #13 in 1:00.00, 1.50 s ahead of &lt;i&gt;Carver")))
                .andExpect(content().string(containsString("2 riders")))
                .andExpect(content().string(containsString("href=\"/daily/2026-12-14\"")))
                .andExpect(content().string(containsString("href=\"/endless/2026-W50\"")))
                .andExpect(content().string(not(containsString("Cheaty"))))
                .andExpect(content().string(not(containsString("<i>Carver"))))
                .andExpect(content().string(not(containsString("<script"))));
    }

    @Test
    void todayIsLiveEvenWithoutRiders() throws Exception {
        mvc.perform(get("/daily/" + TODAY))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("today's mountain")))
                .andExpect(content().string(containsString("Night Run")))
                .andExpect(content().string(containsString("Nobody has finished")));
    }

    @Test
    void emptyPastDaysFutureDaysAndNonsenseAreNotFound() throws Exception {
        mvc.perform(get("/daily/2026-12-12")).andExpect(status().isNotFound());
        mvc.perform(get("/daily/2026-12-15")).andExpect(status().isNotFound());
        mvc.perform(get("/daily/2026-11-30")).andExpect(status().isNotFound());
        mvc.perform(get("/daily/yesterday")).andExpect(status().isNotFound());
        mvc.perform(get("/endless/2026-W49")).andExpect(status().isNotFound());
        mvc.perform(get("/endless/2026-W99")).andExpect(status().isNotFound());
        mvc.perform(get("/endless/2027-W10")).andExpect(status().isNotFound());
        mvc.perform(get("/endless/whatever")).andExpect(status().isNotFound());
    }

    @Test
    void archivesListTheDaysAndWeeks() throws Exception {
        mvc.perform(get("/daily"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("href=\"/daily/2026-12-13\"")))
                .andExpect(content().string(containsString("Today: Mountain #14")))
                .andExpect(content().string(not(containsString("Cheaty"))));
        mvc.perform(get("/endless"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("href=\"/endless/2026-W50\"")))
                .andExpect(content().string(containsString("12,345")));
        mvc.perform(get("/endless/2026-W50"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("Alpine won the week with 12,345 points over 2,100 m")))
                .andExpect(content().string(containsString("week 50 (7 Dec – 13 Dec 2026)")))
                .andExpect(content().string(containsString("href=\"/daily/2026-12-13\"")));
        mvc.perform(get("/endless/2026-W51")).andExpect(status().isOk()).andExpect(content().string(containsString("Results so far")));
    }

    @Test
    void sitemapListsTheResultsPages() throws Exception {
        mvc.perform(get("/sitemap.xml"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_XML))
                .andExpect(content().string(containsString("<loc>https://outski.ch/daily/2026-12-13</loc>")))
                .andExpect(content().string(containsString("<loc>https://outski.ch/daily/2026-12-14</loc>")))
                .andExpect(content().string(containsString("<loc>https://outski.ch/endless/2026-W50</loc>")))
                .andExpect(content().string(containsString("<loc>https://outski.ch/de/datenschutz</loc>")));
    }

    /** Expected values from pickTheme in game/src/world.js (computed with node). */
    @Test
    void themeIsPickedLikeTheGame() {
        String[][] expected = {{"2026-12-08", "sunrise"}, {"2026-12-09", "golden"}, {"2026-12-10", "night"}, {"2026-12-11", "dusk"},
                {"2026-12-14", "night"}, {"2026-12-15", "snowfall"}, {"2027-01-01", "snowfall"}, {"2027-06-30", "ice"}};
        for (String[] e : expected) assertEquals(e[1], DailyTheme.of(LocalDate.parse(e[0])).id(), e[0]);
        assertEquals(null, DailyTheme.of(LocalDate.of(2026, 12, 7)));
    }

    /** THEMES in world.js and DailyTheme.ALL must list the same ids, names and weights in the same order. */
    @Test
    void themesMatchTheGame() throws Exception {
        String js = Files.readString(Path.of("../game/src/world.js"));
        Matcher m = Pattern.compile("\\{ id: '(\\w+)', name: '([^']+)', desc: '[^']*', palette: \\d+, w: (\\d+)").matcher(js);
        List<String> game = new ArrayList<>();
        while (m.find()) game.add(m.group(1) + "|" + m.group(2) + "|" + m.group(3));
        List<String> site = DailyTheme.ALL.stream().map(t -> t.id() + "|" + t.name() + "|" + t.weight()).toList();
        assertEquals(game, site);
    }
}
