package ch.silvanbrors.dailydescent.video;

import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.run.DailyBestRepository;
import ch.silvanbrors.dailydescent.run.EndlessBestRepository;
import ch.silvanbrors.dailydescent.run.RunRules;
import ch.silvanbrors.dailydescent.trace.RunTrace;
import ch.silvanbrors.dailydescent.trace.RunTraceRepository;
import ch.silvanbrors.dailydescent.trace.TraceService;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Data for the daily video pipeline (docs/VIDEO_PIPELINE_PLAN.md): the top 100 real riders of a day / week with the
 * traces of their best runs. Not public: needs the header X-Video-Token = VIDEO_API_TOKEN; without that variable the
 * endpoints do not exist (404). Mock riders are not stored on the server: the pipeline adds them with game/src/mocks.js.
 */
@RestController
@RequestMapping("/api/video")
public class VideoController {

    public static final String TOKEN_HEADER = "X-Video-Token";
    private static final Pattern WEEK = Pattern.compile("\\d{4}-W\\d{2}");

    private final DailyBestRepository daily;
    private final EndlessBestRepository endless;
    private final RunTraceRepository traces;
    private final byte[] token;

    public VideoController(DailyBestRepository daily, EndlessBestRepository endless, RunTraceRepository traces,
                           @Value("${dd.video.token:}") String token) {
        this.daily = daily;
        this.endless = endless;
        this.traces = traces;
        this.token = token.getBytes(StandardCharsets.UTF_8);
    }

    /** Top 100 of a daily mountain, fastest first. date = YYYY-MM-DD. */
    @GetMapping("/daily/{date}")
    @Transactional(readOnly = true)
    public Board daily(@RequestHeader(value = TOKEN_HEADER, required = false) String auth, @PathVariable String date) {
        authorize(auth);
        LocalDate day;
        try {
            day = LocalDate.parse(date);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid date");
        }
        Map<UUID, RunTrace> byPlayer = tracesOf("daily", day.toString());
        List<Entry> entries = new ArrayList<>();
        for (var b : daily.findByDayAndPlayerBannedFalseOrderByBestTimeMsAsc(day, PageRequest.of(0, TraceService.TOP))) {
            entries.add(entry(entries.size() + 1, b.getPlayer(), b.getBestTimeMs(), byPlayer));
        }
        return new Board("daily", day.toString(), RunRules.dailySeed(day), RunRules.VERSION, RunRules.DAILY_FINISH_M, entries);
    }

    /** Top 100 endless scores of an ISO week, highest first. week = YYYY-Www. Every run has its own map (trace seed). */
    @GetMapping("/endless/{week}")
    @Transactional(readOnly = true)
    public Board endless(@RequestHeader(value = TOKEN_HEADER, required = false) String auth, @PathVariable String week) {
        authorize(auth);
        if (!WEEK.matcher(week).matches()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid week");
        Map<UUID, RunTrace> byPlayer = tracesOf("endless", week);
        List<Entry> entries = new ArrayList<>();
        for (var b : endless.findByWeekAndPlayerBannedFalseOrderByBestScoreDesc(week, PageRequest.of(0, TraceService.TOP))) {
            entries.add(entry(entries.size() + 1, b.getPlayer(), b.getBestScore(), byPlayer));
        }
        return new Board("endless", week, null, RunRules.VERSION, null, entries);
    }

    private Map<UUID, RunTrace> tracesOf(String mode, String key) {
        return traces.findByModeAndRaceKey(mode, key).stream()
                .collect(Collectors.toMap(t -> t.getPlayer().getId(), Function.identity()));
    }

    /** The trace only if it belongs to the result on the board. */
    private static Entry entry(int rank, Player player, long value, Map<UUID, RunTrace> byPlayer) {
        RunTrace t = byPlayer.get(player.getId());
        Trace trace = t == null || t.getResultValue() != value ? null
                : new Trace(t.getRunId(), t.getSeed(), t.getGameVersion(), t.getSuspect(), Base64.getEncoder().encodeToString(t.getTrace()));
        return new Entry(rank, player.getId(), player.getName(), value, false, trace);
    }

    private void authorize(String auth) {
        if (token.length == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        if (auth == null || !MessageDigest.isEqual(token, auth.getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Video token required");
        }
    }

    /** seed: the daily map (null for endless: see each trace); finishM: daily course length. */
    public record Board(String mode, String key, String seed, int version, Integer finishM, List<Entry> entries) {
    }

    /** value: daily ms / endless points. isFake is always false here (mocks come from game/src/mocks.js). */
    public record Entry(int rank, UUID playerId, String name, long value, boolean isFake, Trace trace) {
    }

    /** data: base64 of the gzip JSON from game/src/trace.js; suspect: null or why it contradicts the result. */
    public record Trace(UUID runId, String seed, int version, String suspect, String data) {
    }
}
