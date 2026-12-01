# Déploiement SSH du 26 novembre 2026

Les deux dépôts de production ont récupéré les mises à jour de `origin/main`. Les compilations ont été réalisées dans `/var/www/releases/pull-deploy-20261126-183941`, avant publication.

## Boukir

- Source distante intégrée : `01717fba444e8ce13490f33855c3965d8e21751a`.
- Commit publié : `d95518dd53976a8750bf27425c1c96becb24aae7`, fusion avec les correctifs de production du commit `b9359fc`.
- Version frontend : `2026-11-26T18:41:18.990Z`.
- Les conflits dans `backend/index.js`, le chat et `BonsPage.tsx` ont été résolus en conservant les personnalisations de production, les nouveaux contacts, la carte et le démarrage GPS. Les imports et appels dupliqués du worker de recherche visuelle ont été dédoublonnés.
- `frontend/dist` pointe vers `boukir/frontend/dist` dans la release. Ancien build : `boukir-previous-build` dans cette même release.

## BoukirEcom

- Fast-forward de `78a01a1` vers `e7332f07cd2129d8336e8056db47bb98115df1db`.
- Build Next.js : `ZNoOgUytB_oUMubMR0keQ`.
- `.next` pointe vers `boukirEcom/.next` dans la release.
- Ancienne cible : `/var/www/releases/boukir-ecom-20261125-182017/source/.next`.
- Les adaptations de production de `package.json` et `package-lock.json` ont été conservées.

## Validation et conservation

Compilation Vite, compilation Next.js avec TypeScript, 37 tests serveur et contrôles de syntaxe des fichiers JavaScript serveur modifiés réussis. Aperçu Next isolé validé avant publication. Après publication, réponses HTTP 200 pour le backoffice et son API via Nginx sur le port 8081, ainsi que la boutique en HTTPS (français, arabe, catalogue, checkout, confidentialité et logo). La connexion HTTPS directe à l'origine du backoffice exige un certificat client ; elle ne sert donc pas au contrôle applicatif.

Seuls `boukir-backoffic_officiele` et `boukirEcom-front` ont été redémarrés ; tous deux sont `online`. Les uploads modifiés ont été conservés et leurs empreintes contrôlées. Les anciens assets compilés restent disponibles pour les onglets déjà ouverts. Aucun reset de données métier n'a été effectué.

L'état complet est enregistré dans `state.json` sur le serveur et dans `output/pull-deploy-20261126-state.json` localement. Conserver cette release : les builds actifs y sont liés. Pour le retour arrière, restaurer les commits précédents avec `git reset --keep`, rétablir les cibles de build ci-dessus, puis redémarrer les deux processus concernés. Le script de publication contient la procédure automatique correspondante.

Le checkout local principal n'a pas été synchronisé ; il contient toujours ses modifications en cours. Pour une prochaine livraison, repartir des sources de production ou de la source fusionnée de cette release.

## Nouveau push GPS, deuxième livraison

Le push `7331e0d854384d138be8c6f067d02febab4870b6` a été fusionné sans conflit avec la production dans le commit `da487888af3783b214b748bc281ff48961f76e27`. La source préparée, les tests et l'état sont sous `/var/www/releases/gps-pull-20261126-192341` ; copie locale de l'état : `output/gps-pull-20261126-state.json`.

Les huit fichiers modifiés concernent uniquement le backend GPS. Les 37 tests sélectionnés et les contrôles de syntaxe ont réussi. La table `gps_etat` et les colonnes historiques `cap` et `contact` ont été assurées par les fonctions de schéma applicatives. Les routes authentifiées `/gps`, `/:vehiculeId/jour` et `/:vehiculeId/jours` ont répondu 200 sur un véhicule existant ; l'accès anonyme est refusé en 401. Ces contrôles valident les routes et leur accès à la base, sans garantir une remontée effective du fournisseur GPS : la réponse contrôlée ne contenait encore aucun véhicule AlloGPS.

