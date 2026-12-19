-- Sakura Blog v2 migration: media library.
-- Idempotent: safe to run multiple times. Existing users/posts/categories/
-- comments/settings data are untouched. The Worker also runs
-- CREATE TABLE IF NOT EXISTS automatically, so this file is a belt-and-braces
-- explicit migration for operators who prefer running it before deploy.
--
-- Apply with:
--   npx wrangler d1 execute sakura-blog-db --remote --file=./migration-v2.sql

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image','video','audio')),
  size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_created ON media(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_kind ON media(kind, created_at DESC);
