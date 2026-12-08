import { useEffect, useState } from 'react';
import {
  Bell, FileText, History, Home, IndianRupee, Lock, Settings as Cog, UserPlus, Users,
} from 'lucide-react';
import { useStore } from './store.jsx';
import { useActions } from './actions.jsx';
import { useAuth } from './auth.jsx';
import { formatLongToday } from './lib/dates.js';
import { BackupReminder, useIdleLock } from './components/Safety.jsx';
import Today from './screens/Today.jsx';
import Members from './screens/Members.jsx';
import Payments from './screens/Payments.jsx';
import Reminders from './screens/Reminders.jsx';
import Report from './screens/Report.jsx';
import Settings from './screens/Settings.jsx';
import Activity from './screens/Activity.jsx';
import Invoice from './screens/Invoice.jsx';

const ROUTES = [
  { id: 'today', label: 'Today', icon: Home, Screen: Today },
  { id: 'members', label: 'Members', icon: Users, Screen: Members },
  { id: 'payments', label: 'Payments', icon: IndianRupee, Screen: Payments },
  { id: 'reminders', label: 'Reminders', icon: Bell, Screen: Reminders },
  { id: 'report', label: 'Report', icon: FileText, Screen: Report },
  { id: 'activity', label: 'Activity', icon: History, Screen: Activity, owner: true },
  { id: 'settings', label: 'Settings', icon: Cog, Screen: Settings },
];

// Hash routes: #/today, #/payments, ... and #/invoice/<payment number>.
function readRoute() {
  const path = window.location.hash.replace(/^#\/?/, '');
  const invoice = path.match(/^invoice\/(\d+)$/);
  if (invoice) return { id: 'invoice', seq: Number(invoice[1]) };
  return { id: ROUTES.some((r) => r.id === path) ? path : 'today' };
}

function useRoute() {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const on = () => { setRoute(readRoute()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export default function App() {
  const { id: routeId, seq } = useRoute();
  const { settings, meta, members, loaded, loadError } = useStore();
  const { openMember } = useActions();
  const { user, signOut } = useAuth();
  const isOwner = user.role === 'owner';
  useIdleLock(isOwner && loaded ? Number(settings.ownerIdleMinutes) || 0 : 0, signOut);
  const routes = ROUTES.filter((r) => !r.owner || isOwner);
  const isInvoice = routeId === 'invoice';
  const current = isInvoice
    ? { id: 'invoice', label: 'Invoice' }
    : routes.find((r) => r.id === routeId) || routes[0];
  const route = isInvoice ? 'payments' : current.id;
  const Screen = isInvoice ? null : current.Screen;

  useEffect(() => {
    document.title = `${current.label} · ${settings.gymName}`;
  }, [current, settings.gymName]);

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/today">{settings.gymName}</a>
          <nav className="tabs" aria-label="Main">
            {routes.map((r) => (
              <a key={r.id} href={`#/${r.id}`} className={route === r.id ? 'on' : ''} aria-current={route === r.id ? 'page' : undefined}>{r.label}</a>
            ))}
          </nav>
          <a className="icon-btn on-dark settings-link" href="#/settings" aria-label="Settings"><Cog size={20} aria-hidden="true" /></a>
          <button type="button" className="btn btn-pay cta" onClick={() => openMember()} aria-label="New member">
            <UserPlus size={18} aria-hidden="true" /><span>New member</span>
          </button>
          <button type="button" className="icon-btn on-dark" onClick={() => signOut('Locked. Sign in to continue.')} aria-label="Lock: sign out" title="Lock (sign out)">
            <Lock size={20} aria-hidden="true" />
          </button>
        </div>
      </header>

      <main id="main" className="main">
        <div className="page-head">
          <h1>{route === 'today' ? formatLongToday() : current.label}</h1>
        </div>
        {meta.isSample && members.length > 0 && (
          <p className="notice">
            {user.role !== 'owner'
              ? <>These are sample members for trying the app. The owner can replace them with your real members.</>
              : route === 'settings'
                ? <>These are sample members for trying the app. Clear them or import a members CSV under Backup and data below.</>
                : <>These are sample members for trying the app. Import a members CSV or clear them in <a href="#/settings">Settings</a>.</>}
          </p>
        )}
        {isOwner && loaded && !isInvoice && !meta.isSample && members.length > 0 && <BackupReminder />}
        {!loaded ? <p className="notice">Loading your gym data…</p>
          : loadError && route !== 'settings' ? (
            <p className="notice">{loadError} Open <a href="#/settings">Settings</a> to check the server key.</p>
          ) : isInvoice ? <Invoice seq={seq} /> : <Screen />}
      </main>

      <nav className="bottombar" aria-label="Main">
        {ROUTES.filter((r) => r.id !== 'settings' && !r.owner).map((r) => {
          const Icon = r.icon;
          return (
            <a key={r.id} href={`#/${r.id}`} className={route === r.id ? 'on' : ''} aria-current={route === r.id ? 'page' : undefined}>
              <Icon size={22} aria-hidden="true" />
              <span>{r.label}</span>
            </a>
          );
        })}
      </nav>
    </div>
  );
}
