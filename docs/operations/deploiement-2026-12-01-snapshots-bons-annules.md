# Exclusion des snapshots de bons annulés dans Stock

Déployé le 1 décembre 2026 dans le commit production `b9969d237698b57ea28c602db4aaa5c124b351d6`. Release : `/var/www/releases/cancelled-stock-snapshots-20261201-232049`. Base contrôlée : **`boukir`**. Seul `boukir-backoffic_officiele` a été redémarré ; le build frontend existant et les autres sources modifiées sur le serveur sont conservés.

## Problème et correction

Le produit 6983, BITU FLEX 4MM ARD ROUGE, avait un PA catalogue de 405 DH. Le dernier snapshot 19235, lié au bon 5433 annulé, avait un PA nul et une quantité de 6. Les requêtes de Stock utilisaient tous les snapshots sans contrôler l'annulation du bon, malgré `en_validation=0` sur ce snapshot. Il masquait le snapshot valide 14009 à 405 DH et participait aux quantités et au coût moyen affichés.

Un prédicat SQL partagé exclut maintenant tout snapshot dont le bon est `Annulé`. Il s'applique aux prix, au dernier snapshot, aux quantités, au tri par quantité, à la recherche par prix, au coût moyen, à la liste Stock, à la sélection des produits de bons, au détail produit/variantes et aux données utilisées pour les exports. Les autres snapshots inactifs conservent le comportement demandé précédemment. Les lots manuels et historiques sans bon correspondant restent utilisables.

Les snapshots de bons annulés restent conservés en base pour l'audit et la revalidation éventuelle ; ils ne sont plus présentés comme des lots utilisables dans Stock. Un produit ayant uniquement des snapshots de bons annulés revient au mode de la fiche produit, sans indicateur de snapshot utilisable. Aucun prix ni aucune quantité stockée n'a été modifié.

## Vérifications

7 tests serveur réussis : exclusion d'un bon annulé même si son snapshot porte `en_validation=1`, sélection du précédent prix, quantités, variantes, conservation des snapshots manuels et en attente, retour du lot lors d'une revalidation, export Excel et non-régression de la création des variantes. Le fichier backend a passé le contrôle syntaxique.

Avant publication, les véritables gestionnaires de recherche, liste et détail ont été exécutés sur les données de production avec les sources isolées. Les variantes 174 du produit 2819 et 411 du produit 6249 ont également été vérifiées contre les derniers snapshots admissibles en SQL.

Après publication, contrôles HTTP authentifiés réussis :

- Produit **6983** : PA affiché **405 DH**, coût moyen **413,10 DH**, quantité issue des snapshots **3 333**, dernier et seul snapshot présenté **14009**.
- Export Excel du produit : stock **3 333** ; export PDF valide.
- Produit **1949**, ayant uniquement des snapshots de bons annulés : mode `product`, dernier snapshot nul, total de snapshots nul.
- Snapshot annulé 19235 toujours présent et inchangé en base.
- Santé API et backoffice servis normalement après redémarrage.

État, sauvegardes des trois sources et scripts dans la release ; rapports locaux dans `output/cancelled-stock-snapshots`. Le retour arrière consiste à restaurer les sources depuis `backup`, supprimer les deux nouveaux fichiers absents avant cette livraison puis redémarrer le même service. Aucun retour arrière de données ou du frontend n'est nécessaire.
