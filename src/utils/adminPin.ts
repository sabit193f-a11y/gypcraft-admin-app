export interface AdminPinRecord {
  salt: string;
  hash: string;
}

const storageKey = (uid: string) => `gypcraft-admin-pin-v1:${uid}`;
const lockEnabledKey = (uid: string) => `gypcraft-admin-pin-lock-enabled-v1:${uid}`;

export function readAdminPin(uid: string): AdminPinRecord | null {
  try {
    const raw = window.localStorage.getItem(storageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AdminPinRecord>;
    return typeof parsed.salt === 'string' && typeof parsed.hash === 'string'
      ? { salt: parsed.salt, hash: parsed.hash }
      : null;
  } catch {
    return null;
  }
}

export function isAdminPinLockEnabled(uid: string): boolean {
  try {
    // Keep the existing PIN-gate behaviour for users who have not changed this setting.
    return window.localStorage.getItem(lockEnabledKey(uid)) !== 'false';
  } catch {
    return true;
  }
}

export function setAdminPinLockEnabled(uid: string, enabled: boolean): void {
  window.localStorage.setItem(lockEnabledKey(uid), String(enabled));
  window.dispatchEvent(new Event('gypcraft-admin-lock-setting-changed'));
}

export async function hashAdminPin(pin: string, salt: string): Promise<string> {
  const bytes = new TextEncoder().encode(`gypcraft-admin-pin-v1:${salt}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function saveAdminPin(uid: string, pin: string): Promise<void> {
  if (!/^\\d{6}$/.test(pin)) throw new Error('PIN must contain exactly 6 digits.');
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = Array.from(saltBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const hash = await hashAdminPin(pin, salt);
  window.localStorage.setItem(storageKey(uid), JSON.stringify({ salt, hash }));
}

export async function verifyAdminPin(uid: string, pin: string): Promise<boolean> {
  const record = readAdminPin(uid);
  if (!record || !/^\\d{6}$/.test(pin)) return false;
  const candidate = await hashAdminPin(pin, record.salt);
  return candidate === record.hash;
}

export function clearAdminPin(uid: string): void {
  try {
    window.localStorage.removeItem(storageKey(uid));
    window.localStorage.removeItem(lockEnabledKey(uid));
  } catch { /* ignore */ }
}