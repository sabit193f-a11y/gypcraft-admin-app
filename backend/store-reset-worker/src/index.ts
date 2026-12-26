import { createRemoteJWKSet, jwtVerify } from "jose";

interface Env {
  FIREBASE_PROJECT_ID: string;
  FIRESTORE_DATABASE_ID: string;
  SERVICE_ACCOUNT_EMAIL: string;
  SERVICE_ACCOUNT_PRIVATE_KEY: string;
  ALLOWED_ORIGIN: string;
}

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
);
const MAX_STORES = 30;
const MAX_DOCUMENTS = 20000;
const CONFIRMATION = "RESET SELECTED STORES";
const API = "https://firestore.googleapis.com/v1";

type StoreTarget = { storeId: string; roots: string[] };

function json(data: unknown, status = 200, origin = "*"): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "Authorization, Content-Type",
      "vary": "Origin",
    },
  });
}

function b64url(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function serviceAccessToken(env: Env): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = b64url(new TextEncoder().encode(JSON.stringify({
    iss: env.SERVICE_ACCOUNT_EMAIL,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })));
  const unsigned = header + "." + claims;
  const pem = env.SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, "\n");
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const keyBytes = Uint8Array.from(atob(body), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8", keyBytes, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)
  ));
  const assertion = unsigned + "." + b64url(signature);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok) throw new Error("Could not obtain Firestore service token.");
  const result = await response.json() as { access_token?: string };
  if (!result.access_token) throw new Error("Firestore service token missing.");
  return result.access_token;
}

function databaseRoot(env: Env): string {
  return `${API}/projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents`;
}

async function firestore(
  token: string, url: string, init: RequestInit = {}
): Promise<any> {
  const response = await fetch(url, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(init.headers || {}),
    },
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Firestore request failed (${response.status}): ${detail.slice(0, 300)}`);
  }
  if (response.status === 204) return {};
  return response.json();
}

async function verifyAdmin(request: Request, env: Env, token: string, requireRecentSignIn = true): Promise<string> {
  const authorization = request.headers.get("authorization") || "";
  const idToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!idToken) throw new Error("Sign in again to continue.");
  const verified = await jwtVerify(idToken, FIREBASE_JWKS, {
    audience: env.FIREBASE_PROJECT_ID,
    issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
  });
  const uid = String(verified.payload.user_id || verified.payload.sub || "");
  const authTime = Number(verified.payload.auth_time || 0);
  if (!uid || (requireRecentSignIn && (!authTime || Math.floor(Date.now() / 1000) - authTime > 300))) {
    throw new Error("Recent sign-in is required. Sign out and sign in again.");
  }
  const root = databaseRoot(env);
  let adminDocument: any;
  try {
    adminDocument = await firestore(token, `${root}/admins/${encodeURIComponent(uid)}`);
  } catch {
    throw new Error("This account is not an authorized Admin.");
  }
  const role = adminDocument.fields?.role?.stringValue;
  if (role !== "admin" && role !== "super_admin") {
    throw new Error("This account does not have an allowed Admin role.");
  }
  try {
    await firestore(token, `${root}/revokedUsers/${encodeURIComponent(uid)}`);
    throw new Error("This Admin account is revoked.");
  } catch (error) {
    if (error instanceof Error && error.message === "This Admin account is revoked.") throw error;
    // A 404 means no revocation record; other Firestore errors must not be ignored.
    const message = error instanceof Error ? error.message : "";
    if (!message.includes("(404)")) throw error;
  }
  return uid;
}

function validateStoreIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_STORES) {
    throw new Error(`Select between 1 and ${MAX_STORES} Stores.`);
  }
  const ids = value.map(v => String(v));
  if (ids.some(id => !/^[A-Za-z0-9_-]{1,128}$/.test(id))) throw new Error("Invalid Store ID.");
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate Store IDs are not allowed.");
  return ids;
}
async function getDocument(token: string, path: string): Promise<any | null> {
  try {
    return await firestore(token, path);
  } catch (error) {
    if (error instanceof Error && error.message.includes("(404)")) return null;
    throw error;
  }
}

function databaseRootFromPath(documentName: string): string {
  const match = documentName.match(/^(projects\/[^/]+\/databases\/[^/]+)\/documents\//);
  if (!match) throw new Error("Invalid Firestore document resource name.");
  return `${API}/${match[1]}/documents`;
}

function commitUrlFromDocumentName(documentName: string): string {
  return `${databaseRootFromPath(documentName)}:commit`;
}

async function listCollectionIds(token: string, documentName: string): Promise<string[]> {
  const ids: string[] = [];
  let pageToken = "";
  do {
    const url = `${API}/${documentName}:listCollectionIds?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const result = await firestore(token, url, { method: "POST", body: "{}" });
    ids.push(...(result.collectionIds || []));
    pageToken = result.nextPageToken || "";
  } while (pageToken);
  return ids;
}

