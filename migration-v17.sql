-- GMAO Promeo v17 : fournisseurs, contrats de maintenance externalisée (SLA), demandes d'achat
-- Idempotent (IF NOT EXISTS) ; les textes « fournisseur » / « prestataire » existants sont repris dans le référentiel.

CREATE TABLE IF NOT EXISTS fournisseurs (
  id SERIAL PRIMARY KEY,
  nom TEXT NOT NULL,
  contact TEXT, email TEXT, telephone TEXT, adresse TEXT, site_web TEXT,
  specialites TEXT, notes TEXT,
  actif BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fournisseurs_nom ON fournisseurs (lower(nom));

CREATE TABLE IF NOT EXISTS fournisseur_evaluations (
  id SERIAL PRIMARY KEY,
  fournisseur_id INT NOT NULL REFERENCES fournisseurs(id) ON DELETE CASCADE,
  note INT NOT NULL CHECK (note BETWEEN 1 AND 5),
  commentaire TEXT,
  intervention_id INT REFERENCES interventions(id) ON DELETE SET NULL,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fev_frn ON fournisseur_evaluations(fournisseur_id);

CREATE TABLE IF NOT EXISTS contrats (
  id SERIAL PRIMARY KEY,
  titre TEXT NOT NULL,
  reference TEXT,
  fournisseur_id INT REFERENCES fournisseurs(id) ON DELETE SET NULL,
  domaine TEXT CHECK (domaine IN ('pedagogique','batiment')),
  perimetre TEXT,
  periodicite TEXT,
  date_debut DATE,
  date_fin DATE,
  sla_delai_h NUMERIC(8,1) CHECK (sla_delai_h IS NULL OR sla_delai_h > 0),
  montant_annuel NUMERIC(12,2) CHECK (montant_annuel IS NULL OR montant_annuel >= 0),
  actif BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contrats_fin ON contrats(date_fin);
CREATE INDEX IF NOT EXISTS idx_contrats_frn ON contrats(fournisseur_id);

ALTER TABLE equipements ADD COLUMN IF NOT EXISTS contrat_id INT REFERENCES contrats(id) ON DELETE SET NULL;
ALTER TABLE equipements ADD COLUMN IF NOT EXISTS fournisseur_id INT REFERENCES fournisseurs(id) ON DELETE SET NULL;
ALTER TABLE stocks ADD COLUMN IF NOT EXISTS fournisseur_id INT REFERENCES fournisseurs(id) ON DELETE SET NULL;
ALTER TABLE interventions ADD COLUMN IF NOT EXISTS fournisseur_id INT REFERENCES fournisseurs(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_eq_contrat ON equipements(contrat_id);
CREATE INDEX IF NOT EXISTS idx_eq_frn ON equipements(fournisseur_id);
CREATE INDEX IF NOT EXISTS idx_stk_frn ON stocks(fournisseur_id);
CREATE INDEX IF NOT EXISTS idx_iv_frn ON interventions(fournisseur_id);

-- Reprise des fournisseurs déjà saisis en texte libre (équipements, stocks, prestataires d'intervention)
INSERT INTO fournisseurs (nom)
SELECT DISTINCT ON (lower(trim(n))) trim(n)
FROM (SELECT fournisseur AS n FROM equipements UNION ALL SELECT fournisseur FROM stocks UNION ALL SELECT prestataire FROM interventions) t
WHERE n IS NOT NULL AND trim(n) <> ''
ORDER BY lower(trim(n)), trim(n)
ON CONFLICT DO NOTHING;
UPDATE equipements e SET fournisseur_id = f.id FROM fournisseurs f WHERE e.fournisseur_id IS NULL AND e.fournisseur IS NOT NULL AND lower(trim(e.fournisseur)) = lower(f.nom);
UPDATE stocks s SET fournisseur_id = f.id FROM fournisseurs f WHERE s.fournisseur_id IS NULL AND s.fournisseur IS NOT NULL AND lower(trim(s.fournisseur)) = lower(f.nom);
UPDATE interventions i SET fournisseur_id = f.id FROM fournisseurs f WHERE i.fournisseur_id IS NULL AND i.prestataire IS NOT NULL AND lower(trim(i.prestataire)) = lower(f.nom);

CREATE TABLE IF NOT EXISTS demandes_achat (
  id SERIAL PRIMARY KEY,
  numero TEXT UNIQUE,
  fournisseur_id INT REFERENCES fournisseurs(id) ON DELETE SET NULL,
  domaine TEXT NOT NULL CHECK (domaine IN ('pedagogique','batiment')),
  statut TEXT NOT NULL DEFAULT 'brouillon' CHECK (statut IN ('brouillon','a_valider','validee','refusee','commandee','partielle','recue','annulee')),
  objet TEXT,
  notes TEXT,
  date_souhaitee DATE,
  demandeur_id INT REFERENCES users(id) ON DELETE SET NULL,
  valide_par INT REFERENCES users(id) ON DELETE SET NULL,
  valide_le TIMESTAMPTZ,
  motif_refus TEXT,
  numero_commande TEXT,
  date_commande DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_da_statut ON demandes_achat(statut);
CREATE INDEX IF NOT EXISTS idx_da_frn ON demandes_achat(fournisseur_id);

CREATE TABLE IF NOT EXISTS demandes_achat_lignes (
  id SERIAL PRIMARY KEY,
  da_id INT NOT NULL REFERENCES demandes_achat(id) ON DELETE CASCADE,
  stock_id INT REFERENCES stocks(id) ON DELETE SET NULL,
  reference TEXT,
  designation TEXT NOT NULL,
  quantite NUMERIC(12,2) NOT NULL CHECK (quantite > 0),
  quantite_recue NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (quantite_recue >= 0),
  unite TEXT NOT NULL DEFAULT 'u',
  prix_unitaire NUMERIC(12,2) CHECK (prix_unitaire IS NULL OR prix_unitaire >= 0),
  position INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_dal_da ON demandes_achat_lignes(da_id);
CREATE INDEX IF NOT EXISTS idx_dal_stock ON demandes_achat_lignes(stock_id);
