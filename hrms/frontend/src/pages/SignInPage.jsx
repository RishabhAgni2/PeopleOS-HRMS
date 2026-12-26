import { useState } from 'react';
import {
  GoogleAuthProvider,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
} from 'firebase/auth';
import { Activity, ArrowUpRight, ShieldCheck } from 'lucide-react';
import { auth, firebaseReady } from '../lib/firebase';

export default function SignInPage() {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signInWithGoogle() {
    setBusy(true);
    setError('');
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (signInError) {
      setError(signInError.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendPhoneCode() {
    setBusy(true);
    setError('');
    try {
      const verifier = new RecaptchaVerifier(auth, 'recaptcha-container', { size: 'invisible' });
      const result = await signInWithPhoneNumber(auth, phone, verifier);
      setConfirmation(result);
    } catch (signInError) {
      setError(signInError.message);
    } finally {
      setBusy(false);
    }
  }

  async function verifyPhoneCode(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await confirmation.confirm(code);
    } catch (signInError) {
      setError(signInError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <section className="login-left">
        <div className="brand">
          <div className="brand-mark"><Activity size={18} /></div>
          <div><b>peopleOS</b><small>WORKFORCE</small></div>
        </div>

        <div className="hero">
          <div className="eyebrow">YOUR WORKDAY, IN SYNC</div>
          <h1>People first.<br /><span>Work, better.</span></h1>
          <p>Attendance, time off and team operations in one calm, clear space.</p>
          <div className="hero-card">
            <div className="avatar">JD</div>
            <div><b>Good morning, Jamie</b><small>You’re right on time today</small></div>
            <span className="check">✓</span>
          </div>
        </div>

        <footer className="login-foot"><span>© 2026 PeopleOS</span><span>Built for people at work</span></footer>
      </section>

      <section className="login-right">
        <form className="login-box" onSubmit={verifyPhoneCode}>
          <span className="secure"><i /> SECURE SIGN IN</span>
          <h2>Welcome back</h2>
          <p>Choose your preferred way to sign in.</p>

          <button className="google" type="button" onClick={signInWithGoogle} disabled={!firebaseReady || busy}>
            <GoogleIcon /> Continue with Google
          </button>

          <div className="divider"><span />or use your mobile<span /></div>

          {!confirmation ? (
            <>
              <label htmlFor="phone">Mobile number</label>
              <input id="phone" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+1 555 000 0000" />
              <button className="primary full" type="button" onClick={sendPhoneCode} disabled={!firebaseReady || busy || !phone}>
                {busy ? 'Sending code…' : 'Send verification code'} <ArrowUpRight size={16} />
              </button>
              <div id="recaptcha-container" />
            </>
          ) : (
            <>
              <label htmlFor="verification-code">Verification code</label>
              <input id="verification-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="Enter your code" />
              <button className="primary full" type="submit" disabled={busy || !code}>
                {busy ? 'Verifying…' : 'Verify and sign in'} <ArrowUpRight size={16} />
              </button>
              <button className="link" type="button" onClick={() => setConfirmation(null)}>Use a different number</button>
            </>
          )}

          {!firebaseReady && <p className="config">Add the Firebase web settings to <code>frontend/.env</code> to enable sign-in.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="trust"><ShieldCheck size={17} /> Your information is protected and encrypted.</div>
        </form>
      </section>
    </main>
  );
}

function GoogleIcon() {
  return <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3A12 12 0 1 1 31 15.3l5.7-5.7A20 20 0 1 0 44 24c0-1.2-.1-2.3-.4-3.5Z" />
    <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8A12 12 0 0 1 31 15.3l5.7-5.7A20 20 0 0 0 6.3 14.7Z" />
    <path fill="#4CAF50" d="M24 44a20 20 0 0 0 13.5-5.2l-6.2-5.2A12 12 0 0 1 12.9 29l-6.5 5A20 20 0 0 0 24 44Z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3a12 12 0 0 1-4.1 5.6l6.2 5.2A20 20 0 0 0 44 24c0-1.2-.1-2.3-.4-3.5Z" />
  </svg>;
}
