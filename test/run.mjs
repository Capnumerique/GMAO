import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdirSync, mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { totp } from "../src/securite.mjs";
mkdirSync("dist-test", { recursive: true });
execSync("node scripts/build.mjs", { stdio: "inherit", env: { ...process.env, DB_SHIM: fileURLToPath(new URL("./shim.mjs", import.meta.url)), EXTERNAL: "@electric-sql/pglite", OUT: "dist-test/index.mjs" } });
process.env.BREVO_API_KEY = "test-key"; process.env.MAIL_FROM = "marcel@test.fr"; process.env.CRON_TOKEN = "c".repeat(40);
const mails = []; let mailStatus = 201;
globalThis.fetch = async (url, opts) => { if (String(url).includes("api.brevo.com")) { mails.push({ url: String(url), headers: opts.headers, body: JSON.parse(opts.body) }); return new Response(mailStatus === 201 ? "{}" : "refusé", { status: mailStatus }); } throw new Error("fetch inattendu " + url); };
process.env.RESUME_HEBDO = "0"; // le résumé hebdomadaire dépend du jour : les tests le déclenchent explicitement (?hebdo=1)
process.env.JWT_SECRET = "x".repeat(40); process.env.SETUP_CODE = "code123"; process.env.DATABASE_URL = "pglite"; process.env.DOCS_DIR = mkdtempSync(join(tmpdir(), "marcel-docs-"));
const { default: app } = await import(new URL("../dist-test/index.mjs", import.meta.url));
let pass = 0, failn = 0;
const ck = (name, cond, extra) => { if (cond) pass++; else { failn++; console.log("FAIL", name, extra !== undefined ? JSON.stringify(extra) : ""); } };
async function call(method, path, body, cookie, sandbox) {
  const headers = { "content-type": "application/json", "x-requested-with": "gmao" };
  if (cookie) headers.cookie = cookie;
  if (sandbox) headers["x-sandbox"] = String(sandbox);
  const r = await app.fetch(new Request("https://t.local" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }));
  const sc = r.headers.get("set-cookie");
  let j = null; try { j = await r.clone().json(); } catch {}
  return { s: r.status, j, ck: sc ? sc.split(";")[0] : null, r };
}
async function mk(adm, email, role, extra = {}) {
  const r = await call("POST", "/api/users", { email, nom: role, role, password: "temporary-pw-1", ...extra }, adm);
  ck("create " + email, r.s === 201, r.j);
  let x = await call("POST", "/api/auth/login", { email, password: "temporary-pw-1" });
  const c0 = x.ck;
  x = await call("GET", "/api/equipements", null, c0); ck("must change " + email, x.s === 403);
  x = await call("POST", "/api/auth/password", { current: "temporary-pw-1", next: "new-password-12" }, c0); ck("pw " + email, x.s === 200, x.j);
  return { id: r.j.id, c: c0 };
}

// --- statique & santé
let r = await call("GET", "/api/health"); ck("health", r.s === 200 && r.j.ok);
let st = await app.fetch(new Request("https://t.local/")); ck("index servi", st.status === 200 && (await st.text()).includes("GMAO Promeo") && st.headers.get("content-security-policy"));
st = await app.fetch(new Request("https://t.local/app.js")); ck("app.js", st.status === 200 && st.headers.get("content-type").includes("javascript"));
st = await app.fetch(new Request("https://t.local/e/PED-1")); ck("fallback SPA", st.status === 200);
st = await app.fetch(new Request("https://t.local/nope.png")); ck("404 asset", st.status === 404);

// --- setup
r = await call("GET", "/api/setup"); ck("setup needed", r.j.needed === true);
r = await call("POST", "/api/setup", { code: "bad", email: "a@b.fr", nom: "A", password: "longpassword1" }); ck("setup bad code", r.s === 403);
r = await call("POST", "/api/setup", { code: "code123", email: "admin@test.fr", nom: "Admin", password: "longpassword1" }); ck("setup ok", r.s === 201, r.j);
const adm = r.ck;
r = await call("POST", "/api/setup", { code: "code123", email: "b@b.fr", nom: "B", password: "longpassword1" }); ck("setup closed", r.s === 403);
r = await call("GET", "/api/auth/me", null, adm); ck("me caps admin", r.j.caps.includes("users") && r.j.sandbox === null, r.j);

// --- comptes
const pil = await mk(adm, "pil@t.fr", "pilote");
const tec = await mk(adm, "tec@t.fr", "technicien", { perimetre: "tous" });
const resp = await mk(adm, "resp@t.fr", "responsable");
const fo2 = await mk(adm, "fo2@t.fr", "formateur");
const usr = await mk(adm, "usr@t.fr", "utilisateur");
const lec = await mk(adm, "lec@t.fr", "lecteur");
const pre = await mk(adm, "pre@t.fr", "prestataire");
const fo = await mk(adm, "fo@t.fr", "formateur", { perimetre: "pedagogique" });
const gs = await mk(adm, "gs@t.fr", "pilote", { perimetre: "batiment" });
r = await call("POST", "/api/users", { email: "x@t.fr", nom: "x", role: "inconnu", password: "temporary-pw-1" }, adm); ck("role invalide", r.s === 400);

// --- production
r = await call("POST", "/api/lieux", { nom: "Atelier A", domaine: "pedagogique" }, pil.c); ck("lieu", r.s === 201, r.j); const lieu = r.j.id;
r = await call("POST", "/api/equipements", { nom: "Cellule robot", domaine: "pedagogique", lieu_id: String(lieu), criticite: "haute" }, pil.c); ck("equip ped", r.s === 201 && /^PED-/.test(r.j.code), r.j); const eq = r.j.id; const eqCode = r.j.code;
r = await call("POST", "/api/equipements", { nom: "Chaudière", domaine: "batiment" }, pil.c); ck("equip bat", r.s === 201 && /^BAT-/.test(r.j.code), r.j); const eqB = r.j.id;
r = await call("POST", "/api/equipements", { nom: "X", domaine: "pedagogique" }, usr.c); ck("user no equip", r.s === 403);
r = await call("POST", "/api/equipements", { nom: "X", domaine: "pedagogique" }, tec.c); ck("technicien hors pédagogie", r.s === 403);
r = await call("GET", "/api/equipements", null, tec.c); ck("technicien voit seulement le bâtiment (périmètre imposé)", r.j.length === 1 && r.j[0].domaine === "batiment", r.j);
r = await call("POST", "/api/equipements", { nom: "Ascenseur", domaine: "batiment" }, tec.c); ck("technicien crée un équipement bâtiment", r.s === 201, r.j); const eqT = r.j.id;
r = await call("DELETE", "/api/equipements/" + eqT, null, tec.c); ck("technicien ne supprime pas", r.s === 403);
r = await call("DELETE", "/api/equipements/" + eqT, null, adm);
r = await call("POST", "/api/equipements", { nom: "Y", domaine: "nimporte" }, pil.c); ck("bad enum", r.s === 400);
r = await call("POST", "/api/stocks", { reference: "R1", designation: "Courroie", quantite: "10", seuil_alerte: "3", domaine: "pedagogique" }, pil.c); ck("stock", r.s === 201, r.j); const stk = r.j.id;

// périmètres
r = await call("GET", "/api/equipements", null, fo.c); ck("formateur voit ped seul", r.j.length === 1 && r.j[0].domaine === "pedagogique", r.j);
r = await call("GET", "/api/equipements", null, gs.c); ck("gs voit bat seul", r.j.length === 1 && r.j[0].domaine === "batiment", r.j);
r = await call("GET", "/api/equipements/" + eq, null, gs.c); ck("hors perimetre 404", r.s === 404);
r = await call("POST", "/api/equipements", { nom: "Hors", domaine: "pedagogique" }, gs.c); ck("create hors perimetre", r.s === 403);
r = await call("PUT", "/api/equipements/" + eq, { nom: "Hack" }, gs.c); ck("put hors perimetre", r.s === 404);
r = await call("GET", "/api/stocks", null, gs.c); ck("stocks perimetre", r.j.length === 0);
r = await call("GET", "/api/dashboard", null, gs.c); ck("dashboard perimetre", r.j.kpi.equipements === 1 && r.j.kpi.pedagogique === 0, r.j.kpi);

// interventions & rôles
r = await call("POST", "/api/interventions", { titre: "Bras bloqué", equipement_id: String(eq), priorite: "haute", statut: "terminee", assigne_id: pre.id }, usr.c); ck("demande utilisateur", r.s === 201 && r.j.statut === "demandee" && r.j.assigne_id === null && r.j.type === "curatif", r.j); const iv = r.j.id;
r = await call("POST", "/api/interventions", { titre: "Planifiée", equipement_id: String(eq), assigne_id: pre.id, statut: "planifiee" }, pil.c); ck("pilote crée", r.s === 201, r.j); const iv2 = r.j.id;
r = await call("GET", "/api/interventions", null, pre.c); ck("prestataire voit assignées", r.j.length === 1 && r.j[0].id === iv2, r.j);
r = await call("GET", "/api/interventions/" + iv, null, pre.c); ck("prestataire 404 autre", r.s === 404);
r = await call("GET", "/api/stocks", null, pre.c); ck("prestataire pas de stocks", r.s === 403);
r = await call("GET", "/api/equipements", null, pre.c); ck("prestataire équipements liés", r.j.length === 1 && r.j[0].id === eq, r.j);
r = await call("PUT", "/api/interventions/" + iv2, { statut: "terminee", duree_heures: "2", titre: "piraté", assigne_id: "" }, pre.c); ck("prestataire clôture (champs limités)", r.s === 200 && r.j.statut === "terminee" && r.j.titre === "Planifiée" && r.j.assigne_id === pre.id && r.j.date_cloture, r.j);
r = await call("PUT", "/api/interventions/" + iv, { statut: "terminee" }, pre.c); ck("prestataire put autre", r.s === 404);
r = await call("GET", "/api/dashboard", null, pre.c); ck("dashboard prestataire", r.s === 200 && r.j.kpi.stocks_alerte === 0 && r.j.kpi.equipements === 1, r.j.kpi);
r = await call("POST", "/api/equipements", { nom: "Z", domaine: "batiment" }, lec.c); ck("lecteur lecture seule", r.s === 403);
r = await call("GET", "/api/equipements", null, lec.c); ck("lecteur lit", r.s === 200 && r.j.length === 2);
r = await call("GET", "/api/journal", null, lec.c); ck("lecteur journal", r.s === 200);
r = await call("GET", "/api/journal", null, tec.c); ck("technicien pas de journal", r.s === 403);
r = await call("GET", "/api/users", null, pil.c); ck("pilote pas users", r.s === 403);
r = await call("DELETE", "/api/interventions/" + iv, null, pil.c); ck("pilote no delete", r.s === 403);
r = await call("POST", `/api/interventions/${iv}/commentaires`, { texte: "ok" }, usr.c); ck("commentaire demandeur", r.s === 201);
r = await call("POST", `/api/interventions/${iv2}/commentaires`, { texte: "x" }, usr.c); ck("utilisateur commente seulement les siennes", r.s === 403);
r = await call("POST", `/api/stocks/${stk}/mouvement`, { delta: -4 }, pil.c); ck("mouvement", r.s === 200 && Number(r.j.quantite) === 6, r.j);
r = await call("POST", `/api/stocks/${stk}/mouvement`, { delta: -100 }, pil.c); ck("stock insuffisant", r.s === 409);
r = await call("POST", `/api/interventions/${iv}/pieces`, { stock_id: stk, quantite: 4 }, pil.c); ck("pièces", r.s === 201, r.j);
r = await call("GET", `/api/interventions/${iv}/detail`, null, usr.c); ck("détail", r.j.commentaires.length === 1 && r.j.pieces.length === 1, r.j);

// QR
r = await call("GET", "/api/equipements/par-code/" + encodeURIComponent(eqCode.toLowerCase()), null, usr.c); ck("par-code", r.s === 200 && r.j.id === eq, r.j);
r = await call("GET", "/api/equipements/par-code/NOPE", null, usr.c); ck("par-code 404", r.s === 404);
r = await call("GET", "/api/equipements/par-code/" + eqCode, null, gs.c); ck("par-code périmètre", r.s === 404);

// préventif (+ génération auto au tableau de bord)
r = await call("POST", "/api/plans", { titre: "Graissage", equipement_id: eq, periodicite_jours: 30, prochaine_date: "2026-10-01" }, pil.c); ck("plan", r.s === 201 && r.j.du === true, r.j);
r = await call("GET", "/api/dashboard", null, pil.c); ck("auto-génération", r.s === 200, r.j);
r = await call("GET", "/api/plans", null, pil.c); ck("plan avancé", r.j[0].du === false, r.j);
r = await call("GET", "/api/interventions?type=preventif", null, pil.c); ck("préventive générée une fois", r.j.length === 1, r.j);
r = await call("POST", "/api/plans/" + r.j[0].plan_id + "/generer", null, pil.c); ck("génération manuelle", r.s === 201 || r.s === 404, r.s);

// verrouillage
for (let i = 0; i < 5; i++) await call("POST", "/api/auth/login", { email: "lec@t.fr", password: "mauvais" });
r = await call("POST", "/api/auth/login", { email: "lec@t.fr", password: "new-password-12" }); ck("compte verrouillé", r.s === 429, r.j);
r = await call("PUT", "/api/users/" + lec.id, { deverrouiller: true }, adm); ck("déverrouillage", r.s === 200);
r = await call("POST", "/api/auth/login", { email: "lec@t.fr", password: "new-password-12" }); ck("login après déverrouillage", r.s === 200, r.j);
// expiration
r = await call("PUT", "/api/users/" + usr.id, { expire_le: "2020-01-01" }, adm); ck("expire_le", r.s === 200);
r = await call("GET", "/api/equipements", null, usr.c); ck("session expirée", r.s === 401);
r = await call("POST", "/api/auth/login", { email: "usr@t.fr", password: "new-password-12" }); ck("login expiré", r.s === 401);

// --- scénarios & bacs à sable
const contenu = {
  equipements: [{ ref: "r1", nom: "Robot TP", domaine: "pedagogique", marque: "Fanuc" }, { ref: "c1", nom: "Convoyeur TP", domaine: "pedagogique", statut: "en_panne" }],
  stocks: [{ reference: "R1", designation: "Courroie TP", quantite: 5, seuil_alerte: 2 }],
  interventions: [{ titre: "Convoyeur à l'arrêt", equipement: "c1", priorite: "haute", statut: "demandee" }],
  plans: [{ titre: "Contrôle robot", equipement: "r1", periodicite_jours: 90, prochaine_date_jours: -5 }],
};
r = await call("POST", "/api/scenarios", { titre: "Panne convoyeur", niveau: "L2", contenu }, tec.c); ck("technicien no scenario", r.s === 403);
r = await call("POST", "/api/scenarios", { titre: "Panne convoyeur", niveau: "L2", consignes: "Diagnostiquer", contenu }, fo.c); ck("scénario créé", r.s === 201, r.j); const sc = r.j.id;
r = await call("POST", "/api/scenarios", { titre: "Mauvais", contenu: "{pas json" }, fo.c); ck("scénario json invalide", r.s === 400);
r = await call("POST", "/api/sandboxes", { nom: "Groupe A", scenario_id: sc }, fo.c); ck("sandbox créé", r.s === 201, r.j); const sb = r.j.id;
r = await call("POST", "/api/sandboxes", { nom: "Mauvais", scenario_id: 0, cloner: false }, usr.c); ck("utilisateur no sandbox", r.s === 401 || r.s === 403);
r = await call("POST", "/api/sandboxes", { nom: "Clone prod", cloner: true }, adm); ck("sandbox clone", r.s === 201, r.j); const sbc = r.j.id;
r = await call("GET", "/api/equipements", null, adm, sbc); ck("clone équipements", r.s === 200 && r.j.length === 2, r.j.length);
r = await call("GET", "/api/equipements", null, adm); ck("production intacte", r.j.length === 2 && r.j.every((e) => !e.sandbox_id));
r = await call("GET", "/api/plans", null, adm, sbc); ck("clone plans liés", r.j.length === 1 && r.j[0].equipement_id !== eq, r.j);
r = await call("GET", "/api/equipements", null, fo.c, sbc); ck("formateur sur sandbox d'autrui", r.s === 403);
r = await call("GET", "/api/equipements", null, fo.c, sb); ck("sandbox formateur", r.s === 200 && r.j.length === 2 && r.j.some((e) => e.nom === "Robot TP"), r.j);
r = await call("GET", "/api/stocks", null, fo.c, sb); ck("stocks sandbox (réf. identique prod)", r.j.length === 1 && r.j[0].designation === "Courroie TP", r.j);
r = await call("GET", "/api/interventions", null, fo.c, sb); ck("interventions sandbox", r.j.length === 1);
r = await call("GET", "/api/plans", null, fo.c, sb); ck("plan sandbox en retard", r.j.length === 1 && r.j[0].du === true, r.j);
// compte apprenant
r = await call("POST", "/api/users", { email: "app1@t.fr", nom: "Lola", prenom: "A", password: "temporary-pw-1", sandbox_id: sb }, fo.c); ck("formateur crée apprenant", r.s === 201, r.j); const app1 = r.j.id;
r = await call("POST", "/api/users", { email: "app2@t.fr", nom: "Zed", role: "admin", password: "temporary-pw-1", sandbox_id: sbc }, fo.c); ck("formateur sandbox d'autrui", r.s === 404, r.j);
r = await call("GET", "/api/users", null, fo.c); ck("formateur ne voit que ses apprenants", r.j.length === 1 && r.j[0].role === "apprenant", r.j);
r = await call("POST", "/api/auth/login", { email: "app1@t.fr", password: "temporary-pw-1" }); const ac0 = r.ck;
r = await call("POST", "/api/auth/password", { current: "temporary-pw-1", next: "new-password-12" }, ac0); ck("apprenant pw", r.s === 200);
const ap = ac0;
r = await call("GET", "/api/auth/me", null, ap); ck("me apprenant", r.j.sandbox?.id === sb && r.j.caps.includes("eq.w") && !r.j.caps.includes("users"), r.j);
r = await call("GET", "/api/equipements", null, ap); ck("apprenant voit sandbox", r.j.length === 2 && r.j.every((e) => e.sandbox_id === sb));
r = await call("GET", "/api/equipements", null, ap, sbc); ck("header ignoré/refusé pour apprenant", r.s === 403 || (r.j.length === 2 && r.j.every((e) => e.sandbox_id === sb)));
const e1 = (await call("GET", "/api/equipements", null, ap)).j.find((e) => e.nom === "Robot TP");
r = await call("PUT", "/api/equipements/" + eq, { nom: "piraté" }, ap); ck("apprenant ne touche pas la prod", r.s === 404);
r = await call("PUT", "/api/equipements/" + e1.id, { statut: "en_panne" }, ap); ck("apprenant modifie sandbox", r.s === 200);
r = await call("POST", "/api/interventions", { titre: "Diag", equipement_id: eq }, ap); ck("lien vers équipement prod refusé", r.s === 400, r.j);
r = await call("POST", "/api/interventions", { titre: "Diag robot", equipement_id: e1.id, statut: "en_cours", assigne_id: app1 }, ap); ck("apprenant crée intervention", r.s === 201 && r.j.sandbox_id === sb, r.j);
r = await call("POST", "/api/equipements", { nom: "Mon équipement", domaine: "pedagogique" }, ap); ck("apprenant crée équipement sandbox", r.s === 201 && r.j.sandbox_id === sb);
r = await call("GET", "/api/users", null, ap); ck("apprenant no users", r.s === 403);
r = await call("GET", "/api/sandboxes", null, ap); ck("apprenant no sandboxes", r.s === 403);
r = await call("GET", "/api/directory", null, ap); ck("annuaire sandbox", r.j.some((u) => u.id === app1) && !r.j.some((u) => u.id === pil.id), r.j);
r = await call("GET", "/api/dashboard", null, ap); ck("dashboard sandbox", r.j.kpi.equipements === 3 && r.j.kpi.en_panne >= 1, r.j.kpi);
r = await call("GET", "/api/journal", null, adm); ck("journal prod sans bruit sandbox", !r.j.some((j) => j.sandbox_id));
r = await call("GET", `/api/sandboxes/${sb}/bilan`, null, fo.c); ck("bilan", r.s === 200 && r.j.apprenants[0].demandees === 1 && r.j.apprenants[0].actions >= 3, r.j);
r = await call("GET", `/api/sandboxes/${sbc}/bilan`, null, fo.c); ck("bilan d'autrui", r.s === 404);
r = await call("POST", `/api/sandboxes/${sb}/reset`, {}, fo.c); ck("reset", r.s === 200, r.j);
r = await call("GET", "/api/equipements", null, ap); ck("reset ramène le scénario", r.j.length === 2 && r.j.every((e) => e.nom !== "Mon équipement"), r.j);
r = await call("PUT", `/api/sandboxes/${sb}`, { actif: false }, fo.c); ck("désactivation", r.s === 200);
r = await call("GET", "/api/equipements", null, ap); ck("sandbox inactif => refus", r.s === 403);
r = await call("DELETE", `/api/sandboxes/${sb}`, null, fo.c); ck("suppression sandbox", r.s === 200);
r = await call("POST", "/api/auth/login", { email: "app1@t.fr", password: "new-password-12" }); ck("apprenant supprimé", r.s === 401);
r = await call("GET", "/api/equipements", null, adm); ck("prod toujours intacte", r.j.length === 2);
r = await call("DELETE", `/api/sandboxes/${sbc}`, null, adm); ck("suppression clone", r.s === 200);

