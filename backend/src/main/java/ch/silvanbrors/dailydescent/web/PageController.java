package ch.silvanbrors.dailydescent.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * The game's pages have their own addresses (outski.ch/shop, /season, …): each one is the game itself, which opens that
 * page (main.js, "page addresses"). The list here and PAGES in main.js go together.
 */
@Controller
public class PageController {

    @GetMapping({"/shop", "/season", "/quests", "/badges", "/friends", "/room", "/account", "/settings"})
    public String page() {
        return "forward:/index.html";
    }
}
