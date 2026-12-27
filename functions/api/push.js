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

const JOBS_SUBS_KEY = "jobs_push_subs_v1";
const JOBS_LATEST_KEY = "jobs_latest_alert_v1";

export async function onRequestGet(context) {
  try {
    const kv = context.env?.READER_STATE;
    const url = new URL(context.request.url);
    if (url.searchParams.get("latest") === "1") {
      const latest = kv ? await kv.get(JOBS_LATEST_KEY, "json") : null;
      return jsonResponse({ latest: latest || null });
    }
    const vapid = await getOrCreateVapidKeys(kv);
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

  const kv = context.env?.READER_STATE;
  const action = String(payload?.action || "").trim();

  if (action === "subscribe_jobs" || action === "unsubscribe_jobs") {
    const endpoint = String(payload?.subscription?.endpoint || "").trim();
    if (!endpoint.startsWith("https://")) {
      return jsonResponse({ error: "Missing valid push subscription endpoint." }, 400);
    }
    if (!kv) {
      return jsonResponse({ error: "READER_STATE KV binding is not configured." }, 503);
    }
    const existing = (await kv.get(JOBS_SUBS_KEY, "json")) || [];
    const list = Array.isArray(existing) ? existing : [];
    const next = action === "subscribe_jobs"
      ? [...new Set([...list, endpoint])].slice(-20)
      : list.filter((e) => e !== endpoint);
    await kv.put(JOBS_SUBS_KEY, JSON.stringify(next));
    return jsonResponse({ ok: true, subscribed: action === "subscribe_jobs", count: next.length });
  }

  if (action === "notify_job") {
    const expectedSecret = context.env?.PUSH_NOTIFY_SECRET || "";
    if (expectedSecret && payload?.secret !== expectedSecret) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    if (!kv) {
      return jsonResponse({ error: "READER_STATE KV binding is not configured." }, 503);
    }
    const alert = {
      title: String(payload?.title || "New Job Match").slice(0, 120),
      body: String(payload?.body || "Tap to view matching jobs and tailor your CV.").slice(0, 200),
      url: String(payload?.url || "/jobs.html"),
      at: new Date().toISOString(),
    };
    await kv.put(JOBS_LATEST_KEY, JSON.stringify(alert));
    const subs = (await kv.get(JOBS_SUBS_KEY, "json")) || [];
    const vapid = await getOrCreateVapidKeys(kv);
    let sent = 0;
    const alive = [];
    for (const ep of Array.isArray(subs) ? subs : []) {
      const res = await sendWebPush(ep, vapid).catch(() => ({ ok: false, status: 500 }));
      if (res.ok) {
        sent += 1;
        alive.push(ep);
      } else if (res.status !== 404 && res.status !== 410) {
        alive.push(ep);
      }
    }
    if (alive.length !== subs.length) {
      await kv.put(JOBS_SUBS_KEY, JSON.stringify(alive));
    }
    return jsonResponse({ ok: true, sent });
  }

  const endpoint = String(payload?.subscription?.endpoint || "").trim();
  if (!endpoint.startsWith("https://")) {
    return jsonResponse({ error: "Missing valid push subscription endpoint." }, 400);
  }

  const delaySeconds = Math.max(0, Math.min(25, Number(payload?.delaySeconds ?? 10)));

  try {
    const vapid = await getOrCreateVapidKeys(kv);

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