Seul `boukir-backoffic_officiele` a été redémarré. Le frontend existant, ses assets et les uploads sont conservés. BoukirEcom reste au commit `e7332f0`, déjà identique à `origin/main` ; aucune reconstruction ni relance supplémentaire n'était nécessaire. Le backoffice, la santé API et la boutique ont répondu 200 ; les deux processus PM2 sont en ligne.

Retour arrière de cette deuxième livraison : remettre Boukir au commit `d95518dd53976a8750bf27425c1c96becb24aae7` avec `git reset --keep`, puis redémarrer `boukir-backoffic_officiele`. Les ajouts de schéma sont compatibles avec la version précédente.

## Résolution de la fusion manuelle et publication des pages GPS

Le `git pull` manuel vers `52e3fcf8059e222d446070795b7271b4523827e4` avait laissé `Sidebar.tsx` en conflit entre les imports `Bell` et `Satellite`. Les deux imports ont été conservés, puis la fusion a été terminée dans `b66c73868376280f1bc642d713fb8f821033ad63`. Aucun conflit ne reste dans l'index. Les dix fichiers intégrés concernent uniquement le frontend GPS ; les personnalisations de production et les uploads modifiés sont conservés.

Compilation Vite réussie, build publié : `2026-11-26T19:35:55.917Z`. Release : `/var/www/releases/sidebar-merge-20261126-193552`. Le lien `/var/www/boukir/frontend/dist` pointe vers `source/frontend/dist` dans cette release. L'ancien lien `/var/www/releases/pull-deploy-20261126-183941/boukir/frontend/dist` est conservé pour retour arrière. Les anciens assets ont été repris pour les onglets déjà ouverts.

Vérification HTTP via Nginx sur 8081 : `/`, `/gps`, `/gps/vehicule/2`, `/bons`, version, scripts et styles principaux, et chunks des deux nouvelles pages GPS. Le HTML servi correspond au nouveau build. Ces contrôles ne constituent pas un parcours navigateur authentifié. API de santé disponible et deux processus PM2 en ligne. Aucun redémarrage n'était nécessaire pour cette publication statique. État et sauvegarde du fichier en conflit conservés dans la release.

## Chèques multi-clients et recherche des employés

Les six fichiers modifiés pendant le travail local ont été fusionnés avec les sources de production, en conservant les personnalisations de `CaissePage.tsx`. Commit publié : `775ab2046b075f0bbdf9dc2411b0b9492a4d0c2c`. Version : `2026-11-26T20:18:36.172Z`.

Fonctions publiées : répartition automatique du chèque selon les soldes, référence commune sur chaque paiement, recherche exacte par `cheque_reference`, affichage de 100 parts et du total, ouverture du filtre après création, recherche d'employé par nom/CIN/rôle dans le bouton flottant de plafond.

Release : `/var/www/releases/payment-search-20261126-201745`. Le lien actif `/var/www/boukir/frontend/dist` pointe vers `source/frontend/dist` dans cette release. L'ancienne cible `/var/www/releases/sidebar-merge-20261126-193552/source/frontend/dist` est conservée, ainsi que les anciens assets. Avant publication : compilation serveur réussie et 7 tests ciblés validés. Les contrôles locaux précédents ont exercé le formulaire Caisse et les routes réelles sur une base MySQL isolée avec jusqu'à 100 clients fictifs.

Après publication : recherche authentifiée d'une référence existante comparée au nombre et au total en base, recherche inconnue vide, refus anonyme 401, frontend et assets servis en 200 sur `/`, `/caisse`, `/gps` et `/bons`, boutique disponible et deux services PM2 en ligne. Aucun paiement métier n'a été créé pour les vérifications. Seul `boukir-backoffic_officiele` a été redémarré ; aucun fichier de BoukirEcom n'était concerné. Les uploads modifiés sont conservés et leurs empreintes ont été contrôlées.

État complet : `state.json` dans la release et `output/payment-search-deploy-state.json` localement. Retour arrière : restaurer Boukir à `b66c73868376280f1bc642d713fb8f821033ad63` avec `git reset --keep`, rétablir l'ancienne cible de `frontend/dist`, puis redémarrer `boukir-backoffic_officiele`.
