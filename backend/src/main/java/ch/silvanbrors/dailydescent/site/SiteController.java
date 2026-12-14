package ch.silvanbrors.dailydescent.site;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.run.DailyBest;
import ch.silvanbrors.dailydescent.run.DailyBestRepository;
import ch.silvanbrors.dailydescent.run.EndlessBest;
import ch.silvanbrors.dailydescent.run.EndlessBestRepository;
import ch.silvanbrors.dailydescent.run.RunRules;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.time.temporal.IsoFields;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Public results pages, rendered on the server as plain HTML so search engines (and AdSense) can read them:
 * /daily (archive), /daily/YYYY-MM-DD (one daily mountain: theme and results), /endless (archive),
 * /endless/YYYY-Www (one week of Endless) and /sitemap.xml with all of them. No game code, no scripts.
 * Only real, not banned players appear (mock riders exist only in the game client).
 */
@RestController
public class SiteController {

    static final String BASE = "https://outski.ch";
    /** First daily mountain (Mountain #1, see DAYNUM in game/src/util.js). */
    static final LocalDate FIRST_DAY = LocalDate.of(2026, 12, 1);
    private static final int TOP = 50;
    private static final Pattern WEEK = Pattern.compile("\\d{4}-W\\d{2}");
    private static final DateTimeFormatter LONG = DateTimeFormatter.ofPattern("EEEE, d MMMM yyyy", Locale.ENGLISH);
    private static final DateTimeFormatter SHORT = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);

    private final DailyBestRepository daily;
    private final EndlessBestRepository endless;
    private final JdbcTemplate jdbc;
    private final GameClock clock;

    public SiteController(DailyBestRepository daily, EndlessBestRepository endless, JdbcTemplate jdbc, GameClock clock) {
        this.daily = daily;
        this.endless = endless;
        this.jdbc = jdbc;
        this.clock = clock;
    }

    // ---------- daily ----------

    @GetMapping("/daily")
    @Transactional(readOnly = true)
    public ResponseEntity<String> dailyArchive() {
        LocalDate today = clock.today();
        List<DayRow> days = dailyDays();
        StringBuilder b = new StringBuilder();
        b.append("<p>Every day Outski builds a new mountain from the date, and it is the same for every player in the world. ")
                .append("The day changes at midnight UTC. Here is every daily mountain so far with its theme, the number of riders ")
                .append("and the fastest time. Open a day to see the full results.</p>");
        b.append("<p><a class=\"cta\" href=\"/daily/").append(today).append("\">Today: Mountain #").append(dayNum(today)).append(" →</a></p>");
        if (days.isEmpty()) {
            b.append("<p>No results yet.</p>");
        } else {
            b.append("<table><thead><tr><th>Mountain</th><th>Theme</th><th>Riders</th><th>Winner</th><th>Time</th></tr></thead><tbody>");
            for (DayRow d : days) {
                DailyTheme t = DailyTheme.of(d.day());
                b.append("<tr><td><a href=\"/daily/").append(d.day()).append("\">#").append(dayNum(d.day())).append(" · ")
                        .append(d.day().format(SHORT)).append("</a></td><td>").append(t == null ? "–" : esc(t.name()))
                        .append("</td><td>").append(d.riders()).append("</td><td>").append(esc(d.winner()))
                        .append("</td><td>").append(time(d.best())).append("</td></tr>");
            }
            b.append("</tbody></table>");
        }
        b.append(howDailyWorks());
        return html(page("Daily mountains – all results", "Daily mountains",
                "Every daily mountain of Outski: theme, riders and the fastest time of each day.",
                "/daily", b.toString()), 300);
    }

    @GetMapping("/daily/{date}")
    @Transactional(readOnly = true)
    public ResponseEntity<String> dailyDay(@PathVariable String date) {
        LocalDate day;
        try {
            day = LocalDate.parse(date);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        LocalDate today = clock.today();
        if (day.isBefore(FIRST_DAY) || day.isAfter(today)) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        boolean live = day.equals(today);
        long riders = daily.countByDayAndPlayerBannedFalse(day);
        if (!live && riders == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        List<DailyBest> top = daily.findByDayAndPlayerBannedFalseOrderByBestTimeMsAsc(day, PageRequest.of(0, TOP));
        DailyTheme theme = DailyTheme.of(day);
        int num = dayNum(day);

        StringBuilder b = new StringBuilder();
        b.append("<p class=\"facts\"><span>").append(esc(day.format(LONG))).append("</span>");
        if (theme != null) b.append("<span>").append(esc(theme.name())).append("</span>");
        b.append("<span>").append(RunRules.DAILY_FINISH_M).append(" m</span><span>")
                .append(riders).append(riders == 1 ? " rider" : " riders").append("</span></p>");
        if (live) {
            b.append("<div class=\"box\">This is <strong>today's mountain</strong>. The results are live and change until midnight UTC. ")
                    .append("<a href=\"/\">Ride it now →</a></div>");
        }
        if (theme != null) {
            b.append("<h2>").append(esc(theme.name())).append("</h2><p><em>").append(esc(theme.tagline())).append("</em></p><p>")
                    .append(esc(theme.text())).append("</p>");
        }
        b.append("<h2>").append(live ? "Results so far" : "Final results").append("</h2>");
        if (top.isEmpty()) {
            b.append("<p>Nobody has finished this mountain yet. Be the first: <a href=\"/\">play Outski</a>.</p>");
        } else {
            DailyBest first = top.get(0);
            b.append("<p>").append(esc(first.getPlayer().getName())).append(live ? " leads" : " won").append(" Mountain #").append(num)
                    .append(" in ").append(time(first.getBestTimeMs()));
            if (top.size() > 1) {
                b.append(", ").append(seconds(top.get(1).getBestTimeMs() - first.getBestTimeMs())).append(" ahead of ")
                        .append(esc(top.get(1).getPlayer().getName()));
            }
            b.append(". ").append(riders).append(riders == 1 ? " rider" : " riders").append(" finished the course")
                    .append(riders > TOP ? "; here are the top " + TOP : "").append(".</p>");
            b.append("<table><thead><tr><th>Rank</th><th>Rider</th><th>Time</th><th>Gap</th></tr></thead><tbody>");
            int rank = 0;
            for (DailyBest r : top) {
                rank++;
                long gap = r.getBestTimeMs() - first.getBestTimeMs();
                b.append("<tr><td>").append(rank).append("</td><td>").append(esc(r.getPlayer().getName())).append("</td><td>")
                        .append(time(r.getBestTimeMs())).append("</td><td>").append(rank == 1 ? "–" : "+" + seconds(gap)).append("</td></tr>");
            }
            b.append("</tbody></table>");
        }
        b.append("<nav class=\"pager\">");
        if (day.isAfter(FIRST_DAY)) b.append("<a href=\"/daily/").append(day.minusDays(1)).append("\">← Mountain #").append(num - 1).append("</a>");
        b.append("<a href=\"/daily\">All daily mountains</a>");
        if (day.isBefore(today)) b.append("<a href=\"/daily/").append(day.plusDays(1)).append("\">Mountain #").append(num + 1).append(" →</a>");
        b.append("</nav>");
        b.append("<p>Endless in the same week: <a href=\"/endless/").append(clock.week(day)).append("\">")
                .append(esc(weekLabel(clock.week(day)))).append("</a>.</p>");
        b.append(howDailyWorks());

        String title = "Mountain #" + num + (theme == null ? "" : " – " + theme.name()) + " – " + day.format(SHORT);
        String desc = (live ? "Today's" : "Results of the") + " Outski daily mountain #" + num + " on " + day.format(SHORT)
                + (theme == null ? "" : " (" + theme.name() + ")") + ": " + riders + (riders == 1 ? " rider" : " riders")
                + (top.isEmpty() ? "." : ", fastest time " + time(top.get(0).getBestTimeMs()) + ".");
        return html(page(title, "Mountain #" + num, desc, "/daily/" + day, b.toString()), live ? 120 : 3600);
    }

    private String howDailyWorks() {
        return "<h2>How the daily mountain works</h2><p>The course is " + RunRules.DAILY_FINISH_M + " metres long, and an avalanche "
                + "breaks loose behind you. Trees, rocks, logs, crevasses and cars end your run on the first hit. You can try as often "
                + "as you like – only your best time counts, and your best run rides along as a ghost. Tricks off kickers, roofs and "
                + "rocks give a speed boost, so the fastest riders fly as much as they steer. More in <a href=\"/about\">About Outski</a>.</p>";
    }

    // ---------- endless ----------

    @GetMapping("/endless")
    @Transactional(readOnly = true)
    public ResponseEntity<String> endlessArchive() {
        String current = clock.currentWeek();
        List<WeekRow> weeks = endlessWeeks();
        StringBuilder b = new StringBuilder();
        b.append("<p>In Endless every run gets a new map and there is no finish line: you ride as far as you can. Your score is the ")
                .append("distance in metres plus your trick points, and the best scores of each week (Monday to Sunday, UTC) make the ")
                .append("weekly leaderboard.</p>");
        b.append("<p><a class=\"cta\" href=\"/endless/").append(current).append("\">This week →</a></p>");
        if (weeks.isEmpty()) {
            b.append("<p>No results yet.</p>");
        } else {
            b.append("<table><thead><tr><th>Week</th><th>Riders</th><th>Winner</th><th>Score</th></tr></thead><tbody>");
            for (WeekRow w : weeks) {
                b.append("<tr><td><a href=\"/endless/").append(esc(w.week())).append("\">").append(esc(weekLabel(w.week())))
                        .append("</a></td><td>").append(w.riders()).append("</td><td>").append(esc(w.winner())).append("</td><td>")
                        .append(points(w.best())).append("</td></tr>");
            }
            b.append("</tbody></table>");
        }
        b.append(howEndlessWorks());
        return html(page("Endless – weekly results", "Endless weeks",
                "Every week of Outski Endless: riders and the best score of each week.", "/endless", b.toString()), 300);
    }

    @GetMapping("/endless/{week}")
    @Transactional(readOnly = true)
    public ResponseEntity<String> endlessWeek(@PathVariable String week) {
        if (!WEEK.matcher(week).matches()) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        LocalDate monday = monday(week);
        String current = clock.currentWeek();
        if (monday == null || monday.isAfter(clock.today()) || monday.plusDays(6).isBefore(FIRST_DAY)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        boolean live = week.equals(current);
        List<EndlessBest> top = endless.findByWeekAndPlayerBannedFalseOrderByBestScoreDesc(week, PageRequest.of(0, TOP));
        if (!live && top.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        long riders = count("SELECT COUNT(*) FROM endless_best e JOIN players p ON p.id = e.player_id WHERE p.banned = FALSE AND e.week = ?", week);

        StringBuilder b = new StringBuilder();
        b.append("<p class=\"facts\"><span>").append(esc(weekLabel(week))).append("</span><span>").append(riders)
                .append(riders == 1 ? " rider" : " riders").append("</span></p>");
        if (live) {
            b.append("<div class=\"box\">This is <strong>this week's</strong> leaderboard. It changes until Sunday midnight UTC. ")
                    .append("<a href=\"/\">Play Endless now →</a></div>");
        }
        b.append("<h2>").append(live ? "Results so far" : "Final results").append("</h2>");
        if (top.isEmpty()) {
            b.append("<p>No Endless runs this week yet. <a href=\"/\">Set the first score</a>.</p>");
        } else {
            EndlessBest first = top.get(0);
            b.append("<p>").append(esc(first.getPlayer().getName())).append(live ? " leads" : " won").append(" the week with ")
                    .append(points(first.getBestScore())).append(" points over ").append(metres(first.getBestDistance())).append(".</p>");
            b.append("<table><thead><tr><th>Rank</th><th>Rider</th><th>Score</th><th>Distance</th></tr></thead><tbody>");
            int rank = 0;
            for (EndlessBest r : top) {
                b.append("<tr><td>").append(++rank).append("</td><td>").append(esc(r.getPlayer().getName())).append("</td><td>")
                        .append(points(r.getBestScore())).append("</td><td>").append(metres(r.getBestDistance())).append("</td></tr>");
            }
            b.append("</tbody></table>");
        }
        b.append("<h2>Daily mountains of this week</h2><ul>");
        for (int i = 0; i < 7; i++) {
            LocalDate d = monday.plusDays(i);
            if (d.isBefore(FIRST_DAY) || d.isAfter(clock.today())) continue;
            DailyTheme t = DailyTheme.of(d);
            b.append("<li><a href=\"/daily/").append(d).append("\">Mountain #").append(dayNum(d)).append("</a> · ")
                    .append(esc(d.format(LONG))).append(t == null ? "" : " · " + esc(t.name())).append("</li>");
        }
        b.append("</ul><nav class=\"pager\"><a href=\"/endless\">All Endless weeks</a></nav>");
        b.append(howEndlessWorks());
        String title = "Endless " + weekLabel(week);
        String desc = "Outski Endless leaderboard for " + weekLabel(week) + ": " + riders + (riders == 1 ? " rider" : " riders")
                + (top.isEmpty() ? "." : ", best score " + points(top.get(0).getBestScore()) + ".");
        return html(page(title, "Endless " + week.substring(5), desc, "/endless/" + week, b.toString()), live ? 120 : 3600);
    }

    private static String howEndlessWorks() {
        return "<h2>How Endless works</h2><p>Every Endless run is a new map without a finish. The avalanche keeps coming and the "
                + "mountain gets harder the further you go. Tricks score points, and chaining them within a few seconds raises a "
                + "multiplier up to ×5 – that is why the best scores are much higher than the distance. "
                + "More in <a href=\"/about\">About Outski</a>.</p>";
    }

    // ---------- sitemap ----------

    @GetMapping(value = "/sitemap.xml", produces = MediaType.APPLICATION_XML_VALUE)
    @Transactional(readOnly = true)
    public ResponseEntity<String> sitemap() {
        LocalDate today = clock.today();
        StringBuilder x = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
                + "<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\" xmlns:xhtml=\"http://www.w3.org/1999/xhtml\">\n");
        url(x, "/", today, "daily", "1.0");
        url(x, "/about", null, "monthly", "0.8");
        url(x, "/daily", today, "daily", "0.9");
        url(x, "/endless", today, "daily", "0.7");
        url(x, "/daily/" + today, today, "hourly", "0.9");
        for (DayRow d : dailyDays()) {
            if (!d.day().equals(today)) url(x, "/daily/" + d.day(), d.day().plusDays(1), "never", "0.6");
        }
        String current = clock.currentWeek();
        url(x, "/endless/" + current, today, "hourly", "0.7");
        for (WeekRow w : endlessWeeks()) {
            if (!w.week().equals(current)) url(x, "/endless/" + w.week(), null, "never", "0.5");
        }
        for (String[] p : new String[][] {{"/impressum", "/de/impressum"}, {"/datenschutz", "/de/datenschutz"}}) {
            for (String loc : p) {
                x.append("  <url><loc>").append(BASE).append(loc).append("</loc><changefreq>yearly</changefreq><priority>0.2</priority>\n")
                        .append("    <xhtml:link rel=\"alternate\" hreflang=\"en\" href=\"").append(BASE).append(p[0]).append("\"/>")
                        .append("<xhtml:link rel=\"alternate\" hreflang=\"de\" href=\"").append(BASE).append(p[1]).append("\"/></url>\n");
            }
        }
        x.append("</urlset>\n");
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_XML)
                .cacheControl(CacheControl.maxAge(1, TimeUnit.HOURS).cachePublic()).body(x.toString());
    }

    private static void url(StringBuilder x, String loc, LocalDate lastmod, String freq, String prio) {
        x.append("  <url><loc>").append(BASE).append(loc).append("</loc>");
        if (lastmod != null) x.append("<lastmod>").append(lastmod).append("</lastmod>");
        x.append("<changefreq>").append(freq).append("</changefreq><priority>").append(prio).append("</priority></url>\n");
    }

    // ---------- data ----------

    record DayRow(LocalDate day, long riders, String winner, long best) {
    }

    record WeekRow(String week, long riders, String winner, long best) {
    }

    /** Every day with at least one result: riders and the winner, newest first. */
    private List<DayRow> dailyDays() {
        return jdbc.query("SELECT race_day, riders, name, best_time_ms FROM ("
                        + "SELECT d.race_day, p.name, d.best_time_ms, COUNT(*) OVER (PARTITION BY d.race_day) AS riders, "
                        + "ROW_NUMBER() OVER (PARTITION BY d.race_day ORDER BY d.best_time_ms, d.id) AS rn "
                        + "FROM daily_best d JOIN players p ON p.id = d.player_id WHERE p.banned = FALSE AND d.race_day >= ?) x "
                        + "WHERE rn = 1 ORDER BY race_day DESC",
                (rs, i) -> new DayRow(rs.getObject("race_day", LocalDate.class), rs.getLong("riders"), rs.getString("name"),
                        rs.getLong("best_time_ms")), FIRST_DAY);
    }

    /** Every week with at least one Endless result, newest first. */
    private List<WeekRow> endlessWeeks() {
        return jdbc.query("SELECT week, riders, name, best_score FROM ("
                        + "SELECT e.week, p.name, e.best_score, COUNT(*) OVER (PARTITION BY e.week) AS riders, "
                        + "ROW_NUMBER() OVER (PARTITION BY e.week ORDER BY e.best_score DESC, e.id) AS rn "
                        + "FROM endless_best e JOIN players p ON p.id = e.player_id WHERE p.banned = FALSE) x "
                        + "WHERE rn = 1 ORDER BY week DESC",
                (rs, i) -> new WeekRow(rs.getString("week"), rs.getLong("riders"), rs.getString("name"), rs.getLong("best_score")));
    }

    private long count(String sql, Object... args) {
        Long n = jdbc.queryForObject(sql, Long.class, args);
        return n == null ? 0 : n;
    }

    // ---------- formatting ----------

    static int dayNum(LocalDate day) {
        return (int) ChronoUnit.DAYS.between(FIRST_DAY, day) + 1;
    }

    /** Monday of an ISO week "YYYY-Www", or null if there is no such week. */
    static LocalDate monday(String week) {
        try {
            int y = Integer.parseInt(week.substring(0, 4)), w = Integer.parseInt(week.substring(6));
            LocalDate jan4 = LocalDate.of(y, 1, 4);
            if (w < 1 || w > jan4.range(IsoFields.WEEK_OF_WEEK_BASED_YEAR).getMaximum()) return null;
            return jan4.with(IsoFields.WEEK_OF_WEEK_BASED_YEAR, w).with(DayOfWeek.MONDAY);
        } catch (RuntimeException e) {
            return null;
        }
    }

    static String weekLabel(String week) {
        LocalDate m = monday(week);
        if (m == null) return week;
        return "week " + Integer.parseInt(week.substring(6)) + " (" + m.format(DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH))
                + " – " + m.plusDays(6).format(SHORT) + ")";
    }

    /** Like fmtTime in game/src/util.js: m:ss.cc */
    static String time(long ms) {
        long t = Math.max(0, Math.round(ms / 10.0));
        return String.format(Locale.ROOT, "%d:%02d.%02d", t / 6000, (t / 100) % 60, t % 100);
    }

    static String seconds(long ms) {
        return String.format(Locale.ROOT, "%.2f s", ms / 1000.0);
    }

    static String points(long n) {
        return String.format(Locale.ENGLISH, "%,d", n);
    }

    static String metres(long m) {
        return String.format(Locale.ENGLISH, "%,d m", m);
    }

    static String esc(String s) {
        if (s == null) return "";
        StringBuilder b = new StringBuilder(s.length());
        for (char c : s.toCharArray()) {
            switch (c) {
                case '&' -> b.append("&amp;");
                case '<' -> b.append("&lt;");
                case '>' -> b.append("&gt;");
                case '"' -> b.append("&quot;");
                case '\'' -> b.append("&#39;");
                default -> b.append(c);
            }
        }
        return b.toString();
    }

    private static String page(String title, String h1, String description, String path, String body) {
        return "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n"
                + "<title>" + esc(title) + " – Outski</title>\n"
                + "<meta name=\"description\" content=\"" + esc(description) + "\">\n"
                + "<link rel=\"canonical\" href=\"" + BASE + path + "\">\n"
                + "<meta property=\"og:type\" content=\"website\">\n<meta property=\"og:site_name\" content=\"Outski\">\n"
                + "<meta property=\"og:url\" content=\"" + BASE + path + "\">\n"
                + "<meta property=\"og:title\" content=\"" + esc(title) + "\">\n"
                + "<meta property=\"og:description\" content=\"" + esc(description) + "\">\n"
                + "<meta property=\"og:image\" content=\"" + BASE + "/og-image.jpg\">\n"
                + "<meta name=\"twitter:card\" content=\"summary_large_image\">\n"
                + "<link rel=\"icon\" href=\"/favicon.svg\" type=\"image/svg+xml\">\n"
                + "<link rel=\"stylesheet\" href=\"/fonts/fonts.css\">\n<link rel=\"stylesheet\" href=\"/legal.css\">\n"
                + "</head>\n<body>\n<header class=\"top\"><div class=\"in\">\n"
                + "  <div class=\"bar\"><a class=\"brand\" href=\"/\">Outski</a><nav class=\"lang\"><a href=\"/daily\">Daily</a><a href=\"/endless\">Endless</a></nav></div>\n"
                + "  <h1>" + esc(h1) + "</h1>\n</div></header>\n<main>\n" + body + "\n<p><a class=\"cta\" href=\"/\">Play Outski →</a></p>\n</main>\n"
                + FOOTER + "</body>\n</html>\n";
    }

    static final String FOOTER = "<footer><a href=\"/\">Play Outski</a><a href=\"/daily\">Daily results</a><a href=\"/endless\">Endless results</a>"
            + "<a href=\"/about\">About</a><a href=\"/impressum\">Imprint</a><a href=\"/datenschutz\">Privacy policy</a></footer>\n";

    private static ResponseEntity<String> html(String body, int maxAgeSeconds) {
        return ResponseEntity.ok()
                .contentType(new MediaType(MediaType.TEXT_HTML, java.nio.charset.StandardCharsets.UTF_8))
                .cacheControl(CacheControl.maxAge(maxAgeSeconds, TimeUnit.SECONDS).cachePublic())
                .body(body);
    }
}
