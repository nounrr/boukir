# Analyse du produit 2979 depuis le comptage — 8 décembre 2026

Contrôle de production en lecture seule le 8 décembre à 11:37:50, heure SQL +01:00. Produit : Fer à Béton 6 Torsadé - SONASID ; unité de stock : kg. Aucun changement effectué pendant l’analyse.

Le comptage intitulé « Comptage du 04/12/2026 », session 7, a été appliqué le 7 décembre à 00:11:40. Aucune saisie du produit 2979 n’existe dans cette session : sa base a été mise à zéro par défaut. Il ne s’agit pas d’une mesure physique attestant zéro.

| Bon | Créé le (heure SQL) | Quantité actuelle | Conversion | Effet stock kg | Statut |
|---|---|---:|---|---:|---|
| Sortie 25959 | 2026-12-07 09:50:12 | 1042.00 kg | × 1 | -1042.00 | En attente |
| CMD6030 | 2026-12-07 09:51:06 | 1042.00 kg | × 1 | +1042.00 | En attente |
| Sortie 26023 | 2026-12-07 13:21:03 | 3.00 barre 12m | × 2.790000000000 | -8.37000000000000 | En attente |
| Avoir client 3922 | 2026-12-07 13:24:41 | 6.00 barre 12m | × 2.790000000000 | +16.74000000000000 | En attente |
| Sortie 26054 | 2026-12-07 17:05:41 | 27.00 barre 12m | × 2.790000000000 | -75.33000000000000 | En attente |
| Avoir client 3931 | 2026-12-07 17:07:09 | 23.00 barre 12m | × 2.790000000000 | +64.17000000000000 | En attente |

Les chiffres du tableau sont les dernières quantités enregistrées sur chaque bon, non une relecture des quantités initiales à leur heure de création. Achat CMD6030 et sortie 25959 ont chacun été augmentés de 1000 à 1042 kg le 7 décembre à 18:56:52 et 18:57:57 ; leurs effets nets s’annulent. L’avoir client 3931, initialement de 27 barres, a été ramené à 23 le 7 décembre à 17:12:02. Les autres changements de métadonnées n’ajoutent pas une nouvelle entrée.

Calcul : 0 + 1042 - 1042 - 3×2,79 - 27×2,79 + 6×2,79 + 23×2,79 = -2,79 kg. Les sorties de barres sont de 30, les avoirs de 29 : une barre de 12 m manque dans le solde. L’unité « barre 10m », facteur 2,30, existe mais n’est utilisée sur aucun des mouvements retenus.

## Bons antérieurs au comptage validés le 7 décembre

L’historique des passages à Validé a été contrôlé pour les commandes, sorties, comptants, avoirs client/comptant/fournisseur/ecommerce et charges/avoirs de charge. Les liens actuels avec le produit et les lignes supprimées/modifiées présentes dans les journaux depuis le 7 décembre ont été pris en compte. Aucun passage à Validé concernant 2979 n’est retrouvé depuis le 7 décembre, donc aucun ancien bon validé le 7 ne fournit une quantité supplémentaire pour cet article. Le bon CMD6022, créé avant la reprise et validé le 7, ne contient pas l’article 2979.

## Contrôle des lots et du 8 décembre

Le lot de comptage 23165 contient -1044,79 kg et le lot d’achat 28344, rattaché à CMD6030, contient +1042 kg : somme -2,79 kg, identique au catalogue. La base immuable du comptage est toujours zéro. L’achat reste En attente mais fournit déjà sa quantité depuis la création ; le valider ne doit pas ajouter 1042 une deuxième fois.

Aucun nouveau bon de mouvement, transfert ou commande ecommerce de ce produit n’est enregistré le 8 décembre jusqu’au contrôle. Le seul mouvement technique de quantité au journal ce jour-là est la correction SQL de 02:14:14 : -1 à -2,79, pour convertir les anciennes lignes de barres en kg. Cette correction ne doit pas être ajoutée une seconde fois au calcul métier converti ci-dessus.

Le solde est cohérent avec les bons actuels, mais le stock physique ne peut pas être confirmé sans une saisie de comptage pour cet article ou la vérification du déséquilibre d’une barre entre sorties et avoirs. Ne pas inventer un achat ni neutraliser le négatif automatiquement.

Données privées détaillées : output/product2979-movements.json. Requête : output/product2979-movements.mjs. Calcul décimal vérifié indépendamment et identique au stock de production.
