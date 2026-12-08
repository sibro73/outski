package ch.silvanbrors.dailydescent.run;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Limits for submitted runs, from application.yml (dd.anticheat.*). They make made-up results harder, but cannot
 * prove a run was really played: that needs replay validation.
 *
 * @param dailyMinMs         fastest accepted daily time. A clean run at the speed limit takes 44.8–49.5 s depending on
 *                           the map (game: cleanRunTime()); the best real players are ~10 % under it with boosts.
 * @param dailyMaxMs         slowest accepted daily time
 * @param timeOverDurationMs a daily time may be this much longer than the reported run duration (rounding)
 * @param clockSlackMs       the reported run duration may exceed the server's time since /start by this much
 * @param maxIdleMs          the server's time since /start may exceed the reported run duration by at most this much
 *                           (intro, tutorial in slow motion, a watched ad, waiting for the server, a pause)
 * @param sessionTtl         a run must be submitted within this time after its start
 * @param maxOpenRuns        open runs per player; a new start drops the oldest ones above this
 * @param maxDailyRuns       daily runs per player and day that lasted at least {@code countedRunMs} (bots ride
 *                           hundreds of whole runs to tune themselves); quick restarts do not count
 * @param countedRunMs       a run counts for maxDailyRuns from this long (server time from start to result)
 * @param keyGrace           after midnight UTC (or the start of a new week) runs for the previous day/week can still
 *                           be started this long, for tabs that were opened before
 * @param speedFactor        average speed over a run may exceed the top speed by this factor (steep parts, boosts)
 * @param distanceSlackM     extra metres allowed on top of that
 * @param endlessBonusPerM   endless bonus points (tricks, gates …) per metre at most
 * @param endlessBonusSlack  extra bonus points allowed on top, so a short run with one big trick passes
 * @param coinsPerM          coins per metre at most
 * @param coinsSlack         extra coins allowed on top
 */
@ConfigurationProperties("dd.anticheat")
public record AntiCheatProperties(
        long dailyMinMs,
        long dailyMaxMs,
        long timeOverDurationMs,
        long clockSlackMs,
        long maxIdleMs,
        Duration sessionTtl,
        int maxOpenRuns,
        int maxDailyRuns,
        long countedRunMs,
        Duration keyGrace,
        double speedFactor,
        long distanceSlackM,
        long endlessBonusPerM,
        long endlessBonusSlack,
        double coinsPerM,
        long coinsSlack) {
}
