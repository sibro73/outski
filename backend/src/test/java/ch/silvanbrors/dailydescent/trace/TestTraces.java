package ch.silvanbrors.dailydescent.trace;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.IntFunction;
import java.util.zip.GZIPOutputStream;

/** Builds traces in the game's format (game/src/trace.js) for tests. */
public final class TestTraces {

    private static final ObjectMapper JSON = new ObjectMapper();

    private TestTraces() {
    }

    /** A straight run down the middle from 0 to `metres` in `seconds` at 20 Hz, ending with the given end reason. */
    public static Map<String, Object> straight(String mode, String seed, int version, double seconds, double metres, String end) {
        int hz = 20, n = (int) Math.round(seconds * hz);
        return trace(mode, seed, version, hz, n, j -> new double[] {0, metres * (j + 1) / n, 0, 0, 0, 0},
                List.of(List.of(Math.round(seconds * 1000), "end", end)));
    }

    /** sample(j) = {x, d, h, yaw, pitch, roll} in metres / radians. */
    public static Map<String, Object> trace(String mode, String seed, int version, int hz, int n, IntFunction<double[]> sample, List<List<Object>> events) {
        List<List<Long>> s = new ArrayList<>();
        for (int c = 0; c < 6; c++) s.add(new ArrayList<>());
        long[] prev = new long[6];
        for (int j = 0; j < n; j++) {
            double[] v = sample.apply(j);
            for (int c = 0; c < 6; c++) {
                long q = Math.round(v[c] * 100);
                s.get(c).add(j == 0 ? q : q - prev[c]);
                prev[c] = q;
            }
        }
        Map<String, Object> t = new LinkedHashMap<>();
        t.put("v", 1);
        t.put("hz", hz);
        t.put("seed", seed);
        t.put("version", version);
        t.put("mode", mode);
        t.put("n", n);
        t.put("s", s);
        t.put("ev", events);
        return t;
    }

    public static String encode(Object trace) {
        try {
            return gzipBase64(JSON.writeValueAsBytes(trace));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public static String gzipBase64(byte[] raw) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (GZIPOutputStream gz = new GZIPOutputStream(out)) {
            gz.write(raw);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return Base64.getEncoder().encodeToString(out.toByteArray());
    }
}
