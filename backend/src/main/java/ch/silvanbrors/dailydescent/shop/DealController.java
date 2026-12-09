package ch.silvanbrors.dailydescent.shop;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** GET /api/shop/deals: today's deals, the same for everybody (no token needed). */
@RestController
public class DealController {
    private final DealService deals;

    public DealController(DealService deals) {
        this.deals = deals;
    }

    @GetMapping("/api/shop/deals")
    public DealService.Today deals() {
        return deals.today();
    }
}
