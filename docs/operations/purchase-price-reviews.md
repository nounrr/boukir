# Validation des hausses d’achat

Page : `/products/purchase-price-reviews`, menu Fiches produits → Hausses prix d’achat.

La création d’une commande ne relève plus les prix du catalogue. Lors de la validation, le prix d’achat réel et les quantités du lot sont enregistrés, mais les montants de vente, de gros et de revient restent inchangés. Leurs pourcentages descriptifs sont recalculés par rapport à l’achat réel.

Les validations effectuées après installation alimentent `purchase_price_review_bons` et, en cas de hausse, `purchase_price_reviews`. Un import explicite des bons déjà validés de novembre 2026 a été ajouté à la demande de l’utilisateur ; les mois précédents sont exclus. Aucun rattrapage historique n’est lancé automatiquement au démarrage. La modification d’un ancien bon déjà validé ne l’inscrit pas rétroactivement. Les brouillons existants validés après installation sont éligibles.

Une proposition compare l’achat par unité de base au dernier lot encore validé de la même variante, en excluant son propre bon. Sans lot précédent, la fiche produit/variante sert de référence. Les baisses, prix inchangés, services et références sans ancien prix positif ne créent pas de proposition. Les lignes répétées sont regroupées selon la même moyenne d’achat que les lots des commandes.

La validation manuelle applique les quatre prix choisis (PV1, PV2, revient, gros) et l’achat réel au catalogue et aux seuls lots du bon concerné. Les anciens lots restent inchangés. PV3 reste une colonne calculée à 97 % de PV2. Le serveur recalcule les pourcentages et refuse les valeurs incompatibles avec la précision des lots.

L’accès requiert les prix internes et les droits achats ou correction de prix. L’application/l’ignorance requiert les droits de validation des corrections de vente existants ; les employés obligés de passer par un validateur ne peuvent pas les contourner ici.

Chaque décision est atomique et conserve l’auteur, la date, les anciens prix et les montants appliqués. La révision bloque les doubles décisions. Un bon annulé, supprimé ou modifié invalide les propositions périmées. Une hausse plus récente pour le même produit bloque l’ancienne ; appliquer la plus récente remplace les autres propositions en attente. Un changement des prix du catalogue depuis la création de la proposition provoque un conflit explicite et n’est jamais écrasé silencieusement.

Le démarrage crée deux nouvelles tables vides de manière idempotente (`ensurePurchasePriceReviewSchema`). Aucune migration de prix existants n’est exécutée. Les tests SQL/HTTP utilisent exclusivement une base locale éphémère créée à cet effet : `RUN_DB_TESTS=1 node --test backend/utils/purchasePriceReviews.test.js`. Ne pas activer cette option sur le serveur de production.

Import mensuel explicite : `node backend/scripts/backfill-purchase-price-reviews.mjs --month 2026-11` simule puis annule la transaction ; ajouter `--apply` inscrit les propositions. Le périmètre utilise `date_creation >= premier jour du mois` et `< premier jour du mois suivant`. Les bons déjà inscrits et leurs décisions sont conservés. Seules les deux tables de propositions peuvent être écrites. La référence historique est limitée aux achats validés dont le bon est daté avant celui du bon (date du bon, puis numéro), pour ne pas comparer un achat ancien à un lot plus récent. L’ordre des lots (identifiant) n’est plus utilisé : un bon modifié, revalidé ou saisi en retard gardait un identifiant récent et rendait à tort des propositions périmées. Une proposition n’est considérée comme dépassée que si un achat daté après elle a un prix d’achat différent ; la page l’indique alors (« Achat plus récent : CMD… »).
