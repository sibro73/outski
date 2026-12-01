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
    public boolean record(long timeMs) {
        attempts++;
        updatedAt = Instant.now();
        if (attempts == 1 || timeMs < bestTimeMs) {
            bestTimeMs = timeMs;
            return true;
        }
        return false;
    }

    public Player getPlayer() { return player; }
    public LocalDate getDay() { return day; }
    public long getBestTimeMs() { return bestTimeMs; }
    public int getAttempts() { return attempts; }
}
