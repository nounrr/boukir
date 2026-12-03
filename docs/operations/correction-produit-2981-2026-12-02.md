# Produit 2981 : coût de revient et blocage de modification — 2 décembre 2026

Déployé et vérifié. Release : `/var/www/releases/product-2981-cost-20261202-134348`. Commit : `c2e2ce80430ef44003c2d869a40e03c7e8caa69e`. Version frontend : `2026-12-02T13:45:15.031Z`.

Le produit « Kilogramme Fer à Béton 10 - SONASID » avait un PA de 9,319659 DH et un coût de 9,282 DH, avec un taux de revient enregistré de 2 %. Le catalogue a été corrigé uniquement pour ce produit : coût = ROUND(PA × 1,02, 6) = 9,506052 DH. Une transaction a verrouillé la ligne, sauvegardé son état et vérifié les champs avant commit. Les PA, prix de vente, prix de gros et quantités restent inchangés. Les lots historiques ne sont pas modifiés. Sauvegarde privée : `product-before.json` dans la release ; résultat : `product-repair.json`.

Le formulaire conserve six décimales pour le calcul du coût et utilise ce montant précis lorsque le champ affiche simplement son arrondi à deux décimales. Un coût réellement inférieur au PA reste bloquant. Le taux de gros dérivé peut être négatif jusqu’à −100 %, car le plafonnement au prix de vente peut produire un gros inférieur au PA ; les montants négatifs restent interdits et le taux n’est plus ramené automatiquement à zéro lors de la soumission.

Huit tests ciblés réussis et compilation Vite réussie sur le serveur. Le formulaire de production conserve ses autres personnalisations et les sources GPS présentes. Version et assets servis vérifiés. Contrôle HTTP authentifié de la fiche 2981 : coût corrigé, aucune violation de coût sur les lots non nuls et pourcentage de gros accepté. Aucun enregistrement de produit supplémentaire n’a été effectué pour les tests.

Le frontend est publié via un lien vers le build de la release ; anciens assets conservés. Aucun redémarrage backend nécessaire. État et sauvegardes frontend dans `state.json` et `backup`. Le retour arrière du frontend et la restauration éventuelle du coût sont distincts ; examiner toute modification métier ultérieure avant restauration du coût.
