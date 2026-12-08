package ch.silvanbrors.dailydescent.legal;

import java.nio.charset.StandardCharsets;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * About page, imprint and privacy policy as plain static pages (src/main/resources/legal): no game code, no API calls.
 * English at /impressum and /datenschutz (also /imprint, /privacy), German under /de/.
 */
@RestController
public class LegalController {

    @GetMapping({"/impressum", "/imprint"})
    public ResponseEntity<Resource> imprint() { return page("impressum.en.html"); }

    @GetMapping({"/datenschutz", "/privacy"})
    public ResponseEntity<Resource> privacy() { return page("datenschutz.en.html"); }

    @GetMapping("/terms")
    public ResponseEntity<Resource> terms() { return page("terms.en.html"); }

    @GetMapping({"/agb", "/de/agb"})
    public ResponseEntity<Resource> termsDe() { return page("agb.de.html"); }

    @GetMapping("/about")
    public ResponseEntity<Resource> about() { return page("about.html"); }

    @GetMapping("/de/impressum")
    public ResponseEntity<Resource> imprintDe() { return page("impressum.de.html"); }

    @GetMapping("/de/datenschutz")
    public ResponseEntity<Resource> privacyDe() { return page("datenschutz.de.html"); }

    private static ResponseEntity<Resource> page(String file) {
        return ResponseEntity.ok()
                .contentType(new MediaType(MediaType.TEXT_HTML, StandardCharsets.UTF_8))
                .cacheControl(CacheControl.noCache())
                .body(new ClassPathResource("legal/" + file));
    }
}
