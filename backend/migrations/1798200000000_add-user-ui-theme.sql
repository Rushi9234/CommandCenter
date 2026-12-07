-- Per-user UI theme preference ('classic' or 'midnight')
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS ui_theme VARCHAR(20) NOT NULL DEFAULT 'classic';
