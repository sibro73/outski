package ch.silvanbrors.dailydescent.run;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import ch.silvanbrors.dailydescent.trace.TraceCodec;
import java.util.UUID;

/**
 * One finished run.
 * runId – from POST /api/runs/start; it fixes mode and day/week
 * value – daily: finish time in ms, endless: score; null = DNF (only coins are credited)
 * analog – ticks steered with a value between -1, 0 and 1: keys and touch cannot, only a script feeding the input
 * trace – optional: where the run went (game/src/trace.js, gzip JSON in base64), kept for the videos if the run makes the top 100
 */
public record RunRequest(
        @NotNull UUID runId,
        @Min(0) Long value,
        @Min(0) @Max(1_000_000) long distance,
        @Min(0) @Max(5_000) int coins,
        @Min(0) @Max(7_200_000) long durationMs,
        @Size(max = TraceCodec.MAX_BASE64_CHARS) String trace,
        @Min(0) int analog) {
}
