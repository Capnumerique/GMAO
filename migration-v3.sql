-- GMAO Promeo v3 : sites (Beauvais, Compiègne…) et espaces (ateliers, plateformes…) — hiérarchie via lieux.parent_id
ALTER TABLE lieux ALTER COLUMN domaine DROP NOT NULL;
CREATE UNIQUE INDEX ux_lieux_nom ON lieux (COALESCE(parent_id,0), lower(nom));
INSERT INTO lieux (nom, domaine) VALUES ('Beauvais',NULL),('Compiègne',NULL),('Saint-Quentin',NULL),('Amiens',NULL),('Senlis',NULL);
