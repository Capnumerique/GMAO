# MARCEL — GMAO

**M**aintenance des **A**teliers, **R**éparations, **C**ontrôles, **É**quipements et **L**ocaux.
GMAO web (inspirée de DimoMaint MX) pour les équipements pédagogiques (lignes, cellules robots, outillage, matières, stocks) et les bâtiments (chaudière, mobilier…). Charte Promeo.

## Architecture
- **Une seule Neon Function** (`src/index.mjs`) sert l'API (`src/api.mjs`) et le site embarqué (`public/`).
- **Neon Postgres** : `schema.sql` puis `migration-v2.sql` … `migration-v12.sql` dans l'ordre (déjà appliquées en production).
- **GitHub Actions** (`.github/workflows/deploy.yml`) : tests → build → `neon functions deploy`.
- Aucun hébergeur tiers, aucun service payant hors Neon.

## Profils
admin · pilote · technicien · formateur · apprenant · utilisateur · lecteur · prestataire — plus un **périmètre** (tout / pédagogique / bâtiment) et une **date d'expiration** par compte. Verrouillage 15 min après 5 échecs.

## Pédagogie
Bacs à sable isolés (`sandbox_id`), alimentés par un **scénario** (JSON) et/ou une copie du parc réel ; comptes apprenants rattachés à un bac ; bilan par apprenant ; réinitialisation en un clic.

## Terrain
QR code par équipement (lien `#/e/CODE`), planche d'étiquettes imprimable, scan caméra (si le navigateur le permet), bouton « Signaler » mobile, installable (PWA, sans mode hors ligne).

## Mise en service
1. Créer sur GitHub les secrets du dépôt : `NEON_API_KEY` (clé **limitée au projet**), `JWT_SECRET` (≥ 32 caractères aléatoires), `SETUP_CODE`, `CRON_TOKEN`, `BREVO_API_KEY`, `MAIL_FROM`, `MAIL_FROM_NAME`.
2. Pousser sur `main` : le workflow déploie et vérifie `/api/health`.
3. Ouvrir l'URL de la fonction, saisir le `SETUP_CODE` : création du premier administrateur (possible uniquement tant qu'aucun compte n'existe).

URL : `https://br-wild-haze-b99xyita-marcel.compute.c-7.eu-central-1.aws.neon.tech/`  *(motif déduit de la doc Neon — à vérifier dans la console après le premier déploiement)*

## Développement
Guide complet pour reprendre le projet : [`docs/PRISE-EN-MAIN.md`](docs/PRISE-EN-MAIN.md).

`npm ci && npm test` (API testée sur Postgres WASM) · `npm run demo` (serveur local en mémoire sur :8787, code d'initialisation `code123`).

## Préventif automatique
Les plans échus sont générés à l'ouverture du tableau de bord (production), sans doublon. Un déclencheur planifié Neon pourra être ajouté plus tard.
