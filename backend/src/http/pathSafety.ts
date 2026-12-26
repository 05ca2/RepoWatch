import path from 'node:path';

function isDangerous(value: string, history: boolean): boolean {
  return !value || path.posix.isAbsolute(value) || path.win32.isAbsolute(value) || value.startsWith('-')
    || value.includes('\\') || /\0|[\u0000-\u001f\u007f]/.test(value) || (history && value.includes(':'))
    // Case-insensitive: APFS resolves `.GIT` to `.git` on a case-insensitive volume.
    || value.split('/').some(part => part === '..' || part.toLowerCase() === '.git') || value.toLowerCase() === '.git';
}

function decodeOrSame(value: string): string {
  try { return decodeURIComponent(value); }
  catch { return value; }
}

/**
 * Fastify has already decoded the query once, and the filesystem never decodes
 * again. Reject a path when any further encoding layer would resolve to a
 * dangerous path, while still allowing literal names such as `100%.txt`.
 */
export function validateRelativePath(value: string, history = false): string {
  if (isDangerous(value, history)) throw new Error('PATH_NOT_ALLOWED');
  let layer = value;
  for (let depth = 0; depth < 2; depth++) {
    const decoded = decodeOrSame(layer);
    if (decoded === layer) break;
    if (isDangerous(decoded, history)) throw new Error('PATH_NOT_ALLOWED');
    layer = decoded;
  }
  return value.replace(/^\.\//, '').replace(/\/$/, '');
}
