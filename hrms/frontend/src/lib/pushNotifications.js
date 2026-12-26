import { deleteToken, getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { api } from './api';
import { firebaseApp, firebaseConfig } from './firebase';

const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;
export const pushNotificationsConfigured = Boolean(firebaseApp && firebaseConfig.messagingSenderId && vapidKey);
let stopForegroundListener;

async function getBrowserMessaging() {
  if (!firebaseApp || !firebaseConfig.messagingSenderId || !vapidKey) {
    throw new Error('Browser push is not configured. Add the Firebase messaging sender ID and Web Push key to the frontend environment.');
  }
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !(await isSupported())) {
    throw new Error('This browser does not support push notifications.');
  }

  return getMessaging(firebaseApp);
}

async function getServiceWorkerRegistration() {
  const serviceWorkerUrl = new URL('/firebase-messaging-sw.js', window.location.origin);
  serviceWorkerUrl.searchParams.set('config', JSON.stringify(firebaseConfig));
  return navigator.serviceWorker.register(serviceWorkerUrl.toString());
}

function listenForForegroundMessages(messaging) {
  stopForegroundListener?.();
  stopForegroundListener = onMessage(messaging, (payload) => {
    if (Notification.permission !== 'granted') return;
    const title = payload.data?.title || 'PeopleOS update';
    const body = payload.data?.body || 'You have a new notification. Sign in to PeopleOS to review it.';
    new Notification(title, { body });
  });
}

export async function listenForPushOnThisBrowser() {
  if (Notification.permission === 'granted') {
    listenForForegroundMessages(await getBrowserMessaging());
  }
}

export async function enablePushOnThisBrowser() {
  const messaging = await getBrowserMessaging();
  let permission = Notification.permission;
  if (permission === 'default') permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Allow browser notifications to enable push alerts.');

  const serviceWorkerRegistration = await getServiceWorkerRegistration();
  const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration });
  if (!token) throw new Error('Firebase did not create a push token for this browser.');

  await api('/notifications/devices', {
    method: 'PUT',
    body: JSON.stringify({ token }),
  });
  listenForForegroundMessages(messaging);
  return token;
}

export async function disablePushOnThisBrowser() {
  const messaging = await getBrowserMessaging();
  let token = null;
  try {
    token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: await getServiceWorkerRegistration(),
    });
  } catch {
    // Permission may already be revoked; the server registration remains private to this user.
  }

  if (token) {
    try {
      await api('/notifications/devices', {
        method: 'DELETE',
        body: JSON.stringify({ token }),
      });
    } finally {
      await deleteToken(messaging);
    }
  }
  stopForegroundListener?.();
  stopForegroundListener = null;
}
