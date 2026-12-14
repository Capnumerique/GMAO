# GMAO Promeo — Guide de prise en main (développeur)

## 1. Démarrer en 5 minutes
```bash
npm ci
npm test        # ~570 tests, API sur Postgres WASM (PGlite), aucun accès réseau
npm run demo    # serveur local en mémoire : http://localhost:8787  (code d'initialisation : code123)
```
Prérequis : Node 24. Aucune base ni compte externe nécessaire pour développer.

## 2. Architecture
| Élément | Rôle |
|---|---|
| `src/server.mjs` | Serveur HTTP de l'API (conteneur `api`) ; `src/db.mjs` : accès PostgreSQL ; `src/files.mjs` : documents sur disque ; `src/mail.mjs` : e-mails SMTP |
| `src/index.mjs` | Entrée « tout-en-un » (API + site embarqué), utilisée uniquement par les tests et la démo |
| `src/api.mjs` (~1 500 lignes) | Toute l'API : authentification, droits, ressources CRUD génériques (`RES`), routes métier (coûts, budgets, exports CSV, synthèse des sites, notifications) |
| `public/app.js` | Application web mono-page en JavaScript natif (pas de framework) : routage par `#/…`, vues `vXxx()`, actions `A['nom']` déclenchées par `data-act` |
| `public/style.css` | Charte Promeo (variables CSS `--brand`, `--deep`, `--sky`, `--red`, `--amber`) |
| `schema.sql` + `migration-vN.sql` | Base PostgreSQL. Les migrations s'appliquent dans l'ordre, automatiquement au démarrage de l'API (`scripts/migrate.mjs`) ; **v7 est volontairement exclue des tests** |
| `test/` | `run.mjs` (tests), `shim.mjs` (PGlite + chargement des migrations), `serve.mjs` (démo locale) |
| `scripts/build.mjs` | Build de test/démo (esbuild) ; `scripts/migrate.mjs` : migrations |
| `docker-compose.yml`, `docker/` | Pile de production : `db`, `api`, `web` (nginx) |

## 3. Concepts à connaître
- **Droits** : rôles (admin, responsable, pilote, technicien, formateur, apprenant, lecteur, prestataire) → capacités (`BASE_CAPS`) + **périmètre** (tout / pédagogique / bâtiment). Toute requête de liste passe par `whereOf(ctx, ressource)` ; ne jamais écrire une requête sans.
- **Bacs à sable** : colonne `sandbox_id` + en-tête `x-sandbox`. Un apprenti en mode production ne modifie rien directement : ses actions deviennent des **propositions** (HTTP 202).
- **CSRF** : tout appel `/api/*` modifiant doit porter l'en-tête `x-requested-with: gmao`.
- **Stocks** : `stocks.quantite` = somme de `stock_niveaux` par zone de stockage.
- **Coûts** : taux horaire par défaut (`parametres`) ou par section ; le taux est **figé à la clôture** de l'intervention (`interventions.taux_horaire`). Coût = pièces + main-d'œuvre + externe.
- **Sites** : `lieux` sans `parent_id` = site (avec `lat`/`lon` pour la carte 3D) ; avec `parent_id` = espace. `GET /api/sites/synthese` alimente la carte et la page d'un site.
- **Carte 3D** : CSS 3D pur (aucune bibliothèque), voir `map3d()` dans `public/app.js` et le bloc « v12 » de `style.css`. Le bouton « Vue simple » est le repli pour les postes anciens.

