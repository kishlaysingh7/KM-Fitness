import { useCallback, useEffect, useState } from 'react';
import { api, SIGNED_OUT_EVENT } from './lib/api.js';
import { AuthProvider } from './auth.jsx';
import { StoreProvider } from './store.jsx';
import { ActionsProvider } from './actions.jsx';
import App from './App.jsx';
import Login, { LoginLoading, LoginOffline } from './screens/Login.jsx';

// phase: 'loading' (asking the server), 'offline' (server not reachable), 'out' (sign-in screen), 'in' (the app).
const START = { phase: 'loading', user: null, setupRequired: false, gymName: '', notice: '', error: '' };

export default function Gate() {
  const [auth, setAuth] = useState(START);

  const refresh = useCallback(async () => {
    try {
      const status = await api('GET', '/auth/status');
      setAuth((a) => ({
        ...a,
        phase: status.user ? 'in' : 'out',
        user: status.user,
        setupRequired: status.setupRequired,
        setupTokenRequired: status.setupTokenRequired,
        gymName: status.gymName || a.gymName,
        notice: status.notice || a.notice,
        error: '',
      }));
    } catch (err) {
      // A network failure is already explained on the screen. Only show the server's own words when it answered.
      setAuth((a) => ({ ...a, phase: 'offline', user: null, error: err.status ? err.message : '' }));
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  // The server ended the session (it expired, or the account was removed), so say why instead of just showing a form.
  useEffect(() => {
    const ended = (e) => setAuth((a) => (a.phase === 'in'
      ? { ...a, phase: 'out', user: null, notice: e.detail || 'You were signed out. Sign in again to continue.' }
      : a));
    window.addEventListener(SIGNED_OUT_EVENT, ended);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, ended);
  }, []);

  // notice explains why the sign-in screen is showing, e.g. after an idle lock.
  const signOut = useCallback(async (notice = '') => {
    try {
      await api('POST', '/auth/logout');
    } catch {
      // Signed out on screen either way; an expired session needs no server call.
    } finally {
      setAuth((a) => ({ ...a, phase: 'out', user: null, notice: typeof notice === 'string' ? notice : '' }));
    }
  }, []);

  if (auth.phase === 'loading') return <LoginLoading />;
  if (auth.phase === 'offline') return <LoginOffline detail={auth.error} onRetry={refresh} />;
  if (auth.phase === 'out') {
    return (
      <Login
        setupRequired={auth.setupRequired}
        setupTokenRequired={auth.setupTokenRequired}
        gymName={auth.gymName}
        notice={auth.notice}
        onRecheck={refresh}
        onSignedIn={(user) => setAuth((a) => ({ ...a, phase: 'in', user, setupRequired: false, notice: '' }))}
      />
    );
  }

  return (
    <AuthProvider value={{ user: auth.user, signOut }}>
      <StoreProvider>
        <ActionsProvider>
          <App />
        </ActionsProvider>
      </StoreProvider>
    </AuthProvider>
  );
}
