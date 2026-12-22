#!/bin/sh
set -eu

RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
INTERVAL_SECONDS="${BACKUP_INTERVAL_SECONDS:-86400}"
RETRY_SECONDS="${BACKUP_RETRY_SECONDS:-900}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"

# Every step is checked explicitly: `set -e` is off inside a function called with `if`,
# and piping pg_dump into gzip would hide its exit code.
run_backup() {
  STAMP="$(date +%Y%m%d-%H%M%S)"
  TARGET="${BACKUP_DIR}/afore_companion_${STAMP}.sql.gz"
  TMP="${TARGET}.tmp"
  STATUS_FILE="${BACKUP_DIR}/.pg_dump_status"
  rm -f "${BACKUP_DIR}"/afore_companion_*.tmp
  echo "[backup] Starting pg_dump -> ${TARGET}"

  echo 1 > "${STATUS_FILE}" || return 1
  { pg_dump -h "${PGHOST:-timescaledb}" -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" --no-owner --no-acl \
      && echo 0 > "${STATUS_FILE}"; } | gzip -9 > "${TMP}" || { rm -f "${TMP}"; return 1; }
  if [ "$(cat "${STATUS_FILE}")" != "0" ]; then
    echo "[backup] pg_dump failed: partial file discarded" >&2
    rm -f "${TMP}"
    return 1
  fi

  gzip -t "${TMP}" || { rm -f "${TMP}"; return 1; }
  if ! gzip -dc "${TMP}" | tail -n 20 | grep -q "PostgreSQL database dump complete"; then
    echo "[backup] Dump has no end marker: file discarded" >&2
    rm -f "${TMP}"
    return 1
  fi

  mv "${TMP}" "${TARGET}" || return 1
  date -Iseconds > "${BACKUP_DIR}/.last_backup_ok" || return 1
  find "${BACKUP_DIR}" -name 'afore_companion_*.sql.gz' -type f -mtime +"${RETENTION_DAYS}" -delete || true
  echo "[backup] Completed ${TARGET}"
}

# Unhealthy when the last good backup is older than two intervals.
check_health() {
  [ -f "${BACKUP_DIR}/.last_backup_ok" ] || return 1
  AGE=$(( $(date +%s) - $(stat -c %Y "${BACKUP_DIR}/.last_backup_ok") ))
  [ "${AGE}" -le $(( INTERVAL_SECONDS * 2 )) ]
}

case "${1:-run}" in
  health) check_health; exit $? ;;
  once) run_backup; exit $? ;;
esac

# Initial wait for PostgreSQL readiness
until pg_isready -h "${PGHOST:-timescaledb}" -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" >/dev/null 2>&1; do
  sleep 2
done

# Run immediate baseline backup on startup, then sleep interval (sooner after a failure)
while true; do
  if run_backup; then
    sleep "${INTERVAL_SECONDS}"
  else
    echo "[backup] Backup failed! Retrying in ${RETRY_SECONDS}s" >&2
    sleep "${RETRY_SECONDS}"
  fi
done
