# Audit global des stocks modifiés depuis la correction du 8 décembre

Lecture seule en production. Aucun UPDATE/INSERT/DELETE/DDL, aucune suspension de service, aucun déploiement ni changement de stock. Les seuls fichiers créés sur le serveur sont des scripts d’audit et des résultats privés dans /tmp.

Période : 2026-12-08 02:41:33 au 2026-12-10 14:57:08 (heure SQL +01:00). Départ obtenu par la date du fichier after.json de la correction negative-stock-20261208-0140. Balayage de 7158 références produit/variante ; sélection élargie à 1182 références sur 704 produits ayant des changements de fiche, unité, bon ou ligne depuis cette date. Les variantes sont toutes incluses quand les anciens journaux de lignes ne permettent pas de distinguer la variante. Il ne s’agit donc pas de 1182 mouvements physiques distincts.

2756 lignes actuelles de bons depuis la base de comptage ou modifiées depuis celle-ci ont été extraites, avec les lignes supprimées/modifiées retrouvées dans les journaux depuis la correction. 27 lignes ecommerce et quatre lignes de transfert ont été contrôlées séparément. Le calcul utilise le dernier comptage immuable, ou le stock initial attesté par la création pour un produit nouveau, les documents non annulés et les facteurs des unités actuellement enregistrés. Les modifications d’anciens bons et l’historique incomplet des facteurs restent des limites explicites : une différence brute n’est pas automatiquement une erreur à corriger.

Répartition : 993 concordances simples, 127 concordances numériques avec anciens documents modifiés à surveiller, 3 concordances après conservation d’ajustements directs du catalogue (1438, 4873, 8114), 21 écarts à examiner, 26 références avec ecommerce traitées séparément, 7 variantes nouvelles sans preuve suffisante du stock initial et 5 services. Au total, 39 soldes catalogue négatifs dans les références couvertes ; cela ne signifie pas 39 erreurs prouvées.

Le cas ecommerce du produit 2009 a été rapproché de l’allocation réelle de la commande 23 : 20 unités réservées sur le lot 22210 expliquent la différence entre les pools de stock. Les autres références ecommerce ont une concordance numérique, sans confondre stock catalogue et stock réservé.

## Écarts à examiner — aucune correction effectuée

Les colonnes Catalogue et Lots sont les valeurs enregistrées ; Calcul est un rapprochement documentaire, pas une quantité physique certifiée. Pour les ajustements directs, le calcul conserve la modification du catalogue. Pour un ancien bon édité ou une variante sans base, il faut reconstruire la ligne historique avant de conclure.

