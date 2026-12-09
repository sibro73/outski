package ch.silvanbrors.dailydescent.shop;

import ch.silvanbrors.dailydescent.config.GameClock;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Service;

/**
 * Daily deals: a few shop items a day at a discount, the same for everybody, picked from the date (shop.json "deals").
 * The game has the same pick in game/src/shopx.js for the offline shop; keep both in step.
 */
@Service
public class DealService {

    public record Deal(String id, long price, long was, int off) {
    }

    public record Today(String day, long endsInMs, List<Deal> deals) {
    }

    private final ShopCatalog catalog;
    private final GameClock clock;

    public DealService(ShopCatalog catalog, GameClock clock) {
        this.catalog = catalog;
        this.clock = clock;
    }

    public Today today() {
        LocalDate day = clock.today();
        long ends = Duration.between(clock.now(), day.plusDays(1).atStartOfDay(GameClock.ZONE).toInstant()).toMillis();
        return new Today(day.toString(), ends, dealsFor(day));
    }

    /** What the item costs today: the deal price if it is one of today's deals. */
    public long priceOf(ShopCatalog.Item item) {
        return deal(item.id()).map(Deal::price).orElse(item.price());
    }

    public Optional<Deal> deal(String id) {
        return dealsFor(clock.today()).stream().filter(d -> d.id().equals(id)).findFirst();
    }

    public List<Deal> dealsFor(LocalDate day) {
        ShopCatalog.Deals cfg = catalog.deals();
        List<ShopCatalog.Item> pool = new ArrayList<>(catalog.all().stream().filter(i -> !i.pass() && i.price() >= cfg.minPrice()).toList());
        int[] x = {(int) (day.toEpochDay() * 1103515245L + 12345L)};
        if (x[0] == 0) x[0] = 1;
        java.util.function.DoubleSupplier next = () -> {
            int v = x[0];
            v ^= v << 13; v ^= v >>> 17; v ^= v << 5;
            x[0] = v;
            return Integer.toUnsignedLong(v) / 4294967296.0;
        };
        List<Deal> out = new ArrayList<>();
        int steps = (cfg.maxOff() - cfg.minOff()) / 5 + 1;
        for (int k = 0; k < cfg.count() && !pool.isEmpty(); k++) {
            ShopCatalog.Item it = pool.remove((int) Math.floor(next.getAsDouble() * pool.size()));
            int off = cfg.minOff() + (int) Math.floor(next.getAsDouble() * steps) * 5;
            long price = Math.round(it.price() * (100 - off) / 100.0 / 5.0) * 5;
            out.add(new Deal(it.id(), price, it.price(), off));
        }
        return out;
    }
}
