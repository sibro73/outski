package ch.silvanbrors.dailydescent.trace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.zip.GZIPInputStream;

/**
 * Reads the run trace the game sends (game/src/trace.js): base64 of gzip JSON
 * {v: 1, hz, seed, version, mode, n, s: six delta-encoded channels [x, d, h, yaw, pitch, roll] in 1/100, ev: [[tMs, type, arg?]]}.
 * Only the shape is checked here; whether it fits the result is {@link TraceCheck}.
 */
public final class TraceCodec {

    /** At most this many gzip bytes are stored per trace. */
    public static final int MAX_GZIP_BYTES = 64 * 1024;
    /** Base64 of MAX_GZIP_BYTES. */
    public static final int MAX_BASE64_CHARS = (MAX_GZIP_BYTES + 2) / 3 * 4;
    /** Unpacked JSON larger than this is refused (gzip bombs). */
    static final int MAX_JSON_BYTES = 4 * 1024 * 1024;
    static final int CHANNELS = 6;
    static final Set<Integer> RATES = Set.of(20, 10, 5);
    /** Longest run the server accepts at all (RunRequest durationMs ≤ 2 h). */
    static final int MAX_SECONDS = 7_200;
    static final int MAX_EVENTS = 10_000;
    private static final ObjectMapper JSON = new ObjectMapper();

    /** A decoded trace: channels as absolute values in 1/100 (cm, centi-radians). */
    public record Trace(int hz, String seed, int version, String mode, int n, long[][] channels, List<Event> events, byte[] gzip) {
        public long x(int j) { return channels[0][j]; }
        public long d(int j) { return channels[1][j]; }
    }

    public record Event(long tMs, String type, String arg) {
    }

    public static class InvalidTraceException extends Exception {
        InvalidTraceException(String message) {
            super(message);
        }
    }

    private TraceCodec() {
    }

    public static Trace decode(String base64) throws InvalidTraceException {
        if (base64 == null || base64.length() > MAX_BASE64_CHARS) throw new InvalidTraceException("missing or too big");
        byte[] gzip;
        try {
            gzip = Base64.getDecoder().decode(base64);
        } catch (IllegalArgumentException e) {
            throw new InvalidTraceException("not base64");
        }
        if (gzip.length > MAX_GZIP_BYTES) throw new InvalidTraceException("too big");
        JsonNode root;
        try {
            root = JSON.readTree(gunzip(gzip));
        } catch (IOException e) {
            throw new InvalidTraceException("not gzip JSON: " + e.getMessage());
        }
        if (root == null || root.path("v").asInt() != 1) throw new InvalidTraceException("unknown format");
        int hz = root.path("hz").asInt();
        if (!RATES.contains(hz)) throw new InvalidTraceException("unknown rate " + hz);
        String seed = root.path("seed").asText("");
        if (seed.isEmpty() || seed.length() > 64) throw new InvalidTraceException("bad seed");
        String mode = root.path("mode").asText("");
        if (!mode.equals("daily") && !mode.equals("endless")) throw new InvalidTraceException("bad mode");
        int n = root.path("n").asInt(-1);
        if (n < 1 || n > hz * MAX_SECONDS) throw new InvalidTraceException("bad sample count");
        JsonNode s = root.path("s");
        if (!s.isArray() || s.size() != CHANNELS) throw new InvalidTraceException("bad channels");
        long[][] channels = new long[CHANNELS][];
        for (int c = 0; c < CHANNELS; c++) {
            JsonNode ch = s.get(c);
            if (!ch.isArray() || ch.size() != n) throw new InvalidTraceException("channel " + c + " has the wrong length");
            long[] out = new long[n];
            long acc = 0;
            for (int j = 0; j < n; j++) {
                JsonNode v = ch.get(j);
                if (!v.isIntegralNumber() || !v.canConvertToInt()) throw new InvalidTraceException("channel " + c + " is not integers");
                acc += v.asInt();
                if (Math.abs(acc) > 1_000_000_000L) throw new InvalidTraceException("value out of range");
                out[j] = acc;
            }
            channels[c] = out;
        }
        JsonNode ev = root.path("ev");
        if (!ev.isArray() || ev.size() > MAX_EVENTS) throw new InvalidTraceException("bad events");
        List<Event> events = new ArrayList<>(ev.size());
        for (JsonNode e : ev) {
            if (!e.isArray() || e.size() < 2 || e.size() > 3 || !e.get(0).isIntegralNumber() || !e.get(1).isTextual()) {
                throw new InvalidTraceException("bad event");
            }
            String type = e.get(1).asText(), arg = e.size() == 3 ? e.get(2).asText() : null;
            if (type.length() > 16 || (arg != null && arg.length() > 80)) throw new InvalidTraceException("bad event");
            events.add(new Event(e.get(0).asLong(), type, arg));
        }
        return new Trace(hz, seed, root.path("version").asInt(), mode, n, channels, List.copyOf(events), gzip);
    }

    private static byte[] gunzip(byte[] gzip) throws IOException {
        try (InputStream in = new GZIPInputStream(new ByteArrayInputStream(gzip))) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            for (int r; (r = in.read(buf)) > 0; ) {
                if (out.size() + r > MAX_JSON_BYTES) throw new IOException("unpacks to more than " + MAX_JSON_BYTES + " bytes");
                out.write(buf, 0, r);
            }
            return out.toByteArray();
        }
    }
}
