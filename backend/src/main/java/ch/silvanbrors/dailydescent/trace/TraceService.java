package ch.silvanbrors.dailydescent.trace;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.run.RunRequest;
import ch.silvanbrors.dailydescent.run.RunSession;
import ch.silvanbrors.dailydescent.trace.TraceCodec.InvalidTraceException;
import ch.silvanbrors.dailydescent.trace.TraceCodec.Trace;
import java.time.Duration;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Keeps the trace of each player's best run while it is in the top 100, for the daily videos.
 * A trace never decides about the result: a broken or missing one is simply not kept.
 */
@Service
public class TraceService {

    public static final int TOP = 100;
    static final Duration KEEP = Duration.ofDays(14);
    private static final Logger log = LoggerFactory.getLogger(TraceService.class);

    private final RunTraceRepository traces;
    private final GameClock clock;

    public TraceService(RunTraceRepository traces, GameClock clock) {
        this.traces = traces;
        this.clock = clock;
    }

    /**
     * Called after a result was recorded. improved: it is the player's new best; rank: its rank among real players.
     * The stored trace always belongs to the current best: a better run without a usable trace removes the old one.
     */
    public void onResult(Player player, RunSession session, RunRequest run, boolean improved, long rank) {
        if (!improved || run.value() == null) return;
        Optional<RunTrace> existing = traces.findByPlayerAndModeAndRaceKey(player, session.getMode(), session.getKey());
        Trace trace = null;
        if (run.trace() != null && rank <= TOP) {
            try {
                trace = TraceCodec.decode(run.trace());
            } catch (InvalidTraceException e) {
                log.info("Trace of run {} ignored: {}", session.getId(), e.getMessage());
            }
        }
        if (trace == null) {
            existing.ifPresent(traces::delete);
            return;
        }
        String suspect = TraceCheck.check(trace, session.getMode(), session.getKey(), run);
        if (suspect != null) log.warn("Trace of run {} by player {} is suspect: {}", session.getId(), player.getId(), suspect);
        RunTrace row = existing.orElseGet(() -> new RunTrace(player, session.getMode(), session.getKey()));
        row.update(session.getId(), trace.seed(), trace.version(), run.value(), trace.gzip(), suspect, clock.now());
        traces.save(row);
    }

    @Scheduled(cron = "0 17 3 * * *", zone = "UTC")
    @Transactional
    public void purgeOld() {
        int n = traces.deleteCreatedBefore(clock.now().minus(KEEP));
        if (n > 0) log.info("Deleted {} run traces older than {} days", n, KEEP.toDays());
    }
}
