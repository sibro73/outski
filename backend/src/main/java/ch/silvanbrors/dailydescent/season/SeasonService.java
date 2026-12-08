package ch.silvanbrors.dailydescent.season;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.shop.ShopService;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Season pass: XP from runs, quests and race-room races fill tiers (SeasonCatalog); every tier pays on the free track,
 * with premium (bought, PaymentService) also on the premium track. Claiming takes everything reached at once.
 */
@Service
public class SeasonService {

    private final JdbcTemplate jdbc;
    private final GameClock clock;
    private final SeasonCatalog catalog;
    private final ShopService shop;

    public SeasonService(JdbcTemplate jdbc, GameClock clock, SeasonCatalog catalog, ShopService shop) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.catalog = catalog;
        this.shop = shop;
    }

    public String current() {
        return SeasonCatalog.seasonOf(clock.today());
    }

    /** XP for this month's season (rows are made on the way). */
    public void addXp(UUID player, int xp) {
        if (xp <= 0) return;
        String s = current();
        if (jdbc.update("UPDATE season_progress SET xp = xp + ? WHERE player_id = ? AND season = ?", xp, player, s) == 0) {
            jdbc.update("INSERT INTO season_progress (player_id, season, xp) VALUES (?, ?, ?)", player, s, xp);
        }
    }

    /** Premium for a season (a paid checkout); kept if it was there already. */
    public void grantPremium(UUID player, String season) {
        if (jdbc.update("UPDATE season_progress SET premium = TRUE WHERE player_id = ? AND season = ?", player, season) == 0) {
            jdbc.update("INSERT INTO season_progress (player_id, season, premium) VALUES (?, ?, TRUE)", player, season);
        }
    }

    record Row(int xp, boolean premium, int claimedFree, int claimedPremium) {
    }

    private Row row(UUID player, String season) {
        List<Row> rows = jdbc.query("SELECT xp, premium, claimed_free, claimed_premium FROM season_progress WHERE player_id = ? AND season = ?",
                (rs, i) -> new Row(rs.getInt("xp"), rs.getBoolean("premium"), rs.getInt("claimed_free"), rs.getInt("claimed_premium")), player, season);
        return rows.isEmpty() ? new Row(0, false, 0, 0) : rows.get(0);
    }

    public Map<String, Object> view(Player player, boolean buyEnabled) {
        String s = current();
        Row r = row(player.getId(), s);
        int tier = Math.min(catalog.tiers(), r.xp() / catalog.xpPerTier());
        List<Map<String, Object>> tiers = new ArrayList<>();
        for (int n = 1; n <= catalog.tiers(); n++) {
            Map<String, Object> t = new LinkedHashMap<>();
            t.put("n", n);
            t.put("free", catalog.reward(s, n, false));
            t.put("premium", catalog.reward(s, n, true));
            tiers.add(t);
        }
        LocalDate first = LocalDate.parse(s + "-01");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("season", s);
        out.put("name", catalog.name(s));
        out.put("endsInMs", Duration.between(clock.now(), first.plusMonths(1).atStartOfDay(GameClock.ZONE).toInstant()).toMillis());
        out.put("xp", r.xp());
        out.put("xpPerTier", catalog.xpPerTier());
        out.put("tier", tier);
        out.put("premium", r.premium());
        out.put("claimedFree", r.claimedFree());
        out.put("claimedPremium", r.claimedPremium());
        out.put("tiers", tiers);
        out.put("buyEnabled", buyEnabled);
        out.put("passChfCents", catalog.passCents());
        List<Map<String, Object>> packs = new ArrayList<>();
        for (SeasonCatalog.Pack p : catalog.packs()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", p.id()); m.put("name", p.name()); m.put("items", p.items()); m.put("coins", p.coins()); m.put("chfCents", p.chfCents());
            m.put("owned", shop.ownsAll(player, p.items()));
            packs.add(m);
        }
        out.put("packs", packs);
        return out;
    }

    /** Takes every reached, unclaimed tier on both tracks (premium only with premium): coins and items. */
    @Transactional
    public List<SeasonCatalog.Reward> claim(Player player) {
        String s = current();
        Row r = row(player.getId(), s);
        int tier = Math.min(catalog.tiers(), r.xp() / catalog.xpPerTier());
        List<SeasonCatalog.Reward> got = new ArrayList<>();
        for (int n = r.claimedFree() + 1; n <= tier; n++) got.add(catalog.reward(s, n, false));
        int premiumTo = r.premium() ? tier : r.claimedPremium();
        for (int n = r.claimedPremium() + 1; n <= premiumTo; n++) got.add(catalog.reward(s, n, true));
        if (got.isEmpty()) return got;
        // the row first (only if nobody claimed in the meantime), then the rewards
        int moved = jdbc.update("UPDATE season_progress SET claimed_free = ?, claimed_premium = ? WHERE player_id = ? AND season = ? AND claimed_free = ? AND claimed_premium = ?",
                tier, premiumTo, player.getId(), s, r.claimedFree(), r.claimedPremium());
        if (moved == 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "Already claimed");
        long coins = got.stream().mapToLong(SeasonCatalog.Reward::coins).sum();
        shop.grant(player.getId(), got.stream().map(SeasonCatalog.Reward::item).filter(java.util.Objects::nonNull).toList(), -coins);
        return got;
    }

    /** A pack for coins: all its items, if you do not own them all already. */
    @Transactional
    public void buyPackWithCoins(Player player, String packId) {
        SeasonCatalog.Pack p = catalog.pack(packId).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown pack"));
        if (shop.ownsAll(player, p.items())) throw new ResponseStatusException(HttpStatus.CONFLICT, "You already own this pack");
        if (!shop.grant(player.getId(), p.items(), p.coins())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Not enough coins");
    }

    /** A paid pack (PaymentService): the items, no coins. */
    public void grantPack(UUID player, String packId) {
        catalog.pack(packId).ifPresent(p -> shop.grant(player, p.items(), 0));
    }
}
