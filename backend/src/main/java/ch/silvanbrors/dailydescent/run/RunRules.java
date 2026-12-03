package ch.silvanbrors.dailydescent.run;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;

/**
 * Game constants the server needs for plausibility checks.
 * Shared values come from rules.json in the repository root, which the client reads too.
 */
public final class RunRules {
    private static final JsonNode SHARED = load();

    /** Game version; runs from other versions are refused. */
    public static final int VERSION = SHARED.get("version").asInt();
    /** Length of the daily course in metres. */
    public static final int DAILY_FINISH_M = SHARED.get("dailyFinishM").asInt();
    /** Top speed in m/s. */
    public static final double MAX_SPEED = SHARED.get("maxSpeed").asDouble();
    /** Daily map seed template from rules.json, {date} = YYYY-MM-DD (the game builds the map from it). */
    public static final String DAILY_SEED = SHARED.get("dailySeed").asText();
    /** Fastest plausible daily time: whole course at top speed, minus a small margin. */
    public static final long DAILY_MIN_MS = (long) (DAILY_FINISH_M / MAX_SPEED * 1000) - 2_000;
    public static final long DAILY_MAX_MS = 15 * 60 * 1000;
    /**
     * Endless bonus (tricks, gates, close calls) can never exceed this many points per metre, plus BONUS_SLACK.
     * One maxed trick (double flip + 720 at x5 multiplier, client main.js land()) is worth ~17,000 points and a strong
     * player lands a big trick every ~100-150 m, i.e. ~100-150 points per metre. 300 leaves headroom for real runs
     * and still rejects absurd scores; real protection needs replay validation.
     */
    public static final long MAX_BONUS_PER_M = 300;
    /** Extra bonus allowed on top, so a short run with one big trick is not rejected. */
    public static final long BONUS_SLACK = 20_000;

    private RunRules() {
    }

    /** Seed of the daily map of a day, as the game computes it. */
    public static String dailySeed(java.time.LocalDate day) {
        return DAILY_SEED.replace("{date}", day.toString());
    }

    /** Roughly 13 coins per 60 m chunk at most, with slack. */
    public static long maxCoins(long distance) {
        return distance / 3 + 20;
    }

    private static JsonNode load() {
        try (InputStream in = RunRules.class.getResourceAsStream("/rules.json")) {
            if (in == null) {
                throw new IllegalStateException("rules.json missing from the classpath");
            }
            return new ObjectMapper().readTree(in);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
