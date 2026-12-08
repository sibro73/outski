package ch.silvanbrors.dailydescent.quest;

import ch.silvanbrors.dailydescent.player.PlayerController;
import ch.silvanbrors.dailydescent.player.PlayerService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** GET /api/quests: today's three quests with your progress (header X-Player-Token). */
@RestController
@RequestMapping("/api/quests")
public class QuestController {

    private final QuestService quests;
    private final PlayerService players;

    public QuestController(QuestService quests, PlayerService players) {
        this.quests = quests;
        this.players = players;
    }

    @GetMapping
    public QuestService.Today today(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token) {
        return quests.today(players.authenticate(token).getId());
    }
}
