// GMAO Promeo — API (portable : Request -> Response). Aucune dépendance à un hébergeur.
import { query as q } from "./db.mjs";
import bcrypt from "bcryptjs";
import { indicateurs } from "./indicateurs.mjs";
import { REGISTRE_RGPD, exporterUtilisateur, anonymiserUtilisateur, purgerNotificationsAnciennes } from "./rgpd.mjs";
import { journalAjouter, journalVerifier, nouveauSecret, chiffrer, dechiffrer, verifierTotp, verifierSecondFacteur, genererCodesSecours, uriTotp } from "./securite.mjs";
import { SignJWT, jwtVerify } from "jose";
import { putFile, getFile, removeFiles, purgeOrphans } from "./files.mjs";
import { sendMail, mailConf, mailOk } from "./mail.mjs";

/** Supprime des documents en base ET leurs fichiers. `where` est un fragment SQL interne (jamais une saisie). */
async function deleteDocuments(where, params) {
  const rows = await q(`DELETE FROM documents WHERE ${where} RETURNING id, sur_disque`, params);
  await removeFiles(rows.filter((r) => r.sur_disque).map((r) => r.id));
}
export async function cleanOrphanFiles() { return purgeOrphans((await q("SELECT id FROM documents WHERE sur_disque")).map((r) => r.id)); }

const env = (k) => globalThis.process?.env?.[k];

// Gardes pour les rares valeurs interpolées dans du SQL (identifiants internes, périmètre) : refus net si inattendu.
const N = (v) => { const n = Number(v); if (!Number.isSafeInteger(n)) throw new Error("entier attendu dans une requête"); return n; };
const PERIM = (p) => { if (p !== "batiment" && p !== "pedagogique") throw new Error("périmètre invalide"); return p; };
const secret = () => new TextEncoder().encode(env("JWT_SECRET"));

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

