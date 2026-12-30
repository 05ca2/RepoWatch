import { describe, expect, it } from 'vitest';
import { AGENT_IDS, AGENT_SPECS, buildAgentArgs, resolveAgentPath } from '../src/tasks/agentRegistry';
import type { AgentId } from '@repo-watch/shared';

const PROMPT = '--help - 今日资讯';

describe('Phase 10e §3.1 whitelist', () => {
  it('AGENT_IDS is the fixed 15-item order and excludes qwen', () => {
    expect(AGENT_IDS).toEqual([
      'pi', 'codebuddy', 'codex', 'claude', 'opencode',
      'gemini', 'cursor-agent', 'goose', 'grok', 'qoder', 'aider',
      'trae', 'zcode', 'copilot', 'kimi',
    ]);
    expect(AGENT_IDS).not.toContain('qwen');
  });

  it('AGENT_SPECS covers all 15 ids with the specified binaries and labels', () => {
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
      qoder: { label: 'Qoder', bin: 'qoder' },
      aider: { label: 'Aider', bin: 'aider' },
      trae: { label: 'Trae', bin: 'traecli' },
      zcode: { label: 'ZCode', bin: 'zcode' },
      copilot: { label: 'GitHub Copilot', bin: 'copilot' },
      kimi: { label: 'Kimi Code', bin: 'kimi' },
    };
    expect(Object.keys(AGENT_SPECS).sort()).toEqual(AGENT_IDS.map(id => id as string).sort());
    for (const id of AGENT_IDS) {
      expect(AGENT_SPECS[id]).toMatchObject(expected[id]);
    }
  });
});

describe('Phase 10e §3.2 buildAgentArgs (15 ids, element-exact)', () => {
  it('A. positional groups: prompt last, strictly after the final `--`', () => {
    expect(buildAgentArgs('pi', PROMPT)).toEqual(['--print', '--no-session', '--', PROMPT]);
    expect(buildAgentArgs('codebuddy', PROMPT)).toEqual(['-p', '--dangerously-skip-permissions', '--', PROMPT]);
    expect(buildAgentArgs('codex', PROMPT)).toEqual(['exec', '--dangerously-bypass-approvals-and-sandbox', '--', PROMPT]);
    expect(buildAgentArgs('claude', PROMPT)).toEqual(['-p', '--dangerously-skip-permissions', '--', PROMPT]);
    expect(buildAgentArgs('opencode', PROMPT)).toEqual(['run', '--', PROMPT]);
    expect(buildAgentArgs('cursor-agent', PROMPT)).toEqual(['-p', '--force', '--', PROMPT]);
    expect(buildAgentArgs('qoder', PROMPT)).toEqual(['-p', '--dangerously-skip-permissions', '--', PROMPT]);
    expect(buildAgentArgs('trae', PROMPT)).toEqual(['exec', '--dangerously-bypass-approvals-and-sandbox', '--', PROMPT]);
    for (const id of ['pi', 'codebuddy', 'codex', 'claude', 'opencode', 'cursor-agent', 'qoder', 'trae'] as AgentId[]) {
      const args = buildAgentArgs(id, PROMPT);
      expect(args[args.length - 1]).toBe(PROMPT);
      expect(args.lastIndexOf('--')).toBe(args.length - 2);
    }
  });

  it('B. embedded groups: single --flag=<prompt> element, no bare prompt, fixed flags', () => {
    expect(buildAgentArgs('gemini', PROMPT)).toEqual(['--yolo', `--prompt=${PROMPT}`]);
    expect(buildAgentArgs('goose', PROMPT)).toEqual(['run', '--no-session', `--text=${PROMPT}`]);
    expect(buildAgentArgs('grok', PROMPT)).toEqual(['--always-approve', `--single=${PROMPT}`]);
    expect(buildAgentArgs('aider', PROMPT)).toEqual(['--yes-always', '--no-auto-commits', '--no-pretty', `--message=${PROMPT}`]);
    expect(buildAgentArgs('zcode', PROMPT)).toEqual(['--mode', 'yolo', `--prompt=${PROMPT}`]);
    expect(buildAgentArgs('copilot', PROMPT)).toEqual(['--allow-all', '--no-ask-user', `--prompt=${PROMPT}`]);
    expect(buildAgentArgs('kimi', PROMPT)).toEqual([`--prompt=${PROMPT}`]);
    for (const [id, flag] of [['gemini', '--prompt'], ['goose', '--text'], ['grok', '--single'], ['aider', '--message'], ['zcode', '--prompt'], ['copilot', '--prompt'], ['kimi', '--prompt']] as const) {
      const args = buildAgentArgs(id, PROMPT);
      expect(args.some(arg => arg === PROMPT)).toBe(false); // never a bare prompt element
      expect(args.filter(arg => arg === `${flag}=${PROMPT}`)).toHaveLength(1); // prompt not split
    }
  });

  it('plain prompts also pass through untouched', () => {
    expect(buildAgentArgs('pi', 'hello')).toEqual(['--print', '--no-session', '--', 'hello']);
    expect(buildAgentArgs('gemini', 'hello')).toEqual(['--yolo', '--prompt=hello']);
    expect(buildAgentArgs('aider', 'hello')).toEqual(['--yes-always', '--no-auto-commits', '--no-pretty', '--message=hello']);
    expect(buildAgentArgs('kimi', 'hello')).toEqual(['--prompt=hello']);
  });

  it('qwen (removed) and unknown ids throw VALIDATION_FAILED', () => {
    expect(() => buildAgentArgs('qwen' as AgentId, PROMPT)).toThrow('VALIDATION_FAILED');
    expect(() => buildAgentArgs('nope' as AgentId, PROMPT)).toThrow('VALIDATION_FAILED');
  });

  it('resolveAgentPath returns null for unknown (incl. removed qwen) agent ids', () => {
    expect(resolveAgentPath('nope' as AgentId, '/usr/bin')).toBeNull();
    expect(resolveAgentPath('qwen' as AgentId, '/usr/bin')).toBeNull();
  });
});
