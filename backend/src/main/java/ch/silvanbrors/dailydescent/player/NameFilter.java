package ch.silvanbrors.dailydescent.player;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Decides whether a player name is acceptable, with the word list in blocked-names.txt (format and examples there).
 * The name is folded to plain lower-case Latin letters (accents, look-alike letters, digits as letters), split into
 * words, letters spelled out one or two at a time are joined, and every entry is matched with each letter allowed to
 * repeat ("fuuuck").
 */
public final class NameFilter {

    /** Look-alike letters from other scripts, mapped to the Latin letter they imitate (after lower-casing). */
    private static final Map<Character, String> LOOKALIKE = Map.ofEntries(
            // Cyrillic
            Map.entry('а', "a"), Map.entry('в', "b"), Map.entry('е', "e"), Map.entry('ё', "e"), Map.entry('к', "k"),
            Map.entry('м', "m"), Map.entry('н', "h"), Map.entry('о', "o"), Map.entry('р', "p"), Map.entry('с', "c"),
            Map.entry('т', "t"), Map.entry('у', "y"), Map.entry('х', "x"), Map.entry('і', "i"), Map.entry('ї', "i"),
            Map.entry('ј', "j"), Map.entry('ѕ', "s"), Map.entry('ԁ', "d"), Map.entry('ս', "u"), Map.entry('һ', "h"),
            Map.entry('г', "r"), Map.entry('п', "n"), Map.entry('и', "u"), Map.entry('ц', "u"), Map.entry('ш', "w"),
            // Greek
            Map.entry('α', "a"), Map.entry('β', "b"), Map.entry('ε', "e"), Map.entry('η', "n"), Map.entry('ι', "i"),
            Map.entry('κ', "k"), Map.entry('ν', "v"), Map.entry('ο', "o"), Map.entry('ρ', "p"), Map.entry('τ', "t"),
            Map.entry('υ', "u"), Map.entry('χ', "x"), Map.entry('ς', "s"), Map.entry('σ', "o"),
            // Latin letters without a decomposition
            Map.entry('ß', "ss"), Map.entry('æ', "ae"), Map.entry('œ', "oe"), Map.entry('ø', "o"), Map.entry('ł', "l"),
            Map.entry('đ', "d"), Map.entry('ı', "i"), Map.entry('ŧ', "t"), Map.entry('ħ', "h"));

    private static final Pattern MARKS = Pattern.compile("\\p{M}+");
    private static final Pattern SPLIT = Pattern.compile("[^a-z]+");
    /** Entries at least this long are also searched across all word borders ("Arsch Loch", "NIG GER"). */
    private static final int ACROSS_WORDS_MIN = 6;

    private record Entry(String word, Pattern pattern, boolean wholeWord) {
    }

    private final List<Entry> entries;
    /** Harmless words that contain an entry ("Dickson", "Cocktail"), cut out before matching; null without any. */
    private final Pattern allow;

    private NameFilter(List<Entry> entries, Pattern allow) {
        this.entries = entries;
        this.allow = allow;
    }

