-- GMAO Promeo v12 : coordonnées des sites (carte 3D)
ALTER TABLE lieux ADD COLUMN IF NOT EXISTS lat NUMERIC(8,5);
ALTER TABLE lieux ADD COLUMN IF NOT EXISTS lon NUMERIC(8,5);
UPDATE lieux SET lat = 49.89400, lon = 2.29600 WHERE parent_id IS NULL AND lat IS NULL AND lower(nom) = 'amiens';
UPDATE lieux SET lat = 49.84600, lon = 3.28700 WHERE parent_id IS NULL AND lat IS NULL AND lower(nom) = 'saint-quentin';
UPDATE lieux SET lat = 49.42900, lon = 2.08100 WHERE parent_id IS NULL AND lat IS NULL AND lower(nom) = 'beauvais';
UPDATE lieux SET lat = 49.41800, lon = 2.82600 WHERE parent_id IS NULL AND lat IS NULL AND lower(nom) IN ('compiègne','compiegne');
UPDATE lieux SET lat = 49.20700, lon = 2.58700 WHERE parent_id IS NULL AND lat IS NULL AND lower(nom) = 'senlis';
