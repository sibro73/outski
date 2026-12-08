package ch.silvanbrors.dailydescent.player;

import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;

class NameFilterTest {

    private final NameFilter filter = NameFilter.load();

    @Test
    void blocksNamesAndTheUsualTricks() {
        List<String> blocked = List.of(
                "Fuck", "fuckface", "FUCK YOU",          // plain, inside a word, any case
                "Sh1t_Head", "5h1tface", "f4gg0t",         // digits as letters
                "Fuuuuuck", "shiiiit", "Biiitch",         // letters repeated
                "f u c k", "s.h.i.t", "f_u_c_k", "fu ck", // spelled out
                "fück", "Fùck", "Schéisse",               // accents
                "fuсk", "ѕhit",                           // Cyrillic с and ѕ
                "Hurensohn", "Huren Sohn", "Arsch Loch",  // German, also across words
                "Wichser", "Wixer", "Scheisskerl",
                "Hitler", "AdolfHitler", "Sieg Heil",     // hate
                "Nazi", "N4zi", "nazi boy", "Skier1488",
                "Ass", "a s s", "Dick", "Sex", "Anal",    // short words, as a whole word
                "Admin", "Moderator", "Outski",           // reserved
                // names from the live leaderboard the first version let through (compounds, short piece + neighbour)
                "dicklover67", "bigdickrandy", "pimmelmaxxer", "King_Smegma", "n Igger", "NI GGER", "NIG GER",
                "grammarnazi", "sexlord", "cocksucker", "bastard");
        List<String> missed = blocked.stream().filter(filter::allowed).toList();
        assertTrue(missed.isEmpty(), "should be blocked: " + missed);
    }

    @Test
    void allowsNormalNames() {
        List<String> ok = List.of(
                "Silvan", "Lukas Hitz", "Rene Gerber", "Cassandra", "Hancock", "Churer", "Ignazio", "Analena",
                "Sussex", "Essex", "Dickson", "Nutter", "Spicy Toast", "Niger", "Nigeria", "Titus",
                "Siegfried", "Heilbronn", "Max88", "Anna 1", "Jo Li", "Mr X", "Lil Bonk", "Cursed Raclette",
                "NoScope Fondue", "Glitchy Rösti", "Captain Yodel", "Björn", "Zoë", "Øystein", "Grüezi", "Ostrava",
                "Kunterbunt", "Hass", "Klass", "Bass Boss", "Matthias", "Sascha", "Ski Lord 9000",
                "Cocktail King", "Peacock", "Analyst", "Therapist", "Grape Ape", "Kanal", "Assassin", "Classic",
                "Document", "Middlesex", "Anna L", "Annalena", "Hitchcock", "KarlMarx67");
        List<String> wrong = ok.stream().filter(n -> !filter.allowed(n)).toList();
        assertTrue(wrong.isEmpty(), "should be allowed: " + wrong);
    }

    @Test
    void neutralNamesPassTheFilter() {
        // every one of the 10'000 numbers (random ids hit 1488 now and then on CI)
        for (int i = 0; i < 10000; i++) {
            String n = NameCleanup.neutralName(new java.util.UUID(0, i));
            assertTrue(filter.allowed(n) && n.matches("Skier\\d{4}"), n);
        }
    }
}
