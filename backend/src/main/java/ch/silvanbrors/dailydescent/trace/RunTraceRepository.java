package ch.silvanbrors.dailydescent.trace;

import ch.silvanbrors.dailydescent.player.Player;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface RunTraceRepository extends JpaRepository<RunTrace, Long> {

    Optional<RunTrace> findByPlayerAndModeAndRaceKey(Player player, String mode, String raceKey);

    List<RunTrace> findByModeAndRaceKey(String mode, String raceKey);

    @Modifying
    @Query("delete from RunTrace t where t.createdAt < :before")
    int deleteCreatedBefore(@Param("before") Instant before);
}
