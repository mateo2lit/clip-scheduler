/** Failures older than this are left out of the dashboard notice: their video is gone by then. */
export const FAILED_NOTICE_DAYS = 7;

/** Posts as the Scheduled page counts them: one per group, however many platforms failed in it. */
export function countPostGroups(rows: Array<{ id: string; group_id?: string | null }> | null | undefined): number {
  return new Set((rows ?? []).map((r) => r.group_id || r.id)).size;
}
