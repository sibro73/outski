package ch.silvanbrors.dailydescent.auth;

import ch.silvanbrors.dailydescent.config.GameClock;
import ch.silvanbrors.dailydescent.player.Player;
import ch.silvanbrors.dailydescent.player.PlayerMerger;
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
 * Login by email, no password. A player adds an email (the mail confirms it); on another device the same email sends a
 * mail that logs that device in as the same player, with its own token (player_devices). Each mail has a link and a
 * 6-digit code (for phones, where the link may open in the mail app's browser instead of the one the game runs in).
 * Only hashes are stored, valid 30 minutes, once; a code dies after 5 wrong tries. Up to 3 mails per email in 15 min.
 * The device that logs in brings its own rider along: it is merged into the email's player (PlayerMerger).
 */
@Service
public class LoginService {

    static final Duration VALID = Duration.ofMinutes(30);
    static final int MAX_LINKS = 3;
    static final Duration LINK_WINDOW = Duration.ofMinutes(15);
    static final int MAX_TRIES = 5;
    private static final Pattern EMAIL = Pattern.compile("^[^@\\s]{1,64}@[^@\\s]+\\.[^@\\s]{2,}$");

    private final JdbcTemplate jdbc;
    private final PlayerService players;
    private final PlayerRepository repo;
    private final Mailer mailer;
    private final PlayerMerger merger;
    private final GameClock clock;
    private final String publicUrl;
    private final SecureRandom random = new SecureRandom();

    public LoginService(JdbcTemplate jdbc, PlayerService players, PlayerRepository repo, Mailer mailer, PlayerMerger merger, GameClock clock,
                        @Value("${dd.pay.public-url:https://outski.ch}") String publicUrl) {
        this.jdbc = jdbc;
        this.players = players;
        this.repo = repo;
        this.mailer = mailer;
        this.merger = merger;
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
        String code = String.format("%06d", random.nextInt(1_000_000));
        jdbc.update("INSERT INTO login_links (token_hash, code_hash, email, player_id, expires_at, used, tries, created_at) VALUES (?, ?, ?, ?, ?, FALSE, 0, ?)",
                PlayerService.hash(secret), codeHash(e, code), e, asker, Timestamp.from(now.plus(VALID)), Timestamp.from(now));
        String link = publicUrl + "/?login=" + secret;
        String text = "Your Outski login code: " + code + "\n\nType it in the game, or open this link on the device you want to ride on:\n" + link
                + "\n\nBoth work once and for 30 minutes. Your coins, items and season pass come with you.\n\nYou did not ask for this? Then just ignore this mail.";
        String html = "<div style=\"font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#14263d\"><p>Your <b>Outski</b> login code:</p>"
                + "<p style=\"font-size:32px;font-weight:bold;letter-spacing:6px;margin:8px 0\">" + code + "</p>"
                + "<p>Type it in the game – or open the link on the device you want to ride on:</p>"
                + "<p><a href=\"" + link + "\" style=\"display:inline-block;padding:12px 22px;background:#e8242c;color:#fff;text-decoration:none;font-weight:bold;border-radius:6px\">Log in to Outski</a></p>"
                + "<p>Both work once and for 30 minutes. Your coins, items and season pass come with you.</p>"
                + "<p style=\"color:#6b7785;font-size:13px\">You did not ask for this? Then just ignore this mail.</p></div>";
        if (!mailer.send(e, "Outski login code: " + code, text, html)) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The mail could not be sent, try again later");
    }

    /** merged: this device's own rider was folded into the email's player. */
    public record Login(UUID playerId, String token, String name, String email, boolean merged) {
    }

    /** Opens a link. device: the token this device had (optional): its rider comes along. */
    @Transactional
    public Login verify(String secret, String device) {
        if (secret == null || secret.isBlank()) throw expired();
        String h = PlayerService.hash(secret.strip());
        // used = FALSE in the update: two clicks at once cannot both log in
        List<Object[]> rows = jdbc.query("SELECT email, player_id FROM login_links WHERE token_hash = ? AND used = FALSE AND expires_at > ?",
                (rs, i) -> new Object[] {rs.getString(1), rs.getObject(2, UUID.class)}, h, Timestamp.from(now()));
        if (rows.isEmpty() || jdbc.update("UPDATE login_links SET used = TRUE WHERE token_hash = ? AND used = FALSE", h) != 1) throw expired();
        return login((String) rows.get(0)[0], (UUID) rows.get(0)[1], device);
    }

    /** The 6-digit code from the mail, typed in on the device that asked (or any other). */
    @Transactional(noRollbackFor = ResponseStatusException.class)
    public Login verifyCode(String email, String code, String device) {
        String e = normalize(email), c = code == null ? "" : code.replaceAll("\\s", "");
        List<Object[]> open = jdbc.query("SELECT token_hash, code_hash, player_id FROM login_links WHERE email = ? AND used = FALSE AND expires_at > ? AND tries < ?",
                (rs, i) -> new Object[] {rs.getString(1), rs.getString(2), rs.getObject(3, UUID.class)}, e, Timestamp.from(now()), MAX_TRIES);
        if (open.isEmpty()) throw expired();
        String want = codeHash(e, c);
        for (Object[] r : open) {
            if (c.matches("\\d{6}") && want.equals(r[1])) {
                if (jdbc.update("UPDATE login_links SET used = TRUE WHERE token_hash = ? AND used = FALSE", r[0]) != 1) throw expired();
                return login(e, (UUID) r[2], device);
            }
        }
        jdbc.update("UPDATE login_links SET tries = tries + 1 WHERE email = ? AND used = FALSE", e);
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "That code is not right – check the latest mail");
    }

    /**
     * The player with this email, or else the one who asked (who now gets it). The rider this device had so far is
     * merged into it unless it has an email of its own (another account) or is banned. Plain JDBC for the player rows:
     * the merge changes them behind JPA's back.
     */
    private Login login(String email, UUID asker, String device) {
        UUID owner = repo.findByEmail(email).map(Player::getId).orElse(null);
        if (owner == null) {
            if (asker == null || !repo.existsById(asker)) throw expired();
            owner = asker;
            jdbc.update("UPDATE players SET email = ? WHERE id = ?", email, owner); // confirmed: whoever opened the mail owns the mailbox
        }
        boolean merged = false;
        if (device != null && !device.isBlank()) {
            Player here = null;
            try { here = players.authenticate(device); } catch (ResponseStatusException ignored) { /* unknown token: nothing to bring */ }
            if (here != null && !here.getId().equals(owner) && here.getEmail() == null && !here.isBanned()) {
                players.dropDevice(device);
                merger.merge(here.getId(), owner);
                merged = true;
            }
        }
        String name = jdbc.queryForObject("SELECT name FROM players WHERE id = ?", String.class, owner);
        return new Login(owner, players.newDevice(owner), name, email, merged);
    }

    static String codeHash(String email, String code) {
        return PlayerService.hash(email + ":" + code);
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
