package ch.silvanbrors.dailydescent.run;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.util.UUID;

/**
 * One finished run.
 * runId – from POST /api/runs/start; it fixes mode and day/week
 * value – daily: finish time in ms, endless: score; null = DNF (only coins are credited)
 */
public record RunRequest(
        @NotNull UUID runId,
        @Min(0) Long value,
        @Min(0) @Max(1_000_000) long distance,
        @Min(0) @Max(5_000) int coins,
        @Min(0) @Max(7_200_000) long durationMs) {
}
