package ch.silvanbrors.dailydescent.trace;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import ch.silvanbrors.dailydescent.run.RunRequest;
import ch.silvanbrors.dailydescent.run.RunRules;
import ch.silvanbrors.dailydescent.trace.TraceCodec.Trace;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class TraceCheckTest {

    static final String DAY = "2026-12-03", SEED = RunRules.dailySeed(LocalDate.parse(DAY));
    static final int V = RunRules.VERSION, FIN = RunRules.DAILY_FINISH_M;

    static RunRequest daily(long ms) {
        return new RunRequest(UUID.randomUUID(), ms, FIN, 0, ms, null, 0);
    }

    static Trace decode(Object t) throws Exception {
        return TraceCodec.decode(TestTraces.encode(t));
    }

    @Test
    void cleanDailyRunIsPlausible() throws Exception {
        assertNull(TraceCheck.check(decode(TestTraces.straight("daily", SEED, V, 45, FIN, "finish")), "daily", DAY, daily(45_000)));
    }

    @Test
    void contradictionsAreFound() throws Exception {
        Trace ok = decode(TestTraces.straight("daily", SEED, V, 45, FIN, "finish"));
        assertEquals("trace is from another mode", TraceCheck.check(ok, "endless", "2026-W49", daily(45_000)));
        assertEquals("trace length does not match the run duration", TraceCheck.check(ok, "daily", DAY, daily(40_000)));
        assertEquals("trace is from another map", TraceCheck.check(decode(TestTraces.straight("daily", "2026-12-02/2", V, 45, FIN, "finish")), "daily", DAY, daily(45_000)));
        assertEquals("trace is from game version " + (V - 1), TraceCheck.check(decode(TestTraces.straight("daily", SEED, V - 1, 45, FIN, "finish")), "daily", DAY, daily(45_000)));
        assertEquals("trace does not reach the finish", TraceCheck.check(decode(TestTraces.straight("daily", SEED, V, 45, FIN - 50, "finish")), "daily", DAY, daily(45_000)));
        // time and duration agree with each other but not with the trace
        assertEquals("trace length does not match the run duration", TraceCheck.check(ok, "daily", DAY, daily(35_000)));
        // 30 s at walking pace, then 900 m at 80 m/s
        var dash = TestTraces.trace("daily", SEED, V, 20, 900, j -> new double[] {0, j < 600 ? j * 0.08 : Math.min(948, 48 + (j - 599) * 4.0), 0, 0, 0, 0}, List.of());
        assertTrue(TraceCheck.check(decode(dash), "daily", DAY, daily(45_000)).startsWith("too fast at 30."));
    }

    @Test
    void reviveMayMoveYouSidewaysOnce() throws Exception {
        // 60 s endless run, revived at 30 s: 15 m back onto the lane in one sample
        var revived = TestTraces.trace("endless", "endless-123", V, 20, 1200, j -> new double[] {j < 600 ? 0 : 15, 20 * (j + 1) / 20.0, 0, 0, 0, 0},
                List.of(List.of(30_020, "end", "crash"), List.of(30_020, "revive"))); // between the samples at 30.00 and 30.05 s
        RunRequest run = new RunRequest(UUID.randomUUID(), 3000L, 1200, 0, 60_000, null, 0);
        assertNull(TraceCheck.check(decode(revived), "endless", "2026-W49", run));
        var twice = TestTraces.trace("endless", "endless-123", V, 20, 1200, j -> new double[] {0, 20 * (j + 1) / 20.0, 0, 0, 0, 0},
                List.of(List.of(10_000, "revive"), List.of(20_000, "revive")));
        assertEquals("more than one revive", TraceCheck.check(decode(twice), "endless", "2026-W49", run));
        var noRevive = TestTraces.trace("endless", "endless-123", V, 20, 1200, j -> new double[] {j < 600 ? 0 : 15, 20 * (j + 1) / 20.0, 0, 0, 0, 0}, List.of());
        assertTrue(TraceCheck.check(decode(noRevive), "endless", "2026-W49", run).startsWith("too fast"));
        assertEquals("trace distance does not match", TraceCheck.check(decode(revived), "endless", "2026-W49",
                new RunRequest(UUID.randomUUID(), 3000L, 1500, 0, 60_000, null, 0)));
        assertEquals("trace is from another map", TraceCheck.check(decode(TestTraces.trace("endless", "2026-12-03/2", V, 20, 1200,
                j -> new double[] {0, 20 * (j + 1) / 20.0, 0, 0, 0, 0}, List.of())), "endless", "2026-W49", run));
    }
}