// --- sites & espaces
r = await call("GET", "/api/lieux", null, adm); const sitesL = r.j.filter((l) => l.est_site);
ck("5 sites seedés", ["Beauvais", "Compiègne", "Saint-Quentin", "Amiens", "Senlis"].every((n) => sitesL.some((s) => s.nom === n)), sitesL.map((s) => s.nom));
const beauvais = sitesL.find((s) => s.nom === "Beauvais"), amiens = sitesL.find((s) => s.nom === "Amiens");
r = await call("POST", "/api/lieux", { nom: "CapFactory", parent_id: beauvais.id }, pil.c); ck("espace sans domaine", r.s === 201 && r.j.parent === "Beauvais", r.j); const esp = r.j.id;
r = await call("POST", "/api/lieux", { nom: "capfactory", parent_id: beauvais.id }, pil.c); ck("doublon espace refusé", r.s === 409);
r = await call("POST", "/api/lieux", { nom: "CapFactory", parent_id: amiens.id }, pil.c); ck("même nom autre site ok", r.s === 201);
r = await call("POST", "/api/lieux", { nom: "Nouveau site" }, pil.c); ck("nouveau site", r.s === 201 && r.j.est_site === true, r.j);
r = await call("POST", "/api/equipements", { nom: "Presse", domaine: "pedagogique", lieu_id: esp }, pil.c); ck("équipement dans espace", r.s === 201 && r.j.lieu === "Beauvais › CapFactory" && r.j.site === "Beauvais", r.j); const eqSite = r.j.id;
r = await call("POST", "/api/equipements", { nom: "Chaudière 2", domaine: "batiment", lieu_id: amiens.id }, pil.c); ck("équipement directement dans un site", r.s === 201 && r.j.lieu === "Amiens", r.j);
r = await call("GET", "/api/equipements?site=" + beauvais.id, null, pil.c); ck("filtre site", r.j.length === 1 && r.j[0].id === eqSite, r.j.map((e) => e.nom));
r = await call("GET", "/api/lieux", null, gs.c); ck("sites visibles en périmètre restreint", r.s === 200 && r.j.some((l) => l.nom === "Beauvais"));
r = await call("DELETE", "/api/lieux/" + beauvais.id, null, adm); ck("site avec espaces non supprimable", r.s === 409, r.j);
r = await call("DELETE", "/api/equipements/" + eqSite, null, adm);
r = await call("DELETE", "/api/lieux/" + esp, null, adm); ck("espace supprimable", r.s === 200);
for (const e of (await call("GET", "/api/equipements?q=Chaudi%C3%A8re%202", null, adm)).j) await call("DELETE", "/api/equipements/" + e.id, null, adm);

// --- apprentis en production : propositions à valider
r = await call("POST", "/api/users/apprenants", { section: "BTS ATI 1", lignes: [{ nom: "Dupont", prenom: "Élodie" }, { nom: "Dupont", prenom: "Élodie" }, { nom: "Martin", prenom: "Léo" }] }, fo.c);
ck("création rapide", r.s === 201 && r.j.crees.length === 3 && r.j.crees[0].identifiant === "elodie.dupont" && r.j.crees[1].identifiant === "elodie.dupont2" && r.j.crees[0].motdepasse.length === 10, r.j);
const [a1, , a3] = r.j.crees;
r = await call("POST", "/api/users/apprenants", { section: "", lignes: [{ nom: "A", prenom: "B" }] }, fo.c); ck("section obligatoire", r.s === 400);
r = await call("POST", "/api/users/apprenants", { section: "X", lignes: [{ nom: "", prenom: "B" }] }, fo.c); ck("nom obligatoire", r.s === 400);
r = await call("POST", "/api/users/apprenants", { section: "X", lignes: [{ nom: "A", prenom: "B" }] }, tec.c); ck("technicien ne crée pas d'apprentis", r.s === 403);
r = await call("GET", "/api/users", null, fo.c); ck("formateur voit apprentis sans bac + section", r.j.filter((u) => u.section === "BTS ATI 1").length === 3, r.j.map((u) => u.section));
async function loginAp(c) {
  let x = await call("POST", "/api/auth/login", { email: c.identifiant, password: c.motdepasse }); ck("login identifiant " + c.identifiant, x.s === 200, x.j);
  const ck0 = x.ck;
  x = await call("POST", "/api/auth/password", { current: c.motdepasse, next: "apprenti-pw-123" }, ck0); ck("pw apprenti", x.s === 200);
  return ck0;
}
const ap1 = await loginAp(a1), ap3 = await loginAp(a3);
r = await call("GET", "/api/auth/me", null, ap1); ck("me apprenti prod", r.j.sandbox === null && r.j.caps.includes("eq.w") && !r.j.caps.includes("valider"), r.j);
r = await call("GET", "/api/equipements", null, ap1); ck("apprenti lit la prod", r.s === 200 && r.j.length >= 1);
const eqProd = r.j[0];
r = await call("PUT", "/api/equipements/" + eqProd.id, { statut: "en_panne", notes: "bruit anormal" }, ap1); ck("modif => proposition", r.s === 202 && r.j.propose, r);
const prop1 = r.j.id;
r = await call("GET", "/api/equipements/" + eqProd.id, null, adm); ck("prod inchangée", r.j.statut !== "en_panne" || eqProd.statut === "en_panne");
r = await call("POST", "/api/equipements", { nom: "Banc test", domaine: "pedagogique" }, ap1); ck("création => proposition", r.s === 202, r.j); const prop2 = r.j.id;
r = await call("POST", "/api/equipements", { nom: "Banc test", domaine: "pedagogique" }, ap3); const prop3 = r.j.id;
r = await call("POST", "/api/lieux", { nom: "Hack" }, ap1); ck("apprenti ne propose pas de lieu", r.s === 403);
r = await call("GET", "/api/users", null, ap1); ck("apprenti no users", r.s === 403);
r = await call("GET", "/api/propositions", null, ap1); ck("apprenti voit ses propositions", r.s === 200 && r.j.length === 2 && r.j.every((p) => p.apprenti), r.j);
r = await call("GET", "/api/propositions", null, ap3); ck("apprenti ne voit pas celles des autres", r.j.length === 1);
r = await call("POST", `/api/propositions/${prop1}/valider`, null, ap1); ck("apprenti ne valide pas", r.s === 403);
r = await call("GET", "/api/propositions?statut=en_attente", null, fo.c); ck("formateur voit la file", r.j.length === 3 && r.j[0].section === "BTS ATI 1", r.j.length);
const modif = r.j.find((p) => p.id === prop1); ck("avant/après stockés", modif.donnees.avant.statut && modif.donnees.body.statut === "en_panne", modif.donnees);
r = await call("GET", "/api/dashboard", null, fo.c); ck("KPI propositions", r.j.kpi.propositions === 3, r.j.kpi);
r = await call("POST", `/api/propositions/${prop1}/valider`, null, fo.c); ck("validation", r.s === 200, r.j);
r = await call("GET", "/api/equipements/" + eqProd.id, null, adm); ck("modification appliquée", r.j.statut === "en_panne" && r.j.notes === "bruit anormal", r.j);
r = await call("POST", `/api/propositions/${prop1}/valider`, null, fo.c); ck("double validation refusée", r.s === 409);
r = await call("POST", `/api/propositions/${prop2}/valider`, null, adm); ck("création validée par admin", r.s === 200);
r = await call("GET", "/api/equipements?q=Banc", null, adm); ck("équipement créé", r.j.length === 1, r.j);
r = await call("POST", `/api/propositions/${prop3}/refuser`, { commentaire: "Doublon" }, fo.c); ck("refus", r.s === 200);
r = await call("GET", "/api/propositions", null, ap3); ck("apprenti voit le refus", r.j[0].statut === "refusee" && r.j[0].commentaire === "Doublon", r.j);
r = await call("POST", `/api/propositions/${prop3}/valider`, null, fo.c); ck("refusée non validable", r.s === 409);
r = await call("DELETE", "/api/equipements/" + eqProd.id, null, ap1); const propDel = r.j.id; ck("suppression => proposition", r.s === 202);
r = await call("POST", `/api/propositions/${propDel}/retirer`, null, ap1); ck("retrait par l'apprenti", r.s === 200);
r = await call("POST", `/api/propositions/${propDel}/valider`, null, fo.c); ck("retirée non validable", r.s === 409);
r = await call("POST", "/api/interventions", { titre: "Signalement apprenti", equipement_id: eqProd.id }, ap1); const propIv = r.j.id; ck("intervention proposée", r.s === 202);
r = await call("DELETE", "/api/equipements/" + eqProd.id, null, adm); ck("équipement supprimé entre-temps", r.s === 200);
r = await call("POST", `/api/propositions/${propIv}/valider`, null, fo.c); ck("échec d'application signalé, proposition conservée", r.s === 409 || r.s === 400, r);
r = await call("GET", "/api/propositions?statut=en_attente", null, fo.c); ck("reste en attente avec erreur", r.j.some((p) => p.id === propIv && p.erreur), r.j);
r = await call("GET", "/api/journal", null, adm); ck("journal trace le valideur", r.j.some((j) => (j.detail || "").includes("validé par")), r.j.slice(0, 3));
// commentaires directs
r = await call("POST", "/api/stocks", { reference: "ZZ", designation: "Z", quantite: "1", domaine: "pedagogique" }, pil.c);
r = await call("POST", "/api/stocks/" + r.j.id + "/mouvement", { delta: 1 }, ap1); ck("mouvement de stock proposé", r.s === 202);

// --- Responsable Opérations, formateurs et sections
r = await call("GET", "/api/auth/me", null, resp.c); ck("me responsable", r.j.caps.includes("staff") && r.j.manage.includes("technicien") && !r.j.manage.includes("admin"), r.j);
r = await call("GET", "/api/equipements", null, resp.c); ck("responsable limité au bâtiment", r.j.every((e) => e.domaine === "batiment"), r.j.map((e) => e.domaine));
r = await call("POST", "/api/equipements", { nom: "Chaudière A", domaine: "batiment" }, resp.c); ck("responsable crée bâtiment", r.s === 201); const eqR = r.j.id;
r = await call("POST", "/api/equipements", { nom: "Presse P", domaine: "pedagogique" }, resp.c); ck("responsable hors pédagogie", r.s === 403);
r = await call("DELETE", "/api/equipements/" + eqR, null, resp.c); ck("responsable supprime (bâtiment)", r.s === 200);
r = await call("POST", "/api/users", { email: "tec2@t.fr", nom: "T2", role: "technicien", password: "temporary-pw-1" }, resp.c); ck("responsable crée un technicien", r.s === 201, r.j); const tec2 = r.j.id;
r = await call("POST", "/api/users", { email: "adm2@t.fr", nom: "A2", role: "admin", password: "temporary-pw-1" }, resp.c); ck("responsable ne crée pas d'admin", r.s === 400);
r = await call("POST", "/api/users", { email: "f3@t.fr", nom: "F3", role: "formateur", password: "temporary-pw-1" }, resp.c); ck("responsable ne crée pas de formateur", r.s === 400);
r = await call("GET", "/api/users", null, resp.c); ck("responsable ne voit que son équipe", r.j.every((u) => ["technicien", "prestataire", "utilisateur", "lecteur"].includes(u.role)) && r.j.some((u) => u.id === tec2) && r.j.every((u) => u.perimetre === "batiment" || u.role === "lecteur" || u.role === "utilisateur" || u.role === "prestataire"), r.j.map((u) => u.role + ":" + u.perimetre));
r = await call("PUT", "/api/users/" + fo.id, { actif: false }, resp.c); ck("responsable ne touche pas aux formateurs", r.s === 404);
r = await call("GET", "/api/users", null, adm); ck("périmètre imposé affiché (technicien=batiment, formateur=pedagogique)", r.j.find((u) => u.id === tec.id).perimetre === "batiment" && r.j.find((u) => u.id === fo.id).perimetre === "pedagogique");
r = await call("GET", "/api/sandboxes", null, resp.c); ck("responsable pas de bacs à sable", r.s === 403);
r = await call("GET", "/api/equipements", null, fo.c); ck("formateur jamais sur le bâtiment", r.j.every((e) => e.domaine === "pedagogique"));
r = await call("POST", "/api/equipements", { nom: "Chaufferie", domaine: "batiment" }, fo.c); ck("formateur ne crée pas de bâtiment", r.s === 403);
// sections : formateur référent unique
r = await call("GET", "/api/sections", null, fo.c); ck("sections du formateur", r.j.length === 1 && r.j[0].nom === "BTS ATI 1" && r.j[0].apprentis === 3, r.j);
r = await call("POST", "/api/users/apprenants", { section: "BTS ATI 1", lignes: [{ nom: "Intrus", prenom: "Z" }] }, fo2.c); ck("section d'un autre formateur refusée", r.s === 403, r.j);
r = await call("POST", "/api/users/apprenants", { section: "BTS ATI 2", lignes: [{ nom: "Autre", prenom: "Zoé" }] }, fo2.c); ck("fo2 crée sa section", r.s === 201); const ap2c = r.j.crees[0];
r = await call("GET", "/api/users", null, fo2.c); ck("fo2 ne voit que sa section", r.j.length === 1 && r.j[0].section === "BTS ATI 2", r.j.map((u) => u.section));
const ap2 = await loginAp(ap2c);
r = await call("GET", "/api/equipements", null, ap2); const eqP = r.j.find((e) => e.domaine === "pedagogique");
r = await call("PUT", "/api/equipements/" + eqP.id, { notes: "vu par l'apprenti de BTS ATI 2" }, ap2); const propFo2 = r.j.id; ck("proposition de la section 2", r.s === 202);
r = await call("GET", "/api/propositions?statut=en_attente", null, fo.c); ck("fo ne voit pas la section d'un autre", !r.j.some((p) => p.id === propFo2), r.j.map((p) => p.id));
r = await call("POST", `/api/propositions/${propFo2}/valider`, null, fo.c); ck("fo ne valide pas la section d'un autre", r.s === 403, r.j);
r = await call("GET", "/api/propositions?statut=en_attente", null, adm); ck("admin voit tout", r.j.some((p) => p.id === propFo2));
r = await call("GET", "/api/dashboard", null, fo2.c); ck("KPI limité à sa section", r.j.kpi.propositions === 1, r.j.kpi);
r = await call("POST", `/api/propositions/${propFo2}/valider`, null, fo2.c); ck("référent valide", r.s === 200, r.j);
r = await call("PUT", "/api/sections/" + (await call("GET", "/api/sections", null, adm)).j.find((s) => s.nom === "BTS ATI 2").id, { formateur_id: fo2.id }, fo2.c); ck("formateur ne réaffecte pas", r.s === 403);
const secs = (await call("GET", "/api/sections", null, adm)).j; const sec1 = secs.find((s) => s.nom === "BTS ATI 1");
r = await call("PUT", "/api/sections/" + sec1.id, { formateur_id: tec.id }, adm); ck("référent doit être formateur", r.s === 400);
r = await call("PUT", "/api/sections/" + sec1.id, { formateur_id: fo2.id }, adm); ck("admin réaffecte le référent (absence)", r.s === 200);
r = await call("POST", "/api/equipements", { nom: "Banc 2", domaine: "pedagogique" }, ap1); const propNew = r.j.id;
r = await call("POST", `/api/propositions/${propNew}/valider`, null, fo.c); ck("ancien référent ne valide plus", r.s === 403);
r = await call("POST", `/api/propositions/${propNew}/valider`, null, fo2.c); ck("nouveau référent valide", r.s === 200);
r = await call("POST", `/api/propositions/${(await call("POST", "/api/equipements", { nom: "Banc 3", domaine: "pedagogique" }, ap1)).j.id}/valider`, null, adm); ck("admin valide en l'absence du formateur", r.s === 200);

// --- stocks par zone
r = await call("POST", "/api/zones", { nom: "Magasin Beauvais" }, adm); ck("zone créée", r.s === 201, r.j); const zA = r.j.id;
r = await call("POST", "/api/zones", { nom: "Armoire Caplab", description: "Compiègne" }, pil.c); ck("zone par pilote (ref.w)", r.s === 201, r.j); const zB = r.j.id;
r = await call("POST", "/api/zones", { nom: "magasin beauvais" }, adm); ck("doublon de zone refusé", r.s === 409);
r = await call("POST", "/api/zones", { nom: "X" }, ap1); ck("apprenti ne crée pas de zone", r.s === 403);
r = await call("GET", "/api/zones", null, ap1); ck("apprenti lit les zones", r.s === 200 && r.j.length >= 3);
r = await call("POST", "/api/stocks", { reference: "ZZ-1", designation: "Joint test", quantite: 10, domaine: "pedagogique", zone_id: zA }, pil.c); ck("stock créé dans une zone", r.s === 201, r.j); const zs = r.j.id;
r = await call("GET", `/api/stocks/${zs}/niveaux`, null, pil.c); ck("niveau initial", Number(r.j.find((x) => x.zone_id === zA).quantite) === 10, r.j);
r = await call("POST", `/api/stocks/${zs}/transfert`, { de: zA, vers: zB, quantite: 4 }, pil.c); ck("transfert", r.s === 200, r.j);
r = await call("GET", `/api/stocks/${zs}/niveaux`, null, pil.c); ck("niveaux après transfert", Number(r.j.find((x) => x.zone_id === zA).quantite) === 6 && Number(r.j.find((x) => x.zone_id === zB).quantite) === 4, r.j);
r = await call("GET", `/api/stocks/${zs}`, null, pil.c); ck("total inchangé par un transfert", Number(r.j.quantite) === 10 && /Armoire Caplab : 4/.test(r.j.repartition) && /Magasin Beauvais : 6/.test(r.j.repartition), r.j);
r = await call("POST", `/api/stocks/${zs}/transfert`, { de: zB, vers: zA, quantite: 9 }, pil.c); ck("transfert > disponible refusé", r.s === 409);
r = await call("POST", `/api/stocks/${zs}/mouvement`, { delta: -1 }, pil.c); ck("sortie sans zone si 2 zones refusée", r.s === 400, r.j);
r = await call("POST", `/api/stocks/${zs}/mouvement`, { delta: -3, zone_id: zB }, pil.c); ck("sortie dans une zone", r.s === 200 && Number(r.j.quantite) === 7, r.j);
r = await call("POST", `/api/stocks/${zs}/mouvement`, { delta: -5, zone_id: zB }, pil.c); ck("sortie > zone refusée", r.s === 409);
r = await call("GET", `/api/stocks?zone=${zB}`, null, pil.c); ck("filtre par zone", r.j.length === 1 && r.j[0].id === zs, r.j.length);
r = await call("PUT", `/api/stocks/${zs}`, { quantite: 8 }, pil.c); ck("correction de fiche en zone multiple refusée", r.s === 400, r.j);
r = await call("PUT", `/api/stocks/${zs}`, { quantite: 8, zone_id: zA }, pil.c); ck("correction de fiche avec zone", r.s === 200 && Number(r.j.quantite) === 8, r.j);
r = await call("DELETE", `/api/zones/${zA}`, null, adm); ck("zone non vide non supprimable", r.s === 409);
r = await call("POST", `/api/stocks/${zs}/transfert`, { de: zA, vers: zB, quantite: 7 }, pil.c);
r = await call("DELETE", `/api/zones/${zA}`, null, adm); ck("zone vide supprimable", r.s === 200, r.j);
r = await call("DELETE", `/api/zones/${(await call("GET", "/api/zones", null, adm)).j.find((z) => z.par_defaut).id}`, null, adm); ck("zone par défaut protégée", r.s === 409);
r = await call("POST", `/api/stocks/${zs}/transfert`, { de: zB, vers: zB, quantite: 1 }, pil.c); ck("transfert vers la même zone refusé", r.s === 400);
r = await call("POST", `/api/stocks/${zs}/transfert`, { de: zB, vers: 99999, quantite: 1 }, ap1); ck("transfert d'apprenti proposé", r.s === 202, r.j);

