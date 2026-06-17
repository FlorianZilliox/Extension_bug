# Bugs - Data Product

Extension Chrome en lecture seule qui donne, pour un projet Jira data et un composant, sur une periode :
1. le nombre de **bugs crees**,
2. le **delai de resolution** des bugs en jours ouvres (moyenne et mediane),
3. la **part de bugs** dans les tickets termines (bugs + stories).

Pas de token. L'extension emprunte la session du navigateur deja connecte a `e-tf1.atlassian.net`.

## Installer

1. `chrome://extensions` → activer le mode developpeur.
2. "Charger l'extension non empaquetee" → choisir ce dossier.
3. Garder un onglet `e-tf1.atlassian.net` ouvert et connecte (sert de repli si le cookie de session n'est pas envoye directement).
4. Cliquer l'icone de l'extension → l'app s'ouvre en plein onglet.

## Ce qui a ete verifie, et comment

- **Donnees reelles** : cloudId, projet DE, types `Bug`/`Story`, composants et forme des champs viennent de vraies requetes sur l'instance, pas d'hypotheses.
- **Calculs** : `selftest.js` (lance avec `node selftest.js`) reproduit au chiffre pres les metriques calculees independamment sur un echantillon reel (mai-juin 2026) : 9 bugs termines, distribution `[0,1,1,1,2,3,4,4,18]` jours ouvres, mediane 2, ~3.8 de moyenne, 16.1 % de bugs.
- **Requetes** : les JQL produits par l'extension ont ete passes dans la vraie API ; le filtre composant par id scope correctement.
- **Non verifie en conditions navigateur** : le passage des cookies de session (direct ou via injection dans l'onglet). A confirmer au premier chargement. Si le direct echoue (SameSite), le repli par l'onglet Jira ouvert prend le relais.

## Decisions de mesure (a connaitre pour lire les chiffres)

- **Date de fermeture** : plusieurs projets (dont DE) ne renseignent pas `resolutiondate`. On utilise donc `statuscategorychangedate`, la date de passage en categorie *done*. Fiable meme sans date de resolution.
- **Cloture = `status = "Termine"` uniquement.** La categorie *done* inclut aussi **Refuse** ; on l'exclut via un filtre positif sur *Termine*. Verifie sur le reel : ~3% des bugs *done* sont *Refuse*, concentres sur DI (~13% de ses bugs *done*), negligeable ailleurs. Seul *Termine* est un statut de completion legitime sur les 6 projets.
- **Types de bug** : DE/DM/AUT/DI utilisent `Bug` ; DSD/ENG utilisent `Bug production` et `Bug hors production`. Les trois sont comptes comme bugs.
- **Bugs crees** (carte 1) : tickets de type bug dont la **creation** tombe dans la periode.
- **MTTR** (carte 2) et **part de bugs** (carte 3) : tickets passes en *Termine* **pendant** la periode (cohorte de sortie). Le MTTR ne porte que sur les bugs.
- **Jours ouvres** : hors week-end et hors feries francais (Paques mobile incluse). Un ticket ouvert et ferme le meme jour compte 0 jour.

## Fichiers

- `core.js` logique pure (jours ouvres, mediane, metriques, JQL). Testable hors navigateur.
- `selftest.js` + `fixture_real.json` tests ancres sur des donnees reelles.
- `background.js` service worker reseau (recherche JQL paginee + GET, direct puis repli onglet).
- `app.html` / `popup.css` / `popup.js` interface.
- `manifest.json` MV3, host limite a `e-tf1.atlassian.net`.

## Limites connues

- L'endpoint de recherche utilise est `/rest/api/3/search/jql` (enhanced search Jira Cloud). Si Atlassian le fait evoluer, seul `background.js` est a toucher.
- Le selecteur projet couvre DE, DM, AUT, DI, DSD, ENG. Les types de bug different selon le projet : DE/DM/AUT/DI utilisent `Bug`, DSD/ENG utilisent `Bug production` et `Bug hors production`. Les trois sont comptes comme bugs, verifie sur donnees reelles.
- Au-dela de ~2500 tickets sur la periode, le resultat est tronque et signale. Reduire la fenetre.
