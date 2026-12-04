package ch.silvanbrors.dailydescent.run;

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
import java.time.LocalDate;

/** Best finish time of one player on one daily mountain. */
@Entity
@Table(name = "daily_best", uniqueConstraints = @UniqueConstraint(columnNames = {"player_id", "race_day"}))
public class DailyBest {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "player_id")
    private Player player;

    @Column(name = "race_day", nullable = false)
    private LocalDate day;

    @Column(name = "best_time_ms", nullable = false)
    private long bestTimeMs;

    @Column(nullable = false)
    private int attempts;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    /** The best run: when it was started and submitted (server time) and its reported duration. */
    @Column(name = "best_started_at")
    private Instant bestStartedAt;

    @Column(name = "best_finished_at")
    private Instant bestFinishedAt;

    @Column(name = "best_duration_ms")
    private Long bestDurationMs;

    protected DailyBest() {
    }

    public DailyBest(Player player, LocalDate day, long timeMs) {
        this.player = player;
        this.day = day;
        this.bestTimeMs = timeMs;
        this.attempts = 0;
        this.updatedAt = Instant.now();
    }

    /** Records an attempt; returns true when it is a new personal best. */
    public boolean record(long timeMs, Instant startedAt, Instant finishedAt, long durationMs) {
        attempts++;
        updatedAt = finishedAt;
        if (attempts == 1 || timeMs < bestTimeMs) {
            bestTimeMs = timeMs;
            bestStartedAt = startedAt;
            bestFinishedAt = finishedAt;
            bestDurationMs = durationMs;
            return true;
        }
        return false;
    }

    public Player getPlayer() { return player; }
    public LocalDate getDay() { return day; }
    public long getBestTimeMs() { return bestTimeMs; }
    public int getAttempts() { return attempts; }
    public Long getId() { return id; }
    public Instant getUpdatedAt() { return updatedAt; }
    public Instant getBestStartedAt() { return bestStartedAt; }
    public Instant getBestFinishedAt() { return bestFinishedAt; }
    public Long getBestDurationMs() { return bestDurationMs; }
}
