# Recalcul du stock des achats des 7 et 8 décembre 2026

Périmètre demandé et confirmé : produits/variantes présents sur les bons de commande créés les 7 et 8 décembre, en heure SQL +01:00. Au contrôle du 8 décembre vers 02:10, 25 bons CMD6026 à CMD6050, tous en attente, représentent 44 références produit/variante. Aucun bon créé le 8 décembre n’existe encore au contrôle. Cette opération ponctuelle ne traite pas automatiquement les futurs bons de la journée.

Le stock attendu a été recalculé à partir de la dernière base de comptage pour 36 références, ou du stock initial zéro attesté par le journal de création pour les 8 produits créés après le comptage. Les achats et les autres mouvements postérieurs ont été ajoutés avec leurs signes, unités et facteurs ; les documents annulés sont exclus. Les mouvements des anciens documents modifiés après comptage ont été recherchés : aucun dans ce périmètre. Aucun mouvement ecommerce ni transfert de dépôt ne concerne ces références sur cette période. Les lignes d’achat de ces 25 bons sont toutes dans l’unité de base, sans unit_id. Elles étaient déjà intégrées au stock.

43 références étaient conformes et n’ont pas été modifiées. Une correction nécessaire sur le produit 2979, Fer à Béton 6 Torsadé - SONASID :

- Comptage : 0.
- Achat CMD6030 : +1042 en unité de base.
- Sortie 25959 : -1042 en unité de base.
- Sorties 26023 et 26054 : -(3 + 27) × 2,79 = -83,70.
- Avoirs client 3922 et 3931 : +(6 + 23) × 2,79 = +80,91.
- Stock attendu : -2,79, au lieu de -1 ; correction -1,79.
- Catalogue passé de -1 à -2,79. Lot de comptage 23165 passé de -1043 à -1044,79 ; le lot d’achat conserve +1042. Total des lots : -2,79.

Les 25 bons n’ont pas été annulés/recréés : cela aurait provoqué des mouvements supplémentaires sans corriger la cause. Leurs statuts et leurs dates de modification sont identiques avant/après. Les prix des produits et lots, les quantités immuables du comptage et les coûts associés n’ont pas changé.

Opération transactionnelle avec suspension temporaire du seul service boukir-backoffic_officiele, comparaison des sources avec le calcul préparé, verrouillage des stocks et sauvegarde privée avant modification. Sauvegarde et résultats : /var/www/releases/stock-rebuild-20261208-0116/{input.json,plan.json,before.json,after.json,state.json}. La première tentative, dans stock-rebuild-20261208-0115, a été intégralement annulée par transaction : le contrôle final utilisait le catalogue parent pour une variante. Le contrôle a été corrigé puis l’opération reprise ; aucun changement de la première tentative n’a été conservé.

Après commit et redémarrage : API HTTP 200. Une nouvelle extraction et un second recalcul constatent zéro correction nécessaire au catalogue et aux lots pour les 44 références. Le produit 2969 conserve -10, conformément à sa base zéro et aux mouvements. Les anciens écarts hors de ce périmètre (notamment le produit 7622 sans achat sur ces dates et l’annulation de CMD6025 créé le 5 décembre) ne sont pas corrigés par cette opération.

Pièces locales privées : output/purchase-stock-rebuild-applied-plan.json, output/purchase-stock-rebuild-state.json, output/purchase-stock-rebuild-preview.json (contrôle final), output/purchase-stock-rebuild-input.json. Scripts reproductibles de calcul : output/build-purchase-stock-preview.py et output/build-purchase-stock-lot-preview.py. Une nouvelle application sans nouvelle préparation est refusée par le contrôle des sources ; le recalcul final ne demande aucun ajustement, ce qui évite de doubler la correction.

## Complément : bons créés OU validés sur la période

Le 8 décembre, à la demande de l’utilisateur, le périmètre a été limité aux achats créés ou validés les 7 et 8 décembre. La reprise globale des autres négatifs a été interrompue avant toute mutation. Aucun correctif de code métier ni aucune correction supplémentaire de stock issue de cette exploration n’a été publié.

L’historique SQL des transitions de statut ajoute CMD6022 aux 25 bons créés sur la période : créé le 5 décembre à 21:40:24, passé de En attente à Validé le 7 décembre à 12:22:14. Ses 25 lignes étaient déjà représentées dans la reprise du comptage. Exemple : produit 4863, variante 461, achat 100, saisie physique du comptage 100, stock de base 100. La validation ne justifie pas un second ajout de ces mêmes 100. Les 25 anciens lots sont antérieurs aux nouveaux lots de comptage et ont été remis à zéro lors de la reprise ; leur indicateur de validation ne représente pas une réception supplémentaire.

Vérification indépendante entièrement en SQL (CTE), exécutée dans une transaction READ ONLY : 26 bons, 51 produits, 69 références produit/variante. La base est la quantité immuable du dernier comptage, ou le zéro initial attesté par l’insertion des produits nouvellement créés. Les nouveaux achats et les autres documents enregistrés après cette base sont exprimés en unité de base avec leur facteur, puis rapprochés du catalogue et des lots actifs. Résultat : 69 références conformes, aucune base manquante, aucun écart catalogue/lots/calcul. Aucun mouvement ecommerce ni transfert sur les références concernées.

La base de données contient pour le 7 décembre 25 commandes créées, 117 sorties, 158 comptants et 16 avoirs client ; aucun de ces documents n’a été créé le 8 décembre à l’heure du contrôle. Ces mouvements du 7 ne doivent pas être ignorés lors d’un calcul partant de la reprise du 7 à 00:11.

Les deux négatifs dans ce périmètre sont 2969 (-10) et 2979 (-2,79), tous deux avec une base de comptage 0. Ils correspondent aux sorties nettes enregistrées, pas à une entrée d’achat oubliée. Les autres négatifs, dont l’ancien défaut d’unité sur COM37184/produit 7622, restent hors de l’opération limitée aux achats. Aucune nouvelle quantité n’a été ajoutée lors de cette vérification.

SQL exact : output/purchase-created-validated-reconciliation.sql. Résultat complet : output/purchase-created-validated-sql-result.json. Historique des validations : output/purchase-created-validated-scope.json. Détail de CMD6022 : output/purchase6022-inspect.json.
