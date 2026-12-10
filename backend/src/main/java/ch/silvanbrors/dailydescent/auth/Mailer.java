package ch.silvanbrors.dailydescent.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Sends mail through Resend's HTTP API (RESEND_API_KEY, MAIL_FROM). Without a key mail is off and the game hides the
 * email login. Tests replace this bean.
 */
@Component
public class Mailer {

    private static final Logger log = LoggerFactory.getLogger(Mailer.class);
    private final String key, from, apiBase;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final ObjectMapper json = new ObjectMapper();

    public Mailer(@Value("${dd.mail.resend-key:}") String key, @Value("${dd.mail.from:Outski <login@outski.ch>}") String from,
                  @Value("${dd.mail.api-base:https://api.resend.com}") String apiBase) {
        this.key = key.strip();
        this.from = from.strip();
        this.apiBase = apiBase;
    }

    public boolean enabled() {
        return !key.isBlank();
    }

    /** True when the mail was accepted; failures are logged, never thrown. */
    public boolean send(String to, String subject, String text, String html) {
        if (!enabled()) return false;
        try {
            String body = json.writeValueAsString(Map.of("from", from, "to", new String[] {to}, "subject", subject, "text", text, "html", html));
            HttpResponse<String> res = http.send(HttpRequest.newBuilder(URI.create(apiBase + "/emails"))
                    .header("Authorization", "Bearer " + key).header("Content-Type", "application/json")
                    .timeout(Duration.ofSeconds(20)).POST(HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() / 100 == 2) return true;
            log.warn("Mail not sent: {} {}", res.statusCode(), res.body().length() > 300 ? res.body().substring(0, 300) : res.body());
        } catch (IOException | IllegalArgumentException e) {
            log.warn("Mail not sent: {}", e.toString());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return false;
    }
}
