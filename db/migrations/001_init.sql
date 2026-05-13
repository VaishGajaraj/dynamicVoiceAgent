-- Schema for booking goals, single-commit reservations, and call lifecycle.
-- The UNIQUE constraint on reservations.goal_id IS the single-commit
-- guarantee: no lock, no lease, no double-booking window (SPEC.md §3.2).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS booking_goals (
    id            uuid PRIMARY KEY,
    commit_token  uuid NOT NULL,
    user_name     text NOT NULL,
    party_size    integer NOT NULL CHECK (party_size > 0),
    reservation_date date NOT NULL,
    reservation_time text NOT NULL,
    tolerance_minutes integer NOT NULL DEFAULT 30,
    notes         text,
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reservations (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    goal_id        uuid NOT NULL REFERENCES booking_goals(id),
    restaurant_id  text NOT NULL,
    confirmed_time text NOT NULL,
    details        jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at     timestamptz NOT NULL DEFAULT now(),
    -- Exactly one reservation may ever exist per goal. First INSERT wins;
    -- every concurrent INSERT ... ON CONFLICT DO NOTHING loses atomically.
    CONSTRAINT reservations_one_per_goal UNIQUE (goal_id)
);

CREATE TABLE IF NOT EXISTS call_attempts (
    id            uuid PRIMARY KEY,
    goal_id       uuid NOT NULL REFERENCES booking_goals(id),
    restaurant_id text NOT NULL,
    room_name     text NOT NULL UNIQUE,
    status        text NOT NULL DEFAULT 'dialing',
    detail        text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS call_attempts_goal_idx ON call_attempts (goal_id);
