importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging-compat.js');

const configValue = new URL(self.location.href).searchParams.get('config');
if (configValue) {
  firebase.initializeApp(JSON.parse(configValue));
  const messaging = firebase.messaging();

  messaging.onBackgroundMessage((payload) => {
    const title = payload.data?.title || 'PeopleOS update';
    const options = {
      body: payload.data?.body || 'You have a new notification. Sign in to PeopleOS to review it.',
    };
    self.registration.showNotification(title, options);
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow('/'));
});
