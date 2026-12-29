import type { TaskTemplate } from '@repo-watch/shared';

/** Phase 10b §3.7: built-in templates (prompt keeps the {{date}} placeholder verbatim). */
export const TASK_TEMPLATES: TaskTemplate[] = [
  {
    id: 'ai-news',
    name: '每日 AI 资讯',
    description: '每天让智能体抓取最新 AI 资讯，写入 news/YYYY-MM-DD.md',
    suggestedCron: '0 8 * * *',
    defaultAgent: 'pi',
    prompt: '你是 AI 资讯编辑。请联网搜索今天（{{date}}）最新的 AI 行业资讯（至少 5 条），把结果写入当前仓库的 news/{{date}}.md 文件（目录不存在则创建）。格式：# AI 资讯 {{date}}，每条包含标题、来源链接、一句话摘要。只创建或修改这个文件，不要改动其他文件。完成后结束。',
  },
];

export function listTemplates(): TaskTemplate[] {
  return TASK_TEMPLATES.map(template => ({ ...template }));
}
