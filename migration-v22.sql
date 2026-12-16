-- GMAO Promeo v22 : notifications dans l'application (cloche)
-- Les alertes sont créées par la base : tous les chemins (saisie, génération du préventif, import, report) sont couverts.
-- Les bacs à sable n'en produisent pas. Idempotent.
CREATE TABLE IF NOT EXISTS alertes (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  titre TEXT NOT NULL,
  cible TEXT NOT NULL CHECK (cible IN ('intervention','achat')),
  cible_id INT NOT NULL,
  lu BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_alertes_user ON alertes(user_id, lu, id DESC);

-- Intervention : nouvelle affectation (à l'assigné) et nouvelle demande (aux administrateurs, responsables et pilotes du périmètre).
CREATE OR REPLACE FUNCTION alertes_intervention() RETURNS trigger AS $$
DECLARE dom TEXT;
BEGIN
  IF NEW.sandbox_id IS NOT NULL THEN RETURN NULL; END IF;
  IF NEW.assigne_id IS NOT NULL AND NEW.statut NOT IN ('terminee','annulee')
     AND (TG_OP = 'INSERT' OR NEW.assigne_id IS DISTINCT FROM OLD.assigne_id) THEN
    INSERT INTO alertes (user_id, type, titre, cible, cible_id)
      SELECT u.id, 'affectation', 'Intervention qui vous est assignée : ' || NEW.titre, 'intervention', NEW.id FROM users u WHERE u.id = NEW.assigne_id AND u.actif;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.statut = 'demandee' THEN
    SELECT e.domaine INTO dom FROM equipements e WHERE e.id = NEW.equipement_id;
    INSERT INTO alertes (user_id, type, titre, cible, cible_id)
      SELECT u.id, 'demande', 'Nouvelle demande : ' || NEW.titre, 'intervention', NEW.id FROM users u
      WHERE u.actif AND u.role IN ('admin','responsable','pilote') AND (dom IS NULL OR u.perimetre = 'tous' OR u.perimetre = dom)
        AND u.id IS DISTINCT FROM NEW.demandeur_id AND u.id IS DISTINCT FROM NEW.assigne_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS alertes_intervention_tg ON interventions;
CREATE TRIGGER alertes_intervention_tg AFTER INSERT OR UPDATE OF assigne_id ON interventions FOR EACH ROW EXECUTE FUNCTION alertes_intervention();

-- Commentaire de suivi (décisions et reports compris) : au demandeur et à l'assigné, sauf l'auteur.
CREATE OR REPLACE FUNCTION alertes_commentaire() RETURNS trigger AS $$
BEGIN
  INSERT INTO alertes (user_id, type, titre, cible, cible_id)
    SELECT u.id, 'suivi', i.titre || ' : ' || left(NEW.texte, 140), 'intervention', i.id
    FROM interventions i JOIN users u ON u.id IN (i.demandeur_id, i.assigne_id)
    WHERE i.id = NEW.intervention_id AND i.sandbox_id IS NULL AND u.actif AND u.id IS DISTINCT FROM NEW.user_id;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS alertes_commentaire_tg ON intervention_commentaires;
CREATE TRIGGER alertes_commentaire_tg AFTER INSERT ON intervention_commentaires FOR EACH ROW EXECUTE FUNCTION alertes_commentaire();

-- Demande d'achat : à valider (aux valideurs du domaine) puis décision ou livraison (au demandeur).
CREATE OR REPLACE FUNCTION alertes_achat() RETURNS trigger AS $$
DECLARE libelle TEXT := 'Demande d’achat ' || COALESCE(NEW.numero, '#' || NEW.id);
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.statut IS NOT DISTINCT FROM OLD.statut THEN RETURN NULL; END IF;
  IF NEW.statut = 'a_valider' THEN
    INSERT INTO alertes (user_id, type, titre, cible, cible_id)
      SELECT u.id, 'achat', libelle || ' à valider', 'achat', NEW.id FROM users u
      WHERE u.actif AND u.role IN ('admin','responsable','pilote') AND (u.perimetre = 'tous' OR u.perimetre = NEW.domaine) AND u.id IS DISTINCT FROM NEW.demandeur_id;
  ELSIF NEW.statut IN ('validee','refusee','commandee','recue') THEN
    INSERT INTO alertes (user_id, type, titre, cible, cible_id)
      SELECT u.id, 'achat', libelle || CASE NEW.statut WHEN 'validee' THEN ' validée' WHEN 'refusee' THEN ' refusée' WHEN 'commandee' THEN ' commandée' ELSE ' reçue' END, 'achat', NEW.id
      FROM users u WHERE u.id = NEW.demandeur_id AND u.actif AND u.id IS DISTINCT FROM NEW.valide_par;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS alertes_achat_tg ON demandes_achat;
CREATE TRIGGER alertes_achat_tg AFTER INSERT OR UPDATE OF statut ON demandes_achat FOR EACH ROW EXECUTE FUNCTION alertes_achat();
