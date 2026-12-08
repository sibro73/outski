package ch.silvanbrors.dailydescent.quest;

import ch.silvanbrors.dailydescent.trace.TraceCodec;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What happened in one submitted run, for the daily quests and the badge counters. Distance, coins and the finish come
 * from the result (already checked by RunService); tricks, close calls, gates and huge airs from the award events in the
 * run trace (game/src/main.js award(): "Double Backflip + 360° to switch", "Rail Grind 12 m", "Close Call", "Gate", "Huge Air" …).
 * No trace or a broken one: no tricks, the rest still counts.
 */
public record RunFacts(String mode, boolean finished, long distance, int coins, int flips, int tricks, int closeCalls, int gates, int hugeAirs) {

    private static final Pattern FLIP = Pattern.compile("(?:(Double|Triple) )?(?:Front|Back)flip");
    private static final Pattern SPIN = Pattern.compile("\\d+°");

    public static RunFacts of(String mode, boolean finished, long distance, int coins, String trace) {
        int flips = 0, tricks = 0, closeCalls = 0, gates = 0, hugeAirs = 0;
        if (trace != null) {
            try {
                for (TraceCodec.Event e : TraceCodec.decode(trace).events()) {
                    if (!"award".equals(e.type()) || e.arg() == null) continue;
                    String label = e.arg();
                    switch (label) {
                        case "Close Call" -> closeCalls++;
                        case "Gate" -> gates++;
                        case "Huge Air" -> hugeAirs++;
                        default -> {
                            Matcher m = FLIP.matcher(label);
                            int f = 0;
                            while (m.find()) f += m.group(1) == null ? 1 : m.group(1).equals("Double") ? 2 : 3;
                            flips += f;
                            if (f > 0 || label.contains("Air Roll") || label.startsWith("Rail Grind") || SPIN.matcher(label).find()) tricks++;
                        }
                    }
                }
            } catch (TraceCodec.InvalidTraceException e) {
                // counted without the tricks
            }
        }
        return new RunFacts(mode, finished, distance, coins, flips, tricks, closeCalls, gates, hugeAirs);
    }
}
