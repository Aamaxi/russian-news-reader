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

async function callGeminiJson(apiKey, preferredModel, prompt, maxOutputTokens = 3072) {
  const models = [...new Set([preferredModel || DEFAULT_MODEL, ...FALLBACK_MODELS])];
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
            maxOutputTokens,
            thinkingConfig: { thinkingLevel: "LOW" },
          },
        }),
        signal: AbortSignal.timeout(22000),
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
      throw new Error(`${lastError} ${errText.slice(0, 200)}`);
    }

    const data = await upstream.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      lastError = `Gemini (${model}) returned an empty response.`;
      continue;
    }

    try {
      return JSON.parse(rawText);
    } catch {
      lastError = `Gemini (${model}) returned invalid JSON.`;
      continue;
    }
  }

  throw new Error(lastError);
}

function buildExamPrompt(payload) {
  const level = payload.currentLevel || "unknown (placement test)";
  const weakAreas = Array.isArray(payload.weakAreas) && payload.weakAreas.length
    ? payload.weakAreas.join(", ")
    : "general diagnostic across A1 to C1";
  const savedWords = Array.isArray(payload.savedWords) && payload.savedWords.length
    ? payload.savedWords.slice(0, 12).join(", ")
    : "";
  const isReexam = Boolean(payload.isReexam);

  return [
    "You are an experienced Russian language tutor creating a concise CEFR diagnostic exam.",
    `Exam type: ${isReexam ? "Monthly Progress Re-Exam" : "CEFR Placement Exam"}`,
    `Student current level: ${level}`,
    `Focus / weak areas: ${weakAreas}`,
    savedWords ? `Some words the student recently saved: ${savedWords}` : "",
    "",
    "Create exactly 10 questions progressing from easier to harder (covering A1 through C1 if placement, or centered around the student's current & target level if re-exam):",
    "- 6 questions of type \"mcq\" (4 options each: cases/prepositions, verb aspect, news vocabulary in context, and 1 short 2-sentence Russian reading comprehension question)",
    "- 2 questions of type \"fill\" (give a Russian sentence with ___ and the dictionary base form in parentheses; student types the inflected Russian word)",
    "- 2 questions of type \"write\" (short 1-2 sentence Russian production: e.g. translate a short English news-style sentence into Russian, or answer a short question in Russian)",
    "",
    "Return ONLY valid JSON with this exact schema:",
    "{",
    '  "title": "Russian CEFR Placement Exam",',
    '  "instructions": "Answer what you can; leave blank or guess if unsure so your level estimate is accurate.",',
    '  "questions": [',
    "    {",
    '      "id": "q1",',
    '      "type": "mcq" | "fill" | "write",',
    '      "level": "A2",',
    '      "skill": "Instrumental case" | "Verb aspect" | "Reading" | "Writing" | "Vocabulary",',
    '      "prompt": "Question text in English/Russian",',
    '      "options": ["option A", "option B", "option C", "option D"] // required for mcq, omit or [] for fill/write',
    "    }",
    "  ]",
    "}",
  ]
    .filter(Boolean)
    .join("\n");
}

function formatAvailableArticles(articles) {
  if (!Array.isArray(articles) || !articles.length) return "";
  return articles
    .slice(0, 12)
    .map((a, i) => `${i + 1}. [${a.category || "news"} | ${a.paragraphs || 3} paragraphs] ${a.title} (url: ${a.url || ""})`)
    .join("\n");
}

