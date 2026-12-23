# Sicurezza · Afore EMS Companion

## Misure implementate

1. **Comandi solo tramite ESP32**: il Companion non accede mai a Modbus. Il collector esegue solo richieste `GET`. L'API può cambiare policy, modalità e AUX1 attraverso l'ESP32, solo con ruolo admin e token CSRF. Dal firmware 5.4.0 questi comandi richiedono `ESP32_PASSWORD`.
   Unica eccezione dalla 2.4.0: l'interruttore dello scaldabagno. In modalità Automatico, o con un comando manuale di un admin, il collector pubblica `{"state":"ON"|"OFF"}` su `<topic dell'interruttore>/set`. In "Solo osservazione" (predefinita) non pubblica comandi.
2. **Autenticazione locale**: password hashate con `scrypt` + salt casuale a 16 byte e confronto a tempo costante (`hmac.compare_digest`).
3. **Sessioni e CSRF**: cookie `HttpOnly` firmato `HMAC-SHA256`, `SameSite=Lax`, protezione CSRF su tutte le mutazioni Admin (`X-CSRF-Token`).
4. **Rate limiting**: dopo 10 login falliti in un minuto dallo stesso IP, `POST /api/v1/auth/login` risponde 429. I login riusciti non contano. L'IP è quello visto da nginx, che riscrive `X-Forwarded-For`.
5. **Redazione segreti**: nessuna password o token viene esposto dalle API (`/api/v1/settings` restituisce solo `*_configured: true/false`); `SecretRedactingFilter` maschera eventuali chiavi sensibili nei log.
6. **Ruoli**: `viewer` (consultazione ed esportazione) e `admin` (impostazioni Companion). Nessun ruolo può abilitare LIVE sull'ESP32.

## Evoluzione futura (fuori LAN fidata)

- Terminazione TLS 1.3 sul reverse proxy (Caddy/Nginx/Traefik) e impostazione `COMPANION_COOKIE_SECURE=true`.
- Integrazione opzionale OIDC / Microsoft Entra ID mappando i claim di gruppo sui ruoli `viewer` / `admin`.
