-- Daily quests (QuestService): progress per player, day and quest; a week is kept. And two counters for the badges.
CREATE TABLE daily_quests (
    player_id UUID        NOT NULL REFERENCES players (id),
    quest_day DATE        NOT NULL,
    quest     VARCHAR(16) NOT NULL,
    progress  BIGINT      DEFAULT 0 NOT NULL,
    done      BOOLEAN     DEFAULT FALSE NOT NULL,
    PRIMARY KEY (player_id, quest_day, quest)
);
ALTER TABLE players ADD COLUMN flips_total INTEGER DEFAULT 0 NOT NULL;
ALTER TABLE players ADD COLUMN quests_done INTEGER DEFAULT 0 NOT NULL;
