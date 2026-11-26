import { lazy, Suspense, Component } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import { Notice, Spinner } from './components/ui.jsx';

const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Usage = lazy(() => import('./pages/Usage.jsx'));
const Readings = lazy(() => import('./pages/Readings.jsx'));
const Alerts = lazy(() => import('./pages/Alerts.jsx'));
const Notifications = lazy(() => import('./pages/Notifications.jsx'));
const Targets = lazy(() => import('./pages/Targets.jsx'));
const Challenges = lazy(() => import('./pages/Challenges.jsx'));
const Reports = lazy(() => import('./pages/Reports.jsx'));
const Setup = lazy(() => import('./pages/Setup.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));



class Boundary extends Component {
  state = { err: null };
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { console.error('[ui]', err); }
  render() { return this.state.err ? <div className="content"><Notice kind="error">Something went wrong showing this page. <button className="btn sm ghost" onClick={() => location.reload()}>Reload</button></Notice></div> : this.props.children; }
}

export default function App() {
  const { user, booting, isStaff } = useAuth();
  if (booting) return <Spinner label="Starting SparkWatch" />;
  if (!user) return <Login />;
  return (
    <Boundary><Suspense fallback={<Spinner />}><Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} /><Route path="usage" element={<Usage />} /><Route path="readings" element={<Readings />} />
        <Route path="alerts" element={<Alerts />} /><Route path="notifications" element={<Notifications />} /><Route path="targets" element={<Targets />} />
        <Route path="challenges" element={<Challenges />} /><Route path="reports" element={<Reports />} /><Route path="setup" element={isStaff ? <Setup /> : <Navigate to="/" replace />} /><Route path="settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes></Suspense></Boundary>
  );
}