function buildGradeExamPrompt(payload) {
  const questions = Array.isArray(payload.questions) ? payload.questions : [];
  const answers = payload.answers && typeof payload.answers === "object" ? payload.answers : {};
  const previousExam = payload.previousExam || null;
  const pace = payload.pace === "lighter" ? "lighter (10-15 min/day)" : "normal (20-30 min/day)";
  const articlesBlock = formatAvailableArticles(payload.availableArticles);

  const qaBlock = questions
    .map((q) => {
      const ans = String(answers[q.id] ?? "").trim() || "(no answer)";
      const opts = Array.isArray(q.options) && q.options.length ? ` | Options: ${q.options.join(" / ")}` : "";
      return `[${q.id} | ${q.type} | ${q.level || ""} | ${q.skill || ""}] ${q.prompt}${opts}\nStudent answer: ${ans}`;
    })
    .join("\n\n");

  const prevBlock = previousExam
    ? `Previous exam (${previousExam.date}): CEFR ${previousExam.cefr_level}, score ${previousExam.score}/${previousExam.max_score}, weak areas: ${(previousExam.weak_areas || []).join(", ")}.`
    : "This is the student's first placement exam (no previous exam).";

  return [
    "You are a warm, sharp Russian language tutor grading the student's CEFR exam and designing Week 1 of their study plan.",
    prevBlock,
    "Student context: University student who studies ~4 hours/day on average (some days less, some days more). Keep Russian study sustainable alongside that.",
    `Preferred daily Russian pace: ${pace}`,
    articlesBlock ? `\nCurrent articles available in the reader right now:\n${articlesBlock}` : "",
    "",
    "EXAM QUESTIONS & STUDENT ANSWERS:",
    qaBlock,
    "",
    "Grade every question fairly (for 'write' and 'fill', accept minor punctuation/capitalization differences and award credit for clear, mostly accurate Russian). Estimate their realistic CEFR level (e.g. A1, A2, A2+, B1.1, B1.2, B2.1, B2.2, C1) and realistic next target level.",
    "Then generate a 7-day weekly study plan (days 1 to 7) with 2-3 short, concrete tasks per day using task types:",
    '- "read": reading a Russian article in this news reader. IMPORTANT: This reader ONLY contains AI/Tech news ("ai"), World & US news ("world"), and Swedish news ("sweden"). NEVER invent fake categories like culture, business, or sports! For every "read" task, ALWAYS set "sourcePref" ("ai", "sweden", or "any") and "targetWords" (integer 3-5, how many unfamiliar Russian words to tap & save to flashcards), and mention that exact word goal in "label". If a specific current article above fits Day 1 or Day 2 well, you may also set "articleUrl" to its exact url.',
    '- "cards": reviewing flashcards in the Cards tab.',
    '- "drill": a 5-question grammar mini-drill on a specific weak topic — include a concise "topic" string.',
    "",
    "Return ONLY valid JSON with this exact schema:",
    "{",
    '  "score": 7,',
    '  "max_score": 10,',
    '  "cefr_level": "B1.1",',
    '  "target_level": "B1.2",',
    '  "summary": "2-3 sentence encouraging tutor assessment in English.",',
    '  "improved": ["List of 2-3 strengths or improvements compared to previous exam"],',
    '  "weak_areas": ["Top 3 concrete grammar/vocab topics to focus on"],',
    '  "feedback": [',
    '    {"id": "q1", "correct": true, "explanation": "Brief explanation + correct answer if wrong"}',
    "  ],",
    '  "weekly_plan": [',
    "    {",
    '      "day": 1,',
    '      "title": "Day 1",',
    '      "focus": "Instrumental case & AI news reading",',
    '      "tasks": [',
    '        {"id": "w1-d1-t1", "type": "read", "sourcePref": "ai", "targetWords": 4, "label": "Read an AI news article and save 4 unfamiliar words"},',
    '        {"id": "w1-d1-t2", "type": "cards", "label": "Review 10 flashcards in the Cards tab"},',
    '        {"id": "w1-d1-t3", "type": "drill", "label": "5-question Instrumental case drill", "topic": "Instrumental case after prepositions"}',
    "      ]",
    "    }",
    "  ]",
    "}",
  ].join("\n");
}

