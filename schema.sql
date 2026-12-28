CREATE TABLE IF NOT EXISTS holds (
  code TEXT PRIMARY KEY, item TEXT NOT NULL, quantity INTEGER NOT NULL,
  from_date TEXT NOT NULL, to_date TEXT NOT NULL, expires_at INTEGER NOT NULL,
  visitor TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS holds_item ON holds (item, expires_at);
CREATE TABLE IF NOT EXISTS usage (day TEXT, kind TEXT, used INTEGER NOT NULL, PRIMARY KEY (day, kind));
