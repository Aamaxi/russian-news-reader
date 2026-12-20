const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
];

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function onRequestPost(context) {
  const apiKey = context.env?.GEMINI_API_KEY;
  if (!apiKey) {
    return jsonResponse(
      { error: "GEMINI_API_KEY is not configured in Cloudflare environment variables." },
      500
    );
  }

  let payload;
  try {
    payload = await context.request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON request body." }, 400);
  }

  const word = typeof payload?.word === "string" ? payload.word.trim() : "";
  const sentence = typeof payload?.sentence === "string" ? payload.sentence.trim() : "";

  if (!word) {
    return jsonResponse({ error: "Missing required field: word." }, 400);
  }

  const primaryModel = context.env?.GEMINI_MODEL || DEFAULT_MODEL;
  const models = [...new Set([primaryModel, ...FALLBACK_MODELS])];

  const prompt = [
    "You are a concise Russian-to-English dictionary assistant for news readers.",
    `Target word: "${word}"`,
    sentence ? `Sentence context: "${sentence}"` : "",
    "Return ONLY valid JSON with exactly these five string keys:",
    '- "translation": concise contextual English translation of the target word as used here',
    '- "base_form": base dictionary form in Russian (nominative singular for nouns/adjectives, infinitive for verbs; or the word itself if a proper name/loanword)',
    '- "stressed": the target word in Russian with a Unicode combining acute accent (U+0301) on the stressed vowel (e.g. "дефици́том")',
    '- "grammar": brief grammar note (e.g., case/number/gender for nouns/adjectives, tense/aspect/person for verbs, or "proper noun")',
    '- "aspect_pair": if the word is a Russian verb, its imperfective/perfective pair (e.g. "сталкиваться / столкнуться"); otherwise ""',
  ]
    .filter(Boolean)
    .join("\n");

  let lastError = "Gemini API unavailable.";
  for (const model of models) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent`;

    let upstream;
    try {
      upstream = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            maxOutputTokens: 512,
            thinkingConfig: {
              thinkingLevel: "LOW",
            },
          },
        }),
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      lastError = `Request to ${model} timed out or failed: ${err.message}`;
      continue;
    }

    if (!upstream.ok) {
      const errText = await upstream.text();
      lastError = `Gemini API (${model}) returned ${upstream.status}.`;
      if ([404, 429, 503].includes(upstream.status)) {
        continue;
      }
      return jsonResponse({ error: lastError, detail: errText.slice(0, 300) }, 502);
    }

    const data = await upstream.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      lastError = `Gemini (${model}) returned an empty response.`;
      continue;
    }

    try {
      const parsed = JSON.parse(rawText);
      return jsonResponse({
        translation: String(parsed.translation || "").trim(),
        base_form: String(parsed.base_form || "").trim(),
        stressed: String(parsed.stressed || "").trim(),
        grammar: String(parsed.grammar || "").trim(),
        aspect_pair: String(parsed.aspect_pair || "").trim(),
      });
    } catch {
      lastError = `Gemini (${model}) returned invalid JSON.`;
      continue;
    }
  }

  return jsonResponse({ error: lastError }, 502);
}
