-- Counters for the stats card: runs started, runs that ended in a death (a daily that did not reach the finish, and
-- every endless run: it always ends with a crash or the avalanche), race-room races ridden and won.
ALTER TABLE players ADD COLUMN runs_played INTEGER DEFAULT 0 NOT NULL;
ALTER TABLE players ADD COLUMN runs_died   INTEGER DEFAULT 0 NOT NULL;
ALTER TABLE players ADD COLUMN room_races  INTEGER DEFAULT 0 NOT NULL;
ALTER TABLE players ADD COLUMN room_wins   INTEGER DEFAULT 0 NOT NULL;
