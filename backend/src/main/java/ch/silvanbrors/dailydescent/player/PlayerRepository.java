package ch.silvanbrors.dailydescent.player;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface PlayerRepository extends JpaRepository<Player, UUID> {
    Optional<Player> findByTokenHash(String tokenHash);

    Optional<Player> findByEmail(String email);

    /**
     * Buys an item in one atomic update: only if the player still has the coins and nothing else changed the owned list
     * in between (two quick clicks, two tabs). Returns 1 on success, 0 otherwise.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE Player p SET p.coins = p.coins - :price, p.owned = :newOwned "
            + "WHERE p.id = :id AND p.coins >= :price AND p.owned = :oldOwned")
    int buy(@Param("id") UUID id, @Param("price") long price, @Param("oldOwned") String oldOwned, @Param("newOwned") String newOwned);
}
