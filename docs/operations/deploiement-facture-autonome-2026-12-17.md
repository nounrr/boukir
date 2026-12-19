# Facturation autonome — 17 décembre 2026

Déployée sur https://facture.boukirdiamond.com dans `/var/www/boukir-facture`, service PM2 `boukir-facture`, écoute locale `127.0.0.1:3102`. Base MySQL dédiée `boukir_facture`, utilisateur SQL propre limité à cette base, secret JWT et premier compte indépendants. La clé publique RSA locale MySQL est épinglée dans la configuration pour l’authentification caching_sha2_password.

Certificat Let's Encrypt obtenu pour le sous-domaine, expiration annoncée au 17 mars 2027 avec renouvellement automatique. Configuration nginx dédiée, redirection HTTP vers HTTPS et proxy vers le nouveau service. Aucun redémarrage du backoffice effectué.

Vérifications réussies : sept tests unitaires, compilation serveur, test MySQL transactionnel du brouillon, validation, numérotation, répétition de validation, annulation et restauration du stock. Les données temporaires ont été annulées par rollback. Vérifications HTTPS : page et santé HTTP 200, connexion administrateur, autorisation dédiée, refus des requêtes anonymes et liste des sociétés vide. Services facture et backoffice en ligne.

L’application démarre avec une base vide. Les données existantes et le module historique du backoffice sont conservés ; leur migration et le retrait de l’ancien accès ne font pas partie de cette mise en ligne.

Les identifiants initiaux sont conservés dans un fichier privé serveur `/var/www/boukir-facture/admin-access.txt` et une copie locale exclue de Git, `output/facture-deploy/admin-access.txt`. Les variables de création du premier compte ont été retirées de `.env` après initialisation.

Incident rencontré : disque système plein avant l’installation. Seul le cache npm reconstructible a été nettoyé, ainsi que le cache temporaire créé pour cette installation. Aucun journal ni ancienne release supprimé. Après déploiement, environ 302 Mo restent disponibles sur 96 Go ; un nettoyage contrôlé ou une augmentation de capacité est nécessaire. Les anciennes releases occupaient environ 60 Go.

Retour arrière : arrêter uniquement `boukir-facture`, désactiver son vhost dédié et recharger nginx après `nginx -t`. Conserver la base, les secrets et les éventuelles données créées. Ne pas modifier les services du backoffice.
