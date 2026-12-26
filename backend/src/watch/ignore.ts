import path from 'node:path';

export function shouldIgnore(root: string, filePath: string): boolean {
  // chokidar v4 calls this with absolute paths, even with cwd + relative watch.
  const relative = path.relative(root, filePath).split(path.sep).join('/');
  return relative === '.git' || relative.startsWith('.git/') || relative.endsWith('/.git') || relative.includes('/.git/') || relative === 'node_modules' || relative.startsWith('node_modules/') || relative.includes('/node_modules/');
}
