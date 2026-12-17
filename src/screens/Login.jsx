import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, RefreshCw } from 'lucide-react';
import { API_BASE, api } from '../lib/api.js';
import { Button, Field } from '../components/ui.jsx';

// Same rule as the server. The server stays the judge; this only saves a round trip.
const USERNAME = /^[a-z0-9_.-]{3,32}$/;

// Every screen before sign-in shares this frame: the app's indigo band with the gym name, and a white card.
function Frame({ gymName, labelledBy, label, busy, children }) {
  return (
    <main className="signin">
      <div className="signin-band">
        <p className="signin-brand">{gymName}</p>
      </div>
      <section className="card signin-card" aria-labelledby={labelledBy} aria-label={label} aria-busy={busy || undefined}>
        {children}
      </section>
    </main>
  );
}

function Head({ title, children }) {
  return (
    <header className="signin-head">
      <h1 id="signin-title" className="signin-title">{title}</h1>
      {children && <p className="card-sub">{children}</p>}
    </header>
  );
}

// Shown while the app asks the server who is signed in. Same shape as the form, so nothing jumps.
export function LoginLoading() {
  return (
    <Frame gymName="" label="Loading" busy>
      <p className="sr-only" role="status">Loading…</p>
      <div className="signin-head" aria-hidden="true">
        <div className="skel skel-title" />
        <div className="skel skel-line" />
      </div>
      <div className="form" aria-hidden="true">
        <div className="field"><div className="skel skel-label" /><div className="skel skel-input" /></div>
        <div className="field"><div className="skel skel-label" /><div className="skel skel-input" /></div>
        <div className="skel skel-button" />
      </div>
    </Frame>
  );
}

