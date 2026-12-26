import { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import './push-notifications.css';
import { api } from '../lib/api';
import {
  disablePushOnThisBrowser,
  enablePushOnThisBrowser,
  listenForPushOnThisBrowser,
  pushNotificationsConfigured,
} from '../lib/pushNotifications';

export default function PushNotificationControl({ companyId, onError }) {
  const [activeDevices, setActiveDevices] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function refreshStatus() {
    const status = await api('/notifications/devices');
    setActiveDevices(status.activeDevices || 0);
  }

  useEffect(() => {
    let current = true;
    if (pushNotificationsConfigured && 'Notification' in window && Notification.permission === 'granted') {
      listenForPushOnThisBrowser().catch(() => {});
    }
    api('/notifications/devices')
      .then((status) => {
        if (current) setActiveDevices(status.activeDevices || 0);
      })
      .catch(() => {
        if (current) setMessage('Push setup will be available after the notification migration is deployed.');
      });
    return () => { current = false; };
  }, [companyId]);

  async function enable() {
    setBusy(true);
    setMessage('');
    try {
      await enablePushOnThisBrowser();
      await refreshStatus();
      setMessage('Browser alerts are enabled on this browser.');
    } catch (error) {
      setMessage(error.message);
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMessage('');
    try {
      await disablePushOnThisBrowser();
      await refreshStatus();
      setMessage('Browser alerts are disabled on this browser.');
    } catch (error) {
      setMessage(error.message);
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="push-card" aria-label="Browser notification settings">
      <div className="push-card-title"><BellRing size={16} /><b>Browser alerts</b></div>
      <small>{activeDevices ? `Enabled on ${activeDevices} device(s)` : 'Optional alerts for new requests and updates.'}</small>
      {!pushNotificationsConfigured && <small>Set the Firebase web push key to enable.</small>}
      <div className="push-card-actions">
        <button type="button" disabled={busy || !pushNotificationsConfigured} onClick={enable}>Enable this browser</button>
        <button type="button" disabled={busy || !pushNotificationsConfigured} onClick={disable}>Disable this browser</button>
      </div>
      {message && <small role="status">{message}</small>}
    </section>
  );
}