function buildPlanPrompt(payload) {
  const tutor = payload.tutorState || {};
  const pace = payload.pace === "lighter" ? "lighter (1-2 tiny tasks/day, ~10-15 min)" : "normal (2-3 tasks/day, ~20-30 min)";
  const weekNum = Number(tutor.weeklyPlan?.weekNumber || 1) + (payload.isNextWeek ? 1 : 0);
  const completedCount = Object.keys(tutor.completedTasks || {}).length;
  const articlesBlock = formatAvailableArticles(payload.availableArticles);

  return [
    "You are a Russian language tutor creating a fresh 7-day study plan for your student.",
    "Student context: University student who studies ~4 hours/day on average (some days less, some days more).",
    `Current CEFR level: ${tutor.cefrLevel || "B1.1"} -> Target: ${tutor.targetLevel || "B1.2"}`,
    `Weak areas: ${(tutor.weakAreas || ["Russian cases", "Verb aspect"]).join(", ")}`,
    `Week number: ${weekNum}`,
    `Tasks completed in previous week: ${completedCount}`,
    `Requested pace: ${pace}`,
    articlesBlock ? `\nCurrent articles available in the reader right now:\n${articlesBlock}` : "",
    "",
    "Generate a fresh, varied 7-day study plan (days 1 to 7) tailored to their weak areas and pace. Use task types \"read\", \"cards\", and \"drill\" (include \"topic\" for every \"drill\" task).",
    'IMPORTANT for "read" tasks: This reader ONLY contains AI/Tech news ("ai"), World & US news ("world"), and Swedish news ("sweden") — NEVER mention culture, business, or sports! Always include "sourcePref" ("ai", "sweden", or "any") and "targetWords" (integer 3-5 unfamiliar words to tap & save) on every "read" task, and state the word goal clearly in "label". Optionally include "articleUrl" from the list above for Day 1 or Day 2.',
    `Use unique task ids prefixed with "w${weekNum}-d<day>-t<num>".`,
    "",
    "Return ONLY valid JSON:",
    "{",
    `  "weekNumber": ${weekNum},`,
    '  "note": "1-sentence tutor note for this week",',
    '  "days": [',
    "    {",
    '      "day": 1,',
    '      "title": "Day 1",',
    '      "focus": "Short focus label",',
    '      "tasks": [',
    '        {"id": "w2-d1-t1", "type": "read", "sourcePref": "sweden", "targetWords": 4, "label": "Read a Swedish news article and save 4 unfamiliar words"},',
    '        {"id": "w2-d1-t2", "type": "drill", "label": "...", "topic": "..."}',
    "      ]",
    "    }",
    "  ]",
    "}",
  ].join("\n");
}

function buildExtendPlanPrompt(payload) {
  const tutor = payload.tutorState || {};
  const pace = payload.pace === "lighter" ? "lighter (1-2 tiny tasks/day, ~10-15 min)" : "normal (2-3 tasks/day, ~20-30 min)";
  const missingDates = Array.isArray(payload.missingDates) ? payload.missingDates.slice(0, 7) : [];
  const recentFocuses = Array.isArray(payload.recentFocuses) && payload.recentFocuses.length
    ? payload.recentFocuses.slice(-5).join("; ")
    : "none";
  const articlesBlock = formatAvailableArticles(payload.availableArticles);

  return [
    "You are a Russian language tutor extending a student's rolling 7-day study schedule.",
    "Student context: University student who studies ~4 hours/day on average (some days less, some days more).",
    `Current CEFR level: ${tutor.cefrLevel || "B1.1"} -> Target: ${tutor.targetLevel || "B1.2"}`,
    `Weak areas: ${(tutor.weakAreas || ["Russian cases", "Verb aspect"]).join(", ")}`,
    `Requested pace: ${pace}`,
    `Recent day focuses (vary the new days so they feel fresh): ${recentFocuses}`,
    `Generate study tasks ONLY for these exact calendar dates: ${missingDates.join(", ")}`,
    articlesBlock ? `\nCurrent articles available in the reader right now:\n${articlesBlock}` : "",
    "",
    'Use task types "read", "cards", and "drill" (include "topic" for every "drill" task).',
    'IMPORTANT for "read" tasks: This reader ONLY contains AI/Tech news ("ai"), World & US news ("world"), and Swedish news ("sweden") — NEVER mention culture, business, or sports! Always include "sourcePref" ("ai", "sweden", or "any") and "targetWords" (integer 3-5 unfamiliar words to tap & save), and mention that word goal in "label".',
    'Use unique task ids prefixed with "d-<YYYY-MM-DD>-t<num>".',
    "",
    "Return ONLY valid JSON:",
    "{",
    '  "days": [',
    "    {",
    `      "date": "${missingDates[0] || "2026-12-28"}",`,
    '      "focus": "Short focus label",',
    '      "tasks": [',
    '        {"id": "d-2026-12-28-t1", "type": "read", "sourcePref": "ai", "targetWords": 4, "label": "Read an AI news article and save 4 unfamiliar words"},',
    '        {"id": "d-2026-12-28-t2", "type": "drill", "label": "5-question grammar drill", "topic": "..."}',
    "      ]",
    "    }",
    "  ]",
    "}",
  ].join("\n");
}

