'use strict';
/* GMAO Promeo — interface (vanilla JS, sans dépendance) */

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const APP_NAME = 'GMAO Promeo';
const SIGLE = 'Gestion de maintenance assistée par ordinateur';
const PAGE = 200; // lignes par page des listes
const S = { tot: {}, user: null, caps: [], sandbox: null, sb: null, dir: [], cats: [], lieux: [], csv: {} };
const can = (c) => S.caps.includes(c);
const store = {
  get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* ignore */ } },
};
S.sb = store.get('marcel_sb');

async function api(path, method = 'GET', body) {
  const res = await fetch('/api/' + path, {
    method, credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'gmao', ...(S.sb ? { 'x-sandbox': S.sb } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const tc = res.headers.get('x-total-count'); if (tc !== null) S.tot[path.split('?')[0]] = Number(tc);
  let data = null;
  try { data = await res.json(); } catch { /* vide */ }
  if (res.status === 202 && data && data.propose) S.proposedAt = Date.now();
  if (!res.ok) { const e = new Error((data && data.error) || 'Erreur ' + res.status); e.status = res.status; throw e; }
  return data;
}

/* ---------- Libellés ---------- */
const L = {
  domaine: { pedagogique: 'Pédagogique', batiment: 'Bâtiment' },
  statutEq: { en_service: 'En service', en_panne: 'En panne', en_maintenance: 'En maintenance', hors_service: 'Hors service' },
  criticite: { faible: 'Faible', normale: 'Normale', haute: 'Haute', critique: 'Critique' },
  type: { curatif: 'Curatif', preventif: 'Préventif', amelioration: 'Amélioration' },
  priorite: { basse: 'Basse', normale: 'Normale', haute: 'Haute', urgente: 'Urgente' },
  statutIn: { demandee: 'Demandée', planifiee: 'Planifiée', en_cours: 'En cours', attente_pieces: 'En attente de pièces', terminee: 'Terminée', annulee: 'Annulée' },
  stockType: { piece: 'Pièce détachée', matiere: 'Matière première', consommable: 'Consommable', outillage: 'Outillage' },
  role: { admin: 'Administrateur', pilote: 'Pilote', technicien: 'Technicien', responsable: 'Responsable Opérations', formateur: 'Formateur', apprenant: 'Apprenti', utilisateur: 'Utilisateur', lecteur: 'Lecteur', prestataire: 'Prestataire' },
  perimetre: { tous: 'Tout le site', pedagogique: 'Pédagogique', batiment: 'Bâtiment' },
};
const BADGE = {
  statutEq: { en_service: 'b-ok', en_panne: 'b-warn', en_maintenance: 'b-mag', hors_service: 'b-dark' },
  statutIn: { terminee: 'b-ok', annulee: 'b-dark', en_cours: 'b-mag', demandee: 'b-warn', planifiee: '', attente_pieces: 'b-warn' },
  priorite: { urgente: 'b-warn', haute: 'b-amb', normale: '', basse: '' },
  criticite: { critique: 'b-warn', haute: 'b-amb', normale: '', faible: '' },
  domaine: { pedagogique: 'b-ped', batiment: 'b-bat' },
};
const badge = (group, v) => v ? `<span class="badge ${(BADGE[group] || {})[v] || ''}">${esc((L[group] || {})[v] || v)}</span>` : '—';
const fmtDate = (d) => { if (!d) return '—'; const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : esc(d); };
const fmtDT = (d) => (d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const dval = (d) => (d ? String(d).slice(0, 10) : '');
const num = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 2 }));
/** Compteur « n sur N » (N = total côté serveur) et bouton « Afficher plus ». */
const count = (path, n, label) => { const t = S.tot[path]; return `<span class="small">${t && t > n ? `${n} sur ${t}` : n} ${label}</span>`; };
const moreBtn = (v, path, n) => (S.tot[path] > n ? `<div class="actions noprint" style="justify-content:center"><button class="btn sec" data-act="more" data-v="${v}">Afficher ${Math.min(PAGE, S.tot[path] - n)} de plus (${S.tot[path] - n} restants)</button></div>` : '');
const qs = (o) => Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
const entries = (o) => Object.entries(o);

function toast(msg) {
  if (S.proposedAt && Date.now() - S.proposedAt < 4000) msg = '⏳ Proposition envoyée au formateur : elle sera appliquée après sa validation.';
  // Zone « live » permanente : le lecteur d'écran annonce chaque message ajouté ; 7 s pour laisser le temps de lire (RGAA 13.1).
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; (document.getElementById('live') || document.body).appendChild(t);
  setTimeout(() => t.remove(), 7000);
}

/* ---------- Modales & formulaires ---------- */
/* Accessibilité : la fenêtre porte le nom de son titre (aria-labelledby), le reste de la page est inerte tant qu'elle est ouverte
   (ni focus clavier ni lecteur d'écran derrière), le focus entre dans la fenêtre et revient à l'élément déclencheur à la fermeture. */
let modalOpener = null;
function openModal(html, wide) {
  const m = $('#modal');
  if (!m.firstChild) modalOpener = document.activeElement;
  m.innerHTML = `<div class="overlay"><div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" tabindex="-1">${html}</div></div>`;
  const dlg = m.querySelector('.modal'), h = dlg.querySelector('h2');
  if (h) { h.id = 'modal-title'; dlg.setAttribute('aria-labelledby', 'modal-title'); }
  $('#app').inert = true;
  dlg.focus({ preventScroll: true });
}
const closeModal = () => {
  stopScanSafe();
  const m = $('#modal'); if (!m) return;
  const was = !!m.firstChild;
  m.innerHTML = ''; $('#app').inert = false;
  if (was && modalOpener && modalOpener.isConnected && typeof modalOpener.focus === 'function') modalOpener.focus({ preventScroll: true });
  modalOpener = null;
};
const stopScanSafe = () => { if (typeof stopScan === 'function') stopScan(); };
const head = (title, extra = '') => `<div class="modalhead"><h2>${title}</h2>${extra}<button class="x" data-act="close" aria-label="Fermer">×</button></div>`;

function fieldHtml(f, values) {
  const v = values[f.k] ?? f.def ?? '';
  const id = 'f_' + f.k;
  const lab = `<label for="${id}">${esc(f.label)}${f.req ? ' <i aria-hidden="true">*</i>' : ''}</label>`;
  const cls = 'field' + (f.full ? ' full' : '') + (f.type === 'checkbox' ? ' check' : '');
  // Le texte d'aide est relié au champ (lu avec lui par le lecteur d'écran) ; `ac` = finalité du champ (RGAA 11.13).
  const hid = f.hint ? `${id}-hint` : '';
  const ex = `${hid ? ` aria-describedby="${hid}"` : ''}${f.ac ? ` autocomplete="${f.ac}"` : ''}`;
  let input;
  if (f.type === 'select') {
    input = `<select id="${id}" name="${f.k}" ${f.req ? 'required' : ''}${ex}>${f.req ? '' : '<option value="">—</option>'}${f.options.map(([val, txt]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(txt)}</option>`).join('')}</select>`;
  } else if (f.type === 'textarea') {
    input = `<textarea id="${id}" name="${f.k}" rows="3" ${f.req ? 'required' : ''}${ex}>${esc(v)}</textarea>`;
  } else if (f.type === 'checkbox') {
    return `<div class="${cls}"><input id="${id}" name="${f.k}" type="checkbox" ${v === true || v === 'true' ? 'checked' : ''}${ex}>${lab}${f.hint ? `<span class="small" id="${hid}">${esc(f.hint)}</span>` : ''}</div>`;
  } else {
    const t = f.type || 'text';
    input = `<input id="${id}" name="${f.k}" type="${t}" value="${esc(t === 'date' ? dval(v) : v)}" ${f.req ? 'required' : ''} ${t === 'number' ? 'step="any"' : ''} ${f.ph ? `placeholder="${esc(f.ph)}"` : ''}${ex}${t === 'password' && !f.ac ? ' autocomplete="new-password"' : ''}>`;
  }
  if (f.list && f.list.length) input = input.replace('>', ` list="dl-${id}">`) + `<datalist id="dl-${id}">${f.list.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>`;
  return `<div class="${cls}">${lab}${input}${f.hint ? `<span class="small" id="${hid}">${esc(f.hint)}</span>` : ''}</div>`;
}
/** Affiche une erreur de formulaire : annoncée (role="alert" sur le conteneur), champ en cause marqué et focalisé. */
function formErr(box, msg, el) {
  $(box).innerHTML = `<div class="err">${esc(msg)}</div>`;
  const f = $(box).closest('form');
  if (f) f.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
  if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); }
}

function formModal({ title, fields, values = {}, submit = 'Enregistrer', onSubmit, note = '', extra = '', ready }) {
  openModal(`${head(esc(title))}${note ? `<p class="small">${esc(note)}</p>` : ''}${fields.some((f) => f.req) ? '<p class="small">Les champs marqués d’un <b aria-hidden="true">*</b><span class="sr"> astérisque</span> sont obligatoires.</p>' : ''}
    <form id="f" novalidate><div class="formgrid">${fields.map((f) => fieldHtml(f, values)).join('')}</div>${extra}<div id="ferr" role="alert"></div>
    <div class="actions"><button type="button" class="btn sec" data-act="close">Annuler</button><button class="btn" type="submit">${esc(submit)}</button></div></form>`);
  $('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]');
    const data = {};
    for (const f of fields) {
      const el = e.target.elements[f.k];
      data[f.k] = f.type === 'checkbox' ? el.checked : el.value;
      if (f.req && data[f.k] === '') { formErr('#ferr', `Champ obligatoire : ${f.label}`, el); return; }
    }
    btn.disabled = true;
    try { await onSubmit(data); } catch (err) { formErr('#ferr', err.message); btn.disabled = false; }
  });
  const first = $('#f input, #f select, #f textarea'); if (first) first.focus();
  if (ready) ready();
}

/* ---------- Composants ---------- */
const view = (html) => { $('#view').innerHTML = html; countUp(); };
function countUp() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll('#view .kpi b').forEach((el) => {
    const m = el.textContent.trim().match(/^(\d+(?:[.,]\d+)?)(.*)$/); if (!m) return;
    const dec = (m[1].split(/[.,]/)[1] || '').length, sep = m[1].includes(',') ? ',' : '.', n = parseFloat(m[1].replace(',', '.')); if (!n) return;
    const t0 = performance.now();
    const step = (t) => { const p = Math.min(1, (t - t0) / 800), v = n * (1 - Math.pow(1 - p, 3)); el.textContent = (dec ? v.toFixed(dec).replace('.', sep) : Math.round(v)) + m[2]; if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}
function table(cols, rows, rowAttr) {
  if (!rows.length) return '<div class="tablewrap"><div class="empty">Aucun résultat.</div></div>';
  // Lignes cliquables (data-act) : atteignables et activables au clavier (tabindex + Entrée/Espace, voir l'écouteur keydown).
  const tr = (r) => { const ra = rowAttr ? rowAttr(r) : ''; return `<tr ${ra}${/data-act/.test(ra) ? ' tabindex="0"' : ''}>${cols.map((c) => `<td>${c.h ? c.h(r) : esc(r[c.k] ?? '—')}</td>`).join('')}</tr>`; };
  return `<div class="tablewrap"><table><thead><tr>${cols.map((c) => `<th scope="col">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${rows.map(tr).join('')}</tbody></table></div>`;
}
const seg = (v, k, list) => `<div class="seg" role="group">${list.map(([val, lab]) => `<button type="button" aria-pressed="${F[v][k] === val}" class="${F[v][k] === val ? 'on' : ''}" data-act="seg" data-v="${v}" data-k="${k}" data-val="${val}">${esc(lab)}</button>`).join('')}</div>`;
const sel = (v, k, map, ph) => `<select data-filter="${v}.${k}" aria-label="${esc(ph)}"><option value="">${esc(ph)}</option>${(Array.isArray(map) ? map : entries(map)).map(([val, lab]) => `<option value="${esc(val)}" ${F[v][k] === val ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
const search = (v) => `<input type="search" placeholder="Rechercher…" value="${esc(F[v].q)}" data-filter="${v}.q" aria-label="Rechercher">`;

async function csvExport(name) {
  const d = S.csv[name]; if (!d) return;
  // La page n'affiche qu'une partie des lignes : l'export reprend toutes les lignes correspondant aux filtres.
  if (d.path && d.full !== true && S.tot[d.path.split('?')[0]] > d.rows.length) { try { d.rows = await api(d.path); d.full = true; } catch (e) { return toast(e.message); } }
  const cell = (x) => { let s = x === null || x === undefined ? '' : String(x); if (/^[=+\-@]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const lines = [d.cols.map((c) => cell(c.label)).join(';'), ...d.rows.map((r) => d.cols.map((c) => cell(c.t ? c.t(r) : r[c.k])).join(';'))];
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `gmao-${name}-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

/* ---------- QR codes ---------- */
function qrSvg(code, size = 140) {
  if (typeof qrcode !== 'function') return '';
  try {
    const q = qrcode(0, 'M'); q.addData(`${location.origin}/#/e/${encodeURIComponent(code)}`); q.make();
    const svg = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    return svg.replace('<svg', `<svg role="img" aria-label="QR code ${esc(code)}" style="width:${size}px;height:${size}px"`);
  } catch { return ''; }
}
async function vLabels() {
  const rows = await api('equipements?' + qs(F.eq));
  view(`<div class="pagehead noprint"><h1>Étiquettes QR</h1><button class="btn" data-act="print">Imprimer</button></div>
   <div class="filters noprint">${seg('eq', 'domaine', [['', 'Tous'], ['pedagogique', 'Pédagogique'], ['batiment', 'Bâtiment']])}${search('eq')}<span class="small">${rows.length} étiquette(s) · à coller sur les équipements : un scan ouvre la fiche et permet de déclarer une panne.</span></div>
   <div class="labels">${rows.map((e) => `<div class="label">${qrSvg(e.code, 110)}<b>${esc(e.code)}</b><span>${esc(e.nom)}</span><small>${esc(e.lieu || '')}</small></div>`).join('') || '<div class="empty">Aucun équipement.</div>'}</div>`);
}
let scanStream = null;
async function scan() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices) {
    return formModal({ title: 'Rechercher un équipement par code', fields: [{ k: 'code', label: 'Code (ex. PED-0001)', req: true }], submit: 'Ouvrir',
      note: 'Le scan par caméra n’est pas disponible sur ce navigateur : utilisez l’appareil photo du téléphone sur le QR code, ou saisissez le code.',
      onSubmit: async (d) => { closeModal(); await openByCode(d.code.trim()); } });
  }
  openModal(`${head('Scanner un QR code')}<video id="sv" playsinline muted style="width:100%;border-radius:10px;background:#000"></video><p class="small">Placez le QR code dans le cadre.</p>`);
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const v = $('#sv'); v.srcObject = scanStream; await v.play();
    const det = new BarcodeDetector({ formats: ['qr_code'] });
    const tick = async () => {
      if (!scanStream) return;
      try {
        const r = await det.detect(v);
        if (r.length) {
          const m = String(r[0].rawValue).match(/#\/e\/([^\s]+)$/); const code = m ? decodeURIComponent(m[1]) : r[0].rawValue;
          stopScan(); closeModal(); return openByCode(code);
        }
      } catch { /* image pas prête */ }
      setTimeout(tick, 300);
    };
    tick();
  } catch { stopScan(); closeModal(); toast('Caméra inaccessible'); }
}
function stopScan() { if (scanStream) { scanStream.getTracks().forEach((t) => t.stop()); scanStream = null; } }

/* ---------- Référentiels ---------- */
async function loadRefs() {
  [S.dir, S.cats, S.lieux] = await Promise.all([api('directory'), api('categories'), api('lieux')]);
  await loadFrn();
}
const dom = (d) => (d === 'batiment' ? 'Bât' : 'Péda');
const catOpts = () => S.cats.map((c) => [c.id, `${dom(c.domaine)} · ${c.nom}`]);
const sites = () => S.lieux.filter((l) => !l.parent_id);
const espaces = (siteId) => S.lieux.filter((l) => String(l.racine_id) === String(siteId)).sort((a, b) => String(a.chemin).localeCompare(String(b.chemin), 'fr'));
/** Libellé d'un lieu sans le nom de son site (« Bâtiment A › Étage 1 »). */
const sousChemin = (l) => String(l.chemin || l.nom).split(' › ').slice(1).join(' › ') || l.nom;
const siteOpts = () => sites().map((l) => [l.id, l.nom]);
const userOpts = () => S.dir.map((u) => [u.id, u.nom]);
const eqOpts = async () => (await api('equipements')).map((e) => [e.id, `${e.code} · ${e.nom}`]);

/* ---------- Filtres par vue ---------- */
const DEFAULTS = {
  eq: { domaine: '', statut: '', site: '', categorie_id: '', lieu_id: '', q: '', limit: PAGE },
  st: { domaine: '', type: '', alerte: '', zone: '', q: '', limit: PAGE },
  iv: { statut: 'ouvertes', type: '', priorite: '', domaine: '', mine: '', q: '', limit: PAGE },
  pl: { domaine: '', reglementaire: '', q: '' },
};
const F = JSON.parse(JSON.stringify(DEFAULTS));
const KEYS = { equipements: 'eq', stocks: 'st', interventions: 'iv', preventif: 'pl' };

/* ---------- Écrans d'authentification ---------- */
function authScreen(title, intro, fields, submit, onSubmit) {
  closeModal(); document.title = `${title} · ${APP_NAME}`;
  $('#app').innerHTML = `<main class="authwrap" id="view" tabindex="-1"><div class="authcard"><img class="logo" src="/promeo.jpg" alt="UIMM Promeo — La Fabrique de l'Avenir">
    <h1 style="margin-top:.25rem">${esc(title)}</h1><p class="small" style="text-align:center;margin-top:-.25rem"><b>${APP_NAME}</b><br>${esc(SIGLE)}</p><p class="small">${esc(intro)}</p>
    <form id="af" novalidate>${fields.map((f) => fieldHtml(f, {})).join('')}<div id="aerr" role="alert"></div><button class="btn" style="width:100%;margin-top:.5rem" type="submit">${esc(submit)}</button></form></div></main>`;
  $('#af').addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = {}; for (const f of fields) d[f.k] = e.target.elements[f.k].value;
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try { await onSubmit(d); } catch (err) { formErr('#aerr', err.message); btn.disabled = false; }
  });
  const first = $('#af input'); if (first) first.focus();
}
const loginScreen = () => authScreen('Connexion', 'GMAO — équipements pédagogiques et bâtiments', [
  { k: 'email', label: 'Email ou identifiant', req: true, ac: 'username' }, { k: 'password', label: 'Mot de passe', type: 'password', req: true, ac: 'current-password' }], 'Se connecter',
  async (d) => { const r = await api('auth/login', 'POST', d); if (r && r.mfa) return mfaLoginScreen(d); await boot(); });
function mfaLoginScreen(creds) {
  authScreen('Vérification en deux étapes', 'Saisissez le code à 6 chiffres affiché par votre application d’authentification, ou un code de secours.',
    [{ k: 'code', label: 'Code de vérification', req: true, ac: 'one-time-code' }], 'Valider',
    async (d) => { await api('auth/login', 'POST', { ...creds, code: d.code }); await boot(); });
  const i = $('#af input'); if (i) i.setAttribute('inputmode', 'numeric');
}
const setupScreen = () => authScreen('Initialisation', "Création du premier compte administrateur. Le code d'initialisation vous a été remis séparément.", [
  { k: 'code', label: "Code d'initialisation", type: 'password', req: true }, { k: 'prenom', label: 'Prénom', ac: 'given-name' }, { k: 'nom', label: 'Nom', req: true, ac: 'family-name' },
  { k: 'email', label: 'Email', type: 'email', req: true, ac: 'email' }, { k: 'password', label: 'Mot de passe (10 caractères min.)', type: 'password', req: true }], 'Créer le compte administrateur',
  async (d) => { await api('setup', 'POST', d); await boot(); });
function mfaRequiredScreen() {
  closeModal(); document.title = `Double authentification · ${APP_NAME}`;
  $('#app').innerHTML = `<main class="authwrap" id="view" tabindex="-1"><div class="authcard"><img class="logo" src="/promeo.jpg" alt="UIMM Promeo — La Fabrique de l'Avenir">
    <h1 style="margin-top:.25rem">Double authentification obligatoire</h1><p class="small">Pour votre profil, la double authentification est obligatoire. Configurez une application d’authentification (FreeOTP, Google Authenticator, Microsoft Authenticator…) pour continuer.</p>
    <button class="btn" style="width:100%;margin-top:.5rem" data-act="mfa-setup">Configurer maintenant</button><button class="btn sec" style="width:100%;margin-top:.5rem" data-act="logout">Se déconnecter</button></div></main>`;
  const b = $('#view [data-act="mfa-setup"]'); if (b) b.focus();
}
function mfaSetup() {
  formModal({ title: 'Activer la double authentification', submit: 'Générer la clé', fields: [{ k: 'password', label: 'Votre mot de passe', type: 'password', req: true, ac: 'current-password' }],
    note: 'Étape 1 sur 3 : confirmez votre mot de passe. Vous aurez besoin d’une application d’authentification sur votre téléphone (FreeOTP, Google Authenticator, Microsoft Authenticator…).',
    onSubmit: async (d) => {
      const r = await api('auth/mfa/setup', 'POST', { password: d.password });
      let qr = ''; try { if (typeof qrcode === 'function') { const q = qrcode(0, 'M'); q.addData(r.otpauth); q.make(); qr = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }).replace('<svg', '<svg role="img" aria-label="QR code de configuration" style="width:180px;height:180px;background:#fff"'); } } catch { /* clé saisie à la main */ }
      formModal({ title: 'Activer la double authentification', submit: 'Activer', fields: [{ k: 'code', label: 'Code à 6 chiffres affiché par l’application', req: true, ac: 'one-time-code' }],
        note: 'Étape 2 sur 3 : scannez le QR code avec l’application, ou saisissez la clé à la main, puis entrez le code affiché.',
        extra: `<div style="text-align:center;margin:.5rem 0">${qr}<p class="small">Clé de configuration : <b style="letter-spacing:.08em">${esc(r.secret.replace(/(.{4})/g, '$1 ').trim())}</b></p></div>`,
        onSubmit: async (d2) => { const a = await api('auth/mfa/enable', 'POST', { code: d2.code }); mfaCodes(a.codes, true); } });
      const c = $('#f input[name=code]'); if (c) c.setAttribute('inputmode', 'numeric');
    } });
}
function mfaCodes(codes, boot0) {
  openModal(`${head('Codes de secours')}<p>${boot0 ? 'Étape 3 sur 3 : la double authentification est activée. ' : ''}Conservez ces 10 codes dans un endroit sûr (gestionnaire de mots de passe, coffre). Chacun ne fonctionne <b>qu’une seule fois</b> et remplace l’application si vous perdez votre téléphone. Ils ne seront plus affichés.</p>
    <pre style="font-size:1.1rem;columns:2;background:var(--card,#f4f7f9);padding:.8rem;border-radius:8px" tabindex="0" aria-label="Codes de secours">${codes.map(esc).join('\n')}</pre>
    <div class="actions"><button class="btn" data-act="${boot0 ? 'mfa-done' : 'close'}">J’ai noté mes codes</button></div>`);
}
const pwScreen = () => authScreen('Nouveau mot de passe', 'Pour des raisons de sécurité, choisissez votre mot de passe personnel.', [
  { k: 'current', label: 'Mot de passe actuel (temporaire)', type: 'password', req: true, ac: 'current-password' }, { k: 'next', label: 'Nouveau mot de passe (10 caractères min.)', type: 'password', req: true },
  { k: 'again', label: 'Confirmer', type: 'password', req: true }], 'Enregistrer',
  async (d) => { if (d.next !== d.again) throw new Error('Les deux mots de passe diffèrent'); await api('auth/password', 'POST', d); await boot(); });

/* ---------- Coquille ---------- */
const NAV = [
  ['dashboard', 'Tableau de bord', () => true], ['equipements', 'Équipements', () => true], ['stocks', 'Stocks', () => !can('iv.own') || can('st.w')],
  ['interventions', 'Interventions', () => true], ['preventif', 'Maintenance préventive', () => !can('iv.own') || can('pl.w')],
  ['statistiques', 'Statistiques', () => can('iv.w') || can('journal')], ['couts', 'Coûts & budgets', () => can('couts')], ['sites', 'Sites & zones', () => !can('iv.own') || can('ref.w')], ['referentiels', 'Référentiels', () => !can('iv.own') || can('ref.w'), null, true], ['etiquettes', 'Étiquettes QR', () => !can('iv.own')],
  ['validations', 'Validations', () => can('valider') || isAppPrenti(), 'Pédagogie'], ['bacs', 'Projets (bacs à sable)', () => can('sandbox')], ['scenarios', 'Scénarios', () => can('scenario')],
  ['utilisateurs', 'Utilisateurs', () => can('users') || can('apprenants') || can('staff'), 'Administration'], ['sections', 'Sections', () => can('users') || can('apprenants')], ['journal', 'Journal', () => can('journal')], ['rgpd', 'Registre RGPD', () => can('users')],
];
const isAppPrenti = () => S.user && S.user.role === 'apprenant' && !S.sandbox;
const allowed = (name) => { const n = NAV.find((x) => x[0] === name); return !!n && n[2](); };
async function shell() {
  const nav = NAV.filter((n) => n[2]() && !n[4]);
  S.pending = 0;
  if (can('valider')) { try { S.pending = (await api('propositions?statut=en_attente')).length; } catch { /* ignore */ } }
  let sbs = [];
  if (can('sandbox')) { try { sbs = await api('sandboxes'); } catch { /* ignore */ } if (S.sb && !sbs.some((x) => String(x.id) === String(S.sb))) { S.sb = null; store.set('marcel_sb', null); } }
  const sbSel = can('sandbox') ? `<select data-sbsel aria-label="Environnement"><option value="">Production</option>${sbs.filter((x) => x.actif).map((x) => `<option value="${x.id}" ${String(x.id) === String(S.sb) ? 'selected' : ''}>Bac : ${esc(x.nom)}</option>`).join('')}</select>` : '';
  const banner = isAppPrenti() ? `<div class="sbbanner" role="status"><b>Mode apprenti</b> — vos modifications sont envoyées au formateur : elles ne s’appliquent qu’après sa validation. <a href="#/validations">Suivre mes propositions</a></div>` : S.sandbox ? `<div class="sbbanner" role="status"><b>Bac à sable : ${esc(S.sandbox.nom)}</b> — données fictives, sans effet sur la production.${S.sandbox.consignes || S.sandbox.description ? ' <button class="btn sm sec" data-act="consignes">Consignes</button>' : ''}</div>` : '';
  $('#app').innerHTML = `<header class="topbar"><a class="brand" href="#/dashboard" title="${esc(SIGLE)}"><img src="/promeo.jpg" alt="UIMM Promeo"><div class="bt"><div class="bn"><b>GMAO</b><em>Promeo</em></div><small>${esc(SIGLE)}</small></div></a><div class="sp"></div>
    <div class="userbox">${sbSel}<button data-act="scan" class="scanbtn" aria-label="Scanner un QR code">Scanner</button><span class="who">${esc(S.user.prenom)} ${esc(S.user.nom)} · <span class="badge b-mag">${esc(L.role[S.user.role])}</span></span>
    <button data-act="cloche">Notifications <span id="cloche-n" class="badge b-warn" hidden></span></button><button data-act="mfa" title="Double authentification">Sécurité</button><button data-act="pw">Mot de passe</button><button data-act="logout">Déconnexion</button></div></header>${banner}
    <div class="layout"><nav class="side" aria-label="Navigation">${nav.map(([k, l, , sep]) => `${sep ? `<div class="sep">${sep}</div>` : ''}<a href="#/${k}" data-nav="${k}">${icon(k)}<span>${esc(k === 'validations' && !can('valider') ? 'Mes propositions' : l)}</span>${k === 'validations' && S.pending ? ` <span class="badge b-warn">${S.pending}</span>` : ''}</a>`).join('')}</nav><main id="view" tabindex="-1"></main></div>
    ${can('iv.c') || can('iv.w') ? '<button class="fab" data-act="iv-new" aria-label="Signaler un problème">+ Signaler</button>' : ''}`;
  majCloche();
}
/** Compteur de la cloche : rafraîchi à chaque vue et toutes les minutes tant que l'onglet est visible. */
async function majCloche() {
  if (!S.user) return;
  try {
    const r = await api('alertes'); const el = $('#cloche-n');
    if (el) { el.textContent = r.non_lues; el.hidden = !r.non_lues; el.parentElement.setAttribute('aria-label', r.non_lues ? `Notifications : ${r.non_lues} non lue(s)` : 'Notifications'); }
  } catch { /* hors ligne ou session expirée : sans conséquence */ }
}
setInterval(() => { if (!document.hidden) majCloche(); }, 60000);