const COOKIE = "marcel_session";
const sessionCookie = (token, maxAge) => `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
const readCookie = (req, name) => {
  const m = (req.headers.get("cookie") || "").split(/;\s*/).find((c) => c.startsWith(name + "="));
  return m ? m.slice(name.length + 1) : null;
};
const NAME = (a) => `NULLIF(TRIM(${a}.nom || ' ' || ${a}.prenom), '')`;

// ---------------------------------------------------------------- Profils
export const ROLES = ["admin", "responsable", "pilote", "technicien", "formateur", "apprenant", "utilisateur", "lecteur", "prestataire"];
// Périmètre imposé par le profil (non modifiable) : la pédagogie et le bâtiment sont étanches
const ROLE_PERIM = { formateur: "pedagogique", apprenant: "pedagogique", technicien: "batiment", responsable: "batiment" };
const STAFF_ROLES = ["technicien", "prestataire", "utilisateur", "lecteur"]; // gérés par le Responsable Opérations
const fixPerim = (u) => { if (u && ROLE_PERIM[u.role]) u.perimetre = ROLE_PERIM[u.role]; return u; };
const BASE_CAPS = {
  admin: ["eq.w", "st.w", "iv.w", "iv.c", "pl.w", "ref.w", "del", "users", "journal", "sandbox", "scenario", "apprenants", "valider", "couts", "ach", "ach.v"],
  responsable: ["eq.w", "st.w", "iv.w", "iv.c", "pl.w", "ref.w", "del", "staff", "couts", "ach", "ach.v"],
  pilote: ["eq.w", "st.w", "iv.w", "iv.c", "pl.w", "ref.w", "couts", "ach", "ach.v"],
  technicien: ["eq.w", "st.w", "iv.w", "iv.c", "pl.w", "ref.w", "ach"],
  formateur: ["eq.w", "st.w", "iv.w", "iv.c", "pl.w", "ref.w", "sandbox", "scenario", "apprenants", "valider", "couts", "ach"],
  apprenant: [],
  utilisateur: ["iv.c"],
  lecteur: ["journal"],
  prestataire: ["iv.own"],
};
const SANDBOX_CAPS = ["eq.w", "st.w", "iv.w", "iv.c", "pl.w", "del"];

// Plan préventif « dû » : échéance calendaire dépassée OU compteur ayant atteint le seuil (alias de la table : p).
const CPT_VAL = "(SELECT c0.valeur FROM compteurs c0 WHERE c0.id=p.compteur_id)";
const DU = `COALESCE(p.prochaine_date <= current_date OR (p.compteur_id IS NOT NULL AND p.prochain_compteur IS NOT NULL AND p.prochain_compteur <= ${CPT_VAL}), false)`;
// « Bientôt » : échéance dans 14 jours, ou compteur à moins de 10 % du seuil de l'échéance.
const BIENTOT = `COALESCE(p.prochaine_date <= current_date + 14 OR (p.compteur_id IS NOT NULL AND p.prochain_compteur IS NOT NULL AND p.prochain_compteur - ${CPT_VAL} <= p.seuil_compteur * 0.1), false)`;

// ---------------------------------------------------------------- Ressources
const RES = {
  equipements: {
    table: "equipements", alias: "e", key: "eq", sb: true,
    select: `SELECT e.*, (SELECT nom FROM sections WHERE id=e.section_id) AS section, (SELECT titre FROM contrats WHERE id=e.contrat_id) AS contrat, (e.fin_garantie IS NOT NULL AND e.fin_garantie >= current_date) AS sous_garantie, c.nom AS categorie, (SELECT code || ' · ' || nom FROM equipements WHERE id=e.parent_id) AS parent, (SELECT count(*)::int FROM equipements x WHERE x.parent_id=e.id) AS nb_sous, l.chemin AS lieu, COALESCE(pl.nom, l.nom) AS site, ${NAME("u")} AS responsable`,
    from: `FROM equipements e LEFT JOIN categories c ON c.id=e.categorie_id LEFT JOIN lieux l ON l.id=e.lieu_id LEFT JOIN lieux pl ON pl.id=l.racine_id LEFT JOIN users u ON u.id=e.responsable_id`,
    fields: { code: "text", nom: "text", domaine: "text", categorie_id: "int", lieu_id: "int", parent_id: "int", marque: "text", modele: "text", numero_serie: "text", date_mise_service: "date", statut: "text", criticite: "text", responsable_id: "int", notes: "text", date_achat: "date", prix_achat: "num", fournisseur: "text", fin_garantie: "date", contrat_maintenance: "text", section_id: "int", lat: "num", lon: "num", contrat_id: "int", fournisseur_id: "int" },
    required: ["nom", "domaine"],
    filters: { domaine: "e.domaine", statut: "e.statut", categorie_id: "e.categorie_id", lieu_id: "e.lieu_id", criticite: "e.criticite", parent_id: "e.parent_id" },
    search: ["e.nom", "e.code", "e.marque", "e.modele", "e.numero_serie"],
    order: "e.domaine, e.code", write: "eq.w", del: "del", domcol: "e.domaine",
  },
  stocks: {
    table: "stocks", alias: "s", key: "st", sb: true,
    select: `SELECT s.*, (s.seuil_alerte > 0 AND s.quantite <= s.seuil_alerte) AS alerte, (SELECT string_agg(z.nom || ' : ' || trim_scale(n.quantite)::text, ' · ' ORDER BY z.nom) FROM stock_niveaux n JOIN zones_stockage z ON z.id=n.zone_id WHERE n.stock_id=s.id AND n.quantite>0) AS repartition`,
    from: `FROM stocks s`,
    fields: { reference: "text", designation: "text", type: "text", domaine: "text", quantite: "num", unite: "text", seuil_alerte: "num", prix_unitaire: "num", emplacement: "text", fournisseur: "text", fournisseur_id: "int", notes: "text" },
    required: ["reference", "designation"],
    filters: { domaine: "s.domaine", type: "s.type" },
    search: ["s.designation", "s.reference", "s.fournisseur", "s.emplacement"],
    order: "s.designation", write: "st.w", del: "del", domcol: "s.domaine",
  },
  interventions: {
    table: "interventions", alias: "i", key: "iv", sb: true,
    select: `SELECT i.*, e.code AS equipement_code, e.nom AS equipement_nom, e.domaine AS domaine, ${NAME("d")} AS demandeur, ${NAME("a")} AS assigne, (i.statut IN ('planifiee','en_cours') AND i.date_prevue < current_date) AS en_retard, EXISTS(SELECT 1 FROM interventions_signatures sg WHERE sg.intervention_id=i.id) AS signee`,
    from: `FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id LEFT JOIN users d ON d.id=i.demandeur_id LEFT JOIN users a ON a.id=i.assigne_id`,
    fields: { titre: "text", description: "text", type: "text", priorite: "text", statut: "text", equipement_id: "int", assigne_id: "int", date_prevue: "date", duree_heures: "num", commentaire_cloture: "text", cout_externe: "num", prestataire: "text", fournisseur_id: "int", heures_apprenants: "num", checklist: "json", lat: "num", lon: "num", precision_m: "int" },
    required: ["titre"],
    filters: { statut: "i.statut", type: "i.type", priorite: "i.priorite", equipement_id: "i.equipement_id", assigne_id: "i.assigne_id", domaine: "e.domaine" },
    search: ["i.titre", "i.description", "e.nom", "e.code"],
    order: "CASE i.statut WHEN 'terminee' THEN 2 WHEN 'annulee' THEN 3 ELSE 1 END, i.date_demande DESC", write: "iv.w", del: "del", domcol: "e.domaine", domNull: "i.equipement_id IS NULL",
  },
  plans: {
    table: "plans_preventifs", alias: "p", key: "pl", sb: true,
    select: `SELECT p.*, e.code AS equipement_code, e.nom AS equipement_nom, e.domaine AS domaine, ${NAME("a")} AS assigne, (p.actif AND ${DU}) AS du, cpt.nom AS compteur_nom, cpt.unite AS compteur_unite, cpt.valeur AS compteur_valeur`,
    from: `FROM plans_preventifs p JOIN equipements e ON e.id=p.equipement_id LEFT JOIN users a ON a.id=p.assigne_id LEFT JOIN compteurs cpt ON cpt.id=p.compteur_id`,
    fields: { titre: "text", description: "text", equipement_id: "int", periodicite_jours: "int", prochaine_date: "date", assigne_id: "int", actif: "bool", reglementaire: "bool", organisme: "text", checklist: "json", compteur_id: "int", seuil_compteur: "num", prochain_compteur: "num" },
    required: ["titre", "equipement_id"],
    filters: { equipement_id: "p.equipement_id", actif: "p.actif", domaine: "e.domaine", reglementaire: "p.reglementaire" },
    search: ["p.titre", "e.nom", "e.code"],
    order: "p.prochaine_date", write: "pl.w", del: "pl.w", domcol: "e.domaine",
  },
  compteurs: {
    table: "compteurs", alias: "k", key: "cp", sb: true,
    select: `SELECT k.*, e.code AS equipement_code, e.nom AS equipement_nom, e.domaine AS domaine, (SELECT count(*)::int FROM plans_preventifs pp WHERE pp.compteur_id=k.id AND pp.actif) AS nb_plans`,
    from: `FROM compteurs k JOIN equipements e ON e.id=k.equipement_id`,
    fields: { equipement_id: "int", nom: "text", unite: "text", actif: "bool", notes: "text" },
    required: ["equipement_id", "nom"],
    filters: { equipement_id: "k.equipement_id", actif: "k.actif", domaine: "e.domaine" },
    search: ["k.nom", "e.nom", "e.code"],
    order: "e.code, k.nom", write: "eq.w", del: "del", domcol: "e.domaine",
  },
  lieux: {
    table: "lieux", alias: "l", key: "ref",
    select: `SELECT l.*, p.nom AS parent, (l.parent_id IS NULL) AS est_site`, from: `FROM lieux l LEFT JOIN lieux p ON p.id=l.parent_id`,
    fields: { nom: "text", domaine: "text", parent_id: "int", notes: "text", lat: "num", lon: "num" }, required: ["nom"],
    filters: { domaine: "l.domaine" }, search: ["l.nom"], order: "l.chemin", write: "ref.w", del: "del", domcol: "l.domaine", domNull: "l.domaine IS NULL",
  },
  fournisseurs: {
    table: "fournisseurs", alias: "f", key: "frn", read: ["eq.w", "st.w", "ach", "journal"],
    select: `SELECT f.*, (SELECT round(avg(ev.note)::numeric,1)::float8 FROM fournisseur_evaluations ev WHERE ev.fournisseur_id=f.id) AS note_moyenne, (SELECT count(*)::int FROM fournisseur_evaluations ev WHERE ev.fournisseur_id=f.id) AS nb_evaluations, (SELECT count(*)::int FROM contrats c WHERE c.fournisseur_id=f.id AND c.actif) AS nb_contrats`,
    from: `FROM fournisseurs f`,
    fields: { nom: "text", contact: "text", email: "text", telephone: "text", adresse: "text", site_web: "text", specialites: "text", notes: "text", actif: "bool" },
    required: ["nom"],
    filters: { actif: "f.actif" },
    search: ["f.nom", "f.specialites", "f.contact"],
    order: "lower(f.nom)", write: "ref.w", del: "del",
  },
  contrats: {
    table: "contrats", alias: "ct", key: "ctr", read: ["ach", "journal"],
    select: `SELECT ct.*, f.nom AS fournisseur, ct.montant_annuel::float8 AS montant_annuel, ct.sla_delai_h::float8 AS sla_delai_h,
      (SELECT count(*)::int FROM equipements e WHERE e.contrat_id=ct.id) AS nb_equipements,
      (ct.date_fin IS NOT NULL AND ct.date_fin < current_date) AS expire, (ct.date_fin - current_date)::int AS jours_restants,
      (CASE WHEN ct.sla_delai_h IS NULL THEN 0 ELSE (SELECT count(*)::int FROM interventions i JOIN equipements e ON e.id=i.equipement_id WHERE e.contrat_id=ct.id AND i.sandbox_id IS NULL AND i.type='curatif' AND i.statut<>'annulee' AND COALESCE(i.date_cloture, now()) > i.date_demande + (ct.sla_delai_h::float8 * interval '1 hour')) END) AS sla_depasses`,
    from: `FROM contrats ct LEFT JOIN fournisseurs f ON f.id=ct.fournisseur_id`,
    fields: { titre: "text", reference: "text", fournisseur_id: "int", domaine: "text", perimetre: "text", periodicite: "text", date_debut: "date", date_fin: "date", sla_delai_h: "num", montant_annuel: "num", actif: "bool", notes: "text" },
    required: ["titre"],
    filters: { actif: "ct.actif", fournisseur_id: "ct.fournisseur_id", domaine: "ct.domaine" },
    search: ["ct.titre", "ct.reference", "f.nom"],
    order: "ct.date_fin NULLS LAST, ct.titre", write: "ref.w", del: "del", domcol: "ct.domaine", domNull: "ct.domaine IS NULL",
  },
  categories: {
    table: "categories", alias: "c", key: "ref",
    select: `SELECT c.*`, from: `FROM categories c`,
    fields: { nom: "text", domaine: "text" }, required: ["nom", "domaine"],
    filters: { domaine: "c.domaine" }, search: ["c.nom"], order: "c.domaine, c.nom", write: "ref.w", del: "del", domcol: "c.domaine",
  },
};

// ---------------------------------------------------------------- Contexte & périmètre
const sbw = (alias, sb) => (sb ? `${alias}.sandbox_id=${N(sb)}` : `${alias}.sandbox_id IS NULL`);

/** Fragments WHERE (sandbox + périmètre + restrictions prestataire) pour une ressource. */
function scopeOf(ctx, a) {
  const d = RES[a];
  const out = [];
  if (d.sb) out.push(sbw(d.alias, ctx.sb));
  const per = ctx.me.perimetre;
  if (per !== "tous" && d.domcol) out.push(d.domNull ? `(${d.domcol}='${PERIM(per)}' OR ${d.domNull})` : `${d.domcol}='${PERIM(per)}'`);
  if (ctx.me.role === "prestataire") {
    if (a === "interventions") out.push(`i.assigne_id=${N(ctx.me.id)}`);
    else if (a === "equipements") out.push(`e.id IN (SELECT equipement_id FROM interventions WHERE assigne_id=${N(ctx.me.id)} AND equipement_id IS NOT NULL)`);
    else out.push("FALSE");
  }
  return out;
}
const whereOf = (ctx, a, extra = []) => {
  const w = [...scopeOf(ctx, a), ...extra];
  return w.length ? "WHERE " + w.join(" AND ") : "";
};

async function getOne(ctx, a, id) {
  const d = RES[a];
  const rows = await q(`${d.select} ${d.from} ${whereOf(ctx, a, [`${d.alias}.id=$1`])}`, [id]);
  return rows[0] || null;
}
const has = (ctx, cap) => ctx.caps.includes(cap);
const need = (ctx, ...caps) => { if (!caps.some((c) => has(ctx, c))) fail(403, "Droits insuffisants pour cette action"); };
const idOf = (s) => { const n = parseInt(s || "", 10); return Number.isNaN(n) ? fail(400, "Identifiant invalide") : n; };
const strongPw = (p) => { if (typeof p !== "string" || p.length < 10) fail(400, "Mot de passe : 10 caractères minimum"); return p; };
const checkDomain = (ctx, dom) => { if (dom && ctx.me.perimetre !== "tous" && dom !== ctx.me.perimetre) fail(403, "Hors de votre périmètre"); };

async function log(ctx, action, entite, entiteId, detail) {
  await journalAjouter({ userId: ctx.me?.id ?? null, acteur: ctx.me?.email ?? null, action, entite, entiteId, detail: ((detail ?? "") + (ctx.valideur ? ` [validé par ${ctx.valideur}]` : "")) || null, sandboxId: ctx.sb ?? null });
}

function coerce(def, body, partial, only) {
  const cols = [], vals = [];
  for (const [f, t] of Object.entries(def.fields)) {
    // Champ absent ou `undefined` (corps reconstruit côté serveur) : on laisse la valeur par défaut de la base.
    if (!(f in body) || body[f] === undefined || (only && !only.includes(f))) continue;
    let v = body[f];
    if (v === "" || v === undefined) v = null;
    if (v !== null) {
      if (t === "int") { v = parseInt(v, 10); if (Number.isNaN(v)) fail(400, `Valeur invalide : ${f}`); }
      else if (t === "num") { v = Number(String(v).replace(",", ".")); if (!Number.isFinite(v)) fail(400, `Valeur invalide : ${f}`); }
      else if (t === "bool") v = v === true || v === "true";
      else if (t === "json") {
        let arr = v; if (typeof arr === "string") { try { arr = JSON.parse(arr); } catch { arr = String(arr).split("\n"); } }
        if (!Array.isArray(arr)) fail(400, `Valeur invalide : ${f}`);
        arr = arr.slice(0, 60).map((x) => (typeof x === "string" ? { t: x, ok: false } : { t: String(x?.t ?? ""), ok: !!x?.ok })).map((x) => ({ t: x.t.trim().slice(0, 200), ok: x.ok })).filter((x) => x.t);
        v = arr.length ? JSON.stringify(arr) : null;
      }
      else if (t === "date") { if (!/^\d{4}-\d{2}-\d{2}/.test(String(v))) fail(400, `Date invalide : ${f}`); v = String(v).slice(0, 10); }
      else { v = String(v).trim(); if (v === "") v = null; }
    }
    cols.push(f); vals.push(v);
  }
  for (const r of def.required) {
    const i = cols.indexOf(r);
    if (partial ? i >= 0 && vals[i] === null : i < 0 || vals[i] === null) fail(400, `Champ obligatoire : ${r}`);
  }
  return { cols, vals };
}

// ---------------------------------------------------------------- Sessions
async function issueSession(userId, role) {
  const token = await new SignJWT({ role }).setProtectedHeader({ alg: "HS256" }).setSubject(String(userId)).setIssuedAt().setExpirationTime("8h").sign(secret());
  return sessionCookie(token, 8 * 3600);
}
const USER_COLS = "id,email,nom,prenom,role,actif,must_change_password,perimetre,sandbox_id,expire_le,mfa_actif";

async function authenticate(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    const rows = await q(`SELECT ${USER_COLS} FROM users WHERE id=$1 AND actif AND (expire_le IS NULL OR expire_le >= current_date)`, [Number(payload.sub)]);
    return fixPerim(rows[0]) || null;
  } catch { return null; }
}

async function sandboxCtx(req, me) {
  let sb = null;
  let propose = false;
  if (me.role === "apprenant") {
    if (me.sandbox_id) sb = me.sandbox_id;
    else propose = true; // production, modifications soumises à validation
  } else {
    const h = parseInt(req.headers.get("x-sandbox") || "", 10);
    if (h) {
      if (!["admin", "formateur"].includes(me.role)) fail(403, "Bac à sable non autorisé");
      sb = h;
    }
  }
  let sandbox = null;
  if (sb) {
    sandbox = (await q("SELECT s.id,s.nom,s.description,s.formateur_id,s.actif,sc.consignes FROM sandboxes s LEFT JOIN scenarios sc ON sc.id=s.scenario_id WHERE s.id=$1", [sb]))[0];
    if (!sandbox || !sandbox.actif) fail(403, "Bac à sable introuvable ou désactivé");
    if (me.role === "formateur" && sandbox.formateur_id !== me.id) fail(403, "Ce bac à sable n'est pas le vôtre");
  }
  const caps = [...BASE_CAPS[me.role]];
  if (sb || propose) for (const c of SANDBOX_CAPS) if (!caps.includes(c)) caps.push(c);
  return { me, sb, sandbox, caps, propose };
}


// ---------------------------------------------------------------- Coûts
const tauxDefaut = async () => { const r = (await q("SELECT valeur FROM parametres WHERE cle='taux_horaire_defaut'"))[0]; const n = Number(r?.valeur); return Number.isFinite(n) ? n : 45; };
/** Une ligne par intervention (hors annulées) avec coût pièces / main-d'œuvre / sous-traitance. */
async function coutRows(where) {
  return q(`SELECT i.id, i.titre, i.type, i.statut, COALESCE(i.date_cloture, i.date_demande) AS d, i.date_demande, i.date_cloture,
      COALESCE(i.duree_heures,0)::float8 AS h, COALESCE(i.heures_apprenants,0)::float8 AS ha, i.prestataire,
      e.id AS eid, e.code, e.nom AS enom, e.prix_achat::float8 AS prix_achat, e.categorie_id, COALESCE(c.nom,'Sans catégorie') AS categorie, COALESCE(e.domaine,'—') AS domaine, e.section_id, COALESCE(sec.nom,'Sans section') AS section,
      COALESCE(pl.id,l.id,0) AS site_id, COALESCE(pl.nom,l.nom,'Sans site') AS site, COALESCE(CASE WHEN l.parent_id IS NULL THEN NULL ELSE l.id END,0) AS espace_id, COALESCE(CASE WHEN l.parent_id IS NULL THEN NULL ELSE l.nom END,'Espace non précisé') AS espace,
      (COALESCE(i.duree_heures,0) * COALESCE(i.taux_horaire, sec.taux_horaire, $1::numeric))::float8 AS mo,
      COALESCE(i.cout_externe,0)::float8 AS ext,
      COALESCE((SELECT sum(-m.delta * COALESCE(st.prix_unitaire,0)) FROM mouvements_stock m JOIN stocks st ON st.id=m.stock_id WHERE m.intervention_id=i.id AND m.delta<0),0)::float8 AS pieces
    FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id LEFT JOIN categories c ON c.id=e.categorie_id LEFT JOIN sections sec ON sec.id=e.section_id
    LEFT JOIN lieux l ON l.id=e.lieu_id LEFT JOIN lieux pl ON pl.id=l.racine_id ${where ? where + " AND" : "WHERE"} i.statut<>'annulee' ORDER BY d LIMIT 50000`, [await tauxDefaut()]);
}
// Cache court (30 s) des lignes de coûts : le calcul porte sur toutes les interventions et bloque le serveur. Vidé à chaque écriture.
const coutCache = new Map();
async function coutRowsCache(where) {
  const k = where || "";
  const hit = coutCache.get(k);
  if (hit && Date.now() - hit.t < 30_000) return hit.rows;
  const rows = await coutRows(where);
  if (coutCache.size > 50) coutCache.clear();
  coutCache.set(k, { t: Date.now(), rows });
  return rows;
}
const r2 = (n) => Math.round(n * 100) / 100;
function agregerCouts(rows, annee, budgets = []) {
  const yr = rows.filter((r) => new Date(r.d).getFullYear() === annee);
  const sum = (arr) => arr.reduce((t, r) => ({ pieces: t.pieces + r.pieces, mo: t.mo + r.mo, ext: t.ext + r.ext, heures: t.heures + r.h, heures_apprenants: t.heures_apprenants + r.ha, interventions: t.interventions + 1 }), { pieces: 0, mo: 0, ext: 0, heures: 0, heures_apprenants: 0, interventions: 0 });
  const fin = (o) => ({ ...o, pieces: r2(o.pieces), mo: r2(o.mo), ext: r2(o.ext), heures: r2(o.heures), heures_apprenants: r2(o.heures_apprenants), total: r2(o.pieces + o.mo + o.ext) });
  const group = (arr, kf, lf, idf) => { const m = new Map(); for (const r of arr) { const k = kf(r); if (!m.has(k)) m.set(k, { id: idf ? idf(r) : null, label: lf(r), rows: [] }); m.get(k).rows.push(r); } return [...m.values()].map((g) => ({ id: g.id, label: g.label, ...fin(sum(g.rows)) })).sort((x, y) => y.total - x.total || String(x.label).localeCompare(String(y.label), "fr")); };
  const mensuel = Array.from({ length: 12 }, (_, i) => fin(sum(yr.filter((r) => new Date(r.d).getMonth() === i))));
  const mois = mensuel.map((m, i) => ({ mois: i + 1, ...m }));
  const now = Date.now(), y0 = new Date(annee, 0, 1).getTime(), y1 = Math.min(now, new Date(annee + 1, 0, 1).getTime()), periodH = Math.max(1, (y1 - y0) / 3600000);
  const eqs = new Map();
  for (const r of rows) { if (!r.eid) continue; const e = eqs.get(r.eid) || { id: r.eid, code: r.code, nom: r.enom, site: r.site, prix_achat: r.prix_achat, cout_total: 0, cout_annee: 0, pannes: 0, immo_h: 0 }; e.cout_total += r.pieces + r.mo + r.ext;
    if (new Date(r.d).getFullYear() === annee) { e.cout_annee += r.pieces + r.mo + r.ext; if (r.type === "curatif") { e.pannes++; const a0 = Math.max(y0, new Date(r.date_demande).getTime()), a1 = Math.min(y1, r.date_cloture ? new Date(r.date_cloture).getTime() : now); e.immo_h += Math.max(0, (a1 - a0) / 3600000); } }
    eqs.set(r.eid, e); }
  const equipements = [...eqs.values()].filter((e) => e.cout_annee > 0 || e.pannes > 0).map((e) => ({ id: e.id, code: e.code, nom: e.nom, site: e.site, prix_achat: e.prix_achat, cout_annee: r2(e.cout_annee), cout_total: r2(e.cout_total), ratio: e.prix_achat ? Math.round((e.cout_total / e.prix_achat) * 100) : null, pannes: e.pannes, immo_h: Math.round(e.immo_h), dispo: e.pannes ? Math.max(0, Math.round((1 - Math.min(1, e.immo_h / periodH)) * 1000) / 10) : null })).sort((x, y) => y.cout_annee - x.cout_annee).slice(0, 15);
  const bud = budgets.filter((b) => b.annee === annee).map((b) => { const real = sum(yr.filter((r) => (b.site_id == null || r.site_id === b.site_id) && (b.section_id == null || r.section_id === b.section_id))); const realise = r2(real.pieces + real.mo + real.ext); const montant = Number(b.montant); return { ...b, montant, realise, pct: montant ? Math.round((realise / montant) * 100) : null }; });
  return { annee, total: fin(sum(yr)), par_site: group(yr, (r) => r.site_id, (r) => r.site, (r) => r.site_id), par_espace: group(yr, (r) => r.site_id + "/" + r.espace_id, (r) => `${r.site} › ${r.espace}`), par_section: group(yr, (r) => r.section_id || 0, (r) => r.section, (r) => r.section_id), par_categorie: group(yr, (r) => r.categorie_id || 0, (r) => r.categorie), par_domaine: group(yr, (r) => r.domaine, (r) => (r.domaine === "batiment" ? "Bâtiment" : r.domaine === "pedagogique" ? "Pédagogique" : "Autre")), par_type: group(yr, (r) => r.type, (r) => ({ curatif: "Curatif", preventif: "Préventif", amelioration: "Amélioration" })[r.type] || r.type), mensuel: mois, equipements, budgets: bud };
}
const csvCell = (v) => { if (v === null || v === undefined) return ""; if (v instanceof Date) v = v.toISOString().slice(0, 10); let t = String(v); if (typeof v === "string" && /^[=+\-@\t\r]/.test(t) && !/^-?\d+([.,]\d+)?$/.test(t)) t = "'" + t; return /[";\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
const toCsv = (rows, cols) => "﻿" + [cols.map((c2) => csvCell(c2[1])).join(";"), ...rows.map((r) => cols.map((c2) => csvCell(typeof c2[0] === "function" ? c2[0](r) : r[c2[0]])).join(";"))].join("\r\n");
const closeFix = "UPDATE interventions SET date_cloture = CASE WHEN statut='terminee' THEN COALESCE(date_cloture, now()) ELSE NULL END WHERE id=$1";
async function figerTaux(id) {
  await q("UPDATE interventions i SET taux_horaire = COALESCE((SELECT sc.taux_horaire FROM equipements e JOIN sections sc ON sc.id=e.section_id WHERE e.id=i.equipement_id), $2::numeric) WHERE i.id=$1 AND i.statut='terminee' AND i.taux_horaire IS NULL", [id, await tauxDefaut()]);
}

// ---------------------------------------------------------------- Préventif
async function genererPlan(planId, userId) {
  const p = (await q("SELECT *, (prochaine_date <= current_date) AS par_date FROM plans_preventifs WHERE id=$1 AND actif", [planId]))[0];
  if (!p) return null;
  const cpt = p.compteur_id ? (await q("SELECT nom, unite, valeur FROM compteurs WHERE id=$1", [p.compteur_id]))[0] : null;
  const parCompteur = !!(cpt && p.prochain_compteur !== null && Number(p.prochain_compteur) <= Number(cpt.valeur));
  const parDate = p.par_date === true;
  // « réservation » atomique : évite les doublons si deux requêtes génèrent en même temps.
  // Les deux échéances (calendrier et compteur) repartent d'aujourd'hui / de la valeur actuelle du compteur.
  const claim = await q(
    `UPDATE plans_preventifs SET
       prochaine_date = CASE WHEN periodicite_jours IS NULL THEN NULL ELSE GREATEST(COALESCE(prochaine_date, current_date), current_date) + periodicite_jours END,
       prochain_compteur = CASE WHEN compteur_id IS NULL OR seuil_compteur IS NULL THEN NULL ELSE GREATEST(COALESCE(prochain_compteur, $3::numeric), $3::numeric) + seuil_compteur END
     WHERE id=$1 AND prochaine_date IS NOT DISTINCT FROM $2::date AND prochain_compteur IS NOT DISTINCT FROM $4::numeric RETURNING id`,
    [p.id, p.prochaine_date, cpt ? cpt.valeur : 0, p.prochain_compteur]);
  if (!claim.length) return null;
  let desc = p.description;
  if (parCompteur && !parDate) desc = [`Déclenché par le compteur « ${cpt.nom} » : ${Number(cpt.valeur)} ${cpt.unite} (seuil ${Number(p.prochain_compteur)} ${cpt.unite}).`, p.description].filter(Boolean).join("\n\n");
  const rows = await q(
    `INSERT INTO interventions (titre, description, type, priorite, statut, equipement_id, demandeur_id, assigne_id, date_prevue, plan_id, sandbox_id, checklist)
     VALUES ($1,$2,'preventif','normale','planifiee',$3,$4,$5,COALESCE($6::date, current_date),$7,$8,$9) RETURNING id`,
    [p.titre, desc, p.equipement_id, userId, p.assigne_id, parCompteur && !parDate ? null : p.prochaine_date, p.id, p.sandbox_id, Array.isArray(p.checklist) && p.checklist.length ? JSON.stringify(p.checklist.map((x) => ({ t: x.t, ok: false }))) : null]);
  return rows[0].id;
}
/** Valide les déclencheurs d'un plan (calendrier et/ou compteur) et calcule le prochain seuil. `cur` : ligne existante (modification) ou null. */
async function preparerPlan(ctx, cols, vals, cur) {
  const has2 = (f) => cols.includes(f);
  const get = (f) => (has2(f) ? vals[cols.indexOf(f)] : cur ? cur[f] : null);
  const set = (f, v) => { const i = cols.indexOf(f); if (i >= 0) vals[i] = v; else { cols.push(f); vals.push(v); } };
  const nul = (v) => v === null || v === undefined;
  const per = get("periodicite_jours"), date = get("prochaine_date"), cid = get("compteur_id"), seuil = get("seuil_compteur");
  if (!nul(per) && Number(per) <= 0) fail(400, "La périodicité doit être d'au moins 1 jour");
  if (nul(per) !== nul(date)) fail(400, "Périodicité et prochaine échéance vont ensemble (laissez les deux vides pour un plan basé uniquement sur un compteur)");
  if (!nul(seuil) && !(Number(seuil) > 0)) fail(400, "Le seuil du compteur doit être supérieur à 0");
  if (nul(cid) !== nul(seuil)) fail(400, "Compteur et seuil vont ensemble : choisissez les deux, ou aucun");
  if (nul(per) && nul(cid)) fail(400, "Indiquez une périodicité en jours et/ou un compteur avec son seuil");
  if (get("reglementaire") && nul(per)) fail(400, "Un contrôle réglementaire doit avoir une périodicité en jours (échéance légale)");
  if (nul(cid)) { set("compteur_id", null); set("seuil_compteur", null); set("prochain_compteur", null); return; }
  const k = await getOne(ctx, "compteurs", Number(cid));
  if (!k) fail(400, "Compteur introuvable");
  if (Number(k.equipement_id) !== Number(get("equipement_id"))) fail(400, "Ce compteur n'appartient pas à l'équipement du plan");
  const prochain = get("prochain_compteur");
  const explicite = has2("prochain_compteur") && !nul(prochain) && (!cur || Number(prochain) !== Number(cur.prochain_compteur));
  const change = !cur || Number(cid) !== Number(cur.compteur_id) || Number(seuil) !== Number(cur.seuil_compteur);
  if (explicite) { if (!(Number(prochain) >= 0)) fail(400, "Prochain seuil invalide"); set("prochain_compteur", Number(prochain)); }
  else if (change || nul(prochain)) set("prochain_compteur", Number(k.valeur) + Number(seuil));
}
/** Nom de compteur unique par équipement ; unité par défaut « h ». */
/** Position GPS : latitude et longitude vont ensemble, dans les bornes, arrondies à 6 décimales (~10 cm) ; précision effacée si pas de position. */
function checkGeo(cols, vals) {
  const i = cols.indexOf("lat"), j = cols.indexOf("lon"), k = cols.indexOf("precision_m");
  if (i < 0 && j < 0) { if (k >= 0) { cols.splice(k, 1); vals.splice(k, 1); } return; }
  if (i < 0 || j < 0) fail(400, "La latitude et la longitude vont ensemble");
  const la = vals[i], lo = vals[j];
  if ((la === null) !== (lo === null)) fail(400, "La latitude et la longitude vont ensemble");
  if (la !== null) {
    if (la < -90 || la > 90) fail(400, "Latitude invalide (entre −90 et 90)");
    if (lo < -180 || lo > 180) fail(400, "Longitude invalide (entre −180 et 180)");
    vals[i] = Math.round(la * 1e6) / 1e6; vals[j] = Math.round(lo * 1e6) / 1e6;
  }
  if (k >= 0 && (la === null || vals[k] === null)) vals[k] = null;
  if (k >= 0 && vals[k] !== null && vals[k] < 0) fail(400, "Précision invalide");
}
async function preparerCompteur(ctx, cols, vals, cur) {
  const get = (f) => (cols.includes(f) ? vals[cols.indexOf(f)] : cur ? cur[f] : null);
  if (!cur && !cols.includes("unite")) { cols.push("unite"); vals.push("h"); }
  const iu = cols.indexOf("unite"); if (iu >= 0 && vals[iu] === null) vals[iu] = "h";
  if (cur && cols.includes("equipement_id") && Number(get("equipement_id")) !== Number(cur.equipement_id)) fail(400, "Un compteur ne peut pas changer d'équipement");
  const dup = await q("SELECT 1 FROM compteurs WHERE equipement_id=$1 AND lower(nom)=lower($2) AND sandbox_id IS NOT DISTINCT FROM $3 AND id<>$4", [get("equipement_id"), get("nom"), ctx.sb || null, cur ? cur.id : 0]);
  if (dup.length) fail(409, "Cet équipement a déjà un compteur de ce nom");
}
/** Génération quotidienne automatique (production), déclenchée à l'ouverture du tableau de bord. */
async function autoGenerer() {
  const dus = await q(`SELECT p.id FROM plans_preventifs p WHERE p.actif AND p.sandbox_id IS NULL AND ${DU}`);
  let n = 0;
  for (const d of dus) if (await genererPlan(d.id, null)) n++;
  await reporterPreventifs().catch(() => {});
  return n;
}
/** Report automatique : un préventif planifié dont la date est atteinte alors que l'équipement est en panne (ou a une intervention curative ouverte)
 *  est décalé de REPORT_PREVENTIF_JOURS jours (7 par défaut), au plus REPORT_PREVENTIF_MAX fois (3 par défaut). Chaque report est commenté et journalisé.
 *  Les contrôles réglementaires ne sont jamais reportés (échéance légale). REPORT_PREVENTIF=0 désactive la fonction. */
export async function reporterPreventifs() {
  if (process.env.REPORT_PREVENTIF === "0") return 0;
  const jours = Math.min(60, Math.max(1, parseInt(process.env.REPORT_PREVENTIF_JOURS || "7", 10) || 7));
  const max = Math.min(10, Math.max(1, parseInt(process.env.REPORT_PREVENTIF_MAX || "3", 10) || 3));
  const rows = await q(`SELECT i.id, i.date_prevue, i.report_nb, e.code, e.nom AS enom FROM interventions i JOIN equipements e ON e.id=i.equipement_id LEFT JOIN plans_preventifs p ON p.id=i.plan_id
    WHERE i.sandbox_id IS NULL AND i.type='preventif' AND i.statut='planifiee' AND i.date_prevue <= current_date AND COALESCE(p.reglementaire,false)=false
      AND (e.statut='en_panne' OR EXISTS (SELECT 1 FROM interventions c WHERE c.equipement_id=i.equipement_id AND c.id<>i.id AND c.type='curatif' AND c.sandbox_id IS NULL AND c.statut IN ('demandee','planifiee','en_cours','attente_pieces')))
    ORDER BY i.id LIMIT 200`);
  let n = 0;
  for (const r of rows) {
    if (r.report_nb >= max) continue;
    const u = await q(`UPDATE interventions SET date_prevue_initiale = COALESCE(date_prevue_initiale, date_prevue), date_prevue = current_date + $2::int, report_nb = report_nb + 1
      WHERE id=$1 AND statut='planifiee' AND date_prevue <= current_date AND report_nb < $3 RETURNING date_prevue, report_nb`, [r.id, jours, max]);
    if (!u.length) continue;
    n++;
    const msg = `Report automatique n°${u[0].report_nb}/${max} : ${r.code} est indisponible (panne ou intervention curative en cours). Nouvelle date prévue : ${fmtD(u[0].date_prevue)}.${u[0].report_nb >= max ? " Limite de reports atteinte : l'intervention sera relancée si elle dépasse encore sa date." : ""}`;
    await q("INSERT INTO intervention_commentaires (intervention_id, user_id, texte) VALUES ($1,NULL,$2)", [r.id, msg]);
    await log({ me: null, sb: null }, "report_auto", "interventions", r.id, `préventif reporté au ${fmtD(u[0].date_prevue)} (${r.code} indisponible)`);
  }
  return n;
}

// ---------------------------------------------------------------- Scénarios / bacs à sable
const lim = (a) => (Array.isArray(a) ? a.slice(0, 500) : []);
const s = (v) => (v === undefined || v === null || v === "" ? null : String(v));
async function deployContenu(sbId, c) {
  c = c || {};
  const map = {};
  const catCache = {}, lieuCache = {};
  const lookup = async (cache, table, nom, dom) => {
    if (!nom) return null;
    const k = dom + "|" + nom;
    if (!(k in cache)) cache[k] = (await q(table === "lieux" ? "SELECT id FROM lieux WHERE lower(nom)=lower($1) ORDER BY parent_id NULLS LAST LIMIT 1" : "SELECT id FROM categories WHERE nom=$1 AND domaine=$2 LIMIT 1", table === "lieux" ? [nom] : [nom, dom]))[0]?.id ?? null;
    return cache[k];
  };
  for (const e of lim(c.equipements)) {
    if (!e.nom || !["pedagogique", "batiment"].includes(e.domaine)) fail(400, "Scénario invalide : équipement sans nom ou domaine");
    const nid = Number((await q("SELECT nextval(pg_get_serial_sequence('equipements','id')) AS id"))[0].id);
    const code = s(e.code) || `${e.domaine === "batiment" ? "BAT" : "PED"}-${String(nid).padStart(4, "0")}`;
    await q(`INSERT INTO equipements (id,code,nom,domaine,categorie_id,lieu_id,marque,modele,numero_serie,statut,criticite,notes,sandbox_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [nid, code, e.nom, e.domaine, await lookup(catCache, "categories", e.categorie, e.domaine), await lookup(lieuCache, "lieux", e.lieu, e.domaine),
        s(e.marque), s(e.modele), s(e.numero_serie), e.statut || "en_service", e.criticite || "normale", s(e.notes), sbId]);
    map[e.ref || e.nom] = nid;
  }
  for (const st of lim(c.stocks)) {
    if (!st.reference || !st.designation) fail(400, "Scénario invalide : stock sans référence ou désignation");
    const nst = await q(`INSERT INTO stocks (reference,designation,type,domaine,quantite,unite,seuil_alerte,emplacement,fournisseur,notes,sandbox_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [st.reference, st.designation, st.type || "piece", st.domaine || "pedagogique", Number(st.quantite) || 0, st.unite || "u", Number(st.seuil_alerte) || 0, s(st.emplacement), s(st.fournisseur), s(st.notes), sbId]);
    if ((Number(st.quantite) || 0) > 0) {
      const zr = st.zone ? await q("SELECT id FROM zones_stockage WHERE nom=$1", [String(st.zone)]) : [];
      await q("INSERT INTO stock_niveaux (stock_id, zone_id, quantite) VALUES ($1,$2,$3)", [nst[0].id, zr.length ? zr[0].id : await zoneDefaut(), Number(st.quantite)]);
    }
  }
  for (const iv of lim(c.interventions)) {
    if (!iv.titre) fail(400, "Scénario invalide : intervention sans titre");
    await q(`INSERT INTO interventions (titre,description,type,priorite,statut,equipement_id,date_prevue,sandbox_id)
      VALUES ($1,$2,$3,$4,$5,$6,CASE WHEN $7::int IS NULL THEN NULL ELSE current_date + $7::int END,$8)`,
      [iv.titre, s(iv.description), iv.type || "curatif", iv.priorite || "normale", iv.statut || "demandee", map[iv.equipement] ?? null, Number.isFinite(Number(iv.date_prevue_jours)) && iv.date_prevue_jours !== null && iv.date_prevue_jours !== undefined ? Math.trunc(Number(iv.date_prevue_jours)) : null, sbId]);
  }
  const cptMap = {};
  for (const k of lim(c.compteurs)) {
    const eq = map[k.equipement];
    if (!k.nom || !eq) fail(400, "Scénario invalide : compteur incomplet (nom, équipement)");
    const r = await q("INSERT INTO compteurs (equipement_id,nom,unite,valeur,derniere_date,sandbox_id) VALUES ($1,$2,$3,$4,current_date,$5) RETURNING id", [eq, String(k.nom).slice(0, 80), s(k.unite) || "h", Math.max(0, Number(k.valeur) || 0), sbId]);
    cptMap[`${k.equipement}|${k.nom}`] = r[0].id;
  }
  for (const p of lim(c.plans)) {
    const eq = map[p.equipement];
    const cal = Number(p.periodicite_jours) > 0, seuil = Number(p.seuil_compteur) > 0;
    const cid = seuil ? cptMap[`${p.equipement}|${p.compteur}`] : null;
    if (!p.titre || !eq || (!cal && !(seuil && cid))) fail(400, "Scénario invalide : plan incomplet (titre, équipement, périodicité ou compteur)");
    const cv = cid ? Number((await q("SELECT valeur FROM compteurs WHERE id=$1", [cid]))[0].valeur) : null;
    await q(`INSERT INTO plans_preventifs (titre,description,equipement_id,periodicite_jours,prochaine_date,compteur_id,seuil_compteur,prochain_compteur,sandbox_id)
      VALUES ($1,$2,$3,$4,CASE WHEN $4::int IS NULL THEN NULL ELSE current_date + $5::int END,$6,$7,$8,$9)`,
    [p.titre, s(p.description), eq, cal ? Math.trunc(Number(p.periodicite_jours)) : null, Math.trunc(Number(p.prochaine_date_jours)) || 0, cid, cid ? Number(p.seuil_compteur) : null, cid ? cv + Number(p.seuil_compteur) + (Number(p.prochain_compteur_delta) || 0) : null, sbId]);
  }
}
async function cloneProduction(sbId, perimetre) {
  const dom = perimetre !== "tous" ? ` AND domaine='${perimetre}'` : "";
  await q(`INSERT INTO equipements (code,nom,domaine,categorie_id,lieu_id,marque,modele,numero_serie,date_mise_service,statut,criticite,notes,sandbox_id)
    SELECT code,nom,domaine,categorie_id,lieu_id,marque,modele,numero_serie,date_mise_service,statut,criticite,notes,$1 FROM equipements WHERE sandbox_id IS NULL${dom}`, [sbId]);
  await q(`UPDATE equipements ne SET parent_id = np.id FROM equipements oe JOIN equipements op ON op.id = oe.parent_id JOIN equipements np ON np.code = op.code AND np.sandbox_id = $1
    WHERE ne.sandbox_id = $1 AND oe.sandbox_id IS NULL AND oe.code = ne.code AND oe.parent_id IS NOT NULL`, [sbId]);
  await q(`INSERT INTO stocks (reference,designation,type,domaine,quantite,unite,seuil_alerte,prix_unitaire,emplacement,fournisseur,notes,sandbox_id)
    SELECT reference,designation,type,domaine,quantite,unite,seuil_alerte,prix_unitaire,emplacement,fournisseur,notes,$1 FROM stocks WHERE sandbox_id IS NULL${dom}`, [sbId]);
  await q(`INSERT INTO stock_niveaux (stock_id, zone_id, quantite) SELECT ns.id, n.zone_id, n.quantite FROM stock_niveaux n
    JOIN stocks os ON os.id=n.stock_id AND os.sandbox_id IS NULL${dom.replace("domaine", "os.domaine")}
    JOIN stocks ns ON ns.reference=os.reference AND ns.sandbox_id=$1`, [sbId]);
  await q(`INSERT INTO compteurs (equipement_id,nom,unite,valeur,derniere_date,actif,notes,sandbox_id)
    SELECT ne.id,k.nom,k.unite,k.valeur,k.derniere_date,k.actif,k.notes,$1 FROM compteurs k
    JOIN equipements oe ON oe.id=k.equipement_id JOIN equipements ne ON ne.code=oe.code AND ne.sandbox_id=$1 WHERE k.sandbox_id IS NULL`, [sbId]);
  await q(`INSERT INTO plans_preventifs (titre,description,equipement_id,periodicite_jours,prochaine_date,actif,compteur_id,seuil_compteur,prochain_compteur,sandbox_id)
    SELECT p.titre,p.description,ne.id,p.periodicite_jours,p.prochaine_date,p.actif,nk.id,p.seuil_compteur,p.prochain_compteur,$1 FROM plans_preventifs p
    JOIN equipements oe ON oe.id=p.equipement_id JOIN equipements ne ON ne.code=oe.code AND ne.sandbox_id=$1
    LEFT JOIN compteurs ok ON ok.id=p.compteur_id LEFT JOIN compteurs nk ON nk.equipement_id=ne.id AND nk.sandbox_id=$1 AND nk.nom=ok.nom
    WHERE p.sandbox_id IS NULL`, [sbId]);
}
async function fillSandbox(sb, perimetre) {
  if (sb.scenario_id) {
    const sc = (await q("SELECT contenu FROM scenarios WHERE id=$1", [sb.scenario_id]))[0];
    if (sc) await deployContenu(sb.id, sc.contenu);
  }
  if (sb.cloner) await cloneProduction(sb.id, perimetre);
}
async function wipeSandbox(id) {
  await deleteDocuments("sandbox_id=$1", [id]);
  for (const t of ["interventions", "plans_preventifs", "compteurs", "stocks", "equipements"]) await q(`DELETE FROM ${t} WHERE sandbox_id=$1`, [id]);
}
async function mySandbox(ctx, id) {
  const sb = (await q("SELECT * FROM sandboxes WHERE id=$1", [id]))[0];
  if (!sb || (ctx.me.role !== "admin" && sb.formateur_id !== ctx.me.id)) fail(404, "Bac à sable introuvable");
  return sb;
}

// ---------------------------------------------------------------- Stocks par zone
async function zoneDefaut() { return (await q("SELECT id FROM zones_stockage WHERE par_defaut LIMIT 1"))[0].id; }
async function resolveZone(stockId, zoneId, delta) {
  if (zoneId !== undefined && zoneId !== null && zoneId !== "") {
    const id = idOf(String(zoneId));
    if (!(await q("SELECT 1 FROM zones_stockage WHERE id=$1 AND actif", [id])).length) fail(404, "Zone de stockage introuvable");
    return id;
  }
  const n = await q("SELECT zone_id FROM stock_niveaux WHERE stock_id=$1 AND quantite>0", [stockId]);
  if (n.length === 0) { if (delta > 0) return await zoneDefaut(); fail(409, "Stock insuffisant"); }
  if (n.length === 1) return n[0].zone_id;
  fail(400, "Cet article est stocké dans plusieurs zones : précisez la zone");
}
async function moveStock(ctx, stockId, zoneId, delta, motif, interventionId = null) {
  const z = await resolveZone(stockId, zoneId, delta);
  const ok = delta > 0
    ? await q("INSERT INTO stock_niveaux (stock_id, zone_id, quantite) VALUES ($1,$2,$3) ON CONFLICT (stock_id, zone_id) DO UPDATE SET quantite = stock_niveaux.quantite + $3 RETURNING quantite", [stockId, z, delta])
    : await q("UPDATE stock_niveaux SET quantite = quantite + $3 WHERE stock_id=$1 AND zone_id=$2 AND quantite + $3 >= 0 RETURNING quantite", [stockId, z, delta]);
  if (!ok.length) fail(409, "Stock insuffisant dans cette zone");
  const tot = await q("UPDATE stocks SET quantite = quantite + $1, updated_at=now() WHERE id=$2 RETURNING quantite", [delta, stockId]);
  await q("INSERT INTO mouvements_stock (stock_id, delta, motif, intervention_id, user_id, zone_id) VALUES ($1,$2,$3,$4,$5,$6)", [stockId, delta, motif, interventionId, ctx.me.id, z]);
  return { quantite: tot[0].quantite, zone_id: z };
}
const DOC_ENT = { equipement: "equipements", intervention: "interventions" };
const DOC_MAX = 3 * 1024 * 1024, DOC_MAX_PAR_OBJET = 20;
const DOC_EXT = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", txt: "text/plain", csv: "text/csv",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", odt: "application/vnd.oasis.opendocument.text", ods: "application/vnd.oasis.opendocument.spreadsheet",
  dwg: "application/octet-stream", dxf: "application/octet-stream", stp: "application/octet-stream", step: "application/octet-stream" };
const STORAGE_LIMIT = (Number(process.env.STORAGE_LIMIT_MB) || 512) * 1024 * 1024;
async function stockageInfo() {
  const dbSize = Number((await q("SELECT pg_database_size(current_database())::bigint AS n"))[0].n);
  const dd = (await q("SELECT count(*)::int AS n, COALESCE(sum(taille),0)::bigint AS t, COALESCE(sum(taille) FILTER (WHERE sur_disque),0)::bigint AS d FROM documents"))[0];
  const db = dbSize + Number(dd.d); // base + fichiers sur le volume
  return { utilise: db, limite: STORAGE_LIMIT, documents: Number(dd.n), documents_octets: Number(dd.t), pct: Math.round((db / STORAGE_LIMIT) * 1000) / 10 };
}
const MAX_PROJETS = 5;
async function checkQuotaProjets(section, exceptId = 0) {
  const n = Number((await q("SELECT count(*)::int AS n FROM sandboxes WHERE section=$1 AND actif AND id<>$2", [section, exceptId]))[0].n);
  if (n >= MAX_PROJETS) fail(409, `Cette section a déjà ${MAX_PROJETS} projets actifs (maximum)`);
}
async function ownSection(ctx, nom) {
  if (has(ctx, "users")) return;
  const r = await q("SELECT 1 FROM sections WHERE nom=$1 AND formateur_id=$2", [nom, ctx.me.id]);
  if (!r.length) fail(403, "Vous n'êtes pas le formateur référent de cette section");
}

// ---------------------------------------------------------------- Notifications e-mail (SMTP, voir mail.mjs)
const escH = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const SIGNATURE_TXT = "L'équipe GMAO Promeo\nPromeo Formation · site de Beauvais\n\nMessage automatique, merci de ne pas y répondre. Pour ne plus recevoir ce récapitulatif : menu « Notifications » dans GMAO Promeo.";
const signatureHtml = () => `<table role="presentation" style="margin-top:28px;border-top:3px solid #015B7D;padding-top:14px;width:100%"><tr><td style="font-family:Arial,sans-serif;font-size:13px;color:#4A4A49;line-height:1.5">
  <b style="color:#015B7D;font-size:15px">L'équipe GMAO Promeo</b><br>Promeo Formation · site de Beauvais<br>
  <span style="font-size:11px;color:#7C7C7B">Message automatique, merci de ne pas y répondre. Pour ne plus recevoir ce récapitulatif : menu « Notifications » dans GMAO Promeo.</span></td></tr></table>`;
async function envoyerMail(m) {
  if (!mailOk()) fail(503, "Envoi d'e-mails non configuré (serveur SMTP et expéditeur manquants)");
  try { await sendMail(m); } catch (e) { fail(e.status || 502, e.message); }
}
const fmtD = (d) => { const x = d instanceof Date ? d.toISOString().slice(0, 10) : String(d || "").slice(0, 10); return x ? x.split("-").reverse().join("/") : ""; };
async function construireDigest(u, appUrl) {
  const perim = u.perimetre === "tous" ? "" : `AND e.domaine='${u.perimetre === "batiment" ? "batiment" : "pedagogique"}'`;
  const permS = u.perimetre === "tous" ? "" : `AND s.domaine='${u.perimetre === "batiment" ? "batiment" : "pedagogique"}'`;
  const blocs = []; let n = 0;
  const add = (titre, lignes, couleur = "#015B7D") => { if (lignes.length) { n += lignes.length; blocs.push({ titre, lignes, couleur }); } };
  const mes = await q(`SELECT i.id, i.titre, i.statut, i.date_prevue, e.code, e.nom AS enom, (i.date_prevue IS NOT NULL AND i.date_prevue < current_date) AS retard FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id
    WHERE i.sandbox_id IS NULL AND i.assigne_id=$1 AND i.statut IN ('demandee','planifiee','en_cours','attente_pieces') ORDER BY i.date_prevue NULLS LAST, i.id LIMIT 20`, [u.id]);
  add("Interventions qui vous sont assignées", mes.map((i) => `${i.retard ? "⚠ En retard · " : ""}${i.titre}${i.code ? " — " + i.code + " " + i.enom : ""}${i.date_prevue ? " (prévue le " + fmtD(i.date_prevue) + ")" : ""}`), "#E3051A");
  const pl = await q(`SELECT p.titre, p.prochaine_date, e.code, e.nom AS enom, (p.prochaine_date IS NULL OR p.prochaine_date > current_date + 7) AS par_compteur FROM plans_preventifs p JOIN equipements e ON e.id=p.equipement_id WHERE p.sandbox_id IS NULL AND p.actif AND p.assigne_id=$1 AND (p.prochaine_date <= current_date + 7 OR (p.compteur_id IS NOT NULL AND p.prochain_compteur IS NOT NULL AND p.prochain_compteur <= ${CPT_VAL})) ORDER BY p.prochaine_date NULLS FIRST LIMIT 20`, [u.id]);
  add("Maintenance préventive à réaliser (7 jours)", pl.map((p) => `${p.titre} — ${p.code} ${p.enom} (${p.par_compteur ? "seuil du compteur atteint" : "échéance " + fmtD(p.prochaine_date)})`));
  if (["admin", "responsable", "technicien", "pilote"].includes(u.role)) {
    const dem = await q(`SELECT i.titre, e.code, e.nom AS enom, i.priorite FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id WHERE i.sandbox_id IS NULL AND i.statut='demandee' AND i.assigne_id IS NULL ${perim} ORDER BY i.id LIMIT 20`);
    add("Demandes à traiter (non assignées)", dem.map((i) => `${i.titre}${i.code ? " — " + i.code + " " + i.enom : ""}${i.priorite === "urgente" || i.priorite === "haute" ? " · priorité " + i.priorite : ""}`), "#0EA3DD");
    // Relance : interventions en retard (toutes, assignées ou non) et plans préventifs dépassés, avec l'ancienneté du retard.
    const ret = await q(`SELECT i.titre, i.date_prevue, e.code, e.nom AS enom, ${NAME("a")} AS assigne, (current_date - i.date_prevue)::int AS jours FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id LEFT JOIN users a ON a.id=i.assigne_id
      WHERE i.sandbox_id IS NULL AND i.statut IN ('planifiee','en_cours') AND i.date_prevue < current_date ${perim} ORDER BY i.date_prevue LIMIT 20`);
    add("Relance : interventions en retard", ret.map((i) => `${i.titre}${i.code ? " — " + i.code + " " + i.enom : ""} · prévue le ${fmtD(i.date_prevue)} (${i.jours} j de retard${i.assigne ? ", assignée à " + i.assigne : ", non assignée"})`), "#E3051A");
    const pdep = await q(`SELECT p.titre, p.prochaine_date, e.code, e.nom AS enom, (current_date - p.prochaine_date)::int AS jours FROM plans_preventifs p JOIN equipements e ON e.id=p.equipement_id WHERE p.sandbox_id IS NULL AND p.actif AND NOT p.reglementaire AND p.prochaine_date < current_date - 7 ${perim} ORDER BY p.prochaine_date LIMIT 20`);
    add("Relance : plans préventifs dépassés de plus de 7 jours", pdep.map((p) => `${p.titre} — ${p.code} ${p.enom} (échéance ${fmtD(p.prochaine_date)}, ${p.jours} j)`), "#F2A900");
    const att = await q(`SELECT i.titre, e.code, e.nom AS enom, (current_date - i.attente_depuis::date)::int AS jours FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id WHERE i.sandbox_id IS NULL AND i.statut='attente_pieces' AND i.attente_depuis < now() - interval '7 days' ${perim} ORDER BY i.attente_depuis LIMIT 20`);
    add("Interventions en attente de pièces depuis plus de 7 jours", att.map((i) => `${i.titre}${i.code ? " — " + i.code + " " + i.enom : ""} (${i.jours} j) : relancer la commande ou le fournisseur`), "#F2A900");
    const rpt = await q(`SELECT i.titre, i.date_prevue, i.date_prevue_initiale, i.report_nb, e.code, e.nom AS enom FROM interventions i JOIN equipements e ON e.id=i.equipement_id WHERE i.sandbox_id IS NULL AND i.type='preventif' AND i.statut='planifiee' AND i.report_nb > 0 ${perim} ORDER BY i.date_prevue LIMIT 20`);
    add("Préventifs reportés automatiquement (équipement indisponible)", rpt.map((i) => `${i.titre} — ${i.code} ${i.enom} : reporté ${i.report_nb} fois, initialement prévu le ${fmtD(i.date_prevue_initiale)}, maintenant le ${fmtD(i.date_prevue)}`), "#015B7D");
    const stk = await q(`SELECT s.designation, s.reference, s.quantite, s.unite, s.seuil_alerte FROM stocks s WHERE s.sandbox_id IS NULL AND s.seuil_alerte > 0 AND s.quantite <= s.seuil_alerte ${permS} ORDER BY s.designation LIMIT 20`);
    const reg = await q(`SELECT p.titre, p.prochaine_date, (p.prochaine_date - current_date)::int AS jours, p.organisme, e.code, e.nom AS enom FROM plans_preventifs p JOIN equipements e ON e.id=p.equipement_id WHERE p.sandbox_id IS NULL AND p.actif AND p.reglementaire AND p.prochaine_date <= current_date + 30 ${perim} ORDER BY p.prochaine_date LIMIT 20`);
    // Paliers d'urgence : en retard, 7 jours, 15 jours, 30 jours. Chaque palier est un bloc distinct pour que le plus urgent saute aux yeux.
    const ligReg = (x) => `${x.titre}${x.organisme ? " (" + x.organisme + ")" : ""} — ${x.code} ${x.enom} (échéance ${fmtD(x.prochaine_date)}${x.jours < 0 ? ", " + -x.jours + " j de retard" : ", J-" + x.jours})`;
    // Un plan réglementaire échu génère aussitôt son intervention : le retard se lit donc aussi sur les interventions encore ouvertes.
    const regI = await q(`SELECT i.titre, i.date_prevue, (current_date - i.date_prevue)::int AS jours, p.organisme, e.code, e.nom AS enom FROM interventions i JOIN plans_preventifs p ON p.id=i.plan_id JOIN equipements e ON e.id=i.equipement_id WHERE i.sandbox_id IS NULL AND p.reglementaire AND i.statut IN ('demandee','planifiee','en_cours','attente_pieces') AND i.date_prevue < current_date ${perim} ORDER BY i.date_prevue LIMIT 20`);
    add("⚠ Contrôles réglementaires EN RETARD", [...regI.map((x) => `${x.titre}${x.organisme ? " (" + x.organisme + ")" : ""} — ${x.code} ${x.enom} (prévu le ${fmtD(x.date_prevue)}, ${x.jours} j de retard, intervention non clôturée)`), ...reg.filter((x) => x.jours < 0).map(ligReg)], "#E3051A");
    add("Contrôles réglementaires à moins de 7 jours", reg.filter((x) => x.jours >= 0 && x.jours <= 7).map(ligReg), "#E3051A");
    add("Contrôles réglementaires à moins de 15 jours", reg.filter((x) => x.jours > 7 && x.jours <= 15).map(ligReg), "#F2A900");
    add("Contrôles réglementaires à moins de 30 jours", reg.filter((x) => x.jours > 15).map(ligReg), "#015B7D");
    const gar = await q(`SELECT e.code, e.nom AS enom, e.fin_garantie FROM equipements e WHERE e.sandbox_id IS NULL AND e.fin_garantie BETWEEN current_date AND current_date + 60 ${perim} ORDER BY e.fin_garantie LIMIT 20`);
    add("Garanties qui se terminent (60 jours)", gar.map((x) => `${x.code} ${x.enom} — fin de garantie le ${fmtD(x.fin_garantie)} : faites constater les défauts avant cette date`), "#F2A900");
    add("Stocks sous le seuil d'alerte", stk.map((x) => `${x.designation} (${x.reference}) : ${Number(x.quantite)} ${x.unite} pour un seuil de ${Number(x.seuil_alerte)}`), "#014560");
    const ctp = u.perimetre === "tous" ? "" : `AND (ct.domaine IS NULL OR ct.domaine='${u.perimetre === "batiment" ? "batiment" : "pedagogique"}')`;
    const cte = await q(`SELECT ct.titre, ct.date_fin, f.nom AS fournisseur, (ct.date_fin - current_date)::int AS jours FROM contrats ct LEFT JOIN fournisseurs f ON f.id=ct.fournisseur_id WHERE ct.actif AND ct.date_fin IS NOT NULL AND ct.date_fin <= current_date + 60 ${ctp} ORDER BY ct.date_fin LIMIT 20`);
    add("Contrats de maintenance à échéance (60 jours)", cte.map((x) => `${x.jours < 0 ? "⚠ Expiré · " : ""}${x.titre}${x.fournisseur ? " (" + x.fournisseur + ")" : ""} — fin le ${fmtD(x.date_fin)}${x.jours >= 0 ? " (J-" + x.jours + ")" : ""}`), "#F2A900");
    const slaR = await q(`SELECT i.titre, e.code, e.nom AS enom, ct.titre AS contrat, ct.sla_delai_h::float8 AS sla, floor(extract(epoch FROM (now() - i.date_demande))/3600)::int AS heures FROM interventions i JOIN equipements e ON e.id=i.equipement_id JOIN contrats ct ON ct.id=e.contrat_id
      WHERE i.sandbox_id IS NULL AND ct.actif AND ct.sla_delai_h IS NOT NULL AND i.type='curatif' AND i.statut IN ('demandee','planifiee','en_cours','attente_pieces') AND now() > i.date_demande + (ct.sla_delai_h::float8 * interval '1 hour') ${perim} ORDER BY i.date_demande LIMIT 20`);
    add("Délai de contrat de maintenance dépassé (SLA)", slaR.map((x) => `${x.titre} — ${x.code} ${x.enom} : ouverte depuis ${x.heures} h pour un délai de ${x.sla} h (${x.contrat})`), "#E3051A");
    if (["admin", "responsable", "pilote"].includes(u.role)) {
      const daC = Number((await q(`SELECT count(*)::int AS n FROM demandes_achat da WHERE da.statut='a_valider' ${u.perimetre === "tous" ? "" : `AND da.domaine='${u.perimetre === "batiment" ? "batiment" : "pedagogique"}'`}`))[0].n);
      if (daC) add("Demandes d'achat à valider", [`${daC} demande(s) d'achat en attente de votre validation`], "#F2A900");
    }
  }
  if (u.role === "admin" || u.role === "formateur") {
    const scope = u.role === "admin" ? "TRUE" : `pu.section IN (SELECT nom FROM sections WHERE formateur_id=${Number(u.id)})`;
    const c = Number((await q(`SELECT count(*)::int AS n FROM propositions pr JOIN users pu ON pu.id=pr.user_id WHERE pr.statut='en_attente' AND ${scope}`))[0].n);
    if (c) add("Modifications d'apprentis à valider", [`${c} proposition(s) en attente de votre validation`], "#F2A900");
  }
  if (!n) return null;
  const date = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });
  const sujet = `GMAO Promeo · ${n} point${n > 1 ? "s" : ""} à traiter — ${date}`;
  const html = `<div style="background:#EAF0F4;padding:20px 0"><table role="presentation" style="max-width:640px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden;font-family:Arial,sans-serif;width:100%"><tr><td style="background:#015B7D;color:#fff;padding:18px 24px">
    <div style="font-size:24px;font-weight:bold;letter-spacing:1px">GMAO Promeo</div><div style="font-size:12px;opacity:.85">Gestion de maintenance des équipements pédagogiques et des bâtiments</div></td></tr>
    <tr><td style="padding:22px 24px;color:#181818;font-size:14px;line-height:1.5"><p style="margin:0 0 14px">Bonjour ${escH(u.prenom || u.nom)}, voici votre récapitulatif du ${escH(date)}.</p>
    ${blocs.map((b) => `<h3 style="margin:18px 0 6px;font-size:15px;color:${b.couleur};border-left:4px solid ${b.couleur};padding-left:8px">${escH(b.titre)}</h3><ul style="margin:0;padding-left:20px">${b.lignes.map((l) => `<li style="margin:3px 0">${escH(l)}</li>`).join("")}</ul>`).join("")}
    <p style="margin:22px 0 0"><a href="${escH(appUrl)}" style="background:#015B7D;color:#fff;text-decoration:none;padding:10px 20px;border-radius:20px;font-weight:bold;display:inline-block">Ouvrir GMAO Promeo</a></p>${signatureHtml()}</td></tr></table></div>`;
  const text = `Bonjour ${u.prenom || u.nom},\n\n${blocs.map((b) => `${b.titre}\n${b.lignes.map((l) => " - " + l).join("\n")}`).join("\n\n")}\n\nOuvrir GMAO Promeo : ${appUrl}\n\n${SIGNATURE_TXT}`;
  return { sujet, html, text, n };
}
export async function lancerNotifications(appUrl, { hebdo = false } = {}) {
  await reporterPreventifs().catch(() => {});
  await purgerNotificationsAnciennes().catch(() => {});
  if (!mailOk()) return { envoyes: 0, erreurs: 0, ignore: "Envoi d'e-mails non configuré" };
  const users = await q(`SELECT id, email, nom, prenom, role, perimetre FROM users WHERE actif AND notif AND email LIKE '%@%' AND role IN ('admin','responsable','technicien','pilote','formateur','prestataire')
    AND (expire_le IS NULL OR expire_le >= current_date) ORDER BY id LIMIT 250`);
  let envoyes = 0, erreurs = 0;
  for (const u of users) {
    let d = null;
    try {
      d = await construireDigest(u, appUrl); if (!d) continue;
      await envoyerMail({ to: u.email, nom: `${u.prenom || ""} ${u.nom}`.trim(), sujet: d.sujet, html: d.html, text: d.text });
      await q("INSERT INTO notifications_log (user_id, destinataire, sujet, nb_points, statut) VALUES ($1,$2,$3,$4,'envoye')", [u.id, u.email, d.sujet, d.n]); envoyes++;
    } catch (e) {
      erreurs++; await q("INSERT INTO notifications_log (user_id, destinataire, sujet, nb_points, statut, erreur) VALUES ($1,$2,$3,$4,'erreur',$5)", [u.id, u.email, d ? d.sujet : "(construction)", d ? d.n : 0, String(e.message || e).slice(0, 300)]).catch(() => {});
    }
  }
  const rapport = await rapportMensuel(appUrl).catch((e) => ({ envoye: false, raison: String(e.message || e).slice(0, 120) }));
  const resume = await resumeHebdo(appUrl, hebdo).catch((e) => ({ envoye: false, raison: String(e.message || e).slice(0, 120) }));
  return { envoyes, erreurs, destinataires: users.length, rapport, resume };
}
const MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
/** Bilan mensuel des coûts envoyé aux administrateurs durant les premiers jours du mois. */
async function rapportMensuel(appUrl, force = false) {
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Paris" }));
  if (!force && now.getDate() > 5) return { envoye: false, raison: "hors période" };
  const dejaFait = Number((await q("SELECT count(*)::int AS n FROM notifications_log WHERE (sujet LIKE 'GMAO Promeo · Bilan%' OR sujet LIKE 'MARCEL · Bilan%') AND statut='envoye' AND created_at >= date_trunc('month', now())"))[0].n);
  if (dejaFait && !force) return { envoye: false, raison: "déjà envoyé" };
  const prec = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const rows = await coutRows("WHERE i.sandbox_id IS NULL");
  const an = agregerCouts(rows, prec.getFullYear(), await q("SELECT annee, site_id, section_id, montant::float8 AS montant FROM budgets"));
  const m = an.mensuel[prec.getMonth()];
  const eur = (n) => Number(n || 0).toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
  const lignes = [`Coût total du mois : ${eur(m.total)} (pièces ${eur(m.pieces)}, main-d'œuvre ${eur(m.mo)}, sous-traitance ${eur(m.ext)}) pour ${m.interventions} intervention(s) et ${m.heures} h`, `Cumul ${prec.getFullYear()} : ${eur(an.total.total)}`,
    ...an.par_site.slice(0, 6).map((x) => `Site ${x.label} : ${eur(x.total)} sur l'année`), ...an.budgets.filter((b) => b.pct !== null).map((b) => `Budget ${b.site || "global"}${b.section ? " / " + b.section : ""} : ${eur(b.realise)} sur ${eur(b.montant)} (${b.pct} %)${b.pct >= 100 ? " — DÉPASSÉ" : b.pct >= 80 ? " — à surveiller" : ""}`)];
  const dest = await q("SELECT id, email, nom, prenom FROM users WHERE actif AND notif AND role='admin' AND email LIKE '%@%' ORDER BY id LIMIT 20");
  const titre = `Bilan de maintenance — ${MOIS_FR[prec.getMonth()]} ${prec.getFullYear()}`;
  const sujet = `GMAO Promeo · ${titre}`;
  let n = 0;
  for (const u of dest) {
    const html = `<div style="background:#EAF0F4;padding:20px 0"><table role="presentation" style="max-width:640px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden;font-family:Arial,sans-serif;width:100%"><tr><td style="background:#015B7D;color:#fff;padding:18px 24px"><div style="font-size:24px;font-weight:bold;letter-spacing:1px">GMAO Promeo</div><div style="font-size:12px;opacity:.85">${escH(titre)}</div></td></tr><tr><td style="padding:22px 24px;color:#181818;font-size:14px;line-height:1.5"><p style="margin:0 0 10px">Bonjour ${escH(u.prenom || u.nom)}, voici le bilan financier de la maintenance.</p><ul style="margin:0;padding-left:20px">${lignes.map((l) => `<li style="margin:4px 0">${escH(l)}</li>`).join("")}</ul><p style="margin:18px 0 0;font-size:12px;color:#4A4A49">Le coût des pièces utilise le prix unitaire actuel ; les heures sont valorisées au taux horaire en vigueur lors de la clôture.</p><p style="margin:18px 0 0"><a href="${escH(appUrl)}#/couts" style="background:#015B7D;color:#fff;text-decoration:none;padding:10px 20px;border-radius:20px;font-weight:bold;display:inline-block">Voir le détail</a></p>${signatureHtml()}</td></tr></table></div>`;
    try { await envoyerMail({ to: u.email, nom: `${u.prenom || ""} ${u.nom}`.trim(), sujet, html, text: `${titre}\n\n${lignes.map((l) => " - " + l).join("\n")}\n\n${appUrl}\n\n${SIGNATURE_TXT}` }); await q("INSERT INTO notifications_log (user_id, destinataire, sujet, nb_points, statut) VALUES ($1,$2,$3,$4,'envoye')", [u.id, u.email, sujet, lignes.length]); n++; }
    catch (e) { await q("INSERT INTO notifications_log (user_id, destinataire, sujet, nb_points, statut, erreur) VALUES ($1,$2,$3,$4,'erreur',$5)", [u.id, u.email, sujet, lignes.length, String(e.message || e).slice(0, 300)]).catch(() => {}); }
  }
  return { envoye: n > 0, destinataires: n };
}
/** Résumé hebdomadaire : envoyé le lundi (rattrapage possible mardi et mercredi) aux administrateurs, responsables et pilotes, une seule fois par semaine.
 *  Il couvre les 7 derniers jours et annonce la semaine à venir, dans le périmètre de chaque destinataire. */