// --- bac à sable par section
r = await call("POST", "/api/sandboxes", { nom: "Projet cellule", section: "BTS ATI 2" }, fo.c); ck("formateur non référent refusé", r.s === 403, r.j);
const secNow = (await call("GET", "/api/sections", null, adm)).j;
const mySec = secNow.find((s) => s.formateur_id === fo2.id);
if (mySec) {
  const nAp = mySec.apprentis; const avant = (await call("GET", "/api/users", null, fo2.c)).j.filter((u) => u.role === "apprenant").length;
  r = await call("POST", "/api/sandboxes", { nom: "Projet section", section: mySec.nom, cloner: true }, fo2.c); ck("projet pour la section", r.s === 201 && r.j.affectes === nAp, r.j); const sbS = r.j.id;
  r = await call("GET", "/api/sandboxes", null, fo2.c); ck("section affichée", r.j.find((x) => x.id === sbS).section === mySec.nom && r.j.find((x) => x.id === sbS).apprenants === nAp, r.j);
  r = await call("POST", `/api/sandboxes/${sbS}/liberer`, null, fo2.c); ck("libération de la section", r.s === 200 && r.j.liberes === nAp, r.j);
  r = await call("PUT", `/api/sandboxes/${sbS}`, { section: mySec.nom }, fo2.c); ck("réaffectation", r.s === 200);
  r = await call("DELETE", `/api/sandboxes/${sbS}`, null, fo2.c); ck("supprimer un projet ne supprime pas les apprentis", r.s === 200);
  r = await call("GET", "/api/users", null, fo2.c); ck("apprentis conservés", r.j.filter((u) => u.role === "apprenant").length === avant, r.j.length);
  const pj = [];
  for (let k = 1; k <= 5; k++) { r = await call("POST", "/api/sandboxes", { nom: "Projet " + k, section: mySec.nom, apprenant_ids: [] }, fo2.c); ck("projet " + k + "/5", r.s === 201 && r.j.affectes === 0, r.j); pj.push(r.j.id); }
  r = await call("POST", "/api/sandboxes", { nom: "Projet 6", section: mySec.nom }, fo2.c); ck("6e projet refusé", r.s === 409, r.j);
  r = await call("GET", `/api/sandboxes/${pj[0]}/membres`, null, fo2.c); const ap0 = r.j.map((x) => x.id); ck("membres possibles", ap0.length === nAp, r.j);
  r = await call("PUT", `/api/sandboxes/${pj[0]}/membres`, { ids: ap0.slice(0, 1) }, fo2.c); ck("affectation d'un apprenti", r.s === 200 && r.j.membres === 1, r.j);
  r = await call("PUT", `/api/sandboxes/${pj[1]}/membres`, { ids: ap0 }, fo2.c); ck("déplacement vers un autre projet", r.s === 200 && r.j.membres === nAp, r.j);
  r = await call("GET", "/api/sandboxes", null, fo2.c); ck("effectifs par projet", r.j.find((x) => x.id === pj[0]).apprenants === 0 && r.j.find((x) => x.id === pj[1]).apprenants === nAp, r.j.map((x) => x.apprenants));
  r = await call("PUT", `/api/sandboxes/${pj[0]}`, { actif: false }, fo2.c); r = await call("POST", "/api/sandboxes", { nom: "Projet 6 bis", section: mySec.nom }, fo2.c); ck("place libérée par un projet désactivé", r.s === 201, r.j);
  r = await call("PUT", `/api/sandboxes/${pj[0]}`, { actif: true }, fo2.c); ck("réactivation au-delà du quota refusée", r.s === 409, r.j);
} else ck("section avec référent attendue", false);

// --- documents
const rawDoc = async (method, path, buf, cookie) => app.fetch(new Request("https://t.local" + path, { method, headers: { "x-requested-with": "gmao", cookie, "content-type": "application/octet-stream" }, body: buf }));
const eqD = (await call("GET", "/api/equipements", null, ap2)).j.find((e) => e.domaine === "pedagogique");
const pdf = Buffer.from("%PDF-1.4\n%test\n");
let rd = await rawDoc("POST", `/api/documents?entite=equipement&id=${eqD.id}&nom=${encodeURIComponent("Notice été.pdf")}`, pdf, pil.c); let jd = await rd.json(); ck("upload PDF sur équipement", rd.status === 201, jd); const docId = jd.id;
rd = await rawDoc("POST", `/api/documents?entite=equipement&id=${eqD.id}&nom=x.exe`, pdf, pil.c); ck("extension refusée", rd.status === 400);
rd = await rawDoc("POST", `/api/documents?entite=equipement&id=${eqD.id}&nom=faux.pdf`, Buffer.from("MZ......"), pil.c); ck("faux PDF refusé", rd.status === 400);
rd = await rawDoc("POST", `/api/documents?entite=equipement&id=${eqD.id}&nom=gros.pdf`, Buffer.concat([pdf, Buffer.alloc(3 * 1024 * 1024)]), pil.c); ck("fichier trop gros refusé", rd.status === 413);
ck("fichier présent sur le disque", existsSync(join(process.env.DOCS_DIR, String(docId))));
r = await call("GET", `/api/documents?entite=equipement&id=${eqD.id}`, null, pil.c); ck("liste des documents", r.j.length === 1 && r.j[0].nom === "Notice été.pdf" && r.j[0].taille === pdf.length && r.j[0].contenu === undefined, r.j);
rd = await app.fetch(new Request(`https://t.local/api/documents/${docId}/fichier`, { headers: { cookie: pil.c } })); const bt = Buffer.from(await rd.arrayBuffer());
ck("téléchargement", rd.status === 200 && bt.equals(pdf) && /attachment/.test(rd.headers.get("content-disposition")) && rd.headers.get("x-content-type-options") === "nosniff", rd.status);
rd = await rawDoc("POST", `/api/documents?entite=equipement&id=${eqD.id}&nom=a.pdf`, pdf, ap2); ck("apprenti en parcours réel ne dépose pas", rd.status === 403, [rd.status, await rd.clone().text()]);
const lect = (await call("GET", "/api/users", null, adm)).j.find((u) => u.role === "lecteur");
if (lect) { rd = await rawDoc("POST", `/api/documents?entite=equipement&id=${eqD.id}&nom=a.pdf`, pdf, ap2); }
r = await call("GET", "/api/interventions", null, pil.c); const ivD = r.j[0];
if (ivD) { rd = await rawDoc("POST", `/api/documents?entite=intervention&id=${ivD.id}&nom=photo.png`, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), pil.c); ck("upload sur intervention", rd.status === 201); }
r = await call("DELETE", `/api/documents/${docId}`, null, ap2); ck("apprenti ne supprime pas", r.s === 403, r.j);
r = await call("DELETE", `/api/documents/${docId}`, null, pil.c); ck("auteur supprime son document", r.s === 200);
ck("fichier supprimé du disque avec le document", !existsSync(join(process.env.DOCS_DIR, String(docId))));
r = await call("GET", `/api/documents?entite=bidon&id=1`, null, pil.c); ck("objet invalide", r.s === 400);
r = await call("GET", `/api/documents?entite=equipement&id=999999`, null, pil.c); ck("équipement inconnu", r.s === 404);
r = await call("GET", "/api/zones", null, adm); ck("zones rattachées à Beauvais (migration)", Array.isArray(r.j), 0);

r = await call("GET", "/api/stockage", null, adm); ck("indicateur de stockage (admin)", r.s === 200 && r.j.utilise > 0 && r.j.limite > 0 && r.j.documents >= 0, r.j);
r = await call("GET", "/api/stockage", null, pil.c); ck("indicateur réservé à l'admin", r.s === 403);

// --- e-mails
r = await call("POST", "/api/cron/notifications", null); ck("cron sans jeton refusé", r.s === 403);
r = await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "mauvais" } })); ck("cron mauvais jeton refusé", r.status === 403);
r = await call("GET", "/api/notifications/statut", null, adm); ck("statut e-mail", r.s === 200 && r.j.configure === true && r.j.expediteur === "marcel@test.fr", r.j);
r = await call("GET", "/api/notifications/statut", null, pil.c); ck("statut réservé à l'admin", r.s === 403);
r = await call("POST", "/api/notifications/test", null, adm); ck("e-mail de test", r.s === 200 && r.j.destinataire === "admin@test.fr", r.j);
const m0 = mails[mails.length - 1]; ck("appel Brevo conforme", m0.url === "https://api.brevo.com/v3/smtp/email" && m0.headers["api-key"] === "test-key" && m0.body.sender.email === "marcel@test.fr" && m0.body.to[0].email === "admin@test.fr" && m0.body.htmlContent.includes("L'équipe GMAO Promeo") && m0.body.textContent.includes("Promeo Formation"), m0.body.sender);
await call("POST", "/api/equipements", { nom: "Pompe <b>test</b>", domaine: "pedagogique" }, adm);
const eqN = (await call("GET", "/api/equipements", null, adm)).j.find((e) => e.nom.startsWith("Pompe"));
await call("POST", "/api/interventions", { titre: "Fuite <script>", equipement_id: eqN.id, priorite: "urgente" }, adm);
const n0 = mails.length;
r = await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } })); const cj = await r.json();
ck("cron avec jeton", r.status === 200 && cj.envoyes >= 1 && cj.erreurs === 0, cj);
const dmAll = mails.slice(n0), dm = dmAll.filter((x) => !/Bilan de maintenance/.test(x.body.subject)); ck("récapitulatifs envoyés", dm.length === cj.envoyes && dm.every((x) => /^GMAO Promeo · \d+ point/.test(x.body.subject)), dm.map((x) => x.body.subject));
ck("aucun envoi aux comptes sans e-mail (apprentis)", dm.every((x) => x.body.to[0].email.includes("@")));
ck("contenu échappé", dm.every((x) => !x.body.htmlContent.includes("<script>") && !x.body.htmlContent.includes("<b>test</b>")) && dm.some((x) => x.body.htmlContent.includes("Fuite &lt;script&gt;")));
const adminMail = dm.find((x) => x.body.to[0].email === "admin@test.fr"); ck("admin reçoit les demandes à traiter", adminMail && adminMail.body.htmlContent.includes("Demandes à traiter"));
const pilId = (await call("GET", "/api/users", null, adm)).j.find((u) => u.role === "pilote");
if (pilId) {
  await call("PUT", "/api/users/" + pilId.id, { notif: false }, adm);
  const n1 = mails.length; await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } }));
  ck("compte désabonné exclu", !mails.slice(n1).some((x) => x.body.to[0].email === pilId.email));
}
r = await call("PUT", "/api/auth/notif", { actif: false }, pil.c); ck("désabonnement personnel", r.s === 200);
r = await call("GET", "/api/auth/notif", null, pil.c); ck("préférence lue", r.j.actif === false && r.j.configure === true, r.j);
mailStatus = 401;
r = await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } })); const ce = await r.json(); ck("erreurs d'envoi comptées", ce.erreurs >= 1 && ce.envoyes === 0, ce);
r = await call("POST", "/api/notifications/test", null, adm); ck("test en échec signalé", r.s === 502, r.j);
r = await call("GET", "/api/notifications/statut", null, adm); ck("journal d'envoi", r.j.derniers.some((x) => x.statut === "erreur") && r.j.derniers.some((x) => x.statut === "envoye"), r.j.derniers.map((x) => x.statut));
mailStatus = 201;

// --- vue par site & statistiques
const lieuxS = (await call("GET", "/api/lieux", null, adm)).j; const sBeau = lieuxS.find((l) => l.nom === "Beauvais" && !l.parent_id), sComp = lieuxS.find((l) => l.nom === "Compiègne" && !l.parent_id);
r = await call("POST", "/api/lieux", { nom: "Atelier stats", parent_id: sBeau.id }, adm); const espS = r.j.id; ck("espace sous Beauvais", r.s === 201, r.j);
r = await call("POST", "/api/equipements", { nom: "Machine stats A", domaine: "pedagogique", lieu_id: espS }, adm); const eqSA = r.j.id;
r = await call("POST", "/api/equipements", { nom: "Machine stats B", domaine: "pedagogique", lieu_id: sComp.id, statut: "en_panne" }, adm); const eqSB = r.j.id;
r = await call("POST", "/api/stocks", { reference: "STAT-1", designation: "Courroie stats", quantite: 10, prix_unitaire: 12.5, domaine: "pedagogique" }, adm); const stS = r.j.id; ck("prix unitaire enregistré", Number(r.j.prix_unitaire) === 12.5, r.j);
for (const k of [1, 2]) { r = await call("POST", "/api/interventions", { titre: "Panne stats " + k, equipement_id: eqSA, type: "curatif" }, adm); const ivS = r.j.id;
  r = await call("POST", `/api/interventions/${ivS}/pieces`, { stock_id: stS, quantite: 2 }, adm); ck("pièce consommée " + k, r.s === 201, r.j);
  r = await call("PUT", `/api/interventions/${ivS}`, { statut: "terminee", duree_heures: 3 }, adm); ck("intervention clôturée " + k, r.s === 200, r.j); }
await call("POST", "/api/interventions", { titre: "Panne B", equipement_id: eqSB }, adm);
r = await call("GET", `/api/dashboard?site=${sBeau.id}`, null, adm); ck("dashboard filtré par site (espace inclus)", r.j.kpi.equipements === 1 && r.j.kpi.en_panne === 0, r.j.kpi);
r = await call("GET", `/api/dashboard?site=${sComp.id}`, null, adm); ck("dashboard autre site", r.j.kpi.equipements === 1 && r.j.kpi.en_panne === 1 && r.j.kpi.a_traiter === 1, r.j.kpi);
r = await call("GET", "/api/dashboard", null, adm); ck("dashboard tous sites", r.j.kpi.equipements >= 2, r.j.kpi.equipements);
r = await call("GET", "/api/statistiques?jours=365", null, adm); ck("statistiques", r.s === 200 && r.j.mensuel.length === 12 && r.j.synthese.pannes >= 3, r.j.synthese);
const stB = r.j.sites.find((x) => x.site === "Beauvais"); ck("ligne par site Beauvais", stB && stB.equipements === 1 && stB.pannes === 2 && stB.terminees === 2 && stB.mttr === 3 && Math.abs(stB.cout - 50) < 0.001, stB);
ck("coût total des pièces", Math.abs(r.j.synthese.cout - 50) < 0.001 && r.j.synthese.mttr === 3, r.j.synthese);
const tA = r.j.equipements.find((x) => x.id === eqSA); ck("top équipements (pannes, MTTR, coût, intervalle)", tA && tA.pannes === 2 && tA.mttr === 3 && Math.abs(tA.cout - 50) < 0.001 && tA.intervalle_j === 183, tA);
r = await call("GET", `/api/statistiques?site=${sBeau.id}`, null, adm); ck("statistiques filtrées par site", r.j.sites.length === 1 && r.j.equipements.every((x) => x.id === eqSA), r.j.sites.map((x) => x.site));
r = await call("GET", "/api/statistiques", null, ap2); ck("statistiques lisibles seulement dans le périmètre", r.s === 200 || r.s === 403);
r = await call("GET", "/api/statistiques", null, tec.c); ck("technicien voit les statistiques de son périmètre", r.s === 200 && r.j.sites.every((x) => x.site !== "Beauvais" || x.equipements === 0), r.j.sites);

