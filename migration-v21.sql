-- GMAO Promeo v21 : traitement des demandes d'intervention (accepter, refuser avec motif, demander un complément)
-- Idempotent.
ALTER TABLE interventions ADD COLUMN IF NOT EXISTS refus_motif TEXT;
ALTER TABLE interventions ADD COLUMN IF NOT EXISTS complement_demande TEXT;
