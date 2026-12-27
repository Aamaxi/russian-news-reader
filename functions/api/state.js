const TTL_SECONDS = 60 * 60 * 24 * 90; // 90 days

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function hashSyncKey(rawKey) {
  const bytes = new TextEncoder().encode(rawKey);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `sync:${hex}`;
}

function getRawSyncKey(request) {
  return (request.headers.get("X-Sync-Key") || "").trim();
}

export async function onRequestGet(context) {
  const kv = context.env?.READER_STATE;
  if (!kv) {
    return jsonResponse(
      { error: "Cloudflare KV namespace READER_STATE is not configured yet." },
      503
    );
  }

  const rawKey = getRawSyncKey(context.request);
  if (rawKey.length < 3) {
    return jsonResponse({ error: "Sync code must be at least 3 characters." }, 400);
  }

  const kvKey = await hashSyncKey(rawKey);
  const saved = await kv.get(kvKey, "json");
  return jsonResponse({
    readMap: saved?.readMap && typeof saved.readMap === "object" ? saved.readMap : {},
    seenMap: saved?.seenMap && typeof saved.seenMap === "object" ? saved.seenMap : {},
    cards: saved?.cards && typeof saved.cards === "object" ? saved.cards : {},
    dailyStats: saved?.dailyStats && typeof saved.dailyStats === "object" ? saved.dailyStats : {},
    tutor: saved?.tutor && typeof saved.tutor === "object" ? saved.tutor : null,
    study: saved?.study && typeof saved.study === "object" ? saved.study : null,
    jobs: saved?.jobs && typeof saved.jobs === "object" ? saved.jobs : null,
    updatedAt: saved?.updatedAt || null,
  });
}

export async function onRequestPost(context) {
  const kv = context.env?.READER_STATE;
  if (!kv) {
    return jsonResponse(
      { error: "Cloudflare KV namespace READER_STATE is not configured yet." },
      503
    );
  }

  const rawKey = getRawSyncKey(context.request);
  if (rawKey.length < 3) {
    return jsonResponse({ error: "Sync code must be at least 3 characters." }, 400);
  }

  let body;
  try {
    body = await context.request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const kvKey = await hashSyncKey(rawKey);
  const existing = (await kv.get(kvKey, "json")) || {};

  let record;
  if (body?.jobsOnly) {
    record = {
      readMap: existing.readMap && typeof existing.readMap === "object" ? existing.readMap : {},
      seenMap: existing.seenMap && typeof existing.seenMap === "object" ? existing.seenMap : {},
      cards: existing.cards && typeof existing.cards === "object" ? existing.cards : {},
      dailyStats: existing.dailyStats && typeof existing.dailyStats === "object" ? existing.dailyStats : {},
      tutor: existing.tutor && typeof existing.tutor === "object" ? existing.tutor : null,
      study: existing.study && typeof existing.study === "object" ? existing.study : null,
      jobs: body?.jobs && typeof body.jobs === "object" ? body.jobs : null,
      updatedAt: new Date().toISOString(),
    };
  } else {
    const readMap = body?.readMap && typeof body.readMap === "object" ? body.readMap : {};
    const seenMap = body?.seenMap && typeof body.seenMap === "object" ? body.seenMap : {};
    const cards = body?.cards && typeof body.cards === "object" ? body.cards : {};
    const dailyStats = body?.dailyStats && typeof body.dailyStats === "object" ? body.dailyStats : {};
    const tutor = body?.tutor && typeof body.tutor === "object" ? body.tutor : null;
    const study = body?.study && typeof body.study === "object" ? body.study : null;
    const jobs = body?.jobs !== undefined
      ? (body.jobs && typeof body.jobs === "object" ? body.jobs : null)
      : (existing.jobs && typeof existing.jobs === "object" ? existing.jobs : null);

    record = {
      readMap,
      seenMap,
      cards,
      dailyStats,
      tutor,
      study,
      jobs,
      updatedAt: new Date().toISOString(),
    };
  }

  await kv.put(kvKey, JSON.stringify(record), { expirationTtl: TTL_SECONDS });

  return jsonResponse({ ok: true, updatedAt: record.updatedAt });
}