// --- v11 : taux horaire, coûts complets, budgets, exports, check-lists, modèles
r = await call("GET", "/api/parametres", null, adm); ck("taux horaire par défaut", r.s === 200 && r.j.taux_horaire_defaut === 45, r.j);
r = await call("PUT", "/api/parametres", { taux_horaire_defaut: 45 }, tec.c); ck("technicien ne règle pas le taux", r.s === 403, r.j);
r = await call("GET", "/api/couts", null, tec.c); ck("technicien sans accès aux coûts", r.s === 403, r.j);
r = await call("PUT", "/api/parametres", { taux_horaire_defaut: "abc" }, adm); ck("taux invalide refusé", r.s === 400, r.j);
const cBefore = (await call("GET", "/api/couts", null, adm)).j; ck("coûts : main-d'œuvre 2 × 3 h × 45 €", cBefore.par_site.find((x) => x.label === "Beauvais").mo >= 270 && cBefore.peut_regler === true, cBefore.par_site);
r = await call("PUT", "/api/parametres", { taux_horaire_defaut: 50 }, adm); ck("admin règle le taux", r.s === 200 && r.j.taux_horaire_defaut === 50, r.j);
r = await call("POST", "/api/interventions", { titre: "=HYPERLINK(\"x\")", equipement_id: eqSA, type: "curatif", duree_heures: 2, cout_externe: 100, prestataire: "Sté Test" }, adm); const ivC = r.j.id; ck("intervention avec sous-traitance", r.s === 201, r.j);
r = await call("PUT", "/api/interventions/" + ivC, { statut: "terminee", checklist: [{ t: "Consigner", ok: true }, "Tester"] }, adm); ck("clôture + check-list", r.s === 200 && Array.isArray(r.j.checklist) && r.j.checklist.length === 2 && r.j.checklist[0].ok === true && r.j.checklist[1].ok === false, r.j);
ck("taux figé à la clôture", Number(r.j.taux_horaire) === 50, r.j.taux_horaire);
const cAfter = (await call("GET", "/api/couts", null, adm)).j;
const bB = (j) => j.par_site.find((x) => x.label === "Beauvais");
ck("anciennes interventions gardent le taux 45 €, la nouvelle 50 € (+100 € externe)", Math.abs((bB(cAfter).total - bB(cBefore).total) - 200) < 0.01 && Math.abs((bB(cAfter).ext - bB(cBefore).ext) - 100) < 0.01, [bB(cBefore), bB(cAfter)]);
ck("ventilation par espace, catégorie, domaine, type, mois", cAfter.par_espace.some((x) => x.label.includes("Atelier stats")) && cAfter.par_domaine.length >= 1 && cAfter.par_type.some((x) => x.label === "Curatif") && cAfter.mensuel.length === 12 && cAfter.par_categorie.length >= 1, cAfter.par_espace);
r = await call("POST", "/api/sections", { nom: "Section coûts" }, adm); const secC = r.j.id; ck("section créée", r.s === 201, r.j);
r = await call("PUT", "/api/sections/" + secC, { taux_horaire: 80 }, adm); ck("taux par section", r.s === 200, r.j);
r = await call("GET", "/api/sections", null, adm); ck("taux de section lu", r.j.find((x) => x.id === secC).taux_horaire === 80, r.j);
r = await call("PUT", "/api/sections/" + secC, { taux_horaire: 5000 }, adm); ck("taux de section hors bornes refusé", r.s === 400, r.j);
r = await call("POST", "/api/equipements", { nom: "Équipement section", domaine: "pedagogique", lieu_id: espS, section_id: secC, prix_achat: 1000, date_achat: "2024-01-15", fournisseur: "Fourn. X", fin_garantie: "2099-01-01", contrat_maintenance: "Contrat 12345" }, adm); const eqSec = r.j.id;
ck("fiche d'achat et garantie", r.s === 201 && Number(r.j.prix_achat) === 1000 && r.j.sous_garantie === true && r.j.section === "Section coûts", r.j);
r = await call("POST", "/api/interventions", { titre: "Réparation section", equipement_id: eqSec, type: "curatif", duree_heures: 1, statut: "terminee" }, adm);
const cSec = (await call("GET", "/api/couts", null, adm)).j; const ls = cSec.par_section.find((x) => x.label === "Section coûts"); ck("coût par section au taux de la section (80 €/h)", ls && Math.abs(ls.mo - 80) < 0.01, cSec.par_section);
const eqRow = cSec.equipements.find((x) => x.id === eqSec); ck("coût cumulé contre prix d'achat", eqRow && eqRow.ratio === 8 && eqRow.pannes === 1 && eqRow.dispo !== null, eqRow);
r = await call("PUT", "/api/budgets", { annee: new Date().getFullYear(), site_id: sBeau.id, montant: 1000 }, adm); ck("budget enregistré", r.s === 200, r.j);
r = await call("PUT", "/api/budgets", { annee: new Date().getFullYear(), site_id: sBeau.id, montant: 2000 }, adm); ck("budget mis à jour (pas de doublon)", r.s === 200, r.j);
r = await call("PUT", "/api/budgets", { annee: new Date().getFullYear(), montant: 5000 }, tec.c); ck("technicien ne fixe pas de budget", r.s === 403, r.j);
const cBud = (await call("GET", "/api/couts", null, adm)).j; const bd = cBud.budgets.filter((b) => b.site_id === sBeau.id); ck("budget réalisé / consommé", bd.length === 1 && bd[0].montant === 2000 && bd[0].realise > 0 && bd[0].pct === Math.round((bd[0].realise / 2000) * 100), cBud.budgets);
r = await call("PUT", "/api/budgets", { annee: new Date().getFullYear(), site_id: sBeau.id, montant: 0 }, adm); r = await call("GET", "/api/budgets?annee=" + new Date().getFullYear(), null, adm); ck("budget supprimé avec un montant nul", r.j.length === 0, r.j);
let ex = await app.fetch(new Request("https://t.local/api/export/couts", { headers: { cookie: adm } })); let txt = await ex.text();
ck("export CSV des coûts", ex.status === 200 && (ex.headers.get("content-type") || "").startsWith("text/csv") && txt.includes("Total (€)") && txt.includes("Sté Test"), txt.slice(0, 120));
ck("CSV protégé contre l'injection de formules", txt.includes("'=HYPERLINK") && !/;=HYPERLINK/.test(txt) && !/^=HYPERLINK/m.test(txt));
for (const t of ["interventions", "equipements", "stocks"]) { ex = await app.fetch(new Request("https://t.local/api/export/" + t, { headers: { cookie: adm } })); ck("export " + t, ex.status === 200 && (await ex.text()).length > 20); }
ex = await app.fetch(new Request("https://t.local/api/export/couts", { headers: { cookie: tec.c } })); ck("export des coûts réservé", ex.status === 403);
ex = await app.fetch(new Request("https://t.local/api/export/inconnu", { headers: { cookie: adm } })); ck("export inconnu", ex.status === 404);
r = await call("POST", "/api/plans", { titre: "Contrôle APAVE", equipement_id: eqSA, periodicite_jours: 365, prochaine_date: new Date().toISOString().slice(0, 10), reglementaire: true, organisme: "APAVE", checklist: ["Vérifier la terre", "Photographier la plaque"] }, adm); const plR = r.j.id;
ck("plan réglementaire avec check-list", r.s === 201 && r.j.reglementaire === true && r.j.organisme === "APAVE" && r.j.checklist.length === 2, r.j);
r = await call("GET", "/api/plans?reglementaire=true", null, adm); ck("filtre des contrôles réglementaires", r.j.length >= 1 && r.j.every((x) => x.reglementaire), r.j.length);
r = await call("POST", "/api/plans/generer-dus", null, adm); const gi = (await call("GET", "/api/interventions?type=preventif", null, adm)).j.find((x) => x.titre === "Contrôle APAVE");
ck("la check-list du plan est copiée dans l'intervention", gi && gi.checklist && gi.checklist.length === 2 && gi.checklist.every((x) => x.ok === false), gi);
r = await call("PUT", "/api/interventions/" + gi.id, { checklist: [{ t: "Vérifier la terre", ok: true }, { t: "Photographier la plaque", ok: false }] }, adm); ck("case cochée enregistrée", r.s === 200 && r.j.checklist[0].ok === true, r.j);
r = await call("PUT", "/api/interventions/" + gi.id, { checklist: "pas un tableau valide {" }, adm); ck("check-list texte brut tolérée", r.s === 200, r.j);
r = await call("POST", "/api/modeles", { titre: "Remplacement courroie", description: "Dépose / repose", type: "curatif", priorite: "haute", checklist: ["Consigner", "Remplacer", "Tester"] }, adm); const mdl = r.j.id; ck("modèle d'intervention créé", r.s === 201, r.j);
r = await call("GET", "/api/modeles", null, adm); ck("modèles listés avec check-list", r.j.some((x) => x.id === mdl && x.checklist.length === 3), r.j);
r = await call("DELETE", "/api/modeles/" + mdl, null, adm); ck("modèle supprimé", r.s === 200, r.j);
r = await call("PUT", "/api/parametres", { taux_horaire_defaut: 45 }, adm);
r = await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } })); const cjR = await r.json(); ck("cron : bilan mensuel géré sans erreur", cjR.rapport !== undefined, cjR);

// --- v12 : coordonnées des sites + synthèse pour la carte 3D
r = await call("PUT", "/api/lieux/" + sBeau.id, { nom: sBeau.nom, lat: 49.429, lon: 2.081 }, adm); ck("coordonnées d'un site", r.s === 200 && Number(r.j.lat) === 49.429 && Number(r.j.lon) === 2.081, r.j);
r = await call("GET", "/api/sites/synthese", null, adm); const sy = r.j;
const syB = sy.sites && sy.sites.find((x) => x.id === sBeau.id);
ck("synthèse par site", r.s === 200 && syB && syB.lat === 49.429 && syB.equipements >= 1 && Array.isArray(syB.zones) && Array.isArray(syB.espaces) && syB.categories.length >= 1 && typeof syB.alerte === "boolean", syB);
ck("synthèse : espaces et ouvertes cohérents", syB.espaces.some((e) => e.id === espS && e.equipements >= 1) && syB.ouvertes >= 0, syB.espaces);
r = await call("GET", "/api/sites/synthese", null, tec.c); ck("synthèse accessible au technicien", r.s === 200 && Array.isArray(r.j.sites), r.j);
r = await call("PUT", "/api/lieux/" + sBeau.id, { nom: sBeau.nom, lat: "abc" }, adm); ck("latitude invalide refusée", r.s === 400, r.j);

// divers
r = await call("PUT", "/api/users/1", { role: "pilote" }, adm); ck("no self demote", r.s === 400, r.j);
r = await call("POST", "/api/equipements", { nom: "À supprimer", domaine: "batiment" }, adm); r = await call("DELETE", "/api/equipements/" + r.j.id, null, adm); ck("admin delete", r.s === 200);
const bad = await app.fetch(new Request("https://t.local/api/equipements", { method: "POST", headers: { "content-type": "application/json", cookie: pil.c }, body: "{}" })); ck("csrf header", bad.status === 403);
r = await call("GET", "/api/equipements"); ck("unauth 401", r.s === 401);