/* ---------- Icônes ---------- */
const ICONS = {
  dashboard: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>',
  equipements: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>',
  stocks: '<path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/>',
  interventions: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  preventif: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  referentiels: '<path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  etiquettes: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14v7h-3"/>',
  validations: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
  bacs: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/>',
  scenarios: '<path d="M4 4h10a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4zM8 8h6"/>',
  utilisateurs: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-4 3-6 7-6s7 2 7 6M17 5a3.5 3.5 0 0 1 0 7M22 20c0-3-2-5-5-5.5"/>',
  sections: '<path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5"/>',
  statistiques: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  couts: '<path d="M17 6.5A6 6 0 1 0 17 17.5M5 10h9M5 14h8"/>',
  journal: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  rgpd: '<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  alerte: '<path d="M12 3l10 18H2zM12 10v5M12 18h.01"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
};
ICONS.sites = ICONS.referentiels;
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k] || ICONS.dashboard}</svg>`;

/* ---------- Routeur ---------- */
let current = 'dashboard';
const VIEWS = { rgpd: vRgpd, sites: vSites, site: vSite, dashboard: vDashboard, equipements: vEquipements, stocks: vStocks, interventions: vInterventions, preventif: vPreventif, referentiels: vReferentiels, etiquettes: vLabels, statistiques: vStats, couts: vCouts, validations: vValidations, bacs: vSandboxes, scenarios: vScenarios, utilisateurs: vUsers, sections: vSections, journal: vJournal };
async function render() {
  document.querySelectorAll('nav.side a').forEach((a) => { const on = a.dataset.nav === (current === 'site' || current === 'referentiels' ? 'sites' : current); a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const focusId = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.filter : null;
  majCloche();
  try { await VIEWS[current](); }
  catch (e) { if (e.status === 401) return boot(); view(`<div class="err" role="alert">${esc(e.message)}</div>`); }
  mapFit();
  // Titre de page propre à chaque vue (RGAA 8.5) ; état « appuyé » des boutons de choix (segments).
  const h1 = $('#view h1'); document.title = `${h1 ? h1.textContent.trim() + ' · ' : ''}${APP_NAME}`;
  document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.classList.contains('on'))));
  if (focusId) { const el = $(`[data-filter="${focusId}"]`); if (el) { el.focus(); if (el.setSelectionRange && el.type === 'search') { const n = el.value.length; try { el.setSelectionRange(n, n); } catch { /* ignore */ } } } }
}
async function openByCode(code) {
  try { const r = await api('equipements/par-code/' + encodeURIComponent(code)); history.replaceState(null, '', '#/equipements'); await eqOpen(r.id); }
  catch (e) { toast(e.message); }
}
function onHash() {
  const raw = location.hash.replace(/^#\//, '') || 'dashboard';
  const sm = raw.match(/^site\/(\d+)$/);
  if (sm && allowed('sites')) { current = 'site'; S.siteId = sm[1]; return render(); }
  const deep = raw.match(/^e\/(.+)$/);
  if (deep) { current = 'equipements'; return render().then(() => openByCode(decodeURIComponent(deep[1]))); }
  const [name, query] = raw.split('?');
  current = VIEWS[name] && allowed(name) ? name : 'dashboard';
  const key = KEYS[current];
  if (key) { F[key] = { ...DEFAULTS[key] }; for (const [k, v] of new URLSearchParams(query || '')) if (k in F[key]) F[key][k] = v; }
  return render();
}
/** Après un changement de page (pas un simple filtre) : le focus passe au contenu pour que clavier et lecteur d'écran repartent du haut de la nouvelle vue. */
const focusView = () => { if ($('#modal').firstChild) return; const v = $('#view'); if (v) v.focus({ preventScroll: true }); };
window.addEventListener('hashchange', () => { if (S.user) Promise.resolve(onHash()).then(focusView); });

/* ---------- Tableau de bord ---------- */
async function vDashboard() {
  if (S.site === undefined) S.site = store.get('marcel_site') || '';
  const [d, sto, sitesL] = await Promise.all([api('dashboard' + (S.site ? '?site=' + S.site : '')), can('users') ? api('stockage').catch(() => null) : Promise.resolve(null), api('lieux').then((l) => l.filter((x) => !x.parent_id)).catch(() => [])]); const k = d.kpi;
  if (S.site && !sitesL.some((x) => String(x.id) === String(S.site))) S.site = '';
  const siteNom = (sitesL.find((x) => String(x.id) === String(S.site)) || {}).nom;
  const siteSel = `<label class="sitesel">Site <select data-sitesel aria-label="Site"><option value="">Tous les sites</option>${sitesL.map((x) => `<option value="${x.id}" ${String(x.id) === String(S.site) ? 'selected' : ''}>${esc(x.nom)}</option>`).join('')}</select></label>`;
  const tile = (n, label, href, color, ic) => `<a class="tile ${n > 0 ? color : 'ok'}" href="${href}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n > 0 ? ic : 'check']}</svg><div><b data-count="${n ?? 0}">${n ?? 0}</b><span>${esc(label)}</span></div></a>`;
  const kpi = (n, label, href, cls = '') => `<a class="kpi ${cls}" href="${href}"><b>${n ?? 0}</b><span>${esc(label)}</span></a>`;
  const hr = new Date().getHours(); const hello = hr < 6 || hr >= 18 ? 'Bonsoir' : 'Bonjour';
  const alertes = [k.en_panne > 0 && `<b>${k.en_panne}</b> équipement(s) en panne`, k.a_traiter > 0 && `<b>${k.a_traiter}</b> demande(s) à traiter`, k.en_retard > 0 && `<b>${k.en_retard}</b> intervention(s) en retard`].filter(Boolean);
  view(`<section class="hero"><div><h1>${hello} ${esc(S.user.prenom || S.user.nom)}</h1><div class="date">${new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
    <div style="margin-top:.6rem">${siteSel}${siteNom ? ` <span class="badge" style="background:rgba(255,255,255,.2);color:#fff">Vue du site de ${esc(siteNom)}</span>` : ''}</div>
    <p class="sub">${alertes.length ? 'À traiter aujourd’hui : ' + alertes.join(' · ') + '.' : (siteNom ? 'Aucune urgence sur le site de ' + siteNom + '.' : 'Aucune urgence : le parc est sous contrôle.')}</p></div>
    <div class="heroact">${can('iv.c') || can('iv.w') ? '<button class="btn" data-act="iv-new">+ Signaler un problème</button>' : ''}<a class="btn ghost" href="#/interventions" style="text-decoration:none">Interventions</a><a class="btn ghost" href="#/equipements" style="text-decoration:none">Équipements</a></div></section>
   <div class="tiles">
    ${tile(k.en_panne, 'Équipements en panne', '#/equipements?statut=en_panne', 'red', 'alerte')}
    ${tile(k.a_traiter, 'Demandes à traiter', '#/interventions?statut=demandee', 'blue', 'interventions')}
    ${k.attente_pieces > 0 ? tile(k.attente_pieces, 'En attente de pièces', '#/interventions?statut=attente_pieces', 'amber', 'stocks') : ''}
    ${tile(k.en_retard, 'Interventions en retard', '#/interventions', 'amber', 'preventif')}
    ${tile(k.stocks_alerte, 'Stocks sous le seuil', '#/stocks?alerte=1', 'teal', 'stocks')}
   </div>
   <div class="kpis">
    ${kpi(k.equipements, 'Équipements suivis', '#/equipements', 'mag')}
    ${kpi(k.pedagogique, 'Pédagogiques', '#/equipements?domaine=pedagogique')}
    ${kpi(k.batiment, 'Bâtiment', '#/equipements?domaine=batiment')}
    ${kpi(k.ouvertes, 'Interventions ouvertes', '#/interventions')}
    ${can('valider') ? kpi(k.propositions, 'Propositions à valider', '#/validations', k.propositions > 0 ? 'warn' : '') : ''}
    ${kpi(k.preventif_du, 'Préventif à lancer', '#/preventif', k.preventif_du > 0 ? 'warn' : '')}
    ${achatsOk() && can('ach.v') ? kpi(k.achats_a_valider, 'Achats à valider', '#/achats', k.achats_a_valider > 0 ? 'warn' : '') : ''}
    ${achatsOk() ? kpi(k.contrats_echeance, 'Contrats à échéance (60 j)', '#/achats?tab=ctr', k.contrats_echeance > 0 ? 'warn' : '') : ''}
    ${achatsOk() ? kpi(k.sla_depasses, 'Délais de contrat dépassés', '#/achats?tab=ctr', k.sla_depasses > 0 ? 'warn' : '') : ''}
    ${kpi(k.reg_retard, 'Contrôles réglementaires en retard', '#/preventif', k.reg_retard > 0 ? 'warn' : '')}
    ${kpi(k.reg_j7, 'Réglementaires à moins de 7 j', '#/preventif', k.reg_j7 > 0 ? 'warn' : '')}
    ${kpi(k.reg_j15, 'Réglementaires à moins de 15 j', '#/preventif', k.reg_j15 > 0 ? 'warn' : '')}
    ${kpi(k.reg_j30, 'Réglementaires à moins de 30 j', '#/preventif')}
    ${can('eq.w') ? kpi(k.garanties_echeance,'Garanties qui se terminent (60 j)', '#/equipements', k.garanties_echeance > 0 ? 'warn' : '') : ''}
    ${kpi(k.terminees_30j, 'Terminées (30 j)', '#/interventions?statut=terminee')}
    ${kpi(k.duree_moyenne === null ? '—' : num(k.duree_moyenne) + ' h', 'Durée moyenne (90 j)', '#/interventions?statut=terminee')}
   </div>
   <div class="grid2">
    <div class="card"><h2>Interventions prioritaires</h2>${table([
      { label: 'Intervention', h: (r) => `${esc(r.titre)}<div class="small">${esc(r.equipement_nom || '—')}</div>` },
      { label: 'Priorité', h: (r) => badge('priorite', r.priorite) }, { label: 'Statut', h: (r) => badge('statutIn', r.statut) },
    ], d.interventions, (r) => `data-act="iv-open" data-id="${r.id}"`)}</div>
    <div class="card"><h2>Stocks sous le seuil d'alerte</h2>${table([
      { label: 'Article', h: (r) => `${esc(r.designation)}<div class="small">${esc(r.reference)}</div>` },
      { label: 'Stock', h: (r) => `<span class="badge b-warn">${num(r.quantite)} ${esc(r.unite)}</span>` }, { label: 'Seuil', h: (r) => num(r.seuil_alerte) },
    ], d.stocks, (r) => `data-act="st-open" data-id="${r.id}"`)}</div>
    <div class="card"><h2>Préventif des 14 prochains jours</h2>${table([
      { label: 'Plan', h: (r) => `${esc(r.titre)}<div class="small">${esc(r.equipement_code)} · ${esc(r.equipement_nom)}</div>` },
      { label: 'Échéance', h: planEch },
    ], d.plans)}</div>
    ${sto ? `<div class="card"><h2>Espace de stockage</h2><div class="small">Base de données + documents joints</div>
     <div style="background:var(--line,#e5e5e5);border-radius:6px;height:12px;margin:.6rem 0;overflow:hidden"><div style="width:${Math.min(100, sto.pct)}%;height:100%;background:${sto.pct >= 90 ? '#c62828' : sto.pct >= 70 ? '#ef6c00' : '#2e7d32'}"></div></div>
     <b>${fmtSize(sto.utilise)}</b> utilisés sur ${fmtSize(sto.limite)} (${num(sto.pct)} %)<div class="small">${sto.documents} document(s) joint(s) · ${fmtSize(sto.documents_octets)}${sto.pct >= 70 ? ' · <b>Pensez à purger ou à passer à un stockage supérieur</b>' : ''}</div></div>` : ''}
   </div>`);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.querySelectorAll('.tile b[data-count]').forEach((el) => {
      const n = Number(el.dataset.count); if (!n) return; const t0 = performance.now();
      const step = (t) => { const p = Math.min(1, (t - t0) / 700); el.textContent = Math.round(n * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
  }
}

/* ---------- Statistiques ---------- */
const eur = (n) => Number(n || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
function monthChart(rows) {
  const W = 760, H = 230, pl = 34, pb = 26, pt = 10, bw = (W - pl) / rows.length;
  const max = Math.max(4, ...rows.map((r) => r.curatif + r.preventif + r.amelioration)); const sy = (H - pb - pt) / max;
  const lab = (m) => MOIS[Number(m.slice(5)) - 1].slice(0, 3) + '.';
  const ticks = [0, 0.5, 1].map((f) => Math.round(max * f));
  // Alternative textuelle : les valeurs ne sont pas qu'au survol (RGAA 1.1 / 1.3).
  const alt = 'Interventions par mois. ' + rows.map((r) => `${lab(r.mois)} ${r.mois.slice(0, 4)} : ${r.curatif} curatives, ${r.preventif} préventives, ${r.amelioration} améliorations`).join(' ; ');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(alt)}">${ticks.map((t) => `<line x1="${pl}" x2="${W}" y1="${H - pb - t * sy}" y2="${H - pb - t * sy}" stroke="#e1e8ed"/><text x="${pl - 6}" y="${H - pb - t * sy + 4}" text-anchor="end" font-size="11" fill="#5A646A">${t}</text>`).join('')}
   ${rows.map((r, i) => { let y = H - pb; const x = pl + i * bw + bw * 0.18, w = bw * 0.64; const seg = (v, c, n) => { if (!v) return ''; y -= v * sy; return `<rect x="${x}" y="${y}" width="${w}" height="${v * sy}" fill="${c}" rx="2"><title>${lab(r.mois)} ${r.mois.slice(0, 4)} · ${n} : ${v}</title></rect>`; };
     return `${seg(r.curatif, '#E3051A', 'Curatif')}${seg(r.preventif, '#015B7D', 'Préventif')}${seg(r.amelioration, '#9db3bf', 'Amélioration')}<text x="${x + w / 2}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#4A4A49">${lab(r.mois)}</text>`; }).join('')}</svg>`;
}
async function vStats() {
  if (!S.statJ) S.statJ = '365'; if (S.site === undefined) S.site = store.get('marcel_site') || '';
  const [d, sitesL] = await Promise.all([api(`statistiques?jours=${S.statJ}${S.site ? '&site=' + S.site : ''}`), api('lieux').then((l) => l.filter((x) => !x.parent_id)).catch(() => [])]);
  const y = d.synthese; const maxP = Math.max(1, ...d.equipements.map((e) => e.pannes));
  const tile = (v, label, cls) => `<div class="kpi ${cls || ''}"><b>${v}</b><span>${esc(label)}</span></div>`;
  view(`<div class="pagehead"><h1>Statistiques de maintenance</h1></div>
   <div class="filters"><label class="sitesel dark">Site <select data-sitesel aria-label="Site"><option value="">Tous les sites</option>${sitesL.map((x) => `<option value="${x.id}" ${String(x.id) === String(S.site) ? 'selected' : ''}>${esc(x.nom)}</option>`).join('')}</select></label>
    <div class="seg">${[['90', '3 mois'], ['180', '6 mois'], ['365', '12 mois'], ['730', '2 ans']].map(([v, l]) => `<button type="button" class="${S.statJ === v ? 'on' : ''}" data-act="stat-j" data-j="${v}">${l}</button>`).join('')}</div></div>
   <div class="kpis">${tile(y.pannes, 'Pannes (curatif)', y.pannes ? 'warn' : '')}${tile(y.preventives, 'Interventions préventives', 'mag')}${tile(y.part_preventif === null ? '—' : y.part_preventif + ' %', 'Part de préventif')}${tile(y.mttr === null ? '—' : num(y.mttr) + ' h', 'Durée moyenne de réparation')}${tile(y.disponibilite === null ? '—' : num(y.disponibilite) + ' %', 'Disponibilité du parc', y.disponibilite !== null && y.disponibilite < 95 ? 'warn' : '')}${tile(y.mtbf === null ? '—' : num(y.mtbf) + ' h', 'MTBF (temps moyen entre pannes)')}${tile(eur(y.cout), 'Coût des pièces consommées')}</div>
   <h2 style="margin-top:1rem">Respect du préventif, activité et stocks</h2>
   <div class="kpis">${tile(d.respect_preventif.taux === null ? '—' : d.respect_preventif.taux + ' %', `Respect du préventif (${d.respect_preventif.tenus}/${d.respect_preventif.prevus})`, d.respect_preventif.taux !== null && d.respect_preventif.taux < 80 ? 'warn' : '')}${tile(d.activite.creees, 'Interventions créées')}${tile(d.activite.cloturees, 'Interventions clôturées')}${tile(d.activite.delai_h === null ? '—' : num(d.activite.delai_h) + ' h', 'Délai moyen demande → clôture')}${tile(eur(d.stocks.valeur), 'Valeur du stock immobilisé')}${tile(d.stocks.ruptures, 'Articles en rupture', d.stocks.ruptures ? 'warn' : '')}${tile(d.stocks.rotation === null ? '—' : num(d.stocks.rotation), 'Rotation du stock (par an)')}</div>
   <div class="card" style="margin-bottom:1rem"><h2>Charge à venir</h2>${table([{ label: 'Période', k: 'label' }, { label: 'Interventions planifiées', k: 'planifiees' }, { label: 'Échéances de plans', k: 'echeances' }, { label: 'Heures estimées', h: (r) => `${r.heures || !r.sans_duree ? num(r.heures) + ' h' : '—'}${r.sans_duree ? ` <span class="small">(${r.heures ? '+ ' : ''}${r.sans_duree} sans durée de référence)</span>` : ''}` }], d.charge)}</div>
   <div class="grid2">
    <div class="card"><h2>Interventions par mois</h2>${monthChart(d.mensuel)}<div class="legend" style="margin:.3rem 0 0"><i class="chip late">Curatif</i><i class="chip next">Préventif</i><i class="chip proj">Amélioration</i></div></div>
    <div class="card"><h2>Équipements les plus en panne</h2>${table([{ label: 'Équipement', h: (r) => `<b>${esc(r.code)}</b> ${esc(r.nom)}` }, { label: 'Pannes', h: (r) => `<div class="bar"><i style="width:${Math.round((r.pannes / maxP) * 100)}%"></i><span>${r.pannes}</span></div>` }, { label: 'Une panne tous les', h: (r) => `${r.intervalle_j} j` }, { label: 'Réparation moy.', h: (r) => (r.mttr === null ? '—' : num(r.mttr) + ' h') }, { label: 'Dispo.', h: (r) => (r.dispo === null ? '—' : num(r.dispo) + ' %') }, { label: 'MTBF', h: (r) => (r.mtbf === null ? '—' : num(r.mtbf) + ' h') }, { label: 'Pièces', h: (r) => eur(r.cout) }], d.equipements, (r) => `data-act="eq-open" data-id="${r.id}"`)}</div>
   </div>
   <div class="card" style="margin-top:1rem"><h2>Comparaison par site</h2>${table([{ label: 'Site', h: (r) => `<b>${esc(r.site)}</b>` }, { label: 'Équipements', k: 'equipements' }, { label: 'En panne', h: (r) => (r.en_panne ? `<span class="badge b-warn">${r.en_panne}</span>` : '0') }, { label: 'Ouvertes', k: 'ouvertes' }, { label: 'En retard', h: (r) => (r.en_retard ? `<span class="badge b-warn">${r.en_retard}</span>` : '0') }, { label: 'Pannes', k: 'pannes' }, { label: 'Préventif', k: 'preventives' }, { label: 'Terminées', k: 'terminees' }, { label: 'Réparation moy.', h: (r) => (r.mttr === null ? '—' : num(r.mttr) + ' h') }, { label: 'Dispo.', h: (r) => (r.dispo === null ? '—' : num(r.dispo) + ' %') }, { label: 'MTBF', h: (r) => (r.mtbf === null ? '—' : num(r.mtbf) + ' h') }, { label: 'Pièces', h: (r) => eur(r.cout) }], d.sites)}</div>
   <p class="small" style="margin-top:.8rem">Période : ${S.statJ} derniers jours. « Une panne tous les X j » = durée de la période divisée par le nombre de pannes (interventions curatives). <b>Disponibilité</b> = 1 − temps d'arrêt / temps d'observation ; le temps d'arrêt est la durée des interventions curatives, de la demande à la clôture (ou à maintenant si elles sont ouvertes), et l'observation démarre à la mise en service si elle est dans la période ; les équipements hors service sont exclus. <b>MTBF</b> = temps de bon fonctionnement / nombre de pannes. <b>Respect du préventif</b> = part des préventifs clôturés au plus tard ${d.respect_preventif.tolerance_j} jours après leur date prévue d’origine. <b>Rotation</b> = consommation annualisée / valeur du stock. Les indicateurs de stock portent sur tous les sites. <b>Heures estimées</b> : durée moyenne passée sur le même plan, sinon durée moyenne générale. Le coût des pièces = quantités consommées sur interventions × prix unitaire renseigné${y.lignes_sans_prix ? ` — <b>${y.lignes_sans_prix} consommation(s) portent sur des articles sans prix</b> (comptées à 0 €)` : ''}.</p>`);
}

/* ---------- Équipements ---------- */
const EQ_COLS = [
  { label: 'Code', k: 'code' }, { label: 'Équipement', h: (r) => `<b>${esc(r.nom)}</b><div class="small">${esc([r.marque, r.modele].filter(Boolean).join(' '))}</div>`, t: (r) => r.nom },
  { label: 'Domaine', h: (r) => badge('domaine', r.domaine), t: (r) => L.domaine[r.domaine] }, { label: 'Catégorie', k: 'categorie' }, { label: 'Lieu', k: 'lieu' },
  { label: 'Statut', h: (r) => badge('statutEq', r.statut), t: (r) => L.statutEq[r.statut] }, { label: 'Criticité', h: (r) => badge('criticite', r.criticite), t: (r) => L.criticite[r.criticite] },
];
async function vEquipements() {
  const f = F.eq; const rows = await api('equipements?' + qs(f));
  S.csv.eq = { cols: EQ_COLS, rows, path: 'equipements?' + qs({ ...f, limit: 5000 }) };
  view(`<div class="pagehead"><h1>Équipements</h1>${can('eq.w') ? '<button class="btn" data-act="eq-new">+ Nouvel équipement</button>' : ''}<button class="btn sec" data-act="csv" data-n="eq">Export CSV</button>${can('eq.w') && !isAppPrenti() ? '<button class="btn sec" data-act="eq-import">Import CSV</button>' : ''}<button class="btn sec noprint" data-act="print">Imprimer / PDF</button></div>
   <div class="filters">${seg('eq', 'domaine', [['', 'Tous'], ['pedagogique', 'Pédagogique'], ['batiment', 'Bâtiment']])}${sel('eq', 'statut', L.statutEq, 'Tous statuts')}${sel('eq', 'site', siteOpts(), 'Tous sites')}${search('eq')}${count('equipements', rows.length, 'équipement(s)')}</div>
   ${table(EQ_COLS, rows, (r) => `data-act="eq-open" data-id="${r.id}"`)}${moreBtn('eq', 'equipements', rows.length)}`);
}
function eqFields() {
  return [
    { k: 'nom', label: 'Nom', req: true }, { k: 'code', label: 'Code', hint: 'Laisser vide pour une génération automatique (PED-… / BAT-…)' },
    { k: 'domaine', label: 'Domaine', type: 'select', req: true, def: 'pedagogique', options: entries(L.domaine) },
    { k: 'categorie_id', label: 'Catégorie', type: 'select', options: catOpts() }, { k: 'site_id', label: 'Site', type: 'select', req: true, options: [...siteOpts(), ['__new', '➕ Autre site (saisir)…']] }, { k: 'site_nouveau', label: 'Nom du nouveau site' },
    { k: 'lieu_id', label: 'Lieu (bâtiment, étage, atelier…)', type: 'select', options: [] }, { k: 'espace_nouveau', label: 'Nom du nouveau lieu', hint: 'Saisir un nom pour créer ce lieu à l’intérieur du lieu choisi ci-dessus (ou directement dans le site)' },
    { k: 'parent_id', label: 'Fait partie de (équipement parent)', type: 'select', options: [], hint: 'Pour un sous-ensemble ou un composant : choisir l’équipement qui le contient' },
    { k: 'statut', label: 'Statut', type: 'select', req: true, def: 'en_service', options: entries(L.statutEq) },
    { k: 'criticite', label: 'Criticité', type: 'select', req: true, def: 'normale', options: entries(L.criticite) },
    { k: 'marque', label: 'Marque' }, { k: 'modele', label: 'Modèle' }, { k: 'numero_serie', label: 'N° de série' },
    { k: 'date_mise_service', label: 'Mise en service', type: 'date' }, { k: 'responsable_id', label: 'Responsable', type: 'select', options: userOpts() },
    { k: 'section_id', label: 'Section (budget, taux horaire)', type: 'select', options: (S.secOpts || []) },
    { k: 'date_achat', label: 'Date d’achat', type: 'date' }, { k: 'prix_achat', label: 'Prix d’achat (€ HT)', type: 'number' }, frnField(),
    { k: 'fin_garantie', label: 'Fin de garantie', type: 'date' }, ...(S.ctrOpts ? [{ k: 'contrat_id', label: 'Contrat de maintenance (référentiel)', type: 'select', options: S.ctrOpts, hint: 'Gérés dans le menu Achats › Contrats' }] : []), { k: 'contrat_maintenance', label: 'Contrat (texte libre)', hint: 'Prestataire, n° de contrat, échéance…' },
    { k: 'lat', label: 'Latitude GPS', type: 'number', hint: 'Ex. 49.43 (facultatif)' }, { k: 'lon', label: 'Longitude GPS', type: 'number', hint: 'Ex. 2.08' },
    { k: 'notes', label: 'Notes', type: 'textarea', full: true },
  ];
}
const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko');
/** Réduit les photos (téléphone) à 1600 px en JPEG avant envoi, pour rester sous la limite de 3 Mo. */
async function prepImage(f) {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size < 400 * 1024) return f;
  try {
    const bmp = await createImageBitmap(f); const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k); cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.82)); if (!blob || blob.size >= f.size) return f;
    return new File([blob], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return f; }
}
async function docsBlock(ent, id, canAdd) {
  const rows = await api(`documents?entite=${ent}&id=${id}`).catch(() => []);
  return `<h3 style="margin-top:1rem">Documents</h3>${rows.length ? `<ul class="rolehelp" style="list-style:none;padding:0">${rows.map((d) => `<li><button class="btn sec sm" data-act="doc-dl" data-id="${d.id}" data-nom="${esc(d.nom)}">📎 ${esc(d.nom)}</button> <span class="small">${fmtSize(d.taille)} · ${esc(d.auteur || '')} · ${fmtDate(d.created_at)}</span>${canAdd && (can('del') || d.auteur_id === S.user.id) ? ` <button class="btn dng sm" data-act="doc-del" data-id="${d.id}" data-ent="${ent}" data-eid="${id}">Suppr.</button>` : ''}</li>`).join('')}</ul>` : '<p class="small">Aucun document.</p>'}
   ${canAdd ? `<div class="filters"><input type="file" id="docf" accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.dwg,.dxf,.stp,.step" aria-label="Fichier"><button class="btn sec sm" data-act="doc-up" data-ent="${ent}" data-id="${id}">Ajouter</button></div>
   <div class="filters"><label class="btn sec sm" style="cursor:pointer">📷 Prendre / choisir une photo<input type="file" id="docp" accept="image/*" capture="environment" hidden></label><span class="small" id="docpn"></span></div><span class="small">PDF, images, Office, texte, plans DWG/DXF/STEP · 3 Mo maximum · 20 documents par fiche.</span>` : ''}`;
}
/* ---------- Compteurs (heures, cycles, km…) ---------- */
const planPer = (r) => [r.periodicite_jours ? `${r.periodicite_jours} j` : '', r.compteur_id ? `tous les ${num(r.seuil_compteur)} ${esc(r.compteur_unite)} <span class="small">(${esc(r.compteur_nom)})</span>` : ''].filter(Boolean).join(' ou ') || '—';
const planEch = (r) => {
  const parts = [];
  if (r.prochaine_date) parts.push(fmtDate(r.prochaine_date));
  if (r.compteur_id && r.prochain_compteur !== null && r.prochain_compteur !== undefined) parts.push(`à ${num(r.prochain_compteur)} ${esc(r.compteur_unite)} <span class="small">(actuel ${num(r.compteur_valeur)})</span>`);
  const txt = parts.join(' <span class="small">ou</span> ') || '—';
  return r.du ? `<span class="badge b-warn">${txt}</span>` : txt;
};
const canRel = () => (can('iv.w') || can('eq.w')) && S.user.role !== 'prestataire';
function cptTable(rows, eqId) {
  if (!rows.length) return '<p class="small">Aucun compteur. Un compteur (heures de fonctionnement, cycles, kilomètres…) permet de déclencher la maintenance à l’usage plutôt qu’au calendrier.</p>';
  return table([
    ...(eqId ? [] : [{ label: 'Équipement', h: (r) => `${esc(r.equipement_code)} · ${esc(r.equipement_nom)}` }]),
    { label: 'Compteur', h: (r) => `<b>${esc(r.nom)}</b>${r.actif ? '' : ' <span class="badge b-dark">Désactivé</span>'}` },
    { label: 'Valeur actuelle', h: (r) => `<b>${num(r.valeur)}</b> ${esc(r.unite)}` }, { label: 'Dernier relevé', h: (r) => fmtDate(r.derniere_date) }, { label: 'Plans liés', h: (r) => r.nb_plans },
    { label: '', h: (r) => `<span class="noprint">${canRel() && r.actif ? `<button class="btn sm" data-act="cpt-rel" data-id="${r.id}" data-eq="${eqId || ''}">Relevé</button> ` : ''}<button class="btn sec sm" data-act="cpt-hist" data-id="${r.id}">Historique</button>${can('eq.w') ? ` <button class="btn sec sm" data-act="cpt-edit" data-id="${r.id}" data-eq="${eqId || ''}">Modifier</button>` : ''}${can('del') ? ` <button class="btn dng sm" data-act="cpt-del" data-id="${r.id}" data-eq="${eqId || ''}">Suppr.</button>` : ''}</span>` },
  ], rows);
}
async function cptForm(id, eqId, back) {
  const [eqs, cur] = await Promise.all([id ? Promise.resolve([]) : eqOpts(), id ? api('compteurs/' + id) : Promise.resolve({ equipement_id: eqId || '', unite: 'h', actif: true })]);
  formModal({ title: id ? 'Modifier le compteur' : 'Nouveau compteur', values: cur, note: id ? '' : 'La valeur se renseigne par des relevés (bouton « Relevé »), pas ici : chaque relevé est historisé.', fields: [
    ...(id ? [] : [{ k: 'equipement_id', label: 'Équipement', type: 'select', req: true, options: eqs, full: true }]),
    { k: 'nom', label: 'Nom du compteur', req: true, ph: 'Heures moteur, Cycles presse, Km chariot…' }, { k: 'unite', label: 'Unité', list: ['h', 'cycles', 'km', 'm³', 'pièces'], hint: 'h par défaut' },
    ...(id ? [{ k: 'actif', label: 'Compteur actif (les relevés sont possibles)', type: 'checkbox', full: true }] : []), { k: 'notes', label: 'Notes', type: 'textarea', full: true }],
  onSubmit: async (d) => { if (id) { delete d.equipement_id; await api('compteurs/' + id, 'PUT', d); } else await api('compteurs', 'POST', d); closeModal(); toast('Enregistré'); render(); if (back) eqOpen(back); } });
}
async function cptRelForm(id, back) {
  const c = await api('compteurs/' + id);
  formModal({ title: `Relevé · ${c.nom}`, submit: 'Enregistrer le relevé', values: { valeur: '', date: '' }, note: `${c.equipement_code} · ${c.equipement_nom} — valeur actuelle : ${num(c.valeur)} ${c.unite}${c.derniere_date ? ' (relevé du ' + fmtDate(c.derniere_date) + ')' : ''}. Si le seuil d’un plan préventif est atteint, l’intervention est créée automatiquement.`, fields: [
    { k: 'valeur', label: `Nouvelle valeur (${c.unite})`, type: 'number', req: true, ph: num(c.valeur) }, { k: 'date', label: 'Date du relevé', type: 'date', hint: 'Vide = aujourd’hui' },
    { k: 'note', label: 'Remarque', full: true }, { k: 'correction', label: 'Correction d’une erreur de saisie (autorise une valeur inférieure à l’actuelle)', type: 'checkbox', full: true }],
  onSubmit: async (d) => {
    const r = await api(`compteurs/${id}/releves`, 'POST', { valeur: d.valeur, date: d.date || undefined, note: d.note || undefined, correction: d.correction });
    closeModal(); const n = (r.generees || []).length; toast(n ? `Relevé enregistré · ${n} intervention(s) préventive(s) créée(s)` : 'Relevé enregistré'); render(); if (back) eqOpen(back); } });
}
async function cptHist(id) {
  const [c, rows] = await Promise.all([api('compteurs/' + id), api(`compteurs/${id}/releves`)]);
  openModal(`${head(`Historique · ${esc(c.nom)}`)}<p class="small">${esc(c.equipement_code)} · ${esc(c.equipement_nom)} — valeur actuelle : <b>${num(c.valeur)} ${esc(c.unite)}</b></p>
   ${table([{ label: 'Date', h: (r) => fmtDate(r.date_releve) }, { label: 'Valeur', h: (r) => `${num(r.valeur)} ${esc(c.unite)}${r.correction ? ' <span class="badge b-warn">Correction</span>' : ''}` }, { label: 'Relevé par', k: 'auteur' }, { label: 'Remarque', k: 'note' }], rows)}
   <div class="actions"><button class="btn" data-act="close">Fermer</button></div>`, true);
}
async function eqOpen(id) {
  const d = await api(`equipements/${id}/fiche`); const e = d.equipement;
  const ouv = d.interventions.filter((r) => ['demandee', 'planifiee', 'en_cours', 'attente_pieces'].includes(r.statut)).slice(0, 3);
  openModal(`${head(`${esc(e.code)} · ${esc(e.nom)}`)}
   ${can('iv.c') || can('iv.w') ? `<div class="qbar">${can('iv.c') || can('iv.w') ? `<button class="btn big" data-act="iv-new" data-eq="${e.id}">⚠ Signaler un problème</button>` : ''}${ouv.map((r) => `<button class="btn big sec" data-act="iv-open" data-id="${r.id}">#${r.id} · ${esc(r.titre)} <small>(${esc(L.statutIn[r.statut])})</small></button>`).join('')}</div>` : ''}
   <div>${badge('domaine', e.domaine)} ${badge('statutEq', e.statut)} ${badge('criticite', e.criticite)} ${e.sous_garantie ? '<span class="badge b-ok">Sous garantie</span>' : ''}</div>
   <dl class="dl"><dt>Catégorie</dt><dd>${esc(e.categorie || '—')}</dd><dt>Lieu</dt><dd>${esc(e.lieu || '—')}</dd>${d.ancetres.length ? `<dt>Fait partie de</dt><dd>${d.ancetres.map((a) => `<a href="#/e/${encodeURIComponent(a.code)}">${esc(a.code)} · ${esc(a.nom)}</a>`).join(' › ')}</dd>` : ''}<dt>Marque / modèle</dt><dd>${esc([e.marque, e.modele].filter(Boolean).join(' ') || '—')}</dd>
   <dt>N° de série</dt><dd>${esc(e.numero_serie || '—')}</dd><dt>Mise en service</dt><dd>${fmtDate(e.date_mise_service)}</dd><dt>Responsable</dt><dd>${esc(e.responsable || '—')}</dd><dt>Section</dt><dd>${esc(e.section || '—')}</dd>
   <dt>Achat</dt><dd>${e.prix_achat ? eur(e.prix_achat) + ' HT' : '—'}${e.date_achat ? ' · ' + fmtDate(e.date_achat) : ''}${e.fournisseur ? ' · ' + esc(e.fournisseur) : ''}</dd><dt>Garantie</dt><dd>${e.fin_garantie ? 'jusqu’au ' + fmtDate(e.fin_garantie) : '—'}</dd><dt>Contrat de maintenance</dt><dd>${esc([e.contrat, e.contrat_maintenance].filter(Boolean).join(' · ') || '—')}</dd><dt>Position GPS</dt><dd>${geoLink(e.lat, e.lon)}</dd><dt>Notes</dt><dd>${esc(e.notes || '—')}</dd></dl>
   <div class="qrbox" title="QR code de l'équipement">${qrSvg(e.code)}<span class="small">${esc(e.code)}</span></div>
   <div class="actions" style="justify-content:flex-start;margin:0 0 1rem"><button class="btn sec noprint" data-act="print">Imprimer / PDF</button>${can('eq.w') ? `<button class="btn sec" data-act="eq-edit" data-id="${e.id}">Modifier</button>` : ''}${can('pl.w') ? `<button class="btn sec" data-act="pl-new" data-eq="${e.id}">+ Plan préventif</button>` : ''}
   ${can('del') ? `<button class="btn dng" data-act="eq-del" data-id="${e.id}">Supprimer</button>` : ''}</div>
   ${d.sous_ensembles.length ? `<h3>Sous-ensembles et composants (${d.sous_ensembles.length})</h3>${table([{ label: 'Équipement', h: (r) => `<b>${esc(r.code)}</b> ${esc(r.nom)}${r.nb_sous ? ` <span class="small">(${r.nb_sous} sous-ensemble(s))</span>` : ''}` }, { label: 'Statut', h: (r) => badge('statutEq', r.statut) }], d.sous_ensembles, (r) => `data-act="eq-open" data-id="${r.id}"`)}` : ''}
   <h3>Compteurs${can('eq.w') ? ` <button class="btn sec sm noprint" data-act="cpt-new" data-eq="${e.id}">+ Compteur</button>` : ''}</h3>${cptTable(d.compteurs || [], e.id)}
   <h3 style="margin-top:1rem">Plans préventifs</h3>${table([{ label: 'Plan', h: (r) => `${esc(r.titre)}${r.reglementaire ? ' <span class="badge b-warn">Réglementaire</span>' : ''}` }, { label: 'Périodicité', h: planPer }, { label: 'Prochaine', h: planEch }, { label: 'Actif', h: (r) => (r.actif ? 'Oui' : 'Non') }], d.plans)}
   <h3 style="margin-top:1rem">Historique des interventions</h3>${table([{ label: '#', k: 'id' }, { label: 'Date', h: (r) => fmtDate(r.date_demande) }, { label: 'Titre', k: 'titre' }, { label: 'Type', h: (r) => esc(L.type[r.type]) }, { label: 'Statut', h: (r) => badge('statutIn', r.statut) }], d.interventions, (r) => `data-act="iv-open" data-id="${r.id}"`)}
   ${await docsBlock('equipement', e.id, can('eq.w') && !isAppPrenti())}`, true);
}
/* ---------- Import CSV d'équipements ---------- */
const IMP_COLS = [['code', 'Code'], ['nom', 'Nom'], ['domaine', 'Domaine'], ['categorie', 'Catégorie'], ['site', 'Site'], ['espace', 'Espace'], ['marque', 'Marque'], ['modele', 'Modèle'], ['numero_serie', 'N° de série'], ['date_mise_service', 'Mise en service'], ['statut', 'Statut'], ['criticite', 'Criticité'], ['notes', 'Notes'], ['date_achat', 'Date d’achat'], ['prix_achat', 'Prix d’achat'], ['fournisseur', 'Fournisseur'], ['fin_garantie', 'Fin de garantie'], ['contrat_maintenance', 'Contrat de maintenance']];
const IMP_SYN = { equipement: 'nom', designation: 'nom', libelle: 'nom', type: 'categorie', numero_de_serie: 'numero_serie', n_de_serie: 'numero_serie', no_de_serie: 'numero_serie', n_serie: 'numero_serie', serie: 'numero_serie', mise_en_service: 'date_mise_service', date_de_mise_en_service: 'date_mise_service', date_mise_en_service: 'date_mise_service', criticite: 'criticite', atelier: 'espace', local: 'espace', prix: 'prix_achat', prix_d_achat: 'prix_achat', prix_achat_ht: 'prix_achat', date_d_achat: 'date_achat', garantie: 'fin_garantie', fin_de_garantie: 'fin_garantie', contrat: 'contrat_maintenance', contrat_de_maintenance: 'contrat_maintenance', remarques: 'notes', commentaire: 'notes', commentaires: 'notes' };
const impKey = (h) => { const k = String(h || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); return IMP_COLS.some((c) => c[0] === k) ? k : (IMP_SYN[k] || null); };
/** Lecteur CSV (guillemets, séparateur ; , ou tabulation détecté sur la première ligne). */
function parseCsv(txt) {
  txt = txt.replace(/^﻿/, ''); const first = txt.split(/\r?\n/, 1)[0] || '';
  const sep = [';', '\t', ','].map((c) => [c, first.split(c).length]).sort((x, y) => y[1] - x[1])[0][0];
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) { if (ch === '"') { if (txt[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && txt[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; }
    else cur += ch;
  }
  row.push(cur); if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}
function eqImport() {
  S.imp = null;
  openModal(`${head('Importer des équipements (CSV)')}
   <p class="small">Fichier CSV (Excel : « Enregistrer sous → CSV UTF-8 »). Colonnes reconnues : ${IMP_COLS.map((c) => esc(c[1])).join(', ')}. Seul <b>Nom</b> est obligatoire ; <b>Domaine</b> aussi si votre périmètre est « tout ». Sans code, l'application en attribue un. Les sites, espaces et catégories inconnus sont créés si votre profil le permet. Maximum 500 lignes.</p>
   <div class="filters"><input type="file" id="impf" accept=".csv,.txt,text/csv" aria-label="Fichier CSV"><button class="btn sec sm" data-act="eq-import-tpl">Télécharger un modèle</button></div>
   <div class="actions"><button class="btn" data-act="eq-import-check">Vérifier le fichier</button></div><div id="impres"></div>`, true);
}
async function eqImportCheck() {
  const f = $('#impf').files[0]; if (!f) return toast('Choisissez un fichier CSV');
  const buf = await f.arrayBuffer(); let txt;
  try { txt = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { txt = new TextDecoder('windows-1252').decode(buf); }
  const t = parseCsv(txt); if (t.length < 2) return toast('Fichier vide ou sans ligne de données');
  const map = t[0].map(impKey); if (!map.includes('nom')) return toast('Colonne « Nom » introuvable sur la première ligne');
  const rows = t.slice(1).map((r) => { const o = {}; map.forEach((k, i) => { if (k && r[i] !== undefined && o[k] === undefined) o[k] = r[i].trim(); }); return o; });
  S.imp = rows; await eqImportSend(true);
}
async function eqImportSend(simuler) {
  const res = $('#impres'); res.innerHTML = '<p class="small">Analyse en cours…</p>';
  let r; try { r = await api('equipements/import', 'POST', { rows: S.imp, simuler }); } catch (e) { res.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const err = r.erreurs.length ? `<table class="tbl"><thead><tr><th>Ligne</th><th>Problème</th></tr></thead><tbody>${r.erreurs.slice(0, 100).map((x) => `<tr><td>${x.ligne}</td><td>${esc(x.message)}</td></tr>`).join('')}</tbody></table>${r.erreurs.length > 100 ? '<p class="small">… ' + (r.erreurs.length - 100) + ' autre(s) erreur(s) non affichée(s).</p>' : ''}` : '';
  if (simuler) res.innerHTML = `<p><b>${r.valides}</b> ligne(s) prête(s) à être importée(s) sur ${r.total}${r.erreurs.length ? ` · <b>${r.erreurs.length}</b> à corriger (elles seront ignorées)` : ''}.</p>${err}${r.valides ? '<div class="actions"><button class="btn" data-act="eq-import-run">Importer ' + r.valides + ' équipement(s)</button></div>' : ''}`;
  else { await loadRefs(); res.innerHTML = `<p><b>${r.crees}</b> équipement(s) créé(s)${r.erreurs.length ? `, ${r.erreurs.length} ignoré(s)` : ''}.</p>${err}<div class="actions"><button class="btn" data-act="close">Fermer</button></div>`; render(); }
}
function eqImportTpl() {
  const ex = ['', 'Fraiseuse 3 axes', 'Pédagogique', 'Usinage', 'Beauvais', 'Atelier usinage', 'Haas', 'VF-2', 'SN12345', '15/09/2022', 'En service', 'Haute', '', '10/09/2022', '28500', 'Fournisseur SA', '10/09/2024', ''];
  const cell = (x) => '"' + String(x).replace(/"/g, '""') + '"';
  const blob = new Blob(['﻿' + [IMP_COLS.map((c) => cell(c[1])).join(';'), ex.map(cell).join(';')].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'modele-import-equipements.csv'; a.click(); URL.revokeObjectURL(a.href);
}
async function eqForm(id) {
  const cur = id ? await api('equipements/' + id) : {};
  S.secOpts = (await api('sections').catch(() => [])).map((x) => [x.id, x.nom]);
  await loadFrn(); S.frnOpts = withCurrent(S.frnOpts, cur.fournisseur_id, cur.fournisseur); S.ctrOpts = withCurrent(S.ctrOpts, cur.contrat_id, cur.contrat);
  const lieu = S.lieux.find((l) => l.id === cur.lieu_id);
  const values = { ...cur, site_id: lieu ? (lieu.racine_id || lieu.id) : '', lieu_id: lieu && lieu.parent_id ? lieu.id : '' };
  const parents = (await eqOpts()).filter(([v]) => String(v) !== String(id));
  formModal({ title: id ? 'Modifier l’équipement' : 'Nouvel équipement', fields: eqFields(), values, extra: `<div class="geo"><div class="small">Vous êtes devant l’équipement ? Remplissez latitude et longitude avec votre position actuelle (le navigateur vous demandera l’autorisation).</div><div class="actions" style="justify-content:flex-start;margin:.35rem 0 0"><button type="button" class="btn sec sm" data-act="geo-get">Utiliser ma position</button><span id="geo-st" class="small" role="status"></span></div></div>`,
    onSubmit: async (d) => {
      let site = d.site_id;
      if (site === '__new') {
        if (!d.site_nouveau.trim()) throw new Error('Saisissez le nom du nouveau site');
        site = (await api('lieux', 'POST', { nom: d.site_nouveau.trim() })).id;
      }
      let lieuId = d.lieu_id;
      if (d.espace_nouveau.trim()) lieuId = (await api('lieux', 'POST', { nom: d.espace_nouveau.trim(), parent_id: lieuId || site })).id;
      else if (!lieuId) lieuId = site;
      const body = { ...d, lieu_id: lieuId }; delete body.site_id; delete body.site_nouveau; delete body.espace_nouveau;
      if (!body.fournisseur_id && !cur.fournisseur_id) delete body.fournisseur_id; // liste sans choix : on garde un éventuel texte historique
      if (id) await api('equipements/' + id, 'PUT', body); else await api('equipements', 'POST', body);
      await loadRefs(); closeModal(); toast('Enregistré'); render();
    } });
  const siteEl = $('#f_site_id'), espEl = $('#f_lieu_id'), newSite = $('#f_site_nouveau').closest('.field');
  const refresh = () => {
    const isNew = siteEl.value === '__new';
    newSite.classList.toggle('hidden', !isNew);
    const list = isNew ? [] : espaces(siteEl.value);
    const keep = espEl.value;
    espEl.innerHTML = `<option value="">— (directement dans le site)</option>${list.map((l) => `<option value="${l.id}">${esc(sousChemin(l))}</option>`).join('')}`;
    if (list.some((l) => String(l.id) === String(keep))) espEl.value = keep;
  };
  siteEl.addEventListener('change', refresh);
  const keepEsp = values.lieu_id; refresh(); if (keepEsp) espEl.value = String(keepEsp);
  const parEl = $('#f_parent_id'); parEl.innerHTML = `<option value="">— (équipement de premier niveau)</option>${parents.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}`; if (cur.parent_id) parEl.value = String(cur.parent_id);
}

/* ---------- Stocks ---------- */
const ST_COLS = [
  { label: 'Référence', k: 'reference' }, { label: 'Désignation', k: 'designation' }, { label: 'Type', h: (r) => esc(L.stockType[r.type]), t: (r) => L.stockType[r.type] },
  { label: 'Domaine', h: (r) => badge('domaine', r.domaine), t: (r) => L.domaine[r.domaine] },
  { label: 'Quantité', h: (r) => `<span class="badge ${r.alerte ? 'b-warn' : 'b-ok'}">${num(r.quantite)} ${esc(r.unite)}</span>`, t: (r) => r.quantite },
  { label: 'Seuil', h: (r) => num(r.seuil_alerte), t: (r) => r.seuil_alerte }, { label: 'Répartition par zone', h: (r) => esc(r.repartition || '—'), t: (r) => r.repartition || '' }, { label: 'Fournisseur', k: 'fournisseur' },
];
async function vStocks() {
  const f = F.st; const [rows, zones] = await Promise.all([api('stocks?' + qs(f)), api('zones').catch(() => [])]); S.zones = zones; S.csv.st = { cols: ST_COLS, rows, path: 'stocks?' + qs({ ...f, limit: 5000 }) };
  view(`<div class="pagehead"><h1>Stocks</h1>${can('st.w') ? '<button class="btn" data-act="st-new">+ Nouvel article</button>' : ''}<button class="btn sec" data-act="csv" data-n="st">Export CSV</button></div>
   <div class="filters">${seg('st', 'domaine', [['', 'Tous'], ['pedagogique', 'Pédagogique'], ['batiment', 'Bâtiment']])}${sel('st', 'type', L.stockType, 'Tous types')}
   ${sel('st', 'zone', zones.map((z) => [z.id, z.nom]), 'Toutes zones')}${sel('st', 'alerte', [['1', 'Sous le seuil']], 'Tous niveaux')}${search('st')}${count('stocks', rows.length, 'article(s)')}</div>
   ${table(ST_COLS, rows, (r) => `data-act="st-open" data-id="${r.id}"`)}${moreBtn('st', 'stocks', rows.length)}`);
}
function stFields(edit) {
  return [
    { k: 'designation', label: 'Désignation', req: true }, { k: 'reference', label: 'Référence', req: true },
    { k: 'type', label: 'Type', type: 'select', req: true, def: 'piece', options: entries(L.stockType) }, { k: 'domaine', label: 'Domaine', type: 'select', req: true, def: 'pedagogique', options: entries(L.domaine) },
    ...(edit ? [] : [{ k: 'quantite', label: 'Quantité initiale', type: 'number', req: true, def: 0 }, { k: 'zone_id', label: 'Zone de stockage', type: 'select', options: (S.zones || []).map((z) => [z.id, z.nom]), hint: 'Vide = « Non affecté ». Les mouvements et transferts se font ensuite depuis la fiche.' }]),
    { k: 'unite', label: 'Unité', req: true, def: 'u' },
    { k: 'seuil_alerte', label: "Seuil d'alerte (total)", type: 'number', def: 0, hint: '0 = pas d’alerte' }, { k: 'prix_unitaire', label: 'Prix unitaire (€ HT)', type: 'number', hint: 'Sert au calcul du coût des pièces dans les statistiques' }, { k: 'emplacement', label: 'Précision d’emplacement', hint: 'Facultatif : étagère, bac, tiroir…' },
    frnField(), { k: 'notes', label: 'Notes', type: 'textarea', full: true },
  ];
}
async function stOpen(id) {
  const [s, mv, nv] = await Promise.all([api('stocks/' + id), api(`stocks/${id}/mouvements`), api(`stocks/${id}/niveaux`)]);
  const zopt = (list) => list.map((z) => `<option value="${z.zone_id}">${esc(z.zone)}${Number(z.quantite) > 0 ? ` (${num(z.quantite)})` : ''}</option>`).join('');
  openModal(`${head(`${esc(s.designation)}`)}<div>${badge('domaine', s.domaine)} <span class="badge">${esc(L.stockType[s.type])}</span> <span class="badge ${s.alerte ? 'b-warn' : 'b-ok'}">${num(s.quantite)} ${esc(s.unite)}</span></div>
   <dl class="dl"><dt>Référence</dt><dd>${esc(s.reference)}</dd><dt>Seuil d'alerte</dt><dd>${num(s.seuil_alerte)}</dd><dt>Précision</dt><dd>${esc(s.emplacement || '—')}</dd><dt>Fournisseur</dt><dd>${esc(s.fournisseur || '—')}</dd><dt>Notes</dt><dd>${esc(s.notes || '—')}</dd></dl>
   <h3>Stock par zone</h3>${table([{ label: 'Zone', k: 'zone' }, { label: 'Quantité', h: (r) => `${num(r.quantite)} ${esc(s.unite)}` }], nv.filter((z) => Number(z.quantite) > 0))}
   ${can('st.w') ? `<div class="card" style="margin:1rem 0"><h3>Mouvement de stock</h3><div class="filters" style="margin:0"><select id="mz" aria-label="Zone">${zopt(nv)}</select><input id="mq" type="number" step="any" min="0" placeholder="Quantité" aria-label="Quantité" style="width:110px"><input id="mm" placeholder="Motif (facultatif)" aria-label="Motif" style="flex:1">
   <button class="btn sm" data-act="st-mv" data-id="${s.id}" data-sign="1">+ Entrée</button><button class="btn sec sm" data-act="st-mv" data-id="${s.id}" data-sign="-1">− Sortie</button></div></div>
   <div class="card" style="margin-bottom:1rem"><h3>Transfert entre zones</h3><div class="filters" style="margin:0"><select id="tde" aria-label="De">${zopt(nv.filter((z) => Number(z.quantite) > 0))}</select><span>→</span><select id="tvr" aria-label="Vers">${zopt(nv)}</select><input id="tq" type="number" step="any" min="0" placeholder="Quantité" aria-label="Quantité" style="width:110px"><button class="btn sec sm" data-act="st-tr" data-id="${s.id}">Transférer</button></div></div>
   <div class="actions" style="justify-content:flex-start;margin:0 0 1rem"><button class="btn sec" data-act="st-edit" data-id="${s.id}">Modifier la fiche</button>${can('del') ? `<button class="btn dng" data-act="st-del" data-id="${s.id}">Supprimer</button>` : ''}</div>` : ''}
   <h3>Derniers mouvements</h3>${table([{ label: 'Date', h: (r) => fmtDT(r.created_at) }, { label: 'Quantité', h: (r) => `${r.delta > 0 ? '+' : ''}${num(r.delta)}` }, { label: 'Motif', k: 'motif' }, { label: 'Par', k: 'utilisateur' }], mv)}`, true);
}
async function stForm(id) {
  if (!S.zones) S.zones = await api('zones').catch(() => []);
  const cur = id ? await api('stocks/' + id) : {};
  await loadFrn(); S.frnOpts = withCurrent(S.frnOpts, cur.fournisseur_id, cur.fournisseur);
  formModal({ title: id ? 'Modifier l’article' : 'Nouvel article', fields: stFields(!!id), values: cur, note: id ? 'Les quantités se modifient par mouvement ou transfert depuis la fiche de l’article.' : '',
    onSubmit: async (d) => { if (!d.fournisseur_id && !cur.fournisseur_id) delete d.fournisseur_id; if (id) await api('stocks/' + id, 'PUT', d); else await api('stocks', 'POST', d); closeModal(); toast('Enregistré'); render(); } });
}

/* ---------- Interventions ---------- */
const IV_COLS = [
  { label: '#', k: 'id' }, { label: 'Date', h: (r) => fmtDate(r.date_demande), t: (r) => r.date_demande },
  { label: 'Intervention', h: (r) => `<b>${esc(r.titre)}</b><div class="small">${esc(r.equipement_code ? `${r.equipement_code} · ${r.equipement_nom}` : 'Sans équipement')}</div>`, t: (r) => r.titre },
  { label: 'Type', h: (r) => esc(L.type[r.type]), t: (r) => L.type[r.type] }, { label: 'Priorité', h: (r) => badge('priorite', r.priorite), t: (r) => L.priorite[r.priorite] },
  { label: 'Statut', h: (r) => badge('statutIn', r.statut) + (r.en_retard ? ' <span class="badge b-warn">En retard</span>' : ''), t: (r) => L.statutIn[r.statut] },
  { label: 'Assigné à', k: 'assigne' }, { label: 'Prévue le', h: (r) => fmtDate(r.date_prevue), t: (r) => r.date_prevue },
];
async function vInterventions() {
  const f = { ...F.iv }; const p = { ...f };
  if (f.statut === 'ouvertes') { p.statut = ''; p.ouvertes = '1'; } else if (f.statut === 'toutes') p.statut = '';
  const rows = await api('interventions?' + qs(p)); S.csv.iv = { cols: IV_COLS, rows, path: 'interventions?' + qs({ ...p, limit: 5000 }) };
  view(`<div class="pagehead"><h1>Interventions</h1>${can('iv.w') || can('iv.c') ? `<button class="btn" data-act="iv-new">${can('iv.w') ? '+ Nouvelle intervention' : '+ Nouvelle demande'}</button>` : ''}<button class="btn sec" data-act="csv" data-n="iv">Export CSV</button></div>
   <div class="filters">${seg('iv', 'domaine', [['', 'Tous'], ['pedagogique', 'Pédagogique'], ['batiment', 'Bâtiment']])}
   ${sel('iv', 'statut', [['ouvertes', 'Ouvertes'], ['toutes', 'Toutes'], ...entries(L.statutIn)], 'Statut').replace('<option value="">Statut</option>', '')}
   ${sel('iv', 'type', L.type, 'Tous types')}${sel('iv', 'priorite', L.priorite, 'Toutes priorités')}${sel('iv', 'mine', [['1', 'Mes interventions']], 'Toutes')}${search('iv')}${count('interventions', rows.length, 'résultat(s)')}</div>
   ${table(IV_COLS, rows, (r) => `data-act="iv-open" data-id="${r.id}"`)}${moreBtn('iv', 'interventions', rows.length)}`);
}

/* ---------- Position GPS et signature ---------- */
// La position n'est JAMAIS demandée automatiquement : seulement sur clic du bouton (le navigateur demande alors l'accord de l'utilisateur).
const GEO = { lat: null, lon: null, precision: null };
const osmUrl = (lat, lon) => `https://www.openstreetmap.org/?mlat=${encodeURIComponent(lat)}&mlon=${encodeURIComponent(lon)}#map=18/${encodeURIComponent(lat)}/${encodeURIComponent(lon)}`;
const geoLink = (lat, lon, prec) => (lat === null || lat === undefined || lon === null || lon === undefined ? '—' : `${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}${prec ? ` (± ${prec} m)` : ''} · <a href="${osmUrl(lat, lon)}" target="_blank" rel="noopener noreferrer">Voir sur la carte<span class="sr"> (s’ouvre dans un nouvel onglet)</span></a>`);
function geoLocate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('La géolocalisation n’est pas disponible sur cet appareil'));
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, precision: Math.round(p.coords.accuracy || 0) }), (e) => reject(new Error(e.code === 1 ? 'Position refusée : autorisez la localisation pour ce site dans votre navigateur' : e.code === 3 ? 'La position n’a pas pu être obtenue à temps, réessayez' : 'Position indisponible')), { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  });
}
const geoBlock = () => `<div class="geo"><div class="small">Position GPS (facultatif) : enregistrée uniquement si vous cliquez sur le bouton, pour retrouver l’endroit de la panne.</div>
  <div class="actions" style="justify-content:flex-start;margin:.35rem 0 0"><button type="button" class="btn sec sm" data-act="geo-get">Utiliser ma position</button><button type="button" class="btn sec sm" data-act="geo-clear" id="geo-clear" hidden>Retirer la position</button><span id="geo-st" class="small" role="status"></span></div></div>`;
