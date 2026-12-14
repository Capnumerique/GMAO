-- GMAO Promeo v18 : double authentification (TOTP) et journal inaltérable (chaîne de hachage + protection en base)
-- Idempotent.

ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_actif BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret TEXT;      -- secret TOTP chiffré (AES-256-GCM), jamais en clair
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_codes TEXT;       -- JSON : empreintes des codes de secours restants
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_pas BIGINT;       -- dernier pas TOTP accepté (refus du rejeu)

ALTER TABLE journal ADD COLUMN IF NOT EXISTS acteur TEXT;        -- identité figée au moment de l'action (survit à la suppression du compte)
ALTER TABLE journal ADD COLUMN IF NOT EXISTS hash TEXT;          -- HMAC-SHA256 chaîné : dépend de la ligne et de l'empreinte précédente

-- Les lignes de production ne peuvent plus être modifiées ni supprimées. Exceptions strictement bornées :
--  1. le scellement d'une ligne ancienne (hash encore vide) ;
--  2. la mise à NULL de user_id quand le compte est supprimé (l'identité reste dans « acteur »).
-- Les lignes de bac à sable (sandbox_id non nul) restent purgeables avec le bac.
CREATE OR REPLACE FUNCTION journal_proteger() RETURNS trigger AS $$
BEGIN
  IF OLD.sandbox_id IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.id = OLD.id AND NEW.action = OLD.action AND NEW.entite = OLD.entite
     AND NEW.entite_id IS NOT DISTINCT FROM OLD.entite_id AND NEW.detail IS NOT DISTINCT FROM OLD.detail
     AND NEW.created_at = OLD.created_at AND NEW.sandbox_id IS NULL
     AND ( (OLD.hash IS NULL AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id AND NEW.acteur IS NOT DISTINCT FROM OLD.acteur)
        OR (NEW.user_id IS NULL AND OLD.user_id IS NOT NULL AND NEW.hash IS NOT DISTINCT FROM OLD.hash AND NEW.acteur IS NOT DISTINCT FROM OLD.acteur) ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Le journal d''activité est inaltérable';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS journal_inalterable ON journal;
CREATE TRIGGER journal_inalterable BEFORE UPDATE OR DELETE ON journal FOR EACH ROW EXECUTE FUNCTION journal_proteger();