// Shown when the server cannot be reached, so nobody types a password into a form that cannot work.
export function LoginOffline({ detail, onRetry }) {
  const [busy, setBusy] = useState(false);

  const retry = async () => {
    setBusy(true);
    try {
      await onRetry();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame gymName="Gym Manager" labelledBy="signin-title">
      <Head title="Can’t reach the server">
        Check that the server is running and that you are online, then try again.
      </Head>
      {API_BASE ? <p className="form-meta signin-detail">Server: {API_BASE}</p>
        : import.meta.env?.PROD && location.hostname.endsWith('github.io') && (
          <p className="form-meta signin-detail">This copy of the app was built without a server address. Set the API_URL variable in the GitHub repository and publish again.</p>
        )}
      {detail && <p className="form-meta signin-detail">{detail}</p>}
      <Button variant="primary" className="signin-submit" icon={RefreshCw} onClick={retry} disabled={busy}>
        {busy ? 'Trying…' : 'Try again'}
      </Button>
    </Frame>
  );
}

function validate(form, setup) {
  const errors = {};
  const username = form.username.trim().toLowerCase();
  if (!username) errors.username = 'Enter your username.';
  else if (setup && !USERNAME.test(username)) errors.username = 'Use 3 to 32 letters, numbers, dots, dashes or underscores.';
  if (!form.password) errors.password = 'Enter your password.';
  else if (setup && form.password.length < 8) errors.password = 'Use at least 8 characters.';
  if (setup && form.password && form.confirm !== form.password) errors.confirm = 'The passwords do not match.';
  return errors;
}

// First run: creates the owner account. Later: signs staff and owners in.
export default function Login({ setupRequired, setupTokenRequired, gymName, notice, onSignedIn, onRecheck }) {
  const [form, setForm] = useState({ username: '', password: '', confirm: '', setup_token: '' });
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState(false);
  const usernameRef = useRef(null);
  const passwordRef = useRef(null);
  const confirmRef = useRef(null);
  const refs = { username: usernameRef, password: passwordRef, confirm: confirmRef };

  useEffect(() => {
    document.title = `${setupRequired ? 'Set up' : 'Sign in'} · ${gymName || 'Gym Manager'}`;
  }, [setupRequired, gymName]);

  // Start in the username box with a mouse or keyboard. On a phone that would pop the keyboard over the form.
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) usernameRef.current?.focus();
  }, []);

  const set = (key) => (e) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    if (errors[key]) setErrors((x) => ({ ...x, [key]: undefined }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const found = validate(form, setupRequired);
    setErrors(found);
    setMessage('');
    const first = ['username', 'password', 'confirm'].find((key) => found[key]);
    if (first) {
      refs[first].current?.focus();
      return;
    }

    setBusy(true);
    try {
      const res = await api('POST', setupRequired ? '/auth/setup' : '/auth/login', {
        username: form.username,
        password: form.password,
        ...(setupRequired ? { setup_token: form.setup_token } : {}),
      });
      onSignedIn(res.user);
    } catch (err) {
      if (err.errors) {
        setErrors(err.errors);
        refs[Object.keys(err.errors)[0]]?.current?.focus();
      } else {
        setMessage(err.message);
        // A wrong password is retyped from scratch. A network error keeps what was typed.
        if (err.status === 401) {
          setForm((f) => ({ ...f, password: '' }));
          passwordRef.current?.focus();
        }
        // Someone else created the owner account first, so this screen should turn into a sign-in.
        if (err.status === 409) onRecheck?.();
      }
      setBusy(false);
    }
  };

  const invalid = (key) => (errors[key] ? 'true' : undefined);
  const passwordType = reveal ? 'text' : 'password';

  return (
    <Frame gymName={gymName || 'Gym Manager'} labelledBy="signin-title">
      <Head title={setupRequired ? 'Create the owner account' : 'Sign in'}>
        {setupRequired
          ? 'This is the first account, so it becomes the owner. You can add staff accounts later in Settings.'
          : 'Use your gym account to open the app.'}
      </Head>
      {notice && <p className="notice" role="status">{notice}</p>}
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Username" htmlFor="l-user" error={errors.username}
          hint={setupRequired ? '3 to 32 letters, numbers, dots, dashes or underscores.' : undefined}>
          <input id="l-user" name="username" ref={usernameRef} value={form.username} onChange={set('username')}
            autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={invalid('username')} />
        </Field>
        <Field label="Password" htmlFor="l-pass" error={errors.password}
          hint={setupRequired ? 'At least 8 characters.' : undefined}>
          <div className="pw">
            <input id="l-pass" name="password" ref={passwordRef} type={passwordType} value={form.password} onChange={set('password')}
              autoComplete={setupRequired ? 'new-password' : 'current-password'} aria-invalid={invalid('password')} />
            <button type="button" className="icon-btn pw-toggle" onClick={() => setReveal((r) => !r)}
              aria-label="Show password" aria-pressed={reveal}>
              {reveal ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
            </button>
          </div>
        </Field>
        {setupRequired && (
          <Field label="Confirm password" htmlFor="l-confirm" error={errors.confirm}>
            <input id="l-confirm" name="confirm" ref={confirmRef} type={passwordType} value={form.confirm} onChange={set('confirm')}
              autoComplete="new-password" aria-invalid={invalid('confirm')} />
          </Field>
        )}
        {setupRequired && setupTokenRequired && (
          <Field label="Setup code" htmlFor="l-token" error={errors.setup_token} hint="The SETUP_TOKEN value set on the server.">
            <input id="l-token" name="setup_token" type="password" value={form.setup_token} onChange={set('setup_token')}
              autoComplete="off" aria-invalid={invalid('setup_token')} />
          </Field>
        )}
        {message && <p className="form-error" role="alert">{message}</p>}
        <Button variant="primary" type="submit" className="signin-submit" disabled={busy}>
          {busy ? (setupRequired ? 'Creating account…' : 'Signing in…') : (setupRequired ? 'Create account' : 'Sign in')}
        </Button>
      </form>
    </Frame>
  );
}
