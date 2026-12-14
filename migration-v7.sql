-- GMAO Promeo v7 : zones de stockage de l'atelier (données de référence)
INSERT INTO zones_stockage (nom) VALUES ('Stockage Chaudronnerie'), ('Stockage Usinage'), ('Stockage Logistique'), ('Stockage Maintenance'), ('Stockage MG'), ('Stockage CapLab'), ('Stockage ET'), ('Stockage Automatisme') ON CONFLICT (nom) DO NOTHING;
