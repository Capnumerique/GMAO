-- GMAO Promeo v23 : arborescence multi-niveaux (CDC 5.1)
--   lieux : site > bâtiment > étage > zone … (profondeur libre, 6 niveaux au plus), via parent_id
--   equipements : équipement > sous-ensemble > composant, via parent_id
-- Les colonnes racine_id, niveau et chemin sont calculées par la base : toutes les requêtes existantes (filtre par site, libellés) restent valables.
-- Idempotent.
ALTER TABLE lieux ADD COLUMN IF NOT EXISTS racine_id INT;
ALTER TABLE lieux ADD COLUMN IF NOT EXISTS niveau INT NOT NULL DEFAULT 0;
ALTER TABLE lieux ADD COLUMN IF NOT EXISTS chemin TEXT;
ALTER TABLE equipements ADD COLUMN IF NOT EXISTS parent_id INT REFERENCES equipements(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_equipements_parent ON equipements(parent_id);
CREATE INDEX IF NOT EXISTS idx_lieux_racine ON lieux(racine_id);

-- Refus des boucles et des arbres trop profonds (avant écriture).
CREATE OR REPLACE FUNCTION lieux_controle() RETURNS trigger AS $$
DECLARE prof INT;
BEGIN
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.parent_id = NEW.id THEN RAISE EXCEPTION 'Un lieu ne peut pas être son propre parent'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF EXISTS (WITH RECURSIVE anc AS (SELECT id, parent_id FROM lieux WHERE id = NEW.parent_id UNION ALL SELECT l.id, l.parent_id FROM lieux l JOIN anc ON l.id = anc.parent_id)
               SELECT 1 FROM anc WHERE id = NEW.id) THEN
      RAISE EXCEPTION 'Un lieu ne peut pas être placé dans l''un de ses propres sous-lieux';
    END IF;
  END IF;
  WITH RECURSIVE anc AS (SELECT id, parent_id, 1 AS n FROM lieux WHERE id = NEW.parent_id UNION ALL SELECT l.id, l.parent_id, anc.n + 1 FROM lieux l JOIN anc ON l.id = anc.parent_id WHERE anc.n < 20)
  SELECT max(n) INTO prof FROM anc;
  IF COALESCE(prof, 0) >= 6 THEN RAISE EXCEPTION 'Arborescence limitée à 6 niveaux'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS lieux_controle_tg ON lieux;
CREATE TRIGGER lieux_controle_tg BEFORE INSERT OR UPDATE OF parent_id ON lieux FOR EACH ROW EXECUTE FUNCTION lieux_controle();

-- Recalcul de la racine, du niveau et du chemin (table de référence : quelques centaines de lignes).
CREATE OR REPLACE FUNCTION lieux_recalcul() RETURNS trigger AS $$
BEGIN
  WITH RECURSIVE arbre AS (
    SELECT id, NULL::int AS racine, 0 AS niv, nom::text AS chemin FROM lieux WHERE parent_id IS NULL
    UNION ALL
    SELECT l.id, COALESCE(a.racine, a.id), a.niv + 1, a.chemin || ' › ' || l.nom FROM lieux l JOIN arbre a ON l.parent_id = a.id WHERE a.niv < 10
  )
  UPDATE lieux l SET racine_id = a.racine, niveau = a.niv, chemin = a.chemin FROM arbre a
  WHERE l.id = a.id AND (l.racine_id IS DISTINCT FROM a.racine OR l.niveau <> a.niv OR l.chemin IS DISTINCT FROM a.chemin);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS lieux_recalcul_tg ON lieux;
CREATE TRIGGER lieux_recalcul_tg AFTER INSERT OR DELETE OR UPDATE OF parent_id, nom ON lieux FOR EACH STATEMENT EXECUTE FUNCTION lieux_recalcul();
UPDATE lieux SET nom = nom;

-- Équipements : pas de boucle, 5 niveaux au plus (équipement > sous-ensemble > composant …).
CREATE OR REPLACE FUNCTION equipements_controle() RETURNS trigger AS $$
DECLARE prof INT;
BEGIN
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.parent_id = NEW.id THEN RAISE EXCEPTION 'Un équipement ne peut pas être son propre parent'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF EXISTS (WITH RECURSIVE anc AS (SELECT id, parent_id FROM equipements WHERE id = NEW.parent_id UNION ALL SELECT e.id, e.parent_id FROM equipements e JOIN anc ON e.id = anc.parent_id)
               SELECT 1 FROM anc WHERE id = NEW.id) THEN
      RAISE EXCEPTION 'Un équipement ne peut pas être placé dans l''un de ses propres sous-ensembles';
    END IF;
  END IF;
  WITH RECURSIVE anc AS (SELECT id, parent_id, 1 AS n FROM equipements WHERE id = NEW.parent_id UNION ALL SELECT e.id, e.parent_id, anc.n + 1 FROM equipements e JOIN anc ON e.id = anc.parent_id WHERE anc.n < 20)
  SELECT max(n) INTO prof FROM anc;
  IF COALESCE(prof, 0) >= 5 THEN RAISE EXCEPTION 'Arborescence limitée à 5 niveaux'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS equipements_controle_tg ON equipements;
CREATE TRIGGER equipements_controle_tg BEFORE INSERT OR UPDATE OF parent_id ON equipements FOR EACH ROW EXECUTE FUNCTION equipements_controle();
