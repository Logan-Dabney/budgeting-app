-- Service settings saved in the app (issue #103). A row here wins over the same name in
-- server/.env. One row per setting, named as in .env (config/app-config.ts lists them).
-- value is text as .env would hold it; for a secret it is that text encrypted with
-- ENCRYPTION_KEY, with the setting's name bound in (utils/crypto.ts).
CREATE TABLE app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
