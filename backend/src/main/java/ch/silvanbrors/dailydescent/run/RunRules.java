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
    /** Top speed in m/s. Limits for submitted runs: application.yml, dd.anticheat (AntiCheatProperties). */
    public static final double MAX_SPEED = SHARED.get("maxSpeed").asDouble();
    /** Daily map seed template from rules.json, {date} = YYYY-MM-DD (the game builds the map from it). */
    public static final String DAILY_SEED = SHARED.get("dailySeed").asText();

    private RunRules() {
    }

    /** Seed of the daily map of a day, as the game computes it. */
    public static String dailySeed(java.time.LocalDate day) {
        return DAILY_SEED.replace("{date}", day.toString());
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
