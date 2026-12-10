# Confirmation des 21 écarts — 10 décembre 2026

Audit en lecture seule, aucune mutation de production. Sources : output/audit21-input.json (transaction READ ONLY), output/audit21-api-check.json, journaux des en-têtes et des lignes, facteurs d’unités et code de sélection des quantités de StockPage.tsx. Valeurs à 15h05 heure SQL +01:00.

Bilan : 15 anomalies de quantité affichée, 4 incohérences internes de catalogue après transfert avec affichage par lots correct, 1 anomalie technique hors stock affiché, 1 faux positif du premier calcul.

## 1261 — Mètre Carré Drainage sans Tissu DANODREN H15 (58,8 m2)

Classe : affichage. Observé : 14.185. Référence : 14.175.

Bons / événement : SOR26045 ; SOR26158.

Arrondi des lignes fractionnées : 26,78 + 18,23 = 45,01 enregistrés, alors que la création a retiré 45. La modification de SOR26045 rend 45,01 puis retire 45 : surplus 0,01 conservé après suppression de cette ligne. La sortie actuelle SOR26158 retire correctement 12,60.

26,775 − 12,60 = 14,175. Problème antérieur à la correction, encore présent.

## 1889 — Plastique 2 m Couleurs

Classe : affichage. Observé : 1561.185857142883. Référence : 1547.85728571432510.

Bons / événement : SOR26043 ; COM37292 et COM37441 comme contrôles.

SOR26043 a retiré 31,10 unités de base pour 31,10 kg ; facteur kg→ML 1,428571428571, inchangé depuis le 3 décembre. Retrait attendu 44,4285714285581. Les deux comptants suivants utilisent déjà la conversion correcte.

Surplus = 31,10 × (1,428571428571 − 1) = 13,3285714285581.

## 1985 — RAPIDFER ATLAS 1 kg

Classe : affichage. Observé : 1044. Référence : 1038.

Bons / événement : SOR23631.

Sortie du 5 novembre annulée le 8 décembre à 14:22:13. Le journal prouve un ajout de 6, alors que son effet était déjà absorbé par la reprise du comptage.

Surplus confirmé de 6 après annulation d’un ancien document.

## 1992 — Kilogramme Pointe Diam 10

Classe : affichage. Observé : 246.635. Référence : 246.625.

Bons / événement : CMD6086 ; SOR26314.

Lignes d’achat 66,63 + 183,38 = 250,01, puis remplacement par 250. Sortie fractionnée 16,63 + 3,38 = 20,01, puis remplacement par 20. Les mouvements du catalogue suivent les écarts de 0,01, mais le total des lots garde un surplus de 0,01.

Catalogue 246,625 conforme au calcul ; somme des lots 246,635 incorrecte. L’arrondi de fractionnement est confirmé ; les lots ne sont pas journalisés individuellement, donc ne pas attribuer le surplus à une seule requête sans réserve.

## 2031 — H40 Gel Blanc 20 kg - KERAKOLL

Classe : affichage. Observé : 16. Référence : 15.

Bons / événement : SOR23631.

Même annulation du 8 décembre : le journal prouve +1 sur 2031. Cette sortie a été créée le 5 novembre, avant le comptage.

68 comptés − 25 − 10 − 8 − 10 = 15 ; le +1 de l’ancienne annulation explique 16.

## 2937 — Caoutchouc ATLAS ETRI 30 kg

Classe : affichage. Observé : 3. Référence : 7.

Bons / événement : Avoirs client 3906 et 3907.

Deux avoirs du 5 décembre annulés le 8 à 19:46:33 et 19:46:48. Chacun retire 2 ; le journal montre 7→5→3.

La base et les nouveaux mouvements donnent 7. Retrait indu de 4 confirmé.

## 3380 — Collier de Serrage plastique Noir (variante 219)

Classe : affichage. Observé : 75.35. Référence : 85.25.

Bons / événement : COM37237, ligne 144700.

10 unités élémentaires, facteur 0,01 paquet par unité. Le stock a diminué de 10 paquets au lieu de 0,10. Le facteur de l’unité 166 est inchangé depuis le 30 novembre.

85,35 − 10×0,01 = 85,25 ; excès de retrait 9,90 paquets.

## 3584 — Clips de Nivellement 2 mm 200 Pièces - GOLD abrasif

Classe : affichage. Observé : -5. Référence : 0.

Bons / événement : Aucun bon : ajustement direct du 09/12 à 09:48:40, audit 1175269.

Le catalogue a été corrigé de −5 à 0, mais les lots sont restés à −5. L’API renvoie catalogue=0 et total des lots=−5.

L’affichage privilégie les lots ; il ne reflète donc pas l’ajustement de +5 saisi au catalogue.

## 4460 — Ciment CPJ 45 TEM

Classe : affichage. Observé : -12. Référence : 0.

Bons / événement : Avoir client 3909 ; avoir 3917 et SOR25964 comme contrôles.

Le 8 décembre à 19:44:30, le remplacement du produit sur l’ancien avoir 3909 retire 12 à 4460 et ajoute 12 à 6376. L’avoir a été créé le 5 décembre et son effet est antérieur à la reprise. Le remplacement de 3917 et celui de SOR25964, documents créés après la reprise, sont déjà pris en compte et ne justifient pas les 12 restants.

Anomalie appariée : −12 sur 4460 et +12 sur 6376 pour le même ancien avoir.

## 5282 — Aquastop FABRIC MEMB.IMPER (30m2) m Fibre Verte kerakoll

Classe : affichage. Observé : 3.180333333333. Référence : 6.08033333333450.

Bons / événement : COM37112 et COM37160 ; SOR26180 comme contrôle.

