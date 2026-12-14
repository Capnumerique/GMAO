// Point d'entrée « tout-en-un » (API + site embarqué) : utilisé par les tests et la démo locale. En production, api = src/server.mjs, site = nginx.
import { api } from "./api.mjs";
import assets from "../dist/assets.mjs";

const SEC = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "permissions-policy": "camera=(self), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; script-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const decoded = new Map();
const asset = (path) => {
  const a = assets[path];
  if (!a) return null;
  if (!decoded.has(path)) decoded.set(path, Uint8Array.from(atob(a.b), (c) => c.charCodeAt(0)));
  return { type: a.t, body: decoded.get(path) };
};
const withSec = (res) => { for (const [k, v] of Object.entries(SEC)) res.headers.set(k, v); return res; };

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return withSec(await api(request));
    if (request.method !== "GET" && request.method !== "HEAD") return withSec(new Response("Méthode non autorisée", { status: 405 }));
    let path = url.pathname === "/" ? "/index.html" : url.pathname;
    let a = asset(path);
    if (!a && !/\.[a-z0-9]+$/i.test(path)) a = asset((path = "/index.html"));
    if (!a) return withSec(new Response("Introuvable", { status: 404 }));
    const immutable = /\.(png|jpg|svg)$/.test(path);
    return withSec(new Response(request.method === "HEAD" ? null : a.body, { headers: { "content-type": a.type, "cache-control": immutable ? "public, max-age=86400" : "no-cache" } }));
  },
};