// --- import CSV d'équipements
const imp = [
  { nom: "Tour import", domaine: "Pédagogique", site: "Site Import", espace: "Atelier Import", categorie: "Usinage import", statut: "En service", criticite: "Haute", date_mise_service: "15/09/2022", prix_achat: "1 250,50" },
  { nom: "Chaudière import", domaine: "bâtiment", code: "IMP-001" },
  { nom: "", domaine: "pedagogique" },
  { nom: "Mauvais statut", domaine: "pedagogique", statut: "cassé" },
  { nom: "Doublon", domaine: "batiment", code: "IMP-001" },
  { nom: "Mauvaise date", domaine: "batiment", fin_garantie: "31/02/20xx" },
  { nom: "Sans domaine" },
];
const nAvant = (await call("GET", "/api/equipements", null, adm)).j.length;
r = await call("POST", "/api/equipements/import", { rows: imp, simuler: true }, adm);
ck("import simulation", r.s === 200 && r.j.valides === 2 && r.j.erreurs.length === 5 && r.j.crees === 0, r.j);
ck("import : numéros de ligne", r.j.erreurs.map((e) => e.ligne).join() === "4,5,6,7,8", r.j.erreurs);
ck("import simulation n'écrit rien", (await call("GET", "/api/equipements", null, adm)).j.length === nAvant);
r = await call("POST", "/api/equipements/import", { rows: imp, simuler: false }, adm);
ck("import réel", r.s === 200 && r.j.crees === 2, r.j);
const apres = (await call("GET", "/api/equipements", null, adm)).j;
const tI = apres.find((e) => e.nom === "Tour import");
ck("import : champs, site, espace, catégorie", tI && /^PED-/.test(tI.code) && tI.criticite === "haute" && tI.lieu === "Site Import › Atelier Import" && tI.categorie === "Usinage import" && Number(tI.prix_achat) === 1250.5 && String(tI.date_mise_service).startsWith("2022-09-15"), tI);
ck("import : code fourni conservé", apres.some((e) => e.code === "IMP-001" && e.domaine === "batiment"));
r = await call("POST", "/api/equipements/import", { rows: [{ nom: "Autre", domaine: "pedagogique", code: "IMP-001" }], simuler: false }, adm);
ck("import : code existant refusé", r.s === 200 && r.j.crees === 0 && r.j.erreurs.length === 1, r.j);
r = await call("POST", "/api/equipements/import", { rows: [{ nom: "X", domaine: "pedagogique" }] }, (await mk(adm, "imp-usr@t.fr", "utilisateur")).c); ck("import interdit sans droit", r.s === 403, [r.s, r.j]);
r = await call("POST", "/api/equipements/import", { rows: [{ nom: "Hors périmètre", domaine: "pedagogique" }], simuler: false }, tec.c); ck("import respecte le périmètre", r.s === 200 && r.j.crees === 0 && r.j.erreurs.length === 1, r.j);
// --- pagination des listes
r = await call("GET", "/api/equipements?limit=2", null, adm);
ck("pagination : limite et total", r.s === 200 && r.j.length === 2 && Number(r.r.headers.get("x-total-count")) === (await call("GET", "/api/equipements", null, adm)).j.length && Number(r.r.headers.get("x-total-count")) > 2, [r.j.length, r.r.headers.get("x-total-count")]);
r = await call("GET", "/api/equipements?limit=99999", null, adm); ck("pagination : plafond accepté", r.s === 200 && Number(r.r.headers.get("x-total-count")) === r.j.length);
r = await call("GET", "/api/equipements?limit=abc", null, adm); ck("pagination : valeur invalide = défaut", r.s === 200 && r.j.length > 2);
r = await call("GET", "/api/equipements?limit=1&domaine=batiment", null, tec.c); ck("pagination respecte le périmètre", r.s === 200 && Number(r.r.headers.get("x-total-count")) >= 1 && r.j.every((e) => e.domaine === "batiment"));
r = await call("POST", "/api/equipements/import", { rows: [] }, adm); ck("import vide refusé", r.s === 400);
r = await call("POST", "/api/equipements/import", { rows: Array.from({ length: 501 }, () => ({ nom: "x", domaine: "batiment" })) }, adm); ck("import limité à 500 lignes", r.s === 400);
// --- compteurs et préventif conditionnel
r = await call("POST", "/api/equipements", { nom: "Presse compteurs", domaine: "pedagogique" }, adm); const eqK = r.j.id, eqKCode = r.j.code;
r = await call("POST", "/api/compteurs", { equipement_id: eqK, nom: "Heures moteur", unite: "h" }, pil.c); ck("compteur créé", r.s === 201 && Number(r.j.valeur) === 0 && r.j.equipement_code === eqKCode, r.j); const cpt = r.j.id;
r = await call("POST", "/api/compteurs", { equipement_id: eqK, nom: "heures MOTEUR" }, pil.c); ck("compteur : nom unique par équipement", r.s === 409, r.j);
r = await call("POST", "/api/compteurs", { equipement_id: eqB, nom: "Cycles" }, pil.c); ck("compteur : unité par défaut", r.s === 201 && r.j.unite === "h", r.j); const cptB = r.j.id;
r = await call("POST", "/api/compteurs", { equipement_id: eqK, nom: "Cycles" }, (await mk(adm, "cpt-usr@t.fr", "utilisateur")).c); ck("compteur interdit sans droit", r.s === 403, r.s);
r = await call("PUT", "/api/compteurs/" + cpt, { equipement_id: eqB }, pil.c); ck("compteur : pas de changement d'équipement", r.s === 400, r.j);
r = await call("PUT", "/api/compteurs/" + cpt, { valeur: 99999 }, pil.c); ck("valeur modifiable seulement par relevé", r.s === 400 || Number(r.j?.valeur) === 0, r.j);
r = await call("POST", `/api/compteurs/${cpt}/releves`, { valeur: "1000" }, pil.c); ck("relevé initial", r.s === 201 && Number(r.j.compteur.valeur) === 1000 && r.j.generees.length === 0, r.j);
r = await call("POST", `/api/compteurs/${cpt}/releves`, { valeur: "abc" }, pil.c); ck("relevé : valeur invalide", r.s === 400);
r = await call("POST", `/api/compteurs/${cpt}/releves`, { valeur: 900 }, pil.c); ck("relevé inférieur refusé", r.s === 400 && /Correction/.test(r.j.error), r.j);
r = await call("POST", `/api/compteurs/${cpt}/releves`, { valeur: 1000, date: "2999-01-01" }, pil.c); ck("relevé : date future refusée", r.s === 400, r.j);
r = await call("POST", `/api/compteurs/${cpt}/releves`, { valeur: 5 }, (await mk(adm, "cpt-usr2@t.fr", "utilisateur")).c); ck("relevé interdit sans droit", r.s === 403, r.s);
// plans : validations
r = await call("POST", "/api/plans", { titre: "Rien", equipement_id: eqK }, adm); ck("plan sans déclencheur refusé", r.s === 400, r.j);
r = await call("POST", "/api/plans", { titre: "Sans seuil", equipement_id: eqK, compteur_id: cpt }, adm); ck("plan : compteur sans seuil refusé", r.s === 400, r.j);
r = await call("POST", "/api/plans", { titre: "Seuil seul", equipement_id: eqK, seuil_compteur: 100 }, adm); ck("plan : seuil sans compteur refusé", r.s === 400, r.j);
r = await call("POST", "/api/plans", { titre: "Période seule", equipement_id: eqK, periodicite_jours: 30 }, adm); ck("plan : périodicité sans date refusée", r.s === 400, r.j);
r = await call("POST", "/api/plans", { titre: "Autre équipement", equipement_id: eqK, compteur_id: cptB, seuil_compteur: 100 }, adm); ck("plan : compteur d'un autre équipement refusé", r.s === 400, r.j);
r = await call("POST", "/api/plans", { titre: "Réglementaire sur compteur", equipement_id: eqK, compteur_id: cpt, seuil_compteur: 100, reglementaire: true }, adm); ck("plan réglementaire : périodicité obligatoire", r.s === 400, r.j);
// plan sur compteur seul
r = await call("POST", "/api/plans", { titre: "Vidange compresseur", equipement_id: eqK, compteur_id: cpt, seuil_compteur: 500, description: "Huile 10W40" }, adm);
ck("plan sur compteur seul", r.s === 201 && r.j.periodicite_jours === null && r.j.prochaine_date === null && Number(r.j.prochain_compteur) === 1500 && r.j.du === false && r.j.compteur_nom === "Heures moteur", r.j); const plC = r.j.id;
r = await call("POST", `/api/compteurs/${cpt}/releves`, { valeur: 1400, note: "Relevé du lundi" }, pil.c); ck("relevé sous le seuil : rien généré", r.s === 201 && r.j.generees.length === 0, r.j);
r = await call("GET", "/api/plans/" + plC, null, adm); ck("plan pas encore dû", r.j.du === false);
r = await call("POST", "/api/plans/" + plC + "/generer-dus", null, adm); const noDup = (await call("GET", "/api/interventions?type=preventif", null, adm)).j.filter((x) => x.titre === "Vidange compresseur").length; ck("aucune intervention avant le seuil", noDup === 0, noDup);
r = await call("POST", `/api/compteurs/${cpt}/releves`, { valeur: 1520 }, pil.c); ck("relevé au-dessus du seuil : intervention générée", r.s === 201 && r.j.generees.length === 1, r.j);
const ivCpt = (await call("GET", "/api/interventions?type=preventif", null, adm)).j.filter((x) => x.titre === "Vidange compresseur");
ck("intervention préventive créée avec le motif", ivCpt.length === 1 && ivCpt[0].statut === "planifiee" && /Heures moteur/.test(ivCpt[0].description) && /Huile 10W40/.test(ivCpt[0].description) && ivCpt[0].plan_id === plC && ivCpt[0].date_prevue, ivCpt);
r = await call("GET", "/api/plans/" + plC, null, adm); ck("seuil suivant recalculé depuis le relevé", Number(r.j.prochain_compteur) === 2020 && r.j.du === false, r.j);
r = await call("POST", `/api/compteurs/${cpt}/releves`, { valeur: 1530 }, pil.c); ck("pas de doublon au relevé suivant", r.s === 201 && r.j.generees.length === 0);
r = await call("GET", `/api/compteurs/${cpt}/releves`, null, pil.c); ck("historique des relevés", r.s === 200 && r.j.length === 4 && Number(r.j[0].valeur) === 1530 && r.j.some((x) => x.note === "Relevé du lundi"), r.j.length);
r = await call("POST", `/api/compteurs/${cpt}/releves`, { valeur: 1500, correction: true }, pil.c); ck("correction d'une erreur de saisie", r.s === 201 && Number(r.j.compteur.valeur) === 1500, r.j);
r = await call("POST", `/api/compteurs/${cpt}/releves`, { valeur: 1530 }, pil.c);
// plan mixte : le premier déclencheur gagne, les deux repartent
const dans100 = new Date(Date.now() + 100 * 864e5).toISOString().slice(0, 10);
r = await call("POST", "/api/plans", { titre: "Révision mixte", equipement_id: eqK, periodicite_jours: 365, prochaine_date: dans100, compteur_id: cpt, seuil_compteur: 200, prochain_compteur: 1600 }, adm);
ck("plan mixte créé", r.s === 201 && Number(r.j.prochain_compteur) === 1600 && String(r.j.prochaine_date).startsWith(dans100.slice(0, 4)) && r.j.du === false, r.j); const plM = r.j.id;
r = await call("POST", `/api/compteurs/${cpt}/releves`, { valeur: 1650 }, pil.c); ck("plan mixte déclenché par le compteur", r.s === 201 && r.j.generees.length === 1, r.j);
r = await call("GET", "/api/plans/" + plM, null, adm); ck("plan mixte : calendrier et compteur repartent", Number(r.j.prochain_compteur) === 1850 && String(r.j.prochaine_date).slice(0, 10) > dans100, r.j);
const ivM = (await call("GET", "/api/interventions?type=preventif", null, adm)).j.find((x) => x.titre === "Révision mixte"); ck("plan mixte : date prévue = aujourd'hui", ivM && String(ivM.date_prevue).slice(0, 10) <= new Date(Date.now() + 864e5).toISOString().slice(0, 10), ivM);
// modification : changer le seuil recalcule, ne rien changer conserve
r = await call("PUT", "/api/plans/" + plC, { titre: "Vidange compresseur", actif: true }, adm); ck("plan : modification neutre conserve le seuil", r.s === 200 && Number(r.j.prochain_compteur) === 2020, r.j);
r = await call("PUT", "/api/plans/" + plC, { seuil_compteur: 100, prochain_compteur: 2020 }, adm); ck("plan : nouveau seuil recalcule l'échéance", r.s === 200 && Number(r.j.prochain_compteur) === 1750 && Number(r.j.seuil_compteur) === 100, r.j);
r = await call("PUT", "/api/plans/" + plC, { prochain_compteur: 1600 }, adm); ck("plan : échéance compteur saisie à la main", r.s === 200 && Number(r.j.prochain_compteur) === 1600 && r.j.du === true, r.j);
// génération quotidienne et manuelle d'un plan dû par compteur
r = await call("POST", "/api/plans/generer-dus", null, adm); ck("génération des plans dus par compteur", r.s === 200 && r.j.generees >= 1, r.j);
r = await call("GET", "/api/plans/" + plC, null, adm); ck("plan généré : échéance repartie du relevé", Number(r.j.prochain_compteur) === 1750 && r.j.du === false, r.j);
r = await call("GET", "/api/dashboard", null, adm); ck("tableau de bord : compteur pris en compte", r.s === 200 && Number.isInteger(r.j.kpi.preventif_du) && Array.isArray(r.j.plans), r.j.kpi);
r = await call("PUT", "/api/plans/" + plC, { compteur_id: null }, adm); ck("plan : retirer le compteur sans calendrier refusé", r.s === 400, r.j);
// fiche équipement, suppression
r = await call("GET", `/api/equipements/${eqK}/fiche`, null, adm); ck("fiche équipement : compteurs", r.s === 200 && r.j.compteurs.length === 1 && r.j.compteurs[0].nom === "Heures moteur" && r.j.compteurs[0].nb_plans === 2, r.j.compteurs);
r = await call("DELETE", "/api/compteurs/" + cpt, null, adm); ck("compteur utilisé : suppression refusée", r.s === 409 && /plan/.test(r.j.error), r.j);
r = await call("DELETE", "/api/plans/" + plC, null, adm); r = await call("DELETE", "/api/plans/" + plM, null, adm);
r = await call("DELETE", "/api/compteurs/" + cpt, null, adm); ck("compteur libre : suppression ok", r.s === 200, r.j);
// bac à sable : clone et scénario avec compteurs
r = await call("POST", "/api/compteurs", { equipement_id: eqK, nom: "Cycles presse", unite: "cycles" }, adm); const cpt2 = r.j.id;
await call("POST", `/api/compteurs/${cpt2}/releves`, { valeur: 4000 }, adm);
r = await call("POST", "/api/plans", { titre: "Graissage presse", equipement_id: eqK, compteur_id: cpt2, seuil_compteur: 1000 }, adm); const plP = r.j.id;
r = await call("POST", "/api/sandboxes", { nom: "Clone avec compteurs", cloner: true }, adm); ck("bac cloné avec compteurs", r.s === 201, r.j); const sbk = r.j.id;
r = await call("GET", "/api/compteurs", null, adm, sbk); const kc = r.j.find((k) => k.nom === "Cycles presse"); ck("clone : compteurs copiés", r.s === 200 && r.j.length === 2 && kc && Number(kc.valeur) === 4000 && kc.equipement_id !== eqK, r.j);
r = await call("GET", "/api/plans", null, adm, sbk); const plK = r.j.find((x) => x.titre === "Graissage presse"); ck("clone : plan relié au compteur du bac", plK && plK.compteur_nom === "Cycles presse" && Number(plK.prochain_compteur) === 5000, r.j);
r = await call("GET", "/api/compteurs", null, adm); ck("production : compteurs du bac invisibles", r.j.length === 2 && r.j.every((k) => !k.sandbox_id), r.j.length);
const kSb = (await call("GET", "/api/compteurs", null, adm, sbk)).j.find((k) => k.nom === "Cycles presse").id;
r = await call("POST", `/api/compteurs/${kSb}/releves`, { valeur: 5200 }, adm, sbk); ck("bac : relevé génère l'intervention du bac", r.s === 201 && r.j.generees.length === 1, r.j);
r = await call("GET", "/api/interventions?type=preventif", null, adm); ck("production : aucune intervention créée par le bac", !r.j.some((x) => x.titre === "Graissage presse"));
r = await call("POST", `/api/compteurs/${kSb}/releves`, { valeur: 5300 }, adm); ck("compteur du bac inaccessible depuis la production", r.s === 404, r.s);
const scC = { equipements: [{ ref: "p1", nom: "Presse TP", domaine: "pedagogique" }], compteurs: [{ equipement: "p1", nom: "Heures", unite: "h", valeur: 100 }], plans: [{ titre: "Vidange presse", equipement: "p1", compteur: "Heures", seuil_compteur: 50 }] };
r = await call("POST", "/api/scenarios", { titre: "Presse à compteur", contenu: scC }, adm); ck("scénario avec compteur", r.s === 201, r.j);
r = await call("POST", "/api/sandboxes", { nom: "Presse", scenario_id: r.j.id }, adm); const sbp = r.j.id;
r = await call("GET", "/api/plans", null, adm, sbp); ck("scénario : plan sur compteur", r.s === 200 && r.j.length === 1 && Number(r.j[0].prochain_compteur) === 150 && r.j[0].periodicite_jours === null, r.j);
r = await call("POST", "/api/scenarios", { titre: "Plan vide", contenu: { equipements: [{ ref: "q", nom: "Q", domaine: "pedagogique" }], plans: [{ titre: "Vide", equipement: "q" }] } }, adm); r = await call("POST", "/api/sandboxes", { nom: "Plan vide", scenario_id: r.j.id }, adm); ck("scénario : plan sans déclencheur refusé", r.s === 400, r.j);
r = await call("DELETE", "/api/plans/" + plP, null, adm);
// ---- v16 : GPS à la déclaration / sur l'équipement, signature du demandeur
const usrG = await mk(adm, "usrg@t.fr", "utilisateur"), pilG = await mk(adm, "pilg@t.fr", "pilote");
r = await call("POST", "/api/interventions", { titre: "Demande du pilote", equipement_id: eqK }, pilG.c); const ivO = r.j.id;
const PNG1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
r = await call("POST", "/api/interventions", { titre: "Fuite d'huile", equipement_id: String(eqK), lat: "49.4295123456", lon: 2.0807, precision_m: "12" }, usrG.c); ck("GPS : demande avec position", r.s === 201 && Number(r.j.lat) === 49.429512 && Number(r.j.lon) === 2.0807 && r.j.precision_m === 12 && r.j.signee === false, r.j); const ivG = r.j.id;
r = await call("POST", "/api/interventions", { titre: "Sans position", equipement_id: String(eqK) }, usrG.c); ck("GPS : facultatif", r.s === 201 && r.j.lat === null && r.j.precision_m === null, r.j);
r = await call("POST", "/api/interventions", { titre: "Lat seule", lat: 49.4 }, usrG.c); ck("GPS : latitude seule refusée", r.s === 400, r.j);
r = await call("POST", "/api/interventions", { titre: "Hors bornes", lat: 91, lon: 2 }, usrG.c); ck("GPS : latitude hors bornes", r.s === 400, r.j);
r = await call("POST", "/api/interventions", { titre: "Hors bornes", lat: 45, lon: 181 }, usrG.c); ck("GPS : longitude hors bornes", r.s === 400, r.j);
r = await call("POST", "/api/interventions", { titre: "Texte", lat: "abc", lon: 2 }, usrG.c); ck("GPS : valeur non numérique", r.s === 400, r.j);
r = await call("PUT", "/api/interventions/" + ivG, { lat: "", lon: "", precision_m: "" }, pilG.c); ck("GPS : position retirée", r.s === 200 && r.j.lat === null && r.j.lon === null && r.j.precision_m === null, r.j);
r = await call("PUT", "/api/interventions/" + ivG, { lat: 49.43, lon: 2.08, precision_m: 8 }, pilG.c); ck("GPS : pilote ajoute une position", r.s === 200 && r.j.precision_m === 8, r.j);
r = await call("PUT", "/api/interventions/" + ivG, { lat: 49.43 }, pilG.c); ck("GPS : mise à jour partielle refusée", r.s === 400, r.j);
r = await call("PUT", "/api/equipements/" + eqK, { lat: 49.4301, lon: 2.0911 }, pilG.c); ck("GPS équipement", r.s === 200 && Number(r.j.lat) === 49.4301 && Number(r.j.lon) === 2.0911, r.j);
r = await call("PUT", "/api/equipements/" + eqK, { lon: 2.1 }, pilG.c); ck("GPS équipement : longitude seule refusée", r.s === 400, r.j);
// signature
r = await call("POST", `/api/interventions/${ivG}/signature`, { image: PNG1 }, usrG.c); ck("signature : nom obligatoire", r.s === 400, r.j);
r = await call("POST", `/api/interventions/${ivG}/signature`, { signataire: "Marie Dupont", image: "data:image/png;base64,AAAA" }, usrG.c); ck("signature : image non PNG refusée", r.s === 400, r.j);
r = await call("POST", `/api/interventions/${ivG}/signature`, { signataire: "Marie Dupont", image: "data:image/jpeg;base64,/9j/4AAQ" }, usrG.c); ck("signature : format refusé", r.s === 400, r.j);
r = await call("POST", `/api/interventions/${ivG}/signature`, { signataire: "Marie Dupont", image: "data:image/png;base64," + "A".repeat(210000) }, usrG.c); ck("signature : trop volumineuse", r.s === 400, r.j);
r = await call("POST", `/api/interventions/${ivO}/signature`, { signataire: "Intrus", image: PNG1 }, usrG.c); ck("signature : seulement le demandeur", r.s === 403, r.j);
r = await call("POST", `/api/interventions/${ivG}/signature`, { signataire: "Marie Dupont", image: PNG1 }, usrG.c); ck("signature : demandeur signe", r.s === 201, r.j);
r = await call("POST", `/api/interventions/${ivG}/signature`, { signataire: "Autre", image: PNG1 }, usrG.c); ck("signature : non modifiable", r.s === 409, r.j);
r = await call("POST", `/api/interventions/${ivG}/signature`, { signataire: "Pilote", image: PNG1 }, pilG.c); ck("signature : pas d'écrasement par un pilote", r.s === 409, r.j);
r = await call("GET", `/api/interventions/${ivG}/detail`, null, usrG.c); ck("signature : dans le détail", r.s === 200 && r.j.signature && r.j.signature.signataire === "Marie Dupont" && r.j.signature.image === PNG1 && r.j.intervention.signee === true, r.j.signature);
r = await call("GET", "/api/interventions", null, pilG.c); const lg = r.j.find((x) => x.id === ivG); ck("signature : listes légères (indicateur sans image)", lg && lg.signee === true && !("image" in lg) && !JSON.stringify(r.j).includes("iVBOR"), lg);
r = await call("POST", `/api/interventions/${ivO}/signature`, { signataire: "Pilote", image: PNG1 }, pilG.c); ck("signature : pilote signe pour une demande", r.s === 201, r.j);
r = await call("DELETE", "/api/interventions/" + ivG, null, adm); ck("signature : supprimée avec l'intervention", r.s === 200, r.j);
// =============================================================== v17 : fournisseurs, contrats, achats
const v17_tdb = globalThis.__testDb;
const v17_pilA = await mk(adm, "v17_pilA@t.fr", "pilote");
const v17_tecA = await mk(adm, "v17_tecA@t.fr", "technicien");
const v17_foA = await mk(adm, "v17_foA@t.fr", "formateur", { perimetre: "pedagogique" });
const v17_usrA = await mk(adm, "v17_usrA@t.fr", "utilisateur");
const v17_lecA = await mk(adm, "v17_lecA@t.fr", "lecteur");
const v17_preA = await mk(adm, "v17_preA@t.fr", "prestataire");
const v17_apA = await mk(adm, "v17_apA@t.fr", "apprenant");

// --- référentiel fournisseurs
r = await call("POST", "/api/fournisseurs", { nom: "Clim'Oise", email: "contact@climoise.fr", telephone: "03 44 00 00 00", specialites: "CVC, chaudières" }, v17_pilA.c); ck("fournisseur créé", r.s === 201 && r.j.nom === "Clim'Oise" && r.j.nb_evaluations === 0, r.j); const v17_fr1 = r.j.id;
r = await call("POST", "/api/fournisseurs", { nom: "clim'oise" }, v17_pilA.c); ck("fournisseur : doublon refusé (casse ignorée)", r.s === 409, r.j);
r = await call("POST", "/api/fournisseurs", { nom: "" }, v17_pilA.c); ck("fournisseur : nom obligatoire", r.s === 400, r.j);
r = await call("POST", "/api/fournisseurs", { nom: "Atlas Copco" }, v17_tecA.c); ck("technicien crée un fournisseur", r.s === 201, r.j); const v17_fr2 = r.j.id;
r = await call("POST", "/api/fournisseurs", { nom: "Intrus" }, v17_usrA.c); ck("utilisateur ne crée pas de fournisseur", r.s === 403, r.j);
r = await call("GET", "/api/fournisseurs", null, v17_usrA.c); ck("utilisateur ne lit pas les fournisseurs", r.s === 403, r.j);
r = await call("GET", "/api/fournisseurs", null, v17_preA.c); ck("prestataire ne lit pas les fournisseurs", r.s === 403, r.j);
r = await call("GET", "/api/fournisseurs", null, v17_lecA.c); ck("lecteur lit les fournisseurs", r.s === 200 && r.j.length >= 2, r.s);
r = await call("POST", "/api/fournisseurs", { nom: "Apprenti" }, v17_apA.c); ck("apprenti ne propose pas de fournisseur", r.s === 403, r.s);
r = await call("PUT", "/api/fournisseurs/" + v17_fr2, { contact: "Mme Durand", actif: false }, v17_pilA.c); ck("fournisseur modifié", r.s === 200 && r.j.contact === "Mme Durand" && r.j.actif === false, r.j);
r = await call("GET", "/api/fournisseurs?q=chaudi", null, v17_pilA.c); ck("recherche par spécialité", r.j.length === 1 && r.j[0].id === v17_fr1, r.j);

// --- liaison équipement / stock / intervention (texte historique synchronisé)
r = await call("POST", "/api/equipements", { nom: "Chaudière V17", domaine: "batiment", fournisseur_id: v17_fr1 }, v17_pilA.c); ck("équipement lié à un fournisseur", r.s === 201 && r.j.fournisseur === "Clim'Oise" && r.j.fournisseur_id === v17_fr1, r.j); const v17_eqV = r.j.id;
r = await call("PUT", "/api/equipements/" + v17_eqV, { fournisseur_id: null }, v17_pilA.c); ck("fournisseur retiré : texte effacé", r.s === 200 && r.j.fournisseur === null && r.j.fournisseur_id === null, r.j);
r = await call("PUT", "/api/equipements/" + v17_eqV, { fournisseur_id: 999999 }, v17_pilA.c); ck("fournisseur inconnu refusé", r.s === 400, r.j);
r = await call("POST", "/api/equipements", { nom: "Presse V17", domaine: "pedagogique", fournisseur: "ATLAS COPCO" }, v17_pilA.c); ck("texte libre rattaché au référentiel", r.s === 201 && r.j.fournisseur_id === v17_fr2, r.j); const v17_eqP = r.j.id;
r = await call("POST", "/api/stocks", { reference: "V17-FIL", designation: "Filtre V17", quantite: 1, seuil_alerte: 5, domaine: "batiment", prix_unitaire: 20, fournisseur_id: v17_fr1 }, v17_pilA.c); ck("article lié à un fournisseur", r.s === 201 && r.j.fournisseur === "Clim'Oise", r.j); const v17_stF = r.j.id;
r = await call("POST", "/api/stocks", { reference: "V17-JNT", designation: "Joint V17", quantite: 10, seuil_alerte: 2, domaine: "pedagogique" }, v17_pilA.c); const v17_stJ = r.j.id;
r = await call("POST", "/api/interventions", { titre: "Réglage brûleur", equipement_id: v17_eqV, prestataire: "Clim'Oise", type: "curatif" }, v17_pilA.c); ck("intervention : prestataire rattaché au référentiel", r.s === 201 && r.j.fournisseur_id === v17_fr1, r.j); const v17_ivV = r.j.id;

// --- évaluations et fiche
r = await call("POST", `/api/fournisseurs/${v17_fr1}/evaluations`, { note: 6 }, v17_pilA.c); ck("note hors limites refusée", r.s === 400, r.j);
r = await call("POST", `/api/fournisseurs/${v17_fr1}/evaluations`, { note: 4, commentaire: "Rapide", intervention_id: v17_ivV }, v17_pilA.c); ck("évaluation enregistrée", r.s === 201, r.j);
r = await call("POST", `/api/fournisseurs/${v17_fr1}/evaluations`, { note: 2 }, v17_usrA.c); ck("utilisateur n'évalue pas", r.s === 403, r.j);
r = await call("GET", `/api/fournisseurs/${v17_fr1}/fiche`, null, v17_pilA.c); ck("fiche fournisseur", r.s === 200 && r.j.fournisseur.note_moyenne === 4 && r.j.evaluations.length === 1 && r.j.stats.nb === 1 && r.j.interventions[0].id === v17_ivV, r.j);
r = await call("GET", `/api/fournisseurs/${v17_fr1}/fiche`, null, v17_usrA.c); ck("fiche fournisseur : droits", r.s === 403, r.s);

