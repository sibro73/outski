-- Season pass (SeasonService): XP per player and month, premium, highest claimed tier per track.
CREATE TABLE season_progress (
    player_id       UUID       NOT NULL REFERENCES players (id),
    season          VARCHAR(7) NOT NULL,
    xp              INTEGER    DEFAULT 0 NOT NULL,
    premium         BOOLEAN    DEFAULT FALSE NOT NULL,
    claimed_free    INTEGER    DEFAULT 0 NOT NULL,
    claimed_premium INTEGER    DEFAULT 0 NOT NULL,
    PRIMARY KEY (player_id, season)
);
-- Real-money purchases (Stripe Checkout): one row per paid session, so a webhook sent twice is fulfilled once.
CREATE TABLE purchases (
    stripe_session VARCHAR(255) PRIMARY KEY,
    player_id      UUID         NOT NULL, -- no foreign key: purchase records stay for the accounting when a player is deleted
    kind           VARCHAR(8)   NOT NULL,
    ref            VARCHAR(32)  NOT NULL,
    amount_cents   INTEGER      NOT NULL,
    currency       VARCHAR(3)   NOT NULL,
    created_at     TIMESTAMP WITH TIME ZONE NOT NULL
);
