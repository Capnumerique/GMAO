# Déroulé de démonstration — GMAO Promeo (≈ 12 minutes)

Fil rouge : **une panne signalée sur une machine, de la demande à la clôture, puis ce que la direction en retire.**
Adaptez la durée : les blocs marqués « (option) » se coupent sans casser l'histoire.

## Avant la démo (la veille, puis 15 minutes avant)

1. Docker Desktop lancé, puis `docker compose up -d --build`.
2. Recharger des données fraîches (les dates sont relatives au jour du chargement) :
   `docker compose cp scripts/seed-recette.mjs api:/app/scripts/seed-recette.mjs`, idem pour `seed-recette-achats.mjs`, puis dans le conteneur `api` : `node scripts/seed-recette.mjs --purge`, `node scripts/seed-recette.mjs`, `node scripts/seed-recette-achats.mjs`.
3. Comptes : `<rôle>@recette.local` (mot de passe : voir `scripts/seed-recette.mjs`). Ouvrir **deux fenêtres de navigateur** : une en `utilisateur`, une en `pilote`. Un troisième onglet en `admin`.
4. Créer à la main un exemple d'arborescence (le seed n'en crée pas) : Beauvais › Bâtiment A › Étage 1 › Atelier usinage, un « Tour CN » et sa « Broche » (sous-ensemble).
5. Vider le cache du navigateur (Ctrl+F5) pour charger la dernière version de l'application.
6. Répétition complète une fois. Vérifier que Mailpit (http://localhost:8025 ou le port du `docker-compose.yml`) reçoit les e-mails.
7. Plan B : captures d'écran de chaque étape, au cas où Docker ne démarre pas.

## 1. Le contexte (1 min) — sans écran
Promeo Beauvais : équipements pédagogiques et bâtiment, deux domaines, plusieurs profils. Avant : demandes par téléphone et e-mail, pas d'historique ni d'indicateurs. Objectif : tout suivre au même endroit, et former les apprentis sans risque pour le parc réel.

## 2. Du signalement à la demande traitée (3 min)
- Fenêtre **utilisateur** : « + Signaler un problème » sur le Tour CN, urgence haute, quelques mots. (Option : montrer le scan du QR code d'un équipement.)
- Fenêtre **pilote** : la **cloche** affiche « Nouvelle demande ». Ouvrir la demande.
- Cliquer **« Demander un complément »** : « Quel bruit exactement ? ». Côté utilisateur, la cloche s'allume, il répond.
- Pilote : **« Accepter et planifier »**, date et technicien. Montrer l'e-mail reçu dans Mailpit.
- Message à faire passer : chaque échange est tracé, personne ne relance par téléphone.

## 3. L'intervention (2 min)
- Fenêtre pilote/technicien : démarrer, saisir temps passé, consommer une pièce du stock, ajouter une photo.
- **« Attente de pièces »** puis **« Créer une demande d'achat »** (préremplie). Reprendre, terminer, **signature du demandeur**.
- Message : coûts et consommations remontent automatiquement sur l'équipement.

## 4. L'équipement et son arborescence (1 min 30)
- Fiche du Tour CN : lieu complet (Beauvais › Bâtiment A › Étage 1 › Atelier), **sous-ensembles** (Broche), historique, plans préventifs, QR code.
- Page **Sites** (carte) : un site, ses espaces, ses alertes.

## 5. Le préventif et la réglementation (1 min 30)
- **Maintenance préventive** : plans calendaires et par compteur, génération automatique des interventions.
- Montrer un contrôle réglementaire et les alertes **à 30, 15 et 7 jours** au tableau de bord. Expliquer le **report automatique** d'un préventif quand la machine est en panne (badge « Reportée n fois »).

## 6. Le pilotage (1 min 30)
- **Statistiques** : disponibilité, MTBF, MTTR, **respect du préventif**, **charge à venir** sur 90 jours, valeur du stock, ruptures.
- **Coûts & budgets** par site et par section. (Option) Le **résumé hebdomadaire** envoyé le lundi aux responsables (`?hebdo=1` pour le forcer en démo).

## 7. La pédagogie (1 min 30) — ce qui différencie l'outil d'un Odoo
- Compte formateur : **bac à sable** cloné du parc réel. Un apprenti y saisit une demande : elle part en **validation** du formateur, rien n'touche la production.
- Scénarios de panne simulée.

## 8. Sécurité et conformité (1 min)
- **Double authentification** (code TOTP) exigée pour les rôles critiques, **journal inaltérable** : bouton « Vérifier l'intégrité ».
- **Registre RGPD**, export des données d'un compte, anonymisation.
- Qualité : plus de 700 tests automatiques, intégration continue, liste des composants (SBOM).

## 9. Conclusion et suite (30 s)
Ce qui reste : mise en service sur la VM (HTTPS, e-mails, sauvegardes, performance), recette avec Caroline Duchet, puis les compléments du cahier des charges (nomenclatures de pièces, base documentaire). **Questions.**

## Questions probables, réponses courtes
- *Pourquoi pas Odoo ?* Analyse détaillée dans le comparatif : pas de module pédagogique, pas d'API native, licence incompatible avec la propriété exclusive de Promeo.
- *Pourquoi pas React/Vue ?* Moins de dépendances, application plus simple à maintenir et à auditer ; le cahier des charges demande « un framework reconnu » : point à arbitrer avec la MOA.
- *Où sont les données ?* Serveurs internes de Cap Numérique, aucun hébergement externe.
- *Et le mobile ?* Application web installable (PWA), appareil photo et GPS (qui exigent HTTPS, donc validés sur la VM). Hors connexion et SMS : prévus après la V1.
- *API ouverte ?* Pas pour l'instant : un seul client ; les clés d'API seraient le préalable.
