# GMAO Promeo

GMAO web (inspirée de DimoMaint MX) pour les équipements pédagogiques (lignes, cellules robots, outillage, matières, stocks) et les bâtiments (chaudière, mobilier…). Charte Promeo.

## Lancer en local (Docker) — nouvelle architecture
Trois conteneurs (`docker-compose.yml`) : `db` (PostgreSQL 16, volume, non exposé) · `api` (Node : API + authentification, applique les migrations au démarrage) · `web` (nginx : site statique + proxy `/api`).
```powershell
copy .env.example .env      # puis remplacer les valeurs (POSTGRES_PASSWORD, JWT_SECRET ≥ 32 car., SETUP_CODE)
docker compose up -d --build
# ouvrir http://localhost:8080 et saisir le SETUP_CODE pour créer le premier administrateur
docker compose logs -f api
```
Tests : `npm ci && npm test` (API testée sur PostgreSQL WASM, sans Docker).

### E-mails (récapitulatif quotidien)

Envoi par SMTP, avec n'importe quel serveur (variables `SMTP_*`, `MAIL_FROM`, `APP_URL` dans `.env`, voir `.env.example`). Le récapitulatif part tous les jours ouvrés à 7 h 30 (heure de Paris), planifié dans le conteneur `api` (plus de GitHub Actions). Pour tester en local sans vrai serveur : `docker compose --profile dev up -d`, `SMTP_HOST=mailpit` et `SMTP_PORT=1025`, puis lire les messages sur http://localhost:8025. L'API Brevo reste un repli si `SMTP_HOST` est vide.

## Architecture
- **`db`** : PostgreSQL 16 ; `schema.sql` puis `migration-vN.sql` sont appliqués au démarrage de l'API par `scripts/migrate.mjs` (une fois chacun, suivi dans `schema_migrations`).
- **`api`** : `src/server.mjs` sert `/api/*` (authentification JWT en cookie, droits, documents sur volume, récapitulatif e-mail planifié). `src/api.mjs` ne dépend d'aucun hébergeur ; seul `src/db.mjs` connaît le pilote PostgreSQL.
- **`web`** : nginx sert `public/` et relaie `/api` (limitation de débit, en-têtes de sécurité). C'est ce conteneur qu'il faut placer derrière le proxy Promeo.

## Profils
admin · pilote · technicien · formateur · apprenant · utilisateur · lecteur · prestataire — plus un **périmètre** (tout / pédagogique / bâtiment) et une **date d'expiration** par compte. Verrouillage 15 min après 5 échecs.

