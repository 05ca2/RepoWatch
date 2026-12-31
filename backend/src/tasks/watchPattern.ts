/**
 * Phase 16 §3.4: file-path glob matching for watch tasks.
 *
 * Semantics: a single star matches any run of non-slash characters; a double
 * star matches any run of any character (including slashes); a standalone
 * double-star directory segment matches zero or more leading directory
 * prefixes; a question mark matches exactly one non-slash character; all other
 * regex metacharacters are literal. Matching is case-sensitive and anchored to
 * the whole string. Empty pattern or path returns false.
 */
export function matchWatchPattern(pattern: string, filePath: string): boolean {
  const normalizedPattern = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  const normalizedPath = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (normalizedPattern.length === 0 || normalizedPath.length === 0) return false;

  const patternSegments = normalizedPattern.split('/');
  const pathSegments = normalizedPath.split('/');

  // Dynamic programming over segments: table[i][j] = first i pattern segments
  // match the first j path segments.
  const rows = patternSegments.length + 1;
  const cols = pathSegments.length + 1;
  const table: boolean[][] = Array.from({ length: rows }, () => new Array<boolean>(cols).fill(false));
  table[0][0] = true;

  const matchSegment = (patternSegment: string, pathSegment: string): boolean => {
    if (patternSegment === '**') return true;
    // Build a regex for the segment: star becomes any-non-slash run, question
    // mark becomes exactly one non-slash char, everything else escaped.
    let source = '';
    for (const char of patternSegment) {
      if (char === '*') source += '[^/]*';
      else if (char === '?') source += '[^/]';
      else source += char.replace(/[.+{}()\[\]^$|]/g, '\\$&');
    }
    const regex = new RegExp('^' + source + '$');
    return regex.test(pathSegment);
  };

  for (let i = 1; i < rows; i++) {
    const segment = patternSegments[i - 1];
    for (let j = 1; j < cols; j++) {
      if (segment === '**') {
        // Double star matches any number of path segments (including none).
        table[i][j] = table[i - 1][j] || table[i][j - 1] || table[i - 1][j - 1] || table[i][j];
      } else if (segment === '**/') {
        // Zero or more directory prefixes: skip the pattern segment (zero
        // prefixes) or consume one path segment and stay on this segment.
        table[i][j] = table[i - 1][j] || table[i][j - 1];
      } else {
        table[i][j] = table[i - 1][j - 1] && matchSegment(segment, pathSegments[j - 1]);
      }
    }
    // Double-star segments also match zero path segments.
    if (segment === '**' || segment === '**/') {
      table[i][0] = table[i - 1][0];
    }
  }
  return table[rows - 1][cols - 1];
}
