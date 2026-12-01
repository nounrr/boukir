# Déploiements du 25 novembre 2026

## Backoffice et API

Version publiée : `2026-11-25T17:34:54.103Z`. Commit de production : `b9359fc98d636a7071be4b6ade03311c533dc4f4`.
Release et sauvegardes : `/var/www/releases/final-backoffice-20261125-182522`.

La version affiche PV3 (PV2 moins 3 %) dans les bons, la recherche rapide, les unités, les dépôts, les projets, les corrections de prix et le PDF du stock. La notification de nouvelle commande est enregistrée dans la transaction du checkout, pour les invités comme pour les clients connectés. Socket.IO avertit les comptes PDG et ChefChauffeur ; le polling récupère les alertes manquées. Les états lu/non lu sont propres à chaque employé et le son peut être désactivé.

Les tables `ecommerce_order_notifications`, `ecommerce_order_notification_reads` et `product_image_embeddings` ont été créées sans réécriture des commandes existantes. Les routes et utilitaires de recherche visuelle ont été repris depuis origin/main pour accompagner le nouveau storefront. Le comportement personnalisé de conseil de l'assistant existant a été conservé.

Vérifications : compilation de la source préparée, 20 tests serveur, API de notifications authentifiée, refus anonyme, validation des reçus, historique des prix validés, prix d'achat, routes photo/lens et fichier audio. Les contrôles de production n'ont créé aucune commande métier. Les parcours sonore, invité/client, lecture et lien vers le bon avaient été vérifiés dans un navigateur avec des données synthétiques.

La clé `GEMINI_API_KEY` est absente en production : la recherche visuelle avancée et son worker restent désactivés jusqu'à sa configuration.

La source complète préparée est conservée dans `C:\Users\med\AppData\Local\Temp\boukir-bons-payments-20261125-ru1gu0dj`. Elle contient des évolutions de production absentes du checkout principal ; partir de cette source ou réconcilier à nouveau la production pour le prochain déploiement.

## BoukirEcom

Le dépôt local `ecom` et la production ont été avancés en fast-forward vers `78a01a1282f08fb5345518e514c64493e5842d08`.
Release active : `/var/www/releases/boukir-ecom-20261125-182017`. Build Next.js : `x6y5xJwY3XNp9iV7VDE73`.
Le chemin `/var/www/boukirEcom/.next` pointe vers `/var/www/releases/boukir-ecom-20261125-182017/source/.next` ; conserver ce répertoire tant que cette release est active.

La compilation Next.js et TypeScript a été effectuée séparément de la version active. Les modifications opérationnelles existantes de `package.json` et `package-lock.json` ont été conservées. Les anciens chunks statiques restent disponibles dans la nouvelle release.

Vérifications : 12 tests ciblés du storefront, aperçu isolé puis réponses HTTP 200 de `/fr`, `/ar`, `/fr/shop`, `/fr/magasin`, `/fr/checkout` et du nouveau logo. Les routes françaises principales ont aussi été contrôlées via Nginx HTTPS. Seuls les processus PM2 `boukir-backoffic_officiele` et `boukirEcom-front` ont été redémarrés.

La précédente cible de build de la boutique est `/var/www/releases/ecom-maalem-navigation-4f6c8ce/app/.next`. Les sources précédentes correspondent au commit `69db3bd4812b80b80284556f779a85e3f6aa59f0`. Les sauvegardes du backoffice sont sous `backup/` dans sa release ; les schémas ajoutés sont compatibles avec la version précédente.
