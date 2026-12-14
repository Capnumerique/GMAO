-- GMAO Promeo v9 : récapitulatifs par e-mail (préférence par compte + journal d'envoi)
ALTER TABLE users ADD COLUMN notif BOOLEAN NOT NULL DEFAULT TRUE;
CREATE TABLE notifications_log (id SERIAL PRIMARY KEY, user_id INT REFERENCES users(id) ON DELETE SET NULL, destinataire TEXT NOT NULL, sujet TEXT NOT NULL, nb_points INT NOT NULL DEFAULT 0, statut TEXT NOT NULL CHECK (statut IN ('envoye','erreur','test')), erreur TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX idx_notif_log ON notifications_log(created_at DESC);
