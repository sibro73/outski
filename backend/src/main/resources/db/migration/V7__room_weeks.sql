-- Race-room races and wins per player and ISO week ("2026-W50"), for the friends board "Room wins · week".
CREATE TABLE room_weeks (
    player_id UUID       NOT NULL REFERENCES players (id),
    week      VARCHAR(8) NOT NULL,
    races     INTEGER    DEFAULT 0 NOT NULL,
    wins      INTEGER    DEFAULT 0 NOT NULL,
    PRIMARY KEY (player_id, week)
);
