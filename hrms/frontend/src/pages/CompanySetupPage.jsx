import { useState } from 'react';
import { Activity, ArrowUpRight } from 'lucide-react';
import { api } from '../lib/api';

export default function CompanySetupPage({ onComplete }) {
  const [mode, setMode] = useState('create');
  const [companyName, setCompanyName] = useState('');
  const [companySlug, setCompanySlug] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');

    try {
      if (mode === 'join') {
        await api('/employees/claim', {
          method: 'POST',
          body: JSON.stringify({ companySlug, code: inviteCode }),
        });
      } else {
        await api('/auth/onboard', {
          method: 'POST',
          body: JSON.stringify({
            companyName,
            slug: companySlug,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }),
        });
      }

      await onComplete();
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="onboard">
      <form className="onboard-card" onSubmit={submit}>
        <div className="brand">
          <div className="brand-mark"><Activity size={18} /></div>
          <div><b>peopleOS</b><small>WORKFORCE</small></div>
        </div>
        <div className="eyebrow">LET’S GET STARTED</div>
        <h1>{mode === 'create' ? 'Set up your company' : 'Join your team'}</h1>
        <p>{mode === 'create' ? 'Your account will become the first company admin.' : 'Enter your company URL name and the invitation code you received.'}</p>

        {mode === 'create' && (
          <>
            <label htmlFor="company-name">Company name</label>
            <input
              id="company-name"
              required
              value={companyName}
              onChange={(event) => {
                const name = event.target.value;
                setCompanyName(name);
                setCompanySlug(name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''));
              }}
              placeholder="Acme Studio"
            />
          </>
        )}

        <label htmlFor="company-slug">Company URL name</label>
        <input id="company-slug" required value={companySlug} onChange={(event) => setCompanySlug(event.target.value)} placeholder="acme-studio" />

        {mode === 'join' && (
          <>
            <label htmlFor="invite-code">Invitation code</label>
            <input id="invite-code" required value={inviteCode} onChange={(event) => setInviteCode(event.target.value)} />
          </>
        )}

        <button className="primary full" type="submit" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'create' ? 'Create company' : 'Join company'} <ArrowUpRight size={16} />
        </button>
        <button className="link" type="button" onClick={() => { setMode(mode === 'create' ? 'join' : 'create'); setError(''); }}>
          {mode === 'create' ? 'I have an invitation code' : 'Create a new company'}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </main>
  );
}
