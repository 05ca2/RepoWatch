import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { SettingsProvider } from './settings/SettingsContext';
import { ThemeProvider } from './theme/ThemeProvider';
import { Dashboard } from './pages/Dashboard';
import { Manual } from './pages/Manual';
import { RepoDetail } from './pages/RepoDetail';
import { ReposManage } from './pages/ReposManage';
import { Tasks } from './pages/Tasks';

export function AppRoutes() {
  return (
    <SettingsProvider>
      <ThemeProvider>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/repos/:id" element={<RepoDetail />} />
            <Route path="/manage" element={<ReposManage />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/manual" element={<Manual />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </ThemeProvider>
    </SettingsProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
