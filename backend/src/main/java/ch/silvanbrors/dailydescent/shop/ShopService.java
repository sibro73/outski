package ch.silvanbrors.dailydescent.shop;

import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.player.PlayerRepository;
import ch.silvanbrors.dailydescent.player.PlayerService;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Buying and wearing shop items. Coins and ownership live on the server, the client only shows them. */
@Service
public class ShopService {
    private final PlayerService playerService;
    private final PlayerRepository players;
    private final ShopCatalog catalog;
    private final DealService deals;

    public ShopService(PlayerService playerService, PlayerRepository players, ShopCatalog catalog, DealService deals) {
        this.playerService = playerService;
        this.players = players;
        this.catalog = catalog;
        this.deals = deals;
    }

    /** Bought items (free ones are owned by everybody and not listed). */
    public List<String> owned(Player player) {
        return parseOwned(player.getOwned()).stream().filter(id -> catalog.item(id).isPresent()).toList();
    }

    /** What the player wears, one item per slot; defaults for empty slots and for items no longer in the catalog. */
    public Map<String, String> loadout(Player player) {
        Map<String, String> worn = new LinkedHashMap<>(catalog.defaults());
        for (String pair : player.getLoadout().split(",")) {
            String[] kv = pair.split("=", 2);
            if (kv.length == 2 && worn.containsKey(kv[0]) && catalog.item(kv[1]).filter(i -> i.slot().equals(kv[0])).isPresent()) worn.put(kv[0], kv[1]);
        }
        return worn;
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public Player buy(String token, String itemId) {
        Player player = playerService.authenticate(token);
        ShopCatalog.Item item = catalog.item(itemId).orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown item"));
        Set<String> owned = parseOwned(player.getOwned());
        if (item.free() || owned.contains(item.id())) throw new ResponseStatusException(HttpStatus.CONFLICT, "You already own this");
        if (item.pass()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only in the season pass");
        long price = deals.priceOf(item); // today's deal or the catalog price
        if (player.getCoins() < price) throw new ResponseStatusException(HttpStatus.CONFLICT, "Not enough coins");
        owned.add(item.id());
        String newOwned = String.join(",", owned);
        // atomic: fails if another request spent the coins or bought something in the meantime
        if (players.buy(player.getId(), price, player.getOwned(), newOwned) == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Purchase failed, please try again");
        }
        return players.findById(player.getId()).orElseThrow();
    }

    /**
     * Gives items (season pass, packs) and moves coins in one atomic step: price > 0 takes coins (false if there are not
     * enough), price < 0 pays coins out. Items already owned or unknown are skipped.
     */
    @Transactional
    public boolean grant(java.util.UUID playerId, java.util.Collection<String> items, long price) {
        for (int tries = 0; tries < 5; tries++) {
            Player p = players.findById(playerId).orElseThrow();
            if (price > 0 && p.getCoins() < price) return false;
            Set<String> owned = parseOwned(p.getOwned());
            for (String id : items) if (catalog.item(id).filter(i -> !i.free()).isPresent()) owned.add(id);
            if (players.buy(playerId, price, p.getOwned(), String.join(",", owned)) == 1) return true;
        }
        throw new ResponseStatusException(HttpStatus.CONFLICT, "Please try again");
    }

    /** Does the player own all of these (free ones count as owned)? */
    public boolean ownsAll(Player player, java.util.Collection<String> items) {
        Set<String> owned = parseOwned(player.getOwned());
        return items.stream().allMatch(id -> owned.contains(id) || catalog.item(id).map(ShopCatalog.Item::free).orElse(true));
    }

    @Transactional
    public Player equip(String token, Map<String, String> wanted) {
        Player player = playerService.authenticate(token);
        Set<String> owned = parseOwned(player.getOwned());
        Map<String, String> worn = loadout(player);
        for (Map.Entry<String, String> e : wanted.entrySet()) {
            String slot = e.getKey(), id = e.getValue();
            if (!catalog.slots().contains(slot)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown slot " + slot);
            ShopCatalog.Item item = catalog.item(id).filter(i -> i.slot().equals(slot))
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown item " + id + " for " + slot));
            if (!item.free() && !owned.contains(id)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You do not own " + id);
            worn.put(slot, id);
        }
        player.setLoadout(worn.entrySet().stream().map(e -> e.getKey() + "=" + e.getValue()).collect(Collectors.joining(",")));
        return players.save(player);
    }

    private static Set<String> parseOwned(String owned) {
        return Arrays.stream(owned.split(",")).map(String::trim).filter(s -> !s.isEmpty()).collect(Collectors.toCollection(LinkedHashSet::new));
    }
}