const geoShow = () => { const st = $('#geo-st'); if (!st) return; st.textContent = GEO.lat === null ? '' : `Position enregistrée (${GEO.lat.toFixed(5)}, ${GEO.lon.toFixed(5)}${GEO.precision ? `, précision ± ${GEO.precision} m` : ''})`; const c = $('#geo-clear'); if (c) c.hidden = GEO.lat === null; };
const geoBody = () => (GEO.lat === null ? { lat: '', lon: '', precision_m: '' } : { lat: GEO.lat, lon: GEO.lon, precision_m: GEO.precision });
/* Signature : dessin au doigt/souris/stylet, ou le nom saisi (alternative accessible au clavier). */
const sigBlock = (nom) => `<div class="sigpad"><div class="small" id="sg-help">Signature du demandeur (facultatif) : dessinez dans le cadre, ou utilisez le bouton « Signer avec mon nom » (accessible au clavier).</div>
  <div class="field" style="margin:.4rem 0"><label for="sg-nom">Nom du signataire</label><input id="sg-nom" value="${esc(nom)}" autocomplete="name"></div>
  <canvas id="sg-cv" width="600" height="200" role="img" aria-label="Zone de signature" aria-describedby="sg-help"></canvas>
  <div class="actions" style="justify-content:flex-start;margin:.35rem 0 0"><button type="button" class="btn sec sm" data-act="sig-name">Signer avec mon nom</button><button type="button" class="btn sec sm" data-act="sig-clear">Effacer la signature</button><span id="sg-st" class="small" role="status"></span></div></div>`;
const SIG = { drawn: false };
function sigInit() {
  const cv = $('#sg-cv'); if (!cv) return; SIG.drawn = false;
  const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#012A3C';
  let down = false;
  const pt = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  cv.addEventListener('pointerdown', (e) => { down = true; cv.setPointerCapture(e.pointerId); const [x, y] = pt(e); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 0.1, y + 0.1); ctx.stroke(); SIG.drawn = true; sigShow(); e.preventDefault(); });
  cv.addEventListener('pointermove', (e) => { if (!down) return; const [x, y] = pt(e); ctx.lineTo(x, y); ctx.stroke(); });
  const up = () => { down = false; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}
