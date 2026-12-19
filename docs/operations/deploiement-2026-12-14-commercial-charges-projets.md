# Déploiement du 14 décembre 2026 — commerciaux, charges et projets

Publication terminée et vérifiée en production.

- Release : `/var/www/releases/commercial-charges-projects-20261214-200536`
- Commit serveur : `0c6f608f5f475763a17b171e72a7ddb73e55096f`
- Version frontend : `2026-12-14T20:05:44.085Z`
- Service PM2 : `boukir-backoffic_officiele`, en ligne.
- Sources publiées : 46 fichiers. Les changements déjà présents en production ont été conservés.

## Changements

- Inclusion des mouvements commerciaux dans le chiffre d’affaires et ses détails ; calcul du bénéfice tenant compte de la commission commerciale ; mouvements affichés dans les profits commerciaux.
- Annulation des bons commerciaux non validés et modification des bons autorisés avant validation.
- Identification des bons commerciaux dans les listes, détails et impressions ; prix de base dans le formulaire concerné.
- Détails des bons dans le profil de charge ; cartes et filtres des charges depuis le comptage du 8 décembre 2026, avec synthèses hebdomadaires et mensuelles et séparation des charges fixes.
- Saisie décimale avec virgule ou point et PV2 dans les lignes détaillées des projets.

## Vérifications

- 58 tests serveur réussis dans la release isolée, sans connexion à la base de production.
- Compilation frontend réussie ; configuration Google Maps préservée.
- Pages servies par nginx et ressources principales vérifiées ; version publiée conforme.
- Six contrôles API authentifiés en lecture seule réussis : chiffre d’affaires, détail journalier, statistiques détaillées, profits commerciaux, charges et synthèse des charges fixes.
- Contrôle indépendant final : dépôt serveur propre, commit conforme, santé backend `ok`, version frontend conforme.
- Aucune migration de schéma ni mutation de données métier pendant les vérifications. Configuration privée et connexion à la base conservées.

## Retour arrière

Les sources précédentes sont sauvegardées dans `backup` sous la release. Le commit précédent est `bc0d5a86bcccb64c37b20ea54b448d81d573b38d` et le build précédent est `/var/www/releases/employee-full-access-20261214-144520/source/frontend/dist`.

En cas de besoin, vérifier les publications intervenues depuis, annuler le commit de publication, rétablir atomiquement le lien `frontend/dist` vers le build précédent, puis redémarrer uniquement le service PM2 indiqué et contrôler sa santé. Les anciens fichiers statiques restent disponibles pour les sessions déjà ouvertes.

Les journaux et le manifeste sont conservés dans la release serveur ; une copie locale figure dans `output/commercial-final-deploy/`.
