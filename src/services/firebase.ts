import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// CRITICAL: explicitly pass the shared GypCraft named Firestore database ID
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const firebaseApp = app;

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isPermissionDeniedError(error: unknown): boolean {
  const code = (error as { code?: string })?.code ?? '';
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return code === 'permission-denied' || msg.includes('missing or insufficient permissions');
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const code = (error as { code?: string })?.code ?? '';
  const rawMessage = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: rawMessage,
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) ?? [],
    },
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));

  const lower = rawMessage.toLowerCase();
  if (code === 'permission-denied' || lower.includes('missing or insufficient permissions')) {
    throw new Error('Missing or insufficient permissions for this admin action.');
  }
  if (code === 'resource-exhausted' || lower.includes('quota exceeded')) {
    throw new Error(
      `Daily Firestore quota reached. It resets at midnight Pacific. Console: https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`
    );
  }
  if (code === 'unavailable' || lower.includes('offline')) {
    throw new Error('Network unavailable or client is offline. Please reconnect and try again.');
  }
  if (code === 'unauthenticated') {
    throw new Error('Your admin session has expired. Please sign in again.');
  }
  throw new Error(rawMessage || 'Unable to complete this database request.');
}

let connectionTested = false;

export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}


// Separate Firebase project used only for FCM push delivery.
const pushFirebaseConfig = {
  apiKey: "AIzaSyDJm6L8q4V60P-_0NMk7ojoSZSgnFSfKCE",
  authDomain: "gypcraft-push.firebaseapp.com",
  projectId: "gypcraft-push",
  storageBucket: "gypcraft-push.firebasestorage.app",
  messagingSenderId: "71353446943",
  appId: "1:71353446943:web:17b937b6209c89a4e3db2a",
  measurementId: "G-D5QX6155FB"
};
export const pushFirebaseApp = initializeApp(pushFirebaseConfig, 'gypcraft-push');
