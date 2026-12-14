-- GMAO Promeo v19 : statut d'intervention « En attente de pièces » (attente_pieces)
-- Idempotent. L'intervention reste ouverte (compte dans les ouvertes et dans les délais de contrat) mais n'est plus relancée comme « en retard ».

ALTER TABLE interventions DROP CONSTRAINT IF EXISTS interventions_statut_check;
ALTER TABLE interventions ADD CONSTRAINT interventions_statut_check CHECK (statut IN ('demandee','planifiee','en_cours','attente_pieces','terminee','annulee'));
ALTER TABLE interventions ADD COLUMN IF NOT EXISTS attente_depuis TIMESTAMPTZ;

-- Date d'entrée en attente, tenue par la base : posée au passage au statut, effacée à la sortie.
CREATE OR REPLACE FUNCTION interventions_attente() RETURNS trigger AS $$
BEGIN
  IF NEW.statut = 'attente_pieces' THEN
    IF TG_OP = 'INSERT' OR OLD.statut IS DISTINCT FROM 'attente_pieces' OR OLD.attente_depuis IS NULL THEN NEW.attente_depuis := now(); END IF;
  ELSE
    NEW.attente_depuis := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS interventions_attente_tg ON interventions;
CREATE TRIGGER interventions_attente_tg BEFORE INSERT OR UPDATE OF statut ON interventions FOR EACH ROW EXECUTE FUNCTION interventions_attente();
