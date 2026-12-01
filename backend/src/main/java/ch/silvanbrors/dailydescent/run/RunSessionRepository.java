package ch.silvanbrors.dailydescent.run;

import java.time.Instant;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface RunSessionRepository extends JpaRepository<RunSession, UUID> {

    /** Deletes the session; returns 0 when it was already used (or never existed). */
    @Modifying
    @Query("delete from RunSession s where s.id = :id")
    int consume(@Param("id") UUID id);

    @Modifying
    @Query("delete from RunSession s where s.startedAt < :cutoff")
    int deleteStartedBefore(@Param("cutoff") Instant cutoff);
}