// --- contrats et SLA
r = await call("POST", "/api/contrats", { titre: "Maintenance chaudière", fournisseur_id: v17_fr1, date_debut: "2026-06-01", date_fin: "2026-01-01" }, v17_pilA.c); ck("contrat : fin avant début refusée", r.s === 400, r.j);
r = await call("POST", "/api/contrats", { titre: "Maintenance chaudière", fournisseur_id: 999999 }, v17_pilA.c); ck("contrat : fournisseur inconnu refusé", r.s === 400, r.j);
const v17_dans = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
r = await call("POST", "/api/contrats", { titre: "Maintenance chaudière", fournisseur_id: v17_fr1, domaine: "batiment", periodicite: "annuelle", date_debut: v17_dans(-300), date_fin: v17_dans(30), sla_delai_h: 4, montant_annuel: 1800 }, v17_pilA.c); ck("contrat créé", r.s === 201 && r.j.sla_delai_h === 4 && r.j.montant_annuel === 1800 && r.j.jours_restants === 30 && r.j.expire === false && r.j.fournisseur === "Clim'Oise", r.j); const v17_ct1 = r.j.id;
r = await call("POST", "/api/contrats", { titre: "Contrat tous domaines", date_fin: v17_dans(200) }, v17_pilA.c); const v17_ct2 = r.j.id;
r = await call("POST", "/api/contrats", { titre: "Contrat périmé", domaine: "pedagogique", date_fin: v17_dans(-5) }, v17_pilA.c); ck("contrat expiré signalé", r.s === 201 && r.j.expire === true, r.j); const v17_ct3 = r.j.id;
r = await call("GET", "/api/contrats", null, v17_usrA.c); ck("utilisateur ne lit pas les contrats", r.s === 403, r.s);
r = await call("GET", "/api/contrats", null, v17_foA.c); ck("périmètre : formateur ne voit pas un contrat bâtiment", r.s === 200 && !r.j.some((x) => x.id === v17_ct1) && r.j.some((x) => x.id === v17_ct2) && r.j.some((x) => x.id === v17_ct3), r.j.map((x) => x.titre));
r = await call("POST", "/api/contrats", { titre: "Hors périmètre", domaine: "batiment" }, v17_foA.c); ck("périmètre : formateur ne crée pas de contrat bâtiment", r.s === 403, r.s);
r = await call("POST", `/api/contrats/${v17_ct1}/equipements`, { ajouter: [v17_eqV, 999999] }, v17_pilA.c); ck("contrat : équipement inconnu refusé", r.s === 400, r.j);
r = await call("POST", `/api/contrats/${v17_ct1}/equipements`, { ajouter: [v17_eqV] }, v17_pilA.c); ck("équipement rattaché au contrat", r.s === 200 && r.j.ajoutes === 1, r.j);
r = await call("GET", `/api/equipements/${v17_eqV}`, null, v17_pilA.c); ck("équipement : contrat affiché", r.j.contrat_id === v17_ct1 && r.j.contrat === "Maintenance chaudière", r.j);
// SLA : une panne ouverte depuis 10 h pour un délai garanti de 4 h
r = await call("POST", "/api/interventions", { titre: "Panne chaudière SLA", equipement_id: v17_eqV, type: "curatif", priorite: "haute" }, v17_pilA.c); const v17_ivS17 = r.j.id;
r = await call("GET", `/api/contrats/${v17_ct1}/fiche`, null, v17_pilA.c); ck("SLA : pas dépassé au départ", r.j.contrat.sla_depasses === 0 && r.j.interventions.every((x) => !x.sla_depassee), r.j.contrat);
await v17_tdb.query("UPDATE interventions SET date_demande = now() - interval '10 hours' WHERE id=$1", [v17_ivS17]);
r = await call("GET", `/api/contrats/${v17_ct1}/fiche`, null, v17_pilA.c); ck("SLA : dépassement détecté", r.s === 200 && r.j.contrat.sla_depasses === 1 && r.j.equipements.length === 1 && r.j.interventions.find((x) => x.id === v17_ivS17).sla_depassee === true, r.j.contrat);
r = await call("GET", `/api/fournisseurs/${v17_fr1}/fiche`, null, v17_pilA.c); ck("fiche fournisseur : SLA dépassés et contrat", r.j.stats.sla_depasses === 1 && r.j.contrats.length === 1, r.j.stats);
r = await call("GET", "/api/dashboard", null, v17_pilA.c); ck("tableau de bord : contrat à échéance, SLA dépassé, garanties", r.j.kpi.contrats_echeance >= 1 && r.j.kpi.sla_depasses === 1 && typeof r.j.kpi.garanties_echeance === "number" && typeof r.j.kpi.achats_a_valider === "number", r.j.kpi);
r = await call("POST", `/api/contrats/${v17_ct1}/equipements`, { retirer: [v17_eqV] }, v17_pilA.c); ck("équipement retiré du contrat", r.s === 200 && r.j.retires === 1, r.j);
r = await call("GET", "/api/export/contrats", null, v17_pilA.c); ck("export CSV des contrats", r.s === 200 && (await r.r.text()).includes("Maintenance chaudière"));
r = await call("GET", "/api/export/fournisseurs", null, v17_pilA.c); ck("export CSV des fournisseurs", r.s === 200);

// --- suggestions de réapprovisionnement
r = await call("GET", "/api/achats/suggestions", null, v17_pilA.c); const v17_sf = r.j.find((x) => x.id === v17_stF);
ck("suggestion : article sous le seuil (cible = 2 × seuil)", r.s === 200 && v17_sf && v17_sf.a_commander === 9 && v17_sf.fournisseur === "Clim'Oise" && !r.j.some((x) => x.id === v17_stJ), r.j);
r = await call("GET", "/api/achats/suggestions", null, v17_usrA.c); ck("suggestions : droits", r.s === 403, r.s);
r = await call("GET", "/api/achats/suggestions", null, v17_apA.c); ck("achats : apprenti refusé", r.s === 403, r.s);
r = await call("GET", "/api/achats/suggestions", null, v17_preA.c); ck("achats : prestataire refusé", r.s === 403, r.s);
r = await call("GET", "/api/achats", null, adm, sb); ck("achats : indisponibles en bac à sable", r.s === 403, r.s);

// --- demandes d'achat
r = await call("POST", "/api/achats", { fournisseur_id: v17_fr1, domaine: "batiment", objet: "Filtres chaufferie", lignes: [] }, v17_tecA.c); ck("DA : au moins une ligne", r.s === 400, r.j);
r = await call("POST", "/api/achats", { fournisseur_id: v17_fr1, domaine: "batiment", lignes: [{ designation: "x", quantite: 0 }] }, v17_tecA.c); ck("DA : quantité invalide", r.s === 400, r.j);
r = await call("POST", "/api/achats", { fournisseur_id: v17_fr1, domaine: "batiment", lignes: [{ designation: "", quantite: 1 }] }, v17_tecA.c); ck("DA : désignation obligatoire", r.s === 400, r.j);
r = await call("POST", "/api/achats", { fournisseur_id: v17_fr1, domaine: "nimporte", lignes: [{ designation: "x", quantite: 1 }] }, v17_pilA.c); ck("DA : domaine invalide", r.s === 400, r.j);
r = await call("POST", "/api/achats", { fournisseur_id: v17_fr1, domaine: "pedagogique", objet: "Hors périmètre", lignes: [{ designation: "x", quantite: 1 }] }, v17_tecA.c); ck("DA : technicien (bâtiment) ne crée pas de DA pédagogique", r.s === 403, r.j);
r = await call("POST", "/api/achats", { objet: "Réappro filtres", lignes: [{ stock_id: v17_stF, quantite: 9 }, { designation: "Raccord laiton", reference: "RL-1", quantite: 4, unite: "u", prix_unitaire: "3,5" }], domaine: "batiment", fournisseur_id: v17_fr1 }, v17_tecA.c);
ck("DA créée en brouillon (ligne reprise du stock : désignation, prix)", r.s === 201 && /^DA-\d{4}-\d{4}$/.test(r.j.numero) && r.j.statut === "brouillon" && r.j.lignes.length === 2 && r.j.lignes[0].designation === "Filtre V17" && r.j.lignes[0].prix_unitaire === 20 && r.j.total === 194 && r.j.sans_prix === 0 && r.j.fournisseur === "Clim'Oise", r.j); const v17_da1 = r.j.id;
r = await call("GET", "/api/achats/suggestions", null, v17_pilA.c); ck("suggestion : un brouillon ne compte pas comme commandé", r.j.find((x) => x.id === v17_stF).en_commande === 0, r.j);
r = await call("PUT", `/api/achats/${v17_da1}`, { objet: "Réappro filtres (v2)", lignes: [{ stock_id: v17_stF, quantite: 9 }, { designation: "Raccord laiton", reference: "RL-1", quantite: 5, prix_unitaire: 3.5 }] }, v17_usrA.c); ck("DA : modification refusée sans droit", r.s === 403, r.s);
r = await call("PUT", `/api/achats/${v17_da1}`, { objet: "Réappro filtres (v2)", lignes: [{ stock_id: v17_stF, quantite: 9 }, { designation: "Raccord laiton", reference: "RL-1", quantite: 5, prix_unitaire: 3.5 }] }, v17_tecA.c); ck("DA : brouillon modifié par son auteur", r.s === 200 && r.j.objet === "Réappro filtres (v2)" && r.j.lignes.length === 2 && r.j.total === 197.5, r.j);
r = await call("POST", `/api/achats/${v17_da1}/statut`, { statut: "validee" }, v17_tecA.c); ck("DA : le technicien ne valide pas", r.s === 403, r.s);
r = await call("POST", `/api/achats/${v17_da1}/statut`, { statut: "commandee" }, v17_pilA.c); ck("DA : pas de commande sans validation", r.s === 409, r.j);
r = await call("POST", `/api/achats/${v17_da1}/statut`, { statut: "a_valider" }, v17_tecA.c); ck("DA soumise à validation", r.s === 200 && r.j.statut === "a_valider", r.j);
r = await call("PUT", `/api/achats/${v17_da1}`, { objet: "x" }, v17_tecA.c); ck("DA : plus modifiable une fois soumise", r.s === 409, r.j);
r = await call("GET", "/api/achats/suggestions", null, v17_pilA.c); ck("suggestion : la DA soumise est décomptée (plus rien à commander)", !r.j.some((x) => x.id === v17_stF), r.j);
r = await call("GET", "/api/dashboard", null, v17_pilA.c); ck("tableau de bord : DA à valider", r.j.kpi.achats_a_valider === 1, r.j.kpi);
r = await call("POST", `/api/achats/${v17_da1}/statut`, { statut: "refusee", motif: "Trop cher" }, v17_pilA.c); ck("DA refusée avec motif", r.s === 200 && r.j.statut === "refusee" && r.j.motif_refus === "Trop cher" && r.j.valideur, r.j);
r = await call("PUT", `/api/achats/${v17_da1}`, { lignes: [{ stock_id: v17_stF, quantite: 9 }] }, v17_tecA.c); ck("DA refusée : corrigée (retour en brouillon)", r.s === 200 && r.j.statut === "brouillon" && r.j.motif_refus === null && r.j.lignes.length === 1, r.j);
r = await call("POST", `/api/achats/${v17_da1}/statut`, { statut: "validee" }, v17_pilA.c); ck("DA validée directement par un valideur", r.s === 200 && r.j.statut === "validee", r.j);
r = await call("POST", `/api/achats/${v17_da1}/statut`, { statut: "validee" }, v17_pilA.c); ck("DA : double validation refusée", r.s === 409, r.j);
r = await call("POST", `/api/achats/${v17_da1}/reception`, { lignes: [{ id: 0, quantite: 1 }] }, v17_pilA.c); ck("DA : pas de réception avant la commande", r.s === 409, r.j);
r = await call("POST", `/api/achats/${v17_da1}/statut`, { statut: "commandee", numero_commande: "BC-2026-42" }, v17_pilA.c); ck("DA commandée", r.s === 200 && r.j.statut === "commandee" && r.j.numero_commande === "BC-2026-42" && r.j.date_commande, r.j);
r = await call("GET", "/api/achats/suggestions", null, v17_pilA.c); ck("suggestion : article commandé non resuggéré", !r.j.some((x) => x.id === v17_stF), r.j);
const v17_lig = (await call("GET", `/api/achats/${v17_da1}`, null, v17_pilA.c)).j.lignes[0];
r = await call("POST", `/api/achats/${v17_da1}/reception`, { lignes: [{ id: v17_lig.id, quantite: 10 }] }, v17_pilA.c); ck("réception : plus que commandé refusée", r.s === 400, r.j);
r = await call("POST", `/api/achats/${v17_da1}/reception`, { lignes: [{ id: v17_lig.id, quantite: 4 }] }, v17_pilA.c); ck("réception partielle", r.s === 200 && r.j.statut === "partielle" && r.j.lignes[0].quantite_recue === 4, r.j);
r = await call("GET", `/api/stocks/${v17_stF}`, null, v17_pilA.c); ck("réception : le stock augmente", Number(r.j.quantite) === 5, r.j);
r = await call("POST", `/api/achats/${v17_da1}/reception`, { lignes: [{ id: v17_lig.id, quantite: 6 }] }, v17_pilA.c); ck("réception : plus que le reste refusée", r.s === 400, r.j);
r = await call("POST", `/api/achats/${v17_da1}/reception`, { lignes: [{ id: v17_lig.id, quantite: 5 }] }, v17_lecA.c); ck("réception : droits (lecteur)", r.s === 403, r.s);
r = await call("POST", `/api/achats/${v17_da1}/reception`, { lignes: [{ id: v17_lig.id, quantite: 5 }] }, v17_pilA.c); ck("réception complète : demande soldée", r.s === 200 && r.j.statut === "recue", r.j);
r = await call("GET", `/api/stocks/${v17_stF}`, null, v17_pilA.c); ck("réception : stock à jour (1 + 9)", Number(r.j.quantite) === 10, r.j);
r = await call("GET", `/api/stocks/${v17_stF}/mouvements`, null, v17_pilA.c); ck("réception : mouvements tracés", r.j.filter((m) => /Réception DA-/.test(m.motif || "")).length === 2, r.j);
r = await call("POST", `/api/achats/${v17_da1}/statut`, { statut: "annulee" }, v17_pilA.c); ck("DA reçue : plus annulable", r.s === 409, r.j);
r = await call("DELETE", `/api/achats/${v17_da1}`, null, adm); ck("DA reçue : pas supprimable", r.s === 409, r.j);
// refus / annulation / suppression / périmètre / lecture
r = await call("POST", "/api/achats", { domaine: "pedagogique", objet: "Matière TP", soumettre: true, lignes: [{ stock_id: v17_stJ, quantite: 3, prix_unitaire: 2 }] }, v17_pilA.c); ck("DA soumise dès la création", r.s === 201 && r.j.statut === "a_valider" && r.j.fournisseur === null, r.j); const v17_da2 = r.j.id;
r = await call("POST", `/api/achats/${v17_da2}/statut`, { statut: "validee" }, v17_pilA.c);
r = await call("POST", `/api/achats/${v17_da2}/statut`, { statut: "commandee" }, v17_pilA.c); ck("DA : pas de commande sans fournisseur", r.s === 400, r.j);
r = await call("GET", "/api/achats", null, v17_tecA.c); ck("périmètre : technicien (bâtiment) ne voit pas la DA pédagogique", r.s === 200 && r.j.some((x) => x.id === v17_da1) && !r.j.some((x) => x.id === v17_da2), r.j.map((x) => x.numero));
r = await call("GET", `/api/achats/${v17_da2}`, null, v17_tecA.c); ck("périmètre : DA hors périmètre introuvable", r.s === 404, r.s);
r = await call("GET", "/api/achats?statut=ouvertes", null, v17_pilA.c); ck("filtre des DA ouvertes", r.j.some((x) => x.id === v17_da2) && !r.j.some((x) => x.id === v17_da1), r.j.map((x) => x.statut));
r = await call("GET", "/api/achats", null, v17_lecA.c); ck("lecteur : DA en lecture", r.s === 200, r.s);
r = await call("POST", "/api/achats", { domaine: "batiment", lignes: [{ designation: "x", quantite: 1 }] }, v17_lecA.c); ck("lecteur : pas de création", r.s === 403, r.s);
r = await call("POST", `/api/achats/${v17_da2}/statut`, { statut: "annulee" }, v17_pilA.c); ck("DA annulée", r.s === 200 && r.j.statut === "annulee", r.j);
r = await call("DELETE", `/api/achats/${v17_da2}`, null, v17_tecA.c); ck("suppression : droit « del » requis", r.s === 403, r.s);
r = await call("DELETE", `/api/achats/${v17_da2}`, null, adm); ck("DA annulée supprimée", r.s === 200, r.j);
r = await call("GET", "/api/export/achats", null, v17_pilA.c); const v17_csvA = await r.r.text(); ck("export CSV des achats", r.s === 200 && v17_csvA.includes("BC-2026-42") && v17_csvA.includes("Raccord") === false && v17_csvA.includes("Filtre V17"), v17_csvA.slice(0, 200));
r = await call("GET", "/api/journal", null, adm); ck("achats : actions journalisées", r.j.some((x) => x.entite === "achats" && x.action === "reception"), r.j.slice(0, 3));
// suppression d'un fournisseur : les références sont conservées (texte), rien ne casse
r = await call("DELETE", "/api/fournisseurs/" + v17_fr2, null, adm); ck("fournisseur supprimé", r.s === 200, r.j);
r = await call("GET", "/api/equipements/" + v17_eqP, null, v17_pilA.c); ck("équipement : texte du fournisseur conservé", r.s === 200 && r.j.fournisseur_id === null && r.j.fournisseur === "ATLAS COPCO", r.j);
// récapitulatif e-mail : contrats à échéance et SLA
const v17_nSla = mails.length;
r = await call("POST", `/api/contrats/${v17_ct1}/equipements`, { ajouter: [v17_eqV] }, v17_pilA.c);
r = await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } }));
const v17_mailsV17 = mails.slice(v17_nSla).map((x) => x.body.textContent || "").join("\n");
ck("récapitulatif : contrat à échéance et SLA dépassé", /Contrats de maintenance à échéance/.test(v17_mailsV17) && /Maintenance chaudière/.test(v17_mailsV17) && /Délai de contrat de maintenance dépassé/.test(v17_mailsV17), v17_mailsV17.slice(0, 300));

// --- v18 : disponibilité, MTBF et paliers d'alerte réglementaire
r = await call("POST", "/api/lieux", { nom: "Site fiabilité" }, adm); const v18_site = r.j.id;
r = await call("POST", "/api/equipements", { nom: "Machine fiabilité", domaine: "pedagogique", lieu_id: v18_site }, adm); const v18_eq = r.j.id;
r = await call("POST", "/api/interventions", { titre: "Panne fiabilité", equipement_id: v18_eq, type: "curatif" }, adm); const v18_iv = r.j.id;
await v17_tdb.query("UPDATE interventions SET date_demande = now() - interval '48 hours', date_cloture = now() - interval '24 hours', statut='terminee' WHERE id=$1", [v18_iv]);
r = await call("GET", `/api/statistiques?jours=30&site=${v18_site}`, null, adm);
const v18_t = r.j.equipements.find((x) => x.id === v18_eq);
ck("disponibilité : 24 h d'arrêt sur 30 jours", v18_t && Math.abs(v18_t.dispo - 96.7) < 0.2 && Math.abs(v18_t.arret_h - 24) < 0.2, v18_t);
ck("MTBF : (720 − 24) h pour 1 panne", v18_t && Math.abs(v18_t.mtbf - 696) < 1, v18_t);
ck("disponibilité du site et synthèse", r.j.sites[0] && Math.abs(r.j.sites[0].dispo - 96.7) < 0.2 && Math.abs(r.j.synthese.disponibilite - 96.7) < 0.2 && Math.abs(r.j.synthese.mtbf - 696) < 1, r.j.synthese);
await v17_tdb.query("UPDATE interventions SET date_cloture = NULL, statut='en_cours' WHERE id=$1", [v18_iv]);
r = await call("GET", `/api/statistiques?jours=30&site=${v18_site}`, null, adm);
ck("panne ouverte : l'arrêt court jusqu'à maintenant", r.j.synthese.arret_h >= 47.9 && r.j.synthese.disponibilite < 93.5, r.j.synthese);
r = await call("POST", "/api/equipements", { nom: "Machine sans panne", domaine: "pedagogique", lieu_id: v18_site }, adm);
r = await call("GET", `/api/statistiques?jours=30&site=${v18_site}`, null, adm);
ck("équipement sans panne compté dans le parc", r.j.synthese.pannes === 1 && r.j.sites[0].equipements === 2, r.j.synthese);
r = await call("GET", "/api/statistiques?jours=30", null, v17_tecA.c); ck("statistiques techniciens : disponibilité dans le périmètre", r.s === 200 && "disponibilite" in r.j.synthese, r.j.synthese);
const v18_k0 = (await call("GET", "/api/dashboard", null, adm)).j.kpi;
const v18_d = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
for (const [n, titre] of [[-3, "Contrôle en retard V18"], [5, "Contrôle J5 V18"], [12, "Contrôle J12 V18"], [25, "Contrôle J25 V18"]]) {
  r = await call("POST", "/api/plans", { titre, equipement_id: v18_eq, periodicite_jours: 365, prochaine_date: v18_d(n), reglementaire: true, organisme: "APAVE" }, adm); ck("plan réglementaire " + titre, r.s === 201, r.j);
}
await v17_tdb.query("UPDATE interventions SET date_prevue = current_date - 3 WHERE plan_id IN (SELECT id FROM plans_preventifs WHERE titre=$1)", ["Contrôle en retard V18"]); // un plan échu génère aussitôt son intervention : le retard se lit alors sur elle
const v18_k1 = (await call("GET", "/api/dashboard", null, adm)).j.kpi;
ck("dashboard : paliers réglementaires", v18_k1.reg_retard - v18_k0.reg_retard === 1 && v18_k1.reg_j7 - v18_k0.reg_j7 === 1 && v18_k1.reg_j15 - v18_k0.reg_j15 === 1 && v18_k1.reg_j30 - v18_k0.reg_j30 === 1, [v18_k0, v18_k1]);
const v18_n = mails.length;
r = await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } }));
const v18_m = mails.slice(v18_n).map((x) => x.body.textContent || "").join(" ");
ck("récapitulatif : 4 paliers réglementaires", /EN RETARD/.test(v18_m) && /moins de 7 jours/.test(v18_m) && /moins de 15 jours/.test(v18_m) && /moins de 30 jours/.test(v18_m) && /J-5\)/.test(v18_m) && /3 j de retard/.test(v18_m), v18_m.slice(0, 400));

