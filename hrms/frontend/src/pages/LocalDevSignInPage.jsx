import { useState } from 'react';
import { Activity, ArrowUpRight, Wrench } from 'lucide-react';

const defaultUid = import.meta.env.VITE_AUTH_DEV_UID || 'peopleos-local-admin';

export default function LocalDevSignInPage() {
  const [uid, setUid] = useState(defaultUid);

  function signIn(event) {
    event.preventDefault();
    const nextUid = uid.trim();
    if (!nextUid) return;
    localStorage.setItem('peopleos-dev-uid', nextUid);
    window.location.reload();
  }

  return (
    <main className="onboard">
      <form className="onboard-card" onSubmit={signIn}>
        <div className="brand">
          <div className="brand-mark"><Activity size={18} /></div>
          <div><b>peopleOS</b><small>LOCAL DEVELOPMENT</small></div>
        </div>
        <h1>Local test sign-in</h1>
        <p>This development-only sign-in uses a local user ID. It does not contact Google, Firebase, or an SMS provider.</p>
        <label htmlFor="local-dev-uid">Local user ID</label>
        <input
          id="local-dev-uid"
          value={uid}
          onChange={(event) => setUid(event.target.value)}
          autoComplete="off"
          maxLength={128}
          required
        />
        <button className="primary full" type="submit">
          Open local workspace <ArrowUpRight size={16} />
        </button>
        <div className="config"><Wrench size={14} /> Only available when Vite is running in development mode and the local backend bypass is enabled.</div>
      </form>
    </main>
  );
}