async function listDocuments(token: string, collectionName: string): Promise<any[]> {
  const docs: any[] = [];
  let pageToken = "";
  do {
    const url = `${API}/${collectionName}?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const result = await firestore(token, url);
    docs.push(...(result.documents || []));
    pageToken = result.nextPageToken || "";
  } while (pageToken);
  return docs;
}

async function walkAndCount(token: string, documentName: string, counter: { count: number }): Promise<void> {
  for (const collectionId of await listCollectionIds(token, documentName)) {
    const collectionName = `${documentName}/${collectionId}`;
    for (const child of await listDocuments(token, collectionName)) {
      counter.count += 1;
      if (counter.count > MAX_DOCUMENTS) throw new Error("This Store has too many records for one reset operation.");
      await walkAndCount(token, child.name, counter);
    }
  }
}

async function deleteDocumentTree(token: string, documentName: string, counter: { count: number }): Promise<void> {
  for (const collectionId of await listCollectionIds(token, documentName)) {
    const collectionName = `${documentName}/${collectionId}`;
    const children = await listDocuments(token, collectionName);
    for (const child of children) await deleteDocumentTree(token, child.name, counter);
    for (let i = 0; i < children.length; i += 400) {
      const writes = children.slice(i, i + 400).map((child: any) => ({ delete: child.name }));
      await firestore(token, commitUrlFromDocumentName(documentName), {
        method: "POST",
        body: JSON.stringify({ writes }),
      });
      counter.count += writes.length;
    }
  }
}


async function writeRevocation(token: string, env: Env, storeId: string, adminUid: string): Promise<void> {
  const name = `projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents/revokedUsers/${storeId}`;
  await firestore(token, `${API}/projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents:commit`, {
    method: "POST",
    body: JSON.stringify({
      writes: [{
        update: {
          name,
          fields: {
            uid: { stringValue: storeId },
            reason: { stringValue: "deleted" },
            revokedBy: { stringValue: adminUid },
            revokedAt: { timestampValue: new Date().toISOString() },
          },
        },
      }],
    }),
  });
}


export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("origin") || "";
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": origin === env.ALLOWED_ORIGIN ? origin : "null",
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers": "Authorization, Content-Type",
          "vary": "Origin",
        },
      });
    }
    if (origin !== env.ALLOWED_ORIGIN) return json({ error: "Origin not allowed." }, 403, env.ALLOWED_ORIGIN);
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, env.ALLOWED_ORIGIN);
    try {
      const url = new URL(request.url);
      if (url.pathname !== "/preview" && url.pathname !== "/execute") {
        return json({ error: "Not found." }, 404, env.ALLOWED_ORIGIN);
      }
      const body = await request.json() as { storeIds?: unknown; confirmation?: string };
      const storeIds = validateStoreIds(body.storeIds);
      const accessToken = await serviceAccessToken(env);
      const adminUid = await verifyAdmin(request, env, accessToken, url.pathname === "/execute");
      const root = databaseRoot(env);
      const targets: StoreTarget[] = [];
      for (const storeId of storeIds) {
        const roots: string[] = [];
        for (const collectionId of ["stores", "archivedStores"]) {
          const docName = `projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents/${collectionId}/${storeId}`;
          const exists = await getDocument(accessToken, `${root}/${collectionId}/${storeId}`);
          const childCollections = await listCollectionIds(accessToken, docName);
          if (exists || childCollections.length > 0) roots.push(collectionId);
        }
        if (roots.length === 0) throw new Error(`Store ${storeId} was not found. Refresh the Store list.`);
        targets.push({ storeId, roots });
      }
      if (url.pathname === "/preview") {
        const counter = { count: 0 };
        for (const target of targets) for (const collectionId of target.roots) {
          const docName = `projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents/${collectionId}/${target.storeId}`;
          counter.count += 1;
          await walkAndCount(accessToken, docName, counter);
        }
        return json({ ok: true, adminUid, stores: targets, documentCount: counter.count, protected: ["catalog", "directSales", "admins", "revokedUsers (existing entries)", "Admin Stock"] }, 200, env.ALLOWED_ORIGIN);
      }
      if (body.confirmation !== CONFIRMATION) throw new Error("Confirmation phrase does not match.");
      // Complete a read-only preflight before writing any tombstone or deleting any record.
      const preflight = { count: 0 };
      for (const target of targets) for (const collectionId of target.roots) {
        const docName = `projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents/${collectionId}/${target.storeId}`;
        preflight.count += 1;
        if (preflight.count > MAX_DOCUMENTS) throw new Error("Selected Stores exceed the safe reset document limit.");
        await walkAndCount(accessToken, docName, preflight);
      }
      const lockName = `projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents/_adminOperations/storeResetLock`;
      try {
        await firestore(accessToken, `${API}/projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents:commit`, {
          method: "POST",
          body: JSON.stringify({
            writes: [{
              update: { name: lockName, fields: { adminUid: { stringValue: adminUid }, startedAt: { timestampValue: new Date().toISOString() } } },
              currentDocument: { exists: false },
            }],
          }),
        });
      } catch {
        throw new Error("Another Store reset is running, or a previous reset lock needs Admin review.");
      }
      const counter = { count: 0 };
      const completed: string[] = [];
      try {
        for (const target of targets) {
          // Revoke Store access before removing either active or archived data.
          await writeRevocation(accessToken, env, target.storeId, adminUid);
          // Always inspect both roots again: a disabled Store may be moving to Archive
          // while the reset is starting.
          for (const collectionId of ["stores", "archivedStores"]) {
            const docName = `projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents/${collectionId}/${target.storeId}`;
            const rootUrl = `${root}/${collectionId}/${target.storeId}`;
            const rootDocument = await getDocument(accessToken, rootUrl);
            let childCollections: string[] = [];
            try {
              childCollections = await listCollectionIds(accessToken, docName);
            } catch (error) {
              if (!(error instanceof Error && error.message.includes("(404)"))) throw error;
            }
            if (!rootDocument && childCollections.length === 0) continue;
            await deleteDocumentTree(accessToken, docName, counter);
            await firestore(accessToken, rootUrl, { method: "DELETE" }).catch(error => {
              if (!(error instanceof Error && error.message.includes("(404)"))) throw error;
            });
            if (rootDocument) counter.count += 1;
          }
          completed.push(target.storeId);
        }
        const auditName = `projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents/adminAuditLogs/store-reset-${crypto.randomUUID()}`;
        await firestore(accessToken, `${API}/projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents:commit`, {
          method: "POST",
          body: JSON.stringify({
            writes: [{
              update: {
                name: auditName,
                fields: {
                  action: { stringValue: "store_data_reset" },
                  adminUid: { stringValue: adminUid },
                  storeIds: { arrayValue: { values: completed.map(storeId => ({ stringValue: storeId })) } },
                  deletedDocumentCount: { integerValue: String(counter.count) },
                  createdAt: { timestampValue: new Date().toISOString() },
                },
              },
            }],
          }),
        });
        return json({ ok: true, completed, deletedDocumentCount: counter.count, preserved: ["catalog", "directSales", "admins", "Admin Stock"], retained: ["revokedUsers tombstones", "adminAuditLogs record"] }, 200, env.ALLOWED_ORIGIN);
      } finally {
        await firestore(accessToken, `${API}/projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIRESTORE_DATABASE_ID}/documents/_adminOperations/storeResetLock`, { method: "DELETE" }).catch(() => undefined);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Request failed.";
      const status = /Sign in|authorized Admin|revoked|Recent sign-in/.test(message) ? 403 : 400;
      return json({ error: message }, status, env.ALLOWED_ORIGIN);
    }
  },
};
