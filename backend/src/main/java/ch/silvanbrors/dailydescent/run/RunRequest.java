package ch.silvanbrors.dailydescent.run;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * One finished run.
 * key   – daily: "YYYY-MM-DD", endless: ISO week "YYYY-Www"
 * value – daily: finish time in ms, endless: score; null = DNF (only coins are credited)
 */
public record RunRequest(
        @NotBlank @Size(max = 10) String key,
        @Min(0) Long value,
        @Min(0) @Max(1_000_000) long distance,
        @Min(0) @Max(5_000) int coins,
        @Min(0) @Max(7_200_000) long durationMs) {
}
