// Sécurité : double authentification TOTP (RFC 6238) et journal d'activité inaltérable (chaîne de hachage).
// Aucune dépendance externe : tout repose sur node:crypto.
import { createHmac, createHash, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";
import { query as q } from "./db.mjs";

const cle = (etiquette) => createHmac("sha256", process.env.JOURNAL_KEY || process.env.JWT_SECRET || "").update(etiquette).digest();

// ---------------------------------------------------------------- TOTP
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(buf) {
  let bits = 0, val = 0, out = "";
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
export function debase32(s) {
  let bits = 0, val = 0; const out = [];
  for (const ch of String(s).toUpperCase().replace(/[^A-Z2-7]/g, "")) { val = (val << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export const nouveauSecret = () => base32(randomBytes(20));
/** Code à 6 chiffres pour un pas de 30 s (HMAC-SHA1, troncature dynamique). */
export function totp(secretB32, pas) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(pas));
  const h = createHmac("sha1", debase32(secretB32)).update(c).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}
const egal = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
/** Renvoie le pas accepté (tolérance ±1 pas), ou null. Un pas déjà utilisé (<= dernierPas) est refusé : pas de rejeu. */
export function verifierTotp(secretB32, code, dernierPas, maintenant = Date.now()) {
  if (!/^\d{6}$/.test(String(code))) return null;
  const courant = Math.floor(maintenant / 30000);
  for (const d of [0, -1, 1]) {
    const pas = courant + d;
    if (dernierPas !== null && dernierPas !== undefined && pas <= Number(dernierPas)) continue;
    if (egal(totp(secretB32, pas), code)) return pas;
  }
  return null;
}
export function chiffrer(txt) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", cle("mfa"), iv);
  const ct = Buffer.concat([c.update(String(txt), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
export function dechiffrer(b64) {
  const b = Buffer.from(String(b64), "base64"), d = createDecipheriv("aes-256-gcm", cle("mfa"), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}
const empreinte = (code) => createHash("sha256").update(String(code).toLowerCase().replace(/[^a-z0-9]/g, "")).digest("hex");
export function genererCodesSecours(n = 10) {
  const codes = Array.from({ length: n }, () => { const h = randomBytes(5).toString("hex"); return h.slice(0, 5) + "-" + h.slice(5); });
  return { codes, json: JSON.stringify(codes.map(empreinte)) };
}
export const uriTotp = (email, secret) => `otpauth://totp/GMAO%20Promeo:${encodeURIComponent(email)}?secret=${secret}&issuer=GMAO%20Promeo&algorithm=SHA1&digits=6&period=30`;

/** Vérifie le second facteur d'un compte : code TOTP (consommé une fois) ou code de secours (à usage unique). */
export async function verifierSecondFacteur(u, saisie) {
  const code = String(saisie || "").trim();
  if (/^\d{6}$/.test(code)) {
    if (!u.mfa_secret) return null;
    let pas = null; try { pas = verifierTotp(dechiffrer(u.mfa_secret), code, u.mfa_pas); } catch { return null; }
    if (pas === null) return null;
    const r = await q("UPDATE users SET mfa_pas=$1 WHERE id=$2 AND (mfa_pas IS NULL OR mfa_pas < $1) RETURNING id", [pas, u.id]);
    return r.length ? { type: "totp" } : null; // course : un autre appel a consommé ce pas
  }
  let liste = []; try { liste = JSON.parse(u.mfa_codes || "[]"); } catch { /* ignore */ }
  const e = empreinte(code);
  if (!code || !liste.includes(e)) return null;
  const reste = liste.filter((x) => x !== e);
  const r = await q("UPDATE users SET mfa_codes=$1 WHERE id=$2 AND mfa_codes=$3 RETURNING id", [JSON.stringify(reste), u.id, u.mfa_codes]);
  return r.length ? { type: "secours", restants: reste.length } : null;
}

// ---------------------------------------------------------------- Journal chaîné
// Chaque ligne de production porte HMAC-SHA256(clé, [id, acteur, action, entité, id entité, détail, date, empreinte précédente]).
// Modifier, retirer ou insérer une ligne casse la chaîne à partir de ce point ; le déclencheur SQL refuse en plus tout UPDATE/DELETE.
let verrou = Promise.resolve();
const serialiser = (f) => { const r = verrou.then(f); verrou = r.catch(() => {}); return r; };
const canonique = (r, prec) => JSON.stringify([Number(r.id), r.acteur || "", r.action, r.entite, r.entite_id ?? null, r.detail ?? "", new Date(r.created_at).toISOString(), prec || ""]);
const empreinteLigne = (r, prec) => createHmac("sha256", cle("journal")).update(canonique(r, prec)).digest("hex");
let scelle = false;
/** Chaîne les lignes historiques (créées avant la v18) dans l'ordre de leur numéro. À appeler sous verrou. */
async function sceller() {
  if (scelle) return;
  const reste = await q("SELECT id, acteur, action, entite, entite_id, detail, created_at FROM journal WHERE sandbox_id IS NULL AND hash IS NULL ORDER BY id");
  if (reste.length) {
    let prec = (await q("SELECT hash FROM journal WHERE sandbox_id IS NULL AND hash IS NOT NULL AND id < $1 ORDER BY id DESC LIMIT 1", [reste[0].id]))[0]?.hash || "";
    for (const r of reste) { prec = empreinteLigne(r, prec); await q("UPDATE journal SET hash=$1 WHERE id=$2", [prec, r.id]); }
  }
  scelle = true;
}
export async function journalAjouter({ userId, acteur, action, entite, entiteId, detail, sandboxId }) {
  if (sandboxId) { await q("INSERT INTO journal (user_id, acteur, action, entite, entite_id, detail, sandbox_id) VALUES ($1,$2,$3,$4,$5,$6,$7)", [userId, acteur, action, entite, entiteId, detail, sandboxId]); return; }
  await serialiser(async () => {
    await sceller();
    const prec = (await q("SELECT hash FROM journal WHERE sandbox_id IS NULL AND hash IS NOT NULL ORDER BY id DESC LIMIT 1"))[0]?.hash || "";
    const id = Number((await q("SELECT nextval(pg_get_serial_sequence('journal','id'))::int AS id"))[0].id);
    const ligne = { id, acteur, action, entite, entite_id: entiteId ?? null, detail, created_at: new Date() };
    await q("INSERT INTO journal (id, user_id, acteur, action, entite, entite_id, detail, created_at, hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [id, userId, acteur, action, entite, entiteId ?? null, detail, ligne.created_at, empreinteLigne(ligne, prec)]);
  });
}
/** Recalcule toute la chaîne. Renvoie la première rupture (ligne modifiée, insérée ou retirée au milieu de la chaîne) et l'empreinte de tête, à noter pour détecter une troncature de fin. */
export function journalVerifier() {
  return serialiser(async () => {
    await sceller();
    const rows = await q("SELECT id, acteur, action, entite, entite_id, detail, created_at, hash FROM journal WHERE sandbox_id IS NULL ORDER BY id");
    let prec = "", rupture = null;
    for (const r of rows) {
      const attendu = empreinteLigne(r, prec);
      if (!rupture && !egal(attendu, r.hash || "")) rupture = { id: r.id, created_at: r.created_at, action: r.action, entite: r.entite };
      prec = r.hash || attendu;
    }
    return { ok: !rupture, total: rows.length, premiere_rupture: rupture, tete: prec ? prec.slice(0, 16) : null, depuis: rows[0]?.created_at || null };
  });
}
