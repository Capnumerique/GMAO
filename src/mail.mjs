// Envoi d'e-mails : SMTP (n'importe quel serveur) en priorité, API Brevo en repli.
// SMTP : SMTP_HOST, SMTP_PORT (587 par défaut), SMTP_SECURE=true pour le port 465, SMTP_USER / SMTP_PASS (facultatifs).
import nodemailer from "nodemailer";

export const mailConf = () => ({
  smtp: process.env.SMTP_HOST || "",
  key: process.env.BREVO_API_KEY || "",
  from: process.env.MAIL_FROM || "",
  name: process.env.MAIL_FROM_NAME || "GMAO Promeo",
});
export const mailOk = () => { const c = mailConf(); return !!(c.from && (c.smtp || c.key)); };

let transport;
const getTransport = () => (transport ||= nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 587),
  secure: process.env.SMTP_SECURE === "true",
  auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || "" } : undefined,
  connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
}));

// Lève une Error avec .status / .message exploitables par l'appelant
export async function sendMail({ to, nom, sujet, html, text }) {
  const c = mailConf();
  if (c.smtp) {
    try {
      await getTransport().sendMail({ from: { name: c.name, address: c.from }, to: nom ? { name: nom, address: to } : to, subject: sujet, html, text });
    } catch (e) { const err = new Error("Serveur SMTP : " + e.message); err.status = 502; throw err; }
    return;
  }
  let res;
  try {
    res = await fetch("https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": c.key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: { name: c.name, email: c.from }, to: [{ email: to, name: nom || undefined }], subject: sujet, htmlContent: html, textContent: text }) });
  } catch (e) { const err = new Error("Service d'envoi injoignable : " + e.message); err.status = 502; throw err; }
  if (!res.ok) { const t = await res.text().catch(() => ""); const err = new Error(`Le service d'envoi a refusé le message (${res.status}) ${t.slice(0, 160)}`); err.status = 502; throw err; }
}
