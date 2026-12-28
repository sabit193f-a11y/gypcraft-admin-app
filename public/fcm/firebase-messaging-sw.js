importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyDJm6L8q4V60P-_0NMk7ojoSZSgnFSfKCE",
  authDomain: "gypcraft-push.firebaseapp.com",
  projectId: "gypcraft-push",
  storageBucket: "gypcraft-push.firebasestorage.app",
  messagingSenderId: "71353446943",
  appId: "1:71353446943:web:17b937b6209c89a4e3db2a",
  measurementId: "G-D5QX6155FB"
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const notification = payload.notification || {};
  return self.registration.showNotification(
    notification.title || "GypCraft Admin",
    {
      body: notification.body || "You have a new admin update.",
      tag: notification.tag || "gypcraft-admin-update",
      data: { url: payload.fcmOptions?.link || payload.data?.link || "/" }
    }
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = event.notification.data?.url || "/";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ("focus" in client) {
          if ("navigate" in client) client.navigate(target);
          return client.focus();
        }
      }
      return clients.openWindow(target);
    })
  );
});