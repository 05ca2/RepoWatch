/**
 * Phase 10b §3.3: 5-field cron parsing / validation / next-run calculation.
 * Pure functions, no dependencies. Local server timezone; seconds are ignored.
 */
export interface CronSpec {
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
  /** day-of-month / day-of-week are OR'ed when both are "restricted" (not * or *​/n). */
  domRestricted: boolean;
  dowRestricted: boolean;
}

interface FieldRange { min: number; max: number; }

const FIELDS: FieldRange[] = [
  { min: 0, max: 59 }, // minute
  { min: 0, max: 23 }, // hour
  { min: 1, max: 31 }, // day of month
  { min: 1, max: 12 }, // month
  { min: 0, max: 7 }, // day of week (0 and 7 both Sunday)
];

function parseInteger(token: string, field: string): number {
  if (!/^\d+$/.test(token)) throw new Error(`VALIDATION_FAILED: invalid ${field} value "${token}"`);
  return Number(token);
}

function parseField(field: string, range: FieldRange, fieldName: string): Set<number> {
  const values = new Set<number>();
  for (const part of field.split(',')) {
    if (part === '') throw new Error(`VALIDATION_FAILED: empty ${fieldName} entry`);
    const [base, stepPart, extra] = part.split('/');
    if (extra !== undefined) throw new Error(`VALIDATION_FAILED: invalid step in ${fieldName}`);
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) throw new Error(`VALIDATION_FAILED: invalid step in ${fieldName}`);
      step = Number(stepPart);
      if (step < 1) throw new Error(`VALIDATION_FAILED: step must be >= 1 in ${fieldName}`);
    }
    let start: number;
    let end: number;
    if (base === '*') {
      start = range.min;
      end = range.max;
    } else if (base.includes('-')) {
      const bounds = base.split('-');
      if (bounds.length !== 2) throw new Error(`VALIDATION_FAILED: invalid range in ${fieldName}`);
      start = parseInteger(bounds[0], fieldName);
      end = parseInteger(bounds[1], fieldName);
      if (start > end) throw new Error(`VALIDATION_FAILED: range start > end in ${fieldName}`);
    } else {
      start = parseInteger(base, fieldName);
      // `a/n` means a-max/n; a bare `a` is a single value.
      end = stepPart === undefined ? start : range.max;
    }
    if (start < range.min || start > range.max || end < range.min || end > range.max) {
      throw new Error(`VALIDATION_FAILED: ${fieldName} out of range`);
    }
    for (let v = start; v <= end; v += step) values.add(v);
  }
  return values;
}

/** Parse a 5-field cron expression; throws on invalid syntax (API → 400). */
export function parseCron(expression: string): CronSpec {
  if (typeof expression !== 'string') throw new Error('VALIDATION_FAILED: cron must be a string');
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5 || fields.some(f => f === '')) throw new Error('VALIDATION_FAILED: cron must have exactly 5 fields');
  const [minuteField, hourField, dayField, monthField, weekdayField] = fields;
  const minutes = parseField(minuteField, FIELDS[0], 'minute');
  const hours = parseField(hourField, FIELDS[1], 'hour');
  const days = parseField(dayField, FIELDS[2], 'day');
  const months = parseField(monthField, FIELDS[3], 'month');
  const rawWeekdays = parseField(weekdayField, FIELDS[4], 'weekday');
  const weekdays = new Set<number>();
  for (const value of rawWeekdays) weekdays.add(value === 7 ? 0 : value); // 0 and 7 both Sunday
  // "Restricted" means the field does not start with `*` (so `*` and `*​/n` are unrestricted).
  const domRestricted = !dayField.startsWith('*');
  const dowRestricted = !weekdayField.startsWith('*');
  return { minutes, hours, days, months, weekdays, domRestricted, dowRestricted };
}

function dayMatches(spec: CronSpec, date: Date): boolean {
  const domMatch = spec.days.has(date.getDate());
  const dowMatch = spec.weekdays.has(date.getDay());
  if (spec.domRestricted && spec.dowRestricted) return domMatch || dowMatch; // standard cron OR
  return domMatch && dowMatch;
}

const SEARCH_DAYS = 5 * 366; // ~5 years: enough for any satisfiable 5-field cron

/**
 * Next `count` fire times strictly after `after` (ISO strings, ascending).
 * A valid expression with no solution inside the search window (e.g. Feb 31)
 * returns [] — never throws, never hangs.
 */
export function nextRuns(expression: string, after: Date, count = 1): string[] {
  const spec = parseCron(expression);
  if (count <= 0) return [];
  const results: string[] = [];
  const sortedHours = [...spec.hours].sort((a, b) => a - b);
  const sortedMinutes = [...spec.minutes].sort((a, b) => a - b);
  // Local midnight of the day containing `after`.
  let day = new Date(after.getFullYear(), after.getMonth(), after.getDate());
  for (let i = 0; i < SEARCH_DAYS && results.length < count; i++) {
    if (spec.months.has(day.getMonth() + 1) && dayMatches(spec, day)) {
      for (const hour of sortedHours) {
        for (const minute of sortedMinutes) {
          const candidate = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, 0, 0);
          if (candidate.getTime() > after.getTime()) {
            results.push(candidate.toISOString());
            if (results.length >= count) break;
          }
        }
        if (results.length >= count) break;
      }
    }
    day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  }
  return results;
}

/** Convenience: next single fire time as ISO or null. */
export function nextRun(expression: string, after: Date): string | null {
  return nextRuns(expression, after, 1)[0] ?? null;
}
