package ch.silvanbrors.dailydescent.shop;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;

/** The shop catalog from shop.json in the repository root, which the game reads too. */
@Component
public class ShopCatalog {

    /** pass: only from the season pass (not for sale). */
    public record Item(String id, String slot, long price, boolean pass) {
        public boolean free() {
            return price == 0;
        }
    }

    /** Daily deals: count items a day from those costing at least minPrice, minOff..maxOff percent off (steps of 5). */
    public record Deals(int count, long minPrice, int minOff, int maxOff) {
    }

    private Deals deals = new Deals(0, 1, 0, 0);
    private final Map<String, Item> items = new LinkedHashMap<>();
    private final List<String> slots = new ArrayList<>();
    private final Map<String, String> defaults = new LinkedHashMap<>();

    public ShopCatalog() {
        JsonNode root = load();
        root.get("slots").forEach(s -> slots.add(s.asText()));
        JsonNode d = root.path("deals");
        if (!d.isMissingNode()) deals = new Deals(d.get("count").asInt(), d.get("minPrice").asLong(), d.get("minOff").asInt(), d.get("maxOff").asInt());
        root.get("defaults").fields().forEachRemaining(e -> defaults.put(e.getKey(), e.getValue().asText()));
        for (JsonNode n : root.get("items")) {
            Item item = new Item(n.get("id").asText(), n.get("slot").asText(), n.get("price").asLong(), n.path("pass").asBoolean(false));
            if (!slots.contains(item.slot())) throw new IllegalStateException("shop.json: unknown slot " + item.slot());
            if (items.put(item.id(), item) != null) throw new IllegalStateException("shop.json: duplicate id " + item.id());
        }
        defaults.forEach((slot, id) -> {
            Item item = items.get(id);
            if (item == null || !item.free() || !item.slot().equals(slot)) throw new IllegalStateException("shop.json: default " + id + " must be a free " + slot);
        });
    }

    public Optional<Item> item(String id) {
        return Optional.ofNullable(items.get(id));
    }

    /** All items of a slot, in catalog order. */
    public List<Item> itemsOf(String slot) {
        return items.values().stream().filter(i -> i.slot().equals(slot)).toList();
    }

    public java.util.Collection<Item> all() {
        return items.values();
    }

    public Deals deals() {
        return deals;
    }

    public List<String> slots() {
        return slots;
    }

    public Map<String, String> defaults() {
        return defaults;
    }

    private static JsonNode load() {
        try (InputStream in = ShopCatalog.class.getResourceAsStream("/shop.json")) {
            if (in == null) throw new IllegalStateException("shop.json missing from the classpath");
            return new ObjectMapper().readTree(in);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
