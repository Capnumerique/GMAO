#!/usr/bin/env bash
# Restauration de GMAO Promeo depuis une sauvegarde de scripts/backup.sh.
# Usage :  ./scripts/restore.sh marcel-db-AAAAMMJJ-HHMMSS.dump [marcel-docs-AAAAMMJJ-HHMMSS.tar.gz]
# ATTENTION : remplace le contenu actuel de la base (et des documents si l'archive est fournie).
set -euo pipefail
cd "$(dirname "$0")/.."
DUMP="${1:?Indiquer le fichier .dump de la base}"
DOCS="${2:-}"
[ -s "$DUMP" ] || { echo "Fichier introuvable : $DUMP" >&2; exit 1; }

read -r -p "Cette opération REMPLACE les données actuelles. Taper OUI pour continuer : " rep
[ "$rep" = "OUI" ] || { echo "Annulé."; exit 1; }

docker compose stop api web
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < "$DUMP"
if [ -n "$DOCS" ]; then
  [ -s "$DOCS" ] || { echo "Fichier introuvable : $DOCS" >&2; exit 1; }
  docker compose run --rm -T --no-deps --entrypoint sh api -c 'rm -rf /data/documents/* && tar -C /data/documents -xzf -' < "$DOCS"
fi
docker compose start api web
echo "Restauration terminée."
