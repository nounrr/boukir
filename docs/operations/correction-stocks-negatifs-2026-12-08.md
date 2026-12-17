# Correction des erreurs de stock et des achats absorbés par le comptage — 8 décembre 2026

Appliqué et vérifié en production. Commit `5c6069ae63127a5e5cb885ab4dfb95621b2681f9`. Release privée : `/var/www/releases/negative-stock-20261208-0140`. Deux fichiers de code métier publiés : backend/routes/commandes.js et backend/utils/commandeStock.js. Le frontend n’a pas été recompilé ; l’API utilisée par Stock retourne les quantités corrigées.

## Causes corrigées

Les ventes et comptants utilisaient auparavant les quantités saisies sans leur facteur d’unité. La conversion côté serveur était déjà déployée ; les stocks historiques n’avaient pas été réparés. Sept produits ont été recalculés depuis le comptage et les ventes/avoirs conservés, avec leurs facteurs : 1234, 3577, 4455, 4903, 5022, 7436 et 7622. La correction des anciennes lignes n’altère pas les quantités et unités des bons.

L’annulation de CMD6025 (créé avant la reprise du comptage et annulé après) avait déduit à nouveau les anciennes quantités du catalogue. Les 22 références produit/variante concernées ont été rétablies selon la base comptée et les mouvements postérieurs. Le nouveau code ignore désormais l’effet quantitatif d’un achat dont created_at est antérieur ou égal à l’application d’un comptage pour cette entité. La protection est utilisée lors des changements de statut, de la modification et de la suppression des achats, ainsi que pour la mise à jour des lots restants. Un achat créé après la base conserve son effet normal et sa conversion.

Deux variantes du produit 6092 ont été rapprochées du comptage et des ventes : +2 chacune, catalogue remis au total des lots. L’ajustement manuel +1 du produit 8031 a été conservé : seul son lot a été synchronisé de 1 à 2. Aucun document n’a été annulé/recréé et aucun prix ni poids immuable de comptage n’a été modifié.

## Application et contrôles

45 références analysées : 31 quantités catalogue corrigées et 8 quantités de lots corrigées. Transaction SQL, sauvegardes complètes des produits/variantes/lots/bases et états des achats dans before.json, vérification des valeurs sources avant application, suspension puis redémarrage du seul service boukir-backoffic_officiele. Une première tentative a été intégralement annulée avant publication par le contrôle d’intégrité du payload (fins de ligne CRLF contre LF) ; la vérification a été normalisée puis l’opération appliquée. Le code précédent est dans code-before/. Le nouveau code est enregistré dans Git.

10 tests réussis localement et 10 sur le serveur, dont les vraies routes HTTP dans une base MySQL jetable : modification d’unité et de quantité, sauvegarde identique répétée, découpage disponible/indisponible, annulation, réactivation, retour, suppression, achat ancien après comptage et nouvel achat après comptage. Les migrations nécessaires sont appliquées uniquement à la fixture. Le compte applicatif ne peut pas créer de base de test ; le test serveur a donc utilisé une connexion root par socket uniquement dans la copie de staging et la base jetable. Aucun droit du compte applicatif n’a été modifié.

Après déploiement, santé API HTTP 200. Lecture authentifiée de la véritable API /api/products/search via Nginx interne : produit 7622 = 0,78 ; 1234 = 0,77 ; 2030 = 66 ; 2031 = 43 ; 4455 = 0. Les quantités catalogue et snapshot_quantite_total sont identiques. Le produit 2969 reste à -10 conformément aux mouvements et à l’absence de saisie de comptage.

Un second audit global retrouve 14 références négatives, chacune avec catalogue égal au total des lots et au recalcul ; aucun autre écart n’est retourné. Avant correction, 23 références étaient négatives au catalogue et 20 dans les lots. Les différences de ces deux nombres venaient notamment de l’annulation de CMD6025.

## Références restant négatives

12 n’ont aucune saisie dans le comptage appliqué (base zéro par défaut). Deux ont une quantité comptée inférieure aux sorties nettes. Une quantité physique est nécessaire pour corriger la base de façon justifiée ; aucune quantité fictive n’a été introduite pour masquer ces soldes.

| Produit | Variante | Désignation | Base | Solde | Comptage saisi |
|---|---:|---|---:|---:|---|
| 2969 | — | Sable de mer détail | 0.000 | -10.000 | Non |
| 2972 | — | Gravette G1 - détail | 0.000 | -2.000 | Non |
| 2979 | — | Fer à Béton 6 Torsadé - SONASID | 0.000 | -2.79000000000000 | Non |
| 4497 | — | Livraison Redma Camion (Prix) | 0.000 | -1.000 | Non |
| 4597 | — | DATAIL متر حجر | 2.000 | -2.000 | Oui |
| 4873 | — | BELLOTA 1 kg Marteau | 0.000 | -1.000 | Non |
| 4903 | — | TUBE GORGE ROUGE DIAM 16 Q25 BIMAX | 0.130 | -0.33000000000000 | Oui |
| 4916 | — | FRAIS | 0.000 | -1.000 | Non |
| 6102 | — | WEBERCOL Classic 25 kg | 0.000 | -6.000 | Non |
| 7065 | — | Caniveau 10 x 10 - RAVENA | 0.000 | -1.000 | Non |
| 7356 | — | Transfort 12V 100W - EMO LIGHT | 0.000 | -24.000 | Non |
| 6130 | 51 | Silicone de Fixation One Bond | 0.000 | -6.000 | Non |
| 6190 | 73 | Silicone Coloré - KERAKOLL | 0.000 | -1.000 | Non |
| 5590 | 717 | Silicone 7070  - DEN BRAVEN | 0.000 | -1.000 | Non |

## Pièces de contrôle

Dans la release : input.json, plan.json, before.json, after.json, state.json, tests.log, manifest.json, code-before/ et source/ (copie de test). Ne pas publier les sauvegardes privées ni les environnements de staging.

Copies locales : output/negative-stock-final-plan.json ; output/negative-stock-deploy/state.json ; output/negative-stock-deploy/api-check.json ; output/negative-stock-deploy/tests.log ; output/negative-stock-input.json et output/negative-stock-preview.json pour le contrôle final limité aux 14 négatifs restants. Le plan initial complet est conservé dans la release.

La reprise est faite à valeurs absolues avec contrôle des sources ; une répétition du script avec l’ancien input est refusée après les corrections. Le script ne doit pas être exécuté aveuglément une seconde fois. Un retour arrière du code doit préserver les quantités déjà réparées, qui correspondent au comptage et aux mouvements convertis. Une restauration de before.json sans tenir compte des nouveaux mouvements est interdite.
