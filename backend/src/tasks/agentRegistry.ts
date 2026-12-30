import fs from 'node:fs';
import path from 'node:path';
import { AgentIdSchema, type AgentId, type TaskAgentInfo } from '@repo-watch/shared';

/**
 * Phase 10b/10d §3.2: the ONLY agents that may be executed. Fixed table — no
 * arbitrary command/args entry point. Positional groups use the `--` end-of-
options
 * terminator so a prompt that starts with `-` is always treated as data;
 * embedded groups pass the prompt as a single `--flag=<prompt>` argv element.
 */
export interface AgentSpec {
  id: AgentId;
  label: string;
  bin: string;
  /** Positional options placed before the `--` terminator (terminator included).
   * Absent for embedded-flag agents (promptFlag set instead). */
  prefix?: string[];
  /** Embedded-flag agents: prompt is passed as a single `--flag=<prompt>` element. */
  promptFlag?: string;
}

export const AGENT_SPECS: Record<AgentId, AgentSpec> = {
  // A. positional groups (unchanged from 10b, plus cursor-agent)
  pi: { id: 'pi', label: 'pi', bin: 'pi', prefix: ['--print', '--no-session', '--'] },
  codebuddy: { id: 'codebuddy', label: 'CodeBuddy', bin: 'codebuddy', prefix: ['-p', '--dangerously-skip-permissions', '--'] },
  codex: { id: 'codex', label: 'Codex', bin: 'codex', prefix: ['exec', '--dangerously-bypass-approvals-and-sandbox', '--'] },
  claude: { id: 'claude', label: 'Claude', bin: 'claude', prefix: ['-p', '--dangerously-skip-permissions', '--'] },
  opencode: { id: 'opencode', label: 'OpenCode', bin: 'opencode', prefix: ['run', '--'] },
  ['cursor-agent']: { id: 'cursor-agent', label: 'Cursor Agent', bin: 'cursor-agent', prefix: ['-p', '--force', '--'] },
  // B. embedded-flag groups (prompt as a single --flag=<prompt> argv element)
  gemini: { id: 'gemini', label: 'Gemini', bin: 'gemini', promptFlag: '--prompt' },
  goose: { id: 'goose', label: 'Goose', bin: 'goose', promptFlag: '--text' },
  grok: { id: 'grok', label: 'Grok', bin: 'grok', promptFlag: '--single' },
  qwen: { id: 'qwen', label: 'Qwen Code', bin: 'qwen', promptFlag: '--prompt' },
  aider: { id: 'aider', label: 'Aider', bin: 'aider', promptFlag: '--message' },
};

export const AGENT_IDS = AgentIdSchema.options;

/** Build the argv for an agent run (never shell, never split the prompt).
 * Positional: [...prefix, prompt] — the prefix ends with `--` so a leading-dash
 * prompt stays data. Embedded: [...flags, `--flag=<prompt>`]. */
export function buildAgentArgs(id: AgentId, prompt: string): string[] {
  const spec = AGENT_SPECS[id];
  if (!spec) throw new Error('VALIDATION_FAILED');
  if (spec.promptFlag !== undefined) {
    // aider prepends extra fixed flags before the prompt flag.
    const leading = spec.id === 'aider' ? ['--yes-always', '--no-auto-commits', '--no-pretty'] : spec.id === 'goose' ? ['run', '--no-session'] : spec.id === 'gemini' || spec.id === 'qwen' ? ['--yolo'] : spec.id === 'grok' ? ['--always-approve'] : [];
    return [...leading, `${spec.promptFlag}=${prompt}`];
  }
  return [...(spec.prefix ?? []), prompt];
}

/**
 * §3.4 PATH probe (never executes the CLI): walk the PATH entries, and for the
 * first entry where <dir>/<bin> is an executable regular file, return its
 * resolved absolute path. Returns null when not found.
 */
export function resolveAgentPath(id: AgentId, pathEnv: string = process.env.PATH ?? ''): string | null {
  const spec = AGENT_SPECS[id];
  if (!spec) return null;
  for (const dir of pathEnv.split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(dir, spec.bin);
    try {
      const stat = fs.statSync(candidate);
      if (!stat.isFile()) continue; // a same-named directory does not count
      fs.accessSync(candidate, fs.constants.X_OK);
      return path.resolve(candidate);
    } catch { /* keep looking */ }
  }
  return null;
}

/** Availability === a resolved executable path exists on PATH. */
export function isAgentAvailable(id: AgentId, pathEnv: string = process.env.PATH ?? ''): boolean {
  return resolveAgentPath(id, pathEnv) !== null;
}

/** Live probe of the 5 whitelisted agents (no cache, reads process.env.PATH each call). */
export function listAgents(pathEnv: string = process.env.PATH ?? ''): TaskAgentInfo[] {
  return AGENT_IDS.map(id => {
    const resolved = resolveAgentPath(id, pathEnv);
    return { id, label: AGENT_SPECS[id].label, binary: AGENT_SPECS[id].bin, path: resolved, available: resolved !== null };
  });
}
