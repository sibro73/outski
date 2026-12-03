package ch.silvanbrors.dailydescent.trace;

import ch.silvanbrors.dailydescent.player.Player;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.time.Instant;
import java.util.UUID;

/** The trace of a player's best run on one day / in one week (see V3__run_trace.sql). */
@Entity
@Table(name = "run_trace", uniqueConstraints = @UniqueConstraint(columnNames = {"player_id", "mode", "race_key"}))
public class RunTrace {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "run_id", nullable = false)
    private UUID runId;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "player_id")
    private Player player;

    @Column(nullable = false, length = 8)
    private String mode;

    /** Day ("YYYY-MM-DD") or ISO week ("YYYY-Www"). */
    @Column(name = "race_key", nullable = false, length = 10)
    private String raceKey;

    @Column(nullable = false, length = 64)
    private String seed;

    @Column(name = "game_version", nullable = false)
    private int gameVersion;

    /** The result this trace belongs to (daily ms / endless points). */
    @Column(name = "result_value", nullable = false)
    private long resultValue;

    /** gzip JSON as sent by the game. */
    @Column(nullable = false)
    private byte[] trace;

    /** Null = plausible, otherwise the reason it contradicts the result. */
    @Column(length = 200)
    private String suspect;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected RunTrace() {
    }

    public RunTrace(Player player, String mode, String raceKey) {
        this.player = player;
        this.mode = mode;
        this.raceKey = raceKey;
    }

    void update(UUID runId, String seed, int gameVersion, long resultValue, byte[] trace, String suspect, Instant now) {
        this.runId = runId;
        this.seed = seed;
        this.gameVersion = gameVersion;
        this.resultValue = resultValue;
        this.trace = trace;
        this.suspect = suspect;
        this.createdAt = now;
    }

    public UUID getRunId() { return runId; }
    public Player getPlayer() { return player; }
    public String getMode() { return mode; }
    public String getRaceKey() { return raceKey; }
    public String getSeed() { return seed; }
    public int getGameVersion() { return gameVersion; }
    public long getResultValue() { return resultValue; }
    public byte[] getTrace() { return trace; }
    public String getSuspect() { return suspect; }
    public Instant getCreatedAt() { return createdAt; }
}