const sigShow = () => { const st = $('#sg-st'); if (st) st.textContent = SIG.drawn ? 'Signature saisie' : ''; };
function sigClear() { const cv = $('#sg-cv'); if (!cv) return; const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); SIG.drawn = false; sigShow(); }
function sigFromName() {
  const nom = ($('#sg-nom') || {}).value.trim(); if (!nom) throw new Error('Saisissez d’abord le nom du signataire');
  sigClear(); const cv = $('#sg-cv'), c = cv.getContext('2d'); c.fillStyle = '#012A3C'; let size = 64; c.font = `italic ${size}px "Segoe Script","Brush Script MT",cursive`;
  while (c.measureText(nom).width > cv.width - 40 && size > 20) { size -= 4; c.font = `italic ${size}px "Segoe Script","Brush Script MT",cursive`; }
  c.textBaseline = 'middle'; c.fillText(nom, 20, cv.height / 2); SIG.drawn = true; sigShow();
}
const sigData = () => (SIG.drawn && $('#sg-cv') ? $('#sg-cv').toDataURL('image/png') : null);
async function sigSend(id) {
  const nom = ($('#sg-nom') || {}).value.trim(), image = sigData(); if (!image) return false;
  if (!nom) throw new Error('Indiquez le nom du signataire');
  await api(`interventions/${id}/signature`, 'POST', { signataire: nom, image }); return true;
}
async function ivForm(id, eqId) {
  const [eqs, cur] = await Promise.all([eqOpts(), id ? api('interventions/' + id) : Promise.resolve({ equipement_id: eqId || '' })]);
  const base = [{ k: 'titre', label: 'Titre', req: true, full: true }, { k: 'equipement_id', label: 'Équipement concerné', type: 'select', options: eqs, full: true },
    { k: 'priorite', label: 'Priorité', type: 'select', req: true, def: 'normale', options: entries(L.priorite) }];
  const pil = can('iv.w') ? [{ k: 'type', label: 'Type', type: 'select', req: true, def: 'curatif', options: entries(L.type) }, { k: 'statut', label: 'Statut', type: 'select', req: true, def: 'planifiee', options: entries(L.statutIn) },
    { k: 'assigne_id', label: 'Assigné à', type: 'select', options: userOpts() }, { k: 'date_prevue', label: 'Date prévue', type: 'date' }, { k: 'duree_heures', label: 'Durée (heures)', type: 'number' },
    { k: 'heures_apprenants', label: 'Dont heures apprenants', type: 'number', hint: 'Temps passé par des apprentis sur cette intervention' }] : [];
  const mods = can('iv.w') && !id ? await api('modeles').catch(() => []) : [];
  S.mods = mods;
  const modField = mods.length ? [{ k: '_modele', label: 'Partir d’un modèle', type: 'select', options: mods.map((m) => [m.id, m.titre]), full: true }] : [];
  if (cur.checklist) cur.checklist = cur.checklist.map((x) => x.t).join('\n');
  formModal({ title: id ? `Modifier l’intervention #${id}` : can('iv.w') ? 'Nouvelle intervention' : 'Nouvelle demande d’intervention',
    fields: [...modField, ...base, ...pil, { k: 'description', label: 'Description', type: 'textarea', full: true }, ...(can('iv.w') ? [{ k: 'checklist', label: 'Check-list (une étape par ligne)', type: 'textarea', full: true }] : [])], values: cur,
    extra: geoBlock() + (!id && !isAppPrenti() ? sigBlock(`${S.user.prenom || ''} ${S.user.nom || ''}`.trim()) : ''),
    ready: () => { Object.assign(GEO, cur.lat !== null && cur.lat !== undefined ? { lat: Number(cur.lat), lon: Number(cur.lon), precision: cur.precision_m || null } : { lat: null, lon: null, precision: null }); geoShow(); sigInit(); },
    onSubmit: async (d) => {
      delete d._modele;
      if (can('iv.w')) { const old = (id && ivCkOld[id]) || []; d.checklist = String(d.checklist || '').split('\n').map((t) => t.trim()).filter(Boolean).map((t) => ({ t, ok: !!(old.find((o) => o.t === t) || {}).ok })); }
      Object.assign(d, geoBody());
      let sig = false;
      if (id) await api('interventions/' + id, 'PUT', d);
      else { const created = await api('interventions', 'POST', d); if (created && created.id) { try { sig = await sigSend(created.id); } catch (e) { toast('Demande enregistrée, mais la signature a échoué : ' + e.message); } } }
      closeModal(); toast(id ? 'Enregistré' : sig ? 'Demande enregistrée et signée' : 'Demande enregistrée'); render(); } });
  if (id && cur) ivCkOld[id] = (await api('interventions/' + id).catch(() => ({}))).checklist || [];
  const ms = $('#f_modele') || $('#f__modele');
  if (ms) ms.addEventListener('change', () => { const m = S.mods.find((x) => String(x.id) === ms.value); if (!m) return; const set = (k, v) => { const el = $('#f_' + k); if (el && v !== null && v !== undefined) el.value = v; };
    set('titre', m.titre); set('description', m.description || ''); set('type', m.type); set('priorite', m.priorite); set('checklist', (m.checklist || []).map((x) => x.t).join('\n')); });
}
const ivCkOld = {};
const NEXT = { demandee: [['en_cours', 'Démarrer'], ['attente_pieces', 'Attente de pièces'], ['annulee', 'Annuler']], planifiee: [['en_cours', 'Démarrer'], ['attente_pieces', 'Attente de pièces'], ['terminee', 'Terminer'], ['annulee', 'Annuler']], en_cours: [['attente_pieces', 'Attente de pièces'], ['terminee', 'Terminer'], ['annulee', 'Annuler']], attente_pieces: [['en_cours', 'Reprendre'], ['terminee', 'Terminer'], ['annulee', 'Annuler']], terminee: [['en_cours', 'Rouvrir']], annulee: [['demandee', 'Rouvrir']] };
const chronoKey = (id) => 'marcel_chrono_' + id;
let chronoTick = null;
function ivTemps(i) {
  const t0 = Number(store.get(chronoKey(i.id)) || 0);
  return `<h3>Temps passé et coûts</h3><div class="timebox"><div class="chrono">${t0 ? `<span class="rec">●</span> Chrono en cours : <b id="chrono-t">${fmtElapsed(Date.now() - t0)}</b> <button class="btn sm" data-act="iv-chrono-stop" data-id="${i.id}">■ Arrêter et ajouter</button> <button class="btn sec sm" data-act="iv-chrono-cancel" data-id="${i.id}">Annuler</button>` : `<button class="btn sec sm" data-act="iv-chrono-start" data-id="${i.id}">▶ Démarrer le chrono</button>`}</div>
   <div class="filters"><label class="small">Heures passées <input id="tx-h" type="number" step="0.05" min="0" value="${i.duree_heures ?? ''}" style="width:90px"></label><label class="small">Sous-traitance (€ HT) <input id="tx-e" type="number" step="0.01" min="0" value="${i.cout_externe ?? ''}" style="width:110px"></label><label class="small">Prestataire <input id="tx-p" value="${esc(i.prestataire || '')}" list="tx-frn" style="width:170px"><datalist id="tx-frn">${(S.frnOpts || []).map((o) => `<option value="${esc(o[1])}">`).join('')}</datalist></label><button class="btn sm" data-act="iv-temps" data-id="${i.id}">Enregistrer</button></div></div>`;
}
const fmtElapsed = (ms) => { const m = Math.floor(ms / 60000); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; };
async function ivOpen(id) {
  const d = await api(`interventions/${id}/detail`); const i = d.intervention;
  const wr = can('iv.w'); const own = can('iv.own') && i.assigne_id === S.user.id;
  const stocks = wr ? await api('stocks') : []; if (wr && !S.zones) S.zones = await api('zones').catch(() => []);
  openModal(`${head(`#${i.id} · ${esc(i.titre)}`)}
   <div>${badge('statutIn', i.statut)} ${badge('priorite', i.priorite)} <span class="badge">${esc(L.type[i.type])}</span> ${i.domaine ? badge('domaine', i.domaine) : ''} ${i.en_retard ? '<span class="badge b-warn">En retard</span>' : ''}</div>
   <dl class="dl"><dt>Équipement</dt><dd>${esc(i.equipement_code ? `${i.equipement_code} · ${i.equipement_nom}` : '—')}</dd><dt>Demandeur</dt><dd>${esc(i.demandeur || '—')} · ${fmtDate(i.date_demande)}</dd>
   <dt>Assigné à</dt><dd>${esc(i.assigne || '—')}</dd><dt>Date prévue</dt><dd>${fmtDate(i.date_prevue)}${i.report_nb > 0 ? ` <span class="badge b-warn">Reportée ${i.report_nb} fois</span> <span class="small">(initialement le ${fmtDate(i.date_prevue_initiale)})</span>` : ''}</dd><dt>Clôture</dt><dd>${i.date_cloture ? fmtDT(i.date_cloture) : '—'}${i.duree_heures ? ` · ${num(i.duree_heures)} h` : ''}</dd>
   <dt>Position GPS</dt><dd>${geoLink(i.lat, i.lon, i.precision_m)}</dd><dt>Description</dt><dd>${esc(i.description || '—')}</dd>${i.commentaire_cloture ? `<dt>Compte rendu</dt><dd>${esc(i.commentaire_cloture)}</dd>` : ''}</dl>
   ${i.statut === 'annulee' && i.refus_motif ? `<div class="sbbanner" role="note"><b>Demande refusée :</b> ${esc(i.refus_motif)}</div>` : ''}
   ${i.statut === 'demandee' && i.complement_demande ? `<div class="sbbanner" role="note"><b>Complément demandé au demandeur :</b> ${esc(i.complement_demande)}${wr || i.demandeur_id === S.user.id ? ` <button class="btn sm" data-act="iv-repondre" data-id="${i.id}">Répondre</button>` : ''}</div>` : ''}
   ${i.statut === 'demandee' && wr && !isAppPrenti() ? `<div class="actions noprint" style="justify-content:flex-start;margin:0 0 .5rem"><button class="btn" data-act="iv-accepter" data-id="${i.id}">Accepter et planifier</button><button class="btn sec" data-act="iv-complement" data-id="${i.id}">Demander un complément</button><button class="btn dng" data-act="iv-refuser" data-id="${i.id}">Refuser</button></div>` : ''}
   ${wr || own ? `<div class="actions" style="justify-content:flex-start;margin:0 0 1rem">${NEXT[i.statut].map(([s, l]) => `<button class="btn ${s === 'annulee' ? 'dng' : ''}" data-act="iv-status" data-id="${i.id}" data-s="${s}">${l}</button>`).join('')}<button class="btn sec noprint" data-act="print">Imprimer / PDF</button>${i.statut === 'attente_pieces' && achatsOk() && can('ach') ? `<button class="btn sec" data-act="iv-da" data-id="${i.id}" data-t="${esc(i.titre)}">Créer une demande d’achat</button>` : ''}${wr ? `<button class="btn sec" data-act="iv-edit" data-id="${i.id}">Modifier</button>` : ''}${can('del') ? `<button class="btn dng" data-act="iv-del" data-id="${i.id}">Supprimer</button>` : ''}</div>` : ''}
   <h3>Signature du demandeur</h3>${d.signature ? `<figure class="sigfig"><img src="${d.signature.image}" alt="Signature de ${esc(d.signature.signataire)}" width="300" height="100"><figcaption class="small">${esc(d.signature.signataire)} · signé le ${fmtDT(d.signature.created_at)}</figcaption></figure>` : `<p class="small">Non signée.</p>${!isAppPrenti() && (wr || i.demandeur_id === S.user.id) ? `<button class="btn sec sm noprint" data-act="iv-sign" data-id="${i.id}">Signer</button>` : ''}`}
   ${Array.isArray(i.checklist) && i.checklist.length ? `<h3>Check-list <span class="small" id="ckp">${i.checklist.filter((x) => x.ok).length}/${i.checklist.length}</span></h3><ul class="cklist">${i.checklist.map((x, k) => `<li><label><input type="checkbox" data-ivck="${i.id}" data-k="${k}" ${x.ok ? 'checked' : ''} ${wr || own ? '' : 'disabled'}> <span>${esc(x.t)}</span></label></li>`).join('')}</ul>` : ''}
   ${wr || own ? ivTemps(i) : (i.duree_heures || i.cout_externe ? `<p class="small">Temps passé : ${num(i.duree_heures || 0)} h${i.cout_externe ? ' · sous-traitance ' + eur(i.cout_externe) : ''}</p>` : '')}
   <h3>Pièces et matières consommées</h3>${table([{ label: 'Référence', k: 'reference' }, { label: 'Désignation', k: 'designation' }, { label: 'Quantité', h: (r) => `${num(-r.delta)} ${esc(r.unite)}` }], d.pieces)}
   ${wr ? `<div class="filters" style="margin-top:.5rem"><select id="ps" aria-label="Article">${stocks.map((s) => `<option value="${s.id}">${esc(s.designation)} (${num(s.quantite)} ${esc(s.unite)})</option>`).join('')}</select><input id="pq" type="number" min="0" step="any" placeholder="Quantité" aria-label="Quantité" style="width:110px"><select id="pz" aria-label="Zone"><option value="">Zone : automatique</option>${(S.zones || []).map((z) => `<option value="${z.id}">${esc(z.nom)}</option>`).join('')}</select><button class="btn sm" data-act="iv-piece" data-id="${i.id}">Consommer</button></div>` : ''}
   <h3 style="margin-top:1rem">Suivi</h3>${d.commentaires.map((c) => `<div class="comment"><div class="small">${esc(c.auteur || 'Automatique')} · ${fmtDT(c.created_at)}</div>${esc(c.texte)}</div>`).join('') || '<p class="small">Aucun commentaire.</p>'}
   ${wr || own || (can('iv.c') && i.demandeur_id === S.user.id) ? `<div class="filters" style="margin-top:.5rem"><input id="cm" placeholder="Ajouter un commentaire…" style="flex:1" aria-label="Commentaire"><button class="btn sm" data-act="iv-comment" data-id="${i.id}">Envoyer</button></div>` : ''}
   ${await docsBlock('intervention', i.id, (wr || own || (can('iv.c') && i.demandeur_id === S.user.id)) && !isAppPrenti())}`, true);
  clearInterval(chronoTick); const ct = $('#chrono-t'); if (ct) { const t0 = Number(store.get(chronoKey(i.id)) || 0); chronoTick = setInterval(() => { const el = $('#chrono-t'); if (!el) return clearInterval(chronoTick); el.textContent = fmtElapsed(Date.now() - t0); }, 15000); }
}

/* ---------- Préventif ---------- */
const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
async function vPreventif() {
  const { vue, ...fq } = F.pl; const cal = vue === 'cal'; const cpt = vue === 'cpt';
  const rows = cpt ? [] : await api('plans?' + qs(fq));
  const cols = [{ label: 'Plan', h: (r) => `<b>${esc(r.titre)}</b>${r.reglementaire ? ` <span class="badge b-warn">Réglementaire${r.organisme ? ' · ' + esc(r.organisme) : ''}</span>` : ''}${Array.isArray(r.checklist) && r.checklist.length ? ` <span class="small">☑ ${r.checklist.length} étapes</span>` : ''}<div class="small">${esc(r.description || '')}</div>` }, { label: 'Équipement', h: (r) => `${esc(r.equipement_code)} · ${esc(r.equipement_nom)}` },
    { label: 'Déclenchement', h: planPer }, { label: 'Prochaine échéance', h: planEch },
    { label: 'Assigné à', k: 'assigne' }, { label: 'Actif', h: (r) => (r.actif ? 'Oui' : 'Non') },
    ...(can('pl.w') ? [{ label: '', h: (r) => `<button class="btn sm" data-act="pl-gen" data-id="${r.id}" ${r.actif ? '' : 'disabled'}>Générer</button> <button class="btn sec sm" data-act="pl-edit" data-id="${r.id}">Modifier</button>${can('pl.w') ? ` <button class="btn dng sm" data-act="pl-del" data-id="${r.id}">Suppr.</button>` : ''}` }] : [])];
  const head = `<div class="pagehead"><h1>Maintenance préventive</h1>${can('eq.w') ? '<button class="btn sec" data-act="cpt-new">+ Nouveau compteur</button>' : ''}${can('pl.w') ? '<button class="btn sec" data-act="pl-gen-all">Générer les échéances dues</button><button class="btn" data-act="pl-new">+ Nouveau plan</button>' : ''}</div>
   <div class="filters">${seg('pl', 'vue', [['', 'Liste'], ['cal', 'Calendrier'], ['cpt', 'Compteurs']])}${seg('pl', 'domaine', [['', 'Tous'], ['pedagogique', 'Pédagogique'], ['batiment', 'Bâtiment']])}${cpt ? '' : seg('pl', 'reglementaire', [['', 'Tous les plans'], ['true', 'Contrôles réglementaires']])}${search('pl')}</div>`;
  if (cpt) { const ks = await api('compteurs?' + qs({ domaine: F.pl.domaine, q: F.pl.q })); view(head + cptTable(ks, null)); return; }
  if (!cal) { view(head + table(cols, rows)); return; }
  const ivs = (await api('interventions?ouvertes=1').catch(() => [])).filter((i) => i.type === 'preventif' && i.date_prevue && (!F.pl.domaine || i.domaine === F.pl.domaine));
  const now = new Date(); if (!S.cal) S.cal = { y: now.getFullYear(), m: now.getMonth() };
  const first = new Date(S.cal.y, S.cal.m, 1); const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, k) => { const d = new Date(start); d.setDate(start.getDate() + k); return d; });
  const from = ymd(days[0]), to = ymd(days[41]), today = ymd(now);
  const ev = {}; const add = (date, e) => { (ev[date] = ev[date] || []).push(e); };
  for (const p of rows.filter((r) => r.actif && r.prochaine_date && r.periodicite_jours)) {
    const per = Math.max(1, Number(p.periodicite_jours) || 1); const d0 = new Date(dval(p.prochaine_date) + 'T12:00:00');
    for (let k = 0, d = new Date(d0); k < 400 && ymd(d) <= to; k++, d.setDate(d.getDate() + per)) {
      const y = ymd(d); if (y < from) continue;
      add(y, { kind: 'plan', id: p.id, titre: p.titre, eq: p.equipement_code, nom: p.equipement_nom, assigne: p.assigne, cls: k === 0 ? (y < today ? 'late' : y === today ? 'now' : 'next') : 'proj', label: k === 0 ? (y < today ? 'En retard' : 'Échéance') : 'Prévu' });
    }
  }
  for (const i of ivs) { const y = dval(i.date_prevue); if (y >= from && y <= to) add(y, { kind: 'iv', id: i.id, titre: i.titre, eq: i.equipement_code, nom: i.equipement_nom, assigne: i.assigne, cls: y < today ? 'late' : y === today ? 'now' : 'next', label: 'Intervention ' + (L.statutIn[i.statut] || '').toLowerCase() }); }
  S.calEv = ev;
  const chip = (e) => `<button type="button" class="chip ${e.cls}" data-act="cal-open" data-kind="${e.kind}" data-id="${e.id}" title="${esc(e.eq + ' · ' + e.titre + ' — ' + e.label)}"><b>${esc(e.eq)}</b> ${esc(e.titre)}</button>`;
  const cell = (d) => { const y = ymd(d), list = ev[y] || []; const out = d.getMonth() !== S.cal.m;
    return `<div class="day ${out ? 'out' : ''} ${y === today ? 'today' : ''}" data-act="cal-day" data-date="${y}" tabindex="0" role="group" aria-label="${y.split('-').reverse().join('/')}${list.length ? ` : ${list.length} échéance(s)` : ''}"><div class="dn">${d.getDate()}${list.length ? `<span class="n ${list.some((e) => e.cls === 'late') ? 'late' : ''}">${list.length}</span>` : ''}</div>${list.slice(0, 3).map(chip).join('')}${list.length > 3 ? `<div class="more">+ ${list.length - 3} autre(s)</div>` : ''}</div>`; };
  view(head + `<div class="calhead"><button class="btn sec sm" data-act="cal-nav" data-d="-1" aria-label="Mois précédent">‹</button><h2>${MOIS[S.cal.m]} ${S.cal.y}</h2><button class="btn sec sm" data-act="cal-nav" data-d="1" aria-label="Mois suivant">›</button><button class="btn sec sm" data-act="cal-nav" data-d="0">Aujourd’hui</button>
    <span class="legend"><i class="chip late">En retard</i><i class="chip now">Aujourd’hui</i><i class="chip next">À venir</i><i class="chip proj">Prévision</i></span></div>
   <div class="cal"><div class="dow">${['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'].map((x) => `<div>${x}</div>`).join('')}</div><div class="grid7">${days.map(cell).join('')}</div></div>`);
}
function calDay(date) {
  const list = (S.calEv || {})[date] || [];
  const dt = new Date(date + 'T12:00:00');
  openModal(`${head(dt.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}
   ${list.length ? table([{ label: 'Équipement', h: (e) => `${esc(e.eq)} · ${esc(e.nom)}` }, { label: 'Opération', h: (e) => `<b>${esc(e.titre)}</b>` }, { label: 'État', h: (e) => `<span class="chip ${e.cls}">${esc(e.label)}</span>` }, { label: 'Assigné à', h: (e) => esc(e.assigne || '—') }], list, (e) => `data-act="cal-open" data-kind="${e.kind}" data-id="${e.id}"`) : '<p class="small">Rien de prévu ce jour.</p>'}
   <div class="actions">${can('pl.w') ? `<button class="btn sec" data-act="pl-new" data-date="${date}">+ Plan à cette date</button>` : ''}<button class="btn" data-act="close">Fermer</button></div>`, true);
}
async function plForm(id, eqId, date) {
  const [eqs, cur] = await Promise.all([eqOpts(), id ? api('plans/' + id) : Promise.resolve({ equipement_id: eqId || '', actif: true, prochaine_date: date || '' })]);
  if (Array.isArray(cur.checklist)) cur.checklist = cur.checklist.map((x) => x.t).join('\n');
  const ks = (await api('compteurs?actif=true').catch(() => [])).map((k) => [k.id, `${k.equipement_code} · ${k.nom} (${k.unite}) — actuel ${num(k.valeur)}`]);
  formModal({ title: id ? 'Modifier le plan' : 'Nouveau plan préventif', values: cur, note: 'Déclenchement : au calendrier (périodicité en jours), sur un compteur (tous les N heures, cycles…), ou les deux — le premier atteint crée l’intervention, puis les deux échéances repartent.', fields: [
    { k: 'titre', label: 'Intitulé', req: true, full: true }, { k: 'equipement_id', label: 'Équipement', type: 'select', req: true, options: eqs, full: true },
    { k: 'periodicite_jours', label: 'Périodicité (jours)', type: 'number', hint: 'Vide si le plan ne dépend que d’un compteur' }, { k: 'prochaine_date', label: 'Prochaine échéance', type: 'date' },
    { k: 'compteur_id', label: 'Compteur', type: 'select', options: ks, full: true, hint: 'Le compteur doit appartenir au même équipement (créez-le depuis la fiche équipement)' },
    { k: 'seuil_compteur', label: 'Tous les (unité du compteur)', type: 'number', hint: 'Ex. 500 pour une vidange toutes les 500 h' }, { k: 'prochain_compteur', label: 'Prochaine échéance du compteur', type: 'number', hint: 'Vide = valeur actuelle + seuil' },
    { k: 'assigne_id', label: 'Assigné à', type: 'select', options: userOpts() }, { k: 'actif', label: 'Plan actif', type: 'checkbox' },
    { k: 'reglementaire', label: 'Contrôle réglementaire (vérification périodique obligatoire)', type: 'checkbox', full: true }, { k: 'organisme', label: 'Organisme de contrôle', hint: 'APAVE, Socotec, Bureau Veritas, interne…' },
    { k: 'description', label: 'Gamme / consignes', type: 'textarea', full: true }, { k: 'checklist', label: 'Check-list (une étape par ligne)', type: 'textarea', full: true, hint: 'Copiée dans chaque intervention générée ; le technicien coche au fur et à mesure' }],
  onSubmit: async (d) => { d.checklist = String(d.checklist || '').split('\n').map((t) => t.trim()).filter(Boolean); if (id) await api('plans/' + id, 'PUT', d); else await api('plans', 'POST', d); closeModal(); toast('Enregistré'); render(); } });
}

/* ---------- Coûts & budgets ---------- */
const COUT_DIMS = [['par_site', 'Site'], ['par_espace', 'Espace'], ['par_section', 'Section'], ['par_categorie', 'Thématique (catégorie)'], ['par_domaine', 'Domaine'], ['par_type', 'Type d’intervention']];
function costChart(rows) {
  const W = 760, H = 230, pl = 52, pb = 26, pt = 10, bw = (W - pl) / rows.length;
  const max = Math.max(100, ...rows.map((r) => r.total)); const sy = (H - pb - pt) / max;
  const ticks = [0, 0.5, 1].map((f) => Math.round(max * f));
  const cols = { pieces: '#0EA3DD', mo: '#015B7D', ext: '#F2A900' };
  const alt = 'Coûts par mois. ' + rows.map((r, i) => `${MOIS[i]} : ${eur(r.total)} (pièces ${eur(r.pieces)}, main-d’œuvre ${eur(r.mo)}, sous-traitance ${eur(r.ext)})`).join(' ; ');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(alt)}">${ticks.map((t) => `<line x1="${pl}" x2="${W}" y1="${H - pb - t * sy}" y2="${H - pb - t * sy}" stroke="#e1e8ed"/><text x="${pl - 6}" y="${H - pb - t * sy + 4}" text-anchor="end" font-size="11" fill="#4A4A49">${eur(t)}</text>`).join('')}
   ${rows.map((r, i) => { let y = H - pb; const x = pl + i * bw + bw * 0.18, w = bw * 0.64; const seg = (v, c, n) => { if (!v) return ''; y -= v * sy; return `<rect x="${x}" y="${y}" width="${w}" height="${v * sy}" fill="${c}" rx="2"><title>${MOIS[i]} · ${n} : ${eur(v)}</title></rect>`; };
     return `${seg(r.pieces, cols.pieces, 'Pièces')}${seg(r.mo, cols.mo, 'Main-d’œuvre')}${seg(r.ext, cols.ext, 'Sous-traitance')}<text x="${x + w / 2}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#4A4A49">${MOIS[i].slice(0, 3)}.</text>`; }).join('')}</svg>`;
}
async function vCouts() {
  if (!S.coutDim) S.coutDim = 'par_site';
  const d = await api('couts' + (S.coutAn ? '?annee=' + S.coutAn : ''));
  S.coutAn = String(d.annee); S.coutData = d;
  const t = d.total, adm = d.peut_regler; const dim = d[S.coutDim] || [];
  const max = Math.max(1, ...dim.map((x) => x.total));
  const kpi = (v, l, cls = '') => `<div class="kpi ${cls}"><b>${v}</b><span>${esc(l)}</span></div>`;
  const costBar = (v) => `<div class="bar"><i style="width:${Math.round((v / max) * 100)}%"></i><span>${eur(v)}</span></div>`;
  const pctBar = (b) => `<div class="pb ${b.pct >= 100 ? 'over' : b.pct >= 80 ? 'warn' : ''}"><i style="width:${Math.min(100, b.pct)}%"></i></div>`;
  view(`<div class="pagehead"><h1>Coûts & budgets</h1><select data-an aria-label="Année" id="cout-an">${d.annees.map((a) => `<option ${String(a) === S.coutAn ? 'selected' : ''}>${a}</option>`).join('')}</select>
    <button class="btn sec" data-act="export" data-t="couts" data-an="${d.annee}">⬇ Exporter les coûts (Excel/CSV)</button><button class="btn sec" data-act="export" data-t="interventions">⬇ Interventions</button>${can('eq.w') ? '<button class="btn sec" data-act="export" data-t="equipements">⬇ Équipements</button>' : ''}${can('st.w') ? '<button class="btn sec" data-act="export" data-t="stocks">⬇ Stocks</button>' : ''}</div>
   <div class="kpis">${kpi(eur(t.total), `Coût total ${d.annee}`, 'mag')}${kpi(eur(t.pieces), 'Pièces et matières')}${kpi(eur(t.mo), `Main-d’œuvre (${num(t.heures)} h)`)}${kpi(eur(t.ext), 'Sous-traitance')}${kpi(num(t.heures_apprenants) + ' h', 'Heures apprenants')}${kpi(t.interventions, 'Interventions valorisées')}</div>
   <div class="grid2">
    <div class="card"><h2>Coûts par mois</h2>${costChart(d.mensuel)}<div class="legend" style="margin:.3rem 0 0"><i class="chip next">Pièces</i><i class="chip" style="background:#e1eef3;border-color:#015B7D">Main-d’œuvre</i><i class="chip now">Sous-traitance</i></div></div>
    <div class="card"><h2>Répartition</h2><div class="seg wrap">${COUT_DIMS.map(([k, l]) => `<button type="button" class="${S.coutDim === k ? 'on' : ''}" data-act="cout-dim" data-dim="${k}">${esc(l)}</button>`).join('')}</div>
     ${table([{ label: COUT_DIMS.find((x) => x[0] === S.coutDim)[1], h: (r) => esc(r.label) }, { label: 'Total', h: (r) => costBar(r.total) }, { label: 'Pièces', h: (r) => eur(r.pieces) }, { label: 'Main-d’œuvre', h: (r) => eur(r.mo) }, { label: 'Sous-trait.', h: (r) => eur(r.ext) }, { label: 'Heures', h: (r) => num(r.heures) }], dim)}</div>
   </div>
   <div class="grid2">
    <div class="card"><h2>Budgets ${d.annee} ${adm ? '<button class="btn sm" style="float:right" data-act="bud-new">+ Budget</button>' : ''}</h2>
     ${d.perimetre !== 'tous' ? '<p class="small">Les budgets sont consultables par l’administration.</p>' : table([{ label: 'Périmètre', h: (b) => `<b>${esc(b.site || 'Tous les sites')}</b>${b.section ? ' › ' + esc(b.section) : ''}` }, { label: 'Budget', h: (b) => eur(b.montant) }, { label: 'Réalisé', h: (b) => eur(b.realise) },
       { label: 'Consommé', h: (b) => `${pctBar(b)}<span class="small">${b.pct} %${b.pct >= 100 ? ' — dépassé' : b.pct >= 80 ? ' — à surveiller' : ''}</span>` }], d.budgets, adm ? (b) => `data-act="bud-edit" data-site="${b.site_id || ''}" data-sec="${b.section_id || ''}" data-m="${b.montant}"` : undefined)}
     ${adm && !d.budgets.length ? '<p class="small">Aucun budget défini pour cette année : cliquez sur « + Budget » (par site, par section, ou global).</p>' : ''}</div>
    ${adm ? `<div class="card"><h2>Taux horaire</h2><p class="small">Valorise les heures saisies sur les interventions. Le taux est <b>figé à la clôture</b> de chaque intervention : modifier le taux n’affecte pas l’historique.</p>
     <div class="filters"><label>Taux par défaut (€/h) <input id="taux-def" type="number" min="0" step="0.5" value="${d.taux_defaut}" style="width:110px"></label><button class="btn sm" data-act="taux-save">Enregistrer</button></div>
     <p class="small" style="margin-top:.6rem">Taux spécifiques par section (prioritaires sur le taux par défaut) :</p>${table([{ label: 'Section', k: 'nom' }, { label: 'Taux', h: (r) => (r.taux_horaire !== null ? `${num(r.taux_horaire)} €/h` : `défaut (${num(d.taux_defaut)} €/h)`) }, { label: '', h: (r) => `<button class="btn sec sm" data-act="sec-edit-c" data-id="${r.id}">Modifier</button>` }], d.sections)}</div>` : `<div class="card"><h2>Taux horaire en vigueur</h2><p><b>${num(d.taux_defaut)} €/h</b> par défaut.</p></div>`}
   </div>
   <div class="card" style="margin-top:1rem"><h2>Équipements : coût, immobilisation et décision réparer / remplacer</h2>${table([{ label: 'Équipement', h: (r) => `<b>${esc(r.code)}</b> ${esc(r.nom)}<div class="small">${esc(r.site || '')}</div>` }, { label: `Coût ${d.annee}`, h: (r) => eur(r.cout_annee) }, { label: 'Coût cumulé', h: (r) => eur(r.cout_total) },
     { label: 'Prix d’achat', h: (r) => (r.prix_achat ? eur(r.prix_achat) : '<span class="small">non renseigné</span>') }, { label: 'Cumul / achat', h: (r) => (r.ratio === null ? '—' : `<span class="badge ${r.ratio >= 100 ? 'b-dark' : r.ratio >= 60 ? 'b-warn' : 'b-ok'}">${r.ratio} %</span>${r.ratio >= 60 ? '<div class="small">envisager le remplacement</div>' : ''}`) },
     { label: 'Pannes', k: 'pannes' }, { label: 'Immobilisation', h: (r) => (r.pannes ? `${r.immo_h} h` : '—') }, { label: 'Disponibilité', h: (r) => (r.dispo === null ? '—' : `<span class="badge ${r.dispo < 90 ? 'b-warn' : 'b-ok'}">${num(r.dispo)} %</span>`) }], d.equipements, (r) => `data-act="eq-open" data-id="${r.id}"`)}</div>
   <p class="small" style="margin-top:.8rem">Méthode : pièces = quantités sorties du stock pour l’intervention × prix unitaire actuel de l’article (0 € si le prix n’est pas renseigné) · main-d’œuvre = heures saisies × taux horaire (section ou défaut, figé à la clôture) · sous-traitance = montant saisi sur l’intervention. Les interventions annulées sont exclues ; celles sans équipement apparaissent sous « Sans site ». La disponibilité est indicative (base 24 h/24, interventions correctives, chevauchements non dédoublonnés).</p>`);
}
function budForm(d) {
  const sites = S.lieux.filter((l) => !l.parent_id).map((l) => [l.id, l.nom]);
  const cur = d ? { site_id: d.site || '', section_id: d.sec || '', montant: d.m } : {};
  const secs = (S.coutData && S.coutData.sections || []).map((x) => [x.id, x.nom]);
  formModal({ title: d ? 'Modifier le budget' : 'Nouveau budget', values: { annee: S.coutAn, ...cur },
    note: 'Un budget par année et par périmètre : site, section, ou les deux. Laisser site et section vides = budget global. Montant 0 ou vide = suppression.',
    fields: [{ k: 'annee', label: 'Année', type: 'number', req: true }, { k: 'montant', label: 'Montant (€)', type: 'number' }, { k: 'site_id', label: 'Site', type: 'select', options: sites }, { k: 'section_id', label: 'Section', type: 'select', options: secs }],
    onSubmit: async (v) => { await api('budgets', 'PUT', v); closeModal(); toast('Budget enregistré'); render(); } });
}

/* ---------- Carte 3D des sites ---------- */
const ZCOL = ['#015B7D', '#0EA3DD', '#F2A900', '#E3051A', '#6B4FBB', '#2E9E6B'];
const MAP_SAT = [[-52, 12, 34, 0.55], [60, -10, 30, 0.42], [8, 60, 28, 0.36], [66, 48, 22, 0.3]];
const MAP_REG = ['M60 50 L420 40 L470 130 L430 230 L300 250 L120 235 L70 150 Z', 'M440 40 L740 70 L760 180 L700 240 L560 250 L440 235 L470 130 Z', 'M70 262 L300 262 L440 248 L700 254 L690 420 L600 520 L430 535 L250 520 L90 480 L50 370 Z'];
const mapPos = (s, i) => (s.lat !== null && s.lat !== undefined && s.lon !== null && s.lon !== undefined
  ? [Math.min(740, Math.max(70, Math.round(237 + (s.lon - 2.296) * 466))), Math.min(500, Math.max(70, Math.round(124 + (49.894 - s.lat) * 516)))]
  : [100 + (i % 6) * 120, 515]);
function mapForest(pts) {
  let s = 7; const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const ell = [[260, 150, 170, 80], [590, 150, 140, 75], [380, 395, 270, 120]]; const d = ['', '', ''];
  for (let n = 0; n < 150; n++) {
    const e = ell[Math.floor(rnd() * 3)], a = rnd() * 6.283, r = Math.sqrt(rnd());
    const x = Math.round(e[0] + Math.cos(a) * e[2] * r), y = Math.round(e[1] + Math.sin(a) * e[3] * r);
    if (pts.some((p) => Math.hypot(p[0] - x, p[1] - y) < 70)) continue;
    d[n % 3] += `M${x} ${y}h0`;
  }
  return d;
}
const mapCam = (p) => (p ? `transform:scale(1.1) translate(${Math.round((400 - p[0]) * 0.55)}px,${Math.round((280 - p[1]) * 0.55)}px)` : 'transform:scale(1) translate(0,0)');
const siteStat = (s) => (s.alerte ? 'alerte' : 'ok');
function mapPanel(s) {
  if (!s) return '<div class="mpanel empty">Cliquez sur un site de la carte pour afficher ses zones et ses catégories.</div>';
  const zl = s.zones.length ? s.zones.slice(0, 8).map((z) => `<a class="mz" href="#/site/${s.id}"><span></span>${esc(z.nom)}${z.alertes ? `<em>${z.alertes} ⚠</em>` : ''}</a>`).join('') : '<div class="mnote">Aucune zone créée sur ce site pour l’instant.</div>';
  const cl = s.categories.length ? s.categories.slice(0, 8).map((c) => `<span class="chip ${c.domaine === 'batiment' ? 'bat' : 'ped'}">${esc(c.nom)} · ${c.n}</span>`).join('') : '<span class="small">Aucun équipement.</span>';
  return `<div class="mpanel"><div class="mph"><b>${esc(s.nom)}</b><span class="chip ped">Site</span></div>
    <div class="mstats"><div class="ms a"><b>${s.equipements}</b><span>équipements</span></div><div class="ms b"><b>${s.ouvertes}</b><span>en cours</span></div><div class="ms c"><b>${s.zones.length}</b><span>zones de stock</span></div></div>
    <h4>Zones de stockage</h4><div class="mzl">${zl}</div><h4>Catégories présentes</h4><div class="chips">${cl}</div>
    <a class="cta" href="#/site/${s.id}">Ouvrir le site <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a></div>`;
}
function map3d(list, sel) {
  const pts = list.map(mapPos); const fo = mapForest(pts);
  const layers = Array.from({ length: 9 }, (_, i) => `<div class="mly" style="transform:translateZ(${-i * 2}px);color:${i === 0 ? '#1b6d92' : `hsl(200 62% ${Math.max(14, 30 - i * 2)}%)`}"><svg width="800" height="560" viewBox="0 0 800 560" aria-hidden="true">${MAP_REG.map((d) => `<path fill="currentColor" stroke="currentColor" stroke-width="3" stroke-linejoin="round" d="${d}"/>`).join('')}</svg></div>`).join('');
  const sites = list.map((s, i) => {
    const [x, y] = pts[i]; const gh = Math.round(Math.min(150, 34 + s.equipements * 0.7));
    const cub = (cx, cy, w, f, main) => `<div class="cub${main ? ' main' : ''}" style="left:${cx - w / 2}px;top:${cy - w / 2}px;width:${w}px;height:${w}px;--f:${f}"><i class="t"></i><i class="f"></i><i class="r"></i></div>`;
    const sat = MAP_SAT.slice(0, Math.min(4, 2 + (s.zones.length ? 1 : 0) + (s.equipements > 50 ? 1 : 0))).map(([dx, dy, w, f]) => cub(x + dx, y + dy, w, f, false)).join('');
    return `<div class="msite ${siteStat(s)}${String(s.id) === String(sel) ? ' on' : ''}" data-site="${s.id}" style="--gh:${gh}px">
      <div class="ring" style="left:${x - 23}px;top:${y - 23}px"><i></i><i class="b"></i><u></u></div>${cub(x, y, 46, 1, true)}${sat}
      <div class="mtagw" style="left:${x}px;top:${y}px"><i class="mline"></i><button type="button" class="mtag" data-act="map-pick" data-id="${s.id}" aria-label="Sélectionner ${esc(s.nom)}" aria-pressed="${String(s.id) === String(sel)}"><b>${esc(s.nom)}</b><span>${s.equipements} équipements · ${s.ouvertes} en cours</span></button></div></div>`;
  }).join('');
  const cur = list.findIndex((s) => String(s.id) === String(sel));
  return `<div class="stage3d" style="--tilt:58deg;--rx:0deg;--rz:0deg">
    <div class="plane"><div class="world" data-world style="${mapCam(cur >= 0 ? pts[cur] : null)}">
      <div class="mglow"></div><div class="mgrid"></div>${layers}
      <svg class="mtop" width="800" height="560" viewBox="0 0 800 560" aria-hidden="true"><defs><linearGradient id="rg1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#46b0d6"/><stop offset="1" stop-color="#1f7ea6"/></linearGradient><linearGradient id="rg2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#57c0e4"/><stop offset="1" stop-color="#2688b0"/></linearGradient></defs>
        <path d="${MAP_REG[0]}" fill="url(#rg1)" stroke="#bfeaf8" stroke-width="2.5" stroke-linejoin="round"/><path d="${MAP_REG[1]}" fill="url(#rg1)" stroke="#bfeaf8" stroke-width="2.5" stroke-linejoin="round"/><path d="${MAP_REG[2]}" fill="url(#rg2)" stroke="#bfeaf8" stroke-width="2.5" stroke-linejoin="round"/>
        <g fill="none" stroke-linecap="round" stroke-linejoin="round"><path class="river" d="M745 120 C650 190 560 300 484 392 C440 450 400 500 385 540" stroke="#a9e6ff" stroke-width="6" opacity=".85"/><path class="river" d="M705 152 C560 118 400 150 237 124 C150 108 90 95 45 105" stroke="#a9e6ff" stroke-width="5" opacity=".8"/>
        <path d="${fo[0]}" stroke="#1d7d69" stroke-width="9" opacity=".55"/><path d="${fo[1]}" stroke="#2a9a7e" stroke-width="6" opacity=".7"/><path d="${fo[2]}" stroke="#7fe0b8" stroke-width="3" opacity=".8"/></g>
        <g font-family="Chakra Petch, sans-serif" font-weight="700" font-size="34" fill="#fff" opacity=".22" letter-spacing="10"><text x="130" y="105">SOMME</text><text x="520" y="150">AISNE</text><text x="290" y="465">OISE</text></g></svg>
      ${sites}</div></div>
    <div class="compass" aria-hidden="true"><svg viewBox="0 0 40 40"><path d="M20 4 L26 22 L20 18 L14 22 Z" fill="#F2A900"/><path d="M20 36 L14 22 L20 26 L26 22 Z" fill="#fff" opacity=".6"/></svg><em>N</em></div>
    <div class="maplegend"><span>Hauteur des bâtiments = nombre d’équipements</span><span><i class="dot"></i>alerte en cours</span><span class="hint">Survolez pour incliner · cliquez un site pour zoomer</span></div></div>`;
}
async function vSites() {
  const d = await api('sites/synthese'); S.syn = d.sites;
  if (S.mapSel === undefined || (S.mapSel && !d.sites.some((x) => String(x.id) === String(S.mapSel)))) S.mapSel = d.sites.slice().sort((a, b) => b.equipements - a.equipements)[0]?.id ?? null;
  const simple = store.get('marcel_map2d') === '1';
  const cur = d.sites.find((x) => String(x.id) === String(S.mapSel));
  const rows = d.sites.map((s) => `<button type="button" class="srow${String(s.id) === String(S.mapSel) ? ' on' : ''}" data-act="map-pick" data-id="${s.id}" aria-pressed="${String(s.id) === String(S.mapSel)}"><span><i class="sd ${siteStat(s)}"></i>${esc(s.nom)}</span><small>${s.equipements} équip.</small></button>`).join('');
  const free = d.zones_libres.length && can('ref.w') ? `<div class="card" style="margin-top:1rem"><b>${d.zones_libres.length} zone(s) de stockage non rattachée(s) à un site</b> : ${d.zones_libres.map((z) => esc(z.nom)).join(', ')}. <a href="#/referentiels">Les rattacher</a></div>` : '';
  const cards = d.sites.map((s, i) => `<a class="scard ${siteStat(s)}" href="#/site/${s.id}" style="--c:${ZCOL[i % 6]}"><b>${esc(s.nom)}</b><div><span><strong>${s.equipements}</strong> équipements</span><span><strong>${s.ouvertes}</strong> en cours</span><span><strong>${s.zones.length}</strong> zones</span></div>${s.alerte ? '<em>Alerte en cours</em>' : '<em class="ok">RAS</em>'}</a>`).join('');
  view(`<div class="pagehead"><h1>Nos sites</h1><button class="btn sec" data-act="map-mode">${simple ? 'Carte 3D' : 'Vue simple'}</button>${can('ref.w') ? '<button class="btn" data-act="ref-new" data-t="lieux">+ Site</button><a class="btn sec" href="#/referentiels" style="text-decoration:none">Gérer les référentiels</a>' : ''}</div>
   ${!d.sites.length ? '<div class="empty card">Aucun site pour l’instant.</div>' : simple ? `<div class="scards">${cards}</div>` : `<div class="mapwrap"><div class="mside"><p>Choisissez un site sur la carte ou dans la liste pour accéder à ses espaces, ses zones de stockage et ses catégories.</p>${rows}</div>${map3d(d.sites, S.mapSel)}<div class="mpanelwrap" data-mpanel>${mapPanel(cur)}</div></div>`}${free}`);
}
async function vSite() {
  const d = await api('sites/synthese'); const s = d.sites.find((x) => String(x.id) === String(S.siteId));
  if (!s) { view('<div class="err">Site introuvable ou hors de votre périmètre. <a href="#/sites">Retour à la carte</a></div>'); return; }
  const max = Math.max(1, ...s.categories.map((c) => c.n));
  const zones = s.zones.map((z, i) => `<a class="zc" href="#/stocks?zone=${z.id}"><i style="background:${ZCOL[i % 6]}"></i><div><div class="zh"><span style="background:${ZCOL[i % 6]}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS.stocks}</svg></span><b>${esc(z.nom)}</b></div><div class="zf"><span>${z.articles} article(s)</span><span class="${z.alertes ? 'bad' : 'good'}">${z.alertes ? z.alertes + ' sous le seuil' : 'OK'}</span></div></div></a>`).join('');
  const cats = s.categories.map((c, i) => `<a class="crow" data-dom="${c.domaine}" href="#/equipements?site=${s.id}${c.id ? '&categorie_id=' + c.id : ''}"><span class="cn">${esc(c.nom)}</span><span class="cb"><i style="width:${Math.round((c.n / max) * 100)}%;background:${ZCOL[i % 6]}"></i></span><b>${c.n}</b></a>`).join('');
  const esp = s.espaces.map((e, i) => `<a class="erow" href="#/equipements?lieu_id=${e.id}"><i style="background:${ZCOL[(i + 1) % 6]}"></i><span>${esc(e.nom)}</span><small>${e.equipements} éq.</small></a>`).join('');
  view(`<section class="sitehero"><div class="shtop"><a class="back" href="#/sites"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>Carte des sites</a>${can('ref.w') ? `<button class="btn ghost sm" data-act="ref-edit" data-t="lieux" data-id="${s.id}">Modifier le site</button>` : ''}</div>
    <div class="shbody"><div><small>Site</small><h1>${esc(s.nom)}</h1><p>Zones de stockage, espaces et catégories d’équipements du site.${s.notes ? ' ' + esc(s.notes) : ''}</p></div>
    <div class="shstats"><a class="a" href="#/equipements?site=${s.id}"><b data-count="${s.equipements}">${s.equipements}</b><span>équipements</span></a><a class="b" href="#/interventions"><b data-count="${s.ouvertes}">${s.ouvertes}</b><span>interventions en cours</span></a><a class="c" href="#/site/${s.id}"><b data-count="${s.zones.length}">${s.zones.length}</b><span>zones de stockage</span></a><a class="d ${s.stocks_alerte ? '' : 'calm'}" href="#/stocks?alerte=1"><b data-count="${s.stocks_alerte}">${s.stocks_alerte}</b><span>stocks sous le seuil</span></a></div></div></section>
   <div class="sheet card"><div class="sh2"><h2>Zones de stockage</h2><span class="small">Cliquer une zone ouvre ses articles</span>${can('ref.w') ? `<button class="btn sm" data-act="ref-new" data-t="zones" data-site="${s.id}">+ Zone</button>` : ''}</div>
    ${zones ? `<div class="zgrid">${zones}</div>` : '<div class="empty">Aucune zone de stockage sur ce site.</div>'}</div>
   <div class="twocol"><div class="card"><div class="sh2"><h2>Catégories d’équipements</h2><div class="seg" data-catdom><button class="on" data-act="cat-dom" data-d="">Toutes</button><button data-act="cat-dom" data-d="pedagogique">Pédagogique</button><button data-act="cat-dom" data-d="batiment">Bâtiment</button></div></div>${cats ? `<div class="crows">${cats}</div>` : '<div class="empty">Aucun équipement sur ce site.</div>'}</div>
   <div class="card dark"><div class="sh2"><h2>Espaces du site</h2>${can('ref.w') ? `<button class="btn sm" data-act="ref-new" data-t="lieux" data-parent="${s.id}">+ Espace</button>` : ''}</div>${esp ? `<div class="erows">${esp}</div>` : '<p class="small" style="color:#cfe4ee">Aucun espace (atelier, plateforme…) créé pour ce site.</p>'}</div></div>`);
}

/* ---------- Référentiels ---------- */
async function vReferentiels() {
  await loadRefs(); S.zonesAll = await api('zones').catch(() => []);
  const lc = [{ label: 'Site › bâtiment › étage…', h: (r) => (r.parent_id ? `<span style="padding-left:${(r.niveau - 1) * 1.2}rem" class="small">${'└ '.repeat(1)}</span>${esc(r.nom)} <span class="small">(niveau ${r.niveau + 1})</span>` : `<b>${esc(r.nom)}</b> <span class="badge b-mag">Site</span>`) }, { label: 'Notes', k: 'notes' },
    ...(can('ref.w') ? [{ label: '', h: (r) => `<button class="btn sec sm" data-act="ref-edit" data-t="lieux" data-id="${r.id}">Modifier</button>${can('del') ? ` <button class="btn dng sm" data-act="ref-del" data-t="lieux" data-id="${r.id}">Suppr.</button>` : ''}` }] : [])];
  const cc = [{ label: 'Catégorie', k: 'nom' }, { label: 'Domaine', h: (r) => badge('domaine', r.domaine) },
    ...(can('ref.w') ? [{ label: '', h: (r) => `<button class="btn sec sm" data-act="ref-edit" data-t="categories" data-id="${r.id}">Modifier</button>${can('del') ? ` <button class="btn dng sm" data-act="ref-del" data-t="categories" data-id="${r.id}">Suppr.</button>` : ''}` }] : [])];
  const zc = [{ label: 'Zone de stockage', h: (r) => `<b>${esc(r.nom)}</b>${r.par_defaut ? ' <span class="badge">Par défaut</span>' : ''}<div class="small">${esc(r.description || '')}</div>` }, { label: 'Rattachée à', h: (r) => esc(r.lieu || '—') }, { label: 'Articles', k: 'articles' },
    ...(can('ref.w') ? [{ label: '', h: (r) => r.par_defaut ? '' : `<button class="btn sec sm" data-act="ref-edit" data-t="zones" data-id="${r.id}">Modifier</button>${can('del') ? ` <button class="btn dng sm" data-act="ref-del" data-t="zones" data-id="${r.id}">Suppr.</button>` : ''}` }] : [])];
  view(`<div class="pagehead"><h1>Lieux, zones & catégories</h1></div>
   <div style="margin-bottom:1.5rem"><div class="pagehead"><h2 style="flex:1;margin:0">Zones de stockage</h2>${can('ref.w') ? '<button class="btn sm" data-act="ref-new" data-t="zones">+ Zone</button>' : ''}</div><p class="small">Chaque article de stock peut être réparti sur plusieurs zones (magasin, armoire d’atelier, local…). Une zone peut être rattachée à un site ou à un espace.</p>${table(zc, S.zonesAll)}</div><div class="grid2">
   <div><div class="pagehead"><h2 style="flex:1;margin:0">Sites & espaces</h2>${can('ref.w') ? '<button class="btn sm" data-act="ref-new" data-t="lieux">+ Site / espace</button>' : ''}</div>${table(lc, S.lieux)}</div>
   <div><div class="pagehead"><h2 style="flex:1;margin:0">Catégories</h2>${can('ref.w') ? '<button class="btn sm" data-act="ref-new" data-t="categories">+ Catégorie</button>' : ''}</div>${table(cc, S.cats)}</div></div>`);
}
function refForm(t, id, preset = {}) {
  const cur = id ? (t === 'lieux' ? S.lieux : t === 'zones' ? S.zonesAll : S.cats).find((x) => x.id === Number(id)) || {} : {};
  const fields = t === 'zones'
    ? [{ k: 'nom', label: 'Nom (ex. Magasin maintenance Beauvais)', req: true, full: true }, { k: 'lieu_id', label: 'Rattachée à un site / espace', type: 'select', options: S.lieux.map((l) => [l.id, l.chemin || l.nom]), full: true }, { k: 'description', label: 'Description', type: 'textarea', full: true }]
    : t === 'lieux'
    ? [{ k: 'nom', label: 'Nom', req: true }, { k: 'parent_id', label: 'Rattaché à', type: 'select', options: S.lieux.filter((l) => String(l.id) !== String(id) && !(cur.chemin && String(l.chemin).startsWith(cur.chemin + ' › '))).map((l) => [l.id, l.chemin || l.nom]), hint: 'Vide = c’est un site (Beauvais, Amiens…). Sinon : le site, bâtiment ou étage qui le contient (6 niveaux au plus).' },
      { k: 'lat', label: 'Latitude (sites seulement, ex. 49.429)', type: 'number' }, { k: 'lon', label: 'Longitude (sites seulement, ex. 2.081)', type: 'number', hint: 'Sert à placer le site sur la carte 3D. Coordonnées lisibles sur un plan en ligne (clic droit sur le lieu).' },
      { k: 'notes', label: 'Notes', type: 'textarea', full: true }]
    : [{ k: 'nom', label: 'Nom', req: true }, { k: 'domaine', label: 'Domaine', type: 'select', req: true, def: 'pedagogique', options: entries(L.domaine) }];
  formModal({ title: (id ? 'Modifier ' : 'Ajouter ') + (t === 'lieux' ? 'un site / espace' : t === 'zones' ? 'une zone de stockage' : 'une catégorie'), fields, values: { ...cur, ...preset },
    onSubmit: async (d) => { if (id) await api(`${t}/${id}`, 'PUT', d); else await api(t, 'POST', d); closeModal(); toast('Enregistré'); render(); } });
}

/* ---------- Validation des modifications d'apprentis ---------- */
F.val = { statut: 'en_attente' };
const PROP_ST = { en_attente: ['À valider', 'b-warn'], validee: ['Validée', 'b-ok'], refusee: ['Refusée', 'b-dark'], retiree: ['Retirée', ''] };
const fv = (v) => (v === null || v === undefined || v === '' ? '∅' : typeof v === 'boolean' ? (v ? 'oui' : 'non') : /^\d{4}-\d{2}-\d{2}T/.test(String(v)) ? fmtDate(v) : String(v));
function propDetail(d) {
  const body = (d && d.body) || {}, avant = (d && d.avant) || {};
  const upd = Object.keys(avant).length > 0;
  const keys = Object.keys(body).filter((k) => (upd ? String(avant[k] ?? '') !== String(body[k] ?? '') : body[k] !== ''));
  if (!keys.length) return '<span class="small">—</span>';
  return keys.map((k) => (k in avant && String(avant[k] ?? '') !== String(body[k] ?? '') ? `<div class="small"><b>${esc(k)}</b> : ${esc(fv(avant[k]))} → <b>${esc(fv(body[k]))}</b></div>` : `<div class="small"><b>${esc(k)}</b> : ${esc(fv(body[k]))}</div>`)).join('');
}
async function vValidations() {
  const rev = can('valider');
  const rows = await api('propositions?statut=' + (F.val.statut === 'toutes' ? '' : F.val.statut)); S.props = rows;
  const cols = [{ label: 'Date', h: (r) => fmtDT(r.created_at) },
    ...(rev ? [{ label: 'Apprenti', h: (r) => `<b>${esc(r.apprenti || '—')}</b><div class="small">${esc(r.section || '')}</div>` }] : []),
    { label: 'Modification proposée', h: (r) => `<b>${esc(r.resume)}</b>${propDetail(r.donnees)}${r.erreur ? `<div class="err" style="margin:.3rem 0">${esc(r.erreur)}</div>` : ''}` },
    { label: 'Statut', h: (r) => `<span class="badge ${PROP_ST[r.statut][1]}">${PROP_ST[r.statut][0]}</span>${r.traite_par ? `<div class="small">par ${esc(r.traite_par)}</div>` : ''}${r.commentaire ? `<div class="small">« ${esc(r.commentaire)} »</div>` : ''}` },
    { label: '', h: (r) => r.statut !== 'en_attente' ? '' : rev ? `<button class="btn sm" data-act="pr-ok" data-id="${r.id}">Valider</button> <button class="btn dng sm" data-act="pr-no" data-id="${r.id}">Refuser</button>` : `<button class="btn sec sm" data-act="pr-back" data-id="${r.id}">Retirer</button>` }];
  view(`<div class="pagehead"><h1>${rev ? 'Validation des modifications' : 'Mes propositions'}</h1>${rev && rows.filter((r) => r.statut === 'en_attente').length > 1 ? '<button class="btn sec" data-act="pr-all">Tout valider</button>' : ''}</div>
   <div class="filters"><div class="seg">${[['en_attente', 'À valider'], ['traitees', 'Traitées'], ['toutes', 'Toutes']].map(([v, l]) => `<button type="button" class="${F.val.statut === v ? 'on' : ''}" data-act="seg" data-v="val" data-k="statut" data-val="${v}">${l}</button>`).join('')}</div></div>
   ${rev ? '' : '<div class="card" style="margin-bottom:1rem">Vos modifications sur le parc réel sont envoyées au formateur. Elles s’appliquent dès qu’il les valide ; vous pouvez retirer une proposition tant qu’elle est en attente.</div>'}${table(cols, rows)}`);
}
function refuseForm(id) {
  formModal({ title: 'Refuser la proposition', fields: [{ k: 'commentaire', label: 'Motif (visible par l’apprenti)', type: 'textarea', full: true }], submit: 'Refuser',
    onSubmit: async (d) => { await api(`propositions/${id}/refuser`, 'POST', d); closeModal(); toast('Proposition refusée'); await shell(); render(); } });
}
function quickForm() {
  const sbOpts = (S.sbList || []).filter((x) => x.actif).map((x) => [x.id, x.nom]);
  const secs = [...new Set((S.users || []).map((u) => u.section).filter(Boolean))];
  formModal({ title: 'Créer des apprentis', submit: 'Créer les comptes',
    note: 'Un identifiant (prénom.nom) et un mot de passe temporaire sont générés pour chaque apprenti. Ils seront affichés une seule fois.',
    fields: [{ k: 'section', label: 'Section / promotion (ex. BTS ATI 1, ITII GI FA28)', req: true, full: true, list: secs }, { k: 'sandbox_id', label: 'Espace de travail', type: 'select', options: sbOpts, full: true, hint: 'Vide = parc réel avec validation du formateur. Sinon : bac à sable choisi.' },
      { k: 'liste', label: 'Un apprenti par ligne : Nom;Prénom', type: 'textarea', req: true, full: true, hint: 'Séparateur « ; » ou tabulation (collage depuis Excel). Sans séparateur, le premier mot est le nom.' },
      { k: 'expire_le', label: 'Expiration des comptes', type: 'date', hint: 'Facultatif' }],
    onSubmit: async (d) => {
      const lignes = d.liste.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
        const parts = l.includes(';') ? l.split(';') : l.includes('\t') ? l.split('\t') : [l.split(/\s+/)[0], l.split(/\s+/).slice(1).join(' ')];
        return { nom: (parts[0] || '').trim(), prenom: (parts[1] || '').trim() };
      });
      const r = await api('users/apprenants', 'POST', { section: d.section, sandbox_id: d.sandbox_id, expire_le: d.expire_le, lignes });
      showCredentials(r.crees);
      render();
    } });
}
function showCredentials(rows) {
  openModal(`${head('Comptes créés')}<p class="small noprint">Notez ou imprimez cette liste maintenant : les mots de passe ne seront plus affichables. Chaque apprenti devra en choisir un nouveau à sa première connexion.</p>
   ${table([{ label: 'Section', k: 'section' }, { label: 'Nom', k: 'nom' }, { label: 'Prénom', k: 'prenom' }, { label: 'Identifiant', h: (r) => `<code>${esc(r.identifiant)}</code>` }, { label: 'Mot de passe temporaire', h: (r) => `<code>${esc(r.motdepasse)}</code>` }], rows)}
   <div class="actions noprint"><button class="btn sec" data-act="print">Imprimer</button><button class="btn" data-act="close">J’ai noté les accès</button></div>`, true);
}

