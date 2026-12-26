import { PREVIEW_LIMIT_BYTES } from '@repo-watch/shared';
import { git, gitBuffer } from '../git/exec';
import { previewMime } from './fileService';
import { validateRelativePath } from '../http/pathSafety';

export async function gitHistory(root: string, ref: string, requested: string, preview = true): Promise<{ content: Buffer; mime: string | null }> {
  if (!/^[0-9a-f]{40}$/.test(ref)) throw new Error('VALIDATION_FAILED');
  const filePath = validateRelativePath(requested, true);
  const verify = await git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], { allowFailure: true });
  if (verify.code !== 0) throw new Error('PATH_NOT_FOUND');
  // ls-tree verifies this exact blob exists in the selected tree. It is never a
  // realpath check: historical and deleted files need not exist in the worktree.
  const tree = await git(root, ['ls-tree', ref, '--', filePath], { allowFailure: true });
  if (tree.code !== 0 || !tree.stdout.split('\n').some(line => /^[0-9]+ blob [0-9a-f]+\t/.test(line) && line.split('\t')[1] === filePath)) throw new Error('PATH_NOT_FOUND');
  const result = await gitBuffer(root, ['show', `${ref}:${filePath}`]);
  const mime = previewMime(filePath);
  if (preview && result.length > PREVIEW_LIMIT_BYTES) throw new Error('FILE_TOO_LARGE');
  if (preview && !mime) throw new Error('NOT_PREVIEWABLE');
  return { content: result, mime };
}
