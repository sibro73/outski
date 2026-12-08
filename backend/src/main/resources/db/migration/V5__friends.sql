-- Friends: every player gets a short friend code (made on first use); a request is a row with accepted = FALSE, the
-- other player accepting it sets accepted = TRUE. One row per pair (whoever asked first).
ALTER TABLE players ADD COLUMN friend_code VARCHAR(8);
CREATE UNIQUE INDEX players_friend_code ON players (friend_code);

CREATE TABLE friendships (
    requester_id UUID    NOT NULL REFERENCES players (id),
    addressee_id UUID    NOT NULL REFERENCES players (id),
    accepted     BOOLEAN NOT NULL,
    created_at   TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (requester_id, addressee_id)
);
CREATE INDEX friendships_addressee ON friendships (addressee_id);
