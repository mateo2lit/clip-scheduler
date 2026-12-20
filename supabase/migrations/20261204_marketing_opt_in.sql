-- Marketing email opt-in. The Privacy Policy promises marketing and product-update emails go
-- only to users who opted in and can withdraw at any time. Off by default; set from the sign-up
-- checkbox (via /api/auth/after-signup), onboarding step 1, or Settings -> Notifications.
-- marketing_opt_in_at is set when turned on and cleared when turned off.
-- marketing_opt_in_source records where the last change came from: 'signup' | 'onboarding' | 'settings'.
-- The app treats these columns as best effort, so it keeps working before this runs.
ALTER TABLE notification_preferences
  ADD COLUMN IF NOT EXISTS marketing_opt_in BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE notification_preferences
  ADD COLUMN IF NOT EXISTS marketing_opt_in_at TIMESTAMPTZ;

ALTER TABLE notification_preferences
  ADD COLUMN IF NOT EXISTS marketing_opt_in_source TEXT;