/* ---------- Utilisateurs ---------- */
const ROLE_HELP = {
  admin: 'tout : comptes, sections, suppressions, journal, validation en l’absence du formateur',
  responsable: 'administrateur côté bâtiment : gère le parc bâtiment, les comptes techniciens / prestataires / utilisateurs, supprime',
  technicien: 'équivalent du formateur côté bâtiment : crée et modifie équipements, stocks, plans et interventions du bâtiment (sans suppression)',
  pilote: 'ancien profil généraliste (crée et modifie sans supprimer) — à remplacer par Technicien ou Formateur',
  formateur: 'pédagogie uniquement : valide les modifications des apprentis de sa section, bacs à sable, scénarios, comptes apprentis',
  apprenant: 'apprenti : travaille dans son bac à sable, ou sur le parc pédagogique réel avec validation du formateur de sa section',
  utilisateur: 'consultation et signalement de pannes', lecteur: 'consultation seule, journal inclus', prestataire: 'voit et clôture uniquement les interventions qui lui sont assignées',
};
async function vUsers() {
  const mail = can('users') ? await api('notifications/statut').catch(() => null) : null;
  const [rows, sbs, secs] = await Promise.all([api('users'), can('apprenants') ? api('sandboxes') : Promise.resolve([]), can('users') || can('apprenants') ? api('sections') : Promise.resolve([]), loadRefs()]);
  S.users = rows; S.sbList = sbs; S.sections = secs;
  const sbName = (id) => (sbs.find((x) => x.id === id) || {}).nom;
  const cols = [{ label: 'Nom', h: (r) => `<b>${esc(r.prenom)} ${esc(r.nom)}</b>` }, { label: 'Email', k: 'email' }, { label: 'Rôle', h: (r) => `<span class="badge b-mag">${esc(L.role[r.role])}</span>` },
    { label: 'Section', k: 'section' }, { label: 'Périmètre', h: (r) => (r.role === 'apprenant' ? esc(sbName(r.sandbox_id) || 'Parc pédagogique (avec validation)') : esc(L.perimetre[r.perimetre] || r.perimetre)) },
    { label: 'Statut', h: (r) => (r.actif ? '<span class="badge b-ok">Actif</span>' : '<span class="badge b-dark">Désactivé</span>') + (r.verrouille ? ' <span class="badge b-warn">Verrouillé</span>' : '') + (r.must_change_password ? ' <span class="badge">Mot de passe temporaire</span>' : '') + (r.expire_le ? ` <span class="badge">Expire le ${fmtDate(r.expire_le)}</span>` : '') },
    { label: 'Dernière connexion', h: (r) => fmtDT(r.last_login) },
    { label: '', h: (r) => `<button class="btn sec sm" data-act="us-edit" data-id="${r.id}">Modifier</button>${r.id !== S.user.id ? ` <button class="btn dng sm" data-act="us-del" data-id="${r.id}">Suppr.</button>` : ''}` }];
  view(`<div class="pagehead"><h1>${can('users') ? 'Utilisateurs' : can('staff') ? 'Mon équipe bâtiment' : 'Mes apprentis'}</h1>${can('apprenants') ? '<button class="btn sec" data-act="us-quick">+ Créer des apprentis</button>' : ''}<button class="btn" data-act="us-new">+ ${can('users') || can('staff') ? 'Nouvel utilisateur' : 'Nouvel apprenti'}</button></div>
   ${mail ? `<div class="card" style="margin-bottom:1rem"><h2>E-mails de notification</h2>${mail.configure ? `<p>Envoi actif depuis <b>${esc(mail.expediteur)}</b>. Un récapitulatif part chaque jour ouvré vers 7 h 30 aux comptes concernés. <button class="btn sec sm" data-act="mail-test">Envoyer un e-mail de test</button></p>` : '<p><span class="badge b-warn">Non configuré</span> Ajoutez les secrets GitHub <code>BREVO_API_KEY</code>, <code>MAIL_FROM</code> et <code>CRON_TOKEN</code>, puis relancez le déploiement.</p>'}
     ${mail.derniers.length ? table([{ label: 'Date', h: (r) => fmtDT(r.created_at) }, { label: 'Destinataire', k: 'destinataire' }, { label: 'Objet', k: 'sujet' }, { label: 'État', h: (r) => (r.statut === 'erreur' ? `<span class="badge b-warn" title="${esc(r.erreur || '')}">Erreur</span>` : r.statut === 'test' ? '<span class="badge">Test</span>' : '<span class="badge b-ok">Envoyé</span>') }], mail.derniers) : ''}</div>` : ''}
   ${can('users') ? `<div class="card" style="margin-bottom:1rem"><b>Profils.</b><ul class="rolehelp">${Object.entries(ROLE_HELP).map(([r, h]) => `<li><span class="badge b-mag">${esc(L.role[r])}</span> ${esc(h)}</li>`).join('')}</ul><span class="small">Le périmètre (pédagogique / bâtiment) limite ce qu’un compte voit et modifie. L’expiration désactive automatiquement les comptes temporaires (stagiaires, prestataires). Après 5 mots de passe erronés, le compte est verrouillé 15 minutes.</span></div>` : ''}${table(cols, rows)}`);
}
async function vSections() {
  const [rows, us] = await Promise.all([api('sections'), can('users') ? api('users') : Promise.resolve([])]);
  const fos = us.filter((u) => u.role === 'formateur' && u.actif);
  S.secRows = rows; S.secFos = fos;
  const adm = can('users');
  view(`<div class="pagehead"><h1>Sections</h1>${adm ? '<button class="btn" data-act="sec-new">+ Nouvelle section</button>' : ''}</div>
   <div class="card small" style="margin-bottom:1rem">Chaque section a <b>un seul formateur référent</b> : lui seul valide les modifications de ses apprentis. En son absence, l’administrateur peut valider (ou réaffecter la section à un autre formateur).</div>
   ${table([{ label: 'Section', h: (r) => `<b>${esc(r.nom)}</b>` }, { label: 'Apprentis', k: 'apprentis' },
     { label: 'Formateur référent', h: (r) => r.formateur ? esc(r.formateur) : '<span class="badge b-warn">Aucun — validation par l’admin</span>' },
     { label: 'Taux horaire', h: (r) => (r.taux_horaire !== null && r.taux_horaire !== undefined ? `${num(r.taux_horaire)} €/h` : '<span class="small">taux par défaut</span>') },
     ...(adm ? [{ label: '', h: (r) => `<button class="btn sec sm" data-act="sec-edit" data-id="${r.id}">Changer le référent</button> <button class="btn dng sm" data-act="sec-del" data-id="${r.id}">Suppr.</button>` }] : [])], rows)}`);
}
function secForm(id) {
  const cur = id ? S.secRows.find((x) => x.id === Number(id)) : {};
  const opts = (S.secFos || []).map((u) => [u.id, `${u.prenom || ''} ${u.nom}`.trim()]);
  formModal({ title: id ? `Référent de « ${cur.nom} »` : 'Nouvelle section', values: cur,
    fields: [...(id ? [] : [{ k: 'nom', label: 'Nom de la section', req: true, full: true }]), { k: 'formateur_id', label: 'Formateur référent', type: 'select', options: opts, full: true, hint: 'Vide = validation par l’administrateur uniquement' },
      { k: 'taux_horaire', label: 'Taux horaire de la section (€/h)', type: 'number', full: true, hint: 'Vide = taux horaire par défaut (réglé dans Coûts & budgets). Sert à valoriser les heures sur les équipements de la section.' }],
    onSubmit: async (d) => { if (id) await api('sections/' + id, 'PUT', { formateur_id: d.formateur_id || null, taux_horaire: d.taux_horaire === '' ? null : d.taux_horaire }); else { const n = await api('sections', 'POST', { nom: d.nom, formateur_id: d.formateur_id || null }); if (d.taux_horaire !== '') await api('sections/' + n.id, 'PUT', { taux_horaire: d.taux_horaire }); } closeModal(); toast('Enregistré'); render(); } });
}
function usForm(id) {
  const adm = can('users') || can('staff');
  const roleOpts = entries(L.role).filter(([r]) => (S.manage || []).includes(r));
  const cur = id ? S.users.find((u) => u.id === Number(id)) : { role: can('users') ? 'utilisateur' : can('staff') ? 'technicien' : 'apprenant', perimetre: 'tous' };
  const sbOpts = (S.sbList || []).map((x) => [x.id, x.nom]);
  formModal({ title: id ? 'Modifier le compte' : adm ? 'Nouvel utilisateur' : 'Nouvel apprenti', values: { ...cur, expire_le: cur.expire_le },
    note: id ? 'Renseigner un mot de passe réinitialise le compte (changement exigé à la prochaine connexion).' : 'Le mot de passe est temporaire : la personne devra le changer à sa première connexion.',
    fields: [{ k: 'prenom', label: 'Prénom' }, { k: 'nom', label: 'Nom', req: true }, { k: 'email', label: adm ? 'Email (ou identifiant pour un apprenti)' : 'Identifiant', req: true },
      ...(adm ? [{ k: 'role', label: 'Profil', type: 'select', req: true, options: roleOpts }, ...(can('users') ? [{ k: 'perimetre', label: 'Périmètre', type: 'select', req: true, options: entries(L.perimetre), hint: 'Formateur / apprenti = pédagogique, technicien / responsable = bâtiment : imposé automatiquement' }] : [])] : []),
      { k: 'section', label: 'Section (apprentis)', list: (S.sections || []).map((x) => x.nom) },
      { k: 'notif', label: 'Recevoir le récapitulatif quotidien par e-mail', type: 'checkbox', def: true },
      { k: 'sandbox_id', label: 'Bac à sable (apprentis)', type: 'select', options: sbOpts, hint: adm ? 'Vide = l’apprenti travaille sur le parc réel, ses modifications étant soumises à validation' : '' },
      { k: 'expire_le', label: 'Expiration du compte', type: 'date', hint: 'Facultatif' },
      ...(id ? [{ k: 'actif', label: 'Compte actif', type: 'checkbox' }, { k: 'deverrouiller', label: 'Déverrouiller le compte', type: 'checkbox' }, { k: 'mfa_reset', label: 'Réinitialiser la double authentification (téléphone perdu)', type: 'checkbox' }] : []),
      { k: 'password', label: id ? 'Nouveau mot de passe (facultatif)' : 'Mot de passe temporaire (10 car. min.)', type: 'password', req: !id }],
    extra: id && can('users') ? `<div class="actions" style="justify-content:flex-start;gap:.5rem;flex-wrap:wrap"><button type="button" class="btn sec sm" data-act="rgpd-export" data-id="${id}">Exporter les données (RGPD)</button><button type="button" class="btn sec sm danger" data-act="rgpd-anon" data-id="${id}">Anonymiser le compte</button></div>` : '',
    onSubmit: async (d) => { if (id) { if (!d.password) delete d.password; if (!d.deverrouiller) delete d.deverrouiller; if (!d.mfa_reset) delete d.mfa_reset; await api('users/' + id, 'PUT', d); } else await api('users', 'POST', d); closeModal(); toast('Enregistré'); render(); } });
}

