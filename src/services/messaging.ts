import { getMessaging, getToken, isSupported, onMessage, type Unsubscribe } from 'firebase/messaging';
import { auth, pushFirebaseApp } from './firebase';

const PUSH_WORKER_URL = 'https://gypcraft-push.sabit-193f.workers.dev';
const FIREBASE_VAPID_PUBLIC_KEY = 'BPXgRQhb-Hm7hwhB3_yc7c3kc0XwcWL_b3ugkXZ-qcf7vfx_V0K2FsNWHoLBfjWkhvQjYwhr8BEl-1d590gYGzk';

export type PushPermissionStatus = 'granted' | 'denied' | 'default' | 'unsupported';

export function getPushPermissionStatus(): PushPermissionStatus {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function showLocalAdminNotification(title: string, body: string, tag: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, {
      body,
      tag,
      icon: '/pwa-192x192.png',
    });
  } catch {
    // Some mobile browsers require ServiceWorkerRegistration.showNotification
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration('/').then((reg) => {
        reg?.showNotification(title, {
          body,
          tag,
          icon: '/pwa-192x192.png',
        });
      }).catch(() => {});
    }
  }
}

export async function subscribeForegroundAdminMessages(
  onAlert: (payload: { title: string; body: string; tag?: string }) => void,
): Promise<Unsubscribe> {
  if (typeof window === 'undefined') return () => {};
  try {
    if (!(await isSupported())) return () => {};
    const messaging = getMessaging(pushFirebaseApp);
    return onMessage(messaging, (payload) => {
      const title = payload.notification?.title || 'GypCraft Admin Alert';
      const body = payload.notification?.body || 'You have a new store update.';
      const tag = payload.messageId || payload.data?.tag || undefined;
      onAlert({ title, body, tag });
    });
  } catch {
    return () => {};
  }
}

async function getFcmServiceWorker(): Promise<ServiceWorkerRegistration> {
  if (!('serviceWorker' in navigator)) {
    throw new Error('This browser does not support background notifications.');
  }
  const registration = await navigator.serviceWorker.register(
    '/fcm/firebase-messaging-sw.js',
    { scope: '/fcm/' }
  );
  if (!registration.active) {
    const installing = registration.installing || registration.waiting;
    if (installing) {
      await new Promise<void>((resolve, reject) => {
        if (installing.state === 'activated') return resolve();
        installing.addEventListener('statechange', () => {
          if (installing.state === 'activated') resolve();
          if (installing.state === 'redundant') reject(new Error('Notification service worker could not start.'));
        });
      });
    }
  }
  return registration;
}

export async function enableAdminPushAlerts(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in to the Admin App first.');
  if (!('Notification' in window)) {
    throw new Error('This browser does not support notifications.');
  }
  if (Notification.permission === 'denied') {
    throw new Error('Notifications are blocked in your browser settings. Please allow notifications for this site and try again.');
  }

  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.');
  }
  if (!(await isSupported())) {
    throw new Error('Background push is not supported in this browser. On iPhone, install the app from Safari Home Screen first.');
  }

  const vapidKey = FIREBASE_VAPID_PUBLIC_KEY;
  if (!vapidKey) {
    throw new Error('Add the Firebase Web Push VAPID key to the Admin App environment first.');
  }

  const registration = await getFcmServiceWorker();
  const token = await getToken(getMessaging(pushFirebaseApp), {
    vapidKey,
    serviceWorkerRegistration: registration,
  });
  if (!token) throw new Error('Firebase did not create a notification token.');

  const idToken = await user.getIdToken();
  const response = await fetch(PUSH_WORKER_URL + '/admin/register', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + idToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fcmToken: token }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof result.error === 'string' ? result.error : 'Could not register this device for Admin alerts.');
  }
  return 'Admin push alerts are enabled on this device.';
}
