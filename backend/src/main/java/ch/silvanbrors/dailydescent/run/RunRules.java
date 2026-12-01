package ch.silvanbrors.dailydescent.run;

/**
 * Game constants the server needs for plausibility checks.
 * Keep in sync with the client (src/main.js: FIN, VMAX).
 */
public final class RunRules {
    /** Length of the daily course in metres. */
    public static final int DAILY_FINISH_M = 2200;
    /** Top speed in m/s (client VMAX = 38). */
    public static final double MAX_SPEED = 38.0;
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
}
