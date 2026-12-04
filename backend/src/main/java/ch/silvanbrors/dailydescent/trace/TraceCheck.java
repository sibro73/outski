package ch.silvanbrors.dailydescent.trace;

import ch.silvanbrors.dailydescent.run.RunRequest;
import ch.silvanbrors.dailydescent.run.RunRules;
import ch.silvanbrors.dailydescent.trace.TraceCodec.Event;
import ch.silvanbrors.dailydescent.trace.TraceCodec.Trace;
import java.time.LocalDate;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Does a trace fit the result it came with? Returns null when plausible, otherwise the reason.
 * The thresholds leave room for every real run; a contradiction marks the trace as suspect (it is not shown in videos),
 * the result itself is still judged by the existing checks in RunService only.
 */
public final class TraceCheck {

    /**
     * Fastest movement between two samples, m/s: top speed 29 × 1.18 (steep) × 1.2 (icy side of a fork) + 4 (boost)
     * + 1.2 (air roll drift) ≈ 46.3, rounded up.
     */
    static final double MAX_SPEED = 50;
    /** Extra metres per sample: a crash pushes you 0.5 m out of the obstacle at once. */
    static final double STEP_SLACK_M = 0.6;
    /** Allowed difference between the trace length and the run duration / finish time, seconds. */
    static final double TIME_SLACK_S = 1.0;
    /** The last sample may lie up to this far before the finish line / the distance reached (one sample at top speed + margin). */
    static final double END_SLACK_M = 5;
    private static final Pattern ENDLESS_SEED = Pattern.compile("endless-\\d{1,10}");

    private TraceCheck() {
    }

    public static String check(Trace t, String mode, String key, RunRequest run) {
        if (!t.mode().equals(mode)) return "trace is from another mode";
        if (t.version() != RunRules.VERSION) return "trace is from game version " + t.version();
        if (mode.equals("daily") ? !t.seed().equals(RunRules.dailySeed(LocalDate.parse(key))) : !ENDLESS_SEED.matcher(t.seed()).matches()) {
            return "trace is from another map";
        }
        double seconds = (double) t.n() / t.hz();
        if (Math.abs(seconds - run.durationMs() / 1000.0) > TIME_SLACK_S) return "trace length does not match the run duration";
        int last = t.n() - 1;
        if (mode.equals("daily")) {
            if (run.value() != null && Math.abs(seconds - run.value() / 1000.0) > TIME_SLACK_S) return "trace length does not match the time";
            if (t.d(last) / 100.0 < RunRules.DAILY_FINISH_M - END_SLACK_M) return "trace does not reach the finish";
        } else {
            long maxD = 0;
            for (int j = 0; j < t.n(); j++) maxD = Math.max(maxD, t.d(j));
            if (Math.abs(maxD / 100.0 - run.distance()) > END_SLACK_M) return "trace distance does not match";
        }
        List<Event> revives = t.events().stream().filter(e -> e.type().equals("revive")).toList();
        if (revives.size() > 1) return "more than one revive";
        double maxStep = MAX_SPEED / t.hz() + STEP_SLACK_M;
        for (int j = 1; j < t.n(); j++) {
            double step = Math.hypot(t.x(j) - t.x(j - 1), t.d(j) - t.d(j - 1)) / 100.0;
            if (step > maxStep && !nearRevive(revives, j, t.hz())) return String.format("too fast at %.1f s", (j + 1.0) / t.hz());
        }
        return null;
    }

    /** A revive puts you back on a safe lane: the samples around it may jump sideways. Sample j is at (j + 1) / hz. */
    private static boolean nearRevive(List<Event> revives, int j, int hz) {
        return revives.stream().anyMatch(e -> Math.abs(e.tMs() / 1000.0 - (j + 0.5) / hz) <= 1.5 / hz);
    }
}
