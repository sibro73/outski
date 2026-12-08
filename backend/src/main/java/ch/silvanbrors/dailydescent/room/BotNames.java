package ch.silvanbrors.dailydescent.room;

import java.util.List;
import java.util.Random;

/** Made-up nicknames for the computer riders, in the styles players pick (game/src/mocks.js has the leaderboard ones). */
final class BotNames {

    private static final List<String> FIRST = List.of("Lena", "Noah", "Mia", "Luca", "Elia", "Nina", "Jonas", "Sara", "Leon", "Emma", "Tim",
            "Lara", "Finn", "Alina", "Nico", "Jana", "Matteo", "Lia", "Ben", "Chiara", "Max", "Elin", "Robin", "Zoe", "Aaron", "Mila", "Dario",
            "Ronja", "Levin", "Anouk", "Gian", "Selina", "Joel", "Livia", "Yannick", "Malin", "Tom", "Ella", "Nils", "Svenja");
    private static final List<String> WORD_A = List.of("Snow", "Powder", "Ice", "Frost", "Alpine", "Turbo", "Night", "Storm", "Blizzard", "Glacier",
            "Swiss", "Pine", "Summit", "Avalanche", "Mega", "Cosmic", "Rapid", "Silent", "Crazy", "Golden");
    private static final List<String> WORD_B = List.of("Fox", "Wolf", "Rider", "Carver", "Shredder", "Ninja", "Yeti", "Eagle", "Rocket", "Goat",
            "Bear", "Ghost", "Pirate", "Lynx", "Owl", "Hawk", "Falcon", "Raclette", "Fondue", "Bunny");

    private BotNames() {
    }

    static String make(Random r) {
        int n = r.nextInt(100);
        String a = WORD_A.get(r.nextInt(WORD_A.size())), b = WORD_B.get(r.nextInt(WORD_B.size())), f = FIRST.get(r.nextInt(FIRST.size()));
        if (n < 25) return a + b;
        if (n < 45) return a + b + (r.nextInt(90) + 10);
        if (n < 60) return f + "_" + (r.nextInt(9) + 1) + r.nextInt(10);
        if (n < 72) return f.toLowerCase() + "." + b.toLowerCase();
        if (n < 84) return f + b;
        if (n < 92) return "xX" + b + "Xx";
        return f + " " + (char) ('A' + r.nextInt(26)) + ".";
    }
}
