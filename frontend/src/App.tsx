import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { LanguageProvider } from './i18n/LanguageContext';
import { SettingsProvider } from './settings/SettingsContext';
import { ThemeProvider } from './theme/ThemeProvider';
import { Agents } from './pages/Agents';
import { Dashboard } from './pages/Dashboard';
import { Manual } from './pages/Manual';
import { RepoCatalog } from './pages/RepoCatalog';
import { RepoDetail } from './pages/RepoDetail';
import { ReposManage } from './pages/ReposManage';
import { RunDetail } from './pages/RunDetail';
import { Settings } from './pages/Settings';
import { Tasks } from './pages/Tasks';

export function AppRoutes() {
  return (
    <LanguageProvider>
      <SettingsProvider>
        <ThemeProvider>
          <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/repos" element={<RepoCatalog />} />
            <Route path="/repos/:id" element={<RepoDetail />} />
            <Route path="/manage" element={<ReposManage />} />
            <Route path="/automation/console" element={<Tasks />} />
            <Route
              path="/automation/console/runs/:taskId/:runId"
              element={<RunDetail />}
            />
            <Route path="/automation/agents" element={<Agents />} />
            <Route path="/automation" element={<Navigate to="/automation/console" replace />} />
            <Route path="/tasks" element={<Navigate to="/automation/console" replace />} />
            <Route path="/manual" element={<Manual />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
          </Routes>
        </ThemeProvider>
      </SettingsProvider>
    </LanguageProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
