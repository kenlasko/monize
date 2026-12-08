-- The deployment-wide switch for Windows notifications, set on the admin
-- Notifications page beside the browser push switch.
--
-- desktop_notification_config is a singleton: the key admits exactly one value.
-- windows_enabled off makes the desktop app raise no Windows notification for
-- any account; each account's per-category Windows column
-- (notification_preferences.desktop) applies only while it is on. An absent row
-- reads as on, so no seed row is needed. Deployment-wide state with no owner
-- column, so RLS-exempt like push_instance_config. Idempotent.

CREATE TABLE IF NOT EXISTS desktop_notification_config (
    id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    windows_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
