#!/usr/bin/env bash
# Sauvegarde de GMAO Promeo : base PostgreSQL (pg_dump) + documents joints (volume marcel-docs).
# Usage (depuis le dossier du projet, sur la VM) :  ./scripts/backup.sh [dossier_de_destination]
# Planification (cron, tous les jours à 2 h) :  0 2 * * * cd /opt/marcel && ./scripts/backup.sh /var/backups/marcel >> /var/log/marcel-backup.log 2>&1
# Conserve les 14 dernières sauvegardes. Pensez à copier le dossier de destination hors de la VM.
set -euo pipefail
cd "$(dirname "$0")/.."
DEST="${1:-./backups}"
GARDER="${KEEP:-14}"
HORO="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$DEST"

# Variables de connexion lues dans le conteneur db (pas de mot de passe en clair ici)
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > "$DEST/marcel-db-$HORO.dump"
# Documents joints : archive du volume, via le conteneur api
docker compose exec -T api tar -C /data/documents -czf - . > "$DEST/marcel-docs-$HORO.tar.gz"

# Contrôle : une sauvegarde vide est une erreur
for f in "$DEST/marcel-db-$HORO.dump" "$DEST/marcel-docs-$HORO.tar.gz"; do
  [ -s "$f" ] || { echo "ERREUR : $f est vide" >&2; exit 1; }
done
chmod 600 "$DEST"/marcel-*-"$HORO".*

# Rotation
for prefixe in marcel-db marcel-docs; do
  ls -1t "$DEST"/$prefixe-* 2>/dev/null | tail -n +$((GARDER + 1)) | xargs -r rm --
done
echo "Sauvegarde terminée : $DEST/marcel-db-$HORO.dump et marcel-docs-$HORO.tar.gz"
