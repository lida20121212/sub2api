-- The new public price page participates in the same first-touch funnel.
-- Additive allowlist change; repeating this migration preserves the same rule.
ALTER TABLE acquisition_visits DROP CONSTRAINT IF EXISTS acquisition_visits_landing_page_check;
ALTER TABLE acquisition_visits ADD CONSTRAINT acquisition_visits_landing_page_check
CHECK (landing_page IN ('/','/guides/claude-code/','/guides/base-url/','/guides/usdt-trc20-recharge/','/pricing/'));
