import { publicPresence } from './public-presence';

/** 10:00 on 15 Jun in Asia/Phnom_Penh. */
const NOW = new Date('2026-06-15T03:00:00.000Z');

describe('publicPresence', () => {
  it.each([
    [null, null],
    [new Date('2026-06-15T02:59:30.000Z'), 'now'],
    [new Date('2026-06-15T02:58:00.000Z'), 'now'],
    [new Date('2026-06-15T02:57:59.999Z'), 'today'],
    [new Date('2026-06-15T00:00:00.000Z'), 'today'],
    [new Date('2026-06-14T03:00:00.000Z'), 'week'],
    [new Date('2026-06-09T03:00:00.000Z'), 'week'],
    [new Date('2026-06-08T03:00:00.000Z'), 'older'],
    [new Date('2026-06-15T03:01:00.000Z'), 'now'],
  ])('lastSeenAt %p → %p', (lastSeenAt, expected) => {
    expect(publicPresence(lastSeenAt, NOW)).toBe(expected);
  });

  it('uses the Phnom Penh calendar day, not the UTC day', () => {
    // 2026-06-15 01:00 in Phnom Penh: same local day as NOW, not "week".
    expect(publicPresence(new Date('2026-06-14T18:00:00.000Z'), NOW)).toBe(
      'today',
    );
  });
});
