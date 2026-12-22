# Backup & Restore PostgreSQL / TimescaleDB

## Backup automatico (`deploy/docker/backup.sh`)

- Il container `backup` esegue `pg_dump` compresso (`gzip -9`) nel volume persistente `/backups` (`afore_companion_YYYYMMDD-HHMMSS.sql.gz`).
- Controlla l'esito di `pg_dump`, l'archivio (`gzip -t`) e la riga finale del dump. Solo se tutto è a posto aggiorna `/backups/.last_backup_ok`; altrimenti elimina il file e riprova dopo 15 minuti (`BACKUP_RETRY_SECONDS`).
- Il container diventa `unhealthy` se l'ultimo backup riuscito è più vecchio di due intervalli.
- Per un controllo immediato: `docker compose exec backup /usr/local/bin/backup.sh once`.
- Retention configurabile via `BACKUP_RETENTION_DAYS` (predefinita `14` giorni).

## Backup manuale on-demand

```bash
docker compose exec -T backup sh -c 'pg_dump -h timescaledb -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-acl | gzip -9' > manual_backup.sql.gz
```

## Restore completo

1. Arrestare `collector` e `api`:
   ```bash
   docker compose stop collector api
   ```
2. Ripristinare il database (in un DB pulito o ricreato):
   ```bash
   docker compose exec timescaledb psql -U afore_companion -d afore_companion -c "CREATE EXTENSION IF NOT EXISTS timescaledb" -c "SELECT timescaledb_pre_restore()"
   gunzip -c afore_companion_YYYYMMDD-HHMMSS.sql.gz | docker compose exec -T timescaledb psql -U afore_companion -d afore_companion
   docker compose exec timescaledb psql -U afore_companion -d afore_companion -c "SELECT timescaledb_post_restore()"
   ```
3. Riavviare i servizi:
   ```bash
   docker compose start api collector
   ```
