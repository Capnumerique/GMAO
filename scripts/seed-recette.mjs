// GMAO Promeo — jeu de données de RECETTE (tests manuels en local uniquement).
//
// Charge des comptes de chaque profil et des données réalistes (sites, équipements, stocks,
// compteurs, plans, interventions, budget, scénario, bac à sable) pour tester toute l'application.
// Tout ce qui est créé est repérable : e-mails « @recette.local », codes/références « REC- »,
// libellés commençant par « REC ». `--purge` supprime tout cela (et rien d'autre).
//
// Lancement (pile Docker locale démarrée) :
//   docker compose cp scripts/seed-recette.mjs api:/app/scripts/seed-recette.mjs
//   docker compose exec api node scripts/seed-recette.mjs            # charger
//   docker compose exec api node scripts/seed-recette.mjs --purge    # tout retirer
//
// Comptes : <profil>@recette.local (admin, responsable, pilote, technicien, formateur, apprenant,
// apprenant-prod, utilisateur, lecteur, prestataire), mot de passe de test commun ci-dessous.
// Refuse de s'exécuter si APP_URL ne pointe pas sur localhost (jamais sur la VM de production).
import bcrypt from "bcryptjs";
import { query as q } from "../src/db.mjs";

const MOT_DE_PASSE_TEST = "Recette-Marcel-2026"; // valeur de test locale, sans rapport avec un vrai compte
const DOM = "@recette.local";
const API = "http://127.0.0.1:3000/api";

const appUrl = process.env.APP_URL || "";
if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(appUrl)) {
  console.error(`Refusé : APP_URL (${appUrl || "vide"}) n'est pas une adresse locale. Ce script est réservé aux tests en local.`);
  process.exit(1);
}

async function purge() {
  const users = `(SELECT id FROM users WHERE email LIKE '%${DOM}')`;
  const eqs = `(SELECT id FROM equipements WHERE code LIKE 'REC-%')`;
  await q(`DELETE FROM sandboxes WHERE nom LIKE 'REC %'`); // cascade : données des bacs à sable
  await q(`DELETE FROM propositions WHERE user_id IN ${users}`);
  await q(`DELETE FROM interventions WHERE equipement_id IN ${eqs} OR demandeur_id IN ${users} OR titre LIKE 'REC %'`);
  await q(`DELETE FROM demandes_achat WHERE objet LIKE 'REC %' OR demandeur_id IN ${users}`);
  await q(`DELETE FROM stocks WHERE reference LIKE 'REC-%'`);
  await q(`DELETE FROM equipements WHERE code LIKE 'REC-%'`); // cascade : plans, compteurs, relevés
  await q(`DELETE FROM contrats WHERE titre LIKE 'REC %'`);
  await q(`DELETE FROM fournisseurs WHERE nom LIKE 'REC %'`);
  await q(`DELETE FROM lieux WHERE nom LIKE 'REC %'`);
  await q(`DELETE FROM scenarios WHERE titre LIKE 'REC %'`);
  await q(`DELETE FROM modeles_intervention WHERE titre LIKE 'REC %'`);
  await q(`UPDATE users SET section=NULL WHERE email LIKE '%${DOM}'`);
  await q(`DELETE FROM sections WHERE nom LIKE 'REC %'`);
  await q(`DELETE FROM users WHERE email LIKE '%${DOM}'`);
  console.log("Données de recette supprimées.");
}

if (process.argv.includes("--purge")) { await purge(); process.exit(0); }

if ((await q(`SELECT 1 FROM users WHERE email=$1`, ["admin" + DOM])).length) {
  console.error("Les données de recette sont déjà chargées. Pour repartir de zéro : ajouter --purge, puis relancer.");
  process.exit(1);
}

// ---------------------------------------------------------------- comptes (directement en base : pas de changement de mot de passe imposé)
const hash = await bcrypt.hash(MOT_DE_PASSE_TEST, 10);
const ids = {};
async function compte(cle, role, nom, prenom, extra = {}) {
  const r = await q(`INSERT INTO users (email, nom, prenom, role, password_hash, must_change_password, perimetre, section, sandbox_id)
    VALUES ($1,$2,$3,$4,$5,false,$6,$7,$8) RETURNING id`,
  [cle + DOM, nom, prenom, role, hash, extra.perimetre || "tous", extra.section || null, extra.sandbox_id || null]);
  ids[cle] = r[0].id;
}
await compte("admin", "admin", "Recette", "Admin");
await compte("responsable", "responsable", "Moreau", "Claire");
await compte("pilote", "pilote", "Lefèvre", "Julien");
await compte("technicien", "technicien", "Bernard", "Karim");
await compte("formateur", "formateur", "Petit", "Sophie");
await compte("utilisateur", "utilisateur", "Garnier", "Paul");
await compte("lecteur", "lecteur", "Roux", "Anne");
await compte("prestataire", "prestataire", "Clim'Oise", "Service");

