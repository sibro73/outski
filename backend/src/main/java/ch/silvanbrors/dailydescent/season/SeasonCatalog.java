package ch.silvanbrors.dailydescent.season;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.time.LocalDate;
import java.time.format.TextStyle;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;

/**
 * The season pass and the packs (season.json, shared with the game). A season is a calendar month (UTC), "2026-12".
 * Every tier pays coins on both tracks; some tiers also give an item (season items are only in the pass, see shop.json
 * "pass": true). Months without an entry are plain coin seasons.
 */
@Component
public class SeasonCatalog {

    public record Reward(long coins, String item) {
    }

    public record Pack(String id, String name, List<String> items, long coins, int chfCents) {
    }

    private final int xpPerTier, tiers, passCents;
    private final long freeCoins, premiumCoins;
    private final Map<String, JsonNode> seasons = new LinkedHashMap<>();
    private final List<Pack> packs = new ArrayList<>();

    public SeasonCatalog() {
        JsonNode root = load();
        xpPerTier = root.get("xpPerTier").asInt();
        tiers = root.get("tiers").asInt();
        passCents = root.get("passChfCents").asInt();
        freeCoins = root.get("freeCoins").asLong();
        premiumCoins = root.get("premiumCoins").asLong();
        root.get("seasons").fields().forEachRemaining(e -> seasons.put(e.getKey(), e.getValue()));
        for (JsonNode p : root.get("packs")) {
            List<String> items = new ArrayList<>();
            p.get("items").forEach(i -> items.add(i.asText()));
            packs.add(new Pack(p.get("id").asText(), p.get("name").asText(), items, p.get("coins").asLong(), p.get("chfCents").asInt()));
        }
    }

    public static String seasonOf(LocalDate day) {
        return String.format("%d-%02d", day.getYear(), day.getMonthValue());
    }

    public String name(String season) {
        JsonNode s = seasons.get(season);
        if (s != null) return s.get("name").asText();
        LocalDate d = LocalDate.parse(season + "-01");
        return d.getMonth().getDisplayName(TextStyle.FULL, Locale.ENGLISH) + " season";
    }

    /** What tier n (1..tiers) gives on the free or the premium track. */
    public Reward reward(String season, int n, boolean premium) {
        JsonNode s = seasons.get(season);
        JsonNode t = s == null ? null : s.path("items").path(String.valueOf(n));
        String item = t == null || t.isMissingNode() ? null : t.path(premium ? "premium" : "free").asText(null);
        return new Reward(premium ? premiumCoins : freeCoins, item);
    }

    public int xpPerTier() { return xpPerTier; }

    public int tiers() { return tiers; }

    public int passCents() { return passCents; }

    public List<Pack> packs() { return packs; }

    public Optional<Pack> pack(String id) {
        return packs.stream().filter(p -> p.id().equals(id)).findFirst();
    }

    private static JsonNode load() {
        try (InputStream in = SeasonCatalog.class.getResourceAsStream("/season.json")) {
            if (in == null) throw new IllegalStateException("season.json missing from the classpath");
            return new ObjectMapper().readTree(in);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
