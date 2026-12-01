package ch.silvanbrors.dailydescent.player;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "players")
public class Player {

    @Id
    private UUID id;

    @Column(nullable = false, length = 16)
    private String name;

    /** SHA-256 of the player's secret token; the token itself is never stored. */
    @Column(name = "token_hash", nullable = false, unique = true, length = 64)
    private String tokenHash;

    @Column(nullable = false)
    private long coins;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected Player() {
    }

    public Player(String name, String tokenHash) {
        this.id = UUID.randomUUID();
        this.name = name;
        this.tokenHash = tokenHash;
        this.coins = 0;
        this.createdAt = Instant.now();
    }

    public UUID getId() { return id; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getTokenHash() { return tokenHash; }
    public long getCoins() { return coins; }
    public void addCoins(long amount) { this.coins += amount; }
    public Instant getCreatedAt() { return createdAt; }
}
