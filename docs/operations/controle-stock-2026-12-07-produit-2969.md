# Contrôle du stock du 7 décembre 2026 — produit 2969

Analyse en lecture seule, sans correction des quantités de production. Le contrôle porte sur la journée du 7 décembre ; la lecture de confirmation du 8 décembre trouve toujours -10 pour le produit 2969.

## Produit 2969 : Sable de mer détail / رمل بالتجزئة

Unité : m³. Le comptage « Comptage du 04/12/2026 », session 7, a été appliqué le 7 décembre à 00:11, heure SQL +01:00. Aucune ligne de comptage n’existe pour ce produit. La procédure a donc créé une base de 0, sans mesure physique attestant ce zéro. L’ancien catalogue indiquait 211 avant la reprise ; cette valeur historique ne justifie pas une restauration automatique.

| Mouvement retenu | Références | Quantité m³ |
|---|---|---:|
| Base issue de la reprise | Lot 23155, aucun comptage saisi | 0 |
| Achats en attente | CMD6028 : 5 ; CMD6032 : 5 ; CMD6041 : 5 ; CMD6048 : 3 | +18 |
| Sorties en attente | 25948 : 5 ; 25950 : 3 ; 25961 : 5 ; 26017 : 5 ; 26028 : 5 | -23 |
| Comptants en attente | 37151 : 3 ; 37174 : 2 | -5 |
| Avoirs client/comptant/fournisseur/ecommerce | Aucune ligne pour ce produit sur la période contrôlée | 0 |
| Transferts et commandes ecommerce | Aucun mouvement identifié | 0 |
| Solde calculé et catalogue | 0 + 18 - 23 - 5 | **-10** |

La somme des lots actifs confirme le résultat : -28 sur la base, plus 5 + 5 + 5 + 3 sur les achats, soit -10. Les journaux de modification du catalogue confirment les achats dès leur création. Les lignes d’achat temporairement ajoutées puis retirées (CMD6029, CMD6031) et la ligne déplacée de CMD6037 à CMD6048 ne doivent pas être recomptées. Les achats encore en attente ne contribuent pas aux coûts avant validation.

Conclusion limitée : le calcul informatique est cohérent, les achats ne manquent pas ; le stock physique initial ne peut pas être validé sans comptage de ce produit. Le stock ecommerce séparé de 186 n’est pas une nouvelle entrée d’achat et n’a pas été ajouté à ce calcul.

## Écarts relevés lors du contrôle élargi

25 écarts catalogue/lots : 9 produits sans variante et 16 variantes. Ils ne concernent pas le produit 2969. Le rapprochement interne n’atteste pas à lui seul la justesse de tout le stock physique.

22 écarts correspondent exactement aux lignes de CMD6025 : créé le 5 décembre, antérieur à la reprise du comptage, annulé le 7 décembre à 10:33:55. Le catalogue a été diminué des anciennes quantités alors que les anciens lots avaient déjà été remplacés par le comptage. Aucun transfert au dépôt ne justifie ces écarts. Une correction doit préserver la base comptée et les mouvements ultérieurs, sans réintroduire les anciens achats.

Le produit 8031 a subi un ajout direct de 1 au catalogue sans augmentation correspondante du lot. Les variantes 18 et 20 du produit 6092 présentent chacune un catalogue inférieur de 2 au résultat comptage moins ventes et au total des lots ; leur cause précise reste non établie par les journaux disponibles.

