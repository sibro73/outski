package ch.silvanbrors.dailydescent.run;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface RunSessionRepository extends JpaRepository<RunSession, UUID> {

    /** Marks an open session as finished; returns 0 when it was already used (or never existed). Atomic, so two parallel submits cannot both pass. */
    @Modifying
    @Query("update RunSession s set s.status = 'FINISHED', s.finishedAt = :now where s.id = :id and s.status = 'OPEN'")
    int finish(@Param("id") UUID id, @Param("now") Instant now);

    /** Open runs of a player, oldest first. */
    @Query("select s from RunSession s where s.player.id = :playerId and s.status = 'OPEN' order by s.startedAt")
    List<RunSession> findOpen(@Param("playerId") UUID playerId);

    /** Submitted runs of a player for a day / week (kept until {@code deleteStartedBefore}). */
    @Query("select s from RunSession s where s.player.id = :playerId and s.mode = :mode and s.key = :key and s.status = 'FINISHED'")
    List<RunSession> findFinished(@Param("playerId") UUID playerId, @Param("mode") String mode, @Param("key") String key);

    /** Closes open runs without a result (a newer start replaced them); they still count as started. */
    @Modifying
    @Query("update RunSession s set s.status = 'DROPPED' where s.id in :ids and s.status = 'OPEN'")
    int drop(@Param("ids") List<UUID> ids);

    @Modifying
    @Query("delete from RunSession s where s.startedAt < :cutoff")
    int deleteStartedBefore(@Param("cutoff") Instant cutoff);

    @Modifying
    @Query("delete from RunSession s where s.player.id = :playerId")
    int deleteByPlayer(@Param("playerId") UUID playerId);
}