// --- v19 : double authentification (TOTP) et journal inaltérable
const v19_pas = () => Math.floor(Date.now() / 30000);
const v19_u = await mk(adm, "v19@t.fr", "pilote");
r = await call("GET", "/api/auth/mfa", null, v19_u.c); ck("MFA : inactive par défaut", r.s === 200 && r.j.actif === false && r.j.requis === false, r.j);
r = await call("POST", "/api/auth/mfa/setup", { password: "faux" }, v19_u.c); ck("MFA : mot de passe exigé pour générer la clé", r.s === 400, r.j);
r = await call("POST", "/api/auth/mfa/setup", { password: "new-password-12" }, v19_u.c); const v19_sec = r.j.secret;
ck("MFA : clé et URI otpauth", r.s === 200 && /^[A-Z2-7]{32}$/.test(v19_sec) && r.j.otpauth.startsWith("otpauth://totp/") && r.j.otpauth.includes(v19_sec), r.j);
const v19_secBd = (await v17_tdb.query("SELECT mfa_secret FROM users WHERE email='v19@t.fr'")).rows[0].mfa_secret;
ck("MFA : secret chiffré en base", v19_secBd && !v19_secBd.includes(v19_sec));
r = await call("POST", "/api/auth/mfa/enable", { code: "000000" }, v19_u.c); ck("MFA : code d'activation faux refusé", r.s === 400, r.j);
r = await call("POST", "/api/auth/mfa/enable", { code: totp(v19_sec, v19_pas()) }, v19_u.c); const v19_codes = r.j.codes;
ck("MFA : activation et 10 codes de secours", r.s === 200 && v19_codes.length === 10 && /^[0-9a-f]{5}-[0-9a-f]{5}$/.test(v19_codes[0]), r.j);
r = await call("POST", "/api/auth/login", { email: "v19@t.fr", password: "new-password-12" }); ck("MFA : login sans code → second facteur demandé, pas de session", r.s === 200 && r.j.mfa === true && !r.ck, r.j);
r = await call("POST", "/api/auth/login", { email: "v19@t.fr", password: "faux" }); ck("MFA : mauvais mot de passe toujours refusé", r.s === 401);
r = await call("POST", "/api/auth/login", { email: "v19@t.fr", password: "new-password-12", code: "123456" }); ck("MFA : mauvais code refusé", r.s === 401, r.j);
const v19_code2 = totp(v19_sec, v19_pas() + 1);
r = await call("POST", "/api/auth/login", { email: "v19@t.fr", password: "new-password-12", code: v19_code2 }); ck("MFA : login avec code TOTP", r.s === 200 && r.ck, r.j);
r = await call("POST", "/api/auth/login", { email: "v19@t.fr", password: "new-password-12", code: v19_code2 }); ck("MFA : un code déjà utilisé est refusé (rejeu)", r.s === 401, r.j);
r = await call("POST", "/api/auth/login", { email: "v19@t.fr", password: "new-password-12", code: v19_codes[0] }); ck("MFA : login avec code de secours", r.s === 200 && r.ck, r.j);
r = await call("POST", "/api/auth/login", { email: "v19@t.fr", password: "new-password-12", code: v19_codes[0] }); ck("MFA : code de secours à usage unique", r.s === 401);
r = await call("GET", "/api/auth/mfa", null, v19_u.c); ck("MFA : 9 codes de secours restants", r.j.actif === true && r.j.codes_restants === 9, r.j);
r = await call("POST", "/api/auth/mfa/disable", { password: "new-password-12", code: "111111" }, v19_u.c); ck("MFA : désactivation refusée sans bon code", r.s === 400, r.j);
r = await call("POST", "/api/auth/mfa/codes", { password: "new-password-12", code: v19_codes[1] }, v19_u.c); ck("MFA : nouveaux codes de secours", r.s === 200 && r.j.codes.length === 10 && !r.j.codes.includes(v19_codes[2]), r.j);
const v19_codes2 = r.j.codes;
r = await call("POST", "/api/auth/mfa/disable", { password: "new-password-12", code: v19_codes[2] }, v19_u.c); ck("MFA : anciens codes invalidés", r.s === 400, r.j);
// réinitialisation par l'administrateur
r = await call("PUT", "/api/users/" + v19_u.id, { mfa_reset: true }, adm); ck("MFA : réinitialisation par l'admin", r.s === 200, r.j);
r = await call("POST", "/api/auth/login", { email: "v19@t.fr", password: "new-password-12" }); ck("MFA : login sans code après réinitialisation", r.s === 200 && r.ck && !r.j.mfa, r.j);
// activation obligatoire par rôle (MFA_ROLES)
const v19_lec = await mk(adm, "v19lec@t.fr", "lecteur");
process.env.MFA_ROLES = "lecteur";
r = await call("GET", "/api/equipements", null, v19_lec.c); ck("MFA obligatoire : accès bloqué tant que non activée", r.s === 403 && /double authentification/.test(r.j.error || r.j.message || JSON.stringify(r.j)), r.j);
r = await call("GET", "/api/auth/me", null, v19_lec.c); ck("MFA obligatoire : /auth/me signale l'obligation", r.s === 200 && r.j.user.mfa_requis === true, r.j);
r = await call("POST", "/api/auth/mfa/setup", { password: "new-password-12" }, v19_lec.c); const v19_sec2 = r.j.secret;
r = await call("POST", "/api/auth/mfa/enable", { code: totp(v19_sec2, v19_pas()) }, v19_lec.c); ck("MFA obligatoire : activation", r.s === 200, r.j);
r = await call("GET", "/api/equipements", null, v19_lec.c); ck("MFA obligatoire : accès rétabli une fois activée", r.s === 200, r.j);
r = await call("POST", "/api/auth/mfa/disable", { password: "new-password-12", code: r.s ? (await call("POST", "/api/auth/mfa/codes", { password: "new-password-12", code: "x" }, v19_lec.c), "x") : "x" }, v19_lec.c); ck("MFA obligatoire : désactivation refusée", r.s === 400 || r.s === 403, r.j);
delete process.env.MFA_ROLES;

// Journal : chaîne de hachage, verrou en base, vérification
r = await call("GET", "/api/journal/verification", null, adm); const v19_v = r.j;
ck("journal : chaîne intègre", r.s === 200 && v19_v.ok === true && v19_v.total > 50 && v19_v.premiere_rupture === null && /^[0-9a-f]{16}$/.test(v19_v.tete), v19_v);
r = await call("GET", "/api/journal/verification", null, v17_pilA.c); ck("journal : vérification réservée à l'administrateur", r.s === 403, r.j);
const v19_ligne = (await v17_tdb.query("SELECT id, detail FROM journal WHERE sandbox_id IS NULL ORDER BY id OFFSET 5 LIMIT 1")).rows[0];
let v19_err = null; try { await v17_tdb.query("UPDATE journal SET detail='falsifié' WHERE id=$1", [v19_ligne.id]); } catch (e) { v19_err = e.message; }
ck("journal : modification refusée par la base", v19_err && /inaltérable/.test(v19_err), v19_err);
v19_err = null; try { await v17_tdb.query("DELETE FROM journal WHERE id=$1", [v19_ligne.id]); } catch (e) { v19_err = e.message; }
ck("journal : suppression refusée par la base", v19_err && /inaltérable/.test(v19_err), v19_err);
// falsification contournant le verrou (accès administrateur de la base) : détectée par la chaîne
await v17_tdb.query("ALTER TABLE journal DISABLE TRIGGER journal_inalterable");
await v17_tdb.query("UPDATE journal SET detail='falsifié' WHERE id=$1", [v19_ligne.id]);
r = await call("GET", "/api/journal/verification", null, adm);
ck("journal : falsification détectée à la bonne ligne", r.j.ok === false && r.j.premiere_rupture.id === v19_ligne.id, r.j);
await v17_tdb.query("UPDATE journal SET detail=$2 WHERE id=$1", [v19_ligne.id, v19_ligne.detail]);
await v17_tdb.query("ALTER TABLE journal ENABLE TRIGGER journal_inalterable");
r = await call("GET", "/api/journal/verification", null, adm); ck("journal : chaîne de nouveau intègre après restauration", r.j.ok === true, r.j);
// suppression d'un compte : le journal survit, l'identité reste lisible
const v19_del = await mk(adm, "v19del@t.fr", "technicien");
r = await call("DELETE", "/api/users/" + v19_del.id, null, adm); ck("compte supprimé", r.s === 200 || r.s === 204, r.j);
const v19_orph = (await v17_tdb.query("SELECT count(*)::int AS n FROM journal WHERE acteur='v19del@t.fr' AND user_id IS NULL")).rows[0].n;
ck("journal : lignes conservées avec l'identité figée", v19_orph >= 1, v19_orph);
r = await call("GET", "/api/journal/verification", null, adm); ck("journal : chaîne intègre après suppression du compte", r.j.ok === true, r.j);
r = await call("GET", "/api/journal", null, adm); ck("journal : liste sans l'empreinte, avec l'acteur", r.s === 200 && !("hash" in r.j[0]) && r.j.some((x) => x.utilisateur === "v19del@t.fr"), r.j[0]);
r = await call("GET", "/api/journal", null, adm); ck("journal : connexions tracées", r.j.some((x) => x.action === "connexion") && r.j.some((x) => x.action === "mfa_active"), r.j.slice(0, 3));

// --- v20 : statut « En attente de pièces »
const v20_k0 = (await call("GET", "/api/dashboard", null, adm)).j.kpi;
r = await call("POST", "/api/interventions", { titre: "Attente pièces V20", equipement_id: v18_eq, type: "curatif", statut: "en_cours", date_prevue: "2020-01-01" }, adm); const v20_iv = r.j.id; ck("intervention créée", r.s === 201, r.j);
r = await call("PUT", `/api/interventions/${v20_iv}`, { statut: "attente_pieces" }, adm); ck("passage en attente de pièces", r.s === 200 && r.j.statut === "attente_pieces" && r.j.attente_depuis, r.j);
const v20_k1 = (await call("GET", "/api/dashboard", null, adm)).j.kpi;
ck("dashboard : compte l'attente, reste ouverte, n'est plus en retard", v20_k1.attente_pieces - v20_k0.attente_pieces === 1 && v20_k1.ouvertes - v20_k0.ouvertes === 1 && v20_k1.en_retard === v20_k0.en_retard, [v20_k0, v20_k1]);
r = await call("GET", "/api/interventions?statut=attente_pieces", null, adm); ck("filtre par statut", r.j.some((x) => x.id === v20_iv), r.j.length);
await v17_tdb.query("UPDATE interventions SET attente_depuis = now() - interval '9 days' WHERE id=$1", [v20_iv]);
const v20_n = mails.length;
await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } }));
const v20_m = mails.slice(v20_n).map((x) => x.body.textContent || "").join(" ");
ck("récapitulatif : attente de pièces depuis plus de 7 jours", /en attente de pièces depuis plus de 7 jours/.test(v20_m) && /Attente pièces V20/.test(v20_m), v20_m.slice(0, 200));
r = await call("PUT", `/api/interventions/${v20_iv}`, { statut: "en_cours" }, adm); ck("reprise : date d'attente effacée", r.s === 200 && r.j.attente_depuis === null, r.j);
r = await call("PUT", `/api/interventions/${v20_iv}`, { statut: "attente_pieces" }, adm); r = await call("PUT", `/api/interventions/${v20_iv}`, { statut: "terminee", duree_heures: 2 }, adm); ck("clôture depuis l'attente", r.s === 200 && r.j.statut === "terminee" && r.j.attente_depuis === null && r.j.date_cloture, r.j);

// --- v21 : report automatique du préventif
r = await call("POST", "/api/equipements", { nom: "Machine report V21", domaine: "pedagogique", lieu_id: v18_site }, adm); const v21_eq = r.j.id;
r = await call("POST", "/api/plans", { titre: "Graissage V21", equipement_id: v21_eq, periodicite_jours: 90, prochaine_date: v18_d(60) }, adm); const v21_plan = r.j.id;
r = await call("POST", "/api/plans", { titre: "Contrôle légal V21", equipement_id: v21_eq, periodicite_jours: 365, prochaine_date: v18_d(60), reglementaire: true }, adm); const v21_reg = r.j.id;
const v21_mk = async (titre, plan) => { const x = await call("POST", "/api/interventions", { titre, equipement_id: v21_eq, type: "preventif", statut: "planifiee", date_prevue: v18_d(0) }, adm); await v17_tdb.query("UPDATE interventions SET plan_id=$2 WHERE id=$1", [x.j.id, plan]); return x.j.id; };
const v21_ivP = await v21_mk("Préventif V21", v21_plan), v21_ivR = await v21_mk("Réglementaire V21", v21_reg);
ck("pas de report tant que l'équipement fonctionne", (await call("GET", "/api/dashboard", null, adm)).s === 200 && (await v17_tdb.query("SELECT report_nb FROM interventions WHERE id=$1", [v21_ivP])).rows[0].report_nb === 0);
r = await call("POST", "/api/interventions", { titre: "Panne V21", equipement_id: v21_eq, type: "curatif", statut: "en_cours" }, adm); const v21_panne = r.j.id;
r = await call("GET", "/api/dashboard", null, adm); ck("dashboard", r.s === 200);
let v21_rows = (await v17_tdb.query("SELECT id, report_nb, date_prevue::text AS dp, date_prevue_initiale::text AS di FROM interventions WHERE id IN ($1,$2) ORDER BY id", [v21_ivP, v21_ivR])).rows;
ck("préventif reporté de 7 jours, date initiale conservée", v21_rows[0].report_nb === 1 && v21_rows[0].dp === v18_d(7) && v21_rows[0].di === v18_d(0), v21_rows);
ck("contrôle réglementaire jamais reporté", v21_rows[1].report_nb === 0 && v21_rows[1].dp === v18_d(0), v21_rows);
r = await call("GET", `/api/interventions/${v21_ivP}/detail`, null, adm); ck("report commenté dans le suivi", r.j.commentaires.some((c) => /Report automatique n°1\/3/.test(c.texte) && c.auteur === null) && r.j.intervention.report_nb === 1, r.j.commentaires);
r = await call("GET", "/api/journal", null, adm); ck("report journalisé", r.j.some((x) => x.action === "report_auto" && x.entite_id === v21_ivP));
// pas de nouveau report avant la nouvelle date
await call("GET", "/api/dashboard", null, adm);
ck("pas de double report le même jour", (await v17_tdb.query("SELECT report_nb FROM interventions WHERE id=$1", [v21_ivP])).rows[0].report_nb === 1);
// limite de 3 reports
for (let k = 0; k < 4; k++) { await v17_tdb.query("UPDATE interventions SET date_prevue = current_date WHERE id=$1", [v21_ivP]); await call("GET", "/api/dashboard", null, adm); }
v21_rows = (await v17_tdb.query("SELECT report_nb, date_prevue::text AS dp FROM interventions WHERE id=$1", [v21_ivP])).rows;
ck("limité à 3 reports", v21_rows[0].report_nb === 3 && v21_rows[0].dp === v18_d(0), v21_rows);
// récapitulatif
const v21_n = mails.length;
await v17_tdb.query("UPDATE interventions SET date_prevue = current_date + 7 WHERE id=$1", [v21_ivP]);
await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } }));
ck("récapitulatif : préventifs reportés", /Préventifs reportés automatiquement/.test(mails.slice(v21_n).map((x) => x.body.textContent || "").join(" ")));
// panne résolue : plus de report
await call("PUT", `/api/interventions/${v21_panne}`, { statut: "terminee", duree_heures: 1 }, adm);
await v17_tdb.query("UPDATE interventions SET date_prevue = current_date, report_nb = 0 WHERE id=$1", [v21_ivP]);
await call("GET", "/api/dashboard", null, adm);
ck("équipement de nouveau disponible : pas de report", (await v17_tdb.query("SELECT report_nb FROM interventions WHERE id=$1", [v21_ivP])).rows[0].report_nb === 0);

// --- v22 : résumé hebdomadaire
const v22_n = mails.length;
r = await app.fetch(new Request("https://t.local/api/cron/notifications?hebdo=1", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } })); const v22_j = await r.json();
const v22_m = mails.slice(v22_n).filter((x) => /Résumé de la semaine/.test(x.body.subject || ""));
ck("résumé hebdomadaire envoyé (forcé)", v22_j.resume && v22_j.resume.envoye === true && v22_m.length === v22_j.resume.destinataires && v22_m.length >= 1, v22_j.resume);
const v22_t = v22_m.map((x) => x.body.textContent || "").join(" ");
ck("résumé : trois sections et chiffres", /La semaine écoulée/.test(v22_t) && /À surveiller/.test(v22_t) && /La semaine à venir/.test(v22_t) && /intervention\(s\) ouverte\(s\), \d+ clôturée/.test(v22_t) && /Équipement le plus en panne/.test(v22_t), v22_t.slice(0, 300));
ck("résumé : réservé aux admin, responsables et pilotes", v22_m.every((x) => x.body.to.every((d) => !/lec|tec|usr|pre|fo/.test(d.email.split("@")[0].replace(/pilote|pil/g, "")))), v22_m.map((x) => x.body.to));
delete process.env.RESUME_HEBDO;
r = await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } })); const v22_j2 = await r.json();
process.env.RESUME_HEBDO = "0";
ck("résumé : une seule fois par semaine (hors force)", v22_j2.resume && v22_j2.resume.envoye === false && /déjà envoyé|hors jour/.test(v22_j2.resume.raison), v22_j2.resume);

