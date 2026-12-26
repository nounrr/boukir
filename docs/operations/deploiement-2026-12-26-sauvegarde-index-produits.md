# Déploiements des 25 et 26 décembre 2026

## 25 décembre (19:01 UTC) : `f9e0ab0b` (backoffice), `b786071` (boutique)

- Versions compilées : `/var/www/releases/ligne-detail-20261225-f9e0ab0b/`. La boutique se compile avec
  `next build --webpack` : Turbopack refuse le lien vers `node_modules`.
- Copie de la base avant publication : `private/boukir-before.sql.gz` dans ce dossier.
- Retour arrière : fonction `rollback()` de `publish.sh`, avec les fichiers `previous-*` du même dossier.

## 26 décembre : `df4b0285` (backoffice, serveur seulement)

- **Liste des produits** : index `idx_product_snapshot_variant` sur `product_snapshot (variant_id)`, créé au démarrage.
  Sans lui, MySQL relisait toute la table pour chaque variante. Mesuré : environ 4 s avant, 0,2 à 0,4 s après, avec des
  réponses identiques (comparées sur une copie de la base).
- **Inscription Google** : le message du serveur indique aux anciennes versions de l'app de créer le compte avec un
  numéro de téléphone.
- Retour arrière : `git reset --keep f9e0ab0b` puis `pm2 restart boukir-backoffic_officiele`. L'index peut rester.

## Sauvegarde MySQL

- Script : `scripts/server/mysql-backup.sh`, installé dans `/usr/local/bin/mysql-backup.sh` (cron root, 00:00 UTC).
- Un fichier par base dans `/var/backups/mysql`, 7 copies gardées, rien n'est écrit s'il reste moins de 2 Go.
- Journal : `/var/log/mysql-backup.log` (`OK` ou `ERROR` par base).
- Restauration testée le 26 décembre dans une base temporaire (169 tables, environ 70 s) :
  `gzip -dc /var/backups/mysql/boukir-DATE.sql.gz | mysql NOM_BASE_VIDE`.
- Ces copies restent sur le même serveur : elles ne protègent pas d'une perte du serveur ou de son disque.
