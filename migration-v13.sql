-- GMAO Promeo v13 : documents stockés sur disque (volume) au lieu de base64 dans la base
ALTER TABLE documents ALTER COLUMN contenu DROP NOT NULL;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS sur_disque BOOLEAN NOT NULL DEFAULT FALSE;
