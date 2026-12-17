# Reprise du stock dépôt 2 depuis le fichier Excel

Appliqué et vérifié sur la base de production `boukir`, dépôt `DEPOT_2` (id 1).
Source : `C:/Users/med/Desktop/recap_articles_quantites_unites dipo.xlsx`, feuille
`Liste des articles`, lignes 5 à 23. Empreinte SHA-256 :
`a3b95a3a9d875b6feeee2f950b889cd171a6c83795edcab9fce5c9f75dd73276`.

Les 19 identifiants du fichier correspondent à des produits actifs sans variante.
Leurs quantités remplacent le stock dépôt 2. Toutes les autres références du
dépôt sont à zéro. Les 32 anciennes lignes restent dans l'historique, à zéro ;
les 16 lignes auparavant non nulles ont été neutralisées. Les 19 nouvelles lignes
positives sont liées aux snapshots actuels validés du comptage principal.
Il n'y a aucune création de mouvement de transfert ni de quantité dans le stock
principal pour cette régularisation d'inventaire.

Conversions vers l'unité de base existante :

| Produit | Quantité du fichier | Facteur | Quantité enregistrée |
| --- | --- | --- | --- |
| 1884, polystyrène 2 | 19 paquets | 50 | 950 plaques |
| 1886, polystyrène 4 | 47 paquets | 25 | 1 175 plaques |
| 1887, polystyrène 5 | 17 paquets | 20 | 340 plaques |
| 6699, géotextile | 7 rouleaux | 200 | 1 400 m² |
| 3943, SOPRA XPS | 208 paquets | 1 | 208 paquets de 7,5 m² |

Les autres lignes sont déjà exprimées dans l'unité commerciale du produit. Les
clips/sachets conservent l'unité commerciale `u` des références fournies ; le
paquet de 100 pièces du produit 3586 correspond à une unité commerciale.
Les prix du fichier ne remplacent pas les coûts moyens existants.

L'API officielle a été suspendue pendant la transaction puis redémarrée. Avant
la première écriture, sauvegarde privée synchronisée sur disque :
`/var/www/releases/depot2-count-20261206/before-depot2-1796599853394.json`.
Elle contient les anciennes lignes du dépôt, le plan, les quantités/coûts du
stock principal, ses poids de coût moyen et les documents de transfert.

L'application 1 est tracée dans `depot_inventory_count_applications` avec une
contrainte unique sur dépôt et empreinte du fichier pour empêcher un double import.
Seules les quantités de `depot_stock_snapshots` du dépôt 1 ont été remplacées.
Les comparaisons avant/après des produits, variantes, snapshots principaux et
bases de coût moyen sont identiques.

Vérification des 19 quantités, coûts et identifiants de lots via les véritables
gestionnaires HTTP `/api/stock-depot/depot-2/stock` et
`/api/stock-depot/depot-2/transfer-products?direction=VERS_STOCK`, montés sur une
adresse locale de test du serveur : HTTP 200. Aucun ancien lot n'est redevenu
non nul après ces lectures. Santé de l'API publiée : HTTP 200.

État, plan, script de reprise et contrôles sont conservés dans la release privée
`/var/www/releases/depot2-count-20261206`. Aucune source applicative ni aucun
prix n'ont été modifiés. Un éventuel retour arrière exige une fenêtre sans
écriture et le rapprochement des mouvements ultérieurs à cette sauvegarde.
