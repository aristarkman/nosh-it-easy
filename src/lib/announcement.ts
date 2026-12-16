// The red bar at the top of the site. Edited in Admin → Announcement bar.
export const DEFAULT_ANNOUNCEMENT =
  "🥳 OUR CRESSKILL STORE IS NOW OPEN 9:00AM ON SATURDAY & SUNDAY!";
export const ANNOUNCEMENT_MAX_LENGTH = 200;

/** The text to show, or null to hide the bar. */
export function visibleAnnouncement(
  row: { enabled: boolean; message: string } | null,
  failed: boolean,
): string | null {
  // If the setting can't be read (or was never saved), keep the bar as it was.
  if (failed || !row) return DEFAULT_ANNOUNCEMENT;
  return row.enabled && row.message.trim() ? row.message.trim() : null;
}
