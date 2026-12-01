-- Separate marketing attribution from users.signup_source (authentication method).
CREATE TABLE IF NOT EXISTS acquisition_visits (
    id BIGSERIAL PRIMARY KEY,
    token_hash CHAR(64) NOT NULL UNIQUE,
    source VARCHAR(24) NOT NULL CHECK (source IN ('google_organic','other_search','referral','direct')),
    landing_page VARCHAR(80) NOT NULL CHECK (landing_page IN ('/','/guides/claude-code/','/guides/base-url/','/guides/usdt-trc20-recharge/')),
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
    register_clicked_at TIMESTAMPTZ,
    click_position VARCHAR(16) CHECK (click_position IN ('header','hero','guide_next','steps','footer','closing','other'))
);
CREATE INDEX IF NOT EXISTS acquisition_visits_first_seen_idx ON acquisition_visits(first_seen_at);
CREATE INDEX IF NOT EXISTS acquisition_visits_expires_idx ON acquisition_visits(expires_at);
CREATE TABLE IF NOT EXISTS user_acquisition (
    user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    visit_id BIGINT NOT NULL REFERENCES acquisition_visits(id),
    registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS user_acquisition_visit_idx ON user_acquisition(visit_id);
