import fs from 'node:fs';
import path from 'node:path';
import { EventSchema, type Event } from '@repo-watch/shared';

export class JsonlArchive {
  constructor(readonly filename: string) {
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    this.truncatePartialLine();
  }

  /** A valid last JSON record is retained even if its final newline was lost. */
  truncatePartialLine(): void {
    let data: Buffer;
    try { data = fs.readFileSync(this.filename); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
    if (data.length === 0) return;
    const text = data.toString('utf8');
    const lines = text.split('\n');
    const complete: string[] = [];
    for (const line of lines) {
      if (!line) continue;
      try { EventSchema.parse(JSON.parse(line)); complete.push(line); }
      catch { break; }
    }
    const hasBadLine = complete.length !== lines.filter(Boolean).length;
    const needsNewline = !text.endsWith('\n');
    if (!hasBadLine && !needsNewline) return;
    // Rewriting only on startup recovery avoids extending a valid unterminated
    // record with NUL bytes and ensures the next append starts on a fresh line.
    const temporary = `${this.filename}.${process.pid}.recover`;
    const fd = fs.openSync(temporary, 'w', 0o600);
    try {
      if (complete.length) fs.writeFileSync(fd, `${complete.join('\n')}\n`, 'utf8');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, this.filename);
  }

  append(event: Event): void {
    const fd = fs.openSync(this.filename, 'a', 0o600);
    try { fs.writeSync(fd, `${JSON.stringify(event)}\n`, null, 'utf8'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
  }

  readAll(): Event[] {
    this.truncatePartialLine();
    let text: string;
    try { text = fs.readFileSync(this.filename, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    const events: Event[] = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      try { events.push(EventSchema.parse(JSON.parse(line))); }
      catch { break; }
    }
    return events;
  }
}
