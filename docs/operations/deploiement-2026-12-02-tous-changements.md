# Déploiement des changements actuels — 2 décembre 2026

État : déployé et vérifié. Release : `/var/www/releases/all-updates-20261202-122011`.

Backoffice : commit `9cbb06b9aeb7acf45426e7616b4cd31be26fcd26`, version frontend `2026-12-02T12:22:23.819Z`. Les 36 fichiers publiés comprennent les corrections des conflits de propositions de prix, des quantités de stock lors des duplications et transformations de devis, les alertes de prix, les variantes obligatoires et les saisies groupées de prix de lots. Les changements locaux déjà présents sur le serveur ont été conservés, notamment le GPS et les dates des bons employés.

Boutique : commit `71748ec2332a4c2ab7d6f0fbe14a4671bd7375d4`, build Next.js `xgG-F2XOwrR4BpFcYsRTF`. Les dix fichiers locaux concernés étaient déjà identiques aux sources présentes sur le serveur ; le nouveau build intègre aussi les changements d’inventaire et de localisation jusqu’ici présents sur disque. Les adaptations de package et de configuration du serveur sont conservées.

Les fusions ont été effectuées dans des worktrees séparés à partir des sources de production. Un conflit d’import de ProductFormModal a été résolu en conservant les deux imports nécessaires. Les anciens assets sont repris dans les nouveaux builds. Les uploads et les modifications GPS existantes n’ont pas été remplacés.

Validation : 69 tests backoffice réussis, 2 tests d’intégration non activés ; 13 tests boutique réussis. Compilations Vite et Next.js/TypeScript réussies. Aperçu Next isolé vérifié avant publication. Après publication : pages et assets du backoffice, version, API de santé, pages boutique françaises et arabes, catalogue, checkout et confidentialité accessibles. Contrôles authentifiés des produits, des propositions de prix, des alertes et des accès aux bons employés réussis. Le test SQL réel de l’allocation et du retrait de stock produit/variante/lot utilise exclusivement des tables temporaires, sans écrire de données métier. Les empreintes des sources publiées correspondent aux sources compilées.

Seuls `boukir-backoffic_officiele` et `boukirEcom-front` ont été redémarrés ; ils sont en ligne. Les scripts de réparation de prix et les imports historiques ne sont pas exécutés dans cette livraison.

État et sauvegardes : `state.json`, dossiers `boukir/backup` et anciens builds indiqués dans l’état de la release. Rapports locaux : `output/all-deploy-20261202/local-state.json` et `live-verification.json`. Conserver cette release car les builds actifs y sont liés. Pour un retour arrière, restaurer uniquement les sources sauvegardées de cette livraison et les anciens liens de build, puis redémarrer les deux services ; préserver les autres modifications de production.
