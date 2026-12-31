import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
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
import { useI18n } from '../i18n/LanguageContext';
import { useToast } from '../toast/ToastContext';
import type {
  AgentId,
  Repository,
  Task,
  TaskAgentInfo,
  TaskRun,
  TaskTemplate,
  TaskType,
  WatchAction,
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

type TaskState = 'active' | 'inactive' | 'archived';
type TaskFilter = 'all' | TaskState;

const STATE_KEYS: Record<TaskState, string> = {
  active: 'tasks.statActive',
  inactive: 'tasks.statInactive',
  archived: 'tasks.statArchived',
};

const FILTER_KEYS: Record<TaskFilter, string> = {
  all: 'tasks.filterAll',
  active: 'tasks.filterActive',
  inactive: 'tasks.filterInactive',
  archived: 'tasks.filterArchived',
};

const FILTER_EMPTY_KEYS: Record<TaskFilter, string> = {
  all: 'tasks.emptyAll',
  active: 'tasks.emptyActive',
  inactive: 'tasks.emptyInactive',
  archived: 'tasks.emptyArchived',
};

function taskState(task: Task): TaskState {
  if (task.archived) {
    return 'archived';
  }
  return task.enabled ? 'active' : 'inactive';
}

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
  const { t } = useI18n();
  const { showToast } = useToast();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [repos, setRepos] = useState<Repository[]>([]);
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [agents, setAgents] = useState<TaskAgentInfo[]>([]);
  const [runsByTask, setRunsByTask] = useState<Record<string, TaskRun[]>>({});
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [kind, setKind] = useState<TaskType>('schedule');
  const [formType, setFormType] = useState<TaskType>('schedule');
  const [watchPattern, setWatchPattern] = useState('');
  const [watchActions, setWatchActions] = useState<WatchAction[]>(['add', 'modify']);

  const [formOpen, setFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [name, setName] = useState('');
  const [repoId, setRepoId] = useState('');
  const [agent, setAgent] = useState<AgentId | ''>('');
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
  const agentInfoById = useMemo(
    () => Object.fromEntries(agents.map((item) => [item.id, item])) as Record<string, TaskAgentInfo>,
    [agents],
  );
  const availableAgents = useMemo(() => agents.filter((item) => item.available), [agents]);
  const selectedAgentInfo = agent ? agentInfoById[agent] : undefined;
  const selectedTask = tasks.find((task) => task.id === selectedTaskId) ?? null;
  const selectedRuns = selectedTaskId ? runsByTask[selectedTaskId] ?? [] : [];

  const kindTasks = useMemo(
    () => tasks.filter((task) => (task.type ?? 'schedule') === kind),
    [tasks, kind],
  );
  const counts = useMemo(
    () => ({
      all: kindTasks.length,
      active: kindTasks.filter((task) => taskState(task) === 'active').length,
      inactive: kindTasks.filter((task) => taskState(task) === 'inactive').length,
      archived: kindTasks.filter((task) => taskState(task) === 'archived').length,
    }),
    [kindTasks],
  );
  const visibleTasks = useMemo(
    () => (filter === 'all' ? kindTasks : kindTasks.filter((task) => taskState(task) === filter)),
    [kindTasks, filter],
  );

  const editingAgentMissing = Boolean(
    editingTask && agentInfoById[editingTask.agent]?.available === false,
  );
  const formAgentOptions: TaskAgentInfo[] = useMemo(() => {
    if (editingTask && editingAgentMissing) {
      return [agentInfoById[editingTask.agent], ...availableAgents];
    }
    return availableAgents;
  }, [editingTask, editingAgentMissing, agentInfoById, availableAgents]);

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

  // 智能体列表异步到达时，为新建表单补上默认可用智能体
  useEffect(() => {
    if (formOpen && !editingTask && !agent && availableAgents.length > 0) {
      setAgent(availableAgents[0].id);
    }
  }, [formOpen, editingTask, agent, availableAgents]);

  useEffect(() => {
    const trimmed = cron.trim();
    if (!formOpen || formType !== 'schedule' || !trimmed) {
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
          setCronError(errorMessage(err, t('tasks.cronInvalid')));
        });
    }, CRON_PREVIEW_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, cron, formOpen, formType]);

  function resetForm() {
    setFormOpen(false);
    setEditingTask(null);
    setName('');
    setRepoId('');
    setAgent('');
    setCron('');
    setPrompt('');
    setTemplateId(null);
    setFormError(null);
    setCronPreview(null);
    setCronError(null);
    setFormType(kind);
    setWatchPattern('');
    setWatchActions(['add', 'modify']);
  }

  function openCreateForm() {
    setEditingTask(null);
    setFormOpen(true);
    setName('');
    setRepoId(localRepos[0]?.id ?? '');
    setAgent(availableAgents[0]?.id ?? '');
    setCron('0 8 * * *');
    setPrompt('');
    setTemplateId(null);
    setFormError(null);
    setFormType(kind);
    setWatchPattern('');
    setWatchActions(['add', 'modify']);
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
    setFormType(task.type ?? 'schedule');
    setWatchPattern(task.watchPattern ?? '');
    setWatchActions(task.watchActions ?? ['add', 'modify']);
    setFormError(null);
  }

  function toggleWatchAction(action: WatchAction) {
    setWatchActions((prev) =>
      prev.includes(action) ? prev.filter((item) => item !== action) : [...prev, action],
    );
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
    const defaultInfo = agentInfoById[template.defaultAgent];
    setAgent(defaultInfo?.available ? template.defaultAgent : availableAgents[0]?.id ?? '');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const isWatch = formType === 'watch';
    if (isWatch) {
      if (!watchPattern.trim() || watchActions.length === 0 || submitting || !agent) {
        return;
      }
    } else if (!agent || submitting || cronError || !cronPreview || cronPreview.cron !== cron.trim()) {
      return;
    }
    if (!editingTask && agentInfoById[agent]?.available !== true) {
      setFormError(errorMessage(new Error('AGENT_NOT_FOUND'), t('tasks.agentNotInstalled')));
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      if (editingTask) {
        const updated = isWatch
          ? await updateTask(client, editingTask.id, {
              name: name.trim(),
              agent,
              prompt,
              watchPattern: watchPattern.trim(),
              watchActions,
            })
          : await updateTask(client, editingTask.id, {
              name: name.trim(),
              agent,
              cron: cron.trim(),
              prompt,
            });
        setTasks((prev) => prev.map((task) => (task.id === updated.id ? updated : task)));
        showToast(t('tasks.toastSaved', { name: updated.name }), 'success');
      } else if (isWatch) {
        const created = await createTask(client, {
          type: 'watch',
          name: name.trim(),
          repoId,
          agent,
          prompt,
          watchPattern: watchPattern.trim(),
          watchActions,
        });
        setTasks((prev) => [...prev, created]);
        setRunsByTask((prev) => ({ ...prev, [created.id]: [] }));
        showToast(t('tasks.toastCreated', { name: created.name }), 'success');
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
        showToast(t('tasks.toastCreated', { name: created.name }), 'success');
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

  async function handleArchive(task: Task, archived: boolean) {
    setBusyId(task.id);
    setPageError(null);
    try {
      const updated = await updateTask(client, task.id, { archived });
      setTasks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      showToast(t(archived ? 'tasks.toastArchived' : 'tasks.toastUnarchived', { name: updated.name }), 'success');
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
      showToast(t('tasks.toastStarted', { name: task.name }), 'success');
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
      showToast(t('tasks.toastDeleted', { name: task.name }), 'success');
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

  const isWatchForm = formOpen && formType === 'watch';
  const watchInvalid = !watchPattern.trim() || watchActions.length === 0;
  const cronReady = Boolean(
    formOpen && formType === 'schedule' && cron.trim() && !cronError && cronPreview && cronPreview.cron === cron.trim(),
  );
  const noAvailableAgents =
    formOpen && !loading && availableAgents.length === 0 && !editingAgentMissing;
  const submitDisabled = isWatchForm
    ? submitting || !agent || watchInvalid || (noAvailableAgents && !editingTask)
    : submitting || !cronReady || !agent || (noAvailableAgents && !editingTask);

  return (
    <div className={styles.page} data-testid="tasks-page">
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{t('tasks.title')}</h1>
          <p className={styles.lead}>{t('tasks.lead')}</p>
        </div>
        <button type="button" className={styles.primary} onClick={openCreateForm}>
          {t('tasks.create')}
        </button>
      </header>

      <div className={styles.stats} aria-label={t('tasks.automationStats')}>
        <div className={styles.stat} data-testid="console-stat-active">
          <span>{t('tasks.statActive')}</span>
          <strong>{counts.active}</strong>
        </div>
        <div className={styles.stat} data-testid="console-stat-inactive">
          <span>{t('tasks.statInactive')}</span>
          <strong>{counts.inactive}</strong>
        </div>
        <div className={styles.stat} data-testid="console-stat-archived">
          <span>{t('tasks.statArchived')}</span>
          <strong>{counts.archived}</strong>
        </div>
      </div>

      <div className={styles.kindTabs} role="group" aria-label={t('tasks.kindTabs')}>
        <button
          type="button"
          data-testid="task-kind-schedule"
          aria-pressed={kind === 'schedule'}
          className={kind === 'schedule' ? styles.filterActive : styles.filter}
          onClick={() => setKind('schedule')}
        >
          {t('tasks.kindSchedule')}
        </button>
        <button
          type="button"
          data-testid="task-kind-watch"
          aria-pressed={kind === 'watch'}
          className={kind === 'watch' ? styles.filterActive : styles.filter}
          onClick={() => setKind('watch')}
        >
          {t('tasks.kindWatch')}
        </button>
      </div>

      {pageError ? (
        <div className={styles.error} role="alert" data-testid="tasks-page-error">
          {pageError}
        </div>
      ) : null}

      {formOpen ? (
        <section className={styles.card} aria-label={t('tasks.formCreate')} data-testid="task-form">
          <h2 className={styles.sectionTitle}>{editingTask ? t('tasks.formEdit') : t('tasks.formCreate')}</h2>
          <form className={styles.form} onSubmit={(event) => void handleSubmit(event)}>
            <div className={styles.field}>
              <label htmlFor="task-name">{t('tasks.name')}</label>
              <input
                id="task-name"
                value={name}
                maxLength={100}
                onChange={(event) => setName(event.target.value)}
                required
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="task-repo">{t('tasks.repo')}</label>
              <select
                id="task-repo"
                value={repoId}
                disabled={Boolean(editingTask)}
                onChange={(event) => setRepoId(event.target.value)}
                required
              >
                <option value="">{t('tasks.repoPlaceholder')}</option>
                {localRepos.map((repo) => (
                  <option key={repo.id} value={repo.id} title={repo.path}>
                    {repo.name}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor="task-agent">{t('tasks.agent')}</label>
              <select
                id="task-agent"
                value={agent}
                onChange={(event) => setAgent(event.target.value as AgentId)}
                required
              >
                {formAgentOptions.length === 0 ? <option value="">{t('tasks.noAgent')}</option> : null}
                {formAgentOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                    {item.available ? '' : t('tasks.notInstalledSuffix')}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor="task-type">{t('tasks.type')}</label>
              <select
                id="task-type"
                value={formType}
                onChange={(event) => setFormType(event.target.value as TaskType)}
              >
                <option value="schedule">{t('tasks.kindSchedule')}</option>
                <option value="watch">{t('tasks.kindWatch')}</option>
              </select>
            </div>
            {formType === 'schedule' ? (
              <>
            <div className={styles.field}>
              <label htmlFor="task-template">{t('tasks.template')}</label>
              <select
                id="task-template"
                value={templateId ?? ''}
                onChange={(event) => handleTemplateChange(event.target.value)}
              >
                <option value="">{t('tasks.fromScratch')}</option>
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor="task-cron">{t('tasks.cron')}</label>
              <input
                id="task-cron"
                value={cron}
                placeholder={t('tasks.cronPlaceholder')}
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
              </>
            ) : (
              <>
                <div className={styles.field}>
                  <label htmlFor="watch-pattern">{t('tasks.watchPattern')}</label>
                  <input
                    id="watch-pattern"
                    data-testid="watch-pattern-input"
                    value={watchPattern}
                    maxLength={200}
                    placeholder={t('tasks.watchPatternPlaceholder')}
                    onChange={(event) => setWatchPattern(event.target.value)}
                  />
                </div>
                <div className={styles.field}>
                  <span>{t('tasks.watchActions')}</span>
                  <div className={styles.watchActions}>
                    {(['add', 'modify', 'rename'] as WatchAction[]).map((action) => (
                      <label key={action} className={styles.checkbox}>
                        <input
                          type="checkbox"
                          data-testid={`watch-action-${action}`}
                          checked={watchActions.includes(action)}
                          onChange={() => toggleWatchAction(action)}
                        />
                        {t(`action.${action}`)}
                      </label>
                    ))}
                  </div>
                </div>
              </>
            )}
            <div className={styles.field}>
              <label htmlFor="task-prompt">{t('tasks.prompt')}</label>
              <textarea
                id="task-prompt"
                value={prompt}
                rows={6}
                data-testid={formType === 'watch' ? 'watch-prompt-input' : undefined}
                placeholder={formType === 'watch' ? t('tasks.watchPlaceholderHint') : t('tasks.promptPlaceholder')}
                onChange={(event) => setPrompt(event.target.value)}
                required
              />
              {formType === 'watch' ? (
                <p className={styles.hint}>{t('tasks.watchPlaceholderHint')}</p>
              ) : null}
            </div>

            {noAvailableAgents ? (
              <p className={styles.warning} role="status" data-testid="no-available-agents">
                {t('tasks.noAgentsHint')}
              </p>
            ) : null}
            {editingAgentMissing ? (
              <p className={styles.warning} role="status" data-testid="agent-not-installed">
                {t('tasks.agentMissingHint', { agent: selectedAgentInfo?.label ?? agent })}
              </p>
            ) : null}
            {cronError ? (
              <p className={styles.error} role="alert" data-testid="cron-error">
                {cronError}
              </p>
            ) : null}
            {isWatchForm && watchInvalid ? (
              <p className={styles.error} role="alert" data-testid="watch-pattern-error">
                {t('tasks.watchPatternError')}
              </p>
            ) : null}
            {formType === 'schedule' && cronPreview && cronPreview.cron === cron.trim() ? (
              <div className={styles.cronPreview} data-testid="cron-preview">
                <span className={styles.cronPreviewTitle}>{t('tasks.cronPreview')}</span>
                {cronPreview.next.length === 0 ? (
                  <span data-testid="cron-no-match">
                    {t('tasks.cronNoMatch')}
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
              <button type="submit" className={styles.primary} disabled={submitDisabled}>
                {submitting ? t('common.saving') : editingTask ? t('tasks.submitEdit') : t('tasks.submitCreate')}
              </button>
              <button type="button" onClick={resetForm}>
                {t('common.cancel')}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className={styles.section} aria-label={t('tasks.list')}>
        <div className={styles.filters} role="group" aria-label={t('tasks.filterState')}>
          {(['all', 'active', 'inactive', 'archived'] as TaskFilter[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              data-testid={`task-filter-${key}`}
              className={filter === key ? styles.filterActive : styles.filter}
              onClick={() => setFilter(key)}
            >
              {t('tasks.filterCount', { label: t(FILTER_KEYS[key]), count: counts[key] })}
            </button>
          ))}
        </div>
        {loading ? <div className={styles.state}>{t('common.loading')}</div> : null}
        {!loading && visibleTasks.length === 0 ? (
          <div className={styles.state}>{t(FILTER_EMPTY_KEYS[filter])}</div>
        ) : null}
        <div className={styles.taskList}>
          {visibleTasks.map((task) => {
            const state = taskState(task);
            const lastRun = runsByTask[task.id]?.[0] ?? null;
            const lastStatus = lastRun?.status ?? null;
            const running = busyId === task.id || lastStatus === 'running';
            const agentMissing = agentInfoById[task.agent]?.available === false;
            return (
              <article
                key={task.id}
                className={styles.taskCard}
                data-testid={`task-card-${task.id}`}
                data-state={state}
                data-status={lastStatus ?? 'none'}
              >
                <div className={styles.taskInfo}>
                  <div className={styles.taskTitleRow}>
                    <h3 className={styles.taskName}>{task.name}</h3>
                    <span
                      className={styles.stateBadge}
                      data-state={state}
                      data-testid={`task-state-badge-${task.id}`}
                    >
                      {t(STATE_KEYS[state])}
                    </span>
                  </div>
                  <div className={styles.taskMeta}>
                    <span>{t('tasks.targetRepo', { name: repoNames[task.repoId] ?? task.repoId })}</span>
                    <span>{t('tasks.agentInfo', { name: agentInfoById[task.agent]?.label ?? task.agent })}</span>
                    {(task.type ?? 'schedule') === 'schedule' ? (
                      <span title={task.cron}>{t('tasks.schedule', { cron: describeCron(task.cron) })}</span>
                    ) : (
                      <>
                        <span className={styles.watchBadge}>{t('tasks.watchTypeBadge')}</span>
                        <span>{t('tasks.match', { pattern: task.watchPattern ?? '' })}</span>
                        <span>
                          {t('tasks.watchActionsLabel', {
                            actions: (task.watchActions ?? ['add', 'modify'])
                              .map((action) => t(`action.${action}`))
                              .join(' / '),
                          })}
                        </span>
                      </>
                    )}
                    <span data-testid={`task-next-run-${task.id}`}>
                      {t('tasks.nextRun')}
                      {(task.type ?? 'schedule') === 'watch'
                        ? t('tasks.nextRunRealtime')
                        : state === 'archived'
                          ? t('common.archived')
                          : task.nextRunAt
                            ? formatDateTime(task.nextRunAt)
                            : task.enabled
                              ? t('common.none')
                              : t('tasks.disabled')}
                    </span>
                    <span className={styles.lastRun} data-testid={`task-last-run-${task.id}`}>
                      {t('tasks.lastStatus', { status: lastStatus ? RUN_STATUS_LABELS[lastStatus] : t('tasks.noRunsYet') })}
                    </span>
                  </div>
                  {state !== 'archived' && agentMissing ? (
                    <p className={styles.warning} data-testid={`task-agent-missing-${task.id}`}>
                      {t('tasks.agentWarn')}
                    </p>
                  ) : null}
                </div>
                <div className={styles.taskActions}>
                  {state !== 'archived' ? (
                    <label className={styles.toggle}>
                      <input
                        type="checkbox"
                        data-testid={`task-toggle-${task.id}`}
                        aria-label={t('tasks.toggleAria', { name: task.name })}
                        checked={task.enabled}
                        disabled={busyId === task.id}
                        onChange={(event) => void handleToggle(task, event.target.checked)}
                      />
                      <span>{t(task.enabled ? 'tasks.enabled' : 'tasks.disabled')}</span>
                    </label>
                  ) : null}
                  {state !== 'archived' ? (
                    <button
                      type="button"
                      data-testid={`task-run-${task.id}`}
                      disabled={running || agentMissing}
                      onClick={() => void handleRun(task)}
                    >
                      {running ? t('tasks.running') : t('tasks.runNow')}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    data-testid={`task-runs-${task.id}`}
                    onClick={() => void handleShowRuns(task)}
                  >
                    {t('tasks.runs')}
                  </button>
                  {state !== 'archived' ? (
                    <>
                      <button
                        type="button"
                        data-testid={`task-edit-${task.id}`}
                        onClick={() => openEditForm(task)}
                      >
                        {t('common.edit')}
                      </button>
                      <button
                        type="button"
                        data-testid={`task-archive-${task.id}`}
                        disabled={running}
                        onClick={() => void handleArchive(task, true)}
                      >
                        {t('common.archived')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      data-testid={`task-unarchive-${task.id}`}
                      disabled={busyId === task.id}
                      onClick={() => void handleArchive(task, false)}
                    >
                      {t('tasks.unarchive')}
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.danger}
                    data-testid={`task-delete-${task.id}`}
                    disabled={busyId === task.id}
                    onClick={() => void handleDelete(task)}
                  >
                    {t('common.delete')}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {selectedTask ? (
        <section className={styles.section} aria-label={t('tasks.runsPanel')} data-testid="task-runs-panel">
          <div className={styles.runsHeader}>
            <h2 className={styles.sectionTitle}>{t('tasks.runsTitle', { name: selectedTask.name })}</h2>
            <button type="button" onClick={() => void handleShowRuns(selectedTask)}>
              {t('tasks.refreshRuns')}
            </button>
          </div>
          {selectedRuns.length === 0 ? (
            <div className={styles.state}>{t('tasks.noRuns')}</div>
          ) : (
            <ul className={styles.runs}>
              {selectedRuns.map((run) => (
                <li key={run.id} className={styles.run} data-testid={`run-${run.id}`}>
                  <div className={styles.runHeader}>
                    <span className={styles.runStatus} data-status={run.status}>
                      {RUN_STATUS_LABELS[run.status]}
                    </span>
                    <span>{t('tasks.trigger', { trigger: TRIGGER_LABELS[run.trigger] })}</span>
                    <span>{t('tasks.start', { time: formatDateTime(run.startedAt) })}</span>
                    {run.finishedAt ? <span>{t('tasks.end', { time: formatDateTime(run.finishedAt) })}</span> : null}
                    {run.exitCode !== null ? <span>{t('tasks.exitCode', { code: run.exitCode })}</span> : null}
                    {run.commitHash ? <span>{t('tasks.commit', { hash: shortHash(run.commitHash) })}</span> : null}
                    <Link
                      to={`/automation/console/runs/${selectedTask.id}/${run.id}`}
                      data-testid={`run-detail-link-${run.id}`}
                      className={styles.runDetailLink}
                    >
                      {t('tasks.viewDetails')}
                    </Link>
                  </div>
                  {run.error ? (
                    <p className={styles.runError} data-testid={`run-error-${run.id}`}>
                      {run.error}
                    </p>
                  ) : null}
                  <details className={styles.logDetails}>
                    <summary>{t('tasks.viewLogs')}</summary>
                    <pre data-testid={`run-log-${run.id}`}>{run.logTail || t('common.noLog')}</pre>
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
