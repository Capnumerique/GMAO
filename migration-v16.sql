-- GMAO Promeo v16 : position GPS (déclaration d'intervention, équipement) et signature du demandeur
-- La position n'est jamais capturée automatiquement : elle n'est enregistrée que si l'utilisateur la demande (bouton) ou la saisit.
ALTER TABLE interventions ADD COLUMN IF NOT EXISTS lat NUMERIC(9,6);
ALTER TABLE interventions ADD COLUMN IF NOT EXISTS lon NUMERIC(9,6);
ALTER TABLE interventions ADD COLUMN IF NOT EXISTS precision_m INT CHECK (precision_m IS NULL OR precision_m >= 0);
ALTER TABLE equipements ADD COLUMN IF NOT EXISTS lat NUMERIC(9,6);
ALTER TABLE equipements ADD COLUMN IF NOT EXISTS lon NUMERIC(9,6);

-- Signature (image PNG dessinée ou nom saisi) : une seule par intervention, non modifiable ; table à part pour ne pas alourdir les listes.
CREATE TABLE IF NOT EXISTS interventions_signatures (
  intervention_id INT PRIMARY KEY REFERENCES interventions(id) ON DELETE CASCADE,
  signataire TEXT NOT NULL,
  image TEXT NOT NULL,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
