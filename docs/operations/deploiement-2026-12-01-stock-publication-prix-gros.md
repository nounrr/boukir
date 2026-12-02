# Stock : publication e-commerce et prix de gros — 1 décembre 2026

Filtre « E-commerce : tous / Publiés / Non publiés » déployé sur le backoffice de production, avec filtrage SQL avant pagination et conservation du filtre dans les exports Excel et PDF.

Release : `/var/www/releases/ecom-publication-20261201-220423`. Commit de production : `f43b8e63d635c0a3aa77f983c0704574b2879d19`. Version frontend : `2026-12-01T22:04:36.316Z`. Les trois fichiers concernés sont `backend/routes/products.js`, `frontend/src/pages/StockPage.tsx` et `frontend/src/store/api/productsApi.ts`. Les modifications déjà présentes sur le serveur ont été conservées dans la compilation. Seul `boukir-backoffic_officiele` a été redémarré ; les anciens assets sont conservés.

La base vérifiée est **`boukir` sur `srv1889434`**, distincte de la base locale `boukir3`. La mise à jour transactionnelle applique `min(ROUND(PA × 1,15, 6), PV1 positif, PV2 positif, PV3 positif)`, où `PV3 = ROUND(PV2 × 0,97, 6)`. Chaque produit, variante et lot utilise ses propres prix. Le pourcentage de gros est recalculé à partir du montant final. Les produits archivés sont inclus ; les services sont exclus. Le plafond peut produire un prix de gros inférieur au prix d'achat lorsque le prix de vente est déjà inférieur à celui-ci.

| Table | Lignes vérifiées | Lignes modifiées |
|---|---:|---:|
| products | 6 301 | 6 297 |
| product_variants | 747 | 516 |
| product_snapshot | 13 532 | 13 529 |

Sauvegarde privée avant écriture : `/var/www/releases/ecom-publication-20261201-220423/db-backup/before-1796162713029.json`. Elle contient les montants et pourcentages précédents, ainsi que les valeurs attendues. Après commit, chaque ligne a été comparée à cette sauvegarde : prix de gros et pourcentages conformes, prix d'achat, PV1 et PV2 inchangés. Les requêtes d'écriture ne modifient que `prix_gros` et `prix_gros_pourcentage`.

Validation : tests existants d'export Excel et de conversion des prix, contrôle syntaxique backend et compilation Vite réussis sur le serveur. Les recherches authentifiées en production correspondent aux comptes SQL : 3 170 produits stockables publiés et 142 non publiés. Les deux premières pages sont disjointes et respectent le statut. Les exports Excel et PDF ont été vérifiés pour les deux statuts. Le nouveau chunk StockPage est servi par Nginx, et le frontend ainsi que la santé API répondent normalement. Ces vérifications HTTP ne constituent pas un parcours navigateur.

Rapports locaux : `output/ecom-publication-deploy/local-state.json`, `db-applied.json`, `db-verified.json` et `http-verified.json`. Les sources précédentes sont sauvegardées sous `backup` dans la release. Pour restaurer le filtre, rétablir ces trois sources et l'ancien lien `frontend/dist` enregistré dans l'état, puis redémarrer le même service. La restauration des prix est distincte : restaurer uniquement les deux champs de gros depuis la sauvegarde, après vérification des éventuelles modifications métier intervenues depuis.
