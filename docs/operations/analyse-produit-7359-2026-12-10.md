# Analyse du stock du produit 7359 — 10 décembre 2026

Contrôle en production, en lecture seule, à 14:51:16 (heure SQL +01:00). Article : Jafep Amouaj EX 20KG. Unité de stock : u ; aucune unité secondaire configurée.

Le comptage session 7, intitulé « Comptage du 04/12/2026 », a été appliqué le 7 décembre à 00:11:40. La saisie 3608 contient effectivement 1 unité pour ce produit, créée le 6 décembre. Le lot de reprise est 26818 ; sa quantité immuable de base est 1.

| Événement | Effet | Solde enregistré |
|---|---:|---:|
| Reprise du comptage le 7 décembre | Base 1 | 1 |
| 8 décembre 17:19:30 — CMD6071, deux lignes de 1 unité | +2 | 3 |
| 8 décembre 17:57:46 — Sortie 26179, 2 unités | -2 | 1 |
| 8 décembre 19:21:30 — validation de la sortie 26179 | 0 | 1 |
| 8 décembre 19:46:33 — annulation de l’ancien avoir client 3906 | -1 | 0 |
| 8 décembre 19:46:48 — annulation de l’ancien avoir client 3907 | -1 | -1 |

Les avoirs 3906 et 3907 ont chacun une ligne de 1 unité pour 7359. Ils ont été créés le 5 décembre à 12:53:19 et 12:53:20, avant la reprise du comptage. L’annulation administrative postérieure a retiré leurs quantités une seconde fois du stock catalogue. Ces effets antérieurs étaient déjà remplacés par la base physique de 1 lors du comptage. Les journaux des deux requêtes confirment exactement les transitions 1→0 puis 0→-1. Aucun nouveau mouvement physique associé aux annulations n’est attesté dans les pièces consultées.

Recalcul depuis la base : 1 compté + 2 achetés - 2 sortis = 1 unité attendue. Les annulations des anciens avoirs ne doivent pas être déduites une seconde fois de cette base. Écart du stock enregistré : -2 unités.

Aucune autre vente, aucun comptant, transfert, achat ou avoir créé après le comptage ne concerne le produit jusqu’au contrôle. Aucun ancien bon concernant ce produit passé à Validé le 7 décembre n’est retrouvé. La validation du 8 décembre de Sortie 26179 ne constitue pas une nouvelle sortie : sa quantité avait déjà été déduite à la création. CMD6071 est encore En attente mais ses 2 unités ont bien été ajoutées dès la création.

Lecture de la véritable API de production utilisée par la page Stock, via /api/products/search?q=7359 : HTTP 200, quantite=-1 et snapshot_quantite_total=-1. Le lot 26818 est maintenant à -1, le lot d’achat 28456 à 0 ; total affiché -1. Le stock affiché est donc incorrect par rapport au recalcul depuis le comptage. Ce défaut concerne l’annulation d’anciens avoirs après comptage ; la protection précédemment déployée sur les achats ne couvre pas ce type de document.

Aucune correction de quantité ni publication de code n’a été effectuée pendant cette analyse.

Pièces privées : output/product7359-movements.json, output/product7359-extra-events.json, output/product7359-api-check.json. Scripts : output/product7359-movements.mjs et output/product7359-extra-events.mjs.
