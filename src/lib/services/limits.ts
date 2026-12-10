// Limits for the API. Numbers only: callers never see plan names.

export const MAX_UPLOAD_BYTES = 1_073_741_824;
export const UPLOAD_TICKET_TTL_SECONDS = 7200;
export const PENDING_APPROVAL_DAYS = 7;
/** Active (not revoked, not expired) API keys per team. */
export const API_KEY_LIMITS = { creator: 2, team: 10 } as const;