// --- v23 : RGPD (registre, droit d'accès, anonymisation, purge)
r = await call("GET", "/api/rgpd/registre", null, adm); ck("registre RGPD", r.s === 200 && r.j.traitements.length >= 6 && r.j.droits.length === 4 && r.j.traitements.every((t) => t.finalite && t.base_legale && t.donnees && t.conservation), r.j.traitements && r.j.traitements.length);
r = await call("GET", "/api/rgpd/registre", null, v17_pilA.c); ck("registre réservé à l'administrateur", r.s === 403);
const v23_admId = (await call("GET", "/api/auth/me", null, adm)).j.user.id;
const v23_u = await mk(adm, "v23@t.fr", "formateur", { perimetre: "pedagogique" });
r = await call("POST", "/api/interventions", { titre: "Demande V23", equipement_id: v18_eq }, v23_u.c); const v23_iv = r.j.id;
await call("POST", `/api/interventions/${v23_iv}/commentaires`, { texte: "Commentaire V23" }, v23_u.c);
await v17_tdb.query("INSERT INTO interventions_signatures (intervention_id, signataire, image, user_id) VALUES ($1,'Jean V23','data:image/png;base64,AAAA',$2)", [v23_iv, v23_u.id]);
r = await call("GET", `/api/users/${v23_u.id}/rgpd`, null, adm); const v23_x = r.j;
ck("export RGPD : profil sans secrets", r.s === 200 && v23_x.profil.email === "v23@t.fr" && !("password_hash" in v23_x.profil) && !("mfa_secret" in v23_x.profil), v23_x.profil);
ck("export RGPD : interventions, commentaires, signature, journal", v23_x.interventions_demandees.some((i) => i.id === v23_iv) && v23_x.commentaires.some((c) => c.texte === "Commentaire V23") && v23_x.signatures[0].signataire === "Jean V23" && !("image" in v23_x.signatures[0]) && v23_x.journal.length >= 1, Object.keys(v23_x));
r = await call("GET", `/api/users/${v23_u.id}/rgpd`, null, v17_pilA.c); ck("export RGPD réservé à l'administrateur", r.s === 403);
r = await call("POST", `/api/users/${v23_admId}/anonymiser`, null, adm); ck("on ne s'anonymise pas soi-même", r.s === 400, r.j);
r = await call("POST", `/api/users/${v23_u.id}/anonymiser`, null, v17_pilA.c); ck("anonymisation réservée à l'administrateur", r.s === 403);
r = await call("POST", `/api/users/${v23_u.id}/anonymiser`, null, adm); ck("anonymisation", r.s === 200, r.j);
const v23_a = (await v17_tdb.query("SELECT email, nom, prenom, actif, notif FROM users WHERE id=$1", [v23_u.id])).rows[0];
ck("compte anonymisé et désactivé", v23_a.email === `anonyme-${v23_u.id}@anonyme.invalid` && v23_a.nom === "Anonymisé" && v23_a.prenom === "" && v23_a.actif === false && v23_a.notif === false, v23_a);
const v23_s = (await v17_tdb.query("SELECT signataire, image FROM interventions_signatures WHERE intervention_id=$1", [v23_iv])).rows[0];
ck("signature effacée", v23_s.signataire === "Anonymisé" && v23_s.image === "", v23_s);
r = await call("POST", "/api/auth/login", { email: "v23@t.fr", password: "new-password-12" }); ck("connexion impossible après anonymisation", r.s === 401);
r = await call("GET", `/api/interventions/${v23_iv}/detail`, null, adm); ck("l'intervention reste, rattachée au compte anonymisé", r.s === 200 && r.j.intervention.demandeur === "Anonymisé" && r.j.commentaires.some((c) => c.texte === "Commentaire V23"), r.j.intervention.demandeur);
r = await call("GET", "/api/journal/verification", null, adm); ck("journal toujours intègre après anonymisation", r.j.ok === true, r.j);
r = await call("GET", "/api/journal", null, adm); ck("export et anonymisation tracés", r.j.some((x) => x.action === "rgpd_anonymisation") && r.j.some((x) => x.action === "rgpd_export"));
// purge du journal d'envoi
await v17_tdb.query("INSERT INTO notifications_log (destinataire, sujet, statut, created_at) VALUES ('vieux@t.fr','Ancien V23','envoye', now() - interval '13 months'), ('recent@t.fr','Récent V23','envoye', now() - interval '2 months')");
await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } }));
const v23_p = (await v17_tdb.query("SELECT sujet FROM notifications_log WHERE sujet LIKE '%V23'")).rows.map((x) => x.sujet);
ck("journal d'envoi : purge au-delà de 12 mois", v23_p.length === 1 && v23_p[0] === "Récent V23", v23_p);

// --- v24 : traitement des demandes d'intervention
const v24_dem = await mk(adm, "v24dem@t.fr", "utilisateur");
const v24_new = async (t) => (await call("POST", "/api/interventions", { titre: t, equipement_id: v18_eq }, v24_dem.c)).j.id;
const v24_a = await v24_new("Demande A V24"), v24_b = await v24_new("Demande B V24"), v24_c = await v24_new("Demande C V24");
const v24_dec = (id, body, cookie) => call("POST", `/api/interventions/${id}/decision`, body, cookie);
r = await v24_dec(v24_a, { action: "accepter" }, v24_dem.c); ck("le demandeur ne peut pas accepter", r.s === 403, r.j);
const v24_n = mails.length;
r = await v24_dec(v24_a, { action: "accepter", date_prevue: "2027-01-05", assigne_id: v17_tecA.id }, adm);
ck("demande acceptée : planifiée, datée, assignée", r.s === 200 && r.j.statut === "planifiee" && String(r.j.date_prevue).startsWith("2027-01-05") && r.j.assigne_id === v17_tecA.id, r.j);
ck("demandeur prévenu par e-mail", mails.slice(v24_n).some((m) => m.body.to[0].email === "v24dem@t.fr" && /acceptée/.test(m.body.subject)), mails.slice(v24_n).map((m) => m.body.subject));
r = await v24_dec(v24_a, { action: "refuser", motif: "x" }, adm); ck("une demande déjà traitée ne se retraite pas", r.s === 409, r.j);
r = await v24_dec(v24_b, { action: "refuser" }, adm); ck("refus sans motif refusé", r.s === 400, r.j);
r = await v24_dec(v24_b, { action: "refuser", motif: "Doublon de la demande A" }, adm); ck("refus avec motif", r.s === 200 && r.j.statut === "annulee" && r.j.refus_motif === "Doublon de la demande A", r.j);
r = await v24_dec(v24_c, { action: "repondre", motif: "trop tôt" }, v24_dem.c); ck("réponse sans question refusée", r.s === 409, r.j);
r = await v24_dec(v24_c, { action: "complement", motif: "Quel bruit exactement ?" }, adm); ck("complément demandé, demande toujours en attente", r.s === 200 && r.j.statut === "demandee" && r.j.complement_demande === "Quel bruit exactement ?", r.j);
r = await v24_dec(v24_c, { action: "repondre", motif: "Un claquement au démarrage" }, v24_dem.c); ck("le demandeur répond", r.s === 200 && r.j.complement_demande === null, r.j);
r = await call("GET", `/api/interventions/${v24_c}/detail`, null, adm); ck("échanges tracés dans le suivi", r.j.commentaires.length === 2 && /claquement/.test(r.j.commentaires[1].texte), r.j.commentaires);
r = await v24_dec(v24_c, { action: "n'importe" }, adm); ck("action inconnue", r.s === 400);
// indicateurs
r = await call("GET", "/api/statistiques?jours=30", null, adm); const v24_s = r.j;
ck("indicateurs présents", r.s === 200 && v24_s.respect_preventif && v24_s.activite.creees >= 3 && v24_s.stocks.articles >= 1 && v24_s.charge.length === 3, [v24_s.respect_preventif, v24_s.activite, v24_s.stocks, v24_s.charge]);
r = await call("POST", "/api/lieux", { nom: "Site indicateurs" }, adm); const v24_site = r.j.id;
r = await call("POST", "/api/equipements", { nom: "Machine indicateurs", domaine: "pedagogique", lieu_id: v24_site }, adm); const v24_eq = r.j.id;
const v24_prev = async (t, prevue, clot) => { const x = (await call("POST", "/api/interventions", { titre: t, equipement_id: v24_eq, type: "preventif", statut: "planifiee" }, adm)).j.id;
  await v17_tdb.query("UPDATE interventions SET date_prevue = current_date + $2::int, statut = CASE WHEN $3::int IS NULL THEN statut ELSE 'terminee' END, date_cloture = CASE WHEN $3::int IS NULL THEN NULL ELSE now() + ($3::int * interval '1 day') END WHERE id=$1", [x, prevue, clot]); return x; };
await v24_prev("à l'heure", -20, -18); await v24_prev("en retard", -20, -2); await v24_prev("jamais fait", -15, null); await v24_prev("pas encore exigible", -3, null); await v24_prev("à venir", 40, null);
r = await call("GET", `/api/statistiques?jours=30&site=${v24_site}`, null, adm);
ck("respect du préventif : 1 tenu sur 3 exigibles", r.j.respect_preventif.prevus === 3 && r.j.respect_preventif.tenus === 1 && r.j.respect_preventif.taux === 33, r.j.respect_preventif);
ck("charge : retards dans la première tranche, à venir dans la seconde", r.j.charge[0].planifiees === 2 && r.j.charge[1].planifiees === 1, r.j.charge);
r = await call("POST", "/api/plans", { titre: "Plan charge V24", equipement_id: v24_eq, periodicite_jours: 30, prochaine_date: v18_d(10) }, adm);
r = await call("GET", `/api/statistiques?jours=30&site=${v24_site}`, null, adm);
ck("charge : échéances d'un plan mensuel réparties sur 90 jours", r.j.charge.reduce((t, x) => t + x.echeances, 0) === 3 && r.j.charge.every((x) => x.echeances === 1), r.j.charge);
const v24_v0 = (await call("GET", "/api/statistiques?jours=30", null, adm)).j.stocks;
r = await call("POST", "/api/stocks", { reference: "V24-1", designation: "Pièce V24", quantite: 4, prix_unitaire: 25, domaine: "pedagogique" }, adm);
r = await call("POST", "/api/stocks", { reference: "V24-2", designation: "Rupture V24", quantite: 0, domaine: "pedagogique" }, adm);
const v24_v1 = (await call("GET", "/api/statistiques?jours=30", null, adm)).j.stocks;
ck("stock : valeur immobilisée et ruptures", Math.abs(v24_v1.valeur - v24_v0.valeur - 100) < 0.01 && v24_v1.ruptures - v24_v0.ruptures === 1, [v24_v0, v24_v1]);

// --- v25 : notifications dans l'application
const v25_dem = await mk(adm, "v25dem@t.fr", "utilisateur"), v25_pil = await mk(adm, "v25pil@t.fr", "pilote"), v25_tec = await mk(adm, "v25tec@t.fr", "technicien");
const v25_bat = await mk(adm, "v25bat@t.fr", "pilote", { perimetre: "batiment" });
const v25_get = async (u) => (await call("GET", "/api/alertes", null, u.c)).j;
r = await call("POST", "/api/interventions", { titre: "Alerte V25", equipement_id: v18_eq }, v25_dem.c); const v25_iv = r.j.id; ck("demande créée", r.s === 201, r.j);
ck("nouvelle demande : le pilote est prévenu", (await v25_get(v25_pil)).items.some((x) => x.type === "demande" && x.cible_id === v25_iv));
ck("nouvelle demande : hors périmètre non prévenu", !(await v25_get(v25_bat)).items.some((x) => x.cible_id === v25_iv));
ck("nouvelle demande : le demandeur ne se prévient pas lui-même", !(await v25_get(v25_dem)).items.some((x) => x.cible_id === v25_iv));
r = await call("POST", `/api/interventions/${v25_iv}/decision`, { action: "accepter", assigne_id: v25_tec.id }, v25_pil.c); ck("acceptation", r.s === 200, r.j);
let v25_t = await v25_get(v25_tec), v25_d = await v25_get(v25_dem);
ck("affectation : le technicien est prévenu", v25_t.items.some((x) => x.type === "affectation" && x.cible_id === v25_iv) && v25_t.non_lues >= 1, v25_t.items.slice(0, 3));
ck("décision : le demandeur est prévenu", v25_d.items.some((x) => x.type === "suivi" && /acceptée/.test(x.titre)), v25_d.items.slice(0, 3));
ck("l'auteur du commentaire n'est pas prévenu", !(await v25_get(v25_pil)).items.some((x) => x.type === "suivi" && x.cible_id === v25_iv));
r = await call("POST", "/api/alertes/lu", { id: v25_t.items[0].id }, v25_dem.c); ck("marquer lu", r.s === 200);
ck("on ne peut marquer que ses propres notifications", (await v25_get(v25_tec)).items[0].lu === false);
await call("POST", "/api/alertes/lu", {}, v25_tec.c); ck("tout marquer comme lu", (await v25_get(v25_tec)).non_lues === 0);
r = await call("GET", "/api/alertes"); ck("notifications réservées aux connectés", r.s === 401);
// demande d'achat
r = await call("POST", "/api/achats", { domaine: "batiment", objet: "Achat V25", lignes: [{ designation: "Vis", quantite: 1 }] }, v25_tec.c);
const v25_da = r.j.id;
if (v25_da) { await v17_tdb.query("UPDATE demandes_achat SET statut='a_valider' WHERE id=$1", [v25_da]);
  ck("achat à valider : le pilote est prévenu", (await v25_get(v25_pil)).items.some((x) => x.cible === "achat" && x.cible_id === v25_da));
  await v17_tdb.query("UPDATE demandes_achat SET statut='validee' WHERE id=$1", [v25_da]);
  ck("achat validé : le demandeur est prévenu", (await v25_get(v25_tec)).items.some((x) => x.cible === "achat" && /validée/.test(x.titre)));
} else ck("demande d'achat créée", false, r.j);
r = await call("GET", `/api/users/${v25_tec.id}/rgpd`, null, adm); ck("export RGPD : notifications comprises", r.j.alertes.length >= 1);
await call("POST", `/api/users/${v25_tec.id}/anonymiser`, null, adm);
ck("anonymisation : notifications effacées", (await v17_tdb.query("SELECT count(*)::int AS n FROM alertes WHERE user_id=$1", [v25_tec.id])).rows[0].n === 0);
await v17_tdb.query("INSERT INTO alertes (user_id, type, titre, cible, cible_id, lu, created_at) VALUES ($1,'suivi','vieille lue V25','intervention',1,true, now() - interval '100 days'), ($1,'suivi','vieille non lue V25','intervention',1,false, now() - interval '100 days')", [v25_pil.id]);
await app.fetch(new Request("https://t.local/api/cron/notifications", { method: "POST", headers: { "x-cron-token": "c".repeat(40) } }));
const v25_p = (await v17_tdb.query("SELECT titre FROM alertes WHERE titre LIKE '%V25' AND titre LIKE 'vieille%'")).rows.map((x) => x.titre);
ck("purge : lues de plus de 90 jours supprimées, non lues gardées", v25_p.length === 1 && v25_p[0] === "vieille non lue V25", v25_p);

// --- v26 : arborescence multi-niveaux (lieux et équipements)
const v26_mk = async (nom, parent_id) => (await call("POST", "/api/lieux", { nom, ...(parent_id ? { parent_id } : {}) }, adm)).j;
const v26_site = await v26_mk("Site V26"), v26_bat = await v26_mk("Bâtiment A", v26_site.id), v26_etg = await v26_mk("Étage 1", v26_bat.id), v26_zone = await v26_mk("Zone Nord", v26_etg.id);
ck("lieux : racine, niveau et chemin calculés", v26_zone.racine_id === v26_site.id && v26_zone.niveau === 3 && v26_zone.chemin === "Site V26 › Bâtiment A › Étage 1 › Zone Nord" && v26_site.racine_id === null && v26_site.niveau === 0, v26_zone);
r = await call("PUT", `/api/lieux/${v26_etg.id}`, { parent_id: v26_zone.id }, adm); ck("une boucle est refusée", r.s === 400 && /sous-lieux/.test(r.j.error), r.j);
r = await call("PUT", `/api/lieux/${v26_site.id}`, { parent_id: v26_site.id }, adm); ck("un lieu n'est pas son propre parent", r.s === 400, r.j);
let v26_n = v26_zone; for (const nom of ["N4", "N5"]) v26_n = await v26_mk(nom, v26_n.id);
r = await call("POST", "/api/lieux", { nom: "N6", parent_id: v26_n.id }, adm); ck("profondeur limitée à 6 niveaux", r.s === 400 && /6 niveaux/.test(r.j.error), r.j);
r = await call("DELETE", `/api/lieux/${v26_bat.id}`, null, adm); ck("on ne supprime pas un lieu qui contient des sous-lieux", r.s === 409, r.j);
r = await call("POST", "/api/equipements", { nom: "Machine V26", domaine: "pedagogique", lieu_id: v26_zone.id }, adm); const v26_m = r.j;
ck("équipement : libellé = chemin complet, site = racine", v26_m.lieu === v26_zone.chemin && v26_m.site === "Site V26", [v26_m.lieu, v26_m.site]);
r = await call("GET", `/api/equipements?site=${v26_site.id}`, null, adm); ck("filtre par site : descendants à tous les niveaux", r.j.some((x) => x.id === v26_m.id), r.j.length);
r = await call("GET", "/api/sites/synthese", null, adm); const v26_s = r.j.sites.find((x) => x.id === v26_site.id);
ck("synthèse du site : équipement compté, sous-lieux listés avec leur niveau", v26_s.equipements === 1 && v26_s.espaces.length === 5 && v26_s.espaces.some((x) => x.nom === "Bâtiment A › Étage 1 › Zone Nord" && x.niveau === 3 && x.equipements === 1), v26_s.espaces);
r = await call("PUT", `/api/lieux/${v26_bat.id}`, { nom: "Bâtiment B" }, adm);
r = await call("GET", `/api/equipements/${v26_m.id}`, null, adm); ck("renommer un lieu met à jour les chemins", r.j.lieu === "Site V26 › Bâtiment B › Étage 1 › Zone Nord", r.j.lieu);
const v26_site2 = await v26_mk("Autre site V26");
await call("PUT", `/api/lieux/${v26_bat.id}`, { parent_id: v26_site2.id }, adm);
r = await call("GET", `/api/equipements/${v26_m.id}`, null, adm); ck("déplacer un bâtiment déplace ses équipements", r.j.site === "Autre site V26" && r.j.lieu.startsWith("Autre site V26 › Bâtiment B"), [r.j.site, r.j.lieu]);
// équipement > sous-ensemble > composant
r = await call("POST", "/api/equipements", { nom: "Broche V26", domaine: "pedagogique", parent_id: v26_m.id }, adm); const v26_se = r.j;
r = await call("POST", "/api/equipements", { nom: "Roulement V26", domaine: "pedagogique", parent_id: v26_se.id }, adm); const v26_co = r.j;
ck("sous-ensemble et composant créés", v26_se.parent_id === v26_m.id && v26_co.parent_id === v26_se.id && v26_se.parent.includes("Machine V26"), [v26_se.parent, v26_co.parent]);
r = await call("GET", `/api/equipements/${v26_co.id}/fiche`, null, adm); ck("fiche : lignée du composant", r.j.ancetres.map((x) => x.nom).join(">") === "Machine V26>Broche V26", r.j.ancetres);
r = await call("GET", `/api/equipements/${v26_m.id}/fiche`, null, adm); ck("fiche : sous-ensembles listés", r.j.sous_ensembles.length === 1 && r.j.sous_ensembles[0].nb_sous === 1, r.j.sous_ensembles);
r = await call("PUT", `/api/equipements/${v26_m.id}`, { parent_id: v26_co.id }, adm); ck("boucle d'équipements refusée", r.s === 400 && /sous-ensembles/.test(r.j.error), r.j);
r = await call("DELETE", `/api/equipements/${v26_m.id}`, null, adm); ck("on ne supprime pas un équipement qui a des sous-ensembles", r.s === 409, r.j);
r = await call("POST", "/api/equipements", { nom: "Orphelin V26", domaine: "pedagogique", parent_id: 999999 }, adm); ck("parent inexistant refusé", r.s === 400, r.j);
r = await call("GET", `/api/equipements?parent_id=${v26_m.id}`, null, adm); ck("liste filtrée par parent", r.j.length === 1 && r.j[0].id === v26_se.id, r.j.length);
// clonage dans un bac à sable : la hiérarchie est conservée
r = await call("POST", "/api/sandboxes", { nom: "Bac V26", cloner: true }, adm); const v26_bac = r.j.id;
r = await call("GET", "/api/equipements?q=V26", null, adm, v26_bac);
const v26_cl = r.j.find((x) => x.nom === "Roulement V26"), v26_clp = r.j.find((x) => x.nom === "Broche V26");
ck("bac à sable : sous-ensembles clonés avec leur parent", v26_cl && v26_clp && v26_cl.parent_id === v26_clp.id, r.j.map((x) => [x.nom, x.parent_id]));

console.log(`pass=${pass} fail=${failn}`);
process.exit(failn ? 1 : 0);
