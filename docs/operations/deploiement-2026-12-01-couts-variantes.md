# Coûts de revient et prix de gros manquants — 1 décembre 2026

Correction déployée en production dans le commit `fc65e66618de4604ac947376a719116496f6bc8c`. Release : `/var/www/releases/variant-cost-repair-20261201-221927`. Version frontend : `2026-12-01T22:24:23.500Z`. Base explicitement contrôlée : **`boukir`**.

## Cause et prévention

Le formulaire initialisait les nouvelles variantes avec des prix et taux à zéro. Les routes de création et d'ajout de variantes en modification enregistraient ces montants sans calculer les coûts à partir du prix d'achat. Pour un employé, le formulaire ne recalculait pas non plus le coût d'une nouvelle variante lors de la saisie du PA.

Le formulaire initialise maintenant les variantes avec le PA et les taux du produit. Les routes utilisent le même calcul partagé et calculent les montants manquants à partir du PA de la variante, ou du parent quand celui de la nouvelle variante est absent. Le taux de gros par défaut est 15 %, avec plafonnement au plus petit PV positif, PV3 compris. Les montants positifs personnalisés restent conservés. Les coûts déjà renseignés restent protégés lors d'une modification par un employé ; un coût absent est automatiquement calculé sans accepter un montant de coût arbitraire envoyé par cet employé.

Les achats validés remplissent aussi les coûts et prix de gros absents des lots à partir de leur propre PA, dans la transaction de validation. Les services et les lignes sans PA exploitable sont exclus de ce calcul.

## Réparation des données

L'audit couvre les produits, variantes et lots, archives comprises, hors services. Les PA manquants sont récupérés depuis les achats validés de la même référence et de la même variante, normalisés selon les unités. Les autres sources admises sont un coût enregistré avec son pourcentage permettant de reconstituer le PA, et, pour une variante sans historique propre, le PA connu du produit parent. Un lot sans PA n'est restauré que depuis son achat lié ou un coût enregistré permettant de le reconstituer ; aucun PA de vente n'est utilisé comme approximation d'achat.

| Table | Lignes corrigées | PA restaurés | Coûts nuls corrigés | Gros nuls corrigés |
|---|---:|---:|---:|---:|
| products | 628 | 625 | 621 | 625 |
| product_variants | 277 | 273 | 192 | 273 |
| product_snapshot | 118 | 22 | 118 | 22 |

Après restauration du PA, le coût de 1 produit et de 19 variantes devenait inférieur au PA récupéré. Ces 20 coûts ont aussi été recalculés avec leur taux enregistré, avec une deuxième sauvegarde. Ces références sont déjà incluses dans les lignes corrigées du tableau.

Les prix de vente et quantités n'ont pas été modifiés. Les écritures ont été exécutées en transactions, avec verrouillage des lignes et comparaison des valeurs de l'audit pour éviter d'écraser des modifications concurrentes. Toutes les valeurs écrites ont été relues avant commit puis contrôlées après commit. Aucun coût ou prix de gros nul ne subsiste sur une ligne ayant un PA positif.

Restent sans PA fiable : 399 produits, 11 variantes et 156 lots, archives comprises. Parmi les références actives : **254 produits et 7 variantes**, ainsi que 80 lots de produits actifs. Leur liste est dans `output/variant-cost-repair/prix-a-completer.html` et `unresolved.json`. Des PA réels sont nécessaires pour compléter ces références ; les services restent légitimement à coût nul.

## Validation et sauvegardes

17 tests serveur réussis, dont les véritables gestionnaires de création produit et d'ajout d'une variante en modification ; 1 test d'intégration préexistant non activé. Compilation Vite et contrôles syntaxiques réussis. Test SQL réel sur des tables temporaires couvrant le lot avec coût nul, la conservation d'un coût positif, le plafonnement du gros, l'exclusion des services et des PA nuls, et l'isolation du bon. Aucun produit métier n'a été créé pour les tests.

Contrôles HTTP authentifiés après publication : coût du produit 6213 à 7,14 DH, variante 93 à PA 90 DH, coût 91,80 DH, gros 103,50 DH ; filtres de publication toujours conformes aux comptes SQL. Nginx sert le nouveau build et la santé API répond. Seul le service `boukir-backoffic_officiele` a été redémarré. Les autres modifications présentes sur le serveur et les anciens assets ont été conservés.

Sauvegardes privées sur le serveur :

- Réparation principale : `db-repair/before-1796163781126.json` dans la release.
- Ajustement des 20 coûts : `db-cost-consistency/before-1796164061630.json` dans la release.
- Sources avant déploiement : dossier `backup` de la release.
- Ancien build et état : `state.json` de la release.

Les rapports et scripts sont conservés localement dans `output/variant-cost-repair` et sur le serveur dans la release. Pour un retour arrière des données, examiner les modifications métier intervenues depuis, puis restaurer les champs concernés depuis la deuxième sauvegarde et ensuite depuis la première. Pour le code, restaurer les sources précédentes et l'ancien lien `frontend/dist` puis redémarrer le même service ; ne pas réinitialiser les autres modifications du serveur.
