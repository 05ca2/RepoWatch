import { getActiveLanguage } from './LanguageContext';
import { messages } from './messages';

/** 供非 React 模块按当前语言读取文案；缺失键回退 zh，再回退 key 本身。 */
export function tr(key: string, vars?: Record<string, string | number>): string {
  const template = messages[getActiveLanguage()][key] ?? messages.zh[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}
