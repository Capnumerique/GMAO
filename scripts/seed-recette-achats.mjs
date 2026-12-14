// GMAO Promeo — jeu de données de RECETTE, volet achats / fournisseurs / contrats (à lancer après seed-recette.mjs).
//
//   docker compose cp scripts/seed-recette-achats.mjs api:/app/scripts/seed-recette-achats.mjs
//   docker compose exec api node scripts/seed-recette-achats.mjs
//
// Ajoute des fournisseurs, des contrats avec délai garanti (un expiré, un qui expire bientôt, une panne qui dépasse son délai),
// des évaluations et des demandes d'achat à tous les stades. Les éléments créés commencent par « REC » et sont retirés par
// `node scripts/seed-recette.mjs --purge`. Réservé aux tests en local (APP_URL doit être une adresse locale).
import { query as q } from "../src/db.mjs";

const MOT_DE_PASSE_TEST = "Recette-Marcel-2026"; // même valeur de test que seed-recette.mjs
const DOM = "@recette.local";
const API = "http://127.0.0.1:3000/api";
const appUrl = process.env.APP_URL || "";
if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(appUrl)) { console.error(`Refusé : APP_URL (${appUrl || "vide"}) n'est pas une adresse locale.`); process.exit(1); }
if (!(await q("SELECT 1 FROM users WHERE email=$1", ["admin" + DOM])).length) { console.error("Chargez d'abord le jeu de base : node scripts/seed-recette.mjs"); process.exit(1); }
if ((await q("SELECT 1 FROM fournisseurs WHERE nom LIKE 'REC %' LIMIT 1")).length) { console.error("Le volet achats est déjà chargé. Pour repartir de zéro : node scripts/seed-recette.mjs --purge, puis relancer les deux scripts."); process.exit(1); }

