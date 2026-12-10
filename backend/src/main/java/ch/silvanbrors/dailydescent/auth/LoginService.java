package ch.silvanbrors.dailydescent.auth;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.player.PlayerRepository;
import ch.silvanbrors.dailydescent.player.PlayerService;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Login by email link, no password. A player adds an email (the link confirms it); on another device the same email
 * sends a link that logs that device in as the same player, with its own token (player_devices). Links: a random
 * secret, only its hash stored, valid 30 minutes, once. Up to 3 links per email in 15 minutes.
 */
@Service
public class LoginService {

    static final Duration VALID = Duration.ofMinutes(30);
    static final int MAX_LINKS = 3;
    static final Duration LINK_WINDOW = Duration.ofMinutes(15);
    private static final Pattern EMAIL = Pattern.compile("^[^@\\s]{1,64}@[^@\\s]+\\.[^@\\s]{2,}$");

    private final JdbcTemplate jdbc;
    private final PlayerService players;
    private final PlayerRepository repo;
    private final Mailer mailer;
    private final GameClock clock;
    private final String publicUrl;
    private final SecureRandom random = new SecureRandom();

    public LoginService(JdbcTemplate jdbc, PlayerService players, PlayerRepository repo, Mailer mailer, GameClock clock,
                        @Value("${dd.pay.public-url:https://outski.ch}") String publicUrl) {
        this.jdbc = jdbc;
        this.players = players;
        this.repo = repo;
        this.mailer = mailer;
        this.clock = clock;
        this.publicUrl = publicUrl;
    }

    public boolean enabled() {
        return mailer.enabled();
    }

    static String normalize(String email) {
        String e = email == null ? "" : email.strip().toLowerCase(Locale.ROOT);
        if (e.length() > 254 || !EMAIL.matcher(e).matches()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "That is not an email address");
        return e;
    }

    /** Sends a login link to the email. token: this device's player (optional), who gets the email if nobody has it. */
    @Transactional
    public void requestLink(String email, String token) {
        if (!enabled()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Email login is not set up yet");
        String e = normalize(email);
        Instant now = now();
        Integer recent = jdbc.queryForObject("SELECT COUNT(*) FROM login_links WHERE email = ? AND created_at > ?", Integer.class, e, Timestamp.from(now.minus(LINK_WINDOW)));
        if (recent != null && recent >= MAX_LINKS) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Too many links – check your inbox or try again in 15 minutes");
        UUID asker = null;
        if (token != null && !token.isBlank()) {
            try { asker = players.authenticate(token).getId(); } catch (ResponseStatusException ignored) { /* unknown token: a plain login */ }
        }
        boolean known = repo.findByEmail(e).isPresent();
        if (!known && asker == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No rider has this email yet – ride once, then save your progress with it");
        byte[] b = new byte[32];
        random.nextBytes(b);
        String secret = Base64.getUrlEncoder().withoutPadding().encodeToString(b);
        jdbc.update("INSERT INTO login_links (token_hash, email, player_id, expires_at, used, created_at) VALUES (?, ?, ?, ?, FALSE, ?)",
                PlayerService.hash(secret), e, asker, Timestamp.from(now.plus(VALID)), Timestamp.from(now));
        String link = publicUrl + "/?login=" + secret;
        String text = "Here is your Outski login link:\n\n" + link + "\n\nIt works once and for 30 minutes. Open it on the device you want to ride on."
                + " Your coins, items and season pass come with you.\n\nYou did not ask for this? Then just ignore this mail.";
        String html = "<div style=\"font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#14263d\"><p>Here is your <b>Outski</b> login link:</p>"
                + "<p><a href=\"" + link + "\" style=\"display:inline-block;padding:12px 22px;background:#e8242c;color:#fff;text-decoration:none;font-weight:bold;border-radius:6px\">Log in to Outski</a></p>"
                + "<p>It works once and for 30 minutes. Open it on the device you want to ride on – your coins, items and season pass come with you.</p>"
                + "<p style=\"color:#6b7785;font-size:13px\">You did not ask for this? Then just ignore this mail.</p></div>";
        if (!mailer.send(e, "Your Outski login link", text, html)) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The mail could not be sent, try again later");
    }

    public record Login(UUID playerId, String token, String name, String email) {
    }

    /** Opens a link: the player with this email (or the one who asked, who now gets it) on a new device token. */
    @Transactional
    public Login verify(String secret) {
        if (secret == null || secret.isBlank()) throw expired();
        String h = PlayerService.hash(secret.strip());
        Instant now = now();
        // used = FALSE in the update: two clicks at once cannot both log in
        List<Object[]> rows = jdbc.query("SELECT email, player_id FROM login_links WHERE token_hash = ? AND used = FALSE AND expires_at > ?",
                (rs, i) -> new Object[] {rs.getString(1), rs.getObject(2, UUID.class)}, h, Timestamp.from(now));
        if (rows.isEmpty() || jdbc.update("UPDATE login_links SET used = TRUE WHERE token_hash = ? AND used = FALSE", h) != 1) throw expired();
        String email = (String) rows.get(0)[0];
        UUID asker = (UUID) rows.get(0)[1];
        Player p = repo.findByEmail(email).orElse(null);
        if (p == null) {
            if (asker == null) throw expired();
            p = repo.findById(asker).orElseThrow(LoginService::expired);
            p.setEmail(email); // confirmed: whoever opened the link owns the mailbox
            repo.save(p);
        }
        return new Login(p.getId(), players.newDevice(p.getId()), p.getName(), email);
    }

    private static ResponseStatusException expired() {
        return new ResponseStatusException(HttpStatus.GONE, "This login link has expired or was already used – ask for a new one");
    }

    private Instant now() {
        Instant n = clock.now();
        return n != null ? n : Instant.now();
    }

    /** Old links are of no use. */
    @Scheduled(initialDelay = 2, fixedRate = 6, timeUnit = java.util.concurrent.TimeUnit.HOURS)
    @Transactional
    public void purgeOld() {
        jdbc.update("DELETE FROM login_links WHERE created_at < ?", Timestamp.from(Instant.now().minus(Duration.ofDays(1))));
    }
}
