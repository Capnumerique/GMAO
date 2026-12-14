-- GMAO Promeo v20 : report automatique des interventions préventives (équipement indisponible)
-- Idempotent.
ALTER TABLE interventions ADD COLUMN IF NOT EXISTS report_nb INT NOT NULL DEFAULT 0;
ALTER TABLE interventions ADD COLUMN IF NOT EXISTS date_prevue_initiale DATE;