/* ---------- Bacs à sable & scénarios (pédagogie) ---------- */
async function vSandboxes() {
  const rows = await api('sandboxes'); S.sbRows = rows;
  const cols = [{ label: 'Projet', h: (r) => `<b>${esc(r.nom)}</b><div class="small">${esc(r.description || '')}</div>` }, { label: 'Section', h: (r) => r.section ? `<span class="badge b-mag">${esc(r.section)}</span>` : '<span class="small">Individuel</span>' }, { label: 'Scénario', h: (r) => esc(r.scenario || (r.cloner ? 'Copie du parc réel' : '—')) },
    { label: 'Formateur', k: 'formateur' }, { label: 'Apprentis', k: 'apprenants' }, { label: 'Équip. / interv.', h: (r) => `${r.equipements} / ${r.interventions}` },
    { label: 'État', h: (r) => (r.actif ? '<span class="badge b-ok">Actif</span>' : '<span class="badge b-dark">Désactivé</span>') },
    { label: '', h: (r) => `<button class="btn sm" data-act="sb-open" data-id="${r.id}" ${r.actif ? '' : 'disabled'}>Ouvrir</button> ${r.section ? `<button class="btn sec sm" data-act="sb-members" data-id="${r.id}">Membres</button> <button class="btn sec sm" data-act="sb-free" data-id="${r.id}">Libérer la section</button> ` : ''}<button class="btn sec sm" data-act="sb-bilan" data-id="${r.id}">Bilan</button> <button class="btn sec sm" data-act="sb-reset" data-id="${r.id}">Réinitialiser</button> <button class="btn sec sm" data-act="sb-toggle" data-id="${r.id}">${r.actif ? 'Désactiver' : 'Activer'}</button> <button class="btn dng sm" data-act="sb-del" data-id="${r.id}">Suppr.</button>` }];
  view(`<div class="pagehead"><h1>Projets pédagogiques (bacs à sable)</h1><button class="btn" data-act="sb-new">+ Nouveau projet</button></div>
   <div class="card" style="margin-bottom:1rem">Un bac à sable est une copie <b>isolée</b> du parc, avec ses propres équipements, stocks, interventions et plans. Les apprentis y ont tous les droits sans jamais toucher la production. « Ouvrir » vous y place pour préparer ou corriger ; « Réinitialiser » restaure le scénario de départ.</div>${table(cols, rows)}`);
}
async function sbForm() {
  const [scs, secs] = await Promise.all([api('scenarios'), api('sections')]);
  formModal({ title: 'Nouveau projet pédagogique', note: 'Jusqu’à 5 projets actifs par section : répartissez ensuite les apprentis avec « Membres ». Un apprenti sans projet travaille sur le parc réel, avec validation.', fields: [{ k: 'nom', label: 'Nom (ex. BTS ATI 1 — dépannage convoyeur)', req: true, full: true },
    { k: 'section', label: 'Section concernée', type: 'select', options: secs.filter((x) => x.formateur_id).map((x) => [x.nom, `${x.nom} (${x.apprentis} apprenti(s))`]), full: true, hint: 'Vide = projet individuel, à affecter apprenti par apprenti' },
    { k: 'scenario_id', label: 'Scénario de départ', type: 'select', options: scs.map((s) => [s.id, `${s.titre}${s.niveau ? ' · ' + s.niveau : ''}`]) },
    { k: 'tous', label: 'Affecter d’emblée les apprentis de la section qui n’ont pas encore de projet', type: 'checkbox', def: true },
    { k: 'cloner', label: 'Copier aussi le parc réel (équipements, stocks, plans)', type: 'checkbox' }, { k: 'description', label: 'Description', type: 'textarea', full: true }],
  onSubmit: async (d) => { const body = { ...d }; if (d.section && !d.tous) body.apprenant_ids = []; delete body.tous; const r = await api('sandboxes', 'POST', body); closeModal(); toast(r.affectes ? `Projet créé · ${r.affectes} apprenti(s) affecté(s)` : 'Projet créé'); await shell(); onHash(); } });
}
async function sbBilan(id) {
  const d = await api(`sandboxes/${id}/bilan`);
  openModal(`${head('Bilan · ' + esc(d.sandbox.nom))}${table([{ label: 'Apprenti', k: 'nom' }, { label: 'Demandes', k: 'demandees' }, { label: 'Assignées', k: 'assignees' }, { label: 'Terminées', k: 'terminees' }, { label: 'Commentaires', k: 'commentaires' }, { label: 'Actions', k: 'actions' }, { label: 'Dernière connexion', h: (r) => fmtDT(r.last_login) }], d.apprenants)}
   <div class="actions"><button class="btn sec" data-act="close">Fermer</button></div>`, true);
}
const SC_TEMPLATE = {
  equipements: [{ ref: 'robot', nom: 'Cellule robot', domaine: 'pedagogique', marque: 'Fanuc', statut: 'en_service' }, { ref: 'conv', nom: 'Convoyeur', domaine: 'pedagogique', statut: 'en_panne', criticite: 'haute' }],
  stocks: [{ reference: 'COUR-01', designation: 'Courroie convoyeur', type: 'piece', quantite: 4, seuil_alerte: 2, unite: 'u' }],
  interventions: [{ titre: 'Convoyeur à l’arrêt', description: 'Le tapis ne démarre plus', equipement: 'conv', priorite: 'haute', statut: 'demandee', date_prevue_jours: 2 }],
  compteurs: [{ equipement: 'robot', nom: 'Heures robot', unite: 'h', valeur: 1200 }],
  plans: [{ titre: 'Contrôle du robot', equipement: 'robot', periodicite_jours: 90, prochaine_date_jours: -3 }, { titre: 'Graissage du robot', equipement: 'robot', compteur: 'Heures robot', seuil_compteur: 500 }],
};
async function vScenarios() {
  const rows = await api('scenarios'); S.scRows = rows;
  const count = (c) => ['equipements', 'stocks', 'interventions', 'compteurs', 'plans'].map((k) => `${(c[k] || []).length} ${k}`).join(' · ');
  view(`<div class="pagehead"><h1>Scénarios pédagogiques</h1><button class="btn" data-act="sc-new">+ Nouveau scénario</button></div>
   <div class="card" style="margin-bottom:1rem">Un scénario décrit le jeu de données de départ d’un bac à sable (équipements, stocks, interventions, plans) et les consignes données aux apprenants. Les dates sont relatives (« +2 » = dans 2 jours, « −3 » = en retard de 3 jours).</div>
   ${table([{ label: 'Scénario', h: (r) => `<b>${esc(r.titre)}</b><div class="small">${esc(r.description || '')}</div>` }, { label: 'Niveau', k: 'niveau' }, { label: 'Contenu', h: (r) => `<span class="small">${esc(count(r.contenu || {}))}</span>` },
     { label: '', h: (r) => `<button class="btn sec sm" data-act="sc-edit" data-id="${r.id}">${can('users') || r.auteur_id === S.user.id ? 'Modifier' : 'Voir'}</button>${can('users') || r.auteur_id === S.user.id ? ` <button class="btn dng sm" data-act="sc-del" data-id="${r.id}">Suppr.</button>` : ''}` }], rows)}`);
}
function scForm(id) {
  const cur = id ? S.scRows.find((x) => x.id === Number(id)) : { contenu: SC_TEMPLATE };
  formModal({ title: id ? 'Modifier le scénario' : 'Nouveau scénario', values: { ...cur, contenu: JSON.stringify(cur.contenu, null, 2) },
    fields: [{ k: 'titre', label: 'Titre', req: true }, { k: 'niveau', label: 'Niveau / public (ex. L3, ING1)' }, { k: 'description', label: 'Description', type: 'textarea', full: true },
      { k: 'consignes', label: 'Consignes pour les apprentis', type: 'textarea', full: true },
      { k: 'contenu', label: 'Contenu (JSON : equipements, stocks, interventions, plans)', type: 'textarea', full: true, req: true }],
    onSubmit: async (d) => { if (id) await api('scenarios/' + id, 'PUT', d); else await api('scenarios', 'POST', d); closeModal(); toast('Enregistré'); render(); } });
}

async function vRgpd() {
  const d = await api('rgpd/registre');
  view(`<div class="pagehead"><h1>Registre des traitements (RGPD)</h1><button class="btn sec noprint" data-act="print">Imprimer / PDF</button></div>
   ${d.a_valider ? `<div class="sbbanner" role="note"><b>Document de travail.</b> ${esc(d.note)}</div>` : ''}
   <div class="card"><dl class="dl"><dt>Responsable de traitement</dt><dd>${esc(d.responsable)}</dd><dt>Délégué à la protection des données</dt><dd>${esc(d.dpo)}</dd><dt>Hébergement</dt><dd>${esc(d.hebergement)}</dd><dt>Sous-traitants</dt><dd>${esc(d.sous_traitants)}</dd><dt>Dernière mise à jour</dt><dd>${esc(fmtDate(d.maj))}</dd></dl></div>
   ${d.traitements.map((t) => `<div class="card" style="margin-top:1rem"><h2>${esc(t.id)} · ${esc(t.nom)}</h2><dl class="dl"><dt>Finalité</dt><dd>${esc(t.finalite)}</dd><dt>Base légale</dt><dd>${esc(t.base_legale)}</dd><dt>Personnes concernées</dt><dd>${esc(t.personnes)}</dd><dt>Données traitées</dt><dd>${esc(t.donnees)}</dd><dt>Destinataires</dt><dd>${esc(t.destinataires)}</dd><dt>Durée de conservation</dt><dd>${esc(t.conservation)}</dd><dt>Mesures de sécurité</dt><dd>${esc(t.securite)}</dd></dl></div>`).join('')}
   <div class="card" style="margin-top:1rem"><h2>Droits des personnes et moyens de les exercer</h2>${table([{ label: 'Droit', k: 'droit' }, { label: 'Dans l’application', k: 'moyen' }], d.droits)}</div>`);
}
async function vJournal() {
  const rows = await api('journal');
  view(`<div class="pagehead"><h1>Journal d’activité</h1>${can('users') ? '<button class="btn sec" data-act="jr-verif">Vérifier l’intégrité</button>' : ''}</div><p class="small">300 dernières actions. Le journal est inaltérable : chaque ligne est chaînée à la précédente par une empreinte et la base refuse toute modification ou suppression.</p><p id="jr-res" class="small" role="status"></p>${table([{ label: 'Date', h: (r) => fmtDT(r.created_at) }, { label: 'Utilisateur', k: 'utilisateur' }, { label: 'Action', k: 'action' }, { label: 'Objet', h: (r) => `${esc(r.entite)}${r.entite_id ? ' #' + r.entite_id : ''}` }, { label: 'Détail', k: 'detail' }], rows)}`);
}

