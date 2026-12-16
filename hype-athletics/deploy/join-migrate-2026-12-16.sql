-- Only for a join_attempts table created from an OLDER deploy/join-schema.sql (before the source columns).
-- A new database: run deploy/join-schema.sql alone and skip this file.
-- SQLite has no "ADD COLUMN IF NOT EXISTS": run each line once; "duplicate column name" on a line means that column
-- is already there and the line can be skipped. Adding columns keeps every existing row.
ALTER TABLE join_attempts ADD COLUMN channel TEXT;
ALTER TABLE join_attempts ADD COLUMN source_label TEXT;
ALTER TABLE join_attempts ADD COLUMN utm_campaign TEXT;
ALTER TABLE join_attempts ADD COLUMN campaign_id TEXT;
ALTER TABLE join_attempts ADD COLUMN heard TEXT;
ALTER TABLE join_attempts ADD COLUMN heard_other TEXT;
ALTER TABLE join_attempts ADD COLUMN utm_source TEXT;
ALTER TABLE join_attempts ADD COLUMN utm_medium TEXT;
ALTER TABLE join_attempts ADD COLUMN utm_term TEXT;
ALTER TABLE join_attempts ADD COLUMN utm_content TEXT;
ALTER TABLE join_attempts ADD COLUMN gclid TEXT;
ALTER TABLE join_attempts ADD COLUMN gbraid TEXT;
ALTER TABLE join_attempts ADD COLUMN wbraid TEXT;
ALTER TABLE join_attempts ADD COLUMN fbclid TEXT;
ALTER TABLE join_attempts ADD COLUMN msclkid TEXT;
ALTER TABLE join_attempts ADD COLUMN ttclid TEXT;
ALTER TABLE join_attempts ADD COLUMN referrer TEXT;
ALTER TABLE join_attempts ADD COLUMN landing_page TEXT;
ALTER TABLE join_attempts ADD COLUMN first_seen TEXT;
ALTER TABLE join_attempts ADD COLUMN ga_client_id TEXT;
ALTER TABLE join_attempts ADD COLUMN fbc TEXT;
ALTER TABLE join_attempts ADD COLUMN fbp TEXT;
ALTER TABLE join_attempts ADD COLUMN consent_ad_user_data TEXT;
ALTER TABLE join_attempts ADD COLUMN consent_ad_personalization TEXT;
ALTER TABLE join_attempts ADD COLUMN page_path TEXT;
ALTER TABLE join_attempts ADD COLUMN email_sha256 TEXT;
ALTER TABLE join_attempts ADD COLUMN phone_sha256 TEXT;