// ---------------------------------------------------------------- appels API (mêmes contrôles que l'interface)
async function login(cle) {
  const r = await fetch(API + "/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "gmao" }, body: JSON.stringify({ email: cle + DOM, password: MOT_DE_PASSE_TEST }) });
  if (!r.ok) throw new Error(`Connexion ${cle} : ${r.status} ${await r.text()}`);
  return r.headers.get("set-cookie").split(";")[0];
}
const C = {};
for (const k of ["admin", "pilote", "technicien", "formateur", "utilisateur", "prestataire"]) C[k] = await login(k);
async function call(who, method, path, body, sandbox) {
  const headers = { "content-type": "application/json", "x-requested-with": "gmao", cookie: C[who] };
  if (sandbox) headers["x-sandbox"] = String(sandbox);
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} (${who}) : ${r.status} ${JSON.stringify(j)}`);
  return j;
}
const jour = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- sites, espaces, catégories, zones
const lieux = await call("admin", "GET", "/lieux");
let beauvais = lieux.find((l) => !l.parent_id && l.nom.toLowerCase() === "beauvais");
if (!beauvais) beauvais = await call("admin", "POST", "/lieux", { nom: "Beauvais", lat: 49.429, lon: 2.081 });
let compiegne = lieux.find((l) => !l.parent_id && /compi[eè]gne/i.test(l.nom));
if (!compiegne) compiegne = await call("admin", "POST", "/lieux", { nom: "Compiègne", lat: 49.418, lon: 2.826 });
const L = {};
for (const [k, nom, dom, site] of [["usinage", "REC Atelier usinage", "pedagogique", beauvais], ["robot", "REC Hall robotique", "pedagogique", beauvais],
  ["chauf", "REC Chaufferie", "batiment", beauvais], ["toit", "REC Toiture bât. B", "batiment", beauvais], ["caplab", "REC CapLab", "pedagogique", compiegne]]) {
  L[k] = (await call("admin", "POST", "/lieux", { nom, domaine: dom, parent_id: site.id })).id;
}
const cats = await call("admin", "GET", "/categories");
async function cat(nom, domaine) { return (cats.find((c) => c.nom === nom && c.domaine === domaine) || (await call("admin", "POST", "/categories", { nom, domaine }))).id; }
const K = { cn: await cat("Machine-outil CN", "pedagogique"), robot: await cat("Robotique", "pedagogique"), cvc: await cat("CVC", "batiment"), elec: await cat("Électricité", "batiment"), secu: await cat("Sécurité incendie", "batiment") };
const zones = await call("admin", "GET", "/zones");
const zone = (re) => (zones.find((z) => re.test(z.nom)) || zones[0]).id;
const ZU = zone(/usinage/i), ZM = zone(/MG|maintenance/i);

// ---------------------------------------------------------------- section, budget, taux
const sec = await call("admin", "POST", "/sections", { nom: "REC BTS MS 1", formateur_id: ids.formateur });
await call("admin", "PUT", "/sections/" + sec.id, { taux_horaire: 38 });
await q("UPDATE users SET section='REC BTS MS 1' WHERE id=$1", [ids.formateur]);
await call("admin", "PUT", "/budgets", { annee: new Date().getFullYear(), site_id: beauvais.id, montant: 15000 });

// ---------------------------------------------------------------- équipements
const E = {};
const eqs = [
  ["tour", { code: "REC-PED-001", nom: "Tour CN Mazak QT 200", domaine: "pedagogique", categorie_id: K.cn, lieu_id: L.usinage, marque: "Mazak", modele: "QT 200", numero_serie: "MZ-88213", criticite: "haute", date_mise_service: "2019-09-01", date_achat: "2019-06-15", prix_achat: 85000, fournisseur: "Mazak France", fin_garantie: jour(-400), contrat_maintenance: "Mazak Care annuel", section_id: sec.id }],
  ["fraise", { code: "REC-PED-002", nom: "Fraiseuse 3 axes DMG", domaine: "pedagogique", categorie_id: K.cn, lieu_id: L.usinage, marque: "DMG Mori", modele: "CMX 600V", criticite: "haute", date_achat: "2022-02-01", prix_achat: 120000, fournisseur: "DMG Mori", fin_garantie: jour(20), statut: "en_panne", section_id: sec.id }],
  ["robot", { code: "REC-PED-003", nom: "Cellule robot Fanuc M-10", domaine: "pedagogique", categorie_id: K.robot, lieu_id: L.robot, marque: "Fanuc", modele: "M-10iD", criticite: "critique", date_achat: "2023-09-10", prix_achat: 65000, fournisseur: "Fanuc France", fin_garantie: jour(300) }],
  ["convoyeur", { code: "REC-PED-004", nom: "Convoyeur pédagogique", domaine: "pedagogique", categorie_id: K.robot, lieu_id: L.caplab, criticite: "normale", statut: "en_maintenance" }],
  ["presse", { code: "REC-PED-005", nom: "Presse hydraulique 20 t", domaine: "pedagogique", categorie_id: K.cn, lieu_id: L.usinage, criticite: "critique", lat: 49.42905, lon: 2.08112 }],
  ["chaudiere", { code: "REC-BAT-001", nom: "Chaudière gaz Viessmann", domaine: "batiment", categorie_id: K.cvc, lieu_id: L.chauf, marque: "Viessmann", modele: "Vitocrossal 300", criticite: "critique", date_achat: "2015-10-01", prix_achat: 42000, fournisseur: "Viessmann", contrat_maintenance: "Clim'Oise — P2 annuel", lat: 49.42871, lon: 2.08045 }],
  ["compresseur", { code: "REC-BAT-002", nom: "Compresseur à vis Atlas Copco", domaine: "batiment", categorie_id: K.cvc, lieu_id: L.chauf, marque: "Atlas Copco", modele: "GA 11", criticite: "haute", fournisseur: "Atlas Copco" }],
  ["tgbt", { code: "REC-BAT-003", nom: "TGBT bâtiment B", domaine: "batiment", categorie_id: K.elec, lieu_id: L.chauf, criticite: "critique" }],
  ["cta", { code: "REC-BAT-004", nom: "CTA toiture", domaine: "batiment", categorie_id: K.cvc, lieu_id: L.toit, criticite: "normale", statut: "hors_service" }],
  ["ssi", { code: "REC-BAT-005", nom: "Centrale SSI", domaine: "batiment", categorie_id: K.secu, lieu_id: L.chauf, criticite: "critique", fin_garantie: jour(45) }],
];
for (const [k, body] of eqs) E[k] = (await call("admin", "POST", "/equipements", body)).id;

// ---------------------------------------------------------------- stocks (dont un sous le seuil d'alerte)
const S = {};
for (const [k, body] of [
  ["plaquette", { reference: "REC-STK-001", designation: "Plaquettes de tournage CNMG", type: "piece", domaine: "pedagogique", quantite: 40, seuil_alerte: 10, prix_unitaire: 9.5, fournisseur: "Sandvik", zone_id: ZU }],
  ["courroie", { reference: "REC-STK-002", designation: "Courroie convoyeur 1200 mm", type: "piece", domaine: "pedagogique", quantite: 2, seuil_alerte: 3, prix_unitaire: 64, fournisseur: "Habasit", zone_id: ZU }],
  ["filtre", { reference: "REC-STK-003", designation: "Filtre à air G4 592×592", type: "consommable", domaine: "batiment", quantite: 12, seuil_alerte: 4, prix_unitaire: 18, fournisseur: "Camfil", zone_id: ZM }],
  ["huile", { reference: "REC-STK-004", designation: "Huile compresseur Roto-Inject (5 L)", type: "consommable", domaine: "batiment", quantite: 3, seuil_alerte: 2, prix_unitaire: 72, fournisseur: "Atlas Copco", zone_id: ZM }],
  ["acier", { reference: "REC-STK-005", designation: "Rond acier C45 Ø40 (barre 1 m)", type: "matiere", domaine: "pedagogique", quantite: 25, seuil_alerte: 5, prix_unitaire: 14, zone_id: ZU }],
]) S[k] = (await call("admin", "POST", "/stocks", body)).id;

// ---------------------------------------------------------------- compteurs + plans préventifs
const cptComp = (await call("pilote", "POST", "/compteurs", { equipement_id: E.compresseur, nom: "Heures de fonctionnement", unite: "h" })).id;
await call("pilote", "POST", `/compteurs/${cptComp}/releves`, { valeur: 1420, date: jour(-30) });
await call("pilote", "POST", `/compteurs/${cptComp}/releves`, { valeur: 1485 });
const cptPresse = (await call("pilote", "POST", "/compteurs", { equipement_id: E.presse, nom: "Cycles presse", unite: "cycles" })).id;
await call("pilote", "POST", `/compteurs/${cptPresse}/releves`, { valeur: 18200 });
// Vidange tous les 500 h, prochaine à 1 500 h : il reste 15 h → « bientôt » ; un relevé ≥ 1 500 crée l'intervention.
await call("admin", "POST", "/plans", { titre: "Vidange compresseur", equipement_id: E.compresseur, compteur_id: cptComp, seuil_compteur: 500, prochain_compteur: 1500, assigne_id: ids.technicien, checklist: ["Consigner", "Vidanger", "Remplacer le filtre à huile", "Essai"] });
await call("admin", "POST", "/plans", { titre: "Contrôle vérins presse", equipement_id: E.presse, compteur_id: cptPresse, seuil_compteur: 5000, prochain_compteur: 20000, periodicite_jours: 180, prochaine_date: jour(60) });
await call("admin", "POST", "/plans", { titre: "Graissage tour CN", equipement_id: E.tour, periodicite_jours: 30, prochaine_date: jour(-12), assigne_id: ids.formateur });
await call("admin", "POST", "/plans", { titre: "Nettoyage filtres CTA", equipement_id: E.cta, periodicite_jours: 90, prochaine_date: jour(9) });
await call("admin", "POST", "/plans", { titre: "Vérification périodique électrique", equipement_id: E.tgbt, periodicite_jours: 365, prochaine_date: jour(14), reglementaire: true, organisme: "APAVE", checklist: ["Thermographie", "Serrage des connexions", "Rapport signé"] });
await call("admin", "POST", "/plans", { titre: "Entretien annuel chaudière", equipement_id: E.chaudiere, periodicite_jours: 365, prochaine_date: jour(28), reglementaire: true, organisme: "Clim'Oise" });
await call("admin", "POST", "/plans", { titre: "Contrôle SSI", equipement_id: E.ssi, periodicite_jours: 180, prochaine_date: jour(-3), reglementaire: true, organisme: "Bureau Veritas" });

await call("admin", "POST", "/modeles", { titre: "REC Remplacement courroie", description: "Dépose / repose de la courroie du convoyeur", type: "curatif", priorite: "haute", checklist: ["Consigner", "Remplacer", "Tendre", "Tester"] });

// ---------------------------------------------------------------- interventions (tous les statuts)
const iv = async (who, body) => (await call(who, "POST", "/interventions", body)).id;
// Demandes d'un utilisateur (dont une urgente)
const d1 = await iv("utilisateur", { titre: "Fuite d'eau sous la chaudière", description: "Flaque au pied de la chaudière depuis ce matin", equipement_id: E.chaudiere, priorite: "urgente", lat: 49.42871, lon: 2.08045, precision_m: 12 });
await call("utilisateur", "POST", `/interventions/${d1}/commentaires`, { texte: "La flaque s'agrandit, j'ai mis un seau." });
await iv("utilisateur", { titre: "Bruit anormal CTA", equipement_id: E.cta });
await iv("formateur", { titre: "Broche fraiseuse bloquée", description: "Arrêt en cours de TP, message alarme 2041", equipement_id: E.fraise, priorite: "haute" });
// Les interventions pédagogiques vont au formateur, celles du bâtiment au technicien (périmètres imposés).
// Planifiées : une en retard, une à venir confiée au prestataire
const p1 = await iv("pilote", { titre: "Remplacement courroie convoyeur", equipement_id: E.convoyeur, type: "curatif", priorite: "haute", statut: "planifiee", assigne_id: ids.formateur, date_prevue: jour(-5) });
await iv("pilote", { titre: "Révision P2 chaudière", equipement_id: E.chaudiere, type: "preventif", statut: "planifiee", assigne_id: ids.prestataire, date_prevue: jour(6), prestataire: "Clim'Oise" });
// En cours
const c1 = await iv("pilote", { titre: "Diagnostic défaut variateur robot", equipement_id: E.robot, priorite: "haute", statut: "en_cours", assigne_id: ids.formateur, date_prevue: jour(0) });
await call("formateur", "POST", `/interventions/${c1}/commentaires`, { texte: "Code défaut SRVO-050, contrôle des câbles en cours." });
await iv("pilote", { titre: "Amélioration éclairage atelier", equipement_id: E.tgbt, type: "amelioration", priorite: "basse", statut: "planifiee", date_prevue: jour(20) });
// Terminées (pièces, temps, sous-traitance, check-list) → alimentent Coûts et Statistiques (MTTR)
const t1 = await iv("pilote", { titre: "Changement plaquettes tour", equipement_id: E.tour, statut: "en_cours", assigne_id: ids.formateur });
await call("pilote", "POST", `/interventions/${t1}/pieces`, { stock_id: S.plaquette, quantite: 6 });
await call("pilote", "PUT", `/interventions/${t1}`, { statut: "terminee", duree_heures: 1.5, commentaire_cloture: "Plaquettes remplacées, contrôle dimensionnel OK", heures_apprenants: 3 });
const t2 = await iv("pilote", { titre: "Remplacement filtres compresseur", equipement_id: E.compresseur, type: "preventif", statut: "en_cours", assigne_id: ids.technicien });
await call("pilote", "POST", `/interventions/${t2}/pieces`, { stock_id: S.huile, quantite: 1 });
await call("pilote", "POST", `/interventions/${t2}/pieces`, { stock_id: S.filtre, quantite: 2 });
await call("pilote", "PUT", `/interventions/${t2}`, { statut: "terminee", duree_heures: 2, commentaire_cloture: "RAS" });
const t3 = await iv("pilote", { titre: "Panne moteur CTA", equipement_id: E.cta, statut: "en_cours", prestataire: "Clim'Oise" });
await call("pilote", "PUT", `/interventions/${t3}`, { statut: "terminee", duree_heures: 4, cout_externe: 1250, commentaire_cloture: "Moteur à remplacer, devis demandé" });
for (const [h, txt] of [[3, "Arrêt d'urgence intempestif"], [5, "Défaut de serrage mandrin"]]) {
  const t = await iv("pilote", { titre: txt, equipement_id: E.tour, statut: "en_cours", assigne_id: ids.formateur });
  await call("pilote", "PUT", `/interventions/${t}`, { statut: "terminee", duree_heures: h, commentaire_cloture: "Réparé" });
}
const a1 = await iv("pilote", { titre: "Demande en double (annulée)", equipement_id: E.presse });
await call("pilote", "PUT", `/interventions/${a1}`, { statut: "annulee" });
// Étale les dates de clôture sur 2 mois pour des statistiques lisibles
await q(`UPDATE interventions SET date_demande = now() - (id % 60) * interval '1 day',
  date_cloture = CASE WHEN date_cloture IS NOT NULL THEN now() - (id % 50) * interval '1 day' END
  WHERE equipement_id IN (SELECT id FROM equipements WHERE code LIKE 'REC-%') AND statut IN ('terminee','annulee')`);
void p1;

// ---------------------------------------------------------------- pédagogie : scénario, bac à sable, apprentis
const contenu = {
  equipements: [{ ref: "r1", nom: "Robot TP Fanuc", domaine: "pedagogique", marque: "Fanuc" }, { ref: "c1", nom: "Convoyeur TP", domaine: "pedagogique", statut: "en_panne" }],
  stocks: [{ reference: "TP-1", designation: "Courroie TP", quantite: 5, seuil_alerte: 2 }],
  interventions: [{ titre: "Convoyeur à l'arrêt", equipement: "c1", priorite: "haute", statut: "demandee" }],
  plans: [{ titre: "Contrôle robot", equipement: "r1", periodicite_jours: 90, prochaine_date_jours: -5 }],
};
const scen = (await call("formateur", "POST", "/scenarios", { titre: "REC Panne convoyeur", niveau: "L2", consignes: "Diagnostiquer la panne du convoyeur, commander la pièce et clôturer l'intervention.", contenu })).id;
const sb = (await call("formateur", "POST", "/sandboxes", { nom: "REC Groupe A", scenario_id: scen })).id;
await compte("apprenant", "apprenant", "Durand", "Léa", { perimetre: "pedagogique", section: "REC BTS MS 1", sandbox_id: sb });
await compte("apprenant-prod", "apprenant", "Martin", "Hugo", { perimetre: "pedagogique", section: "REC BTS MS 1" });

console.log("Pour le volet achats / fournisseurs / contrats : node scripts/seed-recette-achats.mjs");
console.log(`Recette chargée : 10 comptes (@recette.local), 10 équipements, 5 articles, 2 compteurs, 7 plans, ${(await q("SELECT count(*)::int n FROM interventions WHERE titre NOT LIKE 'Demande en double%' AND equipement_id IN (SELECT id FROM equipements WHERE code LIKE 'REC-%')"))[0].n} interventions, 1 scénario, 1 bac à sable.`);
process.exit(0);
