-- GMAO Promeo v15 : compteurs (heures de fonctionnement, cycles, km…) et préventif conditionnel
-- Un compteur appartient à un équipement ; chaque relevé met à jour sa valeur et son historique.
CREATE TABLE IF NOT EXISTS compteurs (
  id SERIAL PRIMARY KEY,
  equipement_id INT NOT NULL REFERENCES equipements(id) ON DELETE CASCADE,
  nom TEXT NOT NULL,
  unite TEXT NOT NULL DEFAULT 'h',
  valeur NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (valeur >= 0),
  derniere_date DATE,
  actif BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  sandbox_id INT REFERENCES sandboxes(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_compteurs_equip ON compteurs(equipement_id);
CREATE INDEX IF NOT EXISTS idx_compteurs_sb ON compteurs(sandbox_id);

CREATE TABLE IF NOT EXISTS releves_compteur (
  id SERIAL PRIMARY KEY,
  compteur_id INT NOT NULL REFERENCES compteurs(id) ON DELETE CASCADE,
  valeur NUMERIC(14,2) NOT NULL CHECK (valeur >= 0),
  date_releve DATE NOT NULL DEFAULT current_date,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  note TEXT,
  correction BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_releves_compteur ON releves_compteur(compteur_id, id DESC);

-- Un plan peut se déclencher au calendrier (périodicité en jours), sur un compteur (tous les N), ou les deux : le premier atteint gagne.
ALTER TABLE plans_preventifs ALTER COLUMN periodicite_jours DROP NOT NULL;
ALTER TABLE plans_preventifs ALTER COLUMN prochaine_date DROP NOT NULL;
ALTER TABLE plans_preventifs ADD COLUMN IF NOT EXISTS compteur_id INT REFERENCES compteurs(id);
ALTER TABLE plans_preventifs ADD COLUMN IF NOT EXISTS seuil_compteur NUMERIC(14,2) CHECK (seuil_compteur IS NULL OR seuil_compteur > 0);
ALTER TABLE plans_preventifs ADD COLUMN IF NOT EXISTS prochain_compteur NUMERIC(14,2);
CREATE INDEX IF NOT EXISTS idx_plans_compteur ON plans_preventifs(compteur_id) WHERE compteur_id IS NOT NULL;
