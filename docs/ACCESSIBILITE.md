# GMAO Promeo — Accessibilité (RGAA 4 / WCAG 2.1 AA)

**Statut : travail de mise en conformité réalisé en interne le 03/12/2026. Ce n'est pas un audit RGAA officiel** : un audit complet (grille de 106 critères, pages échantillon, rapport signé) doit être fait par un auditeur ou par le référent accessibilité de Promeo avant toute déclaration de conformité. Ce document dit ce qui est fait, ce qui reste et comment re-contrôler.

## 1. Ce qui est en place

| Thème RGAA | Ce qui est fait | Où |
|---|---|---|
| Langue, titre (8.x) | `lang="fr"` ; titre de page propre à chaque vue (« Équipements · GMAO Promeo ») | `index.html`, `render()` |
| Structure (9.x) | Un seul `h1` par vue, pas de saut de niveau ; repères `header`, `nav` (nommé), `main` (aussi sur les écrans de connexion) | `shell()`, `authScreen()` |
| Navigation (12.x) | Lien « Aller au contenu principal » (premier arrêt de tabulation) ; page courante marquée `aria-current="page"` ; le focus passe au contenu à chaque changement de page | `index.html`, `render()`, `focusView()` |
| Clavier (7.x, 10.x) | Lignes de tableau et jours du calendrier cliquables sont focalisables (`tabindex="0"`) et s'activent par Entrée/Espace ; Échap ferme les fenêtres | `table()`, `keydown` |
| Fenêtres modales | `role="dialog"`, `aria-labelledby` = titre, reste de la page `inert` (ni focus ni lecteur d'écran derrière), focus dans la fenêtre à l'ouverture et retour au déclencheur à la fermeture | `openModal()`, `closeModal()` |
| Formulaires (11.x) | Chaque champ a un `label` ; aide reliée par `aria-describedby` ; champs obligatoires (`required` + astérisque masqué aux lecteurs d'écran + légende) ; erreur annoncée (`role="alert"`), champ fautif `aria-invalid` et focalisé ; `autocomplete` adapté (identifiant, mot de passe actuel / nouveau, nom, e-mail) | `fieldHtml()`, `formErr()` |
| Messages d'état (13.x) | Les notifications (toasts) sont dans une zone `aria-live` et restent 7 s | `toast()`, `#live` |
| Tableaux (5.x) | En-têtes `th scope="col"` | `table()` |
| Images, graphiques (1.x) | Logos avec `alt` ; icônes décoratives `aria-hidden` ; graphiques SVG avec une alternative textuelle **contenant les valeurs** | `monthChart()`, `costChart()` |
| Boutons de choix (7.x) | Segments : `aria-pressed` | `render()` |
| Couleurs (3.x) | Texte ≥ 4,5:1, icônes et anneau de focus ≥ 3:1 (gris secondaire foncé, pastilles d'icônes du menu, jours hors mois, axes des graphiques) ; l'état n'est jamais porté par la couleur seule (libellés + badges) | `style.css` bloc « v16 » |
| Focus visible (10.7) | Anneau double (blanc + bleu foncé) sur fond clair, anneau blanc sur fond sombre | `style.css` |
| Mouvement (13.8) | Animations et transitions coupées si le système demande « réduire les animations » ; mode contraste forcé Windows pris en compte | `style.css` |
| Zoom, mobile (10.4, 13.9) | Mise en page adaptative, cibles tactiles de 44 px sur mobile | `style.css` |

Vérifications faites le 03/12/2026 (navigateur, démo locale) : 16 vues parcourues avec un script local qui contrôle boutons/champs/liens sans nom accessible, images sans `alt`, `id` en double, sauts de titres, éléments cliquables non focalisables → **aucune anomalie**. Parcours clavier vérifié : lien d'évitement, ouverture/fermeture d'une fenêtre (focus et `inert`), erreur de formulaire annoncée. `npm test` : 427 réussis.

Signature et position : la signature se fait aussi sans dessiner (bouton « Signer avec mon nom », saisie au clavier), la position est un bouton avec message d'état annoncé (`role="status"`).

## 2. Écarts connus (à traiter ou à déclarer)

1. **Audit officiel non fait** : pas de déclaration de conformité tant que la grille complète n'a pas été passée (voir § 3). À déclarer « non conforme / audit en cours » d'ici là.
2. **Carte 3D des sites** (`map3d()`) : visuelle, les boutons de site sont nommés et focalisables, mais l'effet 3D n'a pas d'équivalent texte hors la liste à côté ; le bouton « Vue simple » est l'alternative accessible (à mettre en avant dans la déclaration).
3. **Lecteur d'écran réel non testé** (NVDA, JAWS, VoiceOver) : les contrôles ci-dessus sont structurels ; seul un test avec un vrai lecteur confirme l'annonce.
4. **Scan QR par caméra** : dépend de la caméra ; alternative = saisie du code / lien `#/e/CODE`.
5. **Tableaux larges** : défilement horizontal sur petit écran ; le contenu reste atteignable mais un utilisateur clavier peut devoir faire défiler le tableau.
6. **Graphiques** : barres bleu clair (« Pièces ») à 2,9:1 contre le fond blanc, sous le seuil de 3:1 pour les éléments graphiques ; valeurs toutefois disponibles en texte.
7. **Impression / PDF** : non évalué (document généré par le navigateur).
8. **Pages à remplir de données** : le contrôle automatique a été fait sur une base vide ; refaire sur des tableaux remplis (lignes cliquables, badges, fiches).
9. **Pièces jointes** déposées par les utilisateurs (PDF, plans) : leur accessibilité n'est pas du ressort de l'application.

## 3. Procédure de contrôle (à refaire à chaque évolution de l'interface)

1. `npm run demo`, ouvrir http://localhost:8787 (code d'initialisation `code123`).
2. **Clavier seul** : Tab depuis le haut de page (lien d'évitement visible ?), parcourir une liste, ouvrir une fiche (Entrée sur une ligne), Échap, vérifier que le focus revient là où il était.
3. **Zoom 200 % et 400 %** : aucune perte de contenu, pas de défilement horizontal de la page.
4. **Lecteur d'écran** (NVDA gratuit) sur : connexion, tableau de bord, création d'une intervention (erreur de champ), page Statistiques.
5. Extension **Accessibilité** du navigateur (Lighthouse, ou axe DevTools) sur chaque vue, base remplie.
6. Reporter les résultats dans la grille RGAA (modèle officiel : https://accessibilite.numerique.gouv.fr) et mettre à jour ce document.

## 4. Règles pour les développeurs

- Tout nouveau `<button>`/lien/champ doit avoir un nom (texte, `aria-label` ou `label`). Icône seule → `aria-label`.
- Un élément cliquable doit être un `button` ou un `a`. Une ligne de tableau ou une cellule cliquable doit porter `tabindex="0"` et `data-act` (voir `table()`).
- Toute nouvelle fenêtre passe par `openModal()` / `formModal()` (focus, `inert`, titre) ; ne pas écrire de `role="dialog"` à la main.
- Messages d'état : `toast()` ; erreurs de formulaire : `formErr()`.
- Nouvelle vue : un seul `h1` (il sert de titre de page).
- Ne jamais coder une information par la couleur seule ; vérifier les contrastes (texte 4,5:1, icônes et contours 3:1).
- Nouveau graphique : donner l'alternative textuelle avec les valeurs.