async function resumeHebdo(appUrl, force = false) {
  const jour = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Paris" })).getDay(); // 1 = lundi
  if (!force && process.env.RESUME_HEBDO === "0") return { envoye: false, raison: "désactivé" };
  if (!force && ![1, 2, 3].includes(jour)) return { envoye: false, raison: "hors jour d'envoi" };
  const deja = Number((await q("SELECT count(*)::int AS n FROM notifications_log WHERE sujet LIKE 'GMAO Promeo · Résumé de la semaine%' AND statut='envoye' AND created_at >= date_trunc('week', now())"))[0].n);
  if (deja && !force) return { envoye: false, raison: "déjà envoyé" };
  const dest = await q("SELECT id, email, nom, prenom, role, perimetre FROM users WHERE actif AND notif AND role IN ('admin','responsable','pilote') AND email LIKE '%@%' AND (expire_le IS NULL OR expire_le >= current_date) ORDER BY id LIMIT 50");
  const jr = new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" });
  const sujet = `GMAO Promeo · Résumé de la semaine — ${jr}`;
  let n = 0;
  for (const u of dest) {
    const dom = u.perimetre === "tous" ? null : (u.perimetre === "batiment" ? "batiment" : "pedagogique");
    const perim = dom ? `AND e.domaine='${dom}'` : "", permS = dom ? `AND s.domaine='${dom}'` : "";
    const W = "now() - interval '7 days'";
    const k = (await q(`SELECT
        count(*) FILTER (WHERE i.date_demande >= ${W})::int AS creees,
        count(*) FILTER (WHERE i.statut='terminee' AND i.date_cloture >= ${W})::int AS cloturees,
        count(*) FILTER (WHERE i.type='curatif' AND i.date_demande >= ${W})::int AS pannes,
        count(*) FILTER (WHERE i.type='preventif' AND i.statut='terminee' AND i.date_cloture >= ${W})::int AS prev_faits,
        count(*) FILTER (WHERE i.statut IN ('demandee','planifiee','en_cours','attente_pieces'))::int AS ouvertes,
        count(*) FILTER (WHERE i.statut IN ('planifiee','en_cours') AND i.date_prevue < current_date)::int AS retard,
        count(*) FILTER (WHERE i.statut='attente_pieces')::int AS attente,
        round((avg(extract(epoch FROM (i.date_cloture - i.date_demande))/3600) FILTER (WHERE i.statut='terminee' AND i.date_cloture >= ${W}))::numeric, 1)::float8 AS delai_h
      FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id WHERE i.sandbox_id IS NULL ${perim}`))[0];
    const top = await q(`SELECT e.code, e.nom, count(*)::int AS n FROM interventions i JOIN equipements e ON e.id=i.equipement_id WHERE i.sandbox_id IS NULL AND i.type='curatif' AND i.date_demande >= ${W} ${perim} GROUP BY e.code, e.nom ORDER BY n DESC, e.code LIMIT 3`);
    const av = (await q(`SELECT
        (SELECT count(*)::int FROM interventions i JOIN equipements e ON e.id=i.equipement_id WHERE i.sandbox_id IS NULL AND i.type='preventif' AND i.statut='planifiee' AND i.date_prevue BETWEEN current_date AND current_date + 7 ${perim}) AS prev_prevus,
        (SELECT count(*)::int FROM plans_preventifs p JOIN equipements e ON e.id=p.equipement_id WHERE p.sandbox_id IS NULL AND p.actif AND p.prochaine_date BETWEEN current_date AND current_date + 7 ${perim}) AS plans_7j,
        (SELECT count(*)::int FROM plans_preventifs p JOIN equipements e ON e.id=p.equipement_id WHERE p.sandbox_id IS NULL AND p.actif AND p.reglementaire AND p.prochaine_date <= current_date + 30 ${perim}) AS reg_30j,
        (SELECT count(*)::int FROM contrats ct WHERE ct.actif AND ct.date_fin IS NOT NULL AND ct.date_fin <= current_date + 30 ${dom ? `AND (ct.domaine IS NULL OR ct.domaine='${dom}')` : ""}) AS contrats_30j,
        (SELECT count(*)::int FROM demandes_achat da WHERE da.statut='a_valider' ${dom ? `AND da.domaine='${dom}'` : ""}) AS achats_valider,
        (SELECT count(*)::int FROM stocks s WHERE s.sandbox_id IS NULL AND s.seuil_alerte > 0 AND s.quantite <= s.seuil_alerte ${permS}) AS stocks_alerte`))[0];
    const sections = [
      { titre: "La semaine écoulée (7 jours)", couleur: "#015B7D", lignes: [
        `${k.creees} intervention(s) ouverte(s), ${k.cloturees} clôturée(s)`, `${k.pannes} panne(s) (interventions curatives), ${k.prev_faits} préventif(s) réalisé(s)`,
        k.delai_h === null ? "Délai moyen de clôture : aucune intervention clôturée cette semaine" : `Délai moyen entre la demande et la clôture : ${String(k.delai_h).replace(".", ",")} h`,
        ...top.map((t) => `Équipement le plus en panne : ${t.code} ${t.nom} (${t.n} panne${t.n > 1 ? "s" : ""})`).slice(0, 3)] },
      { titre: "À surveiller", couleur: k.retard ? "#E3051A" : "#015B7D", lignes: [
        `${k.ouvertes} intervention(s) ouverte(s) au total, dont ${k.retard} en retard et ${k.attente} en attente de pièces`,
        `${av.stocks_alerte} article(s) de stock sous le seuil d'alerte`, ...(av.achats_valider ? [`${av.achats_valider} demande(s) d'achat à valider`] : [])] },
      { titre: "La semaine à venir", couleur: "#0EA3DD", lignes: [
        `${av.prev_prevus} intervention(s) préventive(s) planifiée(s) et ${av.plans_7j} plan(s) à échéance dans les 7 jours`,
        `${av.reg_30j} contrôle(s) réglementaire(s) à échéance dans les 30 jours (ou en retard)`, `${av.contrats_30j} contrat(s) de maintenance à échéance dans les 30 jours`] },
    ];
    const html = `<div style="background:#EAF0F4;padding:20px 0"><table role="presentation" style="max-width:640px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden;font-family:Arial,sans-serif;width:100%"><tr><td style="background:#015B7D;color:#fff;padding:18px 24px"><div style="font-size:24px;font-weight:bold;letter-spacing:1px">GMAO Promeo</div><div style="font-size:12px;opacity:.85">Résumé de la semaine</div></td></tr>
      <tr><td style="padding:22px 24px;color:#181818;font-size:14px;line-height:1.5"><p style="margin:0 0 14px">Bonjour ${escH(u.prenom || u.nom)}, voici le point de la semaine${dom ? " (périmètre " + (dom === "batiment" ? "bâtiment" : "pédagogique") + ")" : ""}.</p>
      ${sections.map((b) => `<h3 style="margin:18px 0 6px;font-size:15px;color:${b.couleur};border-left:4px solid ${b.couleur};padding-left:8px">${escH(b.titre)}</h3><ul style="margin:0;padding-left:20px">${b.lignes.map((l) => `<li style="margin:3px 0">${escH(l)}</li>`).join("")}</ul>`).join("")}
      <p style="margin:22px 0 0"><a href="${escH(appUrl)}" style="background:#015B7D;color:#fff;text-decoration:none;padding:10px 20px;border-radius:20px;font-weight:bold;display:inline-block">Ouvrir GMAO Promeo</a></p>${signatureHtml()}</td></tr></table></div>`;
    const text = `Bonjour ${u.prenom || u.nom},\n\n${sections.map((b) => `${b.titre}\n${b.lignes.map((l) => " - " + l).join("\n")}`).join("\n\n")}\n\nOuvrir GMAO Promeo : ${appUrl}\n\n${SIGNATURE_TXT}`;
    const nb = sections.reduce((t, b) => t + b.lignes.length, 0);
    try { await envoyerMail({ to: u.email, nom: `${u.prenom || ""} ${u.nom}`.trim(), sujet, html, text }); await q("INSERT INTO notifications_log (user_id, destinataire, sujet, nb_points, statut) VALUES ($1,$2,$3,$4,'envoye')", [u.id, u.email, sujet, nb]); n++; }
    catch (e) { await q("INSERT INTO notifications_log (user_id, destinataire, sujet, nb_points, statut, erreur) VALUES ($1,$2,$3,$4,'erreur',$5)", [u.id, u.email, sujet, nb, String(e.message || e).slice(0, 300)]).catch(() => {}); }
  }
  return { envoye: n > 0, destinataires: n };
}
const sameStr = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };

