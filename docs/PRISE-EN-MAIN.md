# MARCEL — Guide de prise en main (développeur)

## 1. Démarrer en 5 minutes
```bash
npm ci
npm test        # ~350 tests, API sur Postgres WASM (PGlite), aucun accès réseau
npm run demo    # serveur local en mémoire : http://localhost:8787  (code d'initialisation : code123)
```
Prérequis : Node 24. Aucune base ni compte externe nécessaire pour développer.

## 2. Architecture
| Élément | Rôle |
|---|---|
| `src/index.mjs` | Point d'entrée de la Neon Function : sert `/api/*` et les fichiers de `public/` |
| `src/api.mjs` (~1 500 lignes) | Toute l'API : authentification, droits, ressources CRUD génériques (`RES`), routes métier (coûts, budgets, exports CSV, synthèse des sites, notifications) |
| `public/app.js` | Application web mono-page en JavaScript natif (pas de framework) : routage par `#/…`, vues `vXxx()`, actions `A['nom']` déclenchées par `data-act` |
| `public/style.css` | Charte Promeo (variables CSS `--brand`, `--deep`, `--sky`, `--red`, `--amber`) |
| `schema.sql` + `migration-vN.sql` | Base PostgreSQL (Neon). Les migrations s'appliquent dans l'ordre ; **v7 est volontairement exclue des tests** |
| `test/` | `run.mjs` (tests), `shim.mjs` (PGlite + chargement des migrations), `serve.mjs` (démo locale) |
| `scripts/build.mjs` | Embarque `public/` dans un seul fichier déployable (esbuild) |
| `.github/workflows/` | `deploy.yml` (tests → build → déploiement → contrôle `/api/health`), `notifications.yml` (déclenchement planifié des e-mails) |

## 3. Concepts à connaître
- **Droits** : rôles (admin, responsable, pilote, technicien, formateur, apprenant, lecteur, prestataire) → capacités (`BASE_CAPS`) + **périmètre** (tout / pédagogique / bâtiment). Toute requête de liste passe par `whereOf(ctx, ressource)` ; ne jamais écrire une requête sans.
- **Bacs à sable** : colonne `sandbox_id` + en-tête `x-sandbox`. Un apprenti en mode production ne modifie rien directement : ses actions deviennent des **propositions** (HTTP 202).
- **CSRF** : tout appel `/api/*` modifiant doit porter l'en-tête `x-requested-with: gmao`.
- **Stocks** : `stocks.quantite` = somme de `stock_niveaux` par zone de stockage.
- **Coûts** : taux horaire par défaut (`parametres`) ou par section ; le taux est **figé à la clôture** de l'intervention (`interventions.taux_horaire`). Coût = pièces + main-d'œuvre + externe.
- **Sites** : `lieux` sans `parent_id` = site (avec `lat`/`lon` pour la carte 3D) ; avec `parent_id` = espace. `GET /api/sites/synthese` alimente la carte et la page d'un site.
- **Carte 3D** : CSS 3D pur (aucune bibliothèque), voir `map3d()` dans `public/app.js` et le bloc « v12 » de `style.css`. Le bouton « Vue simple » est le repli pour les postes anciens.

## 4. Ajouter une fonctionnalité (méthode)
1. Besoin de données ? Créer `migration-vN.sql` (idempotent : `IF NOT EXISTS`), l'ajouter dans `test/shim.mjs`, l'appliquer ensuite sur Neon.
2. Déclarer/étendre la ressource dans `RES` (`src/api.mjs`) et les capacités éventuelles.
3. Écrire les tests dans `test/run.mjs` **avant** de brancher l'interface.
4. Interface : vue `vXxx()` + entrée dans `NAV` et `VIEWS` (`public/app.js`).
5. `npm test` vert → `git push origin main` : le déploiement est automatique.

## 5. Déploiement et secrets
- Secrets GitHub du dépôt (Settings → Secrets) : `NEON_API_KEY` (clé limitée au projet), `JWT_SECRET` (≥ 32 caractères), `SETUP_CODE`, `CRON_TOKEN`, `BREVO_API_KEY`, `MAIL_FROM`, `MAIL_FROM_NAME`.
- **Aucun secret ne figure dans le code ni dans l'historique Git** (vérifié le 30/11/2026). Ne jamais en committer.
- Les migrations ne sont **pas** appliquées automatiquement : à jouer à la main sur la base Neon (console SQL) avant de pousser le code qui en dépend.

## 6. Pièges connus
- Les polices Google Fonts peuvent être bloquées sur le réseau Promeo (repli système prévu).
- Pas de mode hors ligne (application installable mais connectée).
- Carte 3D schématique (pas de vrai fond de carte) ; coordonnées éditables dans la fiche du site.
- Base de production : pas d'environnement de préproduction ; tester en local (`npm run demo`) ou sur une branche Neon.

## 7. Pistes pour la suite
1. Mode hors ligne pour les techniciens en atelier.
2. Liste type de contrôles réglementaires (à valider avec le référent sécurité).
3. Conformité : SPF/DKIM du domaine d'envoi, inscription des notifications au registre RGPD.
4. Découper `src/api.mjs` et `public/app.js` en modules (fichiers volumineux).
