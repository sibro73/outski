package ch.silvanbrors.dailydescent.run;

import ch.silvanbrors.dailydescent.player.PlayerController;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/runs")
public class RunController {

    private final RunService runs;

    public RunController(RunService runs) {
        this.runs = runs;
    }

    /** Game version the server accepts; the client compares it with its own on load. */
    @GetMapping("/version")
    public VersionResponse version() {
        return new VersionResponse(RunRules.VERSION);
    }

    @PostMapping("/start")
    public StartResponse start(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token,
                               @Valid @RequestBody StartRequest request) {
        return new StartResponse(runs.start(token, request.mode(), request.key(), request.version(), Boolean.TRUE.equals(request.automated())));
    }

    @PostMapping("/daily")
    public RunResult daily(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token,
                           @Valid @RequestBody RunRequest request) {
        return runs.submitDaily(token, request);
    }

    @PostMapping("/endless")
    public RunResult endless(@RequestHeader(value = PlayerController.TOKEN_HEADER, required = false) String token,
                             @Valid @RequestBody RunRequest request) {
        return runs.submitEndless(token, request);
    }

    /** key – daily: "YYYY-MM-DD", endless: ISO week "YYYY-Www"; automated – navigator.webdriver (a remote-controlled browser) */
    public record StartRequest(
            @NotBlank @Pattern(regexp = "daily|endless") String mode,
            @NotBlank @Size(max = 10) String key,
            int version,
            Boolean automated) {
    }

    public record StartResponse(UUID runId) {
    }

    public record VersionResponse(int version) {
    }
}
