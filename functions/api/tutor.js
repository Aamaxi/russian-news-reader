const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
];

const CURRICULUM_CONCEPTS = [
  { id: "nominative_gender", title: "Gender, Plurals & Adjectives", level: "A1" },
  { id: "prepositional", title: "Prepositional Case (в / на / о)", level: "A1" },
  { id: "accusative", title: "Accusative Case (Animate & Inanimate)", level: "A1" },
  { id: "genitive", title: "Genitive Case (Possession, Negation & Numbers)", level: "A2" },
  { id: "dative", title: "Dative Case (Indirect Objects & Impersonal Phrases)", level: "A2" },
  { id: "instrumental", title: "Instrumental Case (With, Professions & Tools)", level: "A2" },
  { id: "verb_tenses", title: "Present, Past & Future Tense Conjugation", level: "A2" },
  { id: "verb_aspect", title: "Verbal Aspect (Imperfective vs. Perfective)", level: "B1" },
  { id: "verbs_of_motion", title: "Unprefixed Verbs of Motion (идти/ходить, ехать/ездить)", level: "B1" },
  { id: "prefixed_motion", title: "Prefixed Verbs of Motion (при-, у-, вы-, пере-, за-)", level: "B1+" },
  { id: "reflexive_verbs", title: "Reflexive Verbs (-ся / -сь) & Passive Voice", level: "B2" },
  { id: "participles", title: "Participles (Причастия — Active & Passive)", level: "B2" },
  { id: "verbal_adverbs", title: "Verbal Adverbs (Деепричастия)", level: "B2+" },
  { id: "subjunctive_clauses", title: "Subjunctive (бы / чтобы) & Complex News Clauses", level: "C1" },
];

