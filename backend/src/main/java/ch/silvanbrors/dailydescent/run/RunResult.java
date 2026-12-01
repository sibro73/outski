package ch.silvanbrors.dailydescent.run;

/** best/rank/total are null for a DNF. */
public record RunResult(Long best, Long rank, Long total, long coins) {
}
