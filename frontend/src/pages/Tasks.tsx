import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { ApiClient } from '../api/client';
import {
  createTask,
  deleteTask,
  getAgents,
  getTaskRuns,
  getTasks,
  getTemplates,
  listRepos,
  previewCron,
  runTask,
  updateTask,
} from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import type {
  AgentId,
  Repository,
  Task,
  TaskAgentInfo,
  TaskRun,
  TaskTemplate,
} from '../types';
import {
  CRON_PRESETS,
  RUN_STATUS_LABELS,
  TRIGGER_LABELS,
  describeCron,
  formatDateTime,
  shortHash,
} from '../utils/format';
import styles from '../styles/tasks.module.css';

const CRON_PREVIEW_DEBOUNCE_MS = 250;

function formatLocalDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface TasksProps {
  client?: ApiClient;
}

export function Tasks({ client = apiClient }: TasksProps) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [repos, setRepos] = useState<Repository[]>([]);
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [agents, setAgents] = useState<TaskAgentInfo[]>([]);
  const [runsByTask, setRunsByTask] = useState<Record<string, TaskRun[]>>({});
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [name, setName] = useState('');
  const [repoId, setRepoId] = useState('');
  const [agent, setAgent] = useState<AgentId>('pi');
  const [cron, setCron] = useState('');
  const [prompt, setPrompt] = useState('');
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [cronPreview, setCronPreview] = useState<{ cron: string; next: string[] } | null>(null);
  const [cronError, setCronError] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const localRepos = useMemo(
    () => repos.filter((repo) => repo.type === 'local' && !repo.archived),
    [repos],
  );
  const repoNames = useMemo(
    () => Object.fromEntries(repos.map((repo) => [repo.id, repo.name])),
    [repos],
  );
  const agentLabels = useMemo(
    () => Object.fromEntries(agents.map((item) => [item.id, item])),
    [agents],
  );
  const selectedAgentInfo = agentLabels[agent];
  const selectedTask = tasks.find((task) => task.id === selectedTaskId) ?? null;
  const selectedRuns = selectedTaskId ? runsByTask[selectedTaskId] ?? [] : [];

  const loadRuns = useCallback(
    async (taskId: string): Promise<TaskRun[]> => {
      const runs = await getTaskRuns(client, taskId, 20);
      setRunsByTask((prev) => ({ ...prev, [taskId]: runs }));
      return runs;
    },
    [client],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [repoList, taskList, templateList, agentList] = await Promise.all([
        listRepos(client, true),
        getTasks(client),
        getTemplates(client),
        getAgents(client),
      ]);
      setRepos(repoList);
      setTasks(taskList);
      setTemplates(templateList);
      setAgents(agentList);
      const entries = await Promise.all(
        taskList.map(async (task) => {
          let runs: TaskRun[] = [];
          try {
            runs = await getTaskRuns(client, task.id, 20);
          } catch {
            // 单个任务运行记录失败不影响页面主体
          }
          return [task.id, runs] as const;
        }),
      );
      setRunsByTask(Object.fromEntries(entries));
    } catch (err) {
      setPageError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // 仓库列表异步到达时，为新建表单补上默认目标仓库
  useEffect(() => {
    if (formOpen && !editingTask && !repoId && localRepos.length > 0) {
      setRepoId(localRepos[0].id);
    }
  }, [formOpen, editingTask, repoId, localRepos]);

  useEffect(() => {
    const trimmed = cron.trim();
    if (!formOpen || !trimmed) {
      setCronPreview(null);
      setCronError(null);
      return;
    }
    setCronPreview(null);
    setCronError(null);
    let cancelled = false;
    const timer = setTimeout(() => {
      previewCron(client, trimmed, 3)
        .then((result) => {
          if (cancelled) return;
          setCronPreview({ cron: trimmed, next: result.next });
          setCronError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setCronPreview(null);
          setCronError(errorMessage(err, 'cron 表达式无效'));
        });
    }, CRON_PREVIEW_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, cron, formOpen]);

  function resetForm() {
    setFormOpen(false);
    setEditingTask(null);
    setName('');
    setRepoId('');
    setAgent('pi');
    setCron('');
    setPrompt('');
    setTemplateId(null);
    setFormError(null);
    setCronPreview(null);
    setCronError(null);
  }

  function openCreateForm() {
    setEditingTask(null);
    setFormOpen(true);
    setName('');
    setRepoId(localRepos[0]?.id ?? '');
    setAgent('pi');
    setCron('0 8 * * *');
    setPrompt('');
    setTemplateId(null);
    setFormError(null);
  }

  function openEditForm(task: Task) {
    setEditingTask(task);
    setFormOpen(true);
    setName(task.name);
    setRepoId(task.repoId);
    setAgent(task.agent);
    setCron(task.cron);
    setPrompt(task.prompt);
    setTemplateId(task.templateId);
    setFormError(null);
  }

  function handleTemplateChange(value: string) {
    if (!value) {
      setTemplateId(null);
      return;
    }
    const template = templates.find((item) => item.id === value);
    if (!template) {
      return;
    }
    setTemplateId(template.id);
    setPrompt(template.prompt);
    setCron(template.suggestedCron);
    setAgent(template.defaultAgent);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || cronError || !cronPreview || cronPreview.cron !== cron.trim()) {
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      if (editingTask) {
        const updated = await updateTask(client, editingTask.id, {
          name: name.trim(),
          agent,
          cron: cron.trim(),
          prompt,
        });
        setTasks((prev) => prev.map((task) => (task.id === updated.id ? updated : task)));
      } else {
        const created = await createTask(client, {
          name: name.trim(),
          repoId,
          agent,
          cron: cron.trim(),
          prompt,
          templateId,
        });
        setTasks((prev) => [...prev, created]);
        setRunsByTask((prev) => ({ ...prev, [created.id]: [] }));
      }
      resetForm();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggle(task: Task, enabled: boolean) {
    setBusyId(task.id);
    setPageError(null);
    try {
      const updated = await updateTask(client, task.id, { enabled });
      setTasks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      setPageError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleRun(task: Task) {
    setBusyId(task.id);
    setPageError(null);
    try {
      await runTask(client, task.id);
      await loadRuns(task.id);
      setSelectedTaskId(task.id);
    } catch (err) {
      setPageError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(task: Task) {
    setBusyId(task.id);
    setPageError(null);
    try {
      await deleteTask(client, task.id);
      setTasks((prev) => prev.filter((item) => item.id !== task.id));
      setRunsByTask((prev) => {
        const next = { ...prev };
        delete next[task.id];
        return next;
      });
      if (selectedTaskId === task.id) {
        setSelectedTaskId(null);
      }
      if (editingTask?.id === task.id) {
        resetForm();
      }
    } catch (err) {
      setPageError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleShowRuns(task: Task) {
    setSelectedTaskId(task.id);
    setPageError(null);
    try {
      await loadRuns(task.id);
    } catch (err) {
      setPageError(errorMessage(err));
    }
  }

  const cronReady = Boolean(
    formOpen && cron.trim() && !cronError && cronPreview && cronPreview.cron === cron.trim(),
  );

  return (
    <div className={styles.page} data-testid="tasks-page">
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>自动化任务</h1>
          <p className={styles.lead}>定时调度白名单本地 CLI 智能体，执行成功后自动提交到本地仓库。</p>
        </div>
        <button type="button" className={styles.primary} onClick={openCreateForm}>
          新建任务
        </button>
      </header>

      {pageError ? (
        <div className={styles.error} role="alert" data-testid="tasks-page-error">
          {pageError}
        </div>
      ) : null}

      {formOpen ? (
        <section className={styles.card} aria-label="任务表单" data-testid="task-form">
          <h2 className={styles.sectionTitle}>{editingTask ? '编辑任务' : '新建任务'}</h2>
          <form className={styles.form} onSubmit={(event) => void handleSubmit(event)}>
            <div className={styles.field}>
              <label htmlFor="task-name">任务名称</label>
              <input
                id="task-name"
                value={name}
                maxLength={100}
                onChange={(event) => setName(event.target.value)}
                required
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="task-repo">目标仓库</label>
              <select
                id="task-repo"
                value={repoId}
                disabled={Boolean(editingTask)}
                onChange={(event) => setRepoId(event.target.value)}
                required
              >
                <option value="">请选择本地仓库</option>
                {localRepos.map((repo) => (
                  <option key={repo.id} value={repo.id} title={repo.path}>
                    {repo.name}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor="task-agent">智能体</label>
              <select
                id="task-agent"
                value={agent}
                onChange={(event) => setAgent(event.target.value as AgentId)}
                required
              >
                {agents.length === 0 ? <option value={agent}>{agent}</option> : null}
                {agents.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                    {item.available ? '' : '（未安装）'}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor="task-template">模板</label>
              <select
                id="task-template"
                value={templateId ?? ''}
                onChange={(event) => handleTemplateChange(event.target.value)}
              >
                <option value="">从零自写</option>
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor="task-cron">Cron 表达式</label>
              <input
                id="task-cron"
                value={cron}
                placeholder="分 时 日 月 周，例如 0 8 * * *"
                onChange={(event) => setCron(event.target.value)}
                required
              />
              <div className={styles.presets}>
                {CRON_PRESETS.map((preset) => (
                  <button
                    key={preset.cron}
                    type="button"
                    className={cron === preset.cron ? styles.presetActive : styles.preset}
                    onClick={() => setCron(preset.cron)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.field}>
              <label htmlFor="task-prompt">Prompt</label>
              <textarea
                id="task-prompt"
                value={prompt}
                rows={6}
                placeholder="输入要交给智能体执行的任务提示词，可用 {{date}} 与 {{repo}} 占位符"
                onChange={(event) => setPrompt(event.target.value)}
                required
              />
            </div>

            {selectedAgentInfo && !selectedAgentInfo.available ? (
              <p className={styles.warning} role="status" data-testid="agent-not-installed">
                所选智能体「{selectedAgentInfo.label}」未安装，运行将失败（AGENT_NOT_FOUND）。
              </p>
            ) : null}
            {cronError ? (
              <p className={styles.error} role="alert" data-testid="cron-error">
                {cronError}
              </p>
            ) : null}
            {cronPreview && cronPreview.cron === cron.trim() ? (
              <div className={styles.cronPreview} data-testid="cron-preview">
                <span className={styles.cronPreviewTitle}>下次执行预览</span>
                {cronPreview.next.length === 0 ? (
                  <span data-testid="cron-no-match">
                    当前表达式在 5 年内无匹配时间，可保存后手动运行
                  </span>
                ) : (
                  <ul>
                    {cronPreview.next.map((iso) => (
                      <li key={iso}>{formatLocalDateTime(iso)}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
            {formError ? (
              <p className={styles.error} role="alert" data-testid="task-form-error">
                {formError}
              </p>
            ) : null}

            <div className={styles.actions}>
              <button type="submit" className={styles.primary} disabled={submitting || !cronReady}>
                {submitting ? '保存中…' : editingTask ? '保存修改' : '创建任务'}
              </button>
              <button type="button" onClick={resetForm}>
                取消
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className={styles.section} aria-label="任务列表">
        <h2 className={styles.sectionTitle}>任务列表</h2>
        {loading ? <div className={styles.state}>加载中…</div> : null}
        {!loading && tasks.length === 0 ? (
          <div className={styles.state}>暂无自动化任务，点击「新建任务」开始配置。</div>
        ) : null}
        <div className={styles.taskList}>
          {tasks.map((task) => {
            const lastRun = runsByTask[task.id]?.[0] ?? null;
            const lastStatus = lastRun?.status ?? null;
            const running = busyId === task.id || lastStatus === 'running';
            return (
              <article
                key={task.id}
                className={styles.taskCard}
                data-testid={`task-card-${task.id}`}
                data-status={lastStatus ?? 'none'}
              >
                <div className={styles.taskInfo}>
                  <h3 className={styles.taskName}>{task.name}</h3>
                  <div className={styles.taskMeta}>
                    <span>目标仓库：{repoNames[task.repoId] ?? task.repoId}</span>
                    <span>智能体：{agentLabels[task.agent]?.label ?? task.agent}</span>
                    <span title={task.cron}>周期：{describeCron(task.cron)}</span>
                    <span data-testid={`task-next-run-${task.id}`}>
                      下次执行：
                      {task.nextRunAt
                        ? formatDateTime(task.nextRunAt)
                        : task.enabled
                          ? '无'
                          : '已禁用'}
                    </span>
                    <span className={styles.lastRun} data-testid={`task-last-run-${task.id}`}>
                      上次运行状态：{lastStatus ? RUN_STATUS_LABELS[lastStatus] : '暂无运行'}
                    </span>
                  </div>
                </div>
                <div className={styles.taskActions}>
                  <label className={styles.toggle}>
                    <input
                      type="checkbox"
                      data-testid={`task-toggle-${task.id}`}
                      aria-label={`启用 ${task.name}`}
                      checked={task.enabled}
                      disabled={busyId === task.id}
                      onChange={(event) => void handleToggle(task, event.target.checked)}
                    />
                    <span>{task.enabled ? '已启用' : '已禁用'}</span>
                  </label>
                  <button
                    type="button"
                    data-testid={`task-run-${task.id}`}
                    disabled={running}
                    onClick={() => void handleRun(task)}
                  >
                    {running ? '运行中…' : '立即运行'}
                  </button>
                  <button
                    type="button"
                    data-testid={`task-runs-${task.id}`}
                    onClick={() => void handleShowRuns(task)}
                  >
                    运行记录
                  </button>
                  <button
                    type="button"
                    data-testid={`task-edit-${task.id}`}
                    onClick={() => openEditForm(task)}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className={styles.danger}
                    data-testid={`task-delete-${task.id}`}
                    disabled={busyId === task.id}
                    onClick={() => void handleDelete(task)}
                  >
                    删除
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {selectedTask ? (
        <section className={styles.section} aria-label="运行记录" data-testid="task-runs-panel">
          <div className={styles.runsHeader}>
            <h2 className={styles.sectionTitle}>运行记录：{selectedTask.name}</h2>
            <button type="button" onClick={() => void handleShowRuns(selectedTask)}>
              刷新运行记录
            </button>
          </div>
          {selectedRuns.length === 0 ? (
            <div className={styles.state}>暂无运行记录</div>
          ) : (
            <ul className={styles.runs}>
              {selectedRuns.map((run) => (
                <li key={run.id} className={styles.run} data-testid={`run-${run.id}`}>
                  <div className={styles.runHeader}>
                    <span className={styles.runStatus} data-status={run.status}>
                      {RUN_STATUS_LABELS[run.status]}
                    </span>
                    <span>触发：{TRIGGER_LABELS[run.trigger]}</span>
                    <span>开始：{formatDateTime(run.startedAt)}</span>
                    {run.finishedAt ? <span>结束：{formatDateTime(run.finishedAt)}</span> : null}
                    {run.exitCode !== null ? <span>退出码：{run.exitCode}</span> : null}
                    {run.commitHash ? <span>提交：{shortHash(run.commitHash)}</span> : null}
                  </div>
                  {run.error ? (
                    <p className={styles.runError} data-testid={`run-error-${run.id}`}>
                      {run.error}
                    </p>
                  ) : null}
                  <details className={styles.logDetails}>
                    <summary>查看日志</summary>
                    <pre data-testid={`run-log-${run.id}`}>{run.logTail || '（无日志）'}</pre>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
