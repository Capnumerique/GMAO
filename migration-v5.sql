-- GMAO Promeo v5 : sections (un formateur référent unique), profil Responsable Opérations
CREATE TABLE sections (id SERIAL PRIMARY KEY, nom TEXT NOT NULL UNIQUE, formateur_id INT REFERENCES users(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
INSERT INTO sections (nom) SELECT DISTINCT section FROM users WHERE section IS NOT NULL;
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','responsable','pilote','technicien','formateur','apprenant','utilisateur','lecteur','prestataire'));
