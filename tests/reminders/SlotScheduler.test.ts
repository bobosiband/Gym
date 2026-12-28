import { describe, expect, it } from 'vitest';

import { SlotScheduler } from '../../services/reminders/src/reminders/SlotScheduler.js';

const ALL_ON = { morning: true, midday: true, lastCall: true } as const;

function utc(iso: string): number {
  return Date.parse(iso);
}

describe('SlotScheduler.resolveDueSlot', () => {
  it('returns morning when the local time is 08:00 on the user day', () => {
    const due = SlotScheduler.resolveDueSlot(
      utc('2026-11-02T21:00:00Z'),
      'Australia/Sydney',
      ALL_ON
    );
    expect(due).toEqual({ slot: 'morning', localDate: '2026-11-03' });
  });

  it('returns lastCall when the local time is 22:00', () => {
    const due = SlotScheduler.resolveDueSlot(
      utc('2026-11-02T11:00:00Z'),
      'Australia/Sydney',
      ALL_ON
    );
    expect(due).toEqual({ slot: 'lastCall', localDate: '2026-11-02' });
  });

  it('skips a slot that is more than 45 minutes late', () => {
    const due = SlotScheduler.resolveDueSlot(
      utc('2026-11-02T22:30:00Z'),
      'Australia/Sydney',
      ALL_ON
    );
    expect(due).toBeNull();
  });

  it('never returns a slot that is disabled', () => {
    const due = SlotScheduler.resolveDueSlot(utc('2026-11-02T11:00:00Z'), 'Australia/Sydney', {
      morning: true,
      midday: true,
      lastCall: false,
    });
    expect(due).toBeNull();
  });

  it('returns null for an invalid zone', () => {
    const due = SlotScheduler.resolveDueSlot(utc('2026-11-02T11:00:00Z'), 'Not/A_Zone', ALL_ON);
    expect(due).toBeNull();
  });

  it('handles a half-hour zone correctly', () => {
    // Kolkata is UTC+5:30. 08:00 local on 2026-11-03 is 02:30 UTC.
    const due = SlotScheduler.resolveDueSlot(utc('2026-11-03T02:30:00Z'), 'Asia/Kolkata', ALL_ON);
    expect(due).toEqual({ slot: 'morning', localDate: '2026-11-03' });
  });
});

describe('SlotScheduler.nextDueAt', () => {
  it('rolls into tomorrow after the day is over', () => {
    const plan = SlotScheduler.nextDueAt(utc('2026-11-02T13:00:00Z'), 'Australia/Sydney', ALL_ON);
    expect(plan.nextDueAtMs).toBe(utc('2026-11-02T21:00:00Z'));
  });

  it('respects daylight saving when it falls back by an hour', () => {
    // Sydney leaves DST on 2026-04-05 at 03:00 local -> 02:00 local.
    // 08:00 local on 2026-04-06 is 22:00 UTC on 2026-04-05 (AEDT ended, now +10).
    const plan = SlotScheduler.nextDueAt(utc('2026-04-05T20:00:00Z'), 'Australia/Sydney', ALL_ON);
    expect(plan.nextDueAtMs).toBe(utc('2026-04-05T22:00:00Z'));
  });

  it('returns 48h forward when no slots are enabled', () => {
    const plan = SlotScheduler.nextDueAt(utc('2026-11-02T13:00:00Z'), 'UTC', {
      morning: false,
      midday: false,
      lastCall: false,
    });
    expect(plan.nextDueAtMs).toBe(utc('2026-11-02T13:00:00Z') + 48 * 60 * 60 * 1000);
  });
});
