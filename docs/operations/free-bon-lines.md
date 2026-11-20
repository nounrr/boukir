# Lignes libres dans les bons

Le formulaire partagé propose « Ajouter ligne détaillée » pour les commandes, sorties, comptants, devis, avoirs clients/comptants/fournisseurs/e-commerce et bons véhicule. Les charges et avoirs de charge conservent leur mécanisme existant.

Une ligne libre contient une désignation, une quantité et un prix unitaire. Elle n’est liée à aucun produit, variante, unité catalogue ou snapshot. La table `bon_free_lines`, créée au démarrage, conserve ces lignes par type et identifiant de bon. Les écritures restent dans la transaction du bon. Aucun article ni stock n’est créé ou modifié pour une ligne libre.

Le middleware retire les lignes libres du traitement des articles catalogue ; les routes ajoutent leur sous-total lors d’un recalcul du montant du bon. Les contrôles de plafond, de paiement, de statut et d’autorisation restent ceux des routes existantes. Les avoirs e-commerce avec des lignes libres restent liés à une commande et leur montant cumulé ne peut pas dépasser le montant de celle-ci.

Les réponses de consultation réintègrent les lignes libres pour l’affichage, la modification et les impressions existantes. Les transformations de devis et les avoirs complets issus de sorties/comptants copient ces lignes dans la même transaction. Leur suppression suit celle du bon. Dans le popup de correction de situation client, elles sont consultables ; leur modification se fait dans la page Bons.

Le schéma des tables d’articles et leurs clés étrangères restent inchangés. Les bons historiques sans lignes libres ne sont pas réécrits.

Tests : `node --test backend/utils/bonFreeLines.test.js`. Le test SQL/HTTP optionnel utilise une base locale éphémère, un export de schéma sans données fourni par `FREE_LINE_SCHEMA`, et les variables `RUN_FREE_LINE_DB_TESTS=1` et `TEST_DB_PASSWORD`. Il couvre les neuf routes, création/modification, bons mixtes, transformations de devis et absence de mouvement de stock pour les lignes libres. Ne pas activer ce test sur la base de production.