Les deux comptants du 7 retirent 1 puis 2 rouleaux pour des quantités saisies en m². Facteur 1/30 : retrait attendu 0,10 rouleau au total. SOR26180 retire correctement 0,5/30 après correction.

Excès de retrait = 3 − 3/30 = 2,90 rouleaux.

## 5942 — CIMENT Blanc AALBORG 25 kg DEUXIEME

Classe : affichage. Observé : 34.68. Référence : 47.16.

Bons / événement : COM37135 (3 kg), SOR26037 (5 kg), COM37231 (1 kg), SOR26033 (4 kg).

Ces 13 kg ont été retirés comme 13 sacs de 25 kg. Facteur 0,04, inchangé depuis le 1er décembre : retrait attendu 0,52 sac. Les autres lignes courantes, y compris les changements de statut, ont été rapprochées.

Excès de retrait = 13 − 13×0,04 = 12,48 sacs.

## 6376 — Ciment CPJ 45 HOLCIME

Classe : affichage. Observé : 12. Référence : 0.

Bons / événement : Avoir client 3909 ; avoir 3917 et SOR25964 comme contrôles.

Contrepartie du cas 4460 : +12 ajouté lors de la modification du 8 décembre d’un avoir créé le 5 décembre. Les autres achats, retours et ventes postérieurs ont été inclus dans le rapprochement.

Surplus de 12 lié au déplacement d’un ancien avoir, et non à un nouvel achat.

## 7359 — Jafep Amouaj EX 20KG

Classe : affichage. Observé : -1. Référence : 1.

Bons / événement : CMD6071 ; SOR26179 ; avoirs client 3906 et 3907.

Comptage réel 1 ; deux lignes d’achat de 1 ; sortie de 2. Deux anciens avoirs du 5 décembre annulés le 8 retirent ensuite 1 chacun.

1 + 2 − 2 = 1 ; le journal confirme les retraits supplémentaires 1→0→−1.

## 8085 — Spray Paint Blanc - TOPAZ

Classe : affichage. Observé : 0. Référence : 1.

Bons / événement : Aucun bon : ajustement direct du 08/12 à 22:01:59, audit 1174728.

Catalogue 0→1, lots restés à zéro. API et code d’affichage confirment que la page retient le total des lots.

Ajustement manuel non synchronisé : différence de 1.

## 8122 — Téte De Bouchardy Epais

Classe : affichage. Observé : -3. Référence : 4.

Bons / événement : SOR26111 ; ajustement direct du 09/12 à 12:07:39, audit 1176607.

Base 1, sortie de 4 : −3. Ajustement direct ultérieur −3→4 sur le catalogue, sans ajout des 7 dans les lots.

Le catalogue reflète la saisie 4, mais la page retient −3 depuis les lots.

## 1601 — Clips de Nivellement 1 mm 100 Pièces - MPC

Classe : catalogue. Observé : 10. Référence : 550.

Bons / événement : Transfert 61, ligne 110.

Retour du dépôt vers le stock de 540 le 10 décembre. Lot augmenté, catalogue inchangé. API : 10 au catalogue, 550 dans les lots.

Affichage par lots correct à 550 ; incohérence interne du catalogue de −540.

## 1884 — Plaque de Polystyrène blanc 2 (50)

Classe : catalogue. Observé : 117. Référence : 417.

Bons / événement : Transfert 62, ligne 113.

Retour de 300 du dépôt le 10 décembre ; les lots l’intègrent, le catalogue reste à 117.

Affichage par lots correct à 417 ; incohérence interne de −300.

## 1886 — Plaque de Polystyrène blanc 4 (25)

Classe : catalogue. Observé : 2450. Référence : 2625.

Bons / événement : Transfert 62, ligne 111.

Retour de 175 du dépôt le 10 décembre ; lot augmenté, catalogue inchangé.

Affichage par lots correct à 2625 ; incohérence interne de −175.

## 1887 — Plaque de Polystyrène blanc 5 (20)

Classe : catalogue. Observé : 2302. Référence : 2422.

Bons / événement : Transfert 62, ligne 112.

Retour de 120 du dépôt le 10 décembre ; lot augmenté, catalogue inchangé.

Affichage par lots correct à 2422 ; incohérence interne de −120.

## 8162 — Sable Concassé Stérile

Classe : hors_stock. Observé : —. Référence : —.

Bons / événement : CMD6039 ; SOR26012.

Produit configuré non stockable. La page Stock affiche « — ». Achat 100 et sortie 100 se compensent au catalogue ; un ancien lot technique reste à −100.

Pas d’erreur de quantité de stock affichée. Résidu de lots interne à signaler séparément ; aucune quantité physique n’est certifiée pour un non-stockable.

## 8169 — كرجوطة حمراء 16

Classe : faux_positif. Observé : —. Référence : —.

Bons / événement : SOR25990, ligne 193336 ajoutée le 08/12 à 08:46:16.

Produit créé le 8 décembre avec stock initial zéro, puis ajouté à un bon créé le 7. Le journal prouve le retrait unique de 23. Le premier calcul avait ignoré cette ligne à cause de la date du bon. Produit également non stockable : affichage « — ».

Le catalogue −23 correspond à la ligne ajoutée. Aucun surplus de retrait démontré ; le zéro attendu du premier audit était incorrect.

Les références documentaires ne remplacent pas une mesure physique. Les journaux des lots individuels et de certains identifiants d’unités/variantes sont incomplets ; aucune conclusion ne dépasse les éléments ci-dessus. Ne pas transformer ce rapport en correctif SQL sans nouvelle préparation et garde des mouvements intervenus depuis le contrôle.
