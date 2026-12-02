-- Shop: items a player bought (comma-separated ids from shop.json) and what they wear (slot=id pairs).
-- Free items (price 0) are owned by everybody and not stored.
ALTER TABLE players ADD COLUMN owned VARCHAR(2000) DEFAULT '' NOT NULL;
ALTER TABLE players ADD COLUMN loadout VARCHAR(400) DEFAULT '' NOT NULL;
