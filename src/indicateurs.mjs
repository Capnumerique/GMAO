// Indicateurs de pilotage complémentaires (CDC 5.6) : respect du préventif, activité, stocks, charge à venir.
// Les clauses I (interventions, alias i), P (plans, alias p) et S (stocks, alias s) portent le périmètre et le bac à sable.
import { query as q } from "./db.mjs";

const TOLERANCE_J = 7; // un préventif est « tenu » s'il est clôturé au plus tard 7 jours après sa date prévue d'origine
const wrap = (w, ...c) => (w ? `${w} AND ${c.join(" AND ")}` : `WHERE ${c.join(" AND ")}`);
const arrondi = (x) => Math.round(x * 10) / 10;

export async function indicateurs({ I, P, S, cSite, jours }) {
  const n = Math.trunc(Number(jours));
  const depuis = `now() - interval '${n} days'`;
  const DUE = "COALESCE(i.date_prevue_initiale, i.date_prevue)";
  const [resp, act, stk, conso, plans, ouvertes, moy] = await Promise.all([
    q(`SELECT count(*)::int AS prevus, count(*) FILTER (WHERE i.statut='terminee' AND i.date_cloture::date <= ${DUE} + ${TOLERANCE_J})::int AS tenus
       FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id ${wrap(I, "i.type='preventif'", "i.statut<>'annulee'", cSite,
      `${DUE} >= current_date - ${n}`, `(i.statut='terminee' OR ${DUE} + ${TOLERANCE_J} < current_date)`)}`),
    q(`SELECT count(*) FILTER (WHERE i.date_demande > ${depuis})::int AS creees,
         count(*) FILTER (WHERE i.statut='terminee' AND i.date_cloture > ${depuis})::int AS cloturees,
         (avg(extract(epoch FROM (i.date_cloture - i.date_demande))/3600) FILTER (WHERE i.statut='terminee' AND i.date_cloture > ${depuis}))::float8 AS delai_h
       FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id ${wrap(I, cSite)}`),
    q(`SELECT COALESCE(sum(s.quantite * s.prix_unitaire), 0)::float8 AS valeur, count(*) FILTER (WHERE s.prix_unitaire IS NULL AND s.quantite > 0)::int AS sans_prix,
         count(*) FILTER (WHERE s.quantite <= 0)::int AS ruptures, count(*)::int AS articles FROM stocks s ${S}`),
    q(`SELECT COALESCE(sum(-m.delta * COALESCE(s.prix_unitaire,0)), 0)::float8 AS conso FROM mouvements_stock m JOIN stocks s ON s.id=m.stock_id
       ${wrap(S, "m.delta < 0", "m.intervention_id IS NOT NULL", `m.created_at > ${depuis}`)}`),
    q(`SELECT p.id, (p.prochaine_date - current_date)::int AS dans, p.periodicite_jours AS per,
         (SELECT avg(x.duree_heures)::float8 FROM interventions x WHERE x.plan_id=p.id AND x.statut='terminee' AND x.duree_heures IS NOT NULL) AS duree
       FROM plans_preventifs p JOIN equipements e ON e.id=p.equipement_id ${wrap(P, "p.actif", "p.prochaine_date IS NOT NULL", "p.prochaine_date <= current_date + 90", cSite)}`),
    q(`SELECT (i.date_prevue - current_date)::int AS dans, i.plan_id,
         (SELECT avg(x.duree_heures)::float8 FROM interventions x WHERE x.plan_id=i.plan_id AND x.statut='terminee' AND x.duree_heures IS NOT NULL) AS duree
       FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id ${wrap(I, "i.statut IN ('planifiee','en_cours','attente_pieces')", "i.date_prevue IS NOT NULL", "i.date_prevue <= current_date + 90", cSite)}`),
    q(`SELECT (avg(i.duree_heures))::float8 AS duree FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id ${wrap(I, "i.statut='terminee'", "i.duree_heures IS NOT NULL", cSite)}`),
  ]);

  // Charge à venir sur trois tranches de 30 jours : interventions déjà planifiées (les retards comptent dans la première) + échéances des plans.
  const tranches = ["0 à 30 jours", "31 à 60 jours", "61 à 90 jours"].map((label) => ({ label, planifiees: 0, echeances: 0, heures: 0, sans_duree: 0 }));
  const defaut = moy[0].duree;
  const ajouter = (dans, champ, duree) => {
    const t = tranches[dans <= 30 ? 0 : dans <= 60 ? 1 : 2];
    t[champ]++;
    const d = duree ?? defaut;
    if (d === null || d === undefined) t.sans_duree++; else t.heures += d;
  };
  for (const i of ouvertes) ajouter(i.dans, "planifiees", i.duree);
  for (const p of plans) {
    // une échéance déjà passée sans intervention générée compte aujourd'hui
    for (let dans = Math.max(0, p.dans), k = 0; dans <= 90 && k < 100; dans += p.per || 1000, k++) ajouter(dans, "echeances", p.duree);
  }
  for (const t of tranches) t.heures = arrondi(t.heures);

  const r = resp[0], a = act[0], s = stk[0], c = conso[0].conso;
  return {
    respect_preventif: { prevus: r.prevus, tenus: r.tenus, taux: r.prevus ? Math.round((r.tenus / r.prevus) * 100) : null, tolerance_j: TOLERANCE_J },
    activite: { creees: a.creees, cloturees: a.cloturees, delai_h: a.delai_h === null ? null : arrondi(a.delai_h) },
    stocks: { valeur: Math.round(s.valeur * 100) / 100, sans_prix: s.sans_prix, ruptures: s.ruptures, articles: s.articles, rotation: s.valeur > 0 ? arrondi((c * 365) / n / s.valeur) : null },
    charge: tranches,
  };
}