## Import / export
Équipements : bouton « Import CSV » (aperçu des lignes valides et des erreurs avant d'importer ; modèle téléchargeable ; 500 lignes max ; sites, espaces et catégories créés au besoin). « Imprimer / PDF » sur les listes et les fiches (équipement, intervention) : choisir « Enregistrer au format PDF » dans la boîte d'impression du navigateur.

## Compteurs et préventif conditionnel
Un **compteur** (heures de fonctionnement, cycles, kilomètres…) se crée sur la fiche d'un équipement (« + Compteur ») ; sa valeur ne change que par des **relevés** historisés (bouton « Relevé », sur la fiche ou dans Maintenance préventive › Compteurs ; une valeur inférieure n'est acceptée qu'en cochant « Correction »). Un **plan préventif** se déclenche au calendrier (périodicité en jours), sur un compteur (« tous les 500 h »), ou les deux : le premier seuil atteint crée l'intervention, puis les deux échéances repartent (le seuil suivant est calculé depuis la valeur du relevé). Un relevé qui atteint un seuil crée l'intervention immédiatement ; le contrôle quotidien du tableau de bord rattrape les autres cas. Les contrôles réglementaires restent obligatoirement au calendrier. Le récapitulatif e-mail et le tableau de bord tiennent compte des seuils atteints ; les bacs à sable (copie de la production et scénarios, clé `compteurs`) les gèrent aussi.

## Achats, fournisseurs et contrats de maintenance
Menu **Achats** (profils admin, responsable, pilote, technicien, formateur ; lecture seule pour le lecteur ; indisponible dans un bac à sable et pour un apprenti), en 4 onglets :
- **Demandes d'achat** : brouillon → à valider → validée → commandée → reçue (ou refusée / annulée). Les lignes peuvent venir du stock (désignation, unité et prix repris). Le technicien ou le formateur propose ; admin, responsable et pilote valident, passent commande (n° de bon de commande) et **réceptionnent** : les lignes liées à un article augmentent le stock dans la zone choisie (réception partielle possible). Fiche imprimable / PDF, export CSV. Numérotation `DA-AAAA-NNNN`.
- **À commander** : articles sous leur seuil d'alerte, avec une quantité proposée (de quoi revenir à 2 × le seuil, commandes en cours déduites) ; un clic crée les brouillons, un par fournisseur et par domaine.
- **Fournisseurs** : référentiel (contact, spécialités, notes), évaluations de 1 à 5, et fiche avec l'historique des interventions (nombre, délai moyen, coût de sous-traitance). Les équipements, articles et interventions s'y rattachent par liste ; les anciens textes libres ont été repris dans le référentiel à la migration v17.
- **Contrats de maintenance externalisée** : fournisseur, période, périodicité, montant, **délai d'intervention garanti (SLA)** et équipements couverts. Une panne non clôturée après ce délai est signalée (fiche du contrat, tableau de bord, e-mail). Les contrats qui se terminent dans 60 jours et les garanties d'équipement sont signalés sur le tableau de bord et dans le récapitulatif e-mail, comme les demandes d'achat à valider.
Les périmètres (bâtiment / pédagogie) s'appliquent aux demandes d'achat et aux contrats.

## Demandes d'intervention et indicateurs de pilotage
- **Traitement d'une demande** : un profil autorisé à modifier les interventions l'**accepte** (date prévue et assignation), la **refuse** avec un motif, ou **demande un complément** auquel le demandeur répond. Chaque échange est inscrit dans le suivi et le journal ; le demandeur est prévenu par e-mail s'il a activé les notifications.
- **Statistiques** : respect du préventif (clôturé au plus tard 7 jours après la date prévue d'origine, reports compris), interventions créées et clôturées, délai moyen, valeur du stock immobilisé, ruptures, rotation annualisée, et charge à venir sur trois tranches de 30 jours (interventions planifiées et échéances des plans, heures estimées à partir des durées passées).

## Notifications dans l'application
Le bouton « Notifications » de l'en-tête affiche le nombre de notifications non lues : intervention qui vous est assignée, nouvelle demande (administrateurs, responsables et pilotes du périmètre), suivi de vos demandes et interventions (décisions, commentaires, reports), demandes d'achat à valider puis leur décision. Elles sont créées par la base de données, donc tous les chemins (saisie, préventif généré, import) sont couverts. Les bacs à sable n'en produisent pas. Les notifications lues sont purgées après 90 jours, toutes après 12 mois.

## Arborescence multi-niveaux
- **Lieux** : site › bâtiment › étage › zone… jusqu'à 6 niveaux (Lieux, zones & catégories › « Rattaché à »). La racine, le niveau et le chemin complet sont calculés par la base ; renommer ou déplacer un lieu met tout à jour, y compris les équipements, la page du site, les statistiques et les filtres par site. Les boucles et les arbres trop profonds sont refusés.
- **Équipements** : équipement › sous-ensemble › composant, jusqu'à 5 niveaux (champ « Fait partie de »). La fiche affiche la lignée et la liste des sous-ensembles ; un équipement qui a des sous-ensembles ne peut pas être supprimé tant qu'ils existent. Le clonage d'un bac à sable conserve la hiérarchie.
- **Limites connues** : l'import CSV crée toujours deux niveaux (site, espace) ; les interventions et plans d'un sous-ensemble restent propres à ce sous-ensemble (ils ne remontent pas sur la machine mère).

## Qualité : tests, couverture, intégration continue et SBOM
- `npm test` : 660+ vérifications automatiques (API, droits, périmètres, RGPD, double authentification…) sur une base PostgreSQL embarquée (PGlite), sans Docker.
- `npm run coverage` : mêmes tests avec mesure ; affiche le taux de lignes exécutées pour chaque fichier de `src/` (environ 94 % au 15/12/2026) et écrit `coverage/lcov.info`. Le script `scripts/couverture.mjs` isole le code de l'application : les bibliothèques embarquées dans le bundle de test fausseraient la mesure brute.
- **Intégration continue** (`.github/workflows/ci.yml`) : à chaque envoi sur GitHub, tests + couverture, audit des dépendances de production (`npm audit --omit=dev`, bloquant au niveau « high ») et génération du SBOM, conservés comme artefact du workflow.
- **SBOM** : `npm run sbom` génère `docs/sbom.cdx.json` (CycloneDX 1.5, sans dépendance, hors ligne) à partir de `package-lock.json` : 18 composants livrés en production, le reste n'est utilisé que pour développer et tester. À régénérer et commiter après chaque changement de dépendances.

## RGPD
Menu **Registre RGPD** (administrateur) : registre des activités de traitement (art. 30) avec finalité, base légale, données, destinataires, durée de conservation et mesures de sécurité pour 7 traitements, plus les moyens d'exercer chaque droit. C'est un **document de travail** : les durées de conservation sont des propositions à faire valider par le responsable de traitement et le DPO de Promeo, qui reste à nommer dans le registre (`src/rgpd.mjs`). Côté fonctions : fiche utilisateur › **Exporter les données (RGPD)** (droit d'accès, fichier JSON) et **Anonymiser le compte** (droit à l'effacement : identité, signature et adresse des notifications effacées, compte désactivé, interventions conservées). Le journal d'envoi des e-mails est purgé automatiquement après 12 mois. **Point à arbitrer** : le journal d'activité est inaltérable et garde l'identité figée ; sa durée de conservation (12 mois proposés) suppose un mécanisme d'archivage à définir avec le DPO.

## Résumé hebdomadaire par e-mail
Chaque lundi (avec rattrapage le mardi et le mercredi si le serveur était arrêté), les administrateurs, responsables et pilotes qui ont activé les notifications reçoivent un résumé : la semaine écoulée (interventions ouvertes et clôturées, pannes, préventifs réalisés, délai moyen de clôture, équipement le plus en panne), les points à surveiller (retards, attente de pièces, stocks sous seuil, achats à valider) et la semaine à venir (préventifs, contrôles réglementaires, contrats). Chaque destinataire voit son périmètre. Il part une seule fois par semaine, déclenché par la même tâche planifiée que le récapitulatif quotidien. `RESUME_HEBDO=0` le désactive. Pour tester sans attendre le lundi : `POST /api/cron/notifications?hebdo=1` avec le jeton de la tâche planifiée.

## Report automatique du préventif
Une intervention préventive planifiée dont la date est atteinte alors que l'équipement est **en panne** (ou a une intervention curative ouverte, y compris en attente de pièces) est décalée de `REPORT_PREVENTIF_JOURS` jours (7 par défaut), au plus `REPORT_PREVENTIF_MAX` fois (3 par défaut). Chaque report est commenté dans le suivi de l'intervention (« Automatique »), tracé dans le journal (`report_auto`), signalé par un badge « Reportée n fois » avec la date initiale, et listé dans le récapitulatif e-mail. Les **contrôles réglementaires ne sont jamais reportés** (échéance légale). Après la limite, l'intervention reste en place et sera relancée comme « en retard ». `REPORT_PREVENTIF=0` désactive la fonction. Le report s'exécute à l'ouverture du tableau de bord et avant l'envoi du récapitulatif quotidien.

## Double authentification et journal inaltérable
- **Double authentification (TOTP, RFC 6238)** : chaque utilisateur peut l'activer depuis « Sécurité » (QR code, application FreeOTP / Google / Microsoft Authenticator, 10 codes de secours à usage unique). Le secret est chiffré en base (AES-256-GCM), un code déjà utilisé est refusé (pas de rejeu) et les échecs comptent dans le verrouillage du compte (5 échecs = 15 min). `MFA_ROLES=admin,responsable` la rend **obligatoire** pour ces profils (accès bloqué tant qu'elle n'est pas configurée). Téléphone perdu : un administrateur coche « Réinitialiser la double authentification » sur la fiche de l'utilisateur.
- **Journal inaltérable** : chaque ligne de production est chaînée à la précédente par une empreinte HMAC-SHA256 (clé `JOURNAL_KEY`, ou dérivée de `JWT_SECRET`), et un déclencheur PostgreSQL refuse tout `UPDATE` / `DELETE` (seules exceptions : le scellement des anciennes lignes et la mise à vide de `user_id` à la suppression d'un compte, l'identité restant dans `acteur`). Journal › « Vérifier l'intégrité » (administrateur) recalcule la chaîne et indique la première ligne altérée. Une suppression **en fin** de journal n'est détectable qu'en comparant l'empreinte de tête affichée à une valeur notée auparavant. Ne changez pas `JOURNAL_KEY` / `JWT_SECRET` sans la fixer d'abord : l'historique ne serait plus vérifiable. Les connexions, activations et réinitialisations de double authentification sont tracées.

## Position GPS et signature du demandeur
À la déclaration d'une intervention, le bouton « Utiliser ma position » enregistre les coordonnées GPS (avec leur précision) pour retrouver l'endroit de la panne ; la fiche propose un lien « Voir sur la carte » (OpenStreetMap, nouvel onglet). **La position n'est jamais demandée automatiquement** : seulement sur clic, et le navigateur redemande l'autorisation ; elle peut être retirée. Les équipements ont aussi une latitude/longitude (saisie ou bouton). Le demandeur signe sa demande en dessinant (doigt, souris, stylet) ou avec le bouton « Signer avec mon nom » (alternative clavier) ; une demande déjà créée peut être signée depuis sa fiche (bouton « Signer »). Une signature est unique et non modifiable ; elle est enregistrée en PNG dans une table à part (`interventions_signatures`). Nécessite `geolocation=(self)` dans `Permissions-Policy` (déjà réglé dans `docker/web/security-headers.conf` ; à reporter si le proxy Promeo réécrit ces en-têtes) et HTTPS (le navigateur refuse la géolocalisation en HTTP hors localhost).
**RGPD** : la position et la signature sont des données personnelles : à inscrire au registre des traitements (finalité : localiser la panne, tracer la prise en charge ; accès limité aux utilisateurs de l'application ; conservées avec l'intervention, supprimées avec elle).

## Accessibilité
Mise en conformité interne RGAA 4 / WCAG 2.1 AA faite (lien d'évitement, navigation et fenêtres au clavier, formulaires et erreurs annoncés, titres de page, contrastes, graphiques avec alternative textuelle, animations réductibles). **Pas encore d'audit officiel** : état, écarts connus et procédure de contrôle dans [`docs/ACCESSIBILITE.md`](docs/ACCESSIBILITE.md).

## Performance (mesurée)
Test de charge sur 5 000 équipements, 25 000 interventions, 3 000 articles de stock et 6 000 plans préventifs, 100 utilisateurs simultanés : médiane 0,16 s, pire 5 % sous 0,9 s, 67 requêtes/s, aucune erreur (avant optimisation : médiane 2,5 s, pire 5 % à 7 s). Mesure faite sur un poste de développement, générateur de charge sur la même machine : à refaire sur la VM cible.
Ce qui l'explique :
- **Pagination** : les listes (équipements, interventions, stocks) chargent 200 lignes (`?limit=N`, 1 à 5 000, 2 000 par défaut) ; l'en-tête `x-total-count` donne le total, le bouton « Afficher plus » charge la suite. L'export CSV recharge toutes les lignes filtrées (5 000 max).
- **Compression** gzip par nginx (une liste passe d'environ 1,3 Mo à 130 Ko).
- **Index** de la migration `migration-v14.sql` (interventions, équipements, plans préventifs, lieux, mouvements de stock).
- **Cache de 30 s** sur la page Coûts, vidé à chaque écriture (jamais de montant périmé).
Limite connue : les listes déroulantes de choix d'un équipement restent plafonnées à 2 000 lignes (une recherche à la saisie sera nécessaire au-delà).

## Pédagogie
Bacs à sable isolés (`sandbox_id`), alimentés par un **scénario** (JSON) et/ou une copie du parc réel ; comptes apprenants rattachés à un bac ; bilan par apprenant ; réinitialisation en un clic.

## Terrain
QR code par équipement (lien `#/e/CODE`), planche d'étiquettes imprimable, scan caméra (si le navigateur le permet), bouton « Signaler » mobile, installable (PWA ; hors connexion, seule la coquille de l'application s'affiche, les données exigent le réseau).

## Mise en service (VM Debian 12 + Docker)
1. Copier le dossier sur la VM, créer `.env` à partir de `.env.example` (mots de passe et `JWT_SECRET` aléatoires, `SETUP_CODE`, `APP_URL`, `SMTP_*`), puis `docker compose up -d --build`.
2. Brancher le proxy Promeo sur le port du conteneur `web` (`WEB_PORT`, 8080 par défaut) ; le site doit être servi en HTTPS (cookie `Secure`). Dans `docker/web/nginx.conf`, resserrer `set_real_ip_from` sur l'adresse du proxy.
3. Ouvrir le site, saisir le `SETUP_CODE` : création du premier administrateur (possible uniquement tant qu'aucun compte n'existe).
4. Sauvegardes : `./scripts/backup.sh /var/backups/marcel` (base `pg_dump` + documents, rotation de 14 copies ; à planifier en cron, voir l'en-tête du script). Restauration : `./scripts/restore.sh <dump> [<archive documents>]`. Copier les sauvegardes hors de la VM.

## Développement
Guide complet pour reprendre le projet : [`docs/PRISE-EN-MAIN.md`](docs/PRISE-EN-MAIN.md).

`npm ci && npm test` (API testée sur Postgres WASM) · `npm run demo` (serveur local en mémoire sur :8787, code d'initialisation `code123`).

## Préventif automatique
Les plans échus sont générés à l'ouverture du tableau de bord (production), sans doublon. Le récapitulatif e-mail est planifié dans le conteneur `api`.
