-- Anti-cheat: banned players, run status instead of deleting a session on submit, details of the best run.
-- Existing rows keep working: new columns have defaults or may be NULL.
ALTER TABLE players ADD COLUMN banned BOOLEAN DEFAULT FALSE NOT NULL;

ALTER TABLE run_sessions ADD COLUMN status VARCHAR(8) DEFAULT 'OPEN' NOT NULL;
ALTER TABLE run_sessions ADD COLUMN finished_at TIMESTAMP WITH TIME ZONE;
CREATE INDEX run_sessions_player ON run_sessions (player_id, status);

-- when the best run was started and submitted, and its reported duration (NULL for results from before this)
ALTER TABLE daily_best ADD COLUMN best_started_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE daily_best ADD COLUMN best_finished_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE daily_best ADD COLUMN best_duration_ms BIGINT;
ALTER TABLE endless_best ADD COLUMN best_started_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE endless_best ADD COLUMN best_finished_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE endless_best ADD COLUMN best_duration_ms BIGINT;
