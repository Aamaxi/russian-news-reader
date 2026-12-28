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

async function callGeminiJson(apiKey, preferredModel, prompt, maxOutputTokens = 4096) {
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

function buildTailorPrompt(payload) {
  const cvText = String(payload.cvText || "").trim().slice(0, 12000);
  const coverTemplate = String(payload.coverTemplate || "").trim().slice(0, 4000);
  const job = payload.job || {};
  const languagePref = String(payload.language || "auto").trim();
  const langInstruction = languagePref === "sv"
    ? "Write BOTH the tailored CV and cover letter in natural, professional Swedish."
    : languagePref === "en"
      ? "Write BOTH the tailored CV and cover letter in natural, professional English."
      : "Match the language of the job posting (Swedish if the posting is in Swedish, English if in English).";

  return [
    "You are an expert career coach and ATS resume specialist in Sweden.",
    "Tailor the candidate's CV and write a strong, concise, authentic cover letter for the exact job posting below.",
    langInstruction,
    "",
    "STRICT INTEGRITY RULES:",
    "- NEVER invent fake jobs, fake degrees, or fake companies.",
    "- Reorder, emphasize, and rephrase real skills, projects, and education from the candidate's CV so they align clearly with the job posting's keywords.",
    "- If the candidate's CV is a placeholder or missing contact details, keep clean bracketed placeholders like [Your Name] or [Email] rather than fabricating personal data.",
    "- Keep the CV crisp and clean so it fits comfortably on ONE A4 page.",
    "- Keep the cover letter natural, human, specific to the company/role, and 3 short paragraphs (not generic fluff).",
    "",
    "CANDIDATE MASTER CV:",
    cvText || "(No CV provided yet — use clean student/developer placeholders like [Your Name], [KTH / University], [Projects].)",
    coverTemplate ? `\nCANDIDATE BASE COVER LETTER / STYLE NOTES:\n${coverTemplate}` : "",
    "",
    "TARGET JOB POSTING:",
    `Title: ${job.title || ""}`,
    `Company: ${job.company || ""}`,
    `Location: ${job.location || ""}`,
    `Description:\n${String(job.description || "").slice(0, 4500)}`,
    "",
    "Return ONLY valid JSON with this exact schema:",
    "{",
    '  "language": "sv" | "en",',
    '  "fit_score": 85,',
    '  "fit_summary": "1-2 sentences explaining how the candidate fits this role and what the tailored CV highlights.",',
    '  "cv": {',
    '    "name": "Candidate Name",',
    '    "headline": "Tailored Role Headline",',
    '    "contact": "Stockholm, Sweden · email · phone · GitHub/LinkedIn",',
    '    "summary": "2-3 sentence tailored profile summary",',
    '    "skills": ["Skill 1", "Skill 2", "Skill 3"],',
    '    "experience": [',
    '      {"role": "Role Title", "org": "Organization", "dates": "2025 – Present", "bullets": ["Achievement bullet 1", "Achievement bullet 2"]}',
    "    ],",
    '    "projects": [',
    '      {"name": "Project Name", "details": "1-2 sentence impact & tech stack"}',
    "    ],",
    '    "education": [',
    '      {"degree": "Degree / Program", "school": "University", "dates": "2024 – 2027", "details": "Relevant coursework"}',
    "    ]",
    "  },",
    '  "cover_letter": {',
    '    "subject": "Application: Role Title — Candidate Name",',
    '    "greeting": "Hi Hiring Team at Company,",',
    '    "paragraphs": ["Paragraph 1 (hook + why this company/role)", "Paragraph 2 (specific skills/projects matching their needs)", "Paragraph 3 (enthusiasm + call to action)"],',
    '    "signoff": "Best regards,\\nCandidate Name"',
    "  }",
    "}",
  ]
    .filter(Boolean)
    .join("\n");
}

function buildScoreBatchPrompt(payload) {
  const cvText = String(payload.cvText || "").trim().slice(0, 6000);
  const prefs = payload.preferences || {};
  const jobs = Array.isArray(payload.jobs) ? payload.jobs.slice(0, 25) : [];

  const jobsBlock = jobs
    .map(
      (j, idx) =>
        `${idx + 1}. [id=${j.id}] ${j.title} @ ${j.company} (${j.location}) [${j.category}]\n   ${String(j.snippet || "").slice(0, 950)}`
    )
    .join("\n");

  return [
    "You are a strict, realistic Swedish career advisor scoring job postings against a candidate's CV and hard eligibility requirements.",
    "Candidate CV / skills:",
    cvText || "Undergraduate bachelor student in computer science / engineering looking for coding, AI, software, or IT support internships, or well-paying warehouse/grocery/restaurant fallback jobs.",
    prefs.includeKeywords ? `Extra wanted keywords: ${prefs.includeKeywords}` : "",
    prefs.excludeKeywords ? `Excluded keywords (score 0 if matching): ${prefs.excludeKeywords}` : "",
    "",
    "STRICT ELIGIBILITY RULES (DO NOT IGNORE):",
    "- Check the candidate's ACTUAL degree status and years of experience from their CV.",
    "- If a job requires a Master's degree (e.g. 'Master's student', 'M.Sc.', 'masterexamen', 'civilingenjörsexamen'), PhD ('doktorand', 'PhD'), or 3+ years of full-time professional experience AND the candidate does NOT meet that requirement, you MUST cap the score at 15-25 and explicitly say why (e.g. 'Requires Master's degree' or 'Requires 3+ yrs experience').",
    "- NEVER give 70%+ to a job the candidate is not eligible to apply for.",
    "- NEVER recommend elderly care, home care, or nursing roles (score 0).",
    "",
    "JOBS TO SCORE:",
    jobsBlock,
    "",
    "For each job id, return an honest 0-100 match score and a crisp 1-sentence reason (max 15 words).",
    "Return ONLY valid JSON:",
    "{",
    '  "scores": [',
    '    {"id": "job_id_here", "score": 88, "reason": "Direct match for Python/AI bachelor student at a Stockholm tech company."}',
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
    if (action === "tailor") {
      const result = await callGeminiJson(apiKey, model, buildTailorPrompt(payload), 4096);
      return jsonResponse(result);
    }
    if (action === "score_batch") {
      const result = await callGeminiJson(apiKey, model, buildScoreBatchPrompt(payload), 2560);
      return jsonResponse(result);
    }
    return jsonResponse({ error: `Unknown jobs action: ${action}` }, 400);
  } catch (err) {
    return jsonResponse({ error: err.message || "Jobs AI request failed." }, 502);
  }
}