/* ---------- Actions (délégation d'événements) ---------- */
const askDel = (what) => confirm(`Supprimer définitivement ${what} ?`);
const A = {
  close: () => closeModal(),
  'rgpd-export': async (d) => {
    const data = await api('users/' + d.id + '/rgpd');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = `rgpd-utilisateur-${d.id}-${ymd(new Date())}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('Export téléchargé');
  },
  'rgpd-anon': async (d) => {
    if (!confirm('Anonymiser ce compte ?\n\nLe nom, l’adresse e-mail et la signature seront effacés de façon IRRÉVERSIBLE et le compte désactivé. Les interventions restent rattachées à un compte « Anonymisé ». Le journal d’activité conserve l’identité figée.')) return;
    try { await api('users/' + d.id + '/anonymiser', 'POST'); closeModal(); toast('Compte anonymisé'); render(); } catch (err) { formErr('#ferr', err.message); }
  },
  cloche: async () => {
    const r = await api('alertes');
    openModal(`${head('Notifications')}${r.items.length ? `<ul class="alertes">${r.items.map((x) => `<li><button type="button" class="alerte ${x.lu ? 'lue' : ''}" data-act="alerte-open" data-id="${x.id}" data-cible="${x.cible}" data-cid="${x.cible_id}">${x.lu ? '' : '<span class="badge b-warn">Nouveau</span> '}${esc(x.titre)}<span class="small">${fmtDT(x.created_at)}</span></button></li>`).join('')}</ul>` : '<p>Aucune notification.</p>'}
      <div class="actions"><button type="button" class="btn sec" data-act="notif">Réglages e-mail</button>${r.non_lues ? '<button type="button" class="btn" data-act="alerte-lues">Tout marquer comme lu</button>' : ''}</div>`);
  },
  'alerte-open': async (d) => { await api('alertes/lu', 'POST', { id: d.id }); closeModal(); majCloche(); await (d.cible === 'achat' ? daOpen(d.cid) : ivOpen(d.cid)); },
  'alerte-lues': async () => { await api('alertes/lu', 'POST', {}); closeModal(); majCloche(); toast('Notifications marquées comme lues'); },
  'mfa-setup': () => mfaSetup(),
  'mfa-done': async () => { closeModal(); toast('Double authentification activée'); await boot(); },
  mfa: async () => {
    const st = await api('auth/mfa');
    if (!st.actif) return mfaSetup();
    formModal({ title: 'Double authentification', submit: 'Générer de nouveaux codes de secours',
      note: `Activée : ${st.codes_restants} code(s) de secours restant(s). Pour modifier ce réglage, confirmez avec votre mot de passe et un code de vérification (ou de secours).`,
      fields: [{ k: 'password', label: 'Votre mot de passe', type: 'password', req: true, ac: 'current-password' }, { k: 'code', label: 'Code de vérification ou de secours', req: true, ac: 'one-time-code' }],
      extra: st.obligatoire ? '' : '<div class="actions" style="justify-content:flex-start"><button type="button" class="btn sec danger" data-act="mfa-off">Désactiver la double authentification</button></div>',
      onSubmit: async (d) => { const r = await api('auth/mfa/codes', 'POST', d); mfaCodes(r.codes, false); } });
  },
  'mfa-off': async () => {
    const f = $('#f'); const d = { password: f.elements.password.value, code: f.elements.code.value };
    if (!d.password || !d.code) return formErr('#ferr', 'Renseignez votre mot de passe et un code de vérification');
    if (!confirm('Désactiver la double authentification ? Votre compte sera moins protégé.')) return;
    try { await api('auth/mfa/disable', 'POST', d); closeModal(); toast('Double authentification désactivée'); } catch (err) { formErr('#ferr', err.message); }
  },
  'jr-verif': async () => {
    const out = $('#jr-res'); out.textContent = 'Vérification en cours…';
    const v = await api('journal/verification');
    out.className = 'small ' + (v.ok ? '' : 'err');
    out.textContent = v.ok ? `✔ Chaîne intègre : ${v.total} lignes vérifiées. Empreinte de tête ${v.tete} — notez-la pour pouvoir détecter plus tard une suppression en fin de journal.` : `⚠ Rupture détectée à la ligne n° ${v.premiere_rupture.id} (${fmtDT(v.premiere_rupture.created_at)}) : le journal a été altéré à partir de ce point.`;
  },
  logout: async () => { await api('auth/logout', 'POST'); S.user = null; location.hash = ''; await boot(); },
  pw: () => formModal({ title: 'Changer mon mot de passe', fields: [{ k: 'current', label: 'Mot de passe actuel', type: 'password', req: true }, { k: 'next', label: 'Nouveau mot de passe (10 caractères min.)', type: 'password', req: true }, { k: 'again', label: 'Confirmer', type: 'password', req: true }],
    onSubmit: async (d) => { if (d.next !== d.again) throw new Error('Les deux mots de passe diffèrent'); await api('auth/password', 'POST', d); closeModal(); toast('Mot de passe modifié'); } }),
  seg: (d) => { F[d.v][d.k] = d.val; if ('limit' in F[d.v]) F[d.v].limit = PAGE; render(); },
  more: (d) => { F[d.v].limit += PAGE; render(); },
  notif: async () => {
    const st = await api('auth/notif');
    formModal({ title: 'Notifications par e-mail', values: { actif: st.actif }, submit: 'Enregistrer',
      note: st.avec_email ? (st.configure ? 'Un récapitulatif est envoyé les jours ouvrés, seulement s’il y a quelque chose à traiter : interventions et plans qui vous sont assignés, et selon votre profil les demandes, stocks sous seuil et validations.' : 'L’envoi d’e-mails n’est pas encore activé par l’administrateur.') : 'Votre compte n’a pas d’adresse e-mail : aucune notification ne peut vous être envoyée.',
      fields: [{ k: 'actif', label: 'Recevoir le récapitulatif quotidien par e-mail', type: 'checkbox', full: true }],
      onSubmit: async (d) => { await api('auth/notif', 'PUT', { actif: !!d.actif }); closeModal(); toast('Préférence enregistrée'); } });
  },
  'mail-test': async () => { const r = await api('notifications/test', 'POST', {}); toast('E-mail de test envoyé à ' + r.destinataire); render(); },
  'stat-j': (d) => { S.statJ = d.j; render(); },
  'cout-dim': (d) => { S.coutDim = d.dim; render(); },
  'sec-edit-c': async (d) => { S.secRows = await api('sections'); S.secFos = can('users') ? (await api('users')).filter((u) => u.role === 'formateur' && u.actif) : []; secForm(d.id); },
  'cout-an': (d) => { S.coutAn = d.an; render(); },
  'taux-save': async () => { await api('parametres', 'PUT', { taux_horaire_defaut: $('#taux-def').value }); toast('Taux horaire enregistré : il s’applique aux interventions clôturées à partir de maintenant'); render(); },
  'bud-new': () => budForm(), 'bud-edit': (d) => budForm(d),
  'export': async (d) => {
    const res = await fetch(`/api/export/${d.t}${d.an ? '?annee=' + d.an : ''}`, { credentials: 'same-origin', headers: { 'x-requested-with': 'gmao', ...(S.sb ? { 'x-sandbox': S.sb } : {}) } });
    if (!res.ok) throw new Error('Export impossible');
    const url = URL.createObjectURL(await res.blob()); const a = document.createElement('a'); a.href = url; a.download = `gmao-${d.t}-${ymd(new Date())}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  },
  'iv-chrono-start': (d) => { store.set(chronoKey(d.id), String(Date.now())); ivOpen(d.id); },
  'iv-chrono-cancel': (d) => { store.set(chronoKey(d.id), ''); ivOpen(d.id); },
  'iv-chrono-stop': async (d) => {
    const t0 = Number(store.get(chronoKey(d.id)) || 0); if (!t0) return;
    const add = Math.max(0.05, Math.round(((Date.now() - t0) / 3600000) * 20) / 20); const cur = Number(($('#tx-h') || {}).value) || 0;
    await api('interventions/' + d.id, 'PUT', { duree_heures: Math.round((cur + add) * 100) / 100 }); store.set(chronoKey(d.id), ''); toast(`+ ${num(add)} h ajoutées`); ivOpen(d.id);
  },
  'iv-temps': async (d) => { await api('interventions/' + d.id, 'PUT', { duree_heures: $('#tx-h').value, cout_externe: $('#tx-e').value, prestataire: $('#tx-p').value }); toast('Temps et coûts enregistrés'); ivOpen(d.id); },
  'cal-nav': (d) => { const n = new Date(); const c = Number(d.d) === 0 ? { y: n.getFullYear(), m: n.getMonth() } : (() => { const x = new Date(S.cal.y, S.cal.m + Number(d.d), 1); return { y: x.getFullYear(), m: x.getMonth() }; })(); S.cal = c; render(); },
  'cal-day': (d) => calDay(d.date),
  'cal-open': (d) => { if (d.kind === 'iv') ivOpen(d.id); else { closeModal(); plForm(d.id); } },
  csv: (d) => csvExport(d.n),
  print: () => window.print(),
  'eq-import': () => eqImport(), 'eq-import-check': () => eqImportCheck(), 'eq-import-run': () => eqImportSend(false), 'eq-import-tpl': () => eqImportTpl(),
  'eq-new': () => eqForm(), 'eq-open': (d) => eqOpen(d.id), 'eq-edit': (d) => eqForm(d.id),
  'eq-del': async (d) => { if (askDel('cet équipement (ses interventions sont conservées)')) { await api('equipements/' + d.id, 'DELETE'); closeModal(); toast('Supprimé'); render(); } },
  'st-new': () => stForm(), 'st-open': (d) => stOpen(d.id), 'st-edit': (d) => stForm(d.id),
  'st-del': async (d) => { if (askDel('cet article')) { await api('stocks/' + d.id, 'DELETE'); closeModal(); toast('Supprimé'); render(); } },
  'doc-dl': async (d) => {
    const res = await fetch(`/api/documents/${d.id}/fichier`, { credentials: 'same-origin', headers: { 'x-requested-with': 'gmao', ...(S.sb ? { 'x-sandbox': S.sb } : {}) } });
    if (!res.ok) throw new Error('Téléchargement impossible');
    const url = URL.createObjectURL(await res.blob()); const a = document.createElement('a'); a.href = url; a.download = d.nom; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  },
  'doc-up': async (d) => {
    let f = $('#docf').files[0] || ($('#docp') && $('#docp').files[0]); if (!f) throw new Error('Choisissez un fichier ou une photo');
    f = await prepImage(f);
    if (f.size > 3 * 1024 * 1024) throw new Error('Fichier trop volumineux (3 Mo maximum)');
    const res = await fetch(`/api/documents?entite=${d.ent}&id=${d.id}&nom=${encodeURIComponent(f.name)}`, { method: 'POST', credentials: 'same-origin', headers: { 'x-requested-with': 'gmao', 'content-type': 'application/octet-stream', ...(S.sb ? { 'x-sandbox': S.sb } : {}) }, body: f });
    const j = await res.json().catch(() => ({})); if (!res.ok) throw new Error(j.error || 'Envoi impossible');
    toast('Document ajouté'); if (d.ent === 'equipement') await eqOpen(d.id); else await ivOpen(d.id);
  },
  'doc-del': async (d) => { if (askDel('ce document')) { await api('documents/' + d.id, 'DELETE'); toast('Document supprimé'); if (d.ent === 'equipement') await eqOpen(d.eid); else await ivOpen(d.eid); } },
  'st-tr': async (d) => {
    const q = Number($('#tq').value.replace(',', '.')); if (!q || q <= 0) throw new Error('Saisissez une quantité positive');
    await api(`stocks/${d.id}/transfert`, 'POST', { de: $('#tde').value, vers: $('#tvr').value, quantite: q }); toast('Transfert enregistré'); await stOpen(d.id); render();
  },
  'st-mv': async (d) => {
    const q = Number($('#mq').value.replace(',', '.')); if (!q || q <= 0) throw new Error('Saisissez une quantité positive');
    await api(`stocks/${d.id}/mouvement`, 'POST', { delta: q * Number(d.sign), motif: $('#mm').value, zone_id: $('#mz').value }); toast('Mouvement enregistré'); await stOpen(d.id); render();
  },
  'geo-get': async () => { const st = $('#geo-st'); if (st) st.textContent = 'Recherche de la position…'; try { Object.assign(GEO, await geoLocate()); const la = $('#f_lat'), lo = $('#f_lon'); if (la && lo) { la.value = GEO.lat.toFixed(6); lo.value = GEO.lon.toFixed(6); } geoShow(); } catch (e) { if (st) st.textContent = ''; toast(e.message); } },
  'geo-clear': () => { Object.assign(GEO, { lat: null, lon: null, precision: null }); geoShow(); },
  'sig-clear': () => sigClear(), 'sig-name': () => sigFromName(),
  'iv-sign': (d) => { openModal(`${head('Signature du demandeur')}<div id="sgf">${sigBlock(`${S.user.prenom || ''} ${S.user.nom || ''}`.trim())}<div id="ferr" role="alert"></div><div class="actions"><button type="button" class="btn sec" data-act="iv-open" data-id="${d.id}">Annuler</button><button type="button" class="btn" data-act="iv-sign-ok" data-id="${d.id}">Enregistrer la signature</button></div></div>`); sigInit(); },
  'iv-sign-ok': async (d) => { try { if (!(await sigSend(d.id))) return formErr('#ferr', 'Dessinez la signature ou utilisez « Signer avec mon nom »'); } catch (e) { return formErr('#ferr', e.message); } toast('Signature enregistrée'); await ivOpen(d.id); render(); },
  'iv-accepter': (d) => formModal({ title: `Accepter la demande #${d.id}`, submit: 'Accepter et planifier', fields: [{ k: 'date_prevue', label: 'Date prévue', type: 'date' }, { k: 'assigne_id', label: 'Assigner à', type: 'select', options: userOpts() }],
    onSubmit: async (v) => { await api(`interventions/${d.id}/decision`, 'POST', { action: 'accepter', ...v }); toast('Demande acceptée'); await ivOpen(d.id); render(); } }),
  'iv-refuser': (d) => formModal({ title: `Refuser la demande #${d.id}`, submit: 'Refuser la demande', fields: [{ k: 'motif', label: 'Motif du refus (communiqué au demandeur)', type: 'textarea', req: true, full: true }],
    onSubmit: async (v) => { await api(`interventions/${d.id}/decision`, 'POST', { action: 'refuser', ...v }); toast('Demande refusée'); await ivOpen(d.id); render(); } }),
  'iv-complement': (d) => formModal({ title: `Demander un complément · #${d.id}`, submit: 'Envoyer la question', fields: [{ k: 'motif', label: 'Que manque-t-il ?', type: 'textarea', req: true, full: true }],
    onSubmit: async (v) => { await api(`interventions/${d.id}/decision`, 'POST', { action: 'complement', ...v }); toast('Complément demandé'); await ivOpen(d.id); render(); } }),
  'iv-repondre': (d) => formModal({ title: `Répondre · #${d.id}`, submit: 'Envoyer', fields: [{ k: 'motif', label: 'Votre réponse', type: 'textarea', req: true, full: true }],
    onSubmit: async (v) => { await api(`interventions/${d.id}/decision`, 'POST', { action: 'repondre', ...v }); toast('Réponse envoyée'); await ivOpen(d.id); render(); } }),
  'iv-da': (d) => { closeModal(); daForm(null, { objet: `Pièces pour l’intervention #${d.id} — ${d.t}` }); },
  'iv-new': (d) => ivForm(null, d.eq), 'iv-open': (d) => ivOpen(d.id), 'iv-edit': (d) => ivForm(d.id),
  'iv-del': async (d) => { if (askDel('cette intervention')) { await api('interventions/' + d.id, 'DELETE'); closeModal(); toast('Supprimée'); render(); } },
  'iv-status': async (d) => {
    if (d.s === 'terminee') {
      formModal({ title: `Clôturer l’intervention #${d.id}`, fields: [{ k: 'duree_heures', label: 'Durée passée (heures)', type: 'number' }, { k: 'commentaire_cloture', label: 'Compte rendu', type: 'textarea', full: true }],
        onSubmit: async (v) => { await api('interventions/' + d.id, 'PUT', { ...v, statut: 'terminee' }); toast('Intervention clôturée'); await ivOpen(d.id); render(); } });
    } else { await api('interventions/' + d.id, 'PUT', { statut: d.s }); await ivOpen(d.id); render(); }
  },
  'iv-comment': async (d) => { const t = $('#cm').value.trim(); if (!t) return; await api(`interventions/${d.id}/commentaires`, 'POST', { texte: t }); await ivOpen(d.id); },
  'iv-piece': async (d) => { await api(`interventions/${d.id}/pieces`, 'POST', { stock_id: $('#ps').value, quantite: $('#pq').value, zone_id: $('#pz').value }); toast('Consommation enregistrée'); await ivOpen(d.id); },
  'cpt-new': (d) => cptForm(null, d.eq, d.eq), 'cpt-edit': (d) => cptForm(d.id, null, d.eq), 'cpt-rel': (d) => cptRelForm(d.id, d.eq), 'cpt-hist': (d) => cptHist(d.id),
  'cpt-del': async (d) => { if (askDel('ce compteur et son historique')) { await api('compteurs/' + d.id, 'DELETE'); toast('Compteur supprimé'); render(); if (d.eq) eqOpen(d.eq); } },
  'pl-new': (d) => plForm(null, d.eq, d.date), 'pl-edit': (d) => plForm(d.id),
  'pl-del': async (d) => { if (askDel('ce plan')) { await api('plans/' + d.id, 'DELETE'); render(); } },
  'pl-gen': async (d) => { const r = await api(`plans/${d.id}/generer`, 'POST'); toast(`Intervention #${r.intervention_id} créée`); render(); },
  'pl-gen-all': async () => { const r = await api('plans/generer-dus', 'POST'); toast(`${r.generees} intervention(s) générée(s)`); render(); },
  'ref-new': (d) => refForm(d.t, null, d.site ? { lieu_id: d.site } : d.parent ? { parent_id: d.parent } : {}), 'ref-edit': (d) => refForm(d.t, d.id),
  'map-mode': () => { store.set('marcel_map2d', store.get('marcel_map2d') === '1' ? '0' : '1'); render(); },
  'map-pick': (d) => {
    const list = S.syn || []; const i = list.findIndex((x) => String(x.id) === String(d.id)); if (i < 0) return;
    S.mapSel = list[i].id;
    document.querySelectorAll('.msite').forEach((g) => { const on = g.dataset.site === String(d.id); g.classList.toggle('on', on); const b = g.querySelector('.mtag'); if (b) b.setAttribute('aria-pressed', on); });
    document.querySelectorAll('.srow').forEach((r) => { const on = r.dataset.id === String(d.id); r.classList.toggle('on', on); r.setAttribute('aria-pressed', on); });
    const w = $('[data-world]'); if (w) w.style.cssText = mapCam(mapPos(list[i], i));
    const p = $('[data-mpanel]'); if (p) p.innerHTML = mapPanel(list[i]);
  },
  'cat-dom': (d, el) => {
    el.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === el));
    document.querySelectorAll('.crow').forEach((r) => { r.hidden = !!d.d && r.dataset.dom !== d.d; });
  },
  'ref-del': async (d) => { if (askDel('cet élément')) { await api(`${d.t}/${d.id}`, 'DELETE'); render(); } },
  'sec-new': () => secForm(), 'sec-edit': (d) => secForm(d.id), 'sec-del': async (d) => { if (confirm('Supprimer cette section ?')) { await api('sections/' + d.id, 'DELETE'); toast('Section supprimée'); render(); } },
  'us-new': () => usForm(), 'us-edit': (d) => usForm(d.id),
  scan: () => scan(),
  'us-quick': () => quickForm(),
  'pr-ok': async (d) => { await api(`propositions/${d.id}/valider`, 'POST', {}); toast('Modification validée et appliquée'); await shell(); render(); },
  'pr-no': (d) => refuseForm(d.id),
  'pr-back': async (d) => { await api(`propositions/${d.id}/retirer`, 'POST', {}); toast('Proposition retirée'); render(); },
  'pr-all': async () => {
    const todo = (S.props || []).filter((r) => r.statut === 'en_attente'); if (!confirm(`Valider les ${todo.length} propositions affichées ?`)) return;
    let ok = 0; for (const r of todo) { try { await api(`propositions/${r.id}/valider`, 'POST', {}); ok++; } catch { /* reste en attente avec son erreur */ } }
    toast(`${ok}/${todo.length} propositions appliquées`); await shell(); render();
  },
  consignes: () => openModal(`${head('Consignes')}<h3>${esc(S.sandbox.nom)}</h3><p style="white-space:pre-wrap">${esc(S.sandbox.description || '')}</p><p style="white-space:pre-wrap">${esc(S.sandbox.consignes || '')}</p><div class="actions"><button class="btn" data-act="close">Compris</button></div>`),
  'sb-new': () => sbForm(),
  'sb-members': async (d) => {
    const rows = await api(`sandboxes/${d.id}/membres`); const sb = (S.sbRows || []).find((x) => x.id === Number(d.id)) || {};
    openModal(`${head('Membres · ' + esc(sb.nom || ''))}<p class="small">Section ${esc(sb.section || '')}. Cochez les apprentis de ce projet ; un apprenti coché ici quitte son projet actuel.</p>
     <form id="mb"><ul class="rolehelp" style="list-style:none;padding:0">${rows.map((u) => `<li><label><input type="checkbox" name="m" value="${u.id}" ${u.sandbox_id === Number(d.id) ? 'checked' : ''}> ${esc(u.nom)} <span class="small">${u.projet && u.sandbox_id !== Number(d.id) ? '(actuellement : ' + esc(u.projet) + ')' : u.projet ? '' : '(parc réel)'}</span></label></li>`).join('')}</ul>
     <div class="actions"><button type="button" class="btn sec" data-act="close">Annuler</button><button class="btn" type="submit">Enregistrer</button></div></form>`);
    $('#mb').onsubmit = async (e) => { e.preventDefault(); const ids = [...document.querySelectorAll('#mb input[name=m]:checked')].map((x) => x.value); await api(`sandboxes/${d.id}/membres`, 'PUT', { ids }); closeModal(); toast('Membres enregistrés'); render(); };
  },
  'sb-free': async (d) => { if (confirm('Libérer la section ? Ses apprentis quittent ce projet et reviennent sur le parc réel (modifications soumises à validation).')) { const r = await api(`sandboxes/${d.id}/liberer`, 'POST', {}); toast(`${r.liberes} apprenti(s) libéré(s)`); render(); } },
  'sb-open': async (d) => { S.sb = d.id; store.set('marcel_sb', d.id); location.hash = '#/dashboard'; await boot(); },
  'sb-bilan': (d) => sbBilan(d.id),
  'sb-reset': async (d) => { if (confirm('Réinitialiser ce bac à sable ? Tout le travail des apprentis sera effacé et le scénario de départ restauré.')) { await api(`sandboxes/${d.id}/reset`, 'POST', {}); toast('Bac à sable réinitialisé'); render(); } },
  'sb-toggle': async (d) => { const r = S.sbRows.find((x) => x.id === Number(d.id)); await api('sandboxes/' + d.id, 'PUT', { actif: !r.actif }); await shell(); onHash(); },
  'sb-del': async (d) => { if (askDel('ce bac à sable, ses données et ses comptes apprentis')) { await api('sandboxes/' + d.id, 'DELETE'); if (String(S.sb) === String(d.id)) { S.sb = null; store.set('marcel_sb', null); await boot(); } else { await shell(); onHash(); } } },
  'sc-new': () => scForm(), 'sc-edit': (d) => scForm(d.id),
  'sc-del': async (d) => { if (askDel('ce scénario')) { await api('scenarios/' + d.id, 'DELETE'); render(); } },
  'us-del': async (d) => { if (askDel('ce compte')) { await api('users/' + d.id, 'DELETE'); render(); } },
};
document.addEventListener('click', async (e) => {
  if (e.target.classList && e.target.classList.contains('overlay')) return closeModal();
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (el.dataset.act === 'skip') { e.preventDefault(); const v = $('#view'); if (v) v.focus(); return; } // lien d'évitement : ne touche pas à l'adresse (routage par #/…)
  const fn = A[el.dataset.act]; if (!fn) return;
  try { await fn(el.dataset, el); } catch (err) { toast(err.message); if (err.status === 401) boot(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if ($('#modal').firstChild) closeModal(); return; }
  // Lignes de tableau et jours du calendrier cliquables : Entrée ou Espace = clic (sauf si le focus est sur un contrôle interne).
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('tr[data-act][tabindex], .day[data-act][tabindex]')) { e.preventDefault(); e.target.click(); }
});
function mapFit() {
  const st = document.querySelector('.stage3d'); if (!st) return;
  const w = st.clientWidth, h = st.clientHeight; if (!w || !h) return;
  st.style.setProperty('--fit', Math.max(0.45, Math.min(1.05, w / 1000, h / 560)).toFixed(3));
}
window.addEventListener('resize', mapFit);
let tiltT = 0;
document.addEventListener('mousemove', (e) => {
  const st = e.target.closest && e.target.closest('.stage3d'); if (!st) return;
  const t = Date.now(); if (t - tiltT < 50) return; tiltT = t;
  const r = st.getBoundingClientRect();
  st.style.setProperty('--rx', ((e.clientY - r.top) / r.height - 0.5) * -7 + 'deg'); st.style.setProperty('--rz', ((e.clientX - r.left) / r.width - 0.5) * 12 + 'deg');
});
document.addEventListener('mouseout', (e) => { const st = e.target.closest && e.target.closest('.stage3d'); if (st && !st.contains(e.relatedTarget)) { st.style.setProperty('--rx', '0deg'); st.style.setProperty('--rz', '0deg'); } });
function applyFilter(el) {
  const [v, k] = el.dataset.filter.split('.');
  let val = el.value;
  if (v === 'iv' && k === 'statut' && val === '') val = 'ouvertes';
  F[v][k] = val; if ('limit' in F[v]) F[v].limit = PAGE; render();
}
let timer;
document.addEventListener('input', (e) => { const el = e.target; if (el.dataset && el.dataset.filter && el.type === 'search') { clearTimeout(timer); timer = setTimeout(() => applyFilter(el), 250); } });
document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset && el.dataset.filter && el.tagName === 'SELECT') applyFilter(el);
  if (el.dataset && el.dataset.ivck) {
    const id = el.dataset.ivck; const boxes = [...document.querySelectorAll(`[data-ivck="${id}"]`)];
    const cl = boxes.map((b) => ({ t: b.parentElement.querySelector('span').textContent, ok: b.checked }));
    try { await api('interventions/' + id, 'PUT', { checklist: cl }); const p = $('#ckp'); if (p) p.textContent = `${cl.filter((x) => x.ok).length}/${cl.length}`; } catch (err) { el.checked = !el.checked; toast(err.message); }
    return;
  }
  if (el.dataset && 'an' in el.dataset) { S.coutAn = el.value; render(); return; }
  if (el.dataset && 'sitesel' in el.dataset) { S.site = el.value || ''; store.set('marcel_site', S.site); render(); return; }
  if (el.dataset && 'sbsel' in el.dataset) { S.sb = el.value || null; store.set('marcel_sb', S.sb); location.hash = '#/dashboard'; await boot(); }
});

/* ---------- Achats : demandes d'achat, réapprovisionnement, fournisseurs, contrats de maintenance ---------- */
Object.assign(L, {
  statutDa: { brouillon: 'Brouillon', a_valider: 'À valider', validee: 'Validée', refusee: 'Refusée', commandee: 'Commandée', partielle: 'Partiellement reçue', recue: 'Reçue', annulee: 'Annulée' },
});
L.statutDaFiltre = { ouvertes: 'En cours', ...L.statutDa };
Object.assign(BADGE, { statutDa: { brouillon: '', a_valider: 'b-warn', validee: 'b-mag', refusee: 'b-dark', commandee: 'b-amb', partielle: 'b-amb', recue: 'b-ok', annulee: 'b-dark' } });
DEFAULTS.ac = { tab: 'da', statut: 'ouvertes', q: '' };
F.ac = { ...DEFAULTS.ac };
KEYS.achats = 'ac';
ICONS.achats = '<path d="M3 4h2l2.4 11h10.2l2-8H6.2"/><circle cx="9" cy="20" r="1.2"/><circle cx="17" cy="20" r="1.2"/>';
const achatsOk = () => (can('ach') || can('journal')) && !S.sandbox && !isAppPrenti();
NAV.splice(3, 0, ['achats', 'Achats', achatsOk]);
VIEWS.achats = vAchats;
const eur2 = (n) => Number(n || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const stars = (n) => (n === null || n === undefined ? '—' : `★ ${num(n)}/5`);

/** Champ fournisseur d'un formulaire : liste du référentiel si le profil y a accès, sinon texte libre. */
const frnField = () => (S.frnOpts ? { k: 'fournisseur_id', label: 'Fournisseur', type: 'select', options: S.frnOpts } : { k: 'fournisseur', label: 'Fournisseur' });
/** Fournisseurs et contrats proposés dans les listes déroulantes (vides si le profil n'y a pas accès). */
async function loadFrn() {
  S.frnOpts = null; S.ctrOpts = null;
  if (can('eq.w') || can('st.w') || can('ach') || can('journal')) { try { S.frnOpts = (await api('fournisseurs?actif=true')).map((f) => [f.id, f.nom]); } catch { /* ignore */ } }
  if (can('ach') || can('journal')) { try { S.ctrOpts = (await api('contrats?actif=true')).map((c) => [c.id, c.titre + (c.fournisseur ? ' · ' + c.fournisseur : '')]); } catch { /* ignore */ } }
}
/** Liste déroulante avec l'élément courant même s'il est inactif (sinon l'enregistrement l'effacerait). */
const withCurrent = (opts, id, label) => (opts && id && !opts.some((o) => String(o[0]) === String(id)) ? [...opts, [id, `${label || '#' + id} (inactif)`]] : opts);

async function vAchats() {
  const f = F.ac; const canW = can('ach');
  const tabs = seg('ac', 'tab', [['da', 'Demandes d’achat'], ['sug', 'À commander'], ['frn', 'Fournisseurs'], ['ctr', 'Contrats']]);
  let actions = '', filters = '', body = '';
  if (f.tab === 'sug') {
    const rows = await api('achats/suggestions'); S.sug = rows;
    actions = canW && rows.length ? '<button class="btn" data-act="sug-create">Créer les demandes d’achat</button>' : '';
    filters = `<span class="small">Articles sous leur seuil d’alerte. Quantité proposée : de quoi revenir à 2 × le seuil, commandes en cours déduites. Une demande est créée par fournisseur et par domaine.</span>`;
    body = table([
      ...(canW ? [{ label: 'Commander', h: (r) => `<input type="checkbox" data-sug="${r.id}" checked aria-label="Commander ${esc(r.designation)}">` }] : []),
      { label: 'Article', h: (r) => `<b>${esc(r.designation)}</b><div class="small">${esc(r.reference)}</div>` }, { label: 'Domaine', h: (r) => badge('domaine', r.domaine) },
      { label: 'Stock', h: (r) => `<span class="badge b-warn">${num(r.quantite)} ${esc(r.unite)}</span>` }, { label: 'Seuil', h: (r) => num(r.seuil_alerte) },
      { label: 'Déjà commandé', h: (r) => (r.en_commande ? num(r.en_commande) : '—') }, { label: 'À commander', h: (r) => `<b>${num(r.a_commander)} ${esc(r.unite)}</b>` },
      { label: 'Fournisseur', h: (r) => esc(r.fournisseur || '—') },
    ], rows);
    if (!rows.length) body = '<div class="tablewrap"><div class="empty">Aucun article à réapprovisionner : tous les stocks sont au-dessus de leur seuil.</div></div>';
  } else if (f.tab === 'frn') {
    const rows = await api('fournisseurs?' + qs({ q: f.q }));
    actions = `${can('ref.w') ? '<button class="btn" data-act="frn-new">+ Nouveau fournisseur</button>' : ''}<button class="btn sec" data-act="export" data-t="fournisseurs">⬇ Export CSV</button>`;
    filters = `${search('ac')}${count('fournisseurs', rows.length, 'fournisseur(s)')}`;
    body = table([
      { label: 'Fournisseur', h: (r) => `<b>${esc(r.nom)}</b>${r.actif ? '' : ' <span class="badge b-dark">Inactif</span>'}<div class="small">${esc(r.specialites || '')}</div>` },
      { label: 'Contact', h: (r) => `${esc(r.contact || '')}<div class="small">${esc([r.telephone, r.email].filter(Boolean).join(' · '))}</div>` },
      { label: 'Note', h: (r) => `${stars(r.note_moyenne)}${r.nb_evaluations ? ` <span class="small">(${r.nb_evaluations})</span>` : ''}` },
      { label: 'Contrats actifs', h: (r) => num(r.nb_contrats) },
    ], rows, (r) => `data-act="frn-open" data-id="${r.id}"`);
  } else if (f.tab === 'ctr') {
    const rows = await api('contrats?' + qs({ q: f.q }));
    actions = `${can('ref.w') ? '<button class="btn" data-act="ctr-new">+ Nouveau contrat</button>' : ''}<button class="btn sec" data-act="export" data-t="contrats">⬇ Export CSV</button>`;
    filters = `${search('ac')}${count('contrats', rows.length, 'contrat(s)')}`;
    body = table([
      { label: 'Contrat', h: (r) => `<b>${esc(r.titre)}</b>${r.actif ? '' : ' <span class="badge b-dark">Inactif</span>'}<div class="small">${esc(r.reference || '')}</div>` },
      { label: 'Fournisseur', h: (r) => esc(r.fournisseur || '—') }, { label: 'Domaine', h: (r) => (r.domaine ? badge('domaine', r.domaine) : '—') },
      { label: 'Échéance', h: ctrEch }, { label: 'Délai garanti', h: (r) => (r.sla_delai_h ? num(r.sla_delai_h) + ' h' : '—') },
      { label: 'Montant annuel', h: (r) => (r.montant_annuel ? eur2(r.montant_annuel) : '—') }, { label: 'Équipements', h: (r) => num(r.nb_equipements) },
      { label: 'Délais dépassés', h: (r) => (r.sla_depasses ? `<span class="badge b-warn">${r.sla_depasses}</span>` : '—') },
    ], rows, (r) => `data-act="ctr-open" data-id="${r.id}"`);
  } else {
    const rows = await api('achats?' + qs({ statut: f.statut, q: f.q }));
    actions = `${canW ? '<button class="btn" data-act="da-new">+ Nouvelle demande d’achat</button>' : ''}<button class="btn sec" data-act="export" data-t="achats">⬇ Export CSV</button>`;
    filters = `${sel('ac', 'statut', L.statutDaFiltre, 'Toutes')}${search('ac')}${count('achats', rows.length, 'demande(s)')}`;
    body = table([
      { label: 'N°', h: (r) => `<b>${esc(r.numero)}</b>` }, { label: 'Objet', h: (r) => `${esc(r.objet || '—')} <span class="small">${r.nb_lignes} ligne(s)</span>` },
      { label: 'Fournisseur', h: (r) => esc(r.fournisseur || '—') }, { label: 'Domaine', h: (r) => badge('domaine', r.domaine) }, { label: 'Statut', h: (r) => badge('statutDa', r.statut) },
      { label: 'Demandeur', k: 'demandeur' }, { label: 'Montant HT', h: (r) => `${eur2(r.total)}${r.sans_prix ? ' <span class="small">(prix incomplets)</span>' : ''}` }, { label: 'Créée le', h: (r) => fmtDate(r.created_at) },
    ], rows, (r) => `data-act="da-open" data-id="${r.id}"`);
  }
  view(`<div class="pagehead"><h1>Achats</h1>${actions}</div><div class="filters">${tabs}</div>${filters ? `<div class="filters">${filters}</div>` : ''}${body}`);
}
const ctrEch = (r) => {
  if (!r.date_fin) return '—';
  if (r.expire) return `<span class="badge b-warn">Expiré le ${fmtDate(r.date_fin)}</span>`;
  return r.jours_restants <= 60 ? `<span class="badge b-amb">${fmtDate(r.date_fin)} · J-${r.jours_restants}</span>` : fmtDate(r.date_fin);
};

/* --- Demandes d'achat : saisie --- */
const daRow = (l = {}) => `<tr data-line><td><input class="l-des" aria-label="Désignation" value="${esc(l.designation || '')}"><input type="hidden" class="l-stock" value="${l.stock_id || ''}"></td>
  <td><input class="l-ref" aria-label="Référence" value="${esc(l.reference || '')}" style="width:100px"></td>
  <td><input class="l-qte" type="number" min="0.01" step="any" aria-label="Quantité" value="${l.quantite ?? ''}" style="width:80px"></td>
  <td><input class="l-uni" aria-label="Unité" value="${esc(l.unite || 'u')}" style="width:55px"></td>
  <td><input class="l-prix" type="number" min="0" step="0.01" aria-label="Prix unitaire HT" value="${l.prix_unitaire ?? ''}" style="width:90px"></td>
  <td class="l-tot" style="text-align:right;white-space:nowrap"></td><td><button type="button" class="btn sec sm" data-act="da-del-line" aria-label="Supprimer la ligne">✕</button></td></tr>`;
function daCalc() {
  let tot = 0, sans = 0, n = 0;
  document.querySelectorAll('#da-lines tr').forEach((tr, i) => {
    n++;
    tr.querySelector('.l-des').setAttribute('aria-label', `Désignation, ligne ${i + 1}`); tr.querySelector('.l-ref').setAttribute('aria-label', `Référence, ligne ${i + 1}`);
    tr.querySelector('.l-qte').setAttribute('aria-label', `Quantité, ligne ${i + 1}`); tr.querySelector('.l-uni').setAttribute('aria-label', `Unité, ligne ${i + 1}`);
    tr.querySelector('.l-prix').setAttribute('aria-label', `Prix unitaire HT, ligne ${i + 1}`);
    const q = parseFloat(tr.querySelector('.l-qte').value.replace(',', '.')), p = parseFloat(tr.querySelector('.l-prix').value.replace(',', '.'));
    if (Number.isFinite(p) && Number.isFinite(q)) { tr.querySelector('.l-tot').textContent = eur2(q * p); tot += q * p; } else { tr.querySelector('.l-tot').textContent = '—'; if (tr.querySelector('.l-des').value.trim()) sans++; }
  });
  const t = $('#da-total'); if (t) t.textContent = `${n} ligne(s) · Total HT : ${eur2(tot)}${sans ? ` · ${sans} ligne(s) sans prix` : ''}`;
}
async function daForm(id, preset = {}) {
  const [da, frn, stk] = await Promise.all([id ? api('achats/' + id) : Promise.resolve(null), api('fournisseurs?actif=true').catch(() => []), api('stocks?limit=2000').catch(() => [])]);
  S.daStk = new Map(stk.map((s) => [String(s.id), s]));
  const perim = S.user.perimetre !== 'tous' ? S.user.perimetre : null;
  const v = da || { domaine: preset.domaine || perim || 'pedagogique', fournisseur_id: preset.fournisseur_id || '', objet: preset.objet || '', notes: '', date_souhaitee: '', lignes: preset.lignes || [{}] };
  const frnOpt = withCurrent(frn.map((x) => [x.id, x.nom]), v.fournisseur_id, v.fournisseur);
  const fl = [{ k: 'fournisseur_id', label: 'Fournisseur', type: 'select', options: frnOpt, hint: 'Obligatoire pour passer commande' },
    { k: 'domaine', label: 'Domaine', type: 'select', req: true, options: perim ? [[perim, L.domaine[perim]]] : entries(L.domaine) },
    { k: 'objet', label: 'Objet', ph: 'Ex. Réapprovisionnement consommables atelier', full: true }, { k: 'date_souhaitee', label: 'Livraison souhaitée', type: 'date' }, { k: 'notes', label: 'Notes pour l’acheteur', type: 'textarea', full: true }];
  openModal(`${head(id ? `Modifier ${esc(da.numero)}` : 'Nouvelle demande d’achat')}
   <form id="daf" novalidate><div class="formgrid">${fl.map((x) => fieldHtml(x, v)).join('')}</div>
   <h3>Lignes</h3>
   <div class="filters"><select id="da-stock" aria-label="Article du stock à ajouter"><option value="">Article du stock…</option>${stk.map((s) => `<option value="${s.id}">${esc(s.reference)} · ${esc(s.designation)} (stock ${num(s.quantite)} ${esc(s.unite)})</option>`).join('')}</select>
   <button type="button" class="btn sec sm" data-act="da-add-stock">+ Ajouter l’article</button><button type="button" class="btn sec sm" data-act="da-add-line">+ Ligne libre</button></div>
   <div class="tablewrap"><table><thead><tr><th scope="col">Désignation</th><th scope="col">Référence</th><th scope="col">Quantité</th><th scope="col">Unité</th><th scope="col">Prix unitaire HT</th><th scope="col">Montant</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody id="da-lines">${(v.lignes || []).map(daRow).join('')}</tbody></table></div>
   <p class="small" id="da-total" role="status"></p><div id="ferr" role="alert"></div>
   <div class="actions"><button type="button" class="btn sec" data-act="close">Annuler</button><button class="btn sec" type="submit" data-soum="0">Enregistrer le brouillon</button>${can('ach') ? '<button class="btn" type="submit" data-soum="1">Enregistrer et soumettre à validation</button>' : ''}</div></form>`, true);
  daCalc();
  $('#da-lines').addEventListener('input', daCalc);
  $('#daf').addEventListener('submit', async (e) => {
    e.preventDefault(); const soumettre = !!(e.submitter && e.submitter.dataset.soum === '1');
    const lignes = [...document.querySelectorAll('#da-lines tr')].map((tr) => ({ stock_id: tr.querySelector('.l-stock').value || null, designation: tr.querySelector('.l-des').value, reference: tr.querySelector('.l-ref').value, quantite: tr.querySelector('.l-qte').value, unite: tr.querySelector('.l-uni').value, prix_unitaire: tr.querySelector('.l-prix').value }))
      .filter((l) => l.designation.trim() || l.quantite !== '' || l.stock_id);
    const body = { fournisseur_id: $('#f_fournisseur_id').value || null, domaine: $('#f_domaine').value, objet: $('#f_objet').value, date_souhaitee: $('#f_date_souhaitee').value || null, notes: $('#f_notes').value, lignes };
    const btns = e.target.querySelectorAll('button[type=submit]'); btns.forEach((b) => { b.disabled = true; });
    try {
      let r;
      if (id) { r = await api('achats/' + id, 'PUT', body); if (soumettre) r = await api(`achats/${id}/statut`, 'POST', { statut: 'a_valider' }); }
      else r = await api('achats', 'POST', { ...body, soumettre });
      closeModal(); toast(soumettre ? 'Demande soumise à validation' : 'Brouillon enregistré'); await render(); daOpen(r.id);
    } catch (err) { formErr('#ferr', err.message); btns.forEach((b) => { b.disabled = false; }); }
  });
  const first = $('#f_fournisseur_id'); if (first) first.focus();
}

/* --- Demandes d'achat : fiche et circuit de validation --- */
async function daOpen(id) {
  const da = await api('achats/' + id);
  const v = can('ach.v'), w = can('ach'), mine = da.demandeur_id === S.user.id, st = da.statut, own = w && (mine || v);
  const recu = ['partielle', 'recue'].includes(st) || da.lignes.some((l) => l.quantite_recue > 0);
  const btn = (act, label, cls = 'btn sec', extra = '') => `<button class="${cls}" data-act="${act}" data-id="${id}" ${extra}>${label}</button>`;
  const stBtn = (to, label, cls) => btn('da-statut', label, cls, `data-to="${to}"`);
  const actions = [
    own && ['brouillon', 'refusee'].includes(st) ? btn('da-edit', 'Modifier') : '',
    own && st === 'brouillon' ? stBtn('a_valider', 'Soumettre à validation', 'btn') : '',
    v && ['brouillon', 'a_valider'].includes(st) ? stBtn('validee', 'Valider', 'btn') : '',
    v && st === 'a_valider' ? btn('da-refuse', 'Refuser…', 'btn sec') : '',
    own && st === 'a_valider' ? stBtn('brouillon', 'Repasser en brouillon') : '',
    v && st === 'validee' ? btn('da-order', 'Marquer comme commandée', 'btn') : '',
    w && can('st.w') && ['commandee', 'partielle'].includes(st) ? btn('da-recv', 'Réceptionner…', 'btn') : '',
    (own && ['brouillon', 'a_valider', 'refusee'].includes(st)) || (v && ['validee', 'commandee'].includes(st)) ? btn('da-cancel', 'Annuler la demande', 'btn sec') : '',
    can('del') && ['brouillon', 'refusee', 'annulee'].includes(st) ? btn('da-del', 'Supprimer', 'btn dng') : '',
    '<button class="btn sec noprint" data-act="print">Imprimer / PDF</button>',
  ].filter(Boolean).join('');
  openModal(`${head(`${esc(da.numero)} · ${esc(da.objet || 'Demande d’achat')}`)}
   <div>${badge('statutDa', st)} ${badge('domaine', da.domaine)}</div>
   <dl class="dl"><dt>Fournisseur</dt><dd>${da.fournisseur ? `<b>${esc(da.fournisseur)}</b>${da.fournisseur_email ? ` · <a href="mailto:${esc(da.fournisseur_email)}">${esc(da.fournisseur_email)}</a>` : ''}${da.fournisseur_telephone ? ' · ' + esc(da.fournisseur_telephone) : ''}` : '— (à choisir avant de commander)'}</dd>
   <dt>Demandeur</dt><dd>${esc(da.demandeur || '—')} · ${fmtDate(da.created_at)}</dd><dt>Livraison souhaitée</dt><dd>${fmtDate(da.date_souhaitee)}</dd>
   ${da.valideur ? `<dt>${st === 'refusee' ? 'Refusée par' : 'Validée par'}</dt><dd>${esc(da.valideur)} · ${fmtDT(da.valide_le)}</dd>` : ''}${da.motif_refus ? `<dt>Motif du refus</dt><dd>${esc(da.motif_refus)}</dd>` : ''}
   ${da.numero_commande || da.date_commande ? `<dt>Commande</dt><dd>${esc(da.numero_commande || '—')} · ${fmtDate(da.date_commande)}</dd>` : ''}${da.notes ? `<dt>Notes</dt><dd>${esc(da.notes)}</dd>` : ''}</dl>
   ${table([{ label: 'Désignation', h: (l) => `<b>${esc(l.designation)}</b><div class="small">${esc(l.reference || '')}</div>` }, { label: 'Quantité', h: (l) => `${num(l.quantite)} ${esc(l.unite)}` },
     ...(recu ? [{ label: 'Reçu', h: (l) => `${num(l.quantite_recue)} ${esc(l.unite)}` }] : []), { label: 'Prix unitaire HT', h: (l) => (l.prix_unitaire === null ? '—' : eur2(l.prix_unitaire)) },
     { label: 'Montant HT', h: (l) => (l.prix_unitaire === null ? '—' : eur2(l.quantite * l.prix_unitaire)) }], da.lignes)}
   <p style="text-align:right;margin:.6rem 0"><b>Total HT : ${eur2(da.total)}</b>${da.sans_prix ? `<br><span class="small">${da.sans_prix} ligne(s) sans prix : total incomplet</span>` : ''}</p>
   <div class="actions" style="justify-content:flex-start">${actions}</div>`, true);
}
/** Quantités reçues par ligne ; les articles du stock sont ajoutés au stock (zone au choix). */
async function daRecv(id) {
  const [da, zones] = await Promise.all([api('achats/' + id), api('zones').catch(() => [])]);
  openModal(`${head(`Réception · ${esc(da.numero)}`)}<p class="small">Indiquez ce qui est arrivé. Les lignes liées à un article du stock augmentent le stock dans la zone choisie.</p>
   <form id="rcf" novalidate><div class="tablewrap"><table><thead><tr><th scope="col">Désignation</th><th scope="col">Reste à recevoir</th><th scope="col">Reçu maintenant</th><th scope="col">Zone de stockage</th></tr></thead><tbody>${da.lignes.map((l) => {
    const reste = Math.max(0, l.quantite - l.quantite_recue);
    return `<tr data-id="${l.id}"><td><b>${esc(l.designation)}</b><div class="small">${esc(l.reference || '')}</div></td><td>${num(reste)} ${esc(l.unite)}</td>
      <td><input class="r-qte" type="number" min="0" max="${reste}" step="any" value="${reste}" aria-label="Quantité reçue : ${esc(l.designation)}" style="width:90px" ${reste ? '' : 'disabled'}></td>
      <td>${l.stock_id ? `<select class="r-zone" aria-label="Zone de stockage : ${esc(l.designation)}"><option value="">Zone par défaut / actuelle</option>${zones.filter((z) => z.actif).map((z) => `<option value="${z.id}">${esc(z.nom)}</option>`).join('')}</select>` : '<span class="small">Hors stock</span>'}</td></tr>`;
  }).join('')}</tbody></table></div><div id="ferr" role="alert"></div>
   <div class="actions"><button type="button" class="btn sec" data-act="close">Annuler</button><button class="btn" type="submit">Enregistrer la réception</button></div></form>`, true);
  $('#rcf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const lignes = [...document.querySelectorAll('#rcf tbody tr')].map((tr) => ({ id: tr.dataset.id, quantite: tr.querySelector('.r-qte').value, zone_id: tr.querySelector('.r-zone') ? tr.querySelector('.r-zone').value : undefined })).filter((l) => Number(l.quantite) > 0);
    const b = e.target.querySelector('button[type=submit]'); b.disabled = true;
    try { await api(`achats/${id}/reception`, 'POST', { lignes }); closeModal(); toast('Réception enregistrée'); await render(); daOpen(id); } catch (err) { formErr('#ferr', err.message); b.disabled = false; }
  });
}

