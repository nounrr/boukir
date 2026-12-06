# Reprise du stock depuis le dernier comptage

Appliqué le 6 décembre 2026 par SSH sur la base de production **`boukir`**.
Session **7 — Comptage du 04/12/2026** : **2 926** références comptées,
**4 212** références non comptées remises à zéro, soit **7 138** produits et
variantes. Quantité cumulée : **245 762,844**. La session est clôturée.

Release privée : `/var/www/releases/count-stock-20261206-TcCHsk`.
Commit fonctionnel : `d47e515993a4cebec43ba836036d2613cc9a7606`.
Sauvegarde avant modification :
`/var/www/releases/count-stock-20261206-TcCHsk/source/outputs/inventory-count-stock/before-count-7-1796598697533.json`.

Les 34 tests ciblés du serveur et un test MySQL dans une base jetable ont réussi.
Les contrôles après transaction comparent toutes les références au plan
sauvegardé : quantités et coûts conformes, prix affichés conservés, aucun ancien
lot avec une quantité non nulle. Seul `boukir-backoffic_officiele` a été suspendu
puis redémarré ; l'autre backend utilise `boukirBackofficeTest` et n'a pas été
modifié. Le frontend n'a pas été recompilé.

Santé de l'API publiée : HTTP 200. Les gestionnaires produits (détail et recherche)
et sessions répondent HTTP 200 sur un serveur de vérification local au serveur,
avec un contexte PDG injecté, sans modifier les mots de passe ou les sessions.
Le contrôle HTTP authentifié de l'API publiée rencontre la politique existante
de réauthentification hebdomadaire ; cette politique a été conservée.

## Effet

Le script sélectionne la session au plus grand identifiant, additionne toutes
ses saisies dans l'unité de base et remplace les stocks des produits et des
variantes séparément. Une entité non comptée reçoit zéro. Une session vide ou
déjà appliquée est refusée. Une référence comptée disparue bloque l'opération.

Les quantités de tous les anciens `product_snapshot` sont remises à zéro ; leurs
prix et liens historiques sont conservés. Un nouveau lot validé sans bon de
commande est créé pour chaque produit et variante, même à zéro. Les anciens lots
sont exclus des requêtes Stock par leur identifiant et leur entité, même si une
ancienne opération modifie ensuite leur quantité. La session est clôturée et sa
réouverture par l'API est refusée.

Le coût moyen actuel utilisé dans Stock est sauvegardé avant la remise à zéro.
La vue `inventory_cost_quantities` fournit ensuite les poids suivants : quantité
comptée au coût moyen sauvegardé, puis quantités des nouveaux achats converties
dans l'unité de base. Les achats antérieurs sont exclus, les variantes restent
distinctes et les achats annulés sont exclus. Les consommations des lots ne
modifient pas le poids initial du comptage. Par exemple, 10 unités comptées à
100 DH puis 5 achetées à 130 DH donnent 110 DH. Avec zéro unité comptée, le premier
achat fournit le nouveau coût ; avant cet achat le coût conservé reste disponible
sur la fiche et le lot initial. Un deuxième comptage remplace aussi la première
base et les achats intermédiaires.

Les routes de produits, bons, calculs, statistiques, avoirs, historique client et
contrôle du prix minimum utilisent la même source de pondération. Les coûts
spécifiques aux allocations e-commerce restent rattachés aux lots historiques.

## Exécution

1. Arrêter tous les écrivains de la base concernée : API, workers et imports.
2. Appliquer `backend/migrations/2026-12-06-inventory-count-stock-baseline.sql`
   avec l'outil habituel de migration. Cette migration crée deux tables et une
   vue ; elle ne remplace aucune quantité. Livrer les sources backend avec cette
   migration : les nouvelles requêtes dépendent de la vue.
3. Depuis la racine du projet, avec la configuration de la base cible, exécuter :

   ```powershell
   node backend/scripts/apply-latest-inventory-count.mjs
   ```

   Vérifier le numéro, le titre, les nombres d'entités et le détail dans
   `outputs/inventory-count-stock-preview.json`.
4. Appliquer dans la même fenêtre de maintenance :

   ```powershell
   node backend/scripts/apply-latest-inventory-count.mjs --apply --maintenance-confirmed
   ```

   La sauvegarde complète des fiches, lots, saisies, anciennes bases et du plan
   est écrite et synchronisée sur disque avant toute modification métier, dans
   `outputs/inventory-count-stock/before-count-*.json`. Les écritures, les contrôles
   et la clôture sont dans une transaction ; une erreur les annule ensemble.
5. Vérifier les stocks et coûts via les écrans Stock et Bons avant de rétablir
   les écrivains. Ne pas rejouer les anciens mouvements pour reconstruire le
   stock : la reprise représente déjà leur résultat physique. Une correction
   ultérieure d'un ancien bon exige de rapprocher ses effets sur les fiches et
   sur les lots actuels ; ce script ne réécrit pas ces anciens documents.

Le retour arrière de données doit être effectué avant reprise des écritures,
depuis la sauvegarde, en restaurant les quantités/coûts des fiches et les lots,
en supprimant les nouveaux lots et leur base/run, et en restaurant le statut de
la session. Ne pas restaurer cette sauvegarde après de nouveaux mouvements sans
un rapprochement de ces mouvements.

## Vérification locale

`node --test backend/utils/applyInventoryCount.test.js backend/utils/stockSnapshotEligibility.test.js backend/utils/employeeSalePrice.test.js backend/utils/stock.test.js backend/utils/priceAnomalies.test.js backend/utils/inventoryCounting.test.js`

La vue de coût est aussi exécutée sous SQLite avec seulement l'adaptation syntaxique
`<=>` vers `IS` et `CREATE OR REPLACE VIEW` vers `CREATE VIEW`.
Le script `backend/scripts/test-inventory-count-stock-mysql.mjs` a validé la
transaction complète sur MySQL dans une base isolée : prévisualisation,
échec de sauvegarde sans écriture, application, zéros, clôture, coût conservé,
nouvel achat en unité convertie et refus d'une deuxième application.
