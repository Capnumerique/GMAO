# GMAO Promeo — Recette locale (tests manuels)

But : tester toute l'application à la main, en local, avec des données réalistes et un compte par profil.

## 1. Préparer

Pile Docker démarrée (`docker compose up -d --build`), puis charger le jeu de données :

```powershell
docker compose cp scripts/seed-recette.mjs api:/app/scripts/seed-recette.mjs
docker compose exec api node scripts/seed-recette.mjs
```

Pour tout retirer (et seulement les données de recette) : la même commande avec `--purge`. Le script refuse de tourner si `APP_URL` n'est pas une adresse locale. Il est à recopier dans le conteneur après chaque `docker compose up --build` (il n'est pas dans l'image, volontairement).

Ce qui est chargé (tout est repérable : `@recette.local`, `REC-…`, `REC …`) :
- **Comptes** `<profil>@recette.local` : `admin`, `responsable`, `pilote`, `technicien`, `formateur`, `apprenant` (dans le bac à sable « REC Groupe A »), `apprenant-prod` (mode production → propositions), `utilisateur`, `lecteur`, `prestataire`. Mot de passe de test commun : constante `MOT_DE_PASSE_TEST` en tête de `scripts/seed-recette.mjs`.
- 5 espaces (Beauvais, Compiègne), 10 équipements (garantie expirée, qui expire bientôt, en panne, hors service, avec GPS…), 5 articles dont un sous le seuil d'alerte.
- 2 compteurs avec relevés, 7 plans (un en retard, un réglementaire en retard, un sur compteur à 15 h du seuil…). Les deux plans en retard sont transformés en interventions dès la première ouverture du tableau de bord (comportement normal : leur échéance repart alors d'une période).
- 12 interventions dans tous les statuts (urgente avec GPS, en retard, confiée au prestataire, terminées avec pièces / temps / sous-traitance), un modèle, une section avec taux horaire, un budget, un scénario et un bac à sable.

Volet **achats / fournisseurs / contrats** (à lancer ensuite, même principe) :

```powershell
docker compose cp scripts/seed-recette-achats.mjs api:/app/scripts/seed-recette-achats.mjs
docker compose exec api node scripts/seed-recette-achats.mjs
```
Il ajoute 6 fournisseurs, 3 contrats (un expiré, un qui expire dans 25 jours, une panne de chaudière ouverte depuis 9 h pour un délai garanti de 4 h), des évaluations et 4 demandes d'achat : brouillon (technicien), à valider (formateur), commandée (à réceptionner), refusée. Le `--purge` du premier script retire aussi ce volet.

Site : http://localhost:8080 · E-mails envoyés : http://localhost:8025 (Mailpit).

## 2. Parcours à tester

Cocher au fur et à mesure ; noter toute anomalie (écran, compte utilisé, étapes).

**Droits et profils**
- [ ] Se connecter avec chaque profil : le menu change (lecteur = consultation, prestataire = ses interventions seulement, technicien = bâtiment seulement, formateur = pédagogie seulement).
- [ ] `utilisateur` : déclarer une panne, ne voir / commenter que ses demandes.
- [ ] Verrouillage : 5 mauvais mots de passe sur un compte → bloqué 15 min.

**Équipements et QR**
- [ ] Liste, filtres, recherche, fiche complète (garantie, contrat, fournisseur, coûts, historique, documents).
- [ ] Ajouter une photo / un document sur une fiche.
- [ ] Étiquettes QR : imprimer une planche ; ouvrir `http://localhost:8080/#/e/REC-BAT-001`.
- [ ] Import CSV : télécharger le modèle, importer avec une ligne fausse (aperçu des erreurs).

**Interventions**
- [ ] Déclarer une demande avec « Utiliser ma position » et une signature dessinée ; puis une avec « Signer avec mon nom ».
- [ ] Signer une demande existante depuis sa fiche (bouton « Signer »), vérifier qu'on ne peut pas signer deux fois.
- [ ] Faire passer une intervention de « demandée » à « terminée » : affectation, pièces consommées (le stock baisse), check-list, durée, clôture.
- [ ] Le prestataire ne voit que « Révision P2 chaudière ».

**Préventif et compteurs**
- [ ] Maintenance préventive : plans en retard, réglementaires, « bientôt ».
- [ ] Saisir un relevé de 1 500 h sur le compresseur → l'intervention « Vidange compresseur » est créée tout de suite.
- [ ] Relevé inférieur refusé sauf en cochant « Correction ».

**Achats** (compte `pilote`, puis `technicien`, `formateur`, `lecteur`) :
- [ ] Onglet « À commander » : la courroie apparaît (2 pour un seuil de 3, 4 proposés) ; « Créer les demandes d'achat » crée un brouillon par fournisseur.
- [ ] Nouvelle demande : ajouter un article du stock (prix et unité repris) et une ligne libre ; total HT calculé ; enregistrer en brouillon puis soumettre.
- [ ] Circuit : le technicien soumet, le pilote valide (ou refuse avec un motif), marque « commandée » avec un n° de bon de commande, puis **réceptionne** (quantité partielle, puis le reste) : le stock de l'article augmente, la demande passe « partiellement reçue » puis « reçue ». Le technicien ne peut pas valider.
- [ ] Périmètre : le technicien (bâtiment) ne voit pas la demande du formateur (pédagogie). Imprimer / PDF d'une demande.
- [ ] Fournisseurs : fiche (statistiques, contrats, interventions), noter un fournisseur, modifier, tenter d'en créer un doublon (casse ignorée).
- [ ] Contrats : fiche du contrat « chaudière » (« délai dépassé » sur la fuite), ajouter / retirer un équipement, contrat expiré en rouge ; tableau de bord : contrats à échéance, délais dépassés, achats à valider.
- [ ] Équipement et article : choisir un fournisseur et un contrat dans la liste ; E-mail de test : bloc « Contrats de maintenance à échéance ».

**Stocks** : alerte sur la courroie (2 ≤ 3), entrée / sortie par zone, répartition par zone.

**Statistiques et coûts** : MTTR, équipements les plus en panne, coûts par équipement (pièces + main-d'œuvre + sous-traitance), budget de Beauvais, export CSV, impression PDF.

**Pédagogie** (compte `formateur`, puis `apprenant`, puis `apprenant-prod`)
- [ ] Le formateur voit le bac à sable « REC Groupe A », le scénario, le bilan des apprenants ; créer des apprentis par lot.
- [ ] `apprenant` : travaille dans son bac à sable, rien n'apparaît en production.
- [ ] `apprenant-prod` : ses modifications deviennent des propositions ; le formateur les valide ou les refuse.
- [ ] Réinitialiser le bac à sable.

**Échéances réglementaires et fiabilité** (compte `pilote` ou `admin`)
- [ ] Tableau de bord : quatre indicateurs « Contrôles réglementaires » (en retard, moins de 7 j, moins de 15 j, moins de 30 j). Le retard compte les plans échus **et** les interventions réglementaires non clôturées dont la date prévue est passée.
- [ ] Récapitulatif e-mail : un bloc par palier (rouge « en retard » et « 7 jours », orange « 15 jours », bleu « 30 jours »), avec « J-n » ou « n j de retard ».
- [ ] Statistiques : « Disponibilité du parc » et « MTBF » en tête ; colonnes Dispo. et MTBF dans le tableau par site et dans « Équipements les plus en panne ». Une panne non clôturée fait baisser la disponibilité à mesure que le temps passe.

**Double authentification et journal** (compte `pilote`, puis `admin`)
- [ ] Menu « Sécurité » › activer : mot de passe, QR code à scanner (ou clé saisie à la main), code à 6 chiffres, puis 10 codes de secours affichés une seule fois.
- [ ] Se déconnecter puis se reconnecter : un second écran demande le code. Un code de secours fonctionne une fois ; le même code TOTP deux fois de suite est refusé.
- [ ] Admin › Utilisateurs › fiche d'un utilisateur › « Réinitialiser la double authentification » : il peut se reconnecter sans code.
- [ ] Journal › « Vérifier l'intégrité » (admin) : « Chaîne intègre » avec l'empreinte de tête. Variante : ajouter `MFA_ROLES=admin` dans `.env`, relancer `docker compose up -d` : l'admin doit configurer la double authentification avant d'accéder à l'application.

**Attente de pièces** (compte `pilote`)
- [ ] Ouvrir une intervention en cours › « Attente de pièces » : le statut change, la fiche propose « Créer une demande d'achat » (objet prérempli). « Reprendre » remet l'intervention en cours.
- [ ] Tableau de bord : tuile « En attente de pièces ». L'intervention reste comptée parmi les ouvertes et dans les délais de contrat, mais n'est plus relancée comme « en retard ». Le récapitulatif e-mail la signale après 7 jours d'attente.

**Report automatique du préventif** (compte `pilote`)
- [ ] Un équipement est en panne (intervention curative ouverte) et un préventif planifié arrive à sa date : à l'ouverture du tableau de bord, sa date avance de 7 jours, le badge « Reportée 1 fois » et le commentaire « Automatique » apparaissent sur la fiche. Un contrôle réglementaire sur le même équipement ne bouge pas.
- [ ] Une fois la panne clôturée, plus de report.

**Résumé hebdomadaire** (compte `admin`, Mailpit)
- [ ] Lancer `curl -X POST "http://localhost:8080/api/cron/notifications?hebdo=1" -H "x-cron-token: <CRON_TOKEN>"` : un mail « Résumé de la semaine » arrive pour chaque admin, responsable et pilote ayant les notifications actives, avec trois blocs (semaine écoulée, à surveiller, semaine à venir). Un pilote limité au bâtiment ne voit que le bâtiment.

**RGPD** (compte `admin`)
- [ ] Menu « Registre RGPD » : 7 traitements lisibles, bandeau « Document de travail », impression PDF propre.
- [ ] Utilisateurs › fiche d'un compte de test › « Exporter les données (RGPD) » : un fichier JSON se télécharge (profil sans mot de passe, interventions, commentaires, journal).
- [ ] Même fiche › « Anonymiser le compte » (sur un compte de test !) : confirmation, puis le compte apparaît « Anonymisé », désactivé ; ses interventions restent visibles.

**Demandes d'intervention et indicateurs** (comptes `utilisateur` puis `pilote`)
- [ ] `utilisateur` signale un problème. `pilote` ouvre la demande : « Accepter et planifier » (date, personne), « Demander un complément » ou « Refuser » (motif obligatoire). Le demandeur voit la question ou le motif sur la fiche, répond, et reçoit un e-mail.
- [ ] Statistiques : bloc « Respect du préventif, activité et stocks » et tableau « Charge à venir » sur 90 jours.

**Notifications dans l'application** (deux navigateurs : `utilisateur` et `pilote`)
- [ ] L'utilisateur signale un problème : le bouton « Notifications » du pilote affiche un compteur (au plus tard après 1 minute ou au changement de page). Cliquer la ligne ouvre la demande et la marque lue.
- [ ] Le pilote accepte et assigne : le technicien et le demandeur sont prévenus. « Tout marquer comme lu » remet le compteur à zéro. « Réglages e-mail » ouvre la préférence d'envoi.

**Arborescence** (compte `admin`)
- [ ] Lieux, zones & catégories : créer Bâtiment B › Étage 2 › Salle 204 sous un site (liste indentée). Tenter de placer un bâtiment dans l'un de ses propres étages : refus avec message.
- [ ] Nouvel équipement dans « Salle 204 » : le libellé affiche le chemin complet. Créer un sous-ensemble (« Fait partie de ») puis un composant : la fiche du composant affiche sa lignée, celle de la machine liste ses sous-ensembles.
- [ ] Déplacer le bâtiment vers un autre site : ses équipements suivent (filtre par site, page du site, statistiques).

**E-mails** : profil admin › Notifications › envoyer un test, puis lire le message dans Mailpit (le récapitulatif réel part à 7 h 30 les jours ouvrés).

**Accessibilité** (procédure complète : `docs/ACCESSIBILITE.md` § 3) : tout faire au clavier seul, zoom 200 %, et un passage Lighthouse / axe sur les vues remplies.

## 3. Mobile, GPS et caméra

- **Sur le PC** : outils de développement du navigateur (F12) › mode appareil mobile ; onglet **Sensors** pour simuler une position GPS. C'est le moyen le plus simple de tester l'affichage téléphone et le GPS.
- **Sur un vrai téléphone** : en HTTP sur le réseau local (`http://<IP du PC>:8080`), la connexion échoue (cookie `Secure`) et le navigateur bloque GPS et caméra : ces fonctions exigent HTTPS. Pour un test réel, attendre la VM en HTTPS, ou (Android, Chrome, test uniquement) activer `chrome://flags/#unsafely-treat-insecure-origin-as-secure` pour `http://<IP du PC>:8080` et ouvrir le port 8080 dans le pare-feu Windows.

## 4. Après la recette

`--purge` retire tout le jeu de données ; les comptes et données créés à la main pendant les tests restent (à supprimer depuis l'interface).
