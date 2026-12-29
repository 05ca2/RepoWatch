import { describe, expect, it } from 'vitest';
import { parseCron, nextRuns, nextRun } from '../src/tasks/cron';

describe('Phase 10b §3.3 cron parsing', () => {
  it('parses 5-field expressions and rejects malformed ones', () => {
    expect(() => parseCron('0 8 * * *')).not.toThrow();
    expect(() => parseCron('*/5 * * * *')).not.toThrow();
    expect(() => parseCron('0 9 * * 1-5')).not.toThrow();
    expect(() => parseCron('0 0 * * * *')).toThrow(); // 6 fields
    expect(() => parseCron('0 0 * *')).toThrow(); // 4 fields
    expect(() => parseCron('60 0 * * *')).toThrow(); // minute out of range
    expect(() => parseCron('0 24 * * *')).toThrow(); // hour out of range
    expect(() => parseCron('0 0 0 * *')).toThrow(); // day 0 out of range
    expect(() => parseCron('0 0 32 * *')).toThrow();
    expect(() => parseCron('0 0 * 13 *')).toThrow();
    expect(() => parseCron('0 0 * * 8')).toThrow();
    expect(() => parseCron('*/0 * * * *')).toThrow(); // step 0
    expect(() => parseCron('abc * * * *')).toThrow(); // invalid chars
    expect(() => parseCron('1-5/2 * * * *')).not.toThrow();
    expect(() => parseCron('0,15,30,45 * * * *')).not.toThrow();
    expect(() => parseCron('')).toThrow();
  });

  it('supports */n, lists, ranges, a-b/n and a/n', () => {
    const step = parseCron('*/15 * * * *');
    expect([...step.minutes].sort((a, b) => a - b)).toEqual([0, 15, 30, 45]);
    const list = parseCron('0,30 8,20 * * *');
    expect([...list.minutes].sort((a, b) => a - b)).toEqual([0, 30]);
    expect([...list.hours].sort((a, b) => a - b)).toEqual([8, 20]);
    const range = parseCron('0 9 * * 1-5');
    expect([...range.weekdays].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    const stepped = parseCron('10-30/10 * * * *');
    expect([...stepped.minutes].sort((a, b) => a - b)).toEqual([10, 20, 30]);
    const from = parseCron('50/5 * * * *'); // a/n == a-max/n
    expect([...from.minutes].sort((a, b) => a - b)).toEqual([50, 55]);
  });

  it('treats weekday 0 and 7 as Sunday', () => {
    const sunday0 = parseCron('0 0 * * 0');
    const sunday7 = parseCron('0 0 * * 7');
    expect([...sunday0.weekdays]).toEqual([0]);
    expect([...sunday7.weekdays]).toEqual([0]);
    const now = new Date(2026, 11, 29, 0, 0, 0); // 2026-12-29 is a Tuesday
    const next = nextRuns('0 0 * * 7', now, 1)[0];
    const nextDate = new Date(next);
    expect(nextDate.getDay()).toBe(0); // Sunday
  });

  it('uses OR semantics when both day-of-month and weekday are restricted', () => {
    // "1st of month OR Monday" — a Monday that is not the 1st still matches.
    const spec = parseCron('0 0 1 * 1');
    expect(spec.domRestricted).toBe(true);
    expect(spec.dowRestricted).toBe(true);
    // 2026-12-29 is Tuesday. OR semantics: both "the 1st" (Jan 1) and "a Monday"
    // (Jan 4) match, so the next two fire times are Jan 1 then Jan 4 — an AND
    // implementation would only ever yield Jan 1.
    const next = nextRuns('0 0 1 * 1', new Date(2026, 11, 29, 12, 0, 0), 2).map(iso => new Date(iso));
    expect(next[0].getMonth()).toBe(0);
    expect(next[0].getDate()).toBe(1); // the 1st matches the DOM branch
    expect(next[1].getDay()).toBe(1); // Monday matches the weekday branch
    expect(next[1].getDate()).toBe(4);
  });

  it('uses AND semantics when only one of day/weekday is restricted', () => {
    // Only day restricted (weekday is *): must be the 1st.
    const next = nextRuns('0 0 1 * *', new Date(2026, 11, 29, 12, 0, 0), 1)[0];
    expect(new Date(next).getDate()).toBe(1);
    expect(new Date(next).getMonth()).toBe(0);
    // Only weekday restricted: must be a Monday.
    const monday = nextRuns('0 0 * * 1', new Date(2026, 11, 29, 12, 0, 0), 1)[0];
    expect(new Date(monday).getDay()).toBe(1);
  });

  it('returns [] for a valid but unsatisfiable expression (Feb 31) without hanging', () => {
    const started = Date.now();
    const runs = nextRuns('0 0 31 2 *', new Date(2026, 0, 1, 0, 0, 0), 3);
    expect(runs).toEqual([]);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(() => parseCron('0 0 31 2 *')).not.toThrow();
  });

  it('returns strictly-greater, ascending times; preset 0 8 * * * from 07:00 → 08:00', () => {
    const now = new Date(2026, 11, 29, 7, 0, 0);
    const next = nextRuns('0 8 * * *', now, 1);
    expect(next).toHaveLength(1);
    const fire = new Date(next[0]);
    expect(fire.getFullYear()).toBe(2026);
    expect(fire.getMonth()).toBe(11);
    expect(fire.getDate()).toBe(29);
    expect(fire.getHours()).toBe(8);
    expect(fire.getMinutes()).toBe(0);
    // strictly greater: when `now` is exactly the fire minute, the next day is returned
    const exact = new Date(2026, 11, 29, 8, 0, 0);
    const after = nextRun('0 8 * * *', exact);
    expect(new Date(after!).getDate()).toBe(30);
    // ascending across multiple
    const many = nextRuns('*/5 * * * *', new Date(2026, 11, 29, 7, 0, 0), 3);
    expect(many).toHaveLength(3);
    expect(new Date(many[0]).getMinutes()).toBe(5);
    expect(new Date(many[1]).getMinutes()).toBe(10);
    expect(new Date(many[2]).getMinutes()).toBe(15);
    expect(new Date(many[0]).getTime()).toBeLessThan(new Date(many[1]).getTime());
  });

  it('nextRun returns null when no future occurrence exists', () => {
    expect(nextRun('0 0 31 2 *', new Date(2026, 0, 1))).toBeNull();
  });
});
