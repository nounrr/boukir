# Publication du 16 décembre 2026 — Gestion factures et onglets commerciaux

Déploiement terminé et vérifié en production à 01:42, heure du Maroc.

- Release : `/var/www/releases/invoices-commercial-tabs-20261216-004027`.
- Commit serveur : `15d19f54318689ebeb5fa26e95d0d6f8f5ac2b3f`.
- Version frontend : `2026-12-16T00:40:43.669Z`.
- Service PM2 : `boukir-backoffic_officiele`, en ligne.
- 28 fichiers publiés ; les modifications déjà publiées ont été conservées.

## Fonctionnalités

Gestion factures par société : identité fiscale et logo, clients et fournisseurs distincts, six types de documents, PDF paginés avec références imprimées manuelles, statistiques propres à chaque société, stock existant lors de la validation des factures/avoirs et annulations. Les devis et bons de livraison ne déplacent aucun stock.

La page Bons comporte sept onglets commerciaux séparés : comptants payés et non payés, charges payées et non payées, avoirs commerciaux, avoirs comptants et avoirs de charge. Les onglets ordinaires correspondants excluent ces documents avant comptage et pagination. Le compte commercial reste limité à ses propres documents.

## Vérifications

- Dépôt de production propre et sources comparées avant publication, sans conflit ni changement concurrent.
- 76 tests réussis dans une release isolée avec accès SQL métier bloqué. La suite MySQL locale jetable avait déjà vérifié le cycle des factures et mouvements de stock.
- Compilation serveur réussie ; configuration Google Maps conservée.
- Ancien build et sources sauvegardés ; anciennes ressources statiques conservées pour les sessions ouvertes.
- Pages nginx, ressources principales et version servie conformes au nouveau build.
- 19 contrôles API authentifiés réussis : statistiques existantes, profits commerciaux, charges, accès à Gestion factures, sociétés, catalogue d’autorisations et dix consultations de listes commerciales/ordinaires.
- Schéma MySQL 8 vérifié avant publication : aucune table `gf_*` préexistante. L’initialisation additive a créé les six tables du module et la colonne `employees.acces_gestion_factures`.
- Le PDG dispose de l’accès ; les autres employés doivent recevoir l’autorisation dédiée via la console centrale. Aucun droit de gestion n’est déduit du simple accès aux anciennes archives de factures.

Les contrôles de production n’ont créé aucune société, facture ou mouvement de stock de test. Les appels de vérification sont des GET ; l’initialisation du module ajoute uniquement son schéma et son drapeau d’autorisation.

## Retour arrière

Commit précédent : `0c6f608f5f475763a17b171e72a7ddb73e55096f`.

Build précédent : `/var/www/releases/commercial-charges-projects-20261214-200536/source/frontend/dist`.

Les sources remplacées sont sauvegardées dans `backup/` sous la release. En cas de retour arrière, contrôler les publications intervenues depuis, annuler le commit de publication, rétablir atomiquement le lien `frontend/dist` vers le build précédent, puis redémarrer uniquement le service PM2 indiqué et contrôler sa santé. Conserver les nouvelles tables et leurs éventuelles données ; ne pas les supprimer lors d’un retour arrière applicatif.

Manifeste et journaux conservés dans la release serveur et dans `output/invoices-commercial-tabs-deploy/` localement.
