package ch.silvanbrors.dailydescent.run;

import ch.silvanbrors.dailydescent.player.Player;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;

public interface DailyBestRepository extends JpaRepository<DailyBest, Long> {

    Optional<DailyBest> findByPlayerAndDay(Player player, LocalDate day);

    @EntityGraph(attributePaths = "player")
    List<DailyBest> findByDayAndPlayerBannedFalseOrderByBestTimeMsAsc(LocalDate day, Pageable pageable);

    /** Admin view: banned players included. */
    @EntityGraph(attributePaths = "player")
    List<DailyBest> findByDayOrderByBestTimeMsAsc(LocalDate day, Pageable pageable);

    long countByDayAndPlayerBannedFalseAndBestTimeMsLessThan(LocalDate day, long bestTimeMs);

    long countByDayAndPlayerBannedFalse(LocalDate day);
}
