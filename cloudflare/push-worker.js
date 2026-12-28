const PROJECT_ID = "upheld-glyph-lpz3c";
const DATABASE_ID = "ai-studio-gypcraftstoreown-bd425aeb-22d5-4437-8091-a384a542951b";
const FIRESTORE_ROOT =
  "https://firestore.googleapis.com/v1/projects/" +
  PROJECT_ID +
  "/databases/" +
  DATABASE_ID +
  "/documents";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

let oauthCache = null;

function json(data, status = 200, origin = "*") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "Authorization, Content-Type",
      vary: "Origin",
    },
  });
}

function decodeJwt(token) {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "=")));
  } catch {
    throw new Error("Invalid Firebase sign-in token.");
  }
}

function field(document, name) {
  const value = document?.fields?.[name];
  if (!value) return null;
  if ("stringValue" in value) return value.stringValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("booleanValue" in value) return value.booleanValue;
  return null;
}

function validId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

async function firestoreGet(path, token) {
  const url =
    FIRESTORE_ROOT + "/" + path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error("Firebase access check failed (" + response.status + ").");
  }
  return response.json();
}

async function authContext(request) {
  const header = request.headers.get("authorization") || "";
  if (!header.startsWith("Bearer ")) throw new Error("Sign-in required.");

  const token = header.slice(7);
  const claims = decodeJwt(token);
  if (
    claims.aud !== PROJECT_ID ||
    claims.iss !== "https://securetoken.google.com/" + PROJECT_ID ||
    typeof claims.sub !== "string" ||
    !claims.sub ||
    Number(claims.exp || 0) <= Math.floor(Date.now() / 1000)
  ) {
    throw new Error("Invalid or expired Firebase sign-in token.");
  }
  return { token, uid: claims.sub };
}

async function requireAdmin(context) {
  const document = await firestoreGet("admins/" + context.uid, context.token);
  if (!document) throw new Error("Admin access required.");
}

async function requireStore(context) {
  const document = await firestoreGet("stores/" + context.uid, context.token);
  if (
    !document ||
    field(document, "storeId") !== context.uid ||
    field(document, "ownerUid") !== context.uid ||
    field(document, "accountStatus") === "disabled"
  ) {
    throw new Error("Active store account required.");
  }
  return document;
}

function base64Url(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index++) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function getFcmAccessToken(env) {
  if (oauthCache && oauthCache.expiresAt > Date.now() + 60000) {
    return oauthCache.token;
  }
  if (!env.FCM_SERVICE_ACCOUNT) {
    throw new Error("Push sender is not configured yet.");
  }

  const serviceAccount = JSON.parse(env.FCM_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(
    new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" }))
  );
  const payload = base64Url(
    new TextEncoder().encode(
      JSON.stringify({
        iss: serviceAccount.client_email,
        scope: FCM_SCOPE,
        aud: "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600,
      })
    )
  );

  const unsigned = header + "." + payload;
  const pem = String(serviceAccount.private_key || "").replace(/\\n/g, "\n");
  const rawKey = Uint8Array.from(
    atob(pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "")),
    (character) => character.charCodeAt(0)
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    rawKey,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      key,
      new TextEncoder().encode(unsigned)
    )
  );

  const form = new URLSearchParams();
  form.set("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer");
  form.set("assertion", unsigned + "." + base64Url(signature));

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form,
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) {
    throw new Error("Could not authenticate with Firebase Cloud Messaging.");
  }

  oauthCache = {
    token: data.access_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
  };
  return oauthCache.token;
}

async function sendFcm(env, token, title, body, tag, link) {
  const accessToken = await getFcmAccessToken(env);
  const notification = {
    title: String(title).slice(0, 100),
    body: String(body).slice(0, 300),
    tag: String(tag || "gypcraft-update").slice(0, 100),
  };
  const message = {
    token,
    notification: {
      title: notification.title,
      body: notification.body,
    },
    webpush: {
      notification,
      ...(link ? { fcmOptions: { link } } : {}),
    },
  };

  const response = await fetch(
    "https://fcm.googleapis.com/v1/projects/" + PROJECT_ID + "/messages:send",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + accessToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ message }),
    }
  );
  const result = await response.json();
  if (!response.ok) {
    throw new Error(
      "FCM send failed (" + response.status + "): " +
        JSON.stringify(result).slice(0, 350)
    );
  }
  return result;
}

