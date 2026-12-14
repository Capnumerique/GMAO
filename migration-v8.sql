-- GMAO Promeo v8 : documents attachés aux équipements et interventions ; zones de stockage rattachées à Beauvais
CREATE TABLE documents (id SERIAL PRIMARY KEY, entite TEXT NOT NULL CHECK (entite IN ('equipement','intervention')), entite_id INT NOT NULL, nom TEXT NOT NULL, type_mime TEXT NOT NULL, taille INT NOT NULL, contenu TEXT NOT NULL, auteur_id INT REFERENCES users(id) ON DELETE SET NULL, sandbox_id INT REFERENCES sandboxes(id) ON DELETE CASCADE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX idx_documents_ent ON documents(entite, entite_id);
UPDATE zones_stockage SET lieu_id = (SELECT id FROM lieux WHERE nom='Beauvais' AND parent_id IS NULL LIMIT 1) WHERE nom LIKE 'Stockage %' AND lieu_id IS NULL AND NOT par_defaut;
