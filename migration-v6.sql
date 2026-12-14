-- GMAO Promeo v6 : stocks par zone de stockage, bacs à sable rattachés à une section (projets)
CREATE TABLE zones_stockage (id SERIAL PRIMARY KEY, nom TEXT NOT NULL UNIQUE, lieu_id INT REFERENCES lieux(id) ON DELETE SET NULL, description TEXT, par_defaut BOOLEAN NOT NULL DEFAULT FALSE, actif BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO zones_stockage (nom, par_defaut, description) VALUES ('Non affecté', TRUE, 'Stock sans zone précise');
CREATE TABLE stock_niveaux (stock_id INT NOT NULL REFERENCES stocks(id) ON DELETE CASCADE, zone_id INT NOT NULL REFERENCES zones_stockage(id) ON DELETE RESTRICT, quantite NUMERIC NOT NULL DEFAULT 0 CHECK (quantite >= 0), PRIMARY KEY (stock_id, zone_id));
INSERT INTO stock_niveaux (stock_id, zone_id, quantite) SELECT s.id, z.id, s.quantite FROM stocks s, zones_stockage z WHERE z.par_defaut AND s.quantite > 0;
ALTER TABLE mouvements_stock ADD COLUMN zone_id INT REFERENCES zones_stockage(id) ON DELETE SET NULL;
ALTER TABLE sandboxes ADD COLUMN section TEXT;
