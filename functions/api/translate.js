const DEFAULT_MODEL = "gemini-2.5-flash";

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
      { error: "GEMINI_API_KEY is not configured in Cloudflare Pages environment variables." },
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

  const model = context.env?.GEMINI_MODEL || DEFAULT_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const prompt = [
    "You are a concise Russian-to-English dictionary assistant for news readers.",
    `Target word: "${word}"`,
    sentence ? `Sentence context: "${sentence}"` : "",
    "Return ONLY valid JSON with exactly these three string keys:",
    '- "translation": concise contextual English translation of the target word as used here',
    '- "base_form": base dictionary form in Russian (nominative singular for nouns/adjectives, infinitive for verbs)',
    '- "grammar": brief grammar note (e.g., case/number/gender for nouns/adjectives, or tense/aspect/person for verbs)',
  ]
    .filter(Boolean)
    .join("\n");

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
          temperature: 0.1,
          maxOutputTokens: 256,
        },
      }),
    });
  } catch (err) {
    return jsonResponse({ error: `Failed to reach Gemini API: ${err.message}` }, 502);
  }

  if (!upstream.ok) {
    const errText = await upstream.text();
    return jsonResponse(
      { error: `Gemini API returned ${upstream.status}.`, detail: errText.slice(0, 300) },
      502
    );
  }

  const data = await upstream.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    return jsonResponse({ error: "Gemini returned an empty response." }, 502);
  }

  try {
    const parsed = JSON.parse(rawText);
    return jsonResponse({
      translation: String(parsed.translation || "").trim(),
      base_form: String(parsed.base_form || "").trim(),
      grammar: String(parsed.grammar || "").trim(),
    });
  } catch {
    return jsonResponse({ error: "Gemini returned invalid JSON." }, 502);
  }
}
