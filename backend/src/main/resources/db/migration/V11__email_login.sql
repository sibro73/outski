-- Login by email link (LoginService): a player can add an email and get back in on any device.
ALTER TABLE players ADD COLUMN email VARCHAR(254);
CREATE UNIQUE INDEX players_email ON players (email);
-- more devices per player: each login by link gets its own token (the first one stays in players.token_hash)
CREATE TABLE player_devices (
    token_hash VARCHAR(64) PRIMARY KEY,
    player_id  UUID        NOT NULL REFERENCES players (id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
-- the links sent by mail: only a hash of the secret, valid 30 minutes, once
CREATE TABLE login_links (
    token_hash VARCHAR(64)  PRIMARY KEY,
    email      VARCHAR(254) NOT NULL,
    player_id  UUID REFERENCES players (id) ON DELETE CASCADE, -- who asked (gets the email if nobody has it yet)
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    used       BOOLEAN DEFAULT FALSE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX login_links_email ON login_links (email, created_at);
