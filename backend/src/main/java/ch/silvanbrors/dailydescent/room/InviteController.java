package ch.silvanbrors.dailydescent.room;

import ch.silvanbrors.dailydescent.player.PlayerController;
import ch.silvanbrors.dailydescent.player.PlayerService;
import java.util.List;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Room invites from friends, for the popups (the game asks now and then while it is open, so nobody needs to keep a
 * connection): GET /api/invites, DELETE /api/invites/{code} (declined). Joining the room uses the invite up.
 */
@RestController
@RequestMapping("/api/invites")
public class InviteController {

    private final RoomService rooms;
    private final PlayerService players;

    public InviteController(RoomService rooms, PlayerService players) {
        this.rooms = rooms;
        this.players = players;
    }

    @GetMapping
    public List<RoomService.Invite> invites(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token) {
        return rooms.invitesFor(players.authenticate(token).getId());
    }

    @DeleteMapping("/{code}")
    public void dismiss(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token, @PathVariable String code) {
        rooms.dismissInvite(players.authenticate(token).getId(), code);
    }
}
