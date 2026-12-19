# Facturation avec structure Boukir — 17 décembre 2026

La version complète remplace la première application simplifiée sur https://facture.boukirdiamond.com.

## Version publiée

Sources indépendantes dans `/var/www/boukir-facture-v2`, service PM2 `boukir-facture-v2`, port local `3104`, base et utilisateur SQL dédiés `boukir_facture_v2`. Connexion MySQL par socket Unix local, secret JWT distinct. La configuration nginx dédiée sert `frontend/dist`, relaie `/api/`, `/uploads/` et les WebSockets vers cette seule application. HTTP redirige vers HTTPS.

Les composants du backoffice ont été repris : App, mise en page, menus, onglets de bons, catalogue, formulaires de produits, variantes, unités, snapshots, inventaires, contacts et gestion des factures. Le moteur de stock et le service de facturation utilisent le code Boukir d’origine. Les adaptations concernent l’isolation des connexions, les origines autorisées et les liens de comptage vers ce sous-domaine.

La structure SQL a été exportée sans données depuis la base Boukir. Les références de schéma dans les vues sont remplacées par le schéma dédié ; les vues utilisent SQL SECURITY INVOKER. Le contrôle `VIEW_TABLE_USAGE` confirme zéro dépendance vers une autre base métier. Les droits SQL sont limités à la nouvelle base. Aucun compte, stock ou document du backoffice n’est copié.

Le CIN du compte administrateur est `ADMINFACTURE`. Son mot de passe est celui du premier compte indépendant. Les identifiants privés sont conservés dans `/var/www/boukir-facture-v2/admin-access.txt` et leur copie locale exclue de Git. Aucun secret d’intégration externe n’est copié. Les workers externes GPS, messagerie d’invitations et indexation IA ne démarrent pas automatiquement.

## Contrôles

- Compilation complète réussie ; 26 tests ciblés réussis, un test MySQL optionnel désactivé.
- Test MySQL transactionnel : produits simples et variantes, unité de facteur 10, validation de facture, quantité du catalogue et des lots passant de 100 à 80, validation répétée sans nouveau mouvement, annulation ramenant catalogue et lots à 100. Rollback final ; aucun article ou document de contrôle conservé.
- Navigateur Playwright avec Edge : connexion CIN, tableau de bord, stock, formulaire produit avec unités et variantes, 17 onglets de bons et gestion des factures. Aucune réponse API en erreur pendant ces contrôles. Captures ordinateur et mobile examinées.
- API de santé HTTPS et services PM2 facture/backoffice en ligne. PID du backoffice conservé : `3984262`.
- Base vide confirmée après la recette : produits, snapshots et sociétés à zéro.
- Un test historique sur l’éligibilité des achats en attente échoue à l’identique dans le projet source ; ce comportement existant n’est pas modifié par la séparation.

## Bascule et retour arrière

L’application simplifiée `boukir-facture` a été arrêtée avant la bascule. L’absence de données dans son catalogue et ses tables de facturation a été confirmée après arrêt. Ses sources et sa base `boukir_facture` sont conservées.

La configuration nginx précédente est sauvegardée dans `/var/www/boukir-facture-v2/deploy/nginx.simple.before.conf`. Pour revenir à la première version, vérifier d’abord si des données ont été créées dans la version complète : elles doivent être conservées et ne peuvent pas être abandonnées silencieusement. Rétablir la configuration sauvegardée après `nginx -t`, redémarrer uniquement `boukir-facture`, recharger nginx et contrôler la santé. Conserver la nouvelle base et les deux ensembles de secrets.

## Espace disque

Seul l’ancien cache Next.js `/var/www/releases/site-phone-20261127-193956/source/.next/cache` a été supprimé après vérification qu’il ne correspondait pas au build actif ni à un service PM2. Sources, builds publiés, sauvegardes et données conservés. Les caches npm créés pour l’installation ont également été retirés. Environ 2 Go restaient libres après publication ; le disque reste chargé à 99 % et nécessite une gestion de capacité.
