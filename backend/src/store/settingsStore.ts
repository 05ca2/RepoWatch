import { DEFAULT_AUTOMATION_SETTINGS, type AutomationSettings, type SyncIntervalMs } from '@repo-watch/shared';
import type { AppDatabase } from './db';

const SETTINGS_KEY = 'automation';
const VALID_INTERVALS: readonly SyncIntervalMs[] = [60_000, 180_000, 300_000, 600_000];

/** Phase 16 §3.2: persisted automation settings with per-field fallback. */
export class AutomationSettingsStore {
  constructor(private readonly database: AppDatabase) {}

  get(): AutomationSettings {
    try {
      const row = this.database.db.prepare('SELECT value FROM settings WHERE key = ?').get(SETTINGS_KEY) as { value: string } | undefined;
      if (!row) return { ...DEFAULT_AUTOMATION_SETTINGS };
      const parsed: unknown = JSON.parse(row.value);
      if (typeof parsed !== 'object' || parsed === null) return { ...DEFAULT_AUTOMATION_SETTINGS };
      const raw = parsed as Record<string, unknown>;
      return {
        realtimeAutomationEnabled: typeof raw.realtimeAutomationEnabled === 'boolean' ? raw.realtimeAutomationEnabled : DEFAULT_AUTOMATION_SETTINGS.realtimeAutomationEnabled,
        scheduledAutomationEnabled: typeof raw.scheduledAutomationEnabled === 'boolean' ? raw.scheduledAutomationEnabled : DEFAULT_AUTOMATION_SETTINGS.scheduledAutomationEnabled,
        syncIntervalMs: VALID_INTERVALS.includes(raw.syncIntervalMs as SyncIntervalMs) ? raw.syncIntervalMs as SyncIntervalMs : DEFAULT_AUTOMATION_SETTINGS.syncIntervalMs,
      };
    } catch {
      return { ...DEFAULT_AUTOMATION_SETTINGS };
    }
  }

  update(patch: Partial<AutomationSettings>): AutomationSettings {
    const next: AutomationSettings = { ...this.get(), ...patch };
    this.database.db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(SETTINGS_KEY, JSON.stringify(next));
    return next;
  }
}
