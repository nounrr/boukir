#!/bin/bash
# Nightly MySQL backup, installed on the server as /usr/local/bin/mysql-backup.sh (root crontab, 00:00 UTC).
# One compressed file per database. Old files go only once tonight's dump of the same database is complete.
set -uo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

DIR=${BACKUP_DIR:-/var/backups/mysql}
KEEP=${BACKUP_KEEP:-7}
MIN_FREE_MB=${BACKUP_MIN_FREE_MB:-2000}
log() { echo "$(date '+%F %T') $*"; }

mkdir -p "$DIR"
exec 9>"$DIR/.lock"
flock -n 9 || { log "ERROR another backup is running"; exit 1; }

free_mb=$(df -Pm "$DIR" | awk 'NR==2 {print $4}')
if [ "$free_mb" -lt "$MIN_FREE_MB" ]; then log "ERROR only ${free_mb} MB free: no backup made"; exit 1; fi

databases=$(mysql -N -e "SELECT schema_name FROM information_schema.schemata WHERE schema_name NOT IN ('mysql','sys','information_schema','performance_schema')") \
  || { log "ERROR cannot list the databases"; exit 1; }

failed=0
stamp=$(date +%Y%m%d-%H%M%S)
for db in $databases; do
  file="$DIR/$db-$stamp.sql.gz"
  if nice -n 10 mysqldump --single-transaction --quick --routines --triggers --events --no-tablespaces "$db" | nice -n 10 gzip > "$file.part" \
    && gzip -dc "$file.part" | tail -n 1 | grep -q '^-- Dump completed'; then
    mv "$file.part" "$file"
    log "OK $db $(du -h "$file" | cut -f1)"
    ls -1 "$DIR/$db"-[0-9]*-[0-9]*.sql.gz | grep -E "/$db-[0-9]{8}-[0-9]{6}\.sql\.gz$" | sort -r | tail -n +$((KEEP + 1)) | xargs -r rm -f --
  else
    rm -f "$file.part"
    log "ERROR $db: dump incomplete, older backups kept"
    failed=1
  fi
done
exit $failed