- **Compteurs / préventif conditionnel** (`migration-v15.sql`) : tables `compteurs` et `releves_compteur` ; `plans_preventifs` gagne `compteur_id`, `seuil_compteur`, `prochain_compteur` et `periodicite_jours` / `prochaine_date` deviennent facultatifs (au moins un déclencheur, vérifié par `preparerPlan`). La condition « plan dû » est centralisée dans les constantes SQL `DU` et `BIENTOT` (`src/api.mjs`) : toute nouvelle requête sur les plans doit les utiliser, pas `prochaine_date <= current_date` seul. `genererPlan` réserve atomiquement le plan (calendrier **et** compteur) avant de créer l'intervention ; `POST /api/compteurs/:id/releves` met à jour la valeur puis génère les plans atteints. La valeur d'un compteur n'est jamais modifiable par `PUT` (uniquement par relevé).
- **GPS et signature** (`migration-v16.sql`) : colonnes `lat`/`lon`/`precision_m` sur `interventions` et `lat`/`lon` sur `equipements`, validées par `checkGeo` (les deux ensemble, bornes, 6 décimales) ; signature dans `interventions_signatures` (PNG ≤ 150 Ko, contrôle de l'en-tête PNG, `POST /api/interventions/:id/signature`, une seule par intervention, demandeur ou `iv.w`), renvoyée par `/detail` et signalée par `signee` dans les listes. Côté interface : `geoBlock`/`geoLocate` (jamais d'appel automatique) et `sigBlock`/`sigInit` (canvas + alternative « Signer avec mon nom »). Une demande d'apprenti en mode production (proposition) n'est pas signable avant validation.
- **Achats, fournisseurs, contrats** (`migration-v17.sql`) : ressources génériques `fournisseurs` et `contrats` (`RES`, lecture réservée par `read:` ; pas de colonne de domaine pour les fournisseurs, donc pas de filtre de périmètre), routes `GET /api/fournisseurs/:id/fiche`, `POST /api/fournisseurs/:id/evaluations`, `GET /api/contrats/:id/fiche`, `POST /api/contrats/:id/equipements` (`ajouter` / `retirer`) et le bloc `achats` (`GET /api/achats`, `/suggestions`, `POST`, `PUT`, `POST /:id/statut`, `POST /:id/reception`, `DELETE`). Capacités : `ach` (créer / modifier ses demandes, réceptionner avec `st.w`) et `ach.v` (valider, commander, annuler). Le circuit de statut est une table de transitions dans la route `statut` (changement conditionné par `UPDATE … WHERE statut=…` : pas de double validation). `equipements`, `stocks` et `interventions` portent un `fournisseur_id` ; `syncFournisseur` le garde cohérent avec l'ancien champ texte (`fournisseur`, `prestataire`) dans les deux sens. Le délai garanti (SLA) d'un contrat se calcule sur les interventions curatives des équipements couverts : `date_cloture` (ou maintenant) − `date_demande` > `sla_delai_h`. La cible de réapprovisionnement (2 × le seuil) est la constante `ACHAT_CIBLE`. Les achats sont refusés dans un bac à sable et pour un apprenti (les fournisseurs et contrats ne sont pas isolés par bac).
- **Accessibilité** : toute fenêtre passe par `openModal()`/`formModal()` (focus, `inert`, titre), les erreurs de formulaire par `formErr()`, les messages par `toast()` (zone `aria-live`). Une ligne de tableau cliquable reçoit `tabindex="0"` automatiquement via `table()` ; un élément cliquable autre doit être un `button` ou un `a`. Un seul `h1` par vue (il devient le titre de la page). Règles complètes et écarts connus : `docs/ACCESSIBILITE.md`.
- **Pagination** : les listes génériques acceptent `?limit=N` (1–5000, défaut 2000) et renvoient `x-total-count` (compté seulement si la page est pleine). Le front charge `PAGE = 200` lignes (`S.tot`, bouton « Afficher plus ») ; `csvExport` recharge tout (5000 max). Toute nouvelle grande liste doit suivre ce schéma.
- **Cache Coûts** : `coutRowsCache` (30 s), vidé à toute requête non GET. Toute nouvelle donnée entrant dans le calcul des coûts doit passer par une écriture API pour invalider le cache.
- **Performance** : index dans `migration-v14.sql`, gzip dans `docker/web/nginx.conf`. Mesure de référence (5 000 équip., 25 000 interv., 100 utilisateurs) : médiane 0,16 s, pire 5 % 0,9 s. Méthode : projet compose isolé (`docker compose -p marcelperf`), script de charge lancé dans le conteneur `api` contre `http://localhost:3000` pour contourner la limitation de débit nginx.

## 4. Ajouter une fonctionnalité (méthode)
1. Besoin de données ? Créer `migration-vN.sql` (idempotent : `IF NOT EXISTS`), l'ajouter dans `test/shim.mjs`, elle s'appliquera toute seule au prochain démarrage de l'API.
2. Déclarer/étendre la ressource dans `RES` (`src/api.mjs`) et les capacités éventuelles.
3. Écrire les tests dans `test/run.mjs` **avant** de brancher l'interface.
4. Interface : vue `vXxx()` + entrée dans `NAV` et `VIEWS` (`public/app.js`).
5. `npm test` vert → `docker compose up -d --build` (local ou VM).

## 5. Déploiement et secrets
- Secrets dans `.env` (jamais commité) : `POSTGRES_PASSWORD`, `JWT_SECRET` (≥ 32 caractères), `SETUP_CODE`, `CRON_TOKEN`, `SMTP_*`. Voir `.env.example`.
- **Aucun secret ne figure dans le code ni dans l'historique Git** (vérifié le 30/11/2026). Ne jamais en committer.
- Les migrations sont appliquées automatiquement au démarrage de l'API, dans l'ordre, une seule fois chacune.

## 6. Pièges connus
- Les polices (Chakra Petch) sont hébergées dans `public/fonts/` : aucune dépendance externe.
- Pas de vrai mode hors ligne : le service worker ne garde que la coquille de l'application, les données exigent le réseau.
- Les listes déroulantes de choix d'un équipement chargent au plus 2000 lignes : prévoir une recherche à la saisie au-delà.
- Carte 3D schématique (pas de vrai fond de carte) ; coordonnées éditables dans la fiche du site.
- Base de production : pas d'environnement de préproduction ; tester en local (`docker compose up`, ou `npm run demo`).

## 7. Pistes pour la suite
1. Mode hors ligne pour les techniciens en atelier.
2. Liste type de contrôles réglementaires (à valider avec le référent sécurité).
3. Conformité : SPF/DKIM du domaine d'envoi, inscription des notifications au registre RGPD.
4. Découper `src/api.mjs` et `public/app.js` en modules (fichiers volumineux).
