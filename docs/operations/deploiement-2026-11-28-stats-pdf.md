# Statistiques produit et centrage des PDF — 28 novembre 2026

Release : `/var/www/releases/product-stats-pdf-20261128-134940`.

Publication réussie et vérifiée. Commit : `6cf21a0fc92a09f1858f43a2d7ba5dc5fd673008`. Version frontend : `2026-11-28T13:49:47.625Z`.

La livraison intègre les deux changements de ce chat sur la source de production `3fecfbc19c6c75da737574307c63d000456ab293` : section repliable de statistiques dans la modification du produit, et en-tête des documents avec logo au-dessus du texte, tous deux centrés, avec marges client symétriques de 6 mm. Le tableau client et les lignes de bons sont partagés avec la page de statistiques détaillées. Les permissions et la confirmation du mot de passe sont conservées.

La préparation conserve le logo doré, le numéro GSM/WhatsApp et les corrections du formulaire déjà en production. Le checkout local comporte d'autres différences anciennes : les fichiers locaux complets ne doivent pas remplacer les sources de production sans réconciliation.

Six fichiers frontend sont concernés. Aucun changement backend ni migration de base. La compilation utilise les dépendances et la configuration de production dans un dossier séparé. Les anciens assets sont conservés dans la nouvelle release pour les onglets déjà ouverts. Les empreintes des sources et des uploads sont contrôlées avant publication.

Validation : compilation locale et contrôle visuel de PDF A4 avec html2canvas/jsPDF ; mesures de centrage A4/A5, DIAMOND/MPC et modes historique/situation ; compilation et vérification de rendu SSR sur les sources préparées côté serveur. Les contrôles après publication comparent le HTML et la version servis, vérifient les assets principaux et la santé API.

L'état final est conservé dans `state.json` dans la release et `output/product-stats-pdf-deploy/local-state.json` localement. La sauvegarde des sources est dans `backup`. Le script `output/product-stats-pdf.remote.py` effectue un retour arrière automatique si les contrôles de publication échouent. Pour un retour arrière ultérieur, restaurer les six sources depuis la sauvegarde (supprimer les deux nouveaux composants), rétablir le lien `frontend/dist` vers la cible `old_build` de l'état, puis enregistrer le retour arrière dans Git. Aucun redémarrage applicatif n'est nécessaire pour cette livraison statique.
