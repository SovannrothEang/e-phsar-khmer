/** Last seen within this window reads as "now". Same window as the web client. */
export const PUBLIC_PRESENCE_WINDOW_MS = 120_000;

export type PublicPresence = 'now' | 'today' | 'week' | 'older';

const PHNOM_PENH_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Phnom_Penh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Whole calendar days since the epoch in Phnom Penh, so day deltas are exact. */
function phnomPenhDayNumber(date: Date): number {
  const [year, month, day] = PHNOM_PENH_DAY.format(date).split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/**
 * Coarse public bucket for a last-seen timestamp. Future timestamps (clock
 * skew) fall in the "now" window because their elapsed time is negative.
 */
export function publicPresence(
  lastSeenAt: Date | null,
  now: Date,
): PublicPresence | null {
  if (lastSeenAt == null) return null;
  if (now.getTime() - lastSeenAt.getTime() <= PUBLIC_PRESENCE_WINDOW_MS) {
    return 'now';
  }
  const dayDelta = phnomPenhDayNumber(now) - phnomPenhDayNumber(lastSeenAt);
  if (dayDelta === 0) return 'today';
  if (dayDelta <= 6) return 'week';
  return 'older';
}
