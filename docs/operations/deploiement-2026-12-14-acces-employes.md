# Gestion complète des employés — 14 décembre 2026

Déployé et vérifié. Commit production : `bc0d5a86bcccb64c37b20ea54b448d81d573b38d`. Release : `/var/www/releases/employee-full-access-20261214-144520`. Version frontend : `2026-12-14T14:45:31.701Z`.

Les six autorisations Employés donnent aussi la création, modification, suppression et validation des versements de salaire, ainsi que la gestion des documents et de leurs types. Le téléchargement de fichiers est autorisé pour cette gestion complète. Un formulaire permet de remplacer le fichier ou le type d'un document. Les restrictions propres aux comptes PDG et à l'attribution centralisée des accès restent en place.

Dix sources publiées depuis le même commit de base que la production, sans les changements commerciaux locaux en cours. Trois tests ciblés réussis sur les sources de la release ; compilation Vite réussie. Les tests utilisent une configuration SQL inaccessible et des requêtes simulées. Aucune migration ni modification des comptes ou données métier.

Seul `boukir-backoffic_officiele` a été redémarré. Santé API et service PM2 vérifiés ; pages Employés, documents et salaires, version et assets principaux vérifiés via Nginx interne sur le port 8081. Les anciens assets sont conservés pour les sessions déjà ouvertes.

Contrôle HTTPS public sans certificat client : HTTP 400 « No required SSL certificate was sent » pour `/version.json` et `/employees`. La protection par certificat client préexistante a été conservée.

La première publication a été annulée automatiquement après un refus de lecture du build par Nginx : le dossier parent privé empêchait sa traversée. Après correction du droit de traversée sur le seul dossier de release (0711), la seconde publication a passé les contrôles. Les sauvegardes restent privées dans `backup/` (0700).

État : `state.json` et `manifest.json` dans la release ; copie locale `output/employee-access-deploy-state.json`. Tests et compilation : `tests.log`, `build.log`. Conserver la release tant que `frontend/dist` pointe vers son build.

Retour arrière : rétablir les dix sources depuis `backup/` (retirer le nouveau test s'il n'a pas été modifié depuis), rétablir atomiquement le lien `frontend/dist` vers `/var/www/releases/commercial-profit-20261211-bca07805/frontend-dist`, puis redémarrer uniquement `boukir-backoffic_officiele` et vérifier sa santé. Préserver les modifications ultérieures et enregistrer le retour arrière dans Git.
