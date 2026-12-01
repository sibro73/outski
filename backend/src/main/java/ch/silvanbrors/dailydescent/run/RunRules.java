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
    /** Fastest plausible daily time: whole course at top speed, minus a small margin. */
    public static final long DAILY_MIN_MS = (long) (DAILY_FINISH_M / MAX_SPEED * 1000) - 2_000;
    public static final long DAILY_MAX_MS = 15 * 60 * 1000;
    /** Trick and close-call bonus can never exceed this many points per metre. */
    public static final long MAX_BONUS_PER_M = 15;

    private RunRules() {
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