| Produit | Variante | Catalogue | Lots actifs | Catalogue moins lots | Explication |
|---|---:|---:|---:|---:|---|
| 1353 | — | -3 | 47 | -50 | Annulation CMD6025 après reprise du comptage |
| 2028 | — | 119 | 215 | -96 | Annulation CMD6025 après reprise du comptage |
| 2030 | — | -62 | 66 | -128 | Annulation CMD6025 après reprise du comptage |
| 2031 | — | -85 | 43 | -128 | Annulation CMD6025 après reprise du comptage |
| 2032 | — | 303 | 471 | -168 | Annulation CMD6025 après reprise du comptage |
| 3936 | — | 946 | 1234 | -288 | Annulation CMD6025 après reprise du comptage |
| 4507 | — | 224 | 344 | -120 | Annulation CMD6025 après reprise du comptage |
| 6094 | — | 10 | 60 | -50 | Annulation CMD6025 après reprise du comptage |
| 8031 | — | 2 | 1 | 1 | Modification directe catalogue +1 sans lot |
| 6092 | 18 | 659 | 661 | -2 | Cause exacte non établie ; catalogue inférieur aux ventes et lots de 2 |
| 6092 | 20 | 323 | 325 | -2 | Cause exacte non établie ; catalogue inférieur aux ventes et lots de 2 |
| 1101 | 252 | 29 | 41 | -12 | Annulation CMD6025 après reprise du comptage |
| 1101 | 254 | 3 | 15 | -12 | Annulation CMD6025 après reprise du comptage |
| 1101 | 256 | 6 | 18 | -12 | Annulation CMD6025 après reprise du comptage |
| 1101 | 266 | 13 | 25 | -12 | Annulation CMD6025 après reprise du comptage |
| 1101 | 267 | 43 | 55 | -12 | Annulation CMD6025 après reprise du comptage |
| 1101 | 277 | 20 | 32 | -12 | Annulation CMD6025 après reprise du comptage |
| 1101 | 279 | 8 | 20 | -12 | Annulation CMD6025 après reprise du comptage |
| 1101 | 280 | 22 | 34 | -12 | Annulation CMD6025 après reprise du comptage |
| 1101 | 289 | 25 | 37 | -12 | Annulation CMD6025 après reprise du comptage |
| 1101 | 291 | 22 | 34 | -12 | Annulation CMD6025 après reprise du comptage |
| 1201 | 420 | 31 | 47 | -16 | Annulation CMD6025 après reprise du comptage |
| 1201 | 422 | 12 | 28 | -16 | Annulation CMD6025 après reprise du comptage |
| 1201 | 423 | 22 | 38 | -16 | Annulation CMD6025 après reprise du comptage |
| 1201 | 425 | 50 | 66 | -16 | Annulation CMD6025 après reprise du comptage |

Aucune quantité corrigée dans cette analyse. Sources privées conservées dans output/product2969-audit.json, output/stock-global-check.json, output/stock-exceptions-details.json, output/stock-cancelled-count-overlap.json et output/stock6092-lines.json. Synthèse structurée : output/stock-reconciliation-20261207.json.

## Vérification des unités des bons comptant — 8 décembre

La version actuellement en production appelle toBaseStockItems pour la création, la modification (restitution des anciennes lignes puis débit des nouvelles), la suppression, les changements de statut et la transformation en avoir. Le catalogue et les lots utilisent les quantités converties. La quantité enregistrée sur la ligne reste exprimée dans son unité de vente. La base et les unités marquées par défaut utilisent le facteur 1 ; les autres unités utilisent leur conversion_factor. Le formulaire compare la disponibilité après conversion dans la même unité.

Régression reproduite en base MySQL locale isolée, via les vraies routes Comptant et Sortie : stock de 0,84 rouleau de 50 m, vente de 3 ML -> 0,78 ; modification à 5 ML -> 0,74 ; passage à 0,5 rouleau -> 0,34 ; même sauvegarde répétée -> 0,34 ; retour à 10 ML -> 0,64 ; changement entre deux unités secondaires, unité de base explicite, annulation, réactivation, avoir et suppression : catalogue et lots restent concordants. Le découpage réel 0,84 ML disponible + 2,16 ML indisponible est aussi testé : total consommé 0,06 rouleau. La fixture applique les migrations de précision et de comptage uniquement dans sa base jetable pour correspondre au schéma de production. Test d’intégration réussi, plus 8 tests unitaires réussis.

Cas ancien confirmé en production : produit 7622, Double Paroi Rouge 160 50MT, unité de base ROULEAU 50 m, base comptée 0,84. COM37184 en attente contient 0,84 ML + 2,16 ML, facteur 0,02, sur le lot de comptage 27056. Catalogue et lot affichent -2,16 : les anciennes lignes ont retiré 3 rouleaux au lieu de 0,06, soit un retrait excessif de 2,94 rouleaux pour ce bon. Le code corrigé ne répare pas rétroactivement les quantités déjà débitées. Aucun stock de production n’a été corrigé dans ce contrôle. La table stock_unit_repair_log est absente au contrôle ; cela ne permet pas d’attester une réparation antérieure des lignes concernées.

Sources supplémentaires : output/comptant-unit-real-example.json et output/comptant-unit-history-check.json. Seul le test de régression local a été renforcé ; aucune nouvelle publication de code métier n’a été faite.