async function sendToAdmins(env, title, body, tag) {
  let cursor;
  const tokens = [];
  do {
    const page = await env.ADMIN_PUSH_TOKENS.list({
      prefix: "admin:",
      cursor,
      limit: 100,
    });
    for (const item of page.keys || []) {
      const token = await env.ADMIN_PUSH_TOKENS.get(item.name);
      if (token) tokens.push(token);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  const uniqueTokens = Array.from(new Set(tokens));
  const results = await Promise.allSettled(
    uniqueTokens.map((token) =>
      sendFcm(env, token, title, body, tag, env.ADMIN_APP_URL)
    )
  );
  return results.filter((result) => result.status === "fulfilled").length;
}

async function handle(request, env) {
  const url = new URL(request.url);
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const context = await authContext(request);
  const data = await request.json();

  if (url.pathname === "/admin/register") {
    await requireAdmin(context);
    if (
      typeof data.fcmToken !== "string" ||
      data.fcmToken.length < 50 ||
      data.fcmToken.length > 5000
    ) {
      throw new Error("Invalid notification token.");
    }

    const digest = new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(data.fcmToken)
      )
    );
    const hash = Array.from(digest)
      .map((value) => value.toString(16).padStart(2, "0"))
      .join("");
    await env.ADMIN_PUSH_TOKENS.put(
      "admin:" + context.uid + ":" + hash,
      data.fcmToken,
      { expirationTtl: 7776000 }
    );
    return json({ ok: true, registered: true });
  }

  if (url.pathname === "/admin/send-store") {
    await requireAdmin(context);
    if (!validId(data.storeId) || !validId(data.notificationId)) {
      throw new Error("Invalid store or notification reference.");
    }

    const [store, notification] = await Promise.all([
      firestoreGet("stores/" + data.storeId, context.token),
      firestoreGet(
        "stores/" + data.storeId + "/notifications/" + data.notificationId,
        context.token
      ),
    ]);
    if (
      !store ||
      !notification ||
      field(notification, "storeId") !== data.storeId
    ) {
      throw new Error("Notification record not found.");
    }

    const token = field(store, "fcmToken");
    if (!token) {
      return json({ ok: true, delivered: false, reason: "No registered store device." });
    }

    const dedupeKey =
      "sent:store:" + data.storeId + ":" + data.notificationId;
    if (await env.ADMIN_PUSH_TOKENS.get(dedupeKey)) {
      return json({ ok: true, duplicate: true });
    }

    await sendFcm(
      env,
      token,
      field(notification, "title") || "GypCraft Update",
      field(notification, "body") || "You have a new update.",
      data.notificationId,
      env.STORE_APP_URL
    );
    await env.ADMIN_PUSH_TOKENS.put(dedupeKey, "1", {
      expirationTtl: 2592000,
    });
    return json({ ok: true, delivered: true });
  }

  if (url.pathname === "/owner/notify-admin") {
    const store = await requireStore(context);
    const eventType = data.eventType;
    const eventId = data.eventId;

    if (!["registration", "correction", "restock", "sale"].includes(eventType)) {
      throw new Error("Unsupported owner event.");
    }

    const storeName = String(field(store, "storeName") || "A store");
    let body = storeName;

    if (eventType === "registration") {
      if (eventId !== context.uid) throw new Error("Invalid registration event.");
      body = storeName + " registered and is waiting for review.";
    } else if (eventType === "sale") {
      if (!validId(eventId)) throw new Error("Invalid event reference.");
      const event = await firestoreGet(
        "stores/" + context.uid + "/transactions/" + eventId,
        context.token
      );
      if (
        !event ||
        field(event, "storeId") !== context.uid ||
        field(event, "type") !== "sale" ||
        field(event, "createdBy") !== context.uid
      ) {
        throw new Error("Store sale event not found.");
      }
      const productName = String(field(event, "productName") || "Product");
      const qty = field(event, "quantity");
      const total = field(event, "totalAmount");
      const parts = [storeName, productName];
      if (typeof qty === "number" && qty > 0) parts.push("x" + qty);
      if (typeof total === "number" && total >= 0) parts.push("৳" + total);
      body = parts.join(" · ");
    } else {
      if (!validId(eventId)) throw new Error("Invalid event reference.");
      const collectionName =
        eventType === "correction" ? "correctionRequests" : "restockOrders";
      const event = await firestoreGet(
        "stores/" + context.uid + "/" + collectionName + "/" + eventId,
        context.token
      );
      if (!event || field(event, "storeId") !== context.uid) {
        throw new Error("Store event not found.");
      }
      if (
        eventType === "correction" &&
        field(event, "status") !== "pending"
      ) {
        throw new Error("Correction request is not pending.");
      }
      if (eventType === "correction") {
        const txType = String(field(event, "transactionType") || "transaction");
        const reason = String(field(event, "reason") || "").trim().slice(0, 120);
        body = reason
          ? storeName + " · " + txType + " · " + reason
          : storeName + " requested a " + txType + " correction.";
      } else {
        const productName = String(field(event, "productName") || "Product");
        const qty = field(event, "requestedQty") ?? field(event, "quantity");
        body = typeof qty === "number" && qty > 0
          ? storeName + " · " + productName + " x" + qty
          : storeName + " · " + productName;
      }
    }

    const dedupeKey =
      "sent:owner:" + context.uid + ":" + eventType + ":" + eventId;
    if (await env.ADMIN_PUSH_TOKENS.get(dedupeKey)) {
      return json({ ok: true, duplicate: true });
    }

    const title =
      eventType === "registration"
        ? "New Store Registration"
        : eventType === "correction"
          ? "New Correction Request"
          : eventType === "sale"
            ? "New Store Sale"
            : "New Restock Order";
    const delivered = await sendToAdmins(
      env,
      title,
      body,
      eventType + "-" + eventId
    );
    if (delivered > 0) {
      if (eventType === "registration") {
        await env.ADMIN_PUSH_TOKENS.put(dedupeKey, "1");
      } else {
        await env.ADMIN_PUSH_TOKENS.put(dedupeKey, "1", {
          expirationTtl: 2592000,
        });
      }
    }
    return json({ ok: true, delivered });
  }

  return json({ error: "Unknown endpoint." }, 404);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("origin") || "*";
    if (request.method === "OPTIONS") return json({ ok: true }, 200, origin);
    try {
      return await handle(request, env);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Push request failed.";
      const status =
        /sign-in|required|token|access|admin|store account|not found|invalid|pending/i.test(
          message
        )
          ? 403
          : 500;
      return json({ error: message }, status, origin);
    }
  },
};
