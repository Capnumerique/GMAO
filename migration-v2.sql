-- GMAO Promeo v2 : profils étendus, périmètre, bacs à sable pédagogiques, verrouillage de connexion
CREATE TABLE sandboxes (id SERIAL PRIMARY KEY, nom TEXT NOT NULL, description TEXT, formateur_id INT REFERENCES users(id) ON DELETE SET NULL, actif BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE scenarios (id SERIAL PRIMARY KEY, titre TEXT NOT NULL, description TEXT, consignes TEXT, niveau TEXT, auteur_id INT REFERENCES users(id) ON DELETE SET NULL, contenu JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','pilote','technicien','formateur','apprenant','utilisateur','lecteur','prestataire'));
ALTER TABLE users ADD COLUMN perimetre TEXT NOT NULL DEFAULT 'tous' CHECK (perimetre IN ('tous','pedagogique','batiment')), ADD COLUMN sandbox_id INT REFERENCES sandboxes(id) ON DELETE SET NULL, ADD COLUMN expire_le DATE, ADD COLUMN echecs INT NOT NULL DEFAULT 0, ADD COLUMN verrou_jusqua TIMESTAMPTZ;
ALTER TABLE equipements ADD COLUMN sandbox_id INT REFERENCES sandboxes(id) ON DELETE CASCADE;
ALTER TABLE stocks ADD COLUMN sandbox_id INT REFERENCES sandboxes(id) ON DELETE CASCADE;
ALTER TABLE interventions ADD COLUMN sandbox_id INT REFERENCES sandboxes(id) ON DELETE CASCADE;
ALTER TABLE plans_preventifs ADD COLUMN sandbox_id INT REFERENCES sandboxes(id) ON DELETE CASCADE;
CREATE INDEX idx_equip_sb ON equipements(sandbox_id);
CREATE INDEX idx_stocks_sb ON stocks(sandbox_id);
CREATE INDEX idx_interv_sb ON interventions(sandbox_id);
CREATE INDEX idx_plans_sb ON plans_preventifs(sandbox_id);
-- unicité par bac à sable (production = sandbox_id NULL)
ALTER TABLE equipements DROP CONSTRAINT equipements_code_key;
CREATE UNIQUE INDEX ux_equip_code ON equipements (COALESCE(sandbox_id,0), code);
ALTER TABLE stocks DROP CONSTRAINT stocks_reference_key;
CREATE UNIQUE INDEX ux_stock_ref ON stocks (COALESCE(sandbox_id,0), reference);
ALTER TABLE sandboxes ADD COLUMN scenario_id INT REFERENCES scenarios(id) ON DELETE SET NULL, ADD COLUMN cloner BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE journal ADD COLUMN sandbox_id INT;
CREATE INDEX idx_journal_sb ON journal(sandbox_id);
