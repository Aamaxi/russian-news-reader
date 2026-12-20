const VAPID_KV_KEY = "vapid_keys_v1";
const VAPID_SUBJECT = "mailto:reader@chitalka.app";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function textToBase64Url(text) {
  return bytesToBase64Url(new TextEncoder().encode(text));
}

async function getOrCreateVapidKeys(kv) {
  if (!kv) {
    throw new Error("READER_STATE KV binding is not configured.");
  }

  const existing = await kv.get(VAPID_KV_KEY, "json");
  if (existing?.publicKey && existing?.privateJwk) {
    return existing;
  }

  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const rawPublic = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
  const privateJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
  const record = {
    publicKey: bytesToBase64Url(rawPublic),
    privateJwk,
  };
  await kv.put(VAPID_KV_KEY, JSON.stringify(record));
  return record;
}

async function buildVapidAuthHeader(endpoint, vapid) {
  const origin = new URL(endpoint).origin;
  const headerB64 = textToBase64Url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const payloadB64 = textToBase64Url(
    JSON.stringify({
      aud: origin,
      exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
      sub: VAPID_SUBJECT,
    })
  );
  const signingInput = `${headerB64}.${payloadB64}`;

  const privateKey = await crypto.subtle.importKey(
    "jwk",
    vapid.privateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const sigBuffer = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    new TextEncoder().encode(signingInput)
  );
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuffer));
  return `vapid t=${signingInput}.${sigB64}, k=${vapid.publicKey}`;
}

async function sendWebPush(endpoint, vapid) {
  const authHeader = await buildVapidAuthHeader(endpoint, vapid);
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: authHeader,
      TTL: "60",
      Urgency: "high",
      "Content-Length": "0",
    },
  });
  return { ok: resp.ok, status: resp.status, text: await resp.text().catch(() => "") };
}

export async function onRequestGet(context) {
  try {
    const vapid = await getOrCreateVapidKeys(context.env?.READER_STATE);
    return jsonResponse({ publicKey: vapid.publicKey });
  } catch (err) {
    return jsonResponse({ error: err.message || "Could not initialize Web Push keys." }, 500);
  }
}

export async function onRequestPost(context) {
  let payload;
  try {
    payload = await context.request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const endpoint = String(payload?.subscription?.endpoint || "").trim();
  if (!endpoint.startsWith("https://")) {
    return jsonResponse({ error: "Missing valid push subscription endpoint." }, 400);
  }

  const delaySeconds = Math.max(0, Math.min(25, Number(payload?.delaySeconds ?? 10)));

  try {
    const vapid = await getOrCreateVapidKeys(context.env?.READER_STATE);

    const runPush = async () => {
      if (delaySeconds > 0) {
        await new Promise((resolve) => setTimeout(resolve, delaySeconds * 1000));
      }
      return sendWebPush(endpoint, vapid);
    };

    if (delaySeconds > 0 && typeof context.waitUntil === "function") {
      context.waitUntil(runPush());
      return jsonResponse({ ok: true, scheduledIn: delaySeconds });
    }

    const result = await runPush();
    if (!result.ok) {
      return jsonResponse(
        { error: `Push service returned HTTP ${result.status}: ${result.text.slice(0, 140)}` },
        502
      );
    }
    return jsonResponse({ ok: true, status: result.status });
  } catch (err) {
    return jsonResponse({ error: err.message || "Failed to send Web Push." }, 500);
  }
}