// ---------------------------------------------------------------- Fournisseurs, contrats, achats
const FRN_TXT = { equipements: "fournisseur", stocks: "fournisseur", interventions: "prestataire" };
/** Garde fournisseur_id et le champ texte historique (exports, e-mails) cohérents : l'un sert à retrouver l'autre. */
async function syncFournisseur(a, cols, vals) {
  const txt = FRN_TXT[a];
  if (!txt) return;
  const k = cols.indexOf("fournisseur_id"), j = cols.indexOf(txt);
  if (k >= 0) {
    let nom = null;
    if (vals[k] !== null) {
      const f = (await q("SELECT nom FROM fournisseurs WHERE id=$1", [vals[k]]))[0];
      if (!f) fail(400, "Fournisseur introuvable");
      nom = f.nom;
    }
    if (j >= 0) vals[j] = nom; else { cols.push(txt); vals.push(nom); }
  } else if (j >= 0) {
    const f = vals[j] ? (await q("SELECT id FROM fournisseurs WHERE lower(nom)=lower($1)", [String(vals[j]).trim()]))[0] : null;
    cols.push("fournisseur_id"); vals.push(f ? f.id : null);
  }
}
const d10 = (x) => (x ? (x instanceof Date ? x.toISOString() : String(x)).slice(0, 10) : null);
async function checkContrat(cols, vals, current) {
  const get = (f) => (cols.includes(f) ? vals[cols.indexOf(f)] : current ? current[f] : null);
  if (d10(get("date_debut")) && d10(get("date_fin")) && d10(get("date_fin")) < d10(get("date_debut"))) fail(400, "La date de fin précède la date de début");
  const dom = get("domaine");
  if (dom && !["pedagogique", "batiment"].includes(dom)) fail(400, "Domaine invalide");
  const fid = cols.includes("fournisseur_id") ? vals[cols.indexOf("fournisseur_id")] : null;
  if (fid && !(await q("SELECT 1 FROM fournisseurs WHERE id=$1", [fid])).length) fail(400, "Fournisseur introuvable");
}
/** Cible de réapprovisionnement : on recommande de recompléter le stock jusqu'à 2 × le seuil d'alerte. */
const ACHAT_CIBLE = 2;

