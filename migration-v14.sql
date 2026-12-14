-- GMAO Promeo v14 : index de performance (5 000 équipements, dizaines de milliers d'interventions)
CREATE INDEX IF NOT EXISTS idx_mvt_interv ON mouvements_stock(intervention_id);
CREATE INDEX IF NOT EXISTS idx_interv_prevue ON interventions(date_prevue);
CREATE INDEX IF NOT EXISTS idx_interv_assigne ON interventions(assigne_id);
CREATE INDEX IF NOT EXISTS idx_interv_cloture ON interventions(date_cloture);
CREATE INDEX IF NOT EXISTS idx_equip_lieu ON equipements(lieu_id);
CREATE INDEX IF NOT EXISTS idx_equip_cat ON equipements(categorie_id);
CREATE INDEX IF NOT EXISTS idx_plans_equip ON plans_preventifs(equipement_id);
CREATE INDEX IF NOT EXISTS idx_plans_prochaine ON plans_preventifs(prochaine_date) WHERE actif;
CREATE INDEX IF NOT EXISTS idx_lieux_parent ON lieux(parent_id);
