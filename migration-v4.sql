-- GMAO Promeo v4 : section des apprentis + file de validation des modifications proposées par les apprentis
ALTER TABLE users ADD COLUMN section TEXT;
CREATE TABLE propositions (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  methode TEXT NOT NULL, chemin TEXT NOT NULL, donnees JSONB NOT NULL DEFAULT '{}'::jsonb, resume TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'en_attente' CHECK (statut IN ('en_attente','validee','refusee','retiree')),
  commentaire TEXT, erreur TEXT, traite_par INT REFERENCES users(id) ON DELETE SET NULL, traite_le TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX idx_prop_statut ON propositions(statut, id);
