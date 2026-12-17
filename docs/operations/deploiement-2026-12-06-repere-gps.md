# Repère Boukir Diamond sur les cartes GPS — 6 décembre 2026

Déployé et vérifié via Nginx interne. Commit production : `06e281555155950c173874437b643e04963bdc57`. Release : `/var/www/releases/gps-landmark-20261206-002757`. Version frontend : `2026-12-06T00:28:09.343Z`.

Livraison limitée aux cinq fichiers du repère GPS : GpsMap, FleetGpsPanel, DeliveryRouteMap, googleMaps et le nouveau boukirMapLandmark. Les sources sont fusionnées avec la production, compilées séparément et sauvegardées avant publication. Les autres modifications locales, notamment les charges, les autorisations, la gestion commerciale et les mots de passe, ne font pas partie de cette livraison. Les anciens assets sont conservés. Aucun changement de données, migration ni redémarrage backend.

Le logo du magasin est affiché aux coordonnées déjà utilisées par le site et le backend, 35.7532036, -5.8421462. Le repère est indépendant des mises à jour des véhicules et inclus dans le cadrage initial. Un clic affiche le nom, l’adresse et un lien Google Maps.

Contrôles réussis : compilation sur le serveur, présence du repère dans le build, HTML des routes GPS/véhicules/tournées via le port Nginx 8081, version, empreintes des assets principaux et du module du repère, santé API sur le port 3011. Le contrôle HTTPS public sans certificat client renvoie HTTP 400 « No required SSL certificate was sent », constaté avant publication. La configuration TLS n’est pas modifiée et le rendu des cartes dans une session navigateur authentifiée n’a pas été vérifié lors de ce déploiement.

État et sauvegarde : `state.json` et `backup/` dans la release, copie locale `output/gps-landmark-deploy/local-state.json`. Pour un retour arrière, restaurer les quatre sources sauvegardées, retirer le nouveau module si aucun changement ultérieur ne l’utilise et rétablir atomiquement `frontend/dist` vers `/var/www/releases/bon-snapshot-prices-20261205-150916/source/frontend/dist`. Enregistrer ensuite le retour arrière dans Git en conservant les changements intervenus depuis cette publication.
