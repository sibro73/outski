package ch.silvanbrors.dailydescent.trace;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import ch.silvanbrors.dailydescent.trace.TraceCodec.InvalidTraceException;
import ch.silvanbrors.dailydescent.trace.TraceCodec.Trace;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Random;
import org.junit.jupiter.api.Test;

class TraceCodecTest {

    @Test
    void decodesDeltasToAbsoluteValues() throws Exception {
        var t = TestTraces.trace("daily", "2026-12-03/2", 20, 20, 4, j -> new double[] {-1.5 + j, 10 * j, 0.25, 0.1 * j, 0, -3.14},
                List.of(List.of(1200, "jump", 1), List.of(1500, "land"), List.of(2000, "award", "Backflip + 360°")));
        Trace d = TraceCodec.decode(TestTraces.encode(t));
        assertEquals(20, d.hz());
        assertEquals("2026-12-03/2", d.seed());
        assertEquals("daily", d.mode());
        assertEquals(4, d.n());
        assertArrayEquals(new long[] {-150, -50, 50, 150}, d.channels()[0]);
        assertArrayEquals(new long[] {0, 1000, 2000, 3000}, d.channels()[1]);
        assertArrayEquals(new long[] {-314, -314, -314, -314}, d.channels()[5]);
        assertEquals(3, d.events().size());
        assertEquals("1", d.events().get(0).arg());
        assertNull(d.events().get(1).arg());
        assertEquals("Backflip + 360°", d.events().get(2).arg());
    }

    @Test
    void refusesWhatIsNotATrace() {
        assertThrows(InvalidTraceException.class, () -> TraceCodec.decode(null));
        assertThrows(InvalidTraceException.class, () -> TraceCodec.decode("not base64 !!!"));
        assertThrows(InvalidTraceException.class, () -> TraceCodec.decode(Base64.getEncoder().encodeToString("plain".getBytes())));
        assertThrows(InvalidTraceException.class, () -> TraceCodec.decode(TestTraces.gzipBase64("[1,2,3]".getBytes())));
        Map<String, Object> ok = TestTraces.straight("daily", "s", 20, 10, 100, "finish");
        for (var bad : List.<Map<String, Object>>of(
                with(ok, "v", 2), with(ok, "hz", 30), with(ok, "mode", "race"), with(ok, "seed", ""), with(ok, "n", 5),
                with(ok, "s", List.of(List.of(1, 2))), with(ok, "ev", "x"), with(ok, "ev", List.of(List.of(1))),
                with(ok, "s", List.of(List.of(1.5), List.of(1), List.of(1), List.of(1), List.of(1), List.of(1))))) {
            assertThrows(InvalidTraceException.class, () -> TraceCodec.decode(TestTraces.encode(bad)), bad.toString().substring(0, 60));
        }
    }

    @Test
    void refusesTooBigAndGzipBombs() {
        byte[] noise = new byte[70 * 1024];
        new Random(1).nextBytes(noise); // does not compress: more than 64 KB of gzip
        assertThrows(InvalidTraceException.class, () -> TraceCodec.decode(TestTraces.gzipBase64(noise)));
        // tiny gzip that unpacks to 5 MB
        String bomb = TestTraces.gzipBase64(" ".repeat(5 * 1024 * 1024).getBytes(StandardCharsets.US_ASCII));
        InvalidTraceException e = assertThrows(InvalidTraceException.class, () -> TraceCodec.decode(bomb));
        assertEquals(true, e.getMessage().contains("unpacks"), e.getMessage());
    }

    private static Map<String, Object> with(Map<String, Object> t, String k, Object v) {
        var copy = new java.util.LinkedHashMap<>(t);
        copy.put(k, v);
        return copy;
    }
}