/* --- Fournisseurs --- */
async function frnOpen(id) {
  const d = await api(`fournisseurs/${id}/fiche`); const f = d.fournisseur, s = d.stats;
  const kp = (val, label, cls = '') => `<div class="kpi ${cls}"><b>${val}</b><span>${esc(label)}</span></div>`;
  const web = /^https?:\/\//i.test(f.site_web || '') ? `<a href="${esc(f.site_web)}" target="_blank" rel="noopener noreferrer">${esc(f.site_web)}</a>` : esc(f.site_web || '—');
  openModal(`${head(esc(f.nom))}<div>${f.actif ? '<span class="badge b-ok">Actif</span>' : '<span class="badge b-dark">Inactif</span>'} ${stars(f.note_moyenne)}${f.nb_evaluations ? ` <span class="small">(${f.nb_evaluations} évaluation(s))</span>` : ''}</div>
   <dl class="dl"><dt>Contact</dt><dd>${esc(f.contact || '—')}</dd><dt>Téléphone</dt><dd>${f.telephone ? `<a href="tel:${esc(f.telephone.replace(/\s/g, ''))}">${esc(f.telephone)}</a>` : '—'}</dd><dt>E-mail</dt><dd>${f.email ? `<a href="mailto:${esc(f.email)}">${esc(f.email)}</a>` : '—'}</dd>
   <dt>Adresse</dt><dd>${esc(f.adresse || '—')}</dd><dt>Site web</dt><dd>${web}</dd><dt>Spécialités</dt><dd>${esc(f.specialites || '—')}</dd><dt>Notes</dt><dd>${esc(f.notes || '—')}</dd></dl>
   <div class="kpis">${kp(num(s.nb), 'Interventions')}${kp(num(s.terminees), 'Terminées')}${kp(s.delai_moyen_h === null ? '—' : num(s.delai_moyen_h) + ' h', 'Délai moyen demande → clôture')}${kp(eur2(s.cout_externe), 'Sous-traitance facturée')}${kp(num(s.sla_depasses), 'Délais de contrat dépassés', s.sla_depasses ? 'warn' : '')}</div>
   <div class="actions" style="justify-content:flex-start;margin:0 0 1rem">${can('ach') ? `<button class="btn sec" data-act="da-new-frn" data-id="${f.id}">+ Demande d’achat</button>` : ''}${can('ref.w') ? `<button class="btn sec" data-act="frn-edit" data-id="${f.id}">Modifier</button>` : ''}${can('del') ? `<button class="btn dng" data-act="frn-del" data-id="${f.id}">Supprimer</button>` : ''}<button class="btn sec noprint" data-act="print">Imprimer / PDF</button></div>
   <h3>Contrats de maintenance</h3>${table([{ label: 'Contrat', h: (c) => `<b>${esc(c.titre)}</b><div class="small">${esc(c.reference || '')}</div>` }, { label: 'Échéance', h: ctrEch }, { label: 'Délai garanti', h: (c) => (c.sla_delai_h ? num(c.sla_delai_h) + ' h' : '—') }, { label: 'Équipements', h: (c) => num(c.nb_equipements) }], d.contrats, (c) => `data-act="ctr-open" data-id="${c.id}"`)}
   <h3 style="margin-top:1rem">Évaluations</h3>
   ${can('ref.w') || can('ach') ? `<div class="filters noprint"><select id="ev-note" aria-label="Note"><option value="5">5 — Excellent</option><option value="4">4 — Bien</option><option value="3">3 — Correct</option><option value="2">2 — Décevant</option><option value="1">1 — Mauvais</option></select><input id="ev-com" placeholder="Commentaire (facultatif)" aria-label="Commentaire" style="flex:1;min-width:180px"><button class="btn sm" data-act="frn-eval" data-id="${f.id}">Noter</button></div>` : ''}
   ${table([{ label: 'Date', h: (r) => fmtDT(r.created_at) }, { label: 'Note', h: (r) => `${'★'.repeat(r.note)}${'☆'.repeat(5 - r.note)} <span class="sr">${r.note} sur 5</span>` }, { label: 'Commentaire', k: 'commentaire' }, { label: 'Par', k: 'auteur' },
     ...(can('del') ? [{ label: '', h: (r) => `<button class="btn sec sm" data-act="frn-eval-del" data-id="${f.id}" data-ev="${r.id}" aria-label="Supprimer l’évaluation">✕</button>` }] : [])], d.evaluations)}
   <h3 style="margin-top:1rem">Dernières interventions</h3>${table([{ label: '#', k: 'id' }, { label: 'Date', h: (r) => fmtDate(r.date_demande) }, { label: 'Intervention', h: (r) => `${esc(r.titre)}<div class="small">${esc(r.equipement_code ? r.equipement_code + ' · ' + r.equipement_nom : '')}</div>` }, { label: 'Statut', h: (r) => badge('statutIn', r.statut) }, { label: 'Coût externe', h: (r) => (r.cout_externe ? eur2(r.cout_externe) : '—') }], d.interventions, (r) => `data-act="iv-open" data-id="${r.id}"`)}`, true);
}
function frnForm(id) {
  return (id ? api('fournisseurs/' + id) : Promise.resolve({ actif: true })).then((cur) => formModal({ title: id ? 'Modifier le fournisseur' : 'Nouveau fournisseur', values: cur,
    fields: [{ k: 'nom', label: 'Nom', req: true, full: true }, { k: 'contact', label: 'Contact' }, { k: 'telephone', label: 'Téléphone', type: 'tel', ac: 'off' }, { k: 'email', label: 'E-mail', type: 'email' }, { k: 'site_web', label: 'Site web', ph: 'https://…' },
      { k: 'adresse', label: 'Adresse', full: true }, { k: 'specialites', label: 'Spécialités', hint: 'Ex. CVC, électricité, machines-outils', full: true }, { k: 'notes', label: 'Notes', type: 'textarea', full: true }, { k: 'actif', label: 'Fournisseur actif', type: 'checkbox', full: true }],
    onSubmit: async (d) => { if (id) await api('fournisseurs/' + id, 'PUT', d); else await api('fournisseurs', 'POST', d); await loadFrn(); closeModal(); toast('Enregistré'); render(); } }));
}

/* --- Contrats de maintenance --- */
async function ctrOpen(id) {
  const d = await api(`contrats/${id}/fiche`); const c = d.contrat;
  openModal(`${head(esc(c.titre))}<div>${c.actif ? '<span class="badge b-ok">Actif</span>' : '<span class="badge b-dark">Inactif</span>'} ${c.domaine ? badge('domaine', c.domaine) : ''} ${ctrEch(c)}${c.sla_depasses ? ` <span class="badge b-warn">${c.sla_depasses} délai(s) dépassé(s)</span>` : ''}</div>
   <dl class="dl"><dt>Fournisseur</dt><dd>${c.fournisseur_id ? `<button type="button" class="btn sec sm" data-act="frn-open" data-id="${c.fournisseur_id}">${esc(c.fournisseur)}</button>` : '—'}</dd><dt>Référence</dt><dd>${esc(c.reference || '—')}</dd><dt>Périmètre couvert</dt><dd>${esc(c.perimetre || '—')}</dd>
   <dt>Périodicité</dt><dd>${esc(c.periodicite || '—')}</dd><dt>Période</dt><dd>${fmtDate(c.date_debut)} → ${fmtDate(c.date_fin)}</dd><dt>Délai d’intervention garanti</dt><dd>${c.sla_delai_h ? num(c.sla_delai_h) + ' h (de la demande à la clôture d’une panne)' : '—'}</dd>
   <dt>Montant annuel</dt><dd>${c.montant_annuel ? eur2(c.montant_annuel) + ' HT' : '—'}</dd><dt>Notes</dt><dd>${esc(c.notes || '—')}</dd></dl>
   <div class="actions" style="justify-content:flex-start;margin:0 0 1rem">${can('ref.w') ? `<button class="btn sec" data-act="ctr-edit" data-id="${c.id}">Modifier</button><button class="btn sec" data-act="ctr-eq-add" data-id="${c.id}">+ Équipements couverts</button>` : ''}${can('del') ? `<button class="btn dng" data-act="ctr-del" data-id="${c.id}">Supprimer</button>` : ''}<button class="btn sec noprint" data-act="print">Imprimer / PDF</button></div>
   <h3>Équipements couverts (${d.equipements.length})</h3>${table([{ label: 'Équipement', h: (e) => `<b>${esc(e.code)}</b> ${esc(e.nom)}<div class="small">${esc(e.lieu || '')}</div>` }, { label: 'Statut', h: (e) => badge('statutEq', e.statut) },
     ...(can('ref.w') ? [{ label: '', h: (e) => `<button class="btn sec sm" data-act="ctr-eq-del" data-id="${c.id}" data-eq="${e.id}" aria-label="Retirer ${esc(e.code)} du contrat">Retirer</button>` }] : [])], d.equipements)}
   <h3 style="margin-top:1rem">Interventions sur ces équipements</h3>${table([{ label: '#', k: 'id' }, { label: 'Date', h: (r) => fmtDate(r.date_demande) }, { label: 'Intervention', h: (r) => `${esc(r.titre)}<div class="small">${esc(r.equipement_code || '')}</div>` }, { label: 'Type', h: (r) => esc(L.type[r.type]) }, { label: 'Statut', h: (r) => badge('statutIn', r.statut) + (r.sla_depassee ? ' <span class="badge b-warn">Délai dépassé</span>' : '') }], d.interventions, (r) => `data-act="iv-open" data-id="${r.id}"`)}`, true);
}
async function ctrForm(id) {
  const [cur, frn] = await Promise.all([id ? api('contrats/' + id) : Promise.resolve({ actif: true }), api('fournisseurs?actif=true').catch(() => [])]);
  formModal({ title: id ? 'Modifier le contrat' : 'Nouveau contrat de maintenance', values: cur,
    fields: [{ k: 'titre', label: 'Intitulé', req: true, full: true }, { k: 'reference', label: 'Référence / n° de contrat' }, { k: 'fournisseur_id', label: 'Fournisseur', type: 'select', options: withCurrent(frn.map((f) => [f.id, f.nom]), cur.fournisseur_id, cur.fournisseur) },
      { k: 'domaine', label: 'Domaine', type: 'select', options: entries(L.domaine), hint: 'Vide = tous domaines' }, { k: 'periodicite', label: 'Périodicité des visites', list: ['annuelle', 'semestrielle', 'trimestrielle', 'mensuelle'] },
      { k: 'date_debut', label: 'Début', type: 'date' }, { k: 'date_fin', label: 'Fin / échéance', type: 'date', hint: 'Une alerte est envoyée 60 jours avant' },
      { k: 'sla_delai_h', label: 'Délai d’intervention garanti (heures)', type: 'number', hint: 'Une panne non clôturée après ce délai est signalée' }, { k: 'montant_annuel', label: 'Montant annuel (€ HT)', type: 'number' },
      { k: 'perimetre', label: 'Périmètre couvert', hint: 'Ex. chaufferie et CTA du bâtiment B', full: true }, { k: 'notes', label: 'Notes', type: 'textarea', full: true }, { k: 'actif', label: 'Contrat actif', type: 'checkbox', full: true }],
    onSubmit: async (d) => { if (id) await api('contrats/' + id, 'PUT', d); else await api('contrats', 'POST', d); await loadFrn(); closeModal(); toast('Enregistré'); render(); } });
}
async function ctrAddEq(id) {
  const [rows, d] = await Promise.all([api('equipements?limit=2000'), api(`contrats/${id}/fiche`)]);
  const have = new Set(d.equipements.map((e) => e.id)); const list = rows.filter((e) => !have.has(e.id));
  openModal(`${head('Ajouter des équipements au contrat')}<div class="filters"><input id="ce-q" type="search" placeholder="Filtrer…" aria-label="Filtrer les équipements"></div>
   <div id="ce-list" style="max-height:50vh;overflow:auto">${list.map((e) => `<label class="check-row" data-txt="${esc(`${e.code} ${e.nom} ${e.lieu || ''}`.toLowerCase())}"><input type="checkbox" value="${e.id}"> <b>${esc(e.code)}</b> ${esc(e.nom)} <span class="small">${esc(e.lieu || '')}${e.contrat ? ' · contrat actuel : ' + esc(e.contrat) : ''}</span></label>`).join('') || '<div class="empty">Aucun équipement disponible.</div>'}</div>
   <div id="ferr" role="alert"></div><div class="actions"><button type="button" class="btn sec" data-act="close">Annuler</button><button type="button" class="btn" data-act="ctr-eq-save" data-id="${id}">Ajouter la sélection</button></div>`, true);
  $('#ce-q').addEventListener('input', (e) => { const t = e.target.value.trim().toLowerCase(); document.querySelectorAll('#ce-list .check-row').forEach((r) => r.classList.toggle('hidden', !!t && !r.dataset.txt.includes(t))); });
}

Object.assign(A, {
  'da-new': () => daForm(null), 'da-edit': (d) => daForm(d.id), 'da-open': (d) => daOpen(d.id),
  'da-new-frn': (d) => { closeModal(); return daForm(null, { fournisseur_id: d.id }); },
  'da-add-stock': () => {
    const s = S.daStk.get($('#da-stock').value); if (!s) return;
    const sug = Number(s.seuil_alerte) > 0 ? Math.max(1, Math.ceil(2 * Number(s.seuil_alerte) - Number(s.quantite))) : 1;
    $('#da-lines').insertAdjacentHTML('beforeend', daRow({ stock_id: s.id, designation: s.designation, reference: s.reference, unite: s.unite, quantite: sug, prix_unitaire: s.prix_unitaire })); daCalc();
  },
  'da-add-line': () => { $('#da-lines').insertAdjacentHTML('beforeend', daRow({ quantite: 1 })); daCalc(); const r = $('#da-lines tr:last-child .l-des'); if (r) r.focus(); },
  'da-del-line': (d, el) => { el.closest('tr').remove(); daCalc(); },
  'da-statut': async (d) => { await api(`achats/${d.id}/statut`, 'POST', { statut: d.to }); toast(`Demande : ${L.statutDa[d.to].toLowerCase()}`); await render(); daOpen(d.id); },
  'da-refuse': (d) => formModal({ title: 'Refuser la demande d’achat', fields: [{ k: 'motif', label: 'Motif du refus', type: 'textarea', full: true }], submit: 'Refuser', onSubmit: async (x) => { await api(`achats/${d.id}/statut`, 'POST', { statut: 'refusee', motif: x.motif }); closeModal(); toast('Demande refusée'); await render(); daOpen(d.id); } }),
  'da-order': (d) => formModal({ title: 'Marquer comme commandée', values: { date_commande: ymd(new Date()) }, fields: [{ k: 'numero_commande', label: 'N° de bon de commande' }, { k: 'date_commande', label: 'Date de commande', type: 'date' }], submit: 'Confirmer la commande',
    onSubmit: async (x) => { await api(`achats/${d.id}/statut`, 'POST', { statut: 'commandee', numero_commande: x.numero_commande, date_commande: x.date_commande }); closeModal(); toast('Demande marquée comme commandée'); await render(); daOpen(d.id); } }),
  'da-recv': (d) => daRecv(d.id),
  'da-cancel': async (d) => { if (confirm('Annuler cette demande d’achat ?')) { await api(`achats/${d.id}/statut`, 'POST', { statut: 'annulee' }); toast('Demande annulée'); await render(); daOpen(d.id); } },
  'da-del': async (d) => { if (askDel('cette demande d’achat')) { await api('achats/' + d.id, 'DELETE'); closeModal(); toast('Supprimée'); render(); } },
  'sug-create': async () => {
    const ids = new Set([...document.querySelectorAll('[data-sug]:checked')].map((x) => Number(x.dataset.sug)));
    const sel = (S.sug || []).filter((r) => ids.has(r.id)); if (!sel.length) return toast('Cochez au moins un article');
    const groups = new Map(); for (const r of sel) { const k = `${r.fournisseur_id || 0}|${r.domaine}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    let n = 0;
    for (const rows of groups.values()) { await api('achats', 'POST', { fournisseur_id: rows[0].fournisseur_id || null, domaine: rows[0].domaine, objet: 'Réapprovisionnement', lignes: rows.map((r) => ({ stock_id: r.id, quantite: r.a_commander })) }); n++; }
    toast(`${n} demande(s) d’achat créée(s) en brouillon`); F.ac.tab = 'da'; F.ac.statut = 'ouvertes'; render();
  },
  'frn-new': () => frnForm(null), 'frn-edit': (d) => frnForm(d.id), 'frn-open': (d) => frnOpen(d.id),
  'frn-del': async (d) => { if (askDel('ce fournisseur (les fiches qui le citent gardent son nom)')) { await api('fournisseurs/' + d.id, 'DELETE'); await loadFrn(); closeModal(); toast('Supprimé'); render(); } },
  'frn-eval': async (d) => { await api(`fournisseurs/${d.id}/evaluations`, 'POST', { note: $('#ev-note').value, commentaire: $('#ev-com').value }); toast('Évaluation enregistrée'); frnOpen(d.id); },
  'frn-eval-del': async (d) => { if (askDel('cette évaluation')) { await api(`fournisseurs/${d.id}/evaluations/${d.ev}`, 'DELETE'); frnOpen(d.id); } },
  'ctr-new': () => ctrForm(null), 'ctr-edit': (d) => ctrForm(d.id), 'ctr-open': (d) => ctrOpen(d.id),
  'ctr-del': async (d) => { if (askDel('ce contrat (les équipements ne sont plus rattachés)')) { await api('contrats/' + d.id, 'DELETE'); await loadFrn(); closeModal(); toast('Supprimé'); render(); } },
  'ctr-eq-add': (d) => ctrAddEq(d.id),
  'ctr-eq-save': async (d) => {
    const ids = [...document.querySelectorAll('#ce-list input:checked')].map((x) => Number(x.value)); if (!ids.length) return formErr('#ferr', 'Cochez au moins un équipement');
    await api(`contrats/${d.id}/equipements`, 'POST', { ajouter: ids }); toast(`${ids.length} équipement(s) rattaché(s)`); ctrOpen(d.id);
  },
  'ctr-eq-del': async (d) => { await api(`contrats/${d.id}/equipements`, 'POST', { retirer: [Number(d.eq)] }); toast('Équipement retiré du contrat'); ctrOpen(d.id); },
});

/* ---------- Démarrage ---------- */
async function boot() {
  closeModal();
  let me = null;
  try { me = await api('auth/me'); }
  catch (e) { if (e.status === 403 && S.sb) { S.sb = null; store.set('marcel_sb', null); try { me = await api('auth/me'); } catch { me = null; } } }
  S.user = me ? me.user : null; S.caps = me ? me.caps : []; S.sandbox = me ? me.sandbox : null; S.manage = me ? (me.manage || []) : [];
  if (S.user && !can('sandbox')) { S.sb = null; store.set('marcel_sb', null); }
  if (!S.user) { const st = await api('setup').catch(() => ({ needed: false })); return st.needed ? setupScreen() : loginScreen(); }
  if (S.user.must_change_password) return pwScreen();
  if (S.user.mfa_requis) return mfaRequiredScreen();
  await loadRefs(); await shell(); onHash();
}
boot();

// Installation hors ligne de la coquille (voir sw.js)
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
