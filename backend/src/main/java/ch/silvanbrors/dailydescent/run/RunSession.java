package ch.silvanbrors.dailydescent.run;

import ch.silvanbrors.dailydescent.player.Player;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/** A run the server has seen start; its result can be submitted once. */
@Entity
@Table(name = "run_sessions")
public class RunSession {

    @Id
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "player_id")
    private Player player;

    /** "daily" or "endless". */
    @Column(nullable = false, length = 8)
    private String mode;

    /** Day ("YYYY-MM-DD") or ISO week ("YYYY-Www") the run counts for. */
    @Column(name = "race_key", nullable = false, length = 10)
    private String key;

    @Column(name = "started_at", nullable = false)
    private Instant startedAt;

    protected RunSession() {
    }

    public RunSession(Player player, String mode, String key, Instant startedAt) {
        this.id = UUID.randomUUID();
        this.player = player;
        this.mode = mode;
        this.key = key;
        this.startedAt = startedAt;
    }

    public UUID getId() { return id; }
    public Player getPlayer() { return player; }
    public String getMode() { return mode; }
    public String getKey() { return key; }
    public Instant getStartedAt() { return startedAt; }
}