    /** The filter with the list from blocked-names.txt on the classpath. */
    public static NameFilter load() {
        try (InputStream in = NameFilter.class.getResourceAsStream("/blocked-names.txt")) {
            if (in == null) throw new IllegalStateException("blocked-names.txt missing from the classpath");
            return of(new String(in.readAllBytes(), StandardCharsets.UTF_8).lines().toList());
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    static NameFilter of(List<String> lines) {
        List<Entry> list = new ArrayList<>();
        List<String> allowed = new ArrayList<>();
        for (String raw : lines) {
            String l = raw.trim();
            if (l.isEmpty() || l.startsWith("#")) continue;
            char kind = l.charAt(0);
            String w = SPLIT.matcher(fold(kind == '=' || kind == '+' ? l.substring(1) : l, '1').get(0)).replaceAll("");
            if (w.isEmpty()) continue;
            if (kind == '+') allowed.add(w);
            else if (kind == '=') list.add(new Entry(w, Pattern.compile("(?<![a-z])" + repeatable(w) + "(?![a-z])"), true));
            else list.add(new Entry(w, Pattern.compile(repeatable(w)), false));
        }
        allowed.sort((x, y) -> y.length() - x.length()); // longest first: "dickinson" before "dickins"
        return new NameFilter(List.copyOf(list), allowed.isEmpty() ? null : Pattern.compile(String.join("|", allowed)));
    }

    public boolean allowed(String name) {
        if (name == null) return true;
        if (name.contains("1488")) return false; // neo-Nazi number code
        for (char one : new char[] {'i', 'l'}) {
            for (String folded : fold(name, one)) {
                if (!check(folded)) return false;
            }
        }
        return true;
    }

    private boolean check(String folded) {
        List<String> words = joinSpelledOut(SPLIT.split(folded));
        List<String> candidates = new ArrayList<>(words);
        // a short piece also together with its neighbour: "n Igger", "NI GGER", "fu ckboy"
        for (int i = 0; i + 1 < words.size(); i++) {
            if (words.get(i).length() <= 2 || words.get(i + 1).length() <= 2) candidates.add(words.get(i) + words.get(i + 1));
        }
        for (String c : candidates) {
            String w = withoutAllowed(c);
            for (Entry e : entries) {
                if (e.pattern.matcher(w).find()) return false;
            }
        }
        // across all word borders, only the longer entries: short ones hit normal names ("Lukas Hitz" has "shit",
        // "Rene Gerber" has "neger")
        String all = withoutAllowed(String.join("", words));
        for (Entry e : entries) {
            if (!e.wholeWord && e.word.length() >= ACROSS_WORDS_MIN && e.pattern.matcher(all).find()) return false;
        }
        return true;
    }

    private String withoutAllowed(String s) {
        return allow == null ? s : allow.matcher(s).replaceAll(" ");
    }

    /** "f u c k" → "fuck", "fu ck" → "fuck": runs of words of one or two letters become one word. */
    private static List<String> joinSpelledOut(String[] parts) {
        List<String> out = new ArrayList<>();
        StringBuilder run = new StringBuilder();
        for (String p : parts) {
            if (p.isEmpty()) continue;
            if (p.length() <= 2) {
                run.append(p);
                continue;
            }
            flush(out, run);
            out.add(p);
        }
        flush(out, run);
        return out;
    }

    private static void flush(List<String> out, StringBuilder run) {
        if (run.isEmpty()) return;
        out.add(run.toString());
        run.setLength(0);
    }

    /**
     * The name as lower-case Latin letters (other characters become spaces). Digits are read as the letters they
     * imitate, "1" as {@code one}; returns the name once with and once without that reading (so "Max 1" stays "max").
     */
    static List<String> fold(String name, char one) {
        String s = MARKS.matcher(Normalizer.normalize(name, Normalizer.Form.NFKD)).replaceAll("").toLowerCase(Locale.ROOT);
        StringBuilder letters = new StringBuilder(), plain = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            String m = LOOKALIKE.get(c);
            if (m != null) {
                letters.append(m);
                plain.append(m);
                continue;
            }
            String d = switch (c) {
                case '0' -> "o";
                case '1' -> String.valueOf(one);
                case '3' -> "e";
                case '4' -> "a";
                case '5' -> "s";
                case '7' -> "t";
                case '8' -> "b";
                case '9' -> "g";
                default -> null;
            };
            if (d != null) {
                letters.append(d);
                plain.append(' ');
            } else {
                char x = c >= 'a' && c <= 'z' ? c : ' ';
                letters.append(x);
                plain.append(x);
            }
        }
        return List.of(letters.toString(), plain.toString());
    }

    /** "nigger" → n+i+g{2,}e+r+: each letter may be repeated, double letters must stay at least double. */
    private static String repeatable(String w) {
        StringBuilder re = new StringBuilder();
        for (int i = 0; i < w.length(); ) {
            int j = i;
            while (j < w.length() && w.charAt(j) == w.charAt(i)) j++;
            re.append(w.charAt(i)).append(j - i == 1 ? "+" : "{" + (j - i) + ",}"); // entries are a-z only
            i = j;
        }
        return re.toString();
    }
}
