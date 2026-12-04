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

/** Best endless score of one player in one ISO week (e.g. "2026-W49"). */
@Entity
@Table(name = "endless_best", uniqueConstraints = @UniqueConstraint(columnNames = {"player_id", "week"}))
public class EndlessBest {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "player_id")
    private Player player;

    @Column(nullable = false, length = 8)
    private String week;

    @Column(name = "best_score", nullable = false)
    private long bestScore;

    @Column(name = "best_distance", nullable = false)
    private long bestDistance;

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

    protected EndlessBest() {
    }

    public EndlessBest(Player player, String week) {
        this.player = player;
        this.week = week;
        this.updatedAt = Instant.now();
    }

    public boolean record(long score, long distance, Instant startedAt, Instant finishedAt, long durationMs) {
        attempts++;
        updatedAt = finishedAt;
        if (attempts == 1 || score > bestScore) {
            bestScore = score;
            bestDistance = distance;
            bestStartedAt = startedAt;
            bestFinishedAt = finishedAt;
            bestDurationMs = durationMs;
            return true;
        }
        return false;
    }

    public Player getPlayer() { return player; }
    public String getWeek() { return week; }
    public long getBestScore() { return bestScore; }
    public long getBestDistance() { return bestDistance; }
    public int getAttempts() { return attempts; }
    public Long getId() { return id; }
    public Instant getUpdatedAt() { return updatedAt; }
    public Instant getBestStartedAt() { return bestStartedAt; }
    public Instant getBestFinishedAt() { return bestFinishedAt; }
    public Long getBestDurationMs() { return bestDurationMs; }
}
