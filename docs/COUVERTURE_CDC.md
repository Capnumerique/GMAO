# Couverture du cahier des charges v1.0 — GMAO Promeo (au 23/12/2026)

Base : les 98 lignes de `Comparatif_Odoo_CDC_v2.xlsx` (chapitres 4 à 7). Évaluation faite par le développeur à partir du code et des tests ; elle sera confirmée par la recette avec la MOA.

## En un coup d'œil

| Statut | Nombre | Part |
|---|---|---|
| **Fait** | 59 | 60 % |
| **Partiel** | 22 | 22 % |
| **Non fait** | 15 | 15 % |
| Sans objet (périmètre, juridique) | 2 | 2 % |
| **Total** | **98** | |

- Sur les 96 exigences applicables : **61 % faites, 73 % si l'on compte les partielles pour moitié**.
- Sur les 87 exigences qui visent la V1 (hors les 9 reports décidés ci-dessous) : **68 % faites, 80 % avec les partielles pour moitié**.
- **Les 15 « non fait » se répartissent en 9 reports décidés et 6 vrais restes à faire.**

## Les 9 reports décidés (hors V1)
Mode hors connexion (5.7) · SSO Active Directory et Entra ID (6) · API publique, webhooks, capteurs IoT (7.5) · aides intelligentes, déjà prévues « V1+ » (7.6) · interface multilingue (7.4) · front-end React ou Vue (7.1, à arbitrer avec la MOA : application en JavaScript natif, plus simple à maintenir).

## Les 6 vrais restes à faire
| Exigence | Chantier |
|---|---|
| Affectation avec contraintes pédagogiques : pas d'intervention sur un équipement en cours d'usage (5.3) | Planning d'occupation des équipements |
| Nomenclatures pièces/équipements (5.4) | Lier des pièces de stock à un équipement, besoins générés |
| Recherche plein texte dans les documents (5.10) | Indexation |
| Versions et obsolescence des documents (5.10) | Gestion de versions |
| Base de connaissances « retours d'expérience » (5.10) | Module REX |
| Test d'intrusion à la livraison (7.2) | À planifier avec la DSI, après mise en service |

## Les 22 partielles (ce qui manque, en une ligne)
Import/export Excel et tous référentiels (5.1, 7.5) · gammes : durées et compétences, pas seulement les check-lists (5.2) · compte-rendu avec photos « avant/après » étiquetées (5.3) · inventaires de stock (5.4) · vues prospectives : fin de vie des équipements (5.6) · export de toute vue (5.6) · évaluation des apprenants et export pédagogique (5.8) · notifications : pas de SMS, réglage par type d'événement limité à marche/arrêt (5.9) · API REST non documentée OpenAPI (7.1) · back-end en un seul gros fichier plutôt que modulaire (7.1) · TLS et chiffrement au repos à mettre en place sur la VM (7.2) · sauvegardes : restauration à tester sur la VM (7.2) · performance non mesurée à l'échelle cible (7.3) · design system non documenté, accessibilité RGAA non auditée (7.4) · suggestions de pièces à commander (7.6) · revues de code systématiques (un seul développeur), déploiement continu, guide utilisateur complet (7.7).

## Ce qui est fait et solide
Équipements, arborescence, QR codes, compteurs · préventif, réglementaire (alertes 30/15/7 j), report automatique · demandes (acceptation, refus, complément), interventions, signature · stocks multi-zones, achats, fournisseurs, contrats · indicateurs (disponibilité, MTBF, respect du préventif, coûts, stocks, charge à venir) · notifications (cloche, e-mail, résumé hebdomadaire) · pédagogie (bacs à sable, scénarios, validations) · 9 profils, double authentification, journal inaltérable, RGPD · Docker, PostgreSQL, 700+ tests (couverture ~94 %), intégration continue, SBOM, licences toutes permissives (MIT, ISC, BSD).

## À valider hors du code
VM : HTTPS, GPS et caméra, e-mails, sauvegardes, performance · téléphone réel et lecteur d'écran · DPO (durées de conservation) · recette avec Caroline Duchet.
