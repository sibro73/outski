package ch.silvanbrors.dailydescent.run;

import ch.silvanbrors.dailydescent.player.Player;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;

public interface EndlessBestRepository extends JpaRepository<EndlessBest, Long> {

    Optional<EndlessBest> findByPlayerAndWeek(Player player, String week);

    @EntityGraph(attributePaths = "player")
    List<EndlessBest> findByWeekAndPlayerBannedFalseOrderByBestScoreDesc(String week, Pageable pageable);

    /** Admin view: banned players included. */
    @EntityGraph(attributePaths = "player")
    List<EndlessBest> findByWeekOrderByBestScoreDesc(String week, Pageable pageable);

    long countByWeekAndPlayerBannedFalseAndBestScoreGreaterThan(String week, long bestScore);

    long countByWeekAndPlayerBannedFalse(String week);
}
