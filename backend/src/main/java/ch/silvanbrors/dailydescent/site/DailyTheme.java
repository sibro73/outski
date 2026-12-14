package ch.silvanbrors.dailydescent.site;

import ch.silvanbrors.dailydescent.run.RunRules;
import java.time.LocalDate;
import java.util.List;

/**
 * The theme of a daily mountain (light, weather, mix of the slope), picked from the seed exactly like pickTheme in
 * game/src/world.js. The ids, names and weights here must match THEMES there (SitePagesTest checks it); the long texts
 * are only for the website.
 */
public record DailyTheme(String id, String name, String tagline, int weight, String text) {

    /**
     * The daily seed changed on this day (rules.json dailySeed): the theme of earlier days can no longer be computed,
     * so their pages show the results without a theme.
     */
    public static final LocalDate KNOWN_SINCE = LocalDate.of(2026, 12, 8);

    public static final List<DailyTheme> ALL = List.of(
            new DailyTheme("bluebird", "Bluebird Day", "Clear sky, sharp shadows, every line visible.", 2,
                    "A cloudless sky and hard sunlight: every tree, rock and kicker throws a crisp shadow, so you can read the slope far ahead. "
                            + "Bluebird days are the fairest test of pure speed – nothing hides, and the fastest line is the one you dare to hold."),
            new DailyTheme("snowfall", "Snowfall", "Grey sky and flakes in the air.", 1,
                    "Flat grey light and snow drifting across the screen. The trees carry fresh snow and the contrast on the slope is softer, "
                            + "so bumps and kickers show up later than on a sunny day. Look further ahead than usual and keep your steering calm."),
            new DailyTheme("golden", "Golden Hour", "Low sun, long shadows, glowing peaks.", 2,
                    "The sun sits low over the ridge and paints the peaks orange. Long shadows stretch across the piste and make the "
                            + "rollers and cliffs easy to spot, but they also hide what lies in the dark strips between the trees."),
            new DailyTheme("fog", "Fog Day", "You see only a few trees ahead – trust the lanes.", 1,
                    "Thick fog swallows the mountain: you see only a few trees ahead of you. Fog days reward riders who know where the open "
                            + "lanes run and who react fast when an obstacle appears out of the white. Small mistakes cost more than on any other day."),
            new DailyTheme("night", "Night Run", "Dark slopes, lamps in the villages and your headlamp.", 2,
                    "The mountain is dark. Your headlamp lights the snow in front of you, and the villages glow with street lamps and lit "
                            + "windows. Obstacles appear late at the edge of the light cone, so tricks off the kickers take nerve."),
            new DailyTheme("sunrise", "Sunrise", "First light: pink peaks and long shadows.", 2,
                    "First light of the day: the summits turn pink while the valley is still blue and cold. The low sun gives long, "
                            + "soft shadows – good visibility with a lot of atmosphere."),
            new DailyTheme("dusk", "Blue Hour", "The sun is gone, the sky glows, the lamps come on.", 2,
                    "The sun has just set: the sky still glows deep blue and the first lamps come on in the villages. Visibility is "
                            + "between day and night – you see the shape of the slope, but details fade quickly in the distance."),
            new DailyTheme("nightsnow", "Night Snowfall", "Flakes in your headlamp, the villages glow.", 1,
                    "Night and snowfall together: flakes flash through the beam of your headlamp, the trees are covered in white and the "
                            + "villages glow orange through the snow. One of the hardest themes to read – and one of the best looking."),
            new DailyTheme("powder", "Powder Day", "Deep fresh snow: a bit slower, a lot of spray.", 1,
                    "Deep fresh snow covers the whole mountain. You ride about 7% slower than on a normal day and throw a big cloud of spray "
                            + "in every turn. Times on Powder Days are slower across the board, so compare them only with other Powder Days."),
            new DailyTheme("ice", "Ice Day", "Crisp and cold: frozen lakes and fewer villages.", 1,
                    "Crisp, cold air and a lot of ice: there are about two and a half times as many frozen lakes as usual and fewer "
                            + "villages. The open terrain means long, fast stretches between the obstacles."),
            new DailyTheme("village", "Village Day", "One village after the other and busy roads.", 1,
                    "Almost the whole course runs through villages: chalets, roofs to jump off and roads with more cars than on any other "
                            + "day. Crossing a road at the wrong moment ends your run, so timing matters as much as speed."),
            new DailyTheme("glacier", "Glacier Day", "Ice, crevasses and seracs.", 1,
                    "High alpine terrain with hardly any villages: blue ice, seracs and crevasses that you have to hop over or ride around. "
                            + "Glacier sections stay steep or flat – no rollers, cliffs or gullies – but one missed hop over a crevasse is enough."));

    /** Theme of the daily mountain of a day, or null before {@link #KNOWN_SINCE}. */
    public static DailyTheme of(LocalDate day) {
        if (day.isBefore(KNOWN_SINCE)) return null;
        return pick("theme:" + RunRules.dailySeed(day));
    }

    /** pickTheme(seed) of world.js: rngFor('theme:' + seed)() weighted over ALL. */
    static DailyTheme pick(String key) {
        int total = ALL.stream().mapToInt(DailyTheme::weight).sum();
        double x = mulberry32(xmur3(key)) * total;
        for (DailyTheme t : ALL) {
            x -= t.weight;
            if (x < 0) return t;
        }
        return ALL.get(0);
    }

    /** First value of xmur3(str)() in util.js. */
    private static int xmur3(String s) {
        int h = 1779033703 ^ s.length();
        for (int i = 0; i < s.length(); i++) {
            h = (h ^ s.charAt(i)) * -862048943; // 3432918353
            h = (h << 13) | (h >>> 19);
        }
        h = (h ^ (h >>> 16)) * -2048144789; // 2246822507
        h = (h ^ (h >>> 13)) * -1028477387; // 3266489909
        return h ^ (h >>> 16);
    }

    /** First value of mulberry32(a)() in util.js, in [0, 1). */
    private static double mulberry32(int a) {
        a = a + 0x6d2b79f5;
        int t = (a ^ (a >>> 15)) * (1 | a);
        t = (t + ((t ^ (t >>> 7)) * (61 | t))) ^ t;
        return Integer.toUnsignedLong(t ^ (t >>> 14)) / 4294967296.0;
    }
}