function buildVocabPrompt(payload) {
  const count = Math.max(1, Math.min(12, Number(payload.count) || 5));
  const level = String(payload.level || "B1.1").trim();
  const targetLevel = String(payload.targetLevel || "B1.2").trim();
  const weakAreas = Array.isArray(payload.weakAreas) && payload.weakAreas.length
    ? payload.weakAreas.join(", ")
    : "journalistic Russian vocabulary";
  const existingWords = Array.isArray(payload.existingWords) && payload.existingWords.length
    ? payload.existingWords.slice(0, 40).join(", ")
    : "";

  return [
    `You are a Russian language tutor picking ${count} high-utility, slightly challenging Russian vocabulary words for a student moving from CEFR ${level} to ${targetLevel}.`,
    `Focus areas: ${weakAreas}.`,
    "Prefer useful modern journalistic/everyday Russian words (verbs, nouns, adjectives, connectors) that the student is likely to encounter in news articles.",
    existingWords ? `Do NOT repeat any of these already-saved words: ${existingWords}` : "",
    "",
    "Return ONLY valid JSON with this exact schema:",
    "{",
    '  "words": [',
    "    {",
    '      "word": "обнародовать",',
    '      "stressed": "обнаро́довать",',
    '      "base_form": "обнародовать",',
    '      "translation": "to make public / disclose",',
    '      "grammar": "verb, perfective/imperfective",',
    '      "aspect_pair": "обнародовать (impf/pf)",',
    '      "sentence": "Компания решила обнародовать результаты исследования в понедельник."',
    "    }",
    "  ]",
    "}",
  ]
    .filter(Boolean)
    .join("\n");
}

function buildDrillPrompt(payload) {
  const topic = String(payload.topic || "Russian cases").trim();
  const level = String(payload.level || "B1").trim();

  return [
    `You are a Russian tutor creating a focused 5-question interactive mini-drill on: "${topic}" (CEFR ${level}).`,
    "Mix 3 multiple-choice questions (type \"mcq\", 4 options each) and 2 fill-in-the-blank questions (type \"fill\", Russian sentence with ___ and dictionary form in parentheses).",
    "Use realistic, modern Russian sentences.",
    "",
    "Return ONLY valid JSON:",
    "{",
    `  "topic": "${topic.replace(/"/g, "'")}",`,
    '  "tip": "1-2 sentence quick grammar rule reminder in English before starting",',
    '  "questions": [',
    "    {",
    '      "id": "d1",',
    '      "type": "mcq" | "fill",',
    '      "prompt": "Russian sentence or question",',
    '      "options": ["A", "B", "C", "D"],',
    '      "answer": "exact correct option or Russian word",',
    '      "explanation": "1-sentence explanation of why this form is correct"',
    "    }",
    "  ]",
    "}",
  ].join("\n");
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

  const action = String(payload?.action || "").trim();
  const model = context.env?.GEMINI_MODEL || DEFAULT_MODEL;

  try {
    if (action === "generate_exam") {
      const result = await callGeminiJson(apiKey, model, buildExamPrompt(payload), 3072);
      return jsonResponse(result);
    }
    if (action === "grade_exam") {
      const result = await callGeminiJson(apiKey, model, buildGradeExamPrompt(payload), 4096);
      return jsonResponse(result);
    }
    if (action === "generate_plan") {
      const result = await callGeminiJson(apiKey, model, buildPlanPrompt(payload), 2560);
      return jsonResponse(result);
    }
    if (action === "extend_plan") {
      const result = await callGeminiJson(apiKey, model, buildExtendPlanPrompt(payload), 2560);
      return jsonResponse(result);
    }
    if (action === "generate_vocab") {
      const result = await callGeminiJson(apiKey, model, buildVocabPrompt(payload), 2048);
      return jsonResponse(result);
    }
    if (action === "generate_drill") {
      const result = await callGeminiJson(apiKey, model, buildDrillPrompt(payload), 2048);
      return jsonResponse(result);
    }
    return jsonResponse({ error: `Unknown tutor action: ${action}` }, 400);
  } catch (err) {
    return jsonResponse({ error: err.message || "Tutor request failed." }, 502);
  }
}
