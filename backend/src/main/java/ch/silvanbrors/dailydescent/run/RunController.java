package ch.silvanbrors.dailydescent.run;

import ch.silvanbrors.dailydescent.player.PlayerController;
import jakarta.validation.Valid;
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
}
