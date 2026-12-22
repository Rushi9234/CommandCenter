self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : { title: 'CommandCenter', body: 'New workspace update' };
  event.waitUntil(
    self.registration.showNotification(data.title || 'CommandCenter', {
      body: data.body || 'You have a new notification',
      icon: '/vite.svg',
      data: { url: data.url || '/overview' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/overview';
  event.waitUntil(self.clients.openWindow(targetUrl));
});
