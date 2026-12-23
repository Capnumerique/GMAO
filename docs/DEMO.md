# Déroulé de démonstration — GMAO Promeo (10 minutes)

Fil rouge : **une panne signalée sur une machine, de la demande à la clôture, puis ce que la direction en retire.**
Règle d'or : 10 minutes passent vite. Ne montrez que le chemin heureux, et gardez 2 minutes de marge pour les questions.

## Avant la démo (la veille, puis 15 minutes avant)

1. Docker Desktop lancé, puis `docker compose up -d --build`.
2. Recharger des données fraîches (les dates sont relatives au jour du chargement) :
   `docker compose cp scripts/seed-recette.mjs api:/app/scripts/seed-recette.mjs`, idem pour `seed-recette-achats.mjs`, puis dans le conteneur `api` : `node scripts/seed-recette.mjs --purge`, `node scripts/seed-recette.mjs`, `node scripts/seed-recette-achats.mjs`.
3. Comptes : `<rôle>@recette.local` (mot de passe : voir `scripts/seed-recette.mjs`). **Deux fenêtres de navigateur côte à côte** : `utilisateur` et `pilote`. Un onglet `admin` et un onglet `formateur` prêts, déjà connectés.
4. Créer à la main l'arborescence d'exemple (le seed n'en crée pas) : Beauvais › Bâtiment A › Étage 1 › Atelier usinage, un « Tour CN » et sa « Broche » (sous-ensemble).
5. Ctrl+F5 pour charger la dernière version. Ouvrir Mailpit (port du `docker-compose.yml`) dans un onglet.
6. Répétition complète, chronomètre en main. Plan B : une capture d'écran par étape si Docker ne démarre pas.

## Minutage

| # | Durée | Étape | Écran |
|---|---|---|---|
| 1 | 0:45 | Contexte | aucun |
| 2 | 2:30 | De la demande à l'acceptation | utilisateur + pilote |
| 3 | 1:30 | L'intervention et l'achat | pilote |
| 4 | 1:00 | L'équipement et son arborescence | fiche du Tour CN |
| 5 | 1:00 | Préventif et réglementaire | tableau de bord |
| 6 | 1:00 | Pilotage | statistiques |
| 7 | 1:00 | Pédagogie | formateur |
| 8 | 0:45 | Sécurité et conformité | admin |
| 9 | 0:30 | Conclusion | aucun |

## 1. Contexte (45 s) — sans écran
Promeo Beauvais : équipements pédagogiques et bâtiment. Avant : demandes par téléphone et e-mail, ni historique ni indicateurs. Objectif : tout suivre au même endroit et former les apprentis sans risque pour le parc réel.

## 2. De la demande à l'acceptation (2 min 30)
- **Utilisateur** : « + Signaler un problème » sur le Tour CN, urgence haute, une phrase.
- **Pilote** : la **cloche** affiche « Nouvelle demande ». Ouvrir, **« Demander un complément »** (« Quel bruit exactement ? »). Côté utilisateur : la cloche s'allume, il répond.
- **Pilote** : **« Accepter et planifier »** (date, technicien). Montrer l'e-mail dans Mailpit.
- Message : chaque échange est tracé, plus de relance par téléphone.

## 3. L'intervention et l'achat (1 min 30)
- Démarrer, saisir le temps passé, consommer une pièce du stock.
- **« Attente de pièces »** puis **« Créer une demande d'achat »** (préremplie). Reprendre, terminer, signature du demandeur.
- Message : coûts et consommations remontent seuls sur l'équipement.

## 4. L'équipement et son arborescence (1 min)
Fiche du Tour CN : lieu complet (Beauvais › Bâtiment A › Étage 1 › Atelier), **sous-ensemble** Broche, historique, QR code.

## 5. Préventif et réglementaire (1 min)
Tableau de bord : alertes de contrôle réglementaire à **30, 15 et 7 jours**, préventifs à lancer. Une phrase sur le **report automatique** quand la machine est en panne.

## 6. Pilotage (1 min)
**Statistiques** : disponibilité, MTBF, **respect du préventif**, **charge à venir**, valeur du stock. Une phrase sur le résumé hebdomadaire par e-mail le lundi.

## 7. Pédagogie (1 min) — ce qui différencie l'outil d'un Odoo
Compte **formateur** : un **bac à sable** cloné du parc réel ; une proposition d'apprenti attend la **validation** du formateur, la production n'est jamais touchée.

## 8. Sécurité et conformité (45 s)
**Double authentification**, **journal inaltérable** (bouton « Vérifier l'intégrité »), **registre RGPD** avec export et anonymisation. Plus de 700 tests automatiques.

## 9. Conclusion (30 s)
Reste à faire : mise en service sur nos serveurs internes (VM, DNS et certificat : gérés en interne, pas de blocage), recette avec Caroline Duchet, compléments du cahier des charges (nomenclatures de pièces, base documentaire).
**Ce que je demande à mon interlocuteur** : (1) son feu vert pour présenter le projet plus haut ; (2) une **adresse e-mail d'envoi dédiée** (du type `gmao@…`) avec ses paramètres SMTP (serveur, port, identifiant, mot de passe), pour que les alertes, le résumé hebdomadaire et les réponses aux demandes partent d'une adresse Promeo. **Questions.**

## Page de décision (à projeter après la démo, 2 à 3 minutes) — voir `COUVERTURE_CDC.md`
- **Couverture** : 98 exigences : 59 faites, 22 partielles, 15 non faites (dont 9 reports décidés : hors connexion, SSO, API, IoT, multilingue…), 2 sans objet. Sur le périmètre V1 : 68 % faites, 80 % avec les partielles.
- **Vrais restes** : planning d'occupation des équipements, nomenclatures de pièces, base documentaire (recherche, versions, retours d'expérience), test d'intrusion.
- **Mise en service** : serveurs internes, DNS et certificat gérés en interne ; reste la recette avec la MOA.
- **Demande** : feu vert pour présenter plus haut + adresse d'envoi des e-mails.

## Si le temps manque
Couper dans l'ordre : 8, puis 5, puis la demande d'achat de l'étape 3. Ne jamais couper l'étape 2 : c'est la plus parlante.

## Questions probables, réponses courtes
- *Pourquoi pas Odoo ?* Comparatif détaillé : pas de module pédagogique, pas d'API native, licence en tension avec la propriété exclusive de Promeo.
- *Pourquoi pas React ou Vue ?* Moins de dépendances, plus simple à maintenir et à auditer. Le cahier des charges demande « un framework reconnu » : point à arbitrer avec la MOA.
- *Où sont les données ?* Serveurs internes de Cap Numérique, aucun hébergement externe.
- *Et le mobile ?* Application web installable (PWA) ; appareil photo et GPS exigent HTTPS, validés sur la VM. Hors connexion et SMS : après la V1.
- *API ouverte ?* Pas pour l'instant : un seul client ; les clés d'API seraient le préalable.
