import { describe, expect, it } from 'vitest';
import { AGENT_IDS, AGENT_SPECS, buildAgentArgs, resolveAgentPath } from '../src/tasks/agentRegistry';
import type { AgentId } from '@repo-watch/shared';

const PROMPT = '--help - 今日资讯';

describe('Phase 10d §3.1 whitelist', () => {
  it('AGENT_IDS is the fixed 11-item order', () => {
    expect(AGENT_IDS).toEqual([
      'pi', 'codebuddy', 'codex', 'claude', 'opencode',
      'gemini', 'cursor-agent', 'goose', 'grok', 'qwen', 'aider',
    ]);
  });

  it('AGENT_SPECS covers all 11 ids with the specified binaries and labels', () => {
    const expected: Record<AgentId, { label: string; bin: string }> = {
      pi: { label: 'pi', bin: 'pi' },
      codebuddy: { label: 'CodeBuddy', bin: 'codebuddy' },
      codex: { label: 'Codex', bin: 'codex' },
      claude: { label: 'Claude', bin: 'claude' },
      opencode: { label: 'OpenCode', bin: 'opencode' },
      gemini: { label: 'Gemini', bin: 'gemini' },
      'cursor-agent': { label: 'Cursor Agent', bin: 'cursor-agent' },
      goose: { label: 'Goose', bin: 'goose' },
      grok: { label: 'Grok', bin: 'grok' },
      qwen: { label: 'Qwen Code', bin: 'qwen' },
      aider: { label: 'Aider', bin: 'aider' },
    };
    expect(Object.keys(AGENT_SPECS).sort()).toEqual(AGENT_IDS.map(id => id as string).sort());
    for (const id of AGENT_IDS) {
      expect(AGENT_SPECS[id]).toMatchObject(expected[id]);
    }
  });
});

describe('Phase 10d §3.2 buildAgentArgs (11 ids, element-exact)', () => {
  it('A. positional groups: prompt last, strictly after the final `--`', () => {
    expect(buildAgentArgs('pi', PROMPT)).toEqual(['--print', '--no-session', '--', PROMPT]);
    expect(buildAgentArgs('codebuddy', PROMPT)).toEqual(['-p', '--dangerously-skip-permissions', '--', PROMPT]);
    expect(buildAgentArgs('codex', PROMPT)).toEqual(['exec', '--dangerously-bypass-approvals-and-sandbox', '--', PROMPT]);
    expect(buildAgentArgs('claude', PROMPT)).toEqual(['-p', '--dangerously-skip-permissions', '--', PROMPT]);
    expect(buildAgentArgs('opencode', PROMPT)).toEqual(['run', '--', PROMPT]);
    expect(buildAgentArgs('cursor-agent', PROMPT)).toEqual(['-p', '--force', '--', PROMPT]);
    for (const id of ['pi', 'codebuddy', 'codex', 'claude', 'opencode', 'cursor-agent'] as AgentId[]) {
      const args = buildAgentArgs(id, PROMPT);
      expect(args[args.length - 1]).toBe(PROMPT);
      expect(args.lastIndexOf('--')).toBe(args.length - 2);
    }
  });

  it('B. embedded groups: single --flag=<prompt> element, no bare prompt, fixed flags', () => {
    expect(buildAgentArgs('gemini', PROMPT)).toEqual(['--yolo', `--prompt=${PROMPT}`]);
    expect(buildAgentArgs('goose', PROMPT)).toEqual(['run', '--no-session', `--text=${PROMPT}`]);
    expect(buildAgentArgs('grok', PROMPT)).toEqual(['--always-approve', `--single=${PROMPT}`]);
    expect(buildAgentArgs('qwen', PROMPT)).toEqual(['--yolo', `--prompt=${PROMPT}`]);
    expect(buildAgentArgs('aider', PROMPT)).toEqual(['--yes-always', '--no-auto-commits', '--no-pretty', `--message=${PROMPT}`]);
    for (const [id, flag] of [['gemini', '--prompt'], ['goose', '--text'], ['grok', '--single'], ['qwen', '--prompt'], ['aider', '--message']] as const) {
      const args = buildAgentArgs(id, PROMPT);
      expect(args.some(arg => arg === PROMPT)).toBe(false); // never a bare prompt element
      expect(args.filter(arg => arg === `${flag}=${PROMPT}`)).toHaveLength(1); // prompt not split
    }
  });

  it('plain prompts also pass through untouched', () => {
    expect(buildAgentArgs('pi', 'hello')).toEqual(['--print', '--no-session', '--', 'hello']);
    expect(buildAgentArgs('gemini', 'hello')).toEqual(['--yolo', '--prompt=hello']);
    expect(buildAgentArgs('aider', 'hello')).toEqual(['--yes-always', '--no-auto-commits', '--no-pretty', '--message=hello']);
  });

  it('unknown id still throws VALIDATION_FAILED', () => {
    expect(() => buildAgentArgs('nope' as AgentId, PROMPT)).toThrow('VALIDATION_FAILED');
  });

  it('resolveAgentPath returns null for an unknown agent id', () => {
    expect(resolveAgentPath('nope' as AgentId, '/usr/bin')).toBeNull();
  });
});