| Produit | Variante | Catalogue | Lots | Calcul de référence | Analyse |
|---|---:|---:|---:|---:|---|
| 1261 | — | 14.185000000000 | 14.185000000000 | 14.175 | Écart de 0,01 avec la base et les lignes actuelles ; origine antérieure/arrondi à confirmer. |
| 1601 | — | 10.000000000000 | 550.000000000000 | 550.000000000000 | Transfert 61 vers stock : +540 dans les lots, catalogue non augmenté. |
| 1884 | — | 117.000000000000 | 417.000000000000 | 417.00000000000000 | Transfert 62 vers stock : +300 dans les lots, catalogue non augmenté. |
| 1886 | — | 2450.000000000000 | 2625.000000000000 | 2625.000000000000 | Transfert 62 vers stock : +175 dans les lots, catalogue non augmenté. |
| 1887 | — | 2302.000000000000 | 2422.000000000000 | 2422.00000000000000 | Transfert 62 vers stock : +120 dans les lots, catalogue non augmenté. |
| 1889 | — | 1561.185857142883 | 1561.185857142883 | 1547.85728571432510 | Conversions et ancien bon modifié : historique des unités/quantités à reprendre. |
| 1985 | — | 1044.000000000000 | 1044.000000000000 | 1038.000 | Annulation de l’ancienne sortie 23631 : ajout de 6 après comptage. |
| 1992 | — | 246.625000000000 | 246.635000000000 | 246.625 | Catalogue conforme ; lots supérieurs de 0,01 après modifications achat/sortie. |
| 2031 | — | 16.000000000000 | 16.000000000000 | 15.000 | Ancien document modifié ; différence de 1 à qualifier. |
| 2937 | — | 3.000000000000 | 3.000000000000 | 7.000 | Annulations des avoirs anciens 3906 et 3907 : retrait de 4 après comptage. |
| 3380 | 219 | 75.350000000000 | 75.350000000000 | 85.25000000000000 | Variante 219 : quantité et facteur d’unité donnent un écart de 9,9 ; vérifier historique de la conversion. |
| 3584 | — | 0E-12 | -5.000000000000 | 0.000 | Ajustement direct du catalogue identifié : 5 ; conservé dans le rapprochement. Non répercuté dans les lots. |
| 4460 | — | -12.000000000000 | -12.000000000000 | 0.000 | Différence -12 ; vérifier retrait/remplacement des lignes historiques, notamment avec 6376. |
| 5282 | — | 3.180333333333 | 3.180333333333 | 6.08033333333450 | Différence de conversion de 2,9 selon les unités actuelles ; historique à confirmer. |
| 5942 | — | 34.680000000000 | 34.680000000000 | 47.16000000000000 | Différence de conversion de 12,48 selon les unités actuelles ; historique à confirmer. |
| 6376 | — | 12.000000000000 | 12.000000000000 | 0.000 | Anciens avoirs/lignes modifiés ; différence de +12 à qualifier avec 4460. |
| 7359 | — | -1.000000000000 | -1.000000000000 | 1.000 | Avoirs 3906 et 3907 créés avant comptage, annulés le 8 : stock attendu 1, affiché -1. |
| 8085 | — | 1.000000000000 | 0E-12 | 1.000 | Ajustement direct du catalogue identifié : 1 ; conservé dans le rapprochement. Non répercuté dans les lots. |
| 8122 | — | 4.000000000000 | -3.000000000000 | 4.000 | Ajustement direct du catalogue identifié : 7 ; conservé dans le rapprochement. Non répercuté dans les lots. |
| 8162 | — | 0E-12 | -100.000000000000 | 0.00 | Produit non stockable ; catalogue 0, lots -100 après traitement de l’achat 6039. |
| 8169 | — | -23.000000000000 | 0 | 0 | Produit créé après le comptage, ajouté à un bon plus ancien : le calcul par date de création du bon est insuffisant ; -23 non déclaré erroné sans reconstruire la ligne. |

Les cas 7359 et 2937 sont rapprochés des annulations des avoirs 3906 et 3907 créés avant comptage : effets respectifs -2 et -4. Le produit 1985 présente le cas inverse d’une ancienne sortie 23631 annulée : +6 après comptage. Les transferts 61 et 62 ajoutent correctement 540, 300, 175 et 120 aux lots de 1601, 1884, 1886 et 1887, sans synchroniser le catalogue. Pour 3584, 8085 et 8122, l’ajustement direct du catalogue n’a pas été répercuté dans les lots.

## Consultation complète

Rapport HTML local filtrable de toutes les 1182 références : output/audit-global-stocks-2026-12-10.html. Rapport structuré avec chaque bon et quantité convertie : output/global-stock-audit-report.json. Données sources privées : output/global-stock-audit-input.json, output/global-stock-audit-extra.json et output/global-audit-ecommerce.json. Les sources peuvent contenir des données métier : ne pas publier les fichiers bruts.

Les 7 variantes non certifiables sont celles de produits 2763 (792), 8171 (786,787,788) et 8172 (789,790,791). Le rapport ne les déclare pas incorrectes : leur quantité initiale n’est pas attestée par une base de comptage ou un journal complet dans les sources disponibles.