const CURRICULUM_LIST_TEXT = CURRICULUM_CONCEPTS
  .map((c) => `- ${c.id} (${c.level}): ${c.title}`)
  .join("\n");

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function callGeminiJson(apiKey, preferredModel, prompt, maxOutputTokens = 3584) {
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
        signal: AbortSignal.timeout(25000),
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

function formatAvailableArticles(articles) {
  if (!Array.isArray(articles) || !articles.length) return "";
  return articles
    .slice(0, 14)
    .map((a, i) => `${i + 1}. [${a.category || "news"} | ${a.paragraphs || 3} paragraphs] ${a.title} (url: ${a.url || ""})`)
    .join("\n");
}

function formatMasterySummary(mastery) {
  if (!mastery || typeof mastery !== "object") return "No mastery data yet.";
  const lines = [];
  for (const c of CURRICULUM_CONCEPTS) {
    const m = mastery[c.id];
    if (!m) {
      lines.push(`- ${c.id} (${c.level}): untested`);
    } else {
      lines.push(`- ${c.id} (${c.level}): ${m.status || "learning"} (${m.score ?? 0}%, ${m.attempts || 0} attempts)`);
    }
  }
  return lines.join("\n");
}

function buildExamPrompt(payload) {
  const level = payload.currentLevel || "unknown (full diagnostic placement test)";
  const savedWords = Array.isArray(payload.savedWords) && payload.savedWords.length
    ? payload.savedWords.slice(0, 12).join(", ")
    : "";
  const isReexam = Boolean(payload.isReexam);
  const masteryBlock = formatMasterySummary(payload.grammarMastery);

  return [
    "You are an expert Russian language tutor creating a thorough, grammar-diagnostic CEFR exam.",
    `Exam type: ${isReexam ? "Progress Re-Exam" : "Diagnostic CEFR Placement Exam"}`,
    `Student current level: ${level}`,
    `Current grammar mastery map:\n${masteryBlock}`,
    savedWords ? `Some words the student has saved: ${savedWords}` : "",
    "",
    "CURRICULUM CONCEPT IDs (tag every grammar question with the exact matching conceptId from this list):",
    CURRICULUM_LIST_TEXT,
    "",
    "Create exactly 14 questions progressing from A1 to C1 so we can accurately diagnose WHICH specific Russian grammar concepts the student already knows vs. does NOT know yet:",
    "- 9 questions of type \"mcq\" (4 options each), testing distinct grammar concepts across cases (prepositional, accusative, genitive, dative, instrumental), verb aspect, verbs of motion / prefixed motion, reflexives, participles, verbal adverbs, and subjunctive/complex clauses, plus 1 short Russian reading comprehension question.",
    "- 3 questions of type \"fill\" (a natural Russian sentence with ___ and the dictionary base form in parentheses; student types the exact inflected Russian word), each testing a distinct grammar conceptId (e.g. genitive/instrumental, verb aspect, participles).",
    "- 2 questions of type \"write\" (short 1-2 sentence Russian production testing grammar in context, e.g. using чтобы/subjunctive or aspect/motion).",
    "",
    "Return ONLY valid JSON with this exact schema:",
    "{",
    '  "title": "Russian Grammar & CEFR Diagnostic Exam",',
    '  "instructions": "14 targeted questions across Russian grammar concepts (A1–C1). Leave blank or skip anything you genuinely do not know so your mastery map is accurate.",',
    '  "questions": [',
    "    {",
    '      "id": "q1",',
    '      "type": "mcq" | "fill" | "write",',
    '      "level": "A2",',
    '      "conceptId": "genitive",',
    '      "skill": "Genitive Case (Possession, Negation & Numbers)",',
    '      "prompt": "Question text in English/Russian",',
    '      "options": ["option A", "option B", "option C", "option D"]',
    "    }",
    "  ]",
    "}",
  ]
    .filter(Boolean)
    .join("\n");
}

function buildGradeExamPrompt(payload) {
  const questions = Array.isArray(payload.questions) ? payload.questions : [];
  const answers = payload.answers && typeof payload.answers === "object" ? payload.answers : {};
  const previousExam = payload.previousExam || null;

  const qaBlock = questions
    .map((q) => {
      const ans = String(answers[q.id] ?? "").trim() || "(no answer)";
      const opts = Array.isArray(q.options) && q.options.length ? ` | Options: ${q.options.join(" / ")}` : "";
      return `[${q.id} | ${q.type} | ${q.level || ""} | conceptId=${q.conceptId || "general"} | ${q.skill || ""}] ${q.prompt}${opts}\nStudent answer: ${ans}`;
    })
    .join("\n\n");

  const prevBlock = previousExam
    ? `Previous exam (${previousExam.date}): CEFR ${previousExam.cefr_level}, score ${previousExam.score}/${previousExam.max_score}.`
    : "This is the student's first diagnostic placement exam.";

  return [
    "You are a sharp, encouraging Russian language tutor grading a 14-question diagnostic grammar exam.",
    prevBlock,
    "",
    "CURRICULUM CONCEPT IDs:",
    CURRICULUM_LIST_TEXT,
    "",
    "EXAM QUESTIONS & STUDENT ANSWERS:",
    qaBlock,
    "",
    "Grade every question accurately (for 'fill' and 'write', accept minor punctuation/capitalization or е/ё differences, and award credit for grammatically sound Russian).",
    "Be VERY SPECIFIC about which grammar concepts the student clearly KNOWS vs. which grammar concepts they DO NOT KNOW YET.",
    "For every curriculum conceptId that was tested (or clearly demonstrated/missed in writing), include an entry in \"concept_scores\" with score (0-100) and status (\"mastered\" if >=80, \"learning\" if 50-79, \"needs_work\" if <50).",
    "",
    "Return ONLY valid JSON with this exact schema:",
    "{",
    '  "score": 9,',
    '  "max_score": 14,',
    '  "cefr_level": "B1.1",',
    '  "target_level": "B1.2",',
    '  "summary": "2-3 sentence specific assessment explaining their level and exact grammar profile.",',
    '  "known_concepts": ["Specific grammar concepts they clearly know well, e.g. Present/Past tense, Prepositional case"],',
    '  "weak_concepts": ["Specific grammar concepts they missed or need to study next, in priority order"],',
    '  "concept_scores": [',
    '    {"conceptId": "genitive", "score": 100, "status": "mastered", "note": "Used genitive plural accurately"},',
    '    {"conceptId": "verb_aspect", "score": 30, "status": "needs_work", "note": "Confused imperfective vs perfective past"}',
    "  ],",
    '  "feedback": [',
    '    {"id": "q1", "conceptId": "genitive", "correct": true, "explanation": "Brief explanation + exact correct Russian form if wrong"}',
    "  ]",
    "}",
  ].join("\n");
}

function buildDailySessionPrompt(payload) {
  const level = String(payload.cefrLevel || "B1.1").trim();
  const targetLevel = String(payload.targetLevel || "B1.2").trim();
  const pace = payload.pace === "lighter" ? "lighter (~15 min)" : "normal (~25-35 min)";
  const focusConcept = payload.focusConcept || CURRICULUM_CONCEPTS[0];
  const masteryBlock = formatMasterySummary(payload.grammarMastery);
  const vocabStats = payload.vocabStats || {};
  const recentDrills = Array.isArray(payload.recentDrills) && payload.recentDrills.length
    ? payload.recentDrills.slice(-5).map((d) => `${d.date}: ${d.conceptId} (${d.score}/${d.total})`).join("; ")
    : "none yet";
  const articlesBlock = formatAvailableArticles(payload.availableArticles);

  return [
    "You are a focused personal Russian tutor designing ONE single study session for today (no multi-day future schedules).",
    `Student level: ${level} -> Target: ${targetLevel} | Pace: ${pace}`,
    `Vocab stats: ${vocabStats.known || 0} known words, ${vocabStats.learning || 0} learning, ${vocabStats.dueToday || 0} due today, ${vocabStats.total || 0} total saved.`,
    `Recent drill scores: ${recentDrills}`,
    `Active ONE-SUBJECT grammar focus right now: ${focusConcept.id} — "${focusConcept.title}" (${focusConcept.level}).`,
    `Full grammar mastery map:\n${masteryBlock}`,
    articlesBlock ? `\nCurrent articles available in the reader right now:\n${articlesBlock}` : "",
    "",
    "Create today's 3-task study session:",
    "1. A \"read\" task: pick ONE real article URL from the list above that fits their level. Set \"targetWords\" to an integer 3-5 (normal: 4-5, lighter: 3). Write a plain, simple label like \"Read this article and save 4 words you don't know\" — NEVER say 'target words', 'formal words', or 'academic words'!",
    `2. A "drill" task strictly on TODAY'S SINGLE GRAMMAR CONCEPT ("${focusConcept.title}", conceptId: "${focusConcept.id}") — do NOT pick a random different grammar topic!`,
    "3. A \"cards\" task for their Anki review queue (up to 20 words, repeated until finished).",
    "",
    "Also write a short, concrete 1-2 sentence \"reason\" explaining why we are focusing on this grammar subject and what the tutor noticed from their stats/drills/vocab.",
    "",
    "Return ONLY valid JSON:",
    "{",
    `  "conceptId": "${focusConcept.id}",`,
    `  "focus": "${focusConcept.title}",`,
    '  "reason": "1-2 sentence personalized tutor note based on their mastery & recent performance.",',
    '  "articleUrl": "exact url from available articles list above (or empty string if none)",',
    '  "sourcePref": "ai" | "news" | "any",',
    '  "targetWords": 4,',
    '  "readLabel": "Read this article and save 4 words you don\'t know",',
    '  "drillLabel": "Study the guide/video & complete the 6-question drill"',
    "}",
  ].join("\n");
}

function buildVocabPrompt(payload) {
  const count = Math.max(1, Math.min(20, Number(payload.count) || 5));
  const level = String(payload.level || "B1.1").trim();
  const targetLevel = String(payload.targetLevel || "B1.2").trim();
  const weakAreas = Array.isArray(payload.weakAreas) && payload.weakAreas.length
    ? payload.weakAreas.join(", ")
    : "useful everyday and news Russian vocabulary";
  const existingWords = Array.isArray(payload.existingWords) && payload.existingWords.length
    ? payload.existingWords.slice(0, 60).join(", ")
    : "";

  return [
    `You are a Russian language tutor picking ${count} high-utility, slightly challenging Russian vocabulary words for a student moving from CEFR ${level} to ${targetLevel}.`,
    `Current focus: ${weakAreas}.`,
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
  const previousScore = payload.previousScore != null ? `Previous drill score on this topic: ${payload.previousScore}%.` : "";

  return [
    `You are a Russian tutor creating a focused 6-question interactive grammar drill on ONE specific subject: "${topic}" (CEFR ${level}).`,
    previousScore,
    "Mix 4 multiple-choice questions (type \"mcq\", 4 options each) and 2 fill-in-the-blank questions (type \"fill\", natural Russian sentence with ___ and dictionary base form in parentheses).",
    "Before the questions, write a clear, practical 3-4 sentence \"lesson\" in English with 2 short Russian examples so the student can read up on the exact rule right before doing the drill.",
    "",
    "Return ONLY valid JSON:",
    "{",
    `  "topic": "${topic.replace(/"/g, "'")}",`,
    '  "tip": "Clear 3-4 sentence rule overview with 2 short Russian examples (in English + Russian examples).",',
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
  ]
    .filter(Boolean)
    .join("\n");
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
      const result = await callGeminiJson(apiKey, model, buildExamPrompt(payload), 4096);
      return jsonResponse(result);
    }
    if (action === "grade_exam") {
      const result = await callGeminiJson(apiKey, model, buildGradeExamPrompt(payload), 4096);
      return jsonResponse(result);
    }
    if (action === "generate_daily_session") {
      const result = await callGeminiJson(apiKey, model, buildDailySessionPrompt(payload), 1536);
      return jsonResponse(result);
    }
    if (action === "generate_vocab") {
      const result = await callGeminiJson(apiKey, model, buildVocabPrompt(payload), 2560);
      return jsonResponse(result);
    }
    if (action === "generate_drill") {
      const result = await callGeminiJson(apiKey, model, buildDrillPrompt(payload), 2560);
      return jsonResponse(result);
    }
    return jsonResponse({ error: `Unknown tutor action: ${action}` }, 400);
  } catch (err) {
    return jsonResponse({ error: err.message || "Tutor request failed." }, 502);
  }
}
