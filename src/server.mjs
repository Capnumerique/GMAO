// Serveur HTTP de l'API (conteneur « api »). Ne sert QUE /api/* ; le site statique est servi par le conteneur « web ».
import { createServer } from "node:http";
import { api, cleanOrphanFiles, lancerNotifications } from "./api.mjs";
import { getPool } from "./db.mjs";

const PORT = Number(process.env.PORT || 3000);
const MAX_BODY = Number(process.env.MAX_BODY_BYTES || 12 * 1024 * 1024); // documents joints

for (const k of ["DATABASE_URL", "JWT_SECRET"]) if (!process.env[k]) { console.error(`Variable manquante : ${k}`); process.exit(1); }
if (process.env.JWT_SECRET.length < 32) { console.error("JWT_SECRET : 32 caractères minimum"); process.exit(1); }

const server = createServer(async (req, res) => {
  try {
    if (!req.url.startsWith("/api")) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("Introuvable"); }
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BODY) { res.writeHead(413); return res.end("Corps trop volumineux"); } chunks.push(c); }
    const hasBody = !["GET", "HEAD"].includes(req.method);
    const request = new Request("http://api" + req.url, { method: req.method, headers: req.headers, body: hasBody && chunks.length ? Buffer.concat(chunks) : undefined });
    const r = await api(request);
    const headers = {}; r.headers.forEach((v, k) => { headers[k] = v; });
    res.writeHead(r.status, headers);
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    console.error("Erreur non gérée :", e);
    if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Erreur interne" }));
  }
});

server.listen(PORT, () => console.log(`GMAO Promeo — API en écoute sur :${PORT}`));
const purge = () => cleanOrphanFiles().then((n) => n && console.log(`${n} fichier(s) orphelin(s) supprimé(s)`)).catch((e) => console.error("purge fichiers :", e.message));
purge(); setInterval(purge, 6 * 3600 * 1000).unref();

// Récapitulatif quotidien : jours ouvrés à 7 h 30 (heure de Paris), à la place du cron GitHub Actions.
// APP_URL = adresse publique du site (liens dans les e-mails). Désactivé si NOTIF_CRON=off.
if (process.env.NOTIF_CRON !== "off") {
  let dernier = "";
  setInterval(async () => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    const jour = `${p.year}-${p.month}-${p.day}`;
    if (["Sat", "Sun"].includes(p.weekday) || dernier === jour || Number(p.hour) * 60 + Number(p.minute) < 7 * 60 + 30) return;
    dernier = jour;
    try { console.log("Notifications :", JSON.stringify(await lancerNotifications(process.env.APP_URL || `http://localhost:${process.env.WEB_PORT || 8080}`))); }
    catch (e) { console.error("Notifications :", e.message); }
  }, 60_000).unref();
}
const stop = () => server.close(async () => { await getPool().end().catch(() => {}); process.exit(0); });
process.on("SIGTERM", stop); process.on("SIGINT", stop);