const C = {};
async function login(cle) {
  const r = await fetch(API + "/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "gmao" }, body: JSON.stringify({ email: cle + DOM, password: MOT_DE_PASSE_TEST }) });
  if (!r.ok) throw new Error(`Connexion ${cle} : ${r.status}`);
  return r.headers.get("set-cookie").split(";")[0];
}
for (const k of ["admin", "pilote", "technicien", "formateur"]) C[k] = await login(k);
async function call(who, method, path, body) {
  const r = await fetch(API + path, { method, headers: { "content-type": "application/json", "x-requested-with": "gmao", cookie: C[who] }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} (${who}) : ${r.status} ${JSON.stringify(j)}`);
  return j;
}
const jour = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const eq = Object.fromEntries((await call("admin", "GET", "/equipements?q=REC-&limit=500")).map((e) => [e.code, e.id]));
const st = Object.fromEntries((await call("admin", "GET", "/stocks?q=REC-&limit=500")).map((s) => [s.reference, s.id]));
for (const k of ["REC-BAT-001", "REC-BAT-002", "REC-PED-001"]) if (!eq[k]) throw new Error("Équipement de recette introuvable : " + k);

// --- fournisseurs
const F = {};
for (const [k, body] of [
  ["clim", { nom: "REC Clim'Oise Services", contact: "Mme Leroy", telephone: "03 44 12 34 56", email: "contact@climoise.example", specialites: "CVC, chaufferie, climatisation", adresse: "12 rue de l'Industrie, 60000 Beauvais" }],
  ["mazak", { nom: "REC Mazak France", contact: "Service après-vente", telephone: "01 60 00 00 00", email: "sav@mazak.example", specialites: "Machines-outils à commande numérique", site_web: "https://www.mazak.example" }],
  ["sandvik", { nom: "REC Sandvik Coromant", telephone: "01 49 00 00 00", email: "commandes@sandvik.example", specialites: "Outils de coupe, plaquettes" }],
  ["habasit", { nom: "REC Habasit", email: "ventes@habasit.example", specialites: "Courroies et convoyeurs" }],
  ["atlas", { nom: "REC Atlas Copco", contact: "M. Vidal", telephone: "03 20 00 00 00", email: "service@atlas.example", specialites: "Compresseurs, air comprimé" }],
]) F[k] = (await call("admin", "POST", "/fournisseurs", body)).id;
await call("admin", "POST", "/fournisseurs", { nom: "REC Ancien prestataire (inactif)", actif: false });

// --- rattachement des fiches existantes
await call("admin", "PUT", "/stocks/" + st["REC-STK-001"], { fournisseur_id: F.sandvik });
await call("admin", "PUT", "/stocks/" + st["REC-STK-002"], { fournisseur_id: F.habasit });
await call("admin", "PUT", "/stocks/" + st["REC-STK-003"], { fournisseur_id: F.clim });
await call("admin", "PUT", "/stocks/" + st["REC-STK-004"], { fournisseur_id: F.atlas });
await call("admin", "PUT", "/equipements/" + eq["REC-PED-001"], { fournisseur_id: F.mazak });
await call("admin", "PUT", "/equipements/" + eq["REC-BAT-001"], { fournisseur_id: F.clim });
await call("admin", "PUT", "/equipements/" + eq["REC-BAT-002"], { fournisseur_id: F.atlas });

// --- contrats (un qui expire dans 25 jours, un expiré, un lointain) et équipements couverts
const ctr = async (body, eqs) => { const c = await call("admin", "POST", "/contrats", body); await call("admin", "POST", `/contrats/${c.id}/equipements`, { ajouter: eqs.map((k) => eq[k]) }); return c.id; };
const cChaud = await ctr({ titre: "REC Maintenance chaudière (visite P2)", reference: "CL-2025-118", fournisseur_id: F.clim, domaine: "batiment", perimetre: "Chaufferie : chaudière gaz et brûleur", periodicite: "annuelle", date_debut: jour(-340), date_fin: jour(25), sla_delai_h: 4, montant_annuel: 2400 }, ["REC-BAT-001"]);
await ctr({ titre: "REC Maintenance compresseur (expiré)", reference: "AC-2024-07", fournisseur_id: F.atlas, domaine: "batiment", periodicite: "semestrielle", date_debut: jour(-375), date_fin: jour(-10), sla_delai_h: 24, montant_annuel: 900 }, ["REC-BAT-002"]);
await ctr({ titre: "REC Mazak Care — tour CN", reference: "MZ-CARE-9", fournisseur_id: F.mazak, domaine: "pedagogique", periodicite: "annuelle", date_debut: jour(-165), date_fin: jour(200), sla_delai_h: 48, montant_annuel: 3600 }, ["REC-PED-001"]);
// La fuite signalée sur la chaudière date de 9 h pour un délai garanti de 4 h : le dépassement apparaît (fiche contrat, tableau de bord, e-mail).
await q("UPDATE interventions SET date_demande = now() - interval '9 hours' WHERE titre LIKE 'Fuite d''eau sous la chaudière%' AND sandbox_id IS NULL");

// --- évaluations
await call("pilote", "POST", `/fournisseurs/${F.clim}/evaluations`, { note: 5, commentaire: "Intervention en moins de 2 h" });
await call("technicien", "POST", `/fournisseurs/${F.clim}/evaluations`, { note: 4, commentaire: "Bon travail, rapport un peu tardif" });
await call("pilote", "POST", `/fournisseurs/${F.mazak}/evaluations`, { note: 3, commentaire: "Délai de livraison des pièces long" });

// --- demandes d'achat à tous les stades (les articles sous le seuil restent à commander : onglet « À commander »)
const da = (who, body) => call(who, "POST", "/achats", body);
await da("technicien", { fournisseur_id: F.clim, domaine: "batiment", objet: "REC Filtres CTA et raccords", date_souhaitee: jour(14), lignes: [{ stock_id: st["REC-STK-003"], quantite: 6 }, { designation: "Raccord laiton 1/2\"", reference: "RL-12", quantite: 10, prix_unitaire: 3.2 }] }); // brouillon
await da("formateur", { fournisseur_id: F.sandvik, domaine: "pedagogique", objet: "REC Plaquettes de tournage pour les TP", soumettre: true, lignes: [{ stock_id: st["REC-STK-001"], quantite: 50 }] }); // à valider (pilote)
const dCmd = (await da("pilote", { fournisseur_id: F.atlas, domaine: "batiment", objet: "REC Huile et kit de maintenance compresseur", lignes: [{ stock_id: st["REC-STK-004"], quantite: 4 }, { designation: "Kit courroie GA11", reference: "AC-KIT-11", quantite: 1, prix_unitaire: 185 }] })).id;
await call("pilote", "POST", `/achats/${dCmd}/statut`, { statut: "validee" });
await call("pilote", "POST", `/achats/${dCmd}/statut`, { statut: "commandee", numero_commande: "BC-REC-0042" }); // commandée : à réceptionner
const dRef = (await da("pilote", { fournisseur_id: F.habasit, domaine: "pedagogique", objet: "REC Courroie spéciale (refusée)", soumettre: true, lignes: [{ designation: "Courroie 3 m sur mesure", quantite: 2, prix_unitaire: 240 }] })).id;
await call("admin", "POST", `/achats/${dRef}/statut`, { statut: "refusee", motif: "Voir si une courroie standard convient" });

console.log("Volet achats chargé : 6 fournisseurs, 3 contrats (1 expiré, 1 bientôt, 1 panne hors délai), 3 évaluations, 4 demandes d'achat (brouillon, à valider, commandée, refusée).");
process.exit(0);
