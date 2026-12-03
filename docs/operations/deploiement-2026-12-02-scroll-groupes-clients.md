# Retour au défilement après un groupe de clients

Le groupe remplace les lignes de la liste principale. Sa position écrasait celle de la liste et le hook ne relisait pas les positions lors du changement de contexte.

Correction : sauvegarde avant ouverture/fermeture ; clé distincte pour chaque groupe et pour la liste ; restauration à chaque changement de contexte ; conservation du groupe ouvert pendant le chargement des données.

Validation : 2 tests unitaires, compilations locale et serveur, test navigateur du hook réel avec liste/groupe/fiche/remontage, retours répétés et défilement horizontal. Vérification dans un conteneur et dans la fenêtre (2300 px retrouvés après fermeture du groupe). L’ancien hook échoue sur la même fixture. Test de navigation effectué sur une fixture, sans modification de clients réels.

Production : déploiement frontend vérifié, page /clients, version et assets servis ; API saine. Modifications locales du serveur conservées. Aucune donnée métier modifiée.

Commit : 91058803d6366da3189eef32090d896261178c14

Version : 2026-12-02T19:20:47.915Z

Release : /var/www/releases/client-group-scroll-20261202-192037