// ---------------------------------------------------------------- Routeur API
async function handle(req, segs, url, inject) {
  const method = req.method;
  const [a, b, c] = segs;

  if (a === "health") {
    await q("SELECT 1");
    return json({ ok: true, app: "GMAO Promeo" });
  }

  if (a === "setup") {
    const n = Number((await q("SELECT count(*)::int AS n FROM users"))[0].n);
    if (method === "GET") return json({ needed: n === 0 });
    if (method === "POST") {
      if (n > 0) fail(403, "Initialisation déjà effectuée");
      const body = await req.json();
      const expected = env("SETUP_CODE");
      if (!expected || body.code !== expected) fail(403, "Code d'initialisation incorrect");
      const email = String(body.email || "").trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) fail(400, "Email invalide");
      const hash = await bcrypt.hash(strongPw(body.password), 10);
      const rows = await q("INSERT INTO users (email,nom,prenom,role,password_hash) VALUES ($1,$2,$3,'admin',$4) RETURNING id", [email, String(body.nom || "Admin").trim(), String(body.prenom || "").trim(), hash]);
      return json({ ok: true }, 201, { "set-cookie": await issueSession(rows[0].id, "admin") });
    }
  }

  if (a === "auth" && b === "login" && method === "POST") {
    const body = await req.json();
    const email = String(body.email || "").trim().toLowerCase();
    const u = (await q("SELECT *, (expire_le IS NOT NULL AND expire_le < current_date) AS expire FROM users WHERE email=$1", [email]))[0];
    if (u && u.verrou_jusqua && new Date(u.verrou_jusqua) > new Date()) fail(429, "Compte temporairement verrouillé (trop d'échecs). Réessayez dans 15 minutes.");
    const ok = await bcrypt.compare(String(body.password || ""), u ? u.password_hash : "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv");
    const expired = u && u.expire;
    if (!u || !u.actif || !ok || expired) {
      if (u) await q("UPDATE users SET echecs = echecs + 1, verrou_jusqua = CASE WHEN echecs + 1 >= 5 THEN now() + interval '15 minutes' ELSE verrou_jusqua END WHERE id=$1", [u.id]);
      fail(401, "Identifiants incorrects");
    }
    let sf = null;
    if (u.mfa_actif) {
      const code = String(body.code || "").trim();
      if (!code) return json({ mfa: true }); // mot de passe correct : le second facteur est demandé
      sf = await verifierSecondFacteur(u, code);
      if (!sf) {
        await q("UPDATE users SET echecs = echecs + 1, verrou_jusqua = CASE WHEN echecs + 1 >= 5 THEN now() + interval '15 minutes' ELSE verrou_jusqua END WHERE id=$1", [u.id]);
        await log({ me: u, sb: null }, "mfa_echec", "users", u.id, "code de vérification refusé");
        fail(401, "Code de vérification incorrect");
      }
    }
    await q("UPDATE users SET last_login=now(), echecs=0, verrou_jusqua=NULL WHERE id=$1", [u.id]);
    await log({ me: u, sb: null }, "connexion", "users", u.id, sf ? (sf.type === "secours" ? `code de secours utilisé (${sf.restants} restant(s))` : "double authentification") : null);
    return json({ ok: true }, 200, { "set-cookie": await issueSession(u.id, u.role) });
  }
  if (a === "auth" && b === "logout") return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });

 if (a === "cron" && b === "notifications" && method === "POST") {
    const tok = process.env.CRON_TOKEN || "";
    if (tok.length < 20 || !sameStr(tok, req.headers.get("x-cron-token") || "")) fail(403, "Jeton invalide");
    return json(await lancerNotifications(process.env.APP_URL || new URL(req.url).origin, { hebdo: url.searchParams.get("hebdo") === "1" }));
  }

  // ---------- Authentifié
  if (method !== "GET" && req.headers.get("x-requested-with") !== "gmao") fail(403, "Requête refusée");
  const me = inject ? inject.me : await authenticate(req);
  if (!me) fail(401, "Non connecté");

  if (a === "auth" && b === "password" && method === "POST") {
    const body = await req.json();
    const row = (await q("SELECT password_hash FROM users WHERE id=$1", [me.id]))[0];
    if (!(await bcrypt.compare(String(body.current || ""), row.password_hash))) fail(400, "Mot de passe actuel incorrect");
    const hash = await bcrypt.hash(strongPw(body.next), 10);
    await q("UPDATE users SET password_hash=$1, must_change_password=false WHERE id=$2", [hash, me.id]);
    await log({ me, sb: null }, "password", "users", me.id);
    return json({ ok: true });
  }

  // ---------- Double authentification (TOTP)
  const mfaRoles = (process.env.MFA_ROLES || "").split(",").map((x) => x.trim()).filter(Boolean);
  me.mfa_requis = !me.mfa_actif && mfaRoles.includes(me.role);
  if (a === "auth" && b === "mfa") {
    const row = (await q("SELECT id, email, password_hash, mfa_actif, mfa_secret, mfa_codes, mfa_pas FROM users WHERE id=$1", [me.id]))[0];
    const mdp = async (body) => { if (!(await bcrypt.compare(String(body.password || ""), row.password_hash))) fail(400, "Mot de passe incorrect"); };
    if (!c && method === "GET") { let n = 0; try { n = JSON.parse(row.mfa_codes || "[]").length; } catch { /* ignore */ } return json({ actif: !!row.mfa_actif, requis: me.mfa_requis, obligatoire: mfaRoles.includes(me.role), codes_restants: n }); }
    if (method !== "POST") fail(405, "Méthode non supportée");
    const body = await req.json();
    const ctxM = { me, sb: null };
    if (c === "setup") {
      await mdp(body); if (row.mfa_actif) fail(409, "La double authentification est déjà activée");
      const secret = nouveauSecret();
      await q("UPDATE users SET mfa_secret=$1 WHERE id=$2", [chiffrer(secret), me.id]);
      return json({ secret, otpauth: uriTotp(row.email, secret) });
    }
    if (c === "enable") {
      if (row.mfa_actif) fail(409, "La double authentification est déjà activée");
      if (!row.mfa_secret) fail(409, "Générez d'abord la clé (étape précédente)");
      const pas = verifierTotp(dechiffrer(row.mfa_secret), String(body.code || "").trim(), null);
      if (pas === null) fail(400, "Code incorrect : vérifiez l'heure de votre téléphone et réessayez");
      const g = genererCodesSecours();
      await q("UPDATE users SET mfa_actif=true, mfa_codes=$1, mfa_pas=$2 WHERE id=$3", [g.json, pas, me.id]);
      await log(ctxM, "mfa_active", "users", me.id);
      return json({ ok: true, codes: g.codes });
    }
    if (c === "disable" || c === "codes") {
      if (!row.mfa_actif) fail(409, "La double authentification n'est pas activée");
      await mdp(body);
      if (!(await verifierSecondFacteur(row, String(body.code || "")))) fail(400, "Code de vérification incorrect");
      if (c === "disable") {
        if (mfaRoles.includes(me.role)) fail(403, "La double authentification est obligatoire pour votre profil");
        await q("UPDATE users SET mfa_actif=false, mfa_secret=NULL, mfa_codes=NULL, mfa_pas=NULL WHERE id=$1", [me.id]);
        await log(ctxM, "mfa_desactive", "users", me.id);
        return json({ ok: true });
      }
      const g = genererCodesSecours();
      await q("UPDATE users SET mfa_codes=$1 WHERE id=$2", [g.json, me.id]);
      await log(ctxM, "mfa_codes", "users", me.id, "nouveaux codes de secours");
      return json({ ok: true, codes: g.codes });
    }
    fail(404, "Introuvable");
  }

  const ctx = inject ? inject.ctx : await sandboxCtx(req, me);

  if (a === "auth" && b === "me") {
    return json({ user: me, caps: ctx.caps, manage: manageRoles(ctx), sandbox: ctx.sandbox ? { id: ctx.sandbox.id, nom: ctx.sandbox.nom, description: ctx.sandbox.description, consignes: ctx.sandbox.consignes } : null });
  }
  if (me.must_change_password) fail(403, "Changement de mot de passe requis");
  if (me.mfa_requis) fail(403, "Activation de la double authentification requise");
  if (method !== "GET") coutCache.clear(); // toute modification invalide le cache des coûts

  // ---------- Apprenti en production : toute modification devient une proposition à valider
  if (ctx.propose && !ctx.replay && method !== "GET" && RES[a] && !(a === "interventions" && (c === "commentaires" || c === "signature")) && !(a === "equipements" && b === "import")) return await proposer(ctx, req, segs);

  const propScope = () => (has(ctx, "users") ? "TRUE" : `u.section IN (SELECT nom FROM sections WHERE formateur_id=${N(me.id)})`);
  // ---------- Propositions (file de validation)
  if (a === "propositions") {
    const rev = has(ctx, "valider");
    if (!rev && me.role !== "apprenant") fail(403, "Droits insuffisants pour cette action");
    if (method === "GET" && !b) {
      const st = url.searchParams.get("statut");
      const w = [rev ? propScope() : `p.user_id=${N(me.id)}`];
      if (st === "en_attente") w.push("p.statut='en_attente'"); else if (st === "traitees") w.push("p.statut<>'en_attente'");
      return json(await q(`SELECT p.id, p.resume, p.donnees, p.statut, p.commentaire, p.erreur, p.created_at, p.traite_le, ${NAME("u")} AS apprenti, u.section, ${NAME("t")} AS traite_par
        FROM propositions p JOIN users u ON u.id=p.user_id LEFT JOIN users t ON t.id=p.traite_par WHERE ${w.join(" AND ")}
        ORDER BY (p.statut='en_attente') DESC, p.id DESC LIMIT 300`));
    }
    const id = idOf(b);
    if (rev && (c === "valider" || c === "refuser") && !(await q(`SELECT 1 FROM propositions p JOIN users u ON u.id=p.user_id WHERE p.id=$1 AND ${propScope()}`, [id])).length) fail(403, "Cette proposition relève du formateur référent de la section (ou de l'administrateur)");
    if (method === "POST" && c === "retirer") {
      const r = await q("UPDATE propositions SET statut='retiree', traite_le=now() WHERE id=$1 AND user_id=$2 AND statut='en_attente' RETURNING id", [id, me.id]);
      return r.length ? json({ ok: true }) : fail(404, "Proposition introuvable ou déjà traitée");
    }
    if (method === "POST" && c === "refuser") {
      need(ctx, "valider");
      const com = s((await req.json().catch(() => ({}))).commentaire);
      const r = await q("UPDATE propositions SET statut='refusee', commentaire=$2, traite_par=$3, traite_le=now() WHERE id=$1 AND statut='en_attente' RETURNING id", [id, com, me.id]);
      if (!r.length) fail(409, "Proposition déjà traitée");
      await log(ctx, "refus", "propositions", id, com || "");
      return json({ ok: true });
    }
    if (method === "POST" && c === "valider") {
      need(ctx, "valider");
      const r = (await q("UPDATE propositions SET statut='validee', traite_par=$2, traite_le=now(), erreur=NULL WHERE id=$1 AND statut='en_attente' RETURNING *", [id, me.id]))[0];
      if (!r) fail(409, "Proposition déjà traitée");
      const res = await appliquer(ctx, r);
      if (!res.ok) {
        const msg = (await res.json().catch(() => ({}))).error || "Échec de l'application";
        await q("UPDATE propositions SET statut='en_attente', traite_par=NULL, traite_le=NULL, erreur=$2 WHERE id=$1", [id, msg]);
        fail(409, "Application impossible : " + msg);
      }
      await q("UPDATE propositions SET commentaire=COALESCE($2, commentaire) WHERE id=$1", [id, s((await req.json().catch(() => ({}))).commentaire)]);
      await log(ctx, "validation", "propositions", id, r.resume);
      return json({ ok: true });
    }
    fail(405, "Méthode non supportée");
  }

  if (a === "directory") {
    let where;
    if (me.role === "prestataire") where = `id=${N(me.id)}`;
    else if (ctx.sb) where = `actif AND (sandbox_id=${N(ctx.sb)} OR role IN ('formateur','admin'))`;
    else where = `actif AND role<>'apprenant'`;
    return json(await q(`SELECT id, TRIM(nom || ' ' || prenom) AS nom, role FROM users WHERE ${where} ORDER BY nom`));
  }

  // ---------- Tableau de bord
  // ---------- Synthèse par site (carte 3D, page d'un site)
  if (a === "sites" && b === "synthese" && method === "GET") {
    const wE = whereOf(ctx, "equipements"), wI = whereOf(ctx, "interventions"), wS = whereOf(ctx, "stocks");
    const sites = await q("SELECT id, nom, notes, lat::float8 AS lat, lon::float8 AS lon FROM lieux WHERE parent_id IS NULL ORDER BY nom");
    const lieux = await q("SELECT id, nom, parent_id, racine_id, niveau, chemin FROM lieux ORDER BY chemin");
    const eq = await q(`SELECT l.id AS lieu_id, COALESCE(l.racine_id,l.id) AS site_id, c.id AS cat_id, c.nom AS cat, e.domaine, e.statut, count(*)::int AS n FROM equipements e JOIN lieux l ON l.id=e.lieu_id LEFT JOIN categories c ON c.id=e.categorie_id ${wE} GROUP BY 1,2,3,4,5,6`);
    const iv = await q(`SELECT COALESCE(l.racine_id,l.id) AS site_id, count(*)::int AS ouvertes, count(*) FILTER (WHERE i.priorite='urgente' OR i.date_prevue < current_date)::int AS critiques FROM interventions i JOIN equipements e ON e.id=i.equipement_id JOIN lieux l ON l.id=e.lieu_id ${wI ? wI + " AND" : "WHERE"} i.statut IN ('demandee','planifiee','en_cours','attente_pieces') GROUP BY 1`);
    const zs = await q("SELECT z.id, z.nom, z.description, z.par_defaut, z.lieu_id, COALESCE(pl.id, l.id) AS site_id, l.nom AS lieu FROM zones_stockage z LEFT JOIN lieux l ON l.id=z.lieu_id LEFT JOIN lieux pl ON pl.id=l.racine_id ORDER BY z.par_defaut DESC, z.nom");
    const zn = await q(`SELECT n.zone_id, count(*) FILTER (WHERE n.quantite>0)::int AS articles, count(*) FILTER (WHERE n.quantite>0 AND s.seuil_alerte IS NOT NULL AND s.quantite<=s.seuil_alerte)::int AS alertes FROM stock_niveaux n JOIN stocks s ON s.id=n.stock_id ${wS} GROUP BY n.zone_id`);
    const znm = new Map(zn.map((x) => [x.zone_id, x]));
    const out = sites.map((st) => {
      const mine = eq.filter((x) => x.site_id === st.id), ivs = iv.find((x) => x.site_id === st.id) || { ouvertes: 0, critiques: 0 };
      const cats = new Map(); for (const x of mine) { const k = x.cat_id || 0; const c = cats.get(k) || { id: x.cat_id, nom: x.cat || "Sans catégorie", domaine: x.domaine, n: 0 }; c.n += x.n; cats.set(k, c); }
      const espaces = lieux.filter((l) => l.racine_id === st.id).map((l) => ({ id: l.id, nom: l.chemin.slice(st.nom.length + 3), niveau: l.niveau, equipements: mine.filter((x) => x.lieu_id === l.id).reduce((t, x) => t + x.n, 0) }));
      const direct = mine.filter((x) => x.lieu_id === st.id).reduce((t, x) => t + x.n, 0);
      if (direct) espaces.unshift({ id: st.id, nom: "Directement sur le site", equipements: direct });
      const zones = zs.filter((z) => z.site_id === st.id).map((z) => ({ ...z, articles: znm.get(z.id)?.articles || 0, alertes: znm.get(z.id)?.alertes || 0 }));
      const enPanne = mine.filter((x) => x.statut === "en_panne").reduce((t, x) => t + x.n, 0);
      const stocksAlerte = zones.reduce((t, z) => t + z.alertes, 0);
      return { id: st.id, nom: st.nom, notes: st.notes, lat: st.lat, lon: st.lon, equipements: mine.reduce((t, x) => t + x.n, 0), ouvertes: ivs.ouvertes, critiques: ivs.critiques, en_panne: enPanne, stocks_alerte: stocksAlerte, alerte: ivs.critiques > 0 || enPanne > 0 || stocksAlerte > 0, zones, espaces, categories: [...cats.values()].sort((x, y) => y.n - x.n) };
    });
    return json({ sites: out, zones_libres: zs.filter((z) => !z.site_id).map((z) => ({ id: z.id, nom: z.nom })) });
  }
  if (a === "dashboard") {
    if (!ctx.sb && has(ctx, "iv.w")) await autoGenerer();
    let E = whereOf(ctx, "equipements"), S = whereOf(ctx, "stocks"), I = whereOf(ctx, "interventions"), P = whereOf(ctx, "plans");
    const siteId = url.searchParams.get("site") ? idOf(url.searchParams.get("site")) : null;
    if (siteId) {
      const cE = `e.lieu_id IN (SELECT id FROM lieux WHERE id=${N(siteId)} OR racine_id=${N(siteId)})`;
      const cS = `s.id IN (SELECT n.stock_id FROM stock_niveaux n JOIN zones_stockage z ON z.id=n.zone_id WHERE z.lieu_id IN (SELECT id FROM lieux WHERE id=${N(siteId)} OR racine_id=${N(siteId)}))`;
      const wrap = (w, c) => (w ? `${w} AND ${c}` : `WHERE ${c}`);
      E = wrap(E, cE); I = wrap(I, cE); P = wrap(P, cE); S = wrap(S, cS);
    }
    const andI = (c) => (I ? `${I} AND ${c}` : `WHERE ${c}`);
    const andE = (c) => (E ? `${E} AND ${c}` : `WHERE ${c}`);
    const andS = (c) => (S ? `${S} AND ${c}` : `WHERE ${c}`);
    const andP = (c) => (P ? `${P} AND ${c}` : `WHERE ${c}`);
    const fromI = `FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id`;
    const perK = ctx.me.perimetre === "tous" ? null : PERIM(ctx.me.perimetre);
    const ctPerim = perK ? ` AND (ct.domaine IS NULL OR ct.domaine='${perK}')` : "", daPerim = perK ? ` AND da.domaine='${perK}'` : "";
    const kpi = (await q(`SELECT
      (SELECT count(*)::int FROM equipements e ${E}) AS equipements,
      (SELECT count(*)::int FROM equipements e ${andE("e.domaine='pedagogique'")}) AS pedagogique,
      (SELECT count(*)::int FROM equipements e ${andE("e.domaine='batiment'")}) AS batiment,
      (SELECT count(*)::int FROM equipements e ${andE("e.statut='en_panne'")}) AS en_panne,
      (SELECT count(*)::int FROM equipements e ${andE("e.statut='hors_service'")}) AS hors_service,
      (SELECT count(*)::int ${fromI} ${andI("i.statut IN ('demandee','planifiee','en_cours','attente_pieces')")}) AS ouvertes,
      (SELECT count(*)::int ${fromI} ${andI("i.statut='demandee'")}) AS a_traiter,
      (SELECT count(*)::int ${fromI} ${andI("i.statut='attente_pieces'")}) AS attente_pieces,
      (SELECT count(*)::int ${fromI} ${andI("i.statut IN ('planifiee','en_cours') AND i.date_prevue < current_date")}) AS en_retard,
      (SELECT count(*)::int ${fromI} ${andI("i.statut='terminee' AND i.date_cloture > now() - interval '30 days'")}) AS terminees_30j,
      (SELECT round(avg(i.duree_heures)::numeric,1) ${fromI} ${andI("i.statut='terminee' AND i.duree_heures IS NOT NULL AND i.date_cloture > now() - interval '90 days'")}) AS duree_moyenne,
      (SELECT count(*)::int FROM stocks s ${andS("s.seuil_alerte > 0 AND s.quantite <= s.seuil_alerte")}) AS stocks_alerte,
      (SELECT count(*)::int ${RES.plans.from} ${andP(`p.actif AND ${DU}`)}) AS preventif_du,
      ((SELECT count(*)::int ${RES.plans.from} ${andP("p.actif AND p.reglementaire AND p.prochaine_date < current_date")}) + (SELECT count(*)::int FROM interventions i JOIN plans_preventifs rp ON rp.id=i.plan_id LEFT JOIN equipements e ON e.id=i.equipement_id ${andI("rp.reglementaire AND i.statut IN ('demandee','planifiee','en_cours','attente_pieces') AND i.date_prevue < current_date")})) AS reg_retard,
      (SELECT count(*)::int ${RES.plans.from} ${andP("p.actif AND p.reglementaire AND p.prochaine_date BETWEEN current_date AND current_date + 7")}) AS reg_j7,
      (SELECT count(*)::int ${RES.plans.from} ${andP("p.actif AND p.reglementaire AND p.prochaine_date BETWEEN current_date + 8 AND current_date + 15")}) AS reg_j15,
      (SELECT count(*)::int ${RES.plans.from} ${andP("p.actif AND p.reglementaire AND p.prochaine_date BETWEEN current_date + 16 AND current_date + 30")}) AS reg_j30,
      (SELECT count(*)::int FROM equipements e ${andE("e.fin_garantie BETWEEN current_date AND current_date + 60")}) AS garanties_echeance,
      (SELECT count(*)::int FROM contrats ct WHERE ct.actif AND ct.date_fin IS NOT NULL AND ct.date_fin <= current_date + 60${ctPerim}) AS contrats_echeance,
      (SELECT count(*)::int FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id JOIN contrats ct ON ct.id=e.contrat_id ${andI("ct.actif AND ct.sla_delai_h IS NOT NULL AND i.type='curatif' AND i.statut IN ('demandee','planifiee','en_cours','attente_pieces') AND now() > i.date_demande + (ct.sla_delai_h::float8 * interval '1 hour')")}) AS sla_depasses,
      ${has(ctx, "ach.v") ? `(SELECT count(*)::int FROM demandes_achat da WHERE da.statut='a_valider'${daPerim})` : "0"} AS achats_a_valider,
      ${has(ctx, "valider") ? `(SELECT count(*)::int FROM propositions p JOIN users u ON u.id=p.user_id WHERE p.statut='en_attente' AND ${propScope()})` : "0"} AS propositions`))[0];
    const [stocks, interventions, plans] = await Promise.all([
      q(`SELECT s.id, s.reference, s.designation, s.quantite, s.unite, s.seuil_alerte FROM stocks s ${andS("s.seuil_alerte > 0 AND s.quantite <= s.seuil_alerte")} ORDER BY (s.quantite - s.seuil_alerte) LIMIT 8`),
      q(`${RES.interventions.select} ${RES.interventions.from} ${andI("i.statut IN ('demandee','planifiee','en_cours','attente_pieces')")} ORDER BY CASE i.priorite WHEN 'urgente' THEN 1 WHEN 'haute' THEN 2 WHEN 'normale' THEN 3 ELSE 4 END, i.date_demande LIMIT 8`),
      q(`${RES.plans.select} ${RES.plans.from} ${andP(`p.actif AND ${BIENTOT}`)} ORDER BY p.prochaine_date NULLS FIRST LIMIT 8`),
    ]);
    return json({ kpi, stocks, interventions, plans });
  }

  // ---------- Statistiques de maintenance
  if (a === "statistiques" && method === "GET") {
    need(ctx, "iv.w", "journal");
    const jours = Math.min(730, Math.max(30, parseInt(url.searchParams.get("jours") || "365", 10) || 365));
    const siteId = url.searchParams.get("site") ? idOf(url.searchParams.get("site")) : null;
    const cSite = siteId ? `e.lieu_id IN (SELECT id FROM lieux WHERE id=${N(siteId)} OR racine_id=${N(siteId)})` : "TRUE";
    const wrap = (w, ...c) => (w ? `${w} AND ${c.join(" AND ")}` : `WHERE ${c.join(" AND ")}`);
    const I = whereOf(ctx, "interventions"), E = whereOf(ctx, "equipements");
    const J = `LEFT JOIN lieux l ON l.id=e.lieu_id LEFT JOIN lieux pl ON pl.id=l.racine_id`;
    const SID = `COALESCE(pl.id, l.id, 0)`, SNOM = `COALESCE(pl.nom, l.nom, 'Sans site')`;
    const per = `i.date_demande > now() - interval '${N(jours)} days'`;
    const cost = (extra) => `SELECT COALESCE(sum(-m.delta * COALESCE(s.prix_unitaire,0)),0)::float8 AS cout, count(*) FILTER (WHERE s.prix_unitaire IS NULL)::int AS sans_prix FROM mouvements_stock m JOIN stocks s ON s.id=m.stock_id JOIN interventions i ON i.id=m.intervention_id LEFT JOIN equipements e ON e.id=i.equipement_id ${J} ${wrap(I, "m.delta<0", `m.created_at > now() - interval '${N(jours)} days'`, cSite)} ${extra || ""}`;
    const [eqs, ivs, coutSite, top, mensuel, total] = await Promise.all([
      q(`SELECT ${SID} AS site_id, ${SNOM} AS site, count(*)::int AS equipements, count(*) FILTER (WHERE e.statut='en_panne')::int AS en_panne FROM equipements e ${J} ${wrap(E, cSite)} GROUP BY 1,2`),
      q(`SELECT ${SID} AS site_id, ${SNOM} AS site,
          count(*) FILTER (WHERE i.statut IN ('demandee','planifiee','en_cours','attente_pieces'))::int AS ouvertes,
          count(*) FILTER (WHERE i.statut IN ('planifiee','en_cours') AND i.date_prevue < current_date)::int AS en_retard,
          count(*) FILTER (WHERE i.type='curatif' AND ${per})::int AS pannes,
          count(*) FILTER (WHERE i.type='preventif' AND ${per})::int AS preventives,
          count(*) FILTER (WHERE i.statut='terminee' AND i.date_cloture > now() - interval '${N(jours)} days')::int AS terminees,
          round((avg(i.duree_heures) FILTER (WHERE i.statut='terminee' AND i.duree_heures IS NOT NULL AND i.date_cloture > now() - interval '${N(jours)} days'))::numeric,1)::float8 AS mttr
        FROM interventions i JOIN equipements e ON e.id=i.equipement_id ${J} ${wrap(I, cSite)} GROUP BY 1,2`),
      q(`SELECT ${SID} AS site_id, COALESCE(sum(-m.delta * COALESCE(s.prix_unitaire,0)),0)::float8 AS cout
        FROM mouvements_stock m JOIN stocks s ON s.id=m.stock_id JOIN interventions i ON i.id=m.intervention_id JOIN equipements e ON e.id=i.equipement_id ${J}
        ${wrap(I, "m.delta<0", `m.created_at > now() - interval '${N(jours)} days'`, cSite)} GROUP BY 1`),
      q(`SELECT e.id, e.code, e.nom, count(*)::int AS pannes, round((avg(i.duree_heures))::numeric,1)::float8 AS mttr, round(${N(jours)}::numeric / count(*), 0)::int AS intervalle_j,
          (SELECT COALESCE(sum(-m.delta * COALESCE(s.prix_unitaire,0)),0)::float8 FROM mouvements_stock m JOIN stocks s ON s.id=m.stock_id JOIN interventions i2 ON i2.id=m.intervention_id
            WHERE i2.equipement_id=e.id AND m.delta<0 AND m.created_at > now() - interval '${N(jours)} days') AS cout
        FROM interventions i JOIN equipements e ON e.id=i.equipement_id ${J} ${wrap(I, "i.type='curatif'", per, cSite)} GROUP BY e.id, e.code, e.nom ORDER BY pannes DESC, e.code LIMIT 10`),
      q(`SELECT to_char(date_trunc('month', i.date_demande),'YYYY-MM') AS mois, count(*) FILTER (WHERE i.type='curatif')::int AS curatif, count(*) FILTER (WHERE i.type='preventif')::int AS preventif, count(*) FILTER (WHERE i.type='amelioration')::int AS amelioration
        FROM interventions i LEFT JOIN equipements e ON e.id=i.equipement_id ${J} ${wrap(I, "i.date_demande >= date_trunc('month', now()) - interval '11 months'", cSite)} GROUP BY 1 ORDER BY 1`),
      q(cost()),
    ]);
    // Disponibilité et MTBF : temps d'arrêt = durée des interventions curatives (de la demande à la clôture, ou à maintenant), bornée à la période
    // d'observation de chaque équipement (depuis sa mise en service si elle est dans la période). Les équipements hors service sont exclus.
    const fiab = await q(`SELECT e.id, ${SID} AS site_id,
        (EXTRACT(epoch FROM (now() - e.debut))/3600)::float8 AS obs_h,
        COALESCE(sum(EXTRACT(epoch FROM (LEAST(COALESCE(i.date_cloture, now()), now()) - GREATEST(i.date_demande, e.debut)))/3600) FILTER (WHERE i.id IS NOT NULL), 0)::float8 AS arret_h,
        count(i.id) FILTER (WHERE i.date_demande >= e.debut)::int AS pannes
      FROM (SELECT e0.*, GREATEST(now() - interval '${N(jours)} days', COALESCE(e0.date_mise_service::timestamptz, now() - interval '${N(jours)} days')) AS debut FROM equipements e0) e ${J}
      LEFT JOIN interventions i ON i.equipement_id=e.id AND i.type='curatif' AND i.statut<>'annulee' AND i.sandbox_id IS NOT DISTINCT FROM e.sandbox_id AND COALESCE(i.date_cloture, now()) > e.debut
      ${wrap(E, "e.statut<>'hors_service'", "e.debut < now() - interval '1 hour'", cSite)} GROUP BY e.id, e.debut, l.id, pl.id, l.nom, pl.nom`);
    const agr = (rows) => {
      const obs = rows.reduce((t, r) => t + r.obs_h, 0), arret = rows.reduce((t, r) => t + Math.min(r.arret_h, r.obs_h), 0), pannes = rows.reduce((t, r) => t + r.pannes, 0);
      return { dispo: obs ? Math.round((1 - arret / obs) * 1000) / 10 : null, mtbf: pannes ? Math.round(((obs - arret) / pannes) * 10) / 10 : null, arret_h: Math.round(arret * 10) / 10 };
    };
    const fiabEq = new Map(fiab.map((r) => [r.id, agr([r])]));
    const fiabSite = new Map(); for (const r of fiab) { if (!fiabSite.has(r.site_id)) fiabSite.set(r.site_id, []); fiabSite.get(r.site_id).push(r); }
    const map = new Map();
    for (const r of eqs) map.set(r.site_id, { site_id: r.site_id, site: r.site, equipements: r.equipements, en_panne: r.en_panne, ouvertes: 0, en_retard: 0, pannes: 0, preventives: 0, terminees: 0, mttr: null, cout: 0 });
    for (const r of ivs) { const o = map.get(r.site_id) || { site_id: r.site_id, site: r.site, equipements: 0, en_panne: 0 }; map.set(r.site_id, Object.assign({ cout: 0 }, o, { ouvertes: r.ouvertes, en_retard: r.en_retard, pannes: r.pannes, preventives: r.preventives, terminees: r.terminees, mttr: r.mttr })); }
    for (const r of coutSite) { const o = map.get(r.site_id); if (o) o.cout = r.cout; }
    const mois = []; const base = new Date(); base.setDate(1);
    for (let k = 11; k >= 0; k--) { const d = new Date(base.getFullYear(), base.getMonth() - k, 1); const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; mois.push(mensuel.find((m) => m.mois === key) || { mois: key, curatif: 0, preventif: 0, amelioration: 0 }); }
    for (const o of map.values()) Object.assign(o, fiabSite.has(o.site_id) ? agr(fiabSite.get(o.site_id)) : { dispo: null, mtbf: null, arret_h: 0 });
    for (const t of top) Object.assign(t, fiabEq.get(t.id) || { dispo: null, mtbf: null, arret_h: 0 });
    const sites = [...map.values()].sort((x, y) => String(x.site).localeCompare(String(y.site), "fr"));
    const tot = sites.reduce((t, r) => ({ pannes: t.pannes + (r.pannes || 0), preventives: t.preventives + (r.preventives || 0) }), { pannes: 0, preventives: 0 });
    const mt = sites.filter((r) => r.mttr !== null && r.terminees);
    const mttr = mt.length ? Math.round((mt.reduce((x, r) => x + r.mttr * r.terminees, 0) / mt.reduce((x, r) => x + r.terminees, 0)) * 10) / 10 : null;
    const plus = await indicateurs({ I, P: whereOf(ctx, "plans"), S: whereOf(ctx, "stocks"), cSite, jours });
    return json({ ...plus, jours, site: siteId, synthese: { pannes: tot.pannes, preventives: tot.preventives, part_preventif: tot.pannes + tot.preventives ? Math.round((tot.preventives / (tot.pannes + tot.preventives)) * 100) : null, mttr, cout: total[0].cout, ...(() => { const g = agr(fiab); return { disponibilite: g.dispo, mtbf: g.mtbf, arret_h: g.arret_h }; })(), lignes_sans_prix: total[0].sans_prix }, sites, equipements: top, mensuel: mois });
  }

  // ---------- Paramètres (taux horaire) et budgets
  if (a === "parametres") {
    if (method === "GET") { need(ctx, "couts", "users"); return json({ taux_horaire_defaut: await tauxDefaut() }); }
    if (method === "PUT") {
      need(ctx, "users"); const body = await req.json(); const t = Number(String(body.taux_horaire_defaut).replace(",", "."));
      if (!Number.isFinite(t) || t < 0 || t > 1000) fail(400, "Taux horaire invalide (0 à 1000 €/h)");
      await q("INSERT INTO parametres (cle, valeur) VALUES ('taux_horaire_defaut',$1) ON CONFLICT (cle) DO UPDATE SET valeur=EXCLUDED.valeur, updated_at=now()", [String(t)]);
      await log(ctx, "update", "parametres", null, `taux horaire par défaut : ${t} €/h`);
      return json({ taux_horaire_defaut: t });
    }
    fail(405, "Méthode non supportée");
  }
  if (a === "budgets") {
    if (method === "GET") { need(ctx, "couts"); const an = parseInt(url.searchParams.get("annee") || "", 10) || new Date().getFullYear(); return json(await q("SELECT b.id, b.annee, b.site_id, b.section_id, b.montant::float8 AS montant, l.nom AS site, s.nom AS section FROM budgets b LEFT JOIN lieux l ON l.id=b.site_id LEFT JOIN sections s ON s.id=b.section_id WHERE b.annee=$1 ORDER BY l.nom NULLS FIRST, s.nom NULLS FIRST", [an])); }
    if (method === "PUT") {
      need(ctx, "users"); const body = await req.json();
      const annee = parseInt(body.annee, 10); if (!annee || annee < 2020 || annee > 2100) fail(400, "Année invalide");
      const site = body.site_id ? idOf(String(body.site_id)) : null, sec = body.section_id ? idOf(String(body.section_id)) : null;
      const m = body.montant === "" || body.montant === null || body.montant === undefined ? 0 : Number(String(body.montant).replace(",", "."));
      if (!Number.isFinite(m) || m < 0 || m > 1e9) fail(400, "Montant invalide");
      if (!m) await q("DELETE FROM budgets WHERE annee=$1 AND COALESCE(site_id,0)=COALESCE($2::int,0) AND COALESCE(section_id,0)=COALESCE($3::int,0)", [annee, site, sec]);
      else await q("INSERT INTO budgets (annee, site_id, section_id, montant) VALUES ($1,$2,$3,$4) ON CONFLICT (annee, COALESCE(site_id,0), COALESCE(section_id,0)) DO UPDATE SET montant=EXCLUDED.montant", [annee, site, sec, m]);
      await log(ctx, "update", "budgets", null, `${annee} site ${site ?? "—"} section ${sec ?? "—"} : ${m} €`);
      return json({ ok: true });
    }
    fail(405, "Méthode non supportée");
  }
  // ---------- Coûts et bilans financiers
  if (a === "couts" && method === "GET") {
    need(ctx, "couts");
    const annee = parseInt(url.searchParams.get("annee") || "", 10) || new Date().getFullYear();
    const rows = await coutRowsCache(whereOf(ctx, "interventions"));
    const budgets = ctx.me.perimetre === "tous" ? await q("SELECT b.id, b.annee, b.site_id, b.section_id, b.montant::float8 AS montant, l.nom AS site, s.nom AS section FROM budgets b LEFT JOIN lieux l ON l.id=b.site_id LEFT JOIN sections s ON s.id=b.section_id WHERE b.annee=$1 ORDER BY l.nom NULLS FIRST, s.nom NULLS FIRST", [annee]) : [];
    const annees = [...new Set(rows.map((r) => new Date(r.d).getFullYear()).concat([new Date().getFullYear()]))].sort((x, y) => y - x);
    const sections = await q("SELECT id, nom, taux_horaire::float8 AS taux_horaire FROM sections ORDER BY nom");
    return json({ ...agregerCouts(rows, annee, budgets), annees, taux_defaut: await tauxDefaut(), sections, peut_regler: has(ctx, "users"), perimetre: ctx.me.perimetre });
  }
  // ---------- Exports CSV
  if (a === "export" && method === "GET") {
    const type = b; const stamp = new Date().toISOString().slice(0, 10);
    const out = (rows, cols) => new Response(toCsv(rows, cols), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="gmao-${type}-${stamp}.csv"`, "cache-control": "no-store" } });
    const dt = (v) => (v ? new Date(v).toISOString().slice(0, 10) : "");
    const nb = (v) => (v === null || v === undefined ? "" : String(Number(v)).replace(".", ","));
    if (type === "couts") {
      need(ctx, "couts");
      const annee = parseInt(url.searchParams.get("annee") || "", 10) || new Date().getFullYear();
      const rows = (await coutRows(whereOf(ctx, "interventions"))).filter((r) => new Date(r.d).getFullYear() === annee);
      await log(ctx, "export", "couts", null, String(annee));
      return out(rows, [["id", "N°"], [(r) => dt(r.d), "Date"], ["site", "Site"], ["espace", "Espace"], ["section", "Section"], ["categorie", "Catégorie"], ["domaine", "Domaine"], ["code", "Équipement"], ["enom", "Désignation"], ["type", "Type"], ["titre", "Intervention"], [(r) => nb(r.h), "Heures"], [(r) => nb(r.ha), "Heures apprenants"], [(r) => nb(r2(r.mo)), "Main-d'œuvre (€)"], [(r) => nb(r2(r.pieces)), "Pièces (€)"], [(r) => nb(r2(r.ext)), "Sous-traitance (€)"], [(r) => nb(r2(r.mo + r.pieces + r.ext)), "Total (€)"], ["prestataire", "Prestataire"]]);
    }
    if (type === "interventions") { need(ctx, "couts", "iv.w"); const rows = await q(`${RES.interventions.select} ${RES.interventions.from} ${whereOf(ctx, "interventions")} ORDER BY i.id DESC LIMIT 20000`); await log(ctx, "export", "interventions", null, String(rows.length)); return out(rows, [["id", "N°"], ["titre", "Titre"], ["type", "Type"], ["priorite", "Priorité"], ["statut", "Statut"], ["equipement_code", "Équipement"], ["equipement_nom", "Désignation"], ["demandeur", "Demandeur"], ["assigne", "Assigné à"], [(r) => dt(r.date_demande), "Demandée le"], [(r) => dt(r.date_prevue), "Prévue le"], [(r) => dt(r.date_cloture), "Clôturée le"], [(r) => nb(r.duree_heures), "Heures"], [(r) => nb(r.cout_externe), "Sous-traitance (€)"], ["prestataire", "Prestataire"], ["commentaire_cloture", "Commentaire de clôture"]]); }
    if (type === "equipements") { need(ctx, "eq.w"); const rows = await q(`${RES.equipements.select} ${RES.equipements.from} ${whereOf(ctx, "equipements")} ORDER BY e.code LIMIT 20000`); await log(ctx, "export", "equipements", null, String(rows.length)); return out(rows, [["code", "Code"], ["nom", "Désignation"], ["domaine", "Domaine"], ["categorie", "Catégorie"], ["site", "Site"], ["lieu", "Lieu"], ["section", "Section"], ["marque", "Marque"], ["modele", "Modèle"], ["numero_serie", "N° de série"], ["statut", "Statut"], ["criticite", "Criticité"], [(r) => dt(r.date_achat), "Acheté le"], [(r) => nb(r.prix_achat), "Prix d'achat (€)"], ["fournisseur", "Fournisseur"], [(r) => dt(r.fin_garantie), "Fin de garantie"], ["contrat_maintenance", "Contrat de maintenance"]]); }
    if (type === "stocks") { need(ctx, "st.w"); const rows = await q(`${RES.stocks.select} ${RES.stocks.from} ${whereOf(ctx, "stocks")} ORDER BY s.designation LIMIT 20000`); await log(ctx, "export", "stocks", null, String(rows.length)); return out(rows, [["reference", "Référence"], ["designation", "Désignation"], ["type", "Type"], ["domaine", "Domaine"], [(r) => nb(r.quantite), "Quantité"], ["unite", "Unité"], [(r) => nb(r.seuil_alerte), "Seuil d'alerte"], [(r) => nb(r.prix_unitaire), "Prix unitaire (€)"], [(r) => nb(r.quantite * (r.prix_unitaire || 0)), "Valeur (€)"], ["fournisseur", "Fournisseur"], ["repartition", "Répartition par zone"]]); }
    if (type === "fournisseurs") { need(ctx, "ach", "journal"); const rows = await q(`${RES.fournisseurs.select} ${RES.fournisseurs.from} ORDER BY lower(f.nom) LIMIT 20000`); await log(ctx, "export", "fournisseurs", null, String(rows.length)); return out(rows, [["nom", "Nom"], ["contact", "Contact"], ["email", "E-mail"], ["telephone", "Téléphone"], ["adresse", "Adresse"], ["site_web", "Site web"], ["specialites", "Spécialités"], [(r) => nb(r.note_moyenne), "Note moyenne"], [(r) => (r.actif ? "oui" : "non"), "Actif"]]); }
    if (type === "contrats") { need(ctx, "ach", "journal"); const rows = await q(`${RES.contrats.select} ${RES.contrats.from} ${whereOf(ctx, "contrats")} ORDER BY ct.date_fin NULLS LAST, ct.titre LIMIT 20000`); await log(ctx, "export", "contrats", null, String(rows.length)); return out(rows, [["titre", "Contrat"], ["reference", "Référence"], ["fournisseur", "Fournisseur"], ["domaine", "Domaine"], ["perimetre", "Périmètre couvert"], ["periodicite", "Périodicité"], [(r) => dt(r.date_debut), "Début"], [(r) => dt(r.date_fin), "Fin"], [(r) => nb(r.sla_delai_h), "Délai garanti (h)"], [(r) => nb(r.montant_annuel), "Montant annuel (€)"], [(r) => nb(r.nb_equipements), "Équipements couverts"], [(r) => nb(r.sla_depasses), "Délais dépassés"]]); }
    if (type === "achats") { need(ctx, "ach", "journal"); const rows = await q(`SELECT da.numero, da.statut, da.domaine, f.nom AS fournisseur, da.date_commande, da.numero_commande, l.reference, l.designation, l.unite, l.quantite::float8 AS quantite, l.quantite_recue::float8 AS quantite_recue, l.prix_unitaire::float8 AS prix_unitaire FROM demandes_achat da JOIN demandes_achat_lignes l ON l.da_id=da.id LEFT JOIN fournisseurs f ON f.id=da.fournisseur_id ${ctx.me.perimetre === "tous" ? "" : `WHERE da.domaine='${PERIM(ctx.me.perimetre)}'`} ORDER BY da.id DESC, l.position LIMIT 20000`); await log(ctx, "export", "achats", null, String(rows.length)); return out(rows, [["numero", "Demande"], ["statut", "Statut"], ["domaine", "Domaine"], ["fournisseur", "Fournisseur"], [(r) => dt(r.date_commande), "Commandée le"], ["numero_commande", "N° de commande"], ["reference", "Référence"], ["designation", "Désignation"], [(r) => nb(r.quantite), "Quantité"], [(r) => nb(r.quantite_recue), "Reçu"], ["unite", "Unité"], [(r) => nb(r.prix_unitaire), "Prix unitaire (€)"], [(r) => nb(r.prix_unitaire === null ? null : r.quantite * r.prix_unitaire), "Montant (€)"]]); }
    fail(404, "Export inconnu");
  }
  // ---------- Modèles d'intervention
  if (a === "modeles") {
    need(ctx, "iv.w");
    if (method === "GET") return json(await q("SELECT id, titre, description, type, priorite, checklist FROM modeles_intervention ORDER BY titre LIMIT 200"));
    if (method === "POST") {
      const body = await req.json(); const titre = s(body.titre); if (!titre) fail(400, "Champ obligatoire : titre");
      const cl = coerce({ fields: { checklist: "json" }, required: [] }, body, true);
      const r = await q("INSERT INTO modeles_intervention (titre, description, type, priorite, checklist) VALUES ($1,$2,$3,$4,$5) RETURNING id", [titre.slice(0, 160), s(body.description), ["curatif", "preventif", "amelioration"].includes(body.type) ? body.type : "curatif", ["basse", "normale", "haute", "urgente"].includes(body.priorite) ? body.priorite : "normale", cl.vals.length ? cl.vals[0] : null]);
      await log(ctx, "create", "modeles", r[0].id, titre); return json({ id: r[0].id }, 201);
    }
    if (method === "DELETE" && b) { await q("DELETE FROM modeles_intervention WHERE id=$1", [idOf(b)]); return json({ ok: true }); }
    fail(405, "Méthode non supportée");
  }

  // ---------- Utilisateurs (admin ; formateur : ses apprenants)
  // ---------- Sections (formateur référent unique)
  if (a === "sections") {
    const adm = has(ctx, "users");
    if (!adm && !has(ctx, "apprenants")) fail(403, "Droits insuffisants pour cette action");
    if (method === "GET") {
      return json(await q(`SELECT s.id, s.nom, s.formateur_id, s.taux_horaire::float8 AS taux_horaire, ${NAME("f")} AS formateur, (SELECT count(*)::int FROM users u WHERE u.role='apprenant' AND u.section=s.nom) AS apprentis
        FROM sections s LEFT JOIN users f ON f.id=s.formateur_id ${adm ? "" : `WHERE s.formateur_id=${N(me.id)}`} ORDER BY s.nom`));
    }
    need(ctx, "users");
    const body = method === "DELETE" ? {} : await req.json();
    const fid = body.formateur_id ? idOf(String(body.formateur_id)) : null;
    if (fid && !(await q("SELECT 1 FROM users WHERE id=$1 AND role='formateur' AND actif", [fid])).length) fail(400, "Le référent doit être un formateur actif");
    if (method === "POST") {
      const nom = s(body.nom); if (!nom) fail(400, "Champ obligatoire : nom");
      const r = await q("INSERT INTO sections (nom, formateur_id) VALUES ($1,$2) RETURNING id", [nom, fid]);
      await log(ctx, "create", "sections", r[0].id, nom);
      return json({ id: r[0].id }, 201);
    }
    const id = idOf(b);
    if (method === "PUT") {
      const th = body.taux_horaire === undefined || body.taux_horaire === "" || body.taux_horaire === null ? null : Number(String(body.taux_horaire).replace(",", "."));
      if (th !== null && (!Number.isFinite(th) || th < 0 || th > 1000)) fail(400, "Taux horaire invalide (0 à 1000 €/h)");
      const r = "formateur_id" in body || !("taux_horaire" in body)
        ? await q("UPDATE sections SET formateur_id=$1, taux_horaire=CASE WHEN $3::boolean THEN $4::numeric ELSE taux_horaire END WHERE id=$2 RETURNING nom", [fid, id, "taux_horaire" in body, th])
        : await q("UPDATE sections SET taux_horaire=$1 WHERE id=$2 RETURNING nom", [th, id]);
      if (!r.length) fail(404, "Section introuvable");
      await log(ctx, "update", "sections", id, `référent : ${fid ?? "aucun"}${"taux_horaire" in body ? ` · taux ${th ?? "défaut"}` : ""}`);
      return json({ ok: true });
    }
    if (method === "DELETE") {
      const sec = (await q("SELECT nom FROM sections WHERE id=$1", [id]))[0];
      if (!sec) fail(404, "Section introuvable");
      if ((await q("SELECT 1 FROM users WHERE section=$1 LIMIT 1", [sec.nom])).length) fail(409, "Cette section contient encore des comptes");
      await q("DELETE FROM sections WHERE id=$1", [id]);
      return json({ ok: true });
    }
    fail(405, "Méthode non supportée");
  }

  // ---------- Utilisateurs : admin (tous), Responsable Opérations (équipe bâtiment), formateur (ses apprentis)
  if (a === "auth" && b === "notif") {
    if (method === "PUT") { const body = await req.json(); await q("UPDATE users SET notif=$1 WHERE id=$2", [!!body.actif, me.id]); return json({ ok: true }); }
    const r = (await q("SELECT notif FROM users WHERE id=$1", [me.id]))[0];
    return json({ actif: !!r.notif, avec_email: /@/.test(me.email || ""), configure: mailOk() });
  }
  if (a === "notifications") {
    need(ctx, "users");
    if (method === "GET" && b === "statut") return json({ configure: mailOk(), expediteur: mailOk() ? mailConf().from : null, derniers: await q("SELECT id, destinataire, sujet, nb_points, statut, erreur, created_at FROM notifications_log ORDER BY id DESC LIMIT 15") });
    if (method === "POST" && b === "test") {
      const u = (await q("SELECT email, nom, prenom FROM users WHERE id=$1", [me.id]))[0];
      if (!/@/.test(u.email)) fail(400, "Votre compte n'a pas d'adresse e-mail");
      const sujet = "GMAO Promeo · e-mail de test";
      try { await envoyerMail({ to: u.email, nom: u.nom, sujet, html: `<div style="font-family:Arial,sans-serif;font-size:14px"><p>Bonjour ${escH(u.prenom || u.nom)}, l'envoi d'e-mails de GMAO Promeo fonctionne.</p>${signatureHtml()}</div>`, text: `Bonjour, l'envoi d'e-mails de GMAO Promeo fonctionne.\n\n${SIGNATURE_TXT}` }); }
      catch (e) { await q("INSERT INTO notifications_log (user_id, destinataire, sujet, statut, erreur) VALUES ($1,$2,$3,'erreur',$4)", [me.id, u.email, sujet, String(e.message).slice(0, 300)]); throw e; }
      await q("INSERT INTO notifications_log (user_id, destinataire, sujet, statut) VALUES ($1,$2,$3,'test')", [me.id, u.email, sujet]);
      return json({ ok: true, destinataire: u.email });
    }
    if (method === "POST" && b === "lancer") return json(await lancerNotifications(process.env.APP_URL || new URL(req.url).origin));
  }
  // ---------- Notifications dans l'application (cloche) : chacun ne voit que les siennes
  if (a === "alertes") {
    if (method === "GET" && !b) {
      const items = await q("SELECT id, type, titre, cible, cible_id, lu, created_at FROM alertes WHERE user_id=$1 ORDER BY id DESC LIMIT 30", [me.id]);
      const n = (await q("SELECT count(*)::int AS n FROM alertes WHERE user_id=$1 AND NOT lu", [me.id]))[0].n;
      return json({ non_lues: n, items });
    }
    if (method === "POST" && b === "lu") {
      const body = await req.json();
      if (body.id) await q("UPDATE alertes SET lu=true WHERE id=$1 AND user_id=$2", [idOf(String(body.id)), me.id]);
      else await q("UPDATE alertes SET lu=true WHERE user_id=$1 AND NOT lu", [me.id]);
      return json({ ok: true });
    }
    fail(405, "Méthode non supportée");
  }
  if (a === "rgpd" && b === "registre" && method === "GET") { need(ctx, "users"); return json(REGISTRE_RGPD); }
  if (a === "users" && c === "rgpd" && method === "GET") {
    need(ctx, "users"); const id = idOf(b); const d = await exporterUtilisateur(id); if (!d) fail(404, "Utilisateur introuvable");
    await log(ctx, "rgpd_export", "users", id, "export des données personnelles (droit d'accès)");
    return json(d);
  }
  if (a === "users" && c === "anonymiser" && method === "POST") {
    need(ctx, "users"); const id = idOf(b);
    if (id === me.id) fail(400, "Vous ne pouvez pas anonymiser votre propre compte");
    if (!(await anonymiserUtilisateur(id))) fail(404, "Utilisateur introuvable");
    await log(ctx, "rgpd_anonymisation", "users", id, "compte anonymisé (droit à l'effacement)");
    return json({ ok: true });
  }
  if (a === "users") {
    const roles = manageRoles(ctx);
    if (!roles.length) fail(403, "Droits insuffisants pour cette action");
    const admin = has(ctx, "users");
    const mine = admin ? "TRUE"
      : has(ctx, "staff") ? `role IN ('technicien','prestataire','utilisateur','lecteur')`
      : `(role='apprenant' AND (section IN (SELECT nom FROM sections WHERE formateur_id=${N(me.id)}) OR sandbox_id IN (SELECT id FROM sandboxes WHERE formateur_id=${N(me.id)})))`;
    const cols = "id,email,nom,prenom,notif,role,actif,must_change_password,created_at,last_login,CASE role WHEN 'formateur' THEN 'pedagogique' WHEN 'apprenant' THEN 'pedagogique' WHEN 'technicien' THEN 'batiment' WHEN 'responsable' THEN 'batiment' ELSE perimetre END AS perimetre,sandbox_id,expire_le,section,(verrou_jusqua > now()) AS verrouille";
    if (method === "GET") return json(await q(`SELECT ${cols} FROM users WHERE ${mine} ORDER BY nom`));
    if (method === "POST" && b === "apprenants") { need(ctx, "apprenants"); return await creerApprentis(ctx, await req.json()); }
    const parse = async (body, isNew, targetRole) => {
      const out = {};
      const role = isNew ? (roles.length > 1 ? body.role : roles[0]) : body.role !== undefined ? body.role : targetRole;
      if (isNew || body.role !== undefined) {
        if (!roles.includes(role)) fail(400, "Profil invalide ou non autorisé pour vous");
        out.role = role;
      }
      if (isNew || body.email !== undefined) {
        const email = String(body.email || "").trim().toLowerCase();
        const apprenti = role === "apprenant";
        if (!/^\S+@\S+\.\S+$/.test(email) && !(apprenti && /^[a-z0-9._-]{3,}$/.test(email))) fail(400, apprenti ? "Identifiant ou email invalide" : "Email invalide");
        out.email = email;
      }
      if (body.section !== undefined) out.section = body.section ? await ensureSection(ctx, body.section) : null;
      if (isNew || body.nom !== undefined) { if (!String(body.nom || "").trim()) fail(400, "Champ obligatoire : nom"); out.nom = String(body.nom).trim(); }
      if (body.prenom !== undefined) out.prenom = String(body.prenom).trim();
      if (ROLE_PERIM[role]) { if (isNew || body.role !== undefined) out.perimetre = ROLE_PERIM[role]; }
      else if (admin && body.perimetre !== undefined) { if (!["tous", "pedagogique", "batiment"].includes(body.perimetre)) fail(400, "Périmètre invalide"); out.perimetre = body.perimetre; }
      else if (!admin && isNew) out.perimetre = "batiment"; // équipe du Responsable Opérations
      if (body.expire_le !== undefined) { out.expire_le = body.expire_le ? (/^\d{4}-\d{2}-\d{2}/.test(body.expire_le) ? String(body.expire_le).slice(0, 10) : fail(400, "Date d'expiration invalide")) : null; }
      if (body.sandbox_id !== undefined) {
        if (body.sandbox_id && !has(ctx, "apprenants")) fail(403, "Bac à sable réservé aux formateurs");
        const sid = body.sandbox_id ? idOf(String(body.sandbox_id)) : null;
        if (sid) await mySandbox(ctx, sid);
        out.sandbox_id = sid;
      }
      if (body.actif !== undefined) out.actif = !!body.actif;
      if (body.notif !== undefined) out.notif = !!body.notif;
      return out;
    };
    if (method === "POST") {
      const body = await req.json();
      const f = await parse(body, true);
      f.password_hash = await bcrypt.hash(strongPw(body.password), 10);
      f.must_change_password = true;
      const keys = Object.keys(f);
      const rows = await q(`INSERT INTO users (${keys.join(",")}) VALUES (${keys.map((_, i) => "$" + (i + 1)).join(",")}) RETURNING id`, keys.map((k) => f[k]));
      await log(ctx, "create", "users", rows[0].id, `${f.email} (${f.role})`);
      return json({ id: rows[0].id }, 201);
    }
    const id = idOf(b);
    const target = (await q(`SELECT role FROM users WHERE id=$1 AND ${mine}`, [id]))[0];
    if (!target) fail(404, "Utilisateur introuvable");
    if (method === "PUT") {
      const body = await req.json();
      if (id === me.id && (body.actif === false || (body.role && body.role !== me.role))) fail(400, "Vous ne pouvez pas modifier votre propre rôle ou statut");
      const f = await parse(body, false, target.role);
      if (body.password) { f.password_hash = await bcrypt.hash(strongPw(body.password), 10); f.must_change_password = true; }
      if (body.deverrouiller) { f.echecs = 0; f.verrou_jusqua = null; }
      if (body.mfa_reset) { f.mfa_actif = false; f.mfa_secret = null; f.mfa_codes = null; f.mfa_pas = null; }
      const keys = Object.keys(f);
      if (!keys.length) fail(400, "Rien à modifier");
      await q(`UPDATE users SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(",")} WHERE id=$${keys.length + 1}`, [...keys.map((k) => f[k]), id]);
      await log(ctx, "update", "users", id, keys.filter((k) => k !== "password_hash").join(","));
      return json({ ok: true });
    }
    if (method === "DELETE") {
      if (id === me.id) fail(400, "Vous ne pouvez pas supprimer votre propre compte");
      await q("DELETE FROM users WHERE id=$1", [id]);
      await log(ctx, "delete", "users", id);
      return json({ ok: true });
    }
  }

  if (a === "journal" && b === "verification") {
    need(ctx, "users");
    const v = await journalVerifier();
    await log(ctx, "verification", "journal", null, v.ok ? `chaîne intègre (${v.total} lignes)` : `RUPTURE à la ligne ${v.premiere_rupture.id}`);
    return json(v);
  }
  if (a === "journal") {
    need(ctx, "journal");
    return json(await q(`SELECT j.id, j.user_id, j.action, j.entite, j.entite_id, j.detail, j.created_at, COALESCE(${NAME("u")}, j.acteur) AS utilisateur FROM journal j LEFT JOIN users u ON u.id=j.user_id WHERE j.sandbox_id IS NULL ORDER BY j.id DESC LIMIT 300`));
  }

  // ---------- Scénarios
  if (a === "scenarios") {
    need(ctx, "scenario");
    if (method === "GET" && !b) return json(await q("SELECT id,titre,description,consignes,niveau,auteur_id,created_at,contenu FROM scenarios ORDER BY titre"));
    const fields = (body) => {
      const titre = String(body.titre || "").trim();
      if (!titre) fail(400, "Champ obligatoire : titre");
      let contenu = body.contenu;
      if (typeof contenu === "string") { try { contenu = JSON.parse(contenu || "{}"); } catch { fail(400, "Contenu JSON invalide"); } }
      if (contenu === null || typeof contenu !== "object" || Array.isArray(contenu)) fail(400, "Contenu JSON invalide");
      return [titre, s(body.description), s(body.consignes), s(body.niveau), JSON.stringify(contenu)];
    };
    if (method === "POST") {
      const r = await q("INSERT INTO scenarios (titre,description,consignes,niveau,contenu,auteur_id) VALUES ($1,$2,$3,$4,$5::jsonb,$6) RETURNING id", [...fields(await req.json()), me.id]);
      await log(ctx, "create", "scenarios", r[0].id);
      return json({ id: r[0].id }, 201);
    }
    const id = idOf(b);
    const sc = (await q("SELECT auteur_id FROM scenarios WHERE id=$1", [id]))[0];
    if (!sc) fail(404, "Scénario introuvable");
    if (me.role !== "admin" && sc.auteur_id !== me.id) fail(403, "Seul l'auteur ou un administrateur peut modifier ce scénario");
    if (method === "PUT") {
      await q("UPDATE scenarios SET titre=$1, description=$2, consignes=$3, niveau=$4, contenu=$5::jsonb WHERE id=$6", [...fields(await req.json()), id]);
      return json({ ok: true });
    }
    if (method === "DELETE") { await q("DELETE FROM scenarios WHERE id=$1", [id]); return json({ ok: true }); }
  }

  // ---------- Bacs à sable
  if (a === "stockage" && method === "GET") {
    need(ctx, "users");
    return json(await stockageInfo());
  }
  if (a === "documents") {
    const ent = url.searchParams.get("entite"), eid = Number(url.searchParams.get("id"));
    const parent = async (e, i, write) => {
      const table = DOC_ENT[e]; if (!table || !Number.isInteger(i) || i <= 0) fail(400, "Objet invalide");
      const row = await getOne(ctx, table, i); if (!row) fail(404, "Introuvable");
      if (write) {
        if (ctx.propose) fail(403, "Sur le parc réel, l'ajout de documents n'est pas ouvert aux apprentis : utilisez votre projet ou demandez à votre formateur");
        const ok = e === "equipement" ? has(ctx, "eq.w") : (has(ctx, "iv.w") || (has(ctx, "iv.own") && row.assigne_id === me.id) || (has(ctx, "iv.c") && row.demandeur_id === me.id));
        if (!ok) fail(403, "Droits insuffisants pour cette action");
      }
      return row;
    };
    if (method === "GET" && !b) {
      await parent(ent, eid, false);
      return json(await q(`SELECT d.id, d.nom, d.type_mime, d.taille, d.created_at, d.auteur_id, ${NAME("u")} AS auteur FROM documents d LEFT JOIN users u ON u.id=d.auteur_id
        WHERE d.entite=$1 AND d.entite_id=$2 AND d.sandbox_id IS NOT DISTINCT FROM $3::int ORDER BY d.id DESC`, [ent, eid, ctx.sb || null]));
    }
    if (method === "POST" && !b) {
      await parent(ent, eid, true);
      const nom = String(url.searchParams.get("nom") || "").replace(/[\\/\u0000-\u001f]/g, "_").trim().slice(0, 120);
      const ext = (nom.split(".").pop() || "").toLowerCase();
      if (!nom || !DOC_EXT[ext]) fail(400, "Type de fichier non accepté (PDF, images, Office, texte, plans DWG/DXF/STEP)");
      const buf = Buffer.from(await req.arrayBuffer());
      if (!buf.length) fail(400, "Fichier vide");
      if (buf.length > DOC_MAX) fail(413, "Fichier trop volumineux (3 Mo maximum)");
      if ((await stockageInfo()).utilise + buf.length > STORAGE_LIMIT * 0.95) fail(507, "Espace de stockage presque saturé : contactez l'administrateur");
      if (ext === "pdf" && buf.subarray(0, 4).toString("latin1") !== "%PDF") fail(400, "Ce fichier n'est pas un PDF valide");
      if (ext === "png" && buf.subarray(1, 4).toString("latin1") !== "PNG") fail(400, "Ce fichier n'est pas une image PNG valide");
      if ((ext === "jpg" || ext === "jpeg") && !(buf[0] === 0xff && buf[1] === 0xd8)) fail(400, "Ce fichier n'est pas une image JPEG valide");
      const n = Number((await q("SELECT count(*)::int AS n FROM documents WHERE entite=$1 AND entite_id=$2 AND sandbox_id IS NOT DISTINCT FROM $3::int", [ent, eid, ctx.sb || null]))[0].n);
      if (n >= DOC_MAX_PAR_OBJET) fail(409, `${DOC_MAX_PAR_OBJET} documents maximum par fiche`);
      const r = await q("INSERT INTO documents (entite, entite_id, nom, type_mime, taille, contenu, sur_disque, auteur_id, sandbox_id) VALUES ($1,$2,$3,$4,$5,NULL,TRUE,$6,$7) RETURNING id", [ent, eid, nom, DOC_EXT[ext], buf.length, me.id, ctx.sb || null]);
      try { await putFile(r[0].id, buf); } catch (e) { await q("DELETE FROM documents WHERE id=$1", [r[0].id]); console.error("écriture document :", e.message); fail(500, "Enregistrement du document impossible"); }
      await log(ctx, "create", "documents", r[0].id, `${ent} #${eid} · ${nom}`);
      return json({ id: r[0].id }, 201);
    }
    if (b) {
      const id = idOf(b);
      const d0 = (await q("SELECT * FROM documents WHERE id=$1 AND sandbox_id IS NOT DISTINCT FROM $2::int", [id, ctx.sb || null]))[0];
      if (!d0) fail(404, "Document introuvable");
      await parent(d0.entite, d0.entite_id, false);
      if (method === "GET" && c === "fichier") {
        let data; try { data = d0.sur_disque ? await getFile(d0.id) : Buffer.from(d0.contenu || "", "base64"); } catch { fail(404, "Fichier introuvable sur le serveur"); }
        return new Response(data, { headers: { "content-type": d0.type_mime, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(d0.nom)}`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
      }
      if (method === "DELETE" && !c) {
        if (ctx.propose) fail(403, "Suppression de document non ouverte en mode parc réel");
        if (!has(ctx, "del") && d0.auteur_id !== me.id) fail(403, "Seul l'auteur ou un responsable peut supprimer ce document");
        await deleteDocuments("id=$1", [id]);
        await log(ctx, "delete", "documents", id, d0.nom);
        return json({ ok: true });
      }
    }
  }

  if (a === "zones") {
    if (method === "GET") {
      if (has(ctx, "iv.own") && !has(ctx, "st.w")) fail(403, "Droits insuffisants pour cette action");
      return json(await q(`SELECT z.*, l.chemin AS lieu,
        (SELECT count(*)::int FROM stock_niveaux n JOIN stocks st ON st.id=n.stock_id WHERE n.zone_id=z.id AND n.quantite>0 AND st.sandbox_id IS NULL) AS articles
        FROM zones_stockage z LEFT JOIN lieux l ON l.id=z.lieu_id LEFT JOIN lieux pl ON pl.id=l.racine_id ORDER BY z.par_defaut DESC, z.nom`));
    }
    need(ctx, "ref.w");
    if (method === "POST" && !b) {
      const body = await req.json(); const nom = String(body.nom || "").trim();
      if (!nom) fail(400, "Champ obligatoire : nom");
      if ((await q("SELECT 1 FROM zones_stockage WHERE lower(nom)=lower($1)", [nom])).length) fail(409, "Une zone porte déjà ce nom");
      const r = await q("INSERT INTO zones_stockage (nom, lieu_id, description) VALUES ($1,$2,$3) RETURNING id", [nom, body.lieu_id ? idOf(String(body.lieu_id)) : null, s(body.description)]);
      await log(ctx, "create", "zones", r[0].id, nom);
      return json({ id: r[0].id }, 201);
    }
    if (method === "PUT" && b) {
      const id = idOf(b); const body = await req.json(); const sets = [], vals = [];
      if (body.nom !== undefined) { const nom = String(body.nom).trim(); if (!nom) fail(400, "Nom invalide"); vals.push(nom); sets.push(`nom=$${vals.length}`); }
      if (body.lieu_id !== undefined) { vals.push(body.lieu_id ? idOf(String(body.lieu_id)) : null); sets.push(`lieu_id=$${vals.length}`); }
      if (body.description !== undefined) { vals.push(s(body.description)); sets.push(`description=$${vals.length}`); }
      if (body.actif !== undefined) { vals.push(!!body.actif); sets.push(`actif=$${vals.length}`); }
      if (!sets.length) fail(400, "Rien à modifier");
      vals.push(id);
      const r = await q(`UPDATE zones_stockage SET ${sets.join(",")} WHERE id=$${vals.length} AND NOT (par_defaut AND ${body.actif === false ? "TRUE" : "FALSE"}) RETURNING id`, vals);
      if (!r.length) fail(404, "Zone introuvable ou modification interdite");
      await log(ctx, "update", "zones", id);
      return json({ ok: true });
    }
    if (method === "DELETE" && b) {
      need(ctx, "del");
      const id = idOf(b);
      const z = (await q("SELECT par_defaut FROM zones_stockage WHERE id=$1", [id]))[0];
      if (!z) fail(404, "Zone introuvable");
      if (z.par_defaut) fail(409, "La zone par défaut ne peut pas être supprimée");
      if ((await q("SELECT 1 FROM stock_niveaux WHERE zone_id=$1 AND quantite>0 LIMIT 1", [id])).length) fail(409, "Cette zone contient du stock : transférez-le d'abord");
      await q("DELETE FROM stock_niveaux WHERE zone_id=$1", [id]);
      await q("DELETE FROM zones_stockage WHERE id=$1", [id]);
      await log(ctx, "delete", "zones", id);
      return json({ ok: true });
    }
  }

  if (a === "sandboxes") {
    need(ctx, "sandbox");
    const mineSql = me.role === "admin" ? "TRUE" : `s.formateur_id=${N(me.id)}`;
    if (method === "GET" && !b) {
      return json(await q(`SELECT s.*, sc.titre AS scenario, ${NAME("f")} AS formateur,
        (SELECT count(*)::int FROM users u WHERE u.sandbox_id=s.id AND u.role='apprenant') AS apprenants,
        (SELECT count(*)::int FROM equipements WHERE sandbox_id=s.id) AS equipements,
        (SELECT count(*)::int FROM interventions WHERE sandbox_id=s.id) AS interventions
        FROM sandboxes s LEFT JOIN scenarios sc ON sc.id=s.scenario_id LEFT JOIN users f ON f.id=s.formateur_id WHERE ${mineSql} ORDER BY s.id DESC`));
    }
    if (method === "POST" && !b) {
      const body = await req.json();
      const nom = String(body.nom || "").trim();
      if (!nom) fail(400, "Champ obligatoire : nom");
      const scid = body.scenario_id ? idOf(String(body.scenario_id)) : null;
      const sec = s(body.section);
      if (sec) { await ownSection(ctx, sec); await checkQuotaProjets(sec); }
      const ids = Array.isArray(body.apprenant_ids) ? body.apprenant_ids.map((x) => idOf(String(x))) : null;
      const row = (await q("INSERT INTO sandboxes (nom,description,formateur_id,scenario_id,cloner,section) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *", [nom, s(body.description), me.id, scid, !!body.cloner, sec]))[0];
      try { await fillSandbox(row, me.perimetre); }
      catch (e) { await q("DELETE FROM sandboxes WHERE id=$1", [row.id]); throw e; }
      let affectes = 0;
      if (sec) affectes = (await (ids
        ? q("UPDATE users SET sandbox_id=$1 WHERE role='apprenant' AND section=$2 AND id = ANY($3::int[]) RETURNING id", [row.id, sec, ids])
        : q("UPDATE users SET sandbox_id=$1 WHERE role='apprenant' AND section=$2 AND sandbox_id IS NULL RETURNING id", [row.id, sec]))).length;
      await log(ctx, "create", "sandboxes", row.id, sec ? `${nom} · ${sec}` : nom);
      return json({ id: row.id, affectes }, 201);
    }
    const id = idOf(b);
    const sb = await mySandbox(ctx, id);
    if (method === "POST" && c === "reset") {
      const body = await req.json().catch(() => ({}));
      if (body.scenario_id !== undefined) { await q("UPDATE sandboxes SET scenario_id=$1 WHERE id=$2", [body.scenario_id ? idOf(String(body.scenario_id)) : null, id]); sb.scenario_id = body.scenario_id ? idOf(String(body.scenario_id)) : null; }
      await wipeSandbox(id);
      await fillSandbox(sb, me.perimetre);
      await log(ctx, "reset", "sandboxes", id);
      return json({ ok: true });
    }
    if (method === "PUT" && !c) {
      const body = await req.json();
      const sets = [], vals = [];
      if (body.nom !== undefined) { vals.push(String(body.nom).trim()); sets.push(`nom=$${vals.length}`); }
      if (body.description !== undefined) { vals.push(s(body.description)); sets.push(`description=$${vals.length}`); }
      if (body.actif !== undefined) { vals.push(!!body.actif); sets.push(`actif=$${vals.length}`); }
      if (body.actif === true && !sb.actif && sb.section) await checkQuotaProjets(sb.section, id);
      if (body.section !== undefined) {
        const sec = s(body.section);
        if (sec) { await ownSection(ctx, sec); if (sec !== sb.section) await checkQuotaProjets(sec, id); }
        if (sec !== sb.section) await q("UPDATE users SET sandbox_id=NULL WHERE sandbox_id=$1 AND role='apprenant'", [id]);
        vals.push(sec); sets.push(`section=$${vals.length}`);
        if (sec && sec !== sb.section) await q("UPDATE users SET sandbox_id=$1 WHERE role='apprenant' AND section=$2 AND sandbox_id IS NULL", [id, sec]);
      }
      if (!sets.length) fail(400, "Rien à modifier");
      vals.push(id);
      await q(`UPDATE sandboxes SET ${sets.join(",")} WHERE id=$${vals.length}`, vals);
      return json({ ok: true });
    }
    if (c === "membres" && method === "GET") {
      if (!sb.section) return json([]);
      return json(await q(`SELECT u.id, TRIM(u.nom || ' ' || COALESCE(u.prenom,'')) AS nom, u.sandbox_id, p.nom AS projet FROM users u LEFT JOIN sandboxes p ON p.id=u.sandbox_id
        WHERE u.role='apprenant' AND u.section=$1 ORDER BY u.nom`, [sb.section]));
    }
    if (c === "membres" && method === "PUT") {
      if (!sb.section) fail(400, "Ce projet n'est rattaché à aucune section");
      const body = await req.json();
      const ids = (Array.isArray(body.ids) ? body.ids : []).map((x) => idOf(String(x)));
      await q("UPDATE users SET sandbox_id=NULL WHERE sandbox_id=$1 AND role='apprenant' AND NOT (id = ANY($2::int[]))", [id, ids]);
      const n = (await q("UPDATE users SET sandbox_id=$1 WHERE role='apprenant' AND section=$2 AND id = ANY($3::int[]) RETURNING id", [id, sb.section, ids])).length;
      await log(ctx, "update", "sandboxes", id, `${n} membre(s)`);
      return json({ membres: n });
    }
    if (method === "POST" && c === "liberer") {
      const n = (await q("UPDATE users SET sandbox_id=NULL WHERE sandbox_id=$1 AND role='apprenant' RETURNING id", [id])).length;
      await q("UPDATE sandboxes SET section=NULL WHERE id=$1", [id]);
      await log(ctx, "update", "sandboxes", id, `libération de ${n} apprenti(s)`);
      return json({ liberes: n });
    }
    if (method === "GET" && c === "bilan") {
      const rows = await q(`SELECT u.id, TRIM(u.nom || ' ' || u.prenom) AS nom, u.last_login,
        (SELECT count(*)::int FROM interventions i WHERE i.sandbox_id=$1 AND i.demandeur_id=u.id) AS demandees,
        (SELECT count(*)::int FROM interventions i WHERE i.sandbox_id=$1 AND i.assigne_id=u.id) AS assignees,
        (SELECT count(*)::int FROM interventions i WHERE i.sandbox_id=$1 AND i.statut='terminee' AND (i.assigne_id=u.id OR i.demandeur_id=u.id)) AS terminees,
        (SELECT count(*)::int FROM intervention_commentaires cm JOIN interventions i ON i.id=cm.intervention_id WHERE i.sandbox_id=$1 AND cm.user_id=u.id) AS commentaires,
        (SELECT count(*)::int FROM journal j WHERE j.sandbox_id=$1 AND j.user_id=u.id) AS actions
        FROM users u WHERE u.sandbox_id=$1 AND u.role='apprenant' ORDER BY u.nom`, [id]);
      return json({ sandbox: sb, apprenants: rows });
    }
    if (method === "DELETE" && !c) {
      if (sb.section) await q("UPDATE users SET sandbox_id=NULL WHERE sandbox_id=$1 AND role='apprenant'", [id]);
      else await q("DELETE FROM users WHERE sandbox_id=$1 AND role='apprenant'", [id]);
      await q("DELETE FROM journal WHERE sandbox_id=$1", [id]);
      await q("DELETE FROM sandboxes WHERE id=$1", [id]);
      await log(ctx, "delete", "sandboxes", id, sb.nom);
      return json({ ok: true });
    }
  }

  // ---------- Actions spécifiques
  if (a === "equipements" && b === "par-code" && c && method === "GET") {
    const d = RES.equipements;
    const r = (await q(`SELECT e.id FROM equipements e ${whereOf(ctx, "equipements", ["upper(e.code)=upper($1)"])}`, [decodeURIComponent(c)]))[0];
    return r ? json({ id: r.id }) : fail(404, "Aucun équipement avec ce code");
  }
  if (a === "equipements" && c === "fiche" && method === "GET") {
    const id = idOf(b);
    const equipement = await getOne(ctx, "equipements", id);
    if (!equipement) fail(404, "Équipement introuvable");
    const interventions = await q(`${RES.interventions.select} ${RES.interventions.from} ${whereOf(ctx, "interventions", ["i.equipement_id=$1"])} ORDER BY i.date_demande DESC LIMIT 50`, [id]);
    const plans = ctx.me.role === "prestataire" ? [] : await q(`${RES.plans.select} ${RES.plans.from} ${whereOf(ctx, "plans", ["p.equipement_id=$1"])} ORDER BY p.prochaine_date`, [id]);
    const compteurs = ctx.me.role === "prestataire" ? [] : await q(`${RES.compteurs.select} ${RES.compteurs.from} ${whereOf(ctx, "compteurs", ["k.equipement_id=$1"])} ORDER BY k.nom`, [id]);
    const sous_ensembles = await q(`SELECT e.id, e.code, e.nom, e.statut, (SELECT count(*)::int FROM equipements x WHERE x.parent_id=e.id) AS nb_sous ${RES.equipements.from} ${whereOf(ctx, "equipements", ["e.parent_id=$1"])} ORDER BY e.code`, [id]);
    const ancetres = equipement.parent_id ? await q("WITH RECURSIVE anc AS (SELECT id, code, nom, parent_id, 1 AS n FROM equipements WHERE id=$1 UNION ALL SELECT e.id, e.code, e.nom, e.parent_id, anc.n + 1 FROM equipements e JOIN anc ON e.id = anc.parent_id WHERE anc.n < 10) SELECT id, code, nom FROM anc ORDER BY n DESC", [equipement.parent_id]) : [];
    return json({ equipement, interventions, plans, compteurs, sous_ensembles, ancetres });
  }

  if (a === "stocks" && c === "mouvements" && method === "GET") {
    const id = idOf(b);
    if (!(await getOne(ctx, "stocks", id))) fail(404, "Introuvable");
    return json(await q(`SELECT m.*, ${NAME("u")} AS utilisateur FROM mouvements_stock m LEFT JOIN users u ON u.id=m.user_id WHERE m.stock_id=$1 ORDER BY m.id DESC LIMIT 100`, [id]));
  }
  if (a === "stocks" && c === "niveaux" && method === "GET") {
    const id = idOf(b);
    if (!(await getOne(ctx, "stocks", id))) fail(404, "Introuvable");
    return json(await q(`SELECT z.id AS zone_id, z.nom AS zone, COALESCE(n.quantite,0) AS quantite FROM zones_stockage z LEFT JOIN stock_niveaux n ON n.zone_id=z.id AND n.stock_id=$1 WHERE z.actif OR n.quantite>0 ORDER BY (COALESCE(n.quantite,0)>0) DESC, z.nom`, [id]));
  }
  if (a === "stocks" && c === "mouvement" && method === "POST") {
    need(ctx, "st.w");
    const id = idOf(b);
    if (!(await getOne(ctx, "stocks", id))) fail(404, "Article introuvable");
    const body = await req.json();
    const delta = Number(String(body.delta).replace(",", "."));
    if (!Number.isFinite(delta) || delta === 0) fail(400, "Quantité invalide");
    const r = await moveStock(ctx, id, body.zone_id, delta, String(body.motif || "").trim() || null);
    await log(ctx, "mouvement", "stocks", id, `${delta > 0 ? "+" : ""}${delta}`);
    return json({ quantite: r.quantite });
  }
  if (a === "stocks" && c === "transfert" && method === "POST") {
    need(ctx, "st.w");
    const id = idOf(b);
    if (!(await getOne(ctx, "stocks", id))) fail(404, "Article introuvable");
    const body = await req.json();
    const qte = Number(String(body.quantite).replace(",", "."));
    if (!Number.isFinite(qte) || qte <= 0) fail(400, "Quantité invalide");
    if (!body.de || !body.vers) fail(400, "Zones de départ et d'arrivée obligatoires");
    const de = idOf(String(body.de)), vers = idOf(String(body.vers));
    if (de === vers) fail(400, "Les deux zones sont identiques");
    const zs = await q("SELECT id, nom FROM zones_stockage WHERE id IN ($1,$2) AND actif", [de, vers]);
    if (zs.length !== 2) fail(404, "Zone de stockage introuvable");
    const nm = (zid) => zs.find((z) => z.id === zid).nom;
    await moveStock(ctx, id, de, -qte, `Transfert vers ${nm(vers)}`);
    await moveStock(ctx, id, vers, qte, `Transfert depuis ${nm(de)}`);
    await log(ctx, "transfert", "stocks", id, `${qte} ${nm(de)} → ${nm(vers)}`);
    return json({ ok: true });
  }

  if (a === "interventions" && c === "detail" && method === "GET") {
    const id = idOf(b);
    const intervention = await getOne(ctx, "interventions", id);
    if (!intervention) fail(404, "Intervention introuvable");
    const commentaires = await q(`SELECT c.*, ${NAME("u")} AS auteur FROM intervention_commentaires c LEFT JOIN users u ON u.id=c.user_id WHERE c.intervention_id=$1 ORDER BY c.id`, [id]);
    const pieces = await q(`SELECT m.id, m.delta, m.created_at, s.reference, s.designation, s.unite FROM mouvements_stock m JOIN stocks s ON s.id=m.stock_id WHERE m.intervention_id=$1 ORDER BY m.id`, [id]);
    const sg = (await q(`SELECT g.signataire, g.image, g.created_at, ${NAME("u")} AS auteur FROM interventions_signatures g LEFT JOIN users u ON u.id=g.user_id WHERE g.intervention_id=$1`, [id]))[0] || null;
    return json({ intervention, commentaires, pieces, signature: sg });
  }
  // Signature du demandeur : image PNG (dessinée ou nom saisi), une seule par intervention, non modifiable. Le demandeur ou un pilote peut signer.
  if (a === "interventions" && c === "signature" && method === "POST") {
    need(ctx, "iv.w", "iv.own", "iv.c");
    const id = idOf(b);
    const iv = await getOne(ctx, "interventions", id);
    if (!iv) fail(404, "Intervention introuvable");
    if (!has(ctx, "iv.w") && iv.demandeur_id !== me.id) fail(403, "Seul le demandeur peut signer sa demande");
    const body = await req.json().catch(() => ({}));
    const signataire = String(body.signataire || "").trim().slice(0, 120);
    const image = String(body.image || "");
    if (!signataire) fail(400, "Indiquez le nom du signataire");
    if (!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image) || image.length > 200000) fail(400, "Signature invalide (image PNG de 150 Ko maximum)");
    if (Buffer.from(image.slice(22, 60), "base64").subarray(0, 4).toString("hex") !== "89504e47") fail(400, "Signature invalide (image PNG attendue)");
    const r = await q("INSERT INTO interventions_signatures (intervention_id, signataire, image, user_id) VALUES ($1,$2,$3,$4) ON CONFLICT (intervention_id) DO NOTHING RETURNING intervention_id", [id, signataire, image, me.id]);
    if (!r.length) fail(409, "Cette intervention est déjà signée");
    await log(ctx, "signature", "interventions", id, signataire);
    return json({ ok: true }, 201);
  }
  // Traitement d'une demande (CDC 5.3) : accepter, refuser avec motif, demander un complément ; le demandeur répond.
  if (a === "interventions" && c === "decision" && method === "POST") {
    need(ctx, "iv.w", "iv.own", "iv.c");
    const id = idOf(b), body = await req.json(), act = String(body.action || ""), motif = String(body.motif || "").trim().slice(0, 1000);
    const iv = await getOne(ctx, "interventions", id);
    if (!iv) fail(404, "Intervention introuvable");
    if (iv.statut !== "demandee") fail(409, "Seule une demande en attente peut être traitée");
    let note, objet;
    if (act === "repondre") {
      if (!has(ctx, "iv.w") && iv.demandeur_id !== me.id) fail(403, "Seul le demandeur peut répondre");
      if (!iv.complement_demande) fail(409, "Aucun complément n'est demandé");
      if (!motif) fail(400, "Réponse vide");
      await q("UPDATE interventions SET complement_demande=NULL, updated_at=now() WHERE id=$1", [id]);
      note = `Complément apporté : ${motif}`;
    } else {
      need(ctx, "iv.w");
      if (act === "accepter") {
        const date = body.date_prevue ? String(body.date_prevue) : null;
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(400, "Date prévue invalide");
        const assigne = body.assigne_id ? idOf(String(body.assigne_id)) : null;
        if (assigne && !(await q("SELECT 1 FROM users WHERE id=$1 AND actif", [assigne])).length) fail(400, "Personne assignée introuvable");
        await q("UPDATE interventions SET statut='planifiee', date_prevue=COALESCE($2::date, date_prevue), assigne_id=COALESCE($3::int, assigne_id), complement_demande=NULL, updated_at=now() WHERE id=$1", [id, date, assigne]);
        note = "Demande acceptée et planifiée."; objet = "acceptée";
      } else if (act === "refuser") {
        if (!motif) fail(400, "Indiquez le motif du refus");
        await q("UPDATE interventions SET statut='annulee', refus_motif=$2, complement_demande=NULL, updated_at=now() WHERE id=$1", [id, motif]);
        note = `Demande refusée : ${motif}`; objet = "refusée";
      } else if (act === "complement") {
        if (!motif) fail(400, "Précisez le complément attendu");
        await q("UPDATE interventions SET complement_demande=$2, updated_at=now() WHERE id=$1", [id, motif]);
        note = `Complément demandé : ${motif}`; objet = "à compléter";
      } else fail(400, "Action inconnue");
    }
    await q("INSERT INTO intervention_commentaires (intervention_id, user_id, texte) VALUES ($1,$2,$3)", [id, me.id, note]);
    await log(ctx, `demande_${act}`, "interventions", id, note.slice(0, 200));
    // prévenir le demandeur par e-mail (hors bac à sable) ; l'échec d'envoi ne bloque pas la décision
    if (objet && !ctx.sb && iv.demandeur_id && iv.demandeur_id !== me.id && mailOk()) {
      const d = (await q("SELECT email, nom, prenom FROM users WHERE id=$1 AND actif AND notif AND email LIKE '%@%'", [iv.demandeur_id]))[0];
      if (d) await envoyerMail({ to: d.email, nom: `${d.prenom || ""} ${d.nom}`.trim(), sujet: `GMAO Promeo · Votre demande « ${iv.titre} » est ${objet}`,
        html: `<p>Bonjour ${escH(d.prenom || d.nom)},</p><p>Votre demande « ${escH(iv.titre)} » est <b>${objet}</b>.</p><p>${escH(note)}</p><p><a href="${escH(process.env.APP_URL || new URL(req.url).origin)}">Ouvrir GMAO Promeo</a></p>${signatureHtml()}`,
        text: `Bonjour ${d.prenom || d.nom},\n\nVotre demande « ${iv.titre} » est ${objet}.\n${note}\n\n${process.env.APP_URL || new URL(req.url).origin}\n\n${SIGNATURE_TXT}` }).catch(() => {});
    }
    return json(await getOne(ctx, "interventions", id));
  }

  if (a === "interventions" && c === "commentaires" && method === "POST") {
    need(ctx, "iv.w", "iv.own", "iv.c");
    const id = idOf(b);
    const iv = await getOne(ctx, "interventions", id);
    if (!iv) fail(404, "Intervention introuvable");
    if (!has(ctx, "iv.w") && !has(ctx, "iv.own") && iv.demandeur_id !== me.id) fail(403, "Vous ne pouvez commenter que vos demandes");
    const texte = String((await req.json()).texte || "").trim();
    if (!texte) fail(400, "Commentaire vide");
    await q("INSERT INTO intervention_commentaires (intervention_id, user_id, texte) VALUES ($1,$2,$3)", [id, me.id, texte]);
    return json({ ok: true }, 201);
  }
  if (a === "interventions" && c === "pieces" && method === "POST") {
    need(ctx, "iv.w");
    const id = idOf(b);
    if (!(await getOne(ctx, "interventions", id))) fail(404, "Intervention introuvable");
    const body = await req.json();
    const qte = Number(String(body.quantite).replace(",", "."));
    const stockId = idOf(String(body.stock_id));
    if (!Number.isFinite(qte) || qte <= 0) fail(400, "Quantité invalide");
    if (!(await getOne(ctx, "stocks", stockId))) fail(404, "Article introuvable");
    await moveStock(ctx, stockId, body.zone_id, -qte, `Intervention #${id}`, id);
    await log(ctx, "consommation", "interventions", id, `stock ${stockId} -${qte}`);
    return json({ ok: true }, 201);
  }

  // ---------- Compteurs : historique et relevés (un relevé peut déclencher des plans préventifs)
  if (a === "compteurs" && b && c === "releves") {
    if (ctx.me.role === "prestataire") fail(403, "Droits insuffisants");
    const id = idOf(b);
    const cpt = await getOne(ctx, "compteurs", id);
    if (!cpt) fail(404, "Compteur introuvable");
    if (method === "GET") return json(await q(`SELECT r.*, ${NAME("u")} AS auteur FROM releves_compteur r LEFT JOIN users u ON u.id=r.user_id WHERE r.compteur_id=$1 ORDER BY r.id DESC LIMIT 100`, [id]));
    if (method !== "POST") fail(405, "Méthode non supportée");
    need(ctx, "iv.w", "eq.w");
    const body = await req.json();
    const brut = String(body.valeur ?? "").trim().replace(",", ".");
    const valeur = Number(brut);
    if (brut === "" || !Number.isFinite(valeur) || valeur < 0 || valeur > 1e9) fail(400, "Valeur de relevé invalide");
    if (!cpt.actif) fail(409, "Ce compteur est désactivé");
    const correction = body.correction === true || body.correction === "true";
    if (valeur < Number(cpt.valeur) && !correction) fail(400, `Le relevé (${valeur}) est inférieur à la valeur actuelle (${Number(cpt.valeur)}). S'il s'agit d'une erreur de saisie, cochez « Correction ».`);
    const date = body.date ? (/^\d{4}-\d{2}-\d{2}$/.test(String(body.date)) ? String(body.date) : fail(400, "Date invalide")) : null;
    const note = s(body.note) ? String(body.note).slice(0, 300) : null;
    const maj = await q(
      `UPDATE compteurs SET valeur=$2, derniere_date=COALESCE($3::date, current_date)
       WHERE id=$1 AND COALESCE($3::date, current_date) <= current_date AND ($4::bool OR derniere_date IS NULL OR derniere_date <= COALESCE($3::date, current_date)) RETURNING id`,
      [id, valeur, date, correction]);
    if (!maj.length) fail(400, "Date invalide : elle ne peut être ni dans le futur ni antérieure au dernier relevé");
    await q("INSERT INTO releves_compteur (compteur_id, valeur, date_releve, user_id, note, correction) VALUES ($1,$2,COALESCE($3::date, current_date),$4,$5,$6)", [id, valeur, date, me.id, note, correction]);
    const dus = await q("SELECT id FROM plans_preventifs WHERE compteur_id=$1 AND actif AND prochain_compteur IS NOT NULL AND prochain_compteur <= $2::numeric", [id, valeur]);
    const generees = [];
    for (const d2 of dus) { const iid = await genererPlan(d2.id, me.id); if (iid) generees.push(iid); }
    await log(ctx, "releve", "compteurs", id, `${valeur}${generees.length ? " · " + generees.length + " intervention(s)" : ""}`);
    return json({ compteur: await getOne(ctx, "compteurs", id), generees }, 201);
  }

  if (a === "plans" && b === "generer-dus" && method === "POST") {
    need(ctx, "pl.w");
    const dus = await q(`SELECT p.id FROM plans_preventifs p JOIN equipements e ON e.id=p.equipement_id ${whereOf(ctx, "plans", ["p.actif", DU])}`);
    let n = 0;
    for (const d of dus) if (await genererPlan(d.id, me.id)) n++;
    await log(ctx, "generer", "plans", null, `${n} interventions`);
    return json({ generees: n });
  }
  if (a === "plans" && c === "generer" && method === "POST") {
    need(ctx, "pl.w");
    const id = idOf(b);
    if (!(await getOne(ctx, "plans", id))) fail(404, "Plan introuvable");
    const iid = await genererPlan(id, me.id);
    if (!iid) fail(404, "Plan introuvable ou inactif");
    await log(ctx, "generer", "plans", id, `intervention #${iid}`);
    return json({ intervention_id: iid }, 201);
  }

  // ---------- Import CSV d'équipements (le CSV est lu par le navigateur ; ici validation + création, ligne par ligne)
  if (a === "equipements" && b === "import" && method === "POST") {
    need(ctx, "eq.w");
    if (ctx.propose) fail(403, "L'import n'est pas disponible en production pour un apprenti (utilisez votre bac à sable)");
    const body = await req.json();
    const lignes = Array.isArray(body.rows) ? body.rows : fail(400, "Aucune ligne à importer");
    if (!lignes.length) fail(400, "Aucune ligne à importer");
    if (lignes.length > 500) fail(400, "500 lignes maximum par import");
    const simuler = body.simuler !== false;
    const nz = (v) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
    const MAP = {
      domaine: { pedagogique: "pedagogique", pedago: "pedagogique", batiment: "batiment", bat: "batiment" },
      statut: { "en service": "en_service", en_service: "en_service", "en panne": "en_panne", en_panne: "en_panne", "en maintenance": "en_maintenance", en_maintenance: "en_maintenance", "hors service": "hors_service", hors_service: "hors_service" },
      criticite: { faible: "faible", normale: "normale", haute: "haute", critique: "critique" },
    };
    const dateOf = (v, nom) => { const t = String(v ?? "").trim(); if (!t) return null; let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) { const f = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/); if (f) m = [0, f[3], f[2].padStart(2, "0"), f[1].padStart(2, "0")]; } if (!m || Number.isNaN(Date.parse(`${m[1]}-${m[2]}-${m[3]}`))) throw new Error(`${nom} : date invalide « ${t} » (JJ/MM/AAAA attendu)`); return `${m[1]}-${m[2]}-${m[3]}`; };
    const lieuxAll = await q("SELECT id, nom, parent_id FROM lieux");
    const cats = await q("SELECT id, nom, domaine FROM categories");
    const codes = new Set((await q("SELECT code FROM equipements")).map((r) => nz(r.code)));
    const vus = new Set();
    const rapport = { total: lignes.length, valides: 0, crees: 0, erreurs: [], simulation: simuler };
    for (let n = 0; n < lignes.length; n++) {
      const l = lignes[n] || {}, num = n + 2; // n° de ligne dans le fichier (1 = en-têtes)
      try {
        const nom = s(l.nom); if (!nom) throw new Error("nom obligatoire");
        let domaine = nz(l.domaine) ? MAP.domaine[nz(l.domaine)] : (ctx.me.perimetre !== "tous" ? ctx.me.perimetre : null);
        if (!domaine) throw new Error(nz(l.domaine) ? `domaine inconnu « ${l.domaine} » (pédagogique ou bâtiment)` : "domaine obligatoire (pédagogique ou bâtiment)");
        checkDomain(ctx, domaine);
        const statut = nz(l.statut) ? MAP.statut[nz(l.statut)] : "en_service"; if (!statut) throw new Error(`statut inconnu « ${l.statut} »`);
        const criticite = nz(l.criticite) ? MAP.criticite[nz(l.criticite)] : "normale"; if (!criticite) throw new Error(`criticité inconnue « ${l.criticite} »`);
        let code = s(l.code) ? String(l.code).trim().slice(0, 40) : null;
        if (code) { if (codes.has(nz(code)) || vus.has(nz(code))) throw new Error(`code « ${code} » déjà utilisé`); vus.add(nz(code)); }
        const prix = nz(l.prix_achat) ? Number(String(l.prix_achat).replace(/\s/g, "").replace(",", ".").replace("€", "")) : null;
        if (prix !== null && (!Number.isFinite(prix) || prix < 0)) throw new Error(`prix d'achat invalide « ${l.prix_achat} »`);
        const f = { date_mise_service: dateOf(l.date_mise_service, "mise en service"), date_achat: dateOf(l.date_achat, "date d'achat"), fin_garantie: dateOf(l.fin_garantie, "fin de garantie") };
        // Site / espace : on rattache à l'existant ; sinon création si le profil peut gérer les référentiels
        let lieuId = null; const siteN = s(l.site), espN = s(l.espace);
        if (espN && !siteN) throw new Error("espace indiqué sans site");
        if (siteN) {
          let site = lieuxAll.find((x) => !x.parent_id && nz(x.nom) === nz(siteN));
          if (!site) { if (!has(ctx, "ref.w")) throw new Error(`site « ${siteN} » inconnu`); if (!simuler) { const r = await q("INSERT INTO lieux (nom) VALUES ($1) RETURNING id, nom, parent_id", [siteN]); site = r[0]; lieuxAll.push(site); } else site = { id: null, nom: siteN }; }
          lieuId = site.id;
          if (espN) {
            let esp = lieuxAll.find((x) => x.parent_id === site.id && site.id && nz(x.nom) === nz(espN));
            if (!esp) { if (!has(ctx, "ref.w")) throw new Error(`espace « ${espN} » inconnu dans ${siteN}`); if (!simuler) { const r = await q("INSERT INTO lieux (nom, parent_id) VALUES ($1,$2) RETURNING id, nom, parent_id", [espN, site.id]); esp = r[0]; lieuxAll.push(esp); } else esp = { id: null }; }
            lieuId = esp.id;
          }
        }
        let catId = null;
        if (s(l.categorie)) {
          let c = cats.find((x) => x.domaine === domaine && nz(x.nom) === nz(l.categorie));
          if (!c) { if (!has(ctx, "ref.w")) throw new Error(`catégorie « ${l.categorie} » inconnue`); if (!simuler) { const r = await q("INSERT INTO categories (nom, domaine) VALUES ($1,$2) RETURNING id, nom, domaine", [String(l.categorie).trim(), domaine]); c = r[0]; cats.push(c); } else c = { id: null }; }
          catId = c.id;
        }
        rapport.valides++;
        if (simuler) continue;
        const nid = Number((await q("SELECT nextval(pg_get_serial_sequence('equipements','id')) AS id"))[0].id);
        code = code || `${domaine === "batiment" ? "BAT" : "PED"}-${String(nid).padStart(4, "0")}`;
        const txt = (k) => { const v = s(l[k]); return v === null ? null : String(v).trim().slice(0, 500); };
        await q(`INSERT INTO equipements (id,code,nom,domaine,categorie_id,lieu_id,marque,modele,numero_serie,date_mise_service,statut,criticite,notes,date_achat,prix_achat,fournisseur,fin_garantie,contrat_maintenance,sandbox_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
          [nid, code, nom.slice(0, 200), domaine, catId, lieuId, txt("marque"), txt("modele"), txt("numero_serie"), f.date_mise_service, statut, criticite, s(l.notes), f.date_achat, prix, txt("fournisseur"), f.fin_garantie, txt("contrat_maintenance"), ctx.sb ?? null]);
        rapport.crees++;
      } catch (e) { rapport.erreurs.push({ ligne: num, message: e.message || String(e) }); }
    }
    if (!simuler) await log(ctx, "import", "equipements", null, `${rapport.crees} créé(s), ${rapport.erreurs.length} erreur(s)`);
    return json(rapport);
  }

  // ---------- Fournisseurs : fiche (historique d'interventions, contrats, évaluations) et évaluations
  if (a === "fournisseurs" && b && c === "fiche" && method === "GET") {
    need(ctx, "eq.w", "st.w", "ach", "journal");
    const id = idOf(b);
    const f = (await q(`${RES.fournisseurs.select} ${RES.fournisseurs.from} WHERE f.id=$1`, [id]))[0];
    if (!f) fail(404, "Introuvable");
    const wI = whereOf(ctx, "interventions", ["i.fournisseur_id=$1"]);
    const [stats, interventions, contrats, evaluations] = await Promise.all([
      q(`SELECT count(*)::int AS nb, count(*) FILTER (WHERE i.statut='terminee')::int AS terminees, COALESCE(sum(i.cout_externe),0)::float8 AS cout_externe,
          round((avg(extract(epoch FROM (i.date_cloture - i.date_demande))/3600) FILTER (WHERE i.statut='terminee' AND i.date_cloture IS NOT NULL))::numeric,1)::float8 AS delai_moyen_h ${RES.interventions.from} ${wI}`, [id]),
      q(`${RES.interventions.select} ${RES.interventions.from} ${wI} ORDER BY i.date_demande DESC LIMIT 30`, [id]),
      has(ctx, "ach") || has(ctx, "journal") ? q(`${RES.contrats.select} ${RES.contrats.from} ${whereOf(ctx, "contrats", ["ct.fournisseur_id=$1"])} ORDER BY ct.actif DESC, ct.date_fin NULLS LAST`, [id]) : [],
      q(`SELECT ev.id, ev.note, ev.commentaire, ev.created_at, ev.intervention_id, ${NAME("u")} AS auteur FROM fournisseur_evaluations ev LEFT JOIN users u ON u.id=ev.user_id WHERE ev.fournisseur_id=$1 ORDER BY ev.id DESC LIMIT 30`, [id]),
    ]);
    const sla = contrats.reduce((n, c2) => n + (c2.sla_depasses || 0), 0);
    return json({ fournisseur: f, stats: { ...stats[0], sla_depasses: sla }, interventions, contrats, evaluations });
  }
  if (a === "fournisseurs" && b && c === "evaluations" && method === "POST") {
    need(ctx, "ref.w", "ach");
    const id = idOf(b); const body = await req.json();
    const note = parseInt(body.note, 10);
    if (!(note >= 1 && note <= 5)) fail(400, "Note de 1 à 5 attendue");
    if (!(await q("SELECT 1 FROM fournisseurs WHERE id=$1", [id])).length) fail(404, "Fournisseur introuvable");
    let iid = null;
    if (body.intervention_id) { iid = idOf(String(body.intervention_id)); if (!(await getOne(ctx, "interventions", iid))) fail(400, "Intervention introuvable"); }
    const com = String(body.commentaire ?? "").trim().slice(0, 1000) || null;
    const r = await q("INSERT INTO fournisseur_evaluations (fournisseur_id, note, commentaire, intervention_id, user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id", [id, note, com, iid, me.id]);
    await log(ctx, "create", "fournisseurs", id, `évaluation ${note}/5`);
    return json({ id: r[0].id }, 201);
  }
  if (a === "fournisseurs" && b && c === "evaluations" && segs[3] && method === "DELETE") {
    need(ctx, "del");
    const r = await q("DELETE FROM fournisseur_evaluations WHERE id=$1 AND fournisseur_id=$2 RETURNING id", [idOf(segs[3]), idOf(b)]);
    if (!r.length) fail(404, "Évaluation introuvable");
    await log(ctx, "delete", "fournisseurs", idOf(b), "évaluation supprimée");
    return json({ ok: true });
  }

  // ---------- Contrats de maintenance : fiche, équipements couverts, SLA
  if (a === "contrats" && b && c === "fiche" && method === "GET") {
    need(ctx, "ach", "journal");
    const id = idOf(b);
    const ct = await getOne(ctx, "contrats", id);
    if (!ct) fail(404, "Introuvable");
    const [equipements, interventions] = await Promise.all([
      q(`SELECT e.id, e.code, e.nom, e.statut, e.domaine, l.chemin AS lieu ${RES.equipements.from} ${whereOf(ctx, "equipements", ["e.contrat_id=$1"])} ORDER BY e.code LIMIT 500`, [id]),
      q(`${RES.interventions.select}, (i.type='curatif' AND $2::float8 IS NOT NULL AND COALESCE(i.date_cloture, now()) > i.date_demande + ($2::float8 * interval '1 hour')) AS sla_depassee ${RES.interventions.from} ${whereOf(ctx, "interventions", ["e.contrat_id=$1"])} ORDER BY i.date_demande DESC LIMIT 50`, [id, ct.sla_delai_h]),
    ]);
    return json({ contrat: ct, equipements, interventions });
  }
  if (a === "contrats" && b && c === "equipements" && method === "POST") {
    need(ctx, "ref.w");
    const id = idOf(b); const body = await req.json();
    if (!(await getOne(ctx, "contrats", id))) fail(404, "Introuvable");
    const ids = (arr) => [...new Set((Array.isArray(arr) ? arr : []).map((x) => parseInt(x, 10)).filter(Number.isInteger))].slice(0, 500);
    const ajouter = ids(body.ajouter), retirer = ids(body.retirer);
    if (ajouter.length) {
      const ok = (await q(`SELECT e.id ${RES.equipements.from} ${whereOf(ctx, "equipements", ["e.id = ANY($1::int[])"])}`, [ajouter])).map((r) => r.id);
      if (ok.length !== ajouter.length) fail(400, "Équipement introuvable ou hors de votre périmètre");
      await q("UPDATE equipements SET contrat_id=$1, updated_at=now() WHERE id = ANY($2::int[])", [id, ok]);
    }
    if (retirer.length) await q("UPDATE equipements SET contrat_id=NULL, updated_at=now() WHERE contrat_id=$1 AND id = ANY($2::int[])", [id, retirer]);
    await log(ctx, "update", "contrats", id, `+${ajouter.length} / -${retirer.length} équipement(s)`);
    return json({ ok: true, ajoutes: ajouter.length, retires: retirer.length });
  }

  // ---------- Achats : suggestions de réapprovisionnement, demandes d'achat (brouillon → validation → commande → réception)
  if (a === "achats") {
    if (ctx.sb || ctx.propose) fail(403, "Les achats ne sont pas disponibles dans un bac à sable ni pour un apprenti");
    need(ctx, "ach", "journal");
    const perim = ctx.me.perimetre === "tous" ? null : PERIM(ctx.me.perimetre);
    const t = (v, n) => { const x = String(v ?? "").trim(); return x ? x.slice(0, n) : null; };
    const DA_COLS = `da.id, da.numero, da.fournisseur_id, da.domaine, da.statut, da.objet, da.notes, da.date_souhaitee, da.demandeur_id, da.valide_par, da.valide_le, da.motif_refus, da.numero_commande, da.date_commande, da.created_at, da.updated_at`;
    const DA_SEL = `SELECT ${DA_COLS}, f.nom AS fournisseur, f.email AS fournisseur_email, f.telephone AS fournisseur_telephone, ${NAME("d")} AS demandeur, ${NAME("v")} AS valideur,
      (SELECT count(*)::int FROM demandes_achat_lignes l WHERE l.da_id=da.id) AS nb_lignes,
      COALESCE((SELECT sum(l.quantite * COALESCE(l.prix_unitaire,0)) FROM demandes_achat_lignes l WHERE l.da_id=da.id),0)::float8 AS total,
      (SELECT count(*)::int FROM demandes_achat_lignes l WHERE l.da_id=da.id AND l.prix_unitaire IS NULL) AS sans_prix
      FROM demandes_achat da LEFT JOIN fournisseurs f ON f.id=da.fournisseur_id LEFT JOIN users d ON d.id=da.demandeur_id LEFT JOIN users v ON v.id=da.valide_par`;
    const daw = (extra = []) => { const w = [...extra]; if (perim) w.push(`da.domaine='${perim}'`); return w.length ? "WHERE " + w.join(" AND ") : ""; };
    const getDA = async (id) => {
      const da = (await q(`${DA_SEL} ${daw(["da.id=$1"])}`, [id]))[0];
      if (!da) return null;
      da.lignes = await q("SELECT l.id, l.stock_id, l.reference, l.designation, l.unite, l.quantite::float8 AS quantite, l.quantite_recue::float8 AS quantite_recue, l.prix_unitaire::float8 AS prix_unitaire FROM demandes_achat_lignes l WHERE l.da_id=$1 ORDER BY l.position, l.id", [id]);
      return da;
    };
    const lignesOf = async (arr) => {
      if (!Array.isArray(arr) || !arr.length) fail(400, "Ajoutez au moins une ligne");
      if (arr.length > 100) fail(400, "100 lignes au maximum");
      const out = [];
      for (const [i, l] of arr.entries()) {
        const n = i + 1;
        let designation = t(l.designation, 200), reference = t(l.reference, 80), unite = t(l.unite, 20);
        const sid = l.stock_id ? idOf(String(l.stock_id)) : null;
        let prix = l.prix_unitaire === undefined || l.prix_unitaire === null || l.prix_unitaire === "" ? null : Number(String(l.prix_unitaire).replace(",", "."));
        if (sid) {
          const st = (await q("SELECT reference, designation, unite, prix_unitaire::float8 AS prix FROM stocks WHERE id=$1 AND sandbox_id IS NULL", [sid]))[0];
          if (!st) fail(400, `Ligne ${n} : article de stock introuvable`);
          designation = designation || st.designation; reference = reference || st.reference; unite = unite || st.unite;
          if (prix === null && (l.prix_unitaire === undefined || l.prix_unitaire === null || l.prix_unitaire === "")) prix = st.prix;
        }
        const qte = Number(String(l.quantite).replace(",", "."));
        if (!designation) fail(400, `Ligne ${n} : désignation obligatoire`);
        if (!Number.isFinite(qte) || qte < 0.01 || qte > 1e6) fail(400, `Ligne ${n} : quantité invalide`);
        if (prix !== null && (!Number.isFinite(prix) || prix < 0 || prix > 1e7)) fail(400, `Ligne ${n} : prix invalide`);
        out.push({ stock_id: sid, reference, designation, unite: unite || "u", quantite: qte, prix_unitaire: prix === null ? null : Math.round(prix * 100) / 100 });
      }
      return out;
    };
    const insererLignes = async (id, lignes) => {
      const params = [id], rows = [];
      lignes.forEach((l, i) => { const p = params.length; params.push(l.stock_id, l.reference, l.designation, l.quantite, l.unite, l.prix_unitaire, i); rows.push(`($1,$${p + 1},$${p + 2},$${p + 3},$${p + 4},$${p + 5},$${p + 6},$${p + 7})`); });
      await q(`INSERT INTO demandes_achat_lignes (da_id, stock_id, reference, designation, quantite, unite, prix_unitaire, position) VALUES ${rows.join(",")}`, params);
    };
    const headOf = async (body) => {
      const fid = body.fournisseur_id ? idOf(String(body.fournisseur_id)) : null;
      if (fid && !(await q("SELECT 1 FROM fournisseurs WHERE id=$1", [fid])).length) fail(400, "Fournisseur introuvable");
      if (perim && body.domaine && body.domaine !== perim) fail(403, "Hors de votre périmètre");
      const domaine = perim || body.domaine;
      if (!["pedagogique", "batiment"].includes(domaine)) fail(400, "Domaine obligatoire (pédagogique ou bâtiment)");
      const ds = body.date_souhaitee ? d10(body.date_souhaitee) : null;
      if (ds && !/^\d{4}-\d{2}-\d{2}$/.test(ds)) fail(400, "Date souhaitée invalide");
      return { fid, domaine, objet: t(body.objet, 200), notes: t(body.notes, 2000), ds };
    };

    if (method === "GET" && b === "suggestions") {
      const rows = await q(`SELECT s.id, s.reference, s.designation, s.unite, s.domaine, s.quantite::float8 AS quantite, s.seuil_alerte::float8 AS seuil_alerte, s.prix_unitaire::float8 AS prix_unitaire, s.fournisseur_id, COALESCE(f.nom, s.fournisseur) AS fournisseur,
        COALESCE((SELECT sum(l.quantite - l.quantite_recue) FROM demandes_achat_lignes l JOIN demandes_achat da ON da.id=l.da_id WHERE l.stock_id=s.id AND da.statut IN ('a_valider','validee','commandee','partielle')),0)::float8 AS en_commande
        FROM stocks s LEFT JOIN fournisseurs f ON f.id=s.fournisseur_id ${whereOf(ctx, "stocks", ["s.seuil_alerte > 0", "s.quantite <= s.seuil_alerte"])} ORDER BY COALESCE(f.nom, s.fournisseur) NULLS LAST, s.designation LIMIT 500`);
      const out = rows.map((r) => ({ ...r, a_commander: Math.max(0, Math.ceil(ACHAT_CIBLE * r.seuil_alerte - r.quantite - r.en_commande)) })).filter((r) => r.a_commander > 0);
      return json(out);
    }
    if (method === "GET" && !b) {
      const w = [], params = [];
      const st = url.searchParams.get("statut");
      if (st === "ouvertes") w.push("da.statut IN ('brouillon','a_valider','validee','commandee','partielle')");
      else if (st) { params.push(st); w.push(`da.statut=$${params.length}`); }
      const sq = url.searchParams.get("q");
      if (sq) { params.push(`%${sq}%`); w.push(`(da.numero ILIKE $${params.length} OR da.objet ILIKE $${params.length} OR f.nom ILIKE $${params.length})`); }
      return json(await q(`${DA_SEL} ${daw(w)} ORDER BY da.id DESC LIMIT 300`, params));
    }
    if (method === "GET" && b && !c) {
      const da = await getDA(idOf(b));
      return da ? json(da) : fail(404, "Introuvable");
    }
    if (method === "POST" && !b) {
      need(ctx, "ach");
      const body = await req.json(); const h = await headOf(body); const lignes = await lignesOf(body.lignes);
      const r = await q("INSERT INTO demandes_achat (fournisseur_id, domaine, objet, notes, date_souhaitee, demandeur_id, statut) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [h.fid, h.domaine, h.objet, h.notes, h.ds, me.id, body.soumettre ? "a_valider" : "brouillon"]);
      const id = r[0].id;
      await q("UPDATE demandes_achat SET numero=$2 WHERE id=$1", [id, `DA-${new Date().getFullYear()}-${String(id).padStart(4, "0")}`]);
      await insererLignes(id, lignes);
      await log(ctx, "create", "achats", id, h.objet || "");
      return json(await getDA(id), 201);
    }
    if (method === "PUT" && b && !c) {
      need(ctx, "ach");
      const id = idOf(b); const da = await getDA(id);
      if (!da) fail(404, "Introuvable");
      if (!["brouillon", "refusee"].includes(da.statut)) fail(409, "Seul un brouillon ou une demande refusée peut être modifié");
      if (da.demandeur_id !== me.id && !has(ctx, "ach.v")) fail(403, "Cette demande appartient à un autre utilisateur");
      const body = await req.json();
      const h = await headOf({ fournisseur_id: "fournisseur_id" in body ? body.fournisseur_id : da.fournisseur_id, domaine: body.domaine ?? da.domaine, objet: "objet" in body ? body.objet : da.objet, notes: "notes" in body ? body.notes : da.notes, date_souhaitee: "date_souhaitee" in body ? body.date_souhaitee : da.date_souhaitee });
      const lignes = body.lignes !== undefined ? await lignesOf(body.lignes) : null;
      const r = await q("UPDATE demandes_achat SET fournisseur_id=$2, domaine=$3, objet=$4, notes=$5, date_souhaitee=$6, statut='brouillon', motif_refus=NULL, updated_at=now() WHERE id=$1 AND statut IN ('brouillon','refusee') RETURNING id", [id, h.fid, h.domaine, h.objet, h.notes, h.ds]);
      if (!r.length) fail(409, "La demande a changé entre-temps : rechargez la page");
      if (lignes) { await q("DELETE FROM demandes_achat_lignes WHERE da_id=$1", [id]); await insererLignes(id, lignes); }
      await log(ctx, "update", "achats", id, da.numero);
      return json(await getDA(id));
    }
    if (method === "POST" && b && c === "statut") {
      need(ctx, "ach");
      const id = idOf(b); const body = await req.json(); const to = String(body.statut || "");
      const da = await getDA(id);
      if (!da) fail(404, "Introuvable");
      const mine = da.demandeur_id === me.id, v = has(ctx, "ach.v");
      const T = {
        brouillon: { a_valider: mine || v, validee: v, annulee: mine || v },
        a_valider: { brouillon: mine || v, validee: v, refusee: v, annulee: mine || v },
        refusee: { brouillon: mine || v, annulee: mine || v },
        validee: { commandee: v, annulee: v },
        commandee: { annulee: v },
      };
      const ok = (T[da.statut] || {})[to];
      if (ok === undefined) fail(409, "Changement de statut impossible depuis « " + da.statut + " »");
      if (!ok) fail(403, "Droits insuffisants pour cette action");
      if (to === "commandee" && !da.fournisseur_id) fail(400, "Choisissez un fournisseur avant de commander");
      const sets = ["statut=$2", "updated_at=now()"], vals = [id, to];
      if (to === "validee" || to === "refusee") { vals.push(me.id); sets.push(`valide_par=$${vals.length}`, "valide_le=now()"); }
      if (to === "refusee") { vals.push(t(body.motif, 500)); sets.push(`motif_refus=$${vals.length}`); }
      if (to === "commandee") {
        vals.push(t(body.numero_commande, 60)); sets.push(`numero_commande=$${vals.length}`);
        const dc = body.date_commande ? d10(body.date_commande) : null;
        if (dc && !/^\d{4}-\d{2}-\d{2}$/.test(dc)) fail(400, "Date de commande invalide");
        vals.push(dc); sets.push(`date_commande=COALESCE($${vals.length}::date, current_date)`);
      }
      if (to === "brouillon") sets.push("motif_refus=NULL");
      vals.push(da.statut);
      const r = await q(`UPDATE demandes_achat SET ${sets.join(",")} WHERE id=$1 AND statut=$${vals.length} RETURNING id`, vals);
      if (!r.length) fail(409, "La demande a changé entre-temps : rechargez la page");
      await log(ctx, "statut", "achats", id, `${da.numero} : ${da.statut} → ${to}`);
      return json(await getDA(id));
    }
    if (method === "POST" && b && c === "reception") {
      need(ctx, "ach"); need(ctx, "st.w");
      const id = idOf(b); const body = await req.json(); const da = await getDA(id);
      if (!da) fail(404, "Introuvable");
      if (!["commandee", "partielle"].includes(da.statut)) fail(409, "Seule une demande commandée peut être réceptionnée");
      const L = new Map(da.lignes.map((l) => [l.id, l]));
      const plan = [];
      for (const r of Array.isArray(body.lignes) ? body.lignes : []) {
        const l = L.get(parseInt(r.id, 10));
        if (!l) fail(400, "Ligne inconnue");
        const qte = Number(String(r.quantite ?? 0).replace(",", "."));
        if (!Number.isFinite(qte) || qte < 0) fail(400, "Quantité invalide");
        if (qte === 0) continue;
        if (qte + l.quantite_recue > l.quantite + 1e-9) fail(400, `« ${l.designation} » : la quantité reçue dépasse la quantité commandée`);
        if (l.stock_id) await resolveZone(l.stock_id, r.zone_id, qte); // vérifie la zone avant d'écrire quoi que ce soit
        plan.push({ l, qte, zone: r.zone_id });
      }
      if (!plan.length) fail(400, "Aucune quantité reçue");
      for (const { l, qte, zone } of plan) {
        const u = await q("UPDATE demandes_achat_lignes SET quantite_recue = quantite_recue + $2 WHERE id=$1 AND quantite_recue + $2 <= quantite RETURNING id", [l.id, qte]);
        if (!u.length) fail(409, "Réception déjà enregistrée : rechargez la page");
        if (l.stock_id) await moveStock(ctx, l.stock_id, zone, qte, `Réception ${da.numero}`);
      }
      const reste = Number((await q("SELECT count(*)::int AS n FROM demandes_achat_lignes WHERE da_id=$1 AND quantite_recue < quantite", [id]))[0].n);
      await q("UPDATE demandes_achat SET statut=$2, updated_at=now() WHERE id=$1", [id, reste ? "partielle" : "recue"]);
      await log(ctx, "reception", "achats", id, `${da.numero} : ${plan.length} ligne(s)`);
      return json(await getDA(id));
    }
    if (method === "DELETE" && b && !c) {
      need(ctx, "del");
      const id = idOf(b); const da = await getDA(id);
      if (!da) fail(404, "Introuvable");
      if (!["brouillon", "refusee", "annulee"].includes(da.statut)) fail(409, "Seul un brouillon, une demande refusée ou annulée peut être supprimé");
      await q("DELETE FROM demandes_achat WHERE id=$1", [id]);
      await log(ctx, "delete", "achats", id, da.numero);
      return json({ ok: true });
    }
    fail(405, "Méthode non supportée");
  }

  // ---------- CRUD générique
  const d = a ? RES[a] : undefined;
  if (!d) fail(404, "Route inconnue");
  if (ctx.me.role === "prestataire" && !["interventions", "equipements"].includes(a)) fail(403, "Droits insuffisants");
  if (d.read && method === "GET") need(ctx, ...d.read);

  if (method === "GET" && !b) {
    const where = [], params = [];
    for (const [k, col] of Object.entries(d.filters)) {
      const v = url.searchParams.get(k);
      if (v !== null && v !== "") { params.push(v); where.push(`${col}=$${params.length}`); }
    }
    const sq = url.searchParams.get("q");
    if (sq && d.search) { params.push(`%${sq}%`); where.push("(" + d.search.map((c2) => `${c2} ILIKE $${params.length}`).join(" OR ") + ")"); }
    if (a === "interventions") {
      if (url.searchParams.get("ouvertes") === "1") where.push("i.statut IN ('demandee','planifiee','en_cours','attente_pieces')");
      if (url.searchParams.get("mine") === "1") { params.push(me.id); where.push(`(i.assigne_id=$${params.length} OR i.demandeur_id=$${params.length})`); }
    }
    if (a === "equipements" && url.searchParams.get("site")) { params.push(url.searchParams.get("site")); where.push(`(l.id=$${params.length} OR l.racine_id=$${params.length})`); }
    if (a === "stocks" && url.searchParams.get("zone")) { params.push(idOf(url.searchParams.get("zone"))); where.push(`EXISTS (SELECT 1 FROM stock_niveaux n WHERE n.stock_id=s.id AND n.quantite>0 AND n.zone_id=$${params.length})`); }
    if (a === "stocks" && url.searchParams.get("alerte") === "1") where.push("(s.seuil_alerte > 0 AND s.quantite <= s.seuil_alerte)");
    // Pagination : ?limit=N (1 à 5000, 2000 par défaut) ; l'en-tête x-total-count donne le nombre total de lignes correspondantes.
    const lim = Math.min(5000, Math.max(1, parseInt(url.searchParams.get("limit") || "", 10) || 2000));
    const w = whereOf(ctx, a, where);
    const rows = await q(`${d.select} ${d.from} ${w} ORDER BY ${d.order} LIMIT ${lim}`, params);
    const total = rows.length < lim ? rows.length : Number((await q(`SELECT count(*)::int AS n ${d.from} ${w}`, params))[0].n);
    return json(rows, 200, { "x-total-count": String(total) });
  }
  if (method === "GET" && b) {
    const row = await getOne(ctx, a, idOf(b));
    return row ? json(row) : fail(404, "Introuvable");
  }

  const checkParent = async (c, pid) => { if (!(await getOne(c, "equipements", pid))) fail(400, "Équipement parent introuvable"); };
  const checkEquip = async (eid) => { if (eid && !(await getOne(ctx, "equipements", eid))) fail(400, "Équipement introuvable"); };

  if (method === "POST") {
    let body = await req.json();
    let restricted = false;
    if (!has(ctx, d.write)) {
      if (a === "interventions" && has(ctx, "iv.c")) {
        restricted = true;
        body = { titre: body.titre, description: body.description, equipement_id: body.equipement_id, priorite: body.priorite, lat: body.lat, lon: body.lon, precision_m: body.precision_m };
      } else need(ctx, d.write);
    }
    const { cols, vals } = coerce(d, body, false);
    if (a === "stocks") await syncFournisseur(a, cols, vals);
    const gi = (f) => vals[cols.indexOf(f)];
    if (a === "interventions" || a === "equipements") checkGeo(cols, vals);
    if (a === "equipements" || a === "stocks" || a === "interventions") await syncFournisseur(a, cols, vals);
    if (a === "contrats") await checkContrat(cols, vals, null);
    if (d.fields.domaine && d.required.includes("domaine") && cols.indexOf("domaine") < 0 && ctx.me.perimetre !== "tous") { cols.push("domaine"); vals.push(ctx.me.perimetre); }
    if (d.fields.domaine) checkDomain(ctx, gi("domaine"));
    if (a === "interventions" || a === "plans" || a === "compteurs") await checkEquip(gi("equipement_id"));
    if (a === "equipements" && gi("parent_id")) await checkParent(ctx, gi("parent_id"));
    if (a === "plans") await preparerPlan(ctx, cols, vals, null);
    if (a === "compteurs") await preparerCompteur(ctx, cols, vals, null);
    if (a === "equipements") {
      const nid = Number((await q("SELECT nextval(pg_get_serial_sequence('equipements','id')) AS id"))[0].id);
      const i = cols.indexOf("code");
      const code = `${gi("domaine") === "batiment" ? "BAT" : "PED"}-${String(nid).padStart(4, "0")}`;
      if (i < 0) { cols.push("code"); vals.push(code); } else if (vals[i] === null) vals[i] = code;
      cols.push("id"); vals.push(nid);
    }
    if (a === "interventions") {
      cols.push("demandeur_id"); vals.push(me.id);
      if (restricted) { cols.push("type", "statut"); vals.push("curatif", "demandee"); }
    }
    if (d.sb && ctx.sb) { cols.push("sandbox_id"); vals.push(ctx.sb); }
    const rows = await q(`INSERT INTO ${d.table} (${cols.join(",")}) VALUES (${vals.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`, vals);
    if (a === "interventions") { await q(closeFix, [rows[0].id]); await figerTaux(rows[0].id); }
    if (a === "stocks" && Number(gi("quantite")) > 0) {
      const z = body.zone_id ? await resolveZone(rows[0].id, body.zone_id, 1) : await zoneDefaut();
      await q("INSERT INTO stock_niveaux (stock_id, zone_id, quantite) VALUES ($1,$2,$3)", [rows[0].id, z, Number(gi("quantite"))]);
    }
    await log(ctx, "create", a, rows[0].id, String(vals[0] ?? ""));
    return json(await getOne(ctx, a, rows[0].id), 201);
  }

  if (method === "PUT" && b) {
    const id = idOf(b);
    const current = await getOne(ctx, a, id);
    if (!current) fail(404, "Introuvable");
    let only;
    if (!has(ctx, d.write)) {
      if (a === "interventions" && has(ctx, "iv.own") && current.assigne_id === me.id) only = ["statut", "commentaire_cloture", "duree_heures", "checklist", "cout_externe", "prestataire"];
      else need(ctx, d.write);
    }
    const body = await req.json();
    const { cols, vals } = coerce(d, body, true, only);
    if (a === "stocks") await syncFournisseur(a, cols, vals);
    let qtyDelta = null;
    if (a === "stocks" && cols.includes("quantite")) { const k = cols.indexOf("quantite"); const nq = Number(vals[k]); cols.splice(k, 1); vals.splice(k, 1); qtyDelta = nq - Number(current.quantite); }
    if (a === "interventions" || a === "equipements") checkGeo(cols, vals);
    if (a === "equipements" || a === "stocks" || a === "interventions") await syncFournisseur(a, cols, vals);
    if (a === "contrats") await checkContrat(cols, vals, current);
    if (!cols.length && !qtyDelta) fail(400, "Rien à modifier");
    if (d.fields.domaine && cols.includes("domaine")) checkDomain(ctx, vals[cols.indexOf("domaine")]);
    if ((a === "interventions" || a === "plans" || a === "compteurs") && cols.includes("equipement_id")) await checkEquip(vals[cols.indexOf("equipement_id")]);
    if (a === "equipements" && cols.includes("parent_id") && vals[cols.indexOf("parent_id")]) await checkParent(ctx, vals[cols.indexOf("parent_id")]);
    if (a === "plans") await preparerPlan(ctx, cols, vals, current);
    if (a === "compteurs") await preparerCompteur(ctx, cols, vals, current);
    const sets = cols.map((c2, i) => `${c2}=$${i + 1}`);
    if (["equipements", "stocks", "interventions"].includes(a)) sets.push("updated_at=now()");
    vals.push(id);
    if (cols.length) await q(`UPDATE ${d.table} SET ${sets.join(",")} WHERE id=$${vals.length}`, vals);
    if (a === "interventions") { await q(closeFix, [id]); await figerTaux(id); }
    if (qtyDelta) await moveStock(ctx, id, body.zone_id, qtyDelta, "Correction de fiche");
    await log(ctx, "update", a, id, cols.join(","));
    return json(await getOne(ctx, a, id));
  }

  if (method === "DELETE" && b) {
    need(ctx, d.del);
    const id = idOf(b);
    if (!(await getOne(ctx, a, id))) fail(404, "Introuvable");
    if (a === "compteurs") { const n = Number((await q("SELECT count(*)::int AS n FROM plans_preventifs WHERE compteur_id=$1", [id]))[0].n); if (n) fail(409, `Ce compteur sert à ${n} plan(s) préventif(s) : modifiez ou supprimez-les d'abord`); }
    if (a === "lieux" && (await q("SELECT 1 FROM lieux WHERE parent_id=$1 LIMIT 1", [id])).length) fail(409, "Ce lieu contient des sous-lieux : supprimez-les ou déplacez-les d'abord");
    if (a === "equipements" && (await q("SELECT 1 FROM equipements WHERE parent_id=$1 LIMIT 1", [id])).length) fail(409, "Cet équipement a des sous-ensembles : supprimez-les ou rattachez-les ailleurs d'abord");
    if (a === "equipements") await deleteDocuments("entite='intervention' AND entite_id IN (SELECT id FROM interventions WHERE equipement_id=$1)", [id]);
    if (a === "equipements" || a === "interventions") await deleteDocuments("entite=$1 AND entite_id=$2", [a === "equipements" ? "equipement" : "intervention", id]);
    await q(`DELETE FROM ${d.table} WHERE id=$1`, [id]);
    await log(ctx, "delete", a, id);
    return json({ ok: true });
  }
  return fail(405, "Méthode non supportée");
}

export async function api(req) {
  try {
    const url = new URL(req.url);
    const segs = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
    return await handle(req, segs, url);
  } catch (e) {
    return errorResponse(e);
  }
}
function errorResponse(e) {
  {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    if (e instanceof SyntaxError) return json({ error: "Requête invalide" }, 400);
    if (e?.code === "P0001") return json({ error: e.message }, 400);
    if (e?.code === "23505") return json({ error: "Valeur déjà utilisée (doublon)" }, 409);
    if (e?.code === "23514" || e?.code === "22P02") return json({ error: "Valeur non autorisée" }, 400);
    if (e?.code === "23502") return json({ error: "Un champ obligatoire est vide" }, 400);
    if (e?.code === "23503") return json({ error: "Référence invalide ou élément encore utilisé" }, 409);
    console.error(e);
    return json({ error: "Erreur serveur" }, 500);
  }
}

// ---------------------------------------------------------------- Apprentis : création rapide & validation
const slug = (v) => String(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const PW_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
const genPw = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => PW_ALPHABET[n % PW_ALPHABET.length]).join("");

async function creerApprentis(ctx, body) {
  if (!s(body.section)) fail(400, "Champ obligatoire : section");
  if (!Array.isArray(body.lignes) || body.lignes.some((l) => !String(l.nom || "").trim() || !String(l.prenom || "").trim())) fail(400, body.lignes?.length ? "Nom et prénom obligatoires pour chaque apprenti" : "Aucun apprenti à créer");
  const section = await ensureSection(ctx, body.section);
  const sid = body.sandbox_id ? idOf(String(body.sandbox_id)) : null;
  if (sid) await mySandbox(ctx, sid);
  const lignes = Array.isArray(body.lignes) ? body.lignes : [];
  if (!lignes.length) fail(400, "Aucun apprenti à créer");
  if (lignes.length > 60) fail(400, "60 apprentis maximum par lot");
  const expire = body.expire_le ? (/^\d{4}-\d{2}-\d{2}/.test(body.expire_le) ? String(body.expire_le).slice(0, 10) : fail(400, "Date d'expiration invalide")) : null;
  const crees = [];
  for (const l of lignes) {
    const nom = String(l.nom || "").trim(), prenom = String(l.prenom || "").trim();
    if (!nom || !prenom) fail(400, "Nom et prénom obligatoires pour chaque apprenti");
    const base = [slug(prenom), slug(nom)].filter(Boolean).join(".");
    if (base.length < 3) fail(400, `Nom invalide : ${prenom} ${nom}`);
    let ident = base, n = 1;
    while ((await q("SELECT 1 FROM users WHERE email=$1", [ident])).length) ident = base + ++n;
    const pw = genPw();
    await q("INSERT INTO users (email,nom,prenom,role,password_hash,must_change_password,section,sandbox_id,expire_le) VALUES ($1,$2,$3,'apprenant',$4,true,$5,$6,$7)",
      [ident, nom, prenom, await bcrypt.hash(pw, 10), section, sid, expire]);
    crees.push({ nom, prenom, section, identifiant: ident, motdepasse: pw });
  }
  await log(ctx, "create", "users", null, `${crees.length} apprentis · ${section}`);
  return json({ crees }, 201);
}

const NOUN = { equipements: "équipement", stocks: "article de stock", interventions: "intervention", plans: "plan préventif", compteurs: "compteur", lieux: "lieu", categories: "catégorie", fournisseurs: "fournisseur", contrats: "contrat" };
async function proposer(ctx, req, segs) {
  const [a, b, c] = segs, d = RES[a], m = req.method;
  let verbe, cap;
  if (a === "stocks" && c === "mouvement") { verbe = "Mouvement de stock"; cap = "st.w"; }
  else if (a === "stocks" && c === "transfert") { verbe = "Transfert de stock"; cap = "st.w"; }
  else if (a === "interventions" && c === "pieces") { verbe = "Pièce consommée sur"; cap = "iv.w"; }
  else if (a === "plans" && (c === "generer" || b === "generer-dus")) { verbe = "Générer le préventif de"; cap = "pl.w"; }
  else if (a === "compteurs" && c === "releves" && m === "POST") { verbe = "Relevé du compteur"; cap = "iv.w"; }
  else if (m === "POST" && !b) { verbe = "Créer"; cap = d.write; }
  else if (m === "PUT" && b && !c) { verbe = "Modifier"; cap = d.write; }
  else if (m === "DELETE" && b && !c) { verbe = "Supprimer"; cap = d.del; }
  else fail(405, "Méthode non supportée");
  need(ctx, cap);
  const txt = m === "DELETE" ? "" : await req.text();
  const body = txt ? JSON.parse(txt) : {};
  const id = b && b !== "generer-dus" ? idOf(b) : null;
  const row = id ? await getOne(ctx, a, id) : null;
  if (id && !row) fail(404, "Introuvable");
  const avant = {};
  if (row && m === "PUT") for (const k of Object.keys(body)) if (k in d.fields) avant[k] = row[k];
  const label = row ? row.nom || row.titre || row.designation || row.code : body.nom || body.titre || body.designation || "";
  const resume = `${verbe} ${c === "releves" ? "" : NOUN[a]}${label ? `${c === "releves" ? "" : " "}« ${label} »` : ""}${c === "releves" ? ` : ${body.valeur}${row?.unite ? " " + row.unite : ""}` : ""}`.replace(/\s+/g, " ");
  if (Number((await q("SELECT count(*)::int AS n FROM propositions WHERE user_id=$1 AND statut='en_attente'", [ctx.me.id]))[0].n) >= 50) fail(429, "Trop de propositions en attente : attendez la validation du formateur");
  const r = await q("INSERT INTO propositions (user_id, methode, chemin, donnees, resume) VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING id", [ctx.me.id, m, segs.join("/"), JSON.stringify({ body, avant }), resume]);
  return json({ propose: true, id: r[0].id, message: "Proposition envoyée au formateur : elle sera appliquée après validation." }, 202);
}
async function appliquer(ctx, prop) {
  const user = fixPerim((await q(`SELECT ${USER_COLS} FROM users WHERE id=$1 AND actif`, [prop.user_id]))[0]);
  if (!user) fail(409, "Le compte de l'apprenti est introuvable ou désactivé");
  const rctx = { me: user, sb: null, sandbox: null, caps: [...SANDBOX_CAPS], replay: true, valideur: `${ctx.me.prenom} ${ctx.me.nom}`.trim() };
  const url = new URL("https://gmao.local/api/" + prop.chemin);
  const req2 = new Request(url, { method: prop.methode, headers: { "x-requested-with": "gmao", "content-type": "application/json" }, body: prop.methode === "DELETE" ? undefined : JSON.stringify(prop.donnees?.body ?? {}) });
  try { return await handle(req2, prop.chemin.split("/").filter(Boolean), url, { me: user, ctx: rctx }); }
  catch (e) { return errorResponse(e); }
}

const manageRoles = (ctx) => (has(ctx, "users") ? ROLES : has(ctx, "staff") ? STAFF_ROLES : has(ctx, "apprenants") ? ["apprenant"] : []);
/** Crée la section si besoin (le formateur créateur en devient le référent unique) ou vérifie qu'elle lui appartient. */
async function ensureSection(ctx, nomBrut) {
  const nom = s(nomBrut);
  if (!nom) return null;
  const sec = (await q("SELECT id, formateur_id FROM sections WHERE nom=$1", [nom]))[0];
  if (!sec) { await q("INSERT INTO sections (nom, formateur_id) VALUES ($1,$2)", [nom, ctx.me.role === "formateur" ? ctx.me.id : null]); return nom; }
  if (ctx.me.role === "formateur" && sec.formateur_id !== ctx.me.id) fail(403, "Cette section est suivie par un autre formateur");
  return nom;
}
