-- Per-category Windows notifications: whether the desktop app raises a native
-- Windows notification for this category's unread notifications
-- (docs/frontend/shell-contract.md, "Native notifications"). The page reads the
-- flag and leaves a switched-off category's rows out of what it hands the
-- shell; nothing on the server delivers on it. DEFAULT TRUE keeps today's
-- behaviour, where the desktop app raised every unread notification.
ALTER TABLE notification_preferences
    ADD COLUMN IF NOT EXISTS desktop BOOLEAN NOT NULL DEFAULT true;
