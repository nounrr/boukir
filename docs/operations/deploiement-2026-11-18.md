# Déploiement du 18 novembre 2026

Déployé sur le backend `/var/www/boukir/backend` (PM2 `boukir-backoffic_officiele`, port 3011) et le backoffice `/var/www/boukir/frontend/dist`.

Version : `2026-11-18T14:03:41.674Z`.

Le déploiement comprend le contrôle du plafond en modification de bon, la page `/comptage-inventaire`, les images et prix d’achat avec export PDF final, le suivi du Maalem et les notifications par employé. La table `service_request_activity_reads` a été créée.

## Source de la version

La production comportait des évolutions de paiement de services, d’avis et de retour client absentes du checkout courant. Les modifications de ce chat ont été fusionnées avec la source de production dans `C:\Users\med\AppData\Local\Temp\boukir-deploy-20261118-_ipsxssj`. Les montants Maalem/client, la facturation et les avis existants ont été conservés. Le checkout courant n’a pas été remplacé par cette fusion. Pour le prochain déploiement, repartir de la source fusionnée ou refaire la comparaison avec la production.

Source de production avant fusion, payload livré et sauvegardes : `/var/www/releases/boukir-20261118-140240` sur le serveur. Le répertoire de release est privé (mode 700). Les anciens chunks de l’interface ont été conservés pour les navigateurs déjà ouverts.

## Vérifications

- Compilation de la version fusionnée réussie.
- 40 tests des parcours service et 31 tests ciblés réussis (test MySQL optionnel ignoré dans cette exécution, déjà exécuté localement avec succès pendant l’implémentation).
- Backend authentifié et santé HTTP 200.
- Flux de notifications, historique d’intervention et données de facturation existantes vérifiés.
- Comptages en production : résumé et export final répondent ; les quantités finales correspondent à l’agrégation en base.
- Les routes `/comptage-inventaire`, `/inventaire`, `/service-requests`, le fichier version et les nouveaux chunks ont été contrôlés via Nginx local sur son port de test existant. La configuration Nginx et le contrôle mTLS n’ont pas été modifiés.

## Retour arrière

Le script de la release restaure les sources sauvegardées et l’ancien index, puis redémarre le même backend :

```sh
python3 /var/www/releases/boukir-20261118-140240/apply-deployment.py --rollback
```

La table d’accusés de lecture reste en place en cas de retour arrière ; aucune donnée métier n’a été réécrite par ce déploiement.

## Impression du comptage

Mise à jour de l’interface publiée : `2026-11-18T14:19:13.442Z`.
Le bouton « Imprimer le comptage » ouvre un tableau imprimable de tous les
articles de la session, avec image, référence, quantité totale, prix d’achat
et prix d’achat cumulé. Le total d’achat cumulé est affiché en bas du tableau.
Les prix restent soumis aux permissions existantes.

Compilation réussie, 13 tests ciblés passés, aperçu navigateur vérifié avec
images/variantes/prix nuls et masquage des prix. Route et chunk d’impression
contrôlés via Nginx après publication. Sauvegarde : `/var/www/releases/boukir-print-20261118-142102/backup`.
Le backend et les données métier n’ont pas été modifiés par cette mise à jour.


## Unités de base et affichage Stock

Version publiée : `2026-11-18T15:13:10.995Z`.
Release et sauvegardes : `/var/www/releases/boukir-base-unit-20261118-151412`.
Le dump préalable des six tables concernées se trouve dans `database/before.sql`
(accès root uniquement). Les sources et index précédents sont dans `backup/`.

La migration `2026-11-18-base-unit-precision.sql` élargit les quantités et les
facteurs à douze décimales, et PV2 à six décimales. Elle conserve les valeurs
existantes. Le déploiement ne change l’unité d’aucun produit.

Le changement explicite d’unité convertit les cinq prix, les quantités,
le poids par unité, les variantes et tous les anciens snapshots dans une
transaction. Les quantités de dépôt et les quantités de base des transferts
suivent la conversion ; les anciens bons conservent leur unité et leurs
montants saisis. Un libellé correspondant à une unité existante déclenche la
conversion plutôt qu’un simple renommage.

La page Stock affiche PA, CR, gros, PV, PV2 et le détail des lots dans l’unité
sélectionnée. Le PV manuel ne modifie pas PA, CR, gros ou PV2. Le formulaire
produit accepte les facteurs fins générés par ces conversions.

Validation : compilation de la source de déploiement réussie ; tests MySQL
dans un schéma local isolé pour les facteurs 3, 7, 350 et 0,005, avec retour
à l’unité d’origine et conservation de la valorisation. Contrôles authentifiés
en production sur 8027, 5857, 7906 et 3380 ; unité étrangère rejetée en HTTP
400 sans modification du produit. Précisions MySQL, santé backend et route
Stock contrôlées après redémarrage du seul processus actif
`boukir-backoffic_officiele`.
