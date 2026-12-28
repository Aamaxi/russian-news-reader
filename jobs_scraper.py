"""Automated Swedish job & internship scraper for Читалка Jobs.

Pulls postings from:
- Arbetsförmedlingen / Platsbanken official JobSearch API (free, open, no auth)
- Direct company Eightfold portals (e.g. Ericsson jobs.ericsson.com)
- Direct company Ashby HQ boards (Lovable, Legora, Sana, Tandem Health, OpenAI, Mistral, etc.)
- Direct company SmartRecruiters boards (Bosch, IKEA, Sinch, H&M, ABB, Volvo, Saab, SEB, etc.)
- Direct company Lever boards (Spotify, Klarna, King, Kivra, Mentimeter, Truecaller, etc.)
- Direct company Greenhouse boards (Spotify, Klarna, Tink, Einride, Stripe, Datadog, etc.)
- JobbSafari.se aggregator (indexes Ericsson, Saab, and major Swedish company portals)
- Remotive public remote-tech feed (filtered for Europe/Worldwide)

Features:
- Cross-platform deduplication by normalized (company, title) and URL
- Strict blocklist excluding elderly care / caregiving roles
- Clean category tagging (Summer Internships, Tech & AI Internships, Coding & AI,
  IT Support, Warehouse/Logistics, Grocery/Retail, Restaurant/Café)
- 14-day rolling retention in public/data/jobs.json
"""

from __future__ import annotations

import hashlib
import html
import json
import os
import re
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

JOBS_PATH = Path("public/data/jobs.json")
USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
RETENTION_DAYS = 14
MAX_JOBS = 260

# Strictly excluded roles (elderly care, caregiving, nursing)
ELDERLY_CARE_PATTERNS = [
    r"\bäldreomsorg\w*",
    r"\bäldreboende\w*",
    r"\bhemtjänst\w*",
    r"\bvårdbiträde\w*",
    r"\bunderskötersk\w*",
    r"\bpersonlig\s+assisten\w*",
    r"\bäldrevård\w*",
    r"\bdemens\w*",
    r"\bgeriatri\w*",
    r"\bsjukskötersk\w*",
    r"\bboendestödjare\w*",
    r"\bomsorgsassisten\w*",
    r"\bhemsjukvård\w*",
    r"\blss[\s-]?boende\w*",
    r"\bgruppboende\w*",
    r"\belderly\s+care\b",
    r"\bsenior\s+care\b",
    r"\bnursing\s+home\b",
    r"\bhome\s+care\b",
    r"\bcaregiver\b",
    r"\bhemvård\w*",
    r"\bvård\s+och\s+omsorg\b",
    r"\bomsorg\b",
]
ELDERLY_CARE_RE = re.compile("|".join(ELDERLY_CARE_PATTERNS), re.IGNORECASE)

# Arbetsförmedlingen JobSearch API queries covering all desired tracks
PLATSBANKEN_QUERIES = [
    # Priority 0: Summer Student Internships & Sommarjobb
    ("summer intern", "summer_internship", 45),
    ("summer internship", "summer_internship", 45),
    ("sommarjobb stockholm", "summer_internship", 45),
    ("sommarpraktik", "summer_internship", 45),
    ("sommarjobb IT teknik lager butik", "summer_internship", 45),
    # Priority 1: Year-round Tech / AI / Coding internships & student roles
    ("internship software developer", "internship_tech", 40),
    ("praktik programmering utvecklare", "internship_tech", 40),
    ("AI machine learning internship trainee", "internship_tech", 30),
    ("student developer software engineer stockholm", "internship_tech", 30),
    # Priority 1b: Junior / Coding / AI roles
    ("junior utvecklare programmerare python", "coding_ai", 35),
    ("AI engineer machine learning stockholm", "coding_ai", 35),
    ("software developer stockholm", "coding_ai", 30),
    # Priority 1c: IT & Technical support
    ("IT support teknisk support servicedesk stockholm", "it_support", 35),
    ("helpdesk technical support stockholm", "it_support", 25),
    # Fallback: Warehouse, Grocery/Retail, Restaurant
    ("lagerarbetare logistik truckförare stockholm", "warehouse", 30),
    ("butiksmedarbetare ICA Coop Willys Lidl stockholm", "grocery_retail", 30),
    ("restaurangmedarbetare café barista servering stockholm", "restaurant", 25),
]

# Major Swedish / Nordic tech & engineering companies with public Greenhouse boards
GREENHOUSE_COMPANIES = [
    ("spotify", "Spotify"),
    ("klarna", "Klarna"),
    ("tink", "Tink"),
    ("einride", "Einride"),
    ("kry", "Kry"),
    ("epidemicsound", "Epidemic Sound"),
    ("storytel", "Storytel"),
    ("vattenfall", "Vattenfall"),
    ("polestar", "Polestar"),
    ("stripe", "Stripe"),
    ("datadog", "Datadog"),
    ("figma", "Figma"),
    ("adyen", "Adyen"),
    ("wise", "Wise"),
    ("truecaller", "Truecaller"),
    ("mentimeter", "Mentimeter"),
    ("kivra", "Kivra"),
    ("hemnet", "Hemnet"),
    ("fortnox", "Fortnox"),
    ("wolt", "Wolt"),
    ("bolt", "Bolt"),
    ("king", "King"),
    ("paradoxinteractive", "Paradox Interactive"),
]

# Direct Ashby HQ boards (Swedish & global AI startups)
ASHBY_COMPANIES = [
    ("lovable", "Lovable"),
    ("legora", "Legora"),
    ("sana", "Sana"),
    ("tandemhealth", "Tandem Health"),
    ("openai", "OpenAI"),
    ("mistral", "Mistral AI"),
    ("cohere", "Cohere"),
    ("linear", "Linear"),
    ("cursor", "Cursor"),
    ("vercel", "Vercel"),
    ("posthog", "PostHog"),
    ("resend", "Resend"),
    ("elevenlabs", "ElevenLabs"),
    ("n8n", "n8n"),
]

# Direct SmartRecruiters boards (major Swedish & European employers)
SMARTRECRUITERS_COMPANIES = [
    ("BoschGroup", "Bosch"),
    ("IKEA", "IKEA"),
    ("Visa", "Visa"),
    ("Sinch", "Sinch"),
    ("HMGroup", "H&M Group"),
    ("ABB", "ABB"),
    ("VolvoGroup", "Volvo Group"),
    ("Sandvik", "Sandvik"),
    ("AtlasCopco", "Atlas Copco"),
    ("Scania", "Scania"),
    ("SEB", "SEB"),
    ("TeliaCompany", "Telia"),
    ("Saab", "Saab"),
]

# Direct Lever boards (Swedish & Nordic tech companies)
LEVER_COMPANIES = [
    ("spotify", "Spotify"),
    ("klarna", "Klarna"),
    ("king", "King"),
    ("kivra", "Kivra"),
    ("mentimeter", "Mentimeter"),
    ("truecaller", "Truecaller"),
    ("tink", "Tink"),
    ("einride", "Einride"),
    ("kry", "Kry"),
    ("storytel", "Storytel"),
    ("wolt", "Wolt"),
    ("vinted", "Vinted"),
    ("palantir", "Palantir"),
]

# Direct Eightfold AI career portals (Ericsson, etc.)
EIGHTFOLD_PORTALS = [
    ("jobs.ericsson.com", "ericsson.com", "Ericsson"),
]

# Direct SAP SuccessFactors RMK career portals (Scania, Volvo Cars, Volvo Group)
SUCCESSFACTORS_PORTALS = [
    ("jobs.scania.com", "Scania"),
    ("jobs.volvocars.com", "Volvo Cars"),
    ("jobs.volvogroup.com", "Volvo Group"),
]

# JobbSafari Sweden aggregator queries (catches Ericsson, Saab, etc.)
JOBBSAFARI_QUERIES = [
    ("summer internship", "summer_internship"),
    ("sommarjobb stockholm", "summer_internship"),
    ("sommarpraktik", "summer_internship"),
    ("ericsson internship", "summer_internship"),
    ("internship software stockholm", "internship_tech"),
]

TAG_STRIP_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")
COMPANY_SUFFIX_RE = re.compile(
    r"\b(ab|aktiebolag|sweden|sverige|nordic|group|inc|ltd|gmbh|holding|tech|technologies)\b",
    re.IGNORECASE,
)


def strip_html(raw: str | None) -> str:
    if not raw:
        return ""
    text = html.unescape(raw)
    text = TAG_STRIP_RE.sub(" ", text)
    text = WS_RE.sub(" ", text).strip()
    return text


def norm_text(s: str | None) -> str:
    return re.sub(r"[^a-z0-9åäö]+", "", str(s or "").lower())


def dedupe_key(company: str, title: str) -> str:
    clean_co = COMPANY_SUFFIX_RE.sub("", company or "")
    return f"{norm_text(clean_co)}::{norm_text(title)}"


def make_job_id(company: str, title: str, url: str) -> str:
    basis = dedupe_key(company, title) or norm_text(url)
    return hashlib.sha1(basis.encode("utf-8")).hexdigest()[:14]


def is_elderly_care(title: str, description: str, occupation: str = "") -> bool:
    head = f"{title} {occupation} {description[:600]}"
    return bool(ELDERLY_CARE_RE.search(head))


SENIOR_ROLE_RE = re.compile(
    r"\b(senior|sr\.?|staff\s+engineer|principal|architect|arkitekt|tech\s+lead|team\s+lead|lead\s+(?:engineer|developer|software|data|ml|ai|architect|devops)|head\s+of|director|vp\b|vice\s+president|chief\b|cto\b|cio\b|manager\b|\w*chef\b|projektledare|forskare|doktorand|phd\b|postdoc|expert\b)\b",
    re.IGNORECASE,
)
ENTRY_OVERRIDE_RE = re.compile(
    r"\b(intern|internship|praktik|praktikant|trainee|sommarjobb|exjobb|thesis|junior|student|entry[\s-]?level)\b",
    re.IGNORECASE,
)
REQUIRES_GRAD_RE = re.compile(
    r"\b(master'?s\s+(?:student|degree|level|program|thesis)|masterstudent|masterexamen|pursuing\s+a\s+master|enrolled\s+in\s+a\s+master|m\.?sc\.?\s+(?:student|degree|required|or\s+phd|in\b)|civilingenjörsexamen|phd\s+(?:student|degree|candidate|required)|doktorand|doctoral\s+degree|postdoc)\b",
    re.IGNORECASE,
)
ACCEPTS_BACHELOR_RE = re.compile(
    r"\b(bachelor|kandidat|undergraduate|högskoleingenjör|b\.?sc\.?|first[\s-]?year|second[\s-]?year)\b",
    re.IGNORECASE,
)


PHD_RE = re.compile(
    r"\b(phd\s+(?:student|degree|candidate|required|in\b)|doktorand|doctoral\s+degree|postdoc|ph\.?d\.?)\b",
    re.IGNORECASE,
)
MASTER_RE = re.compile(
    r"\b(master'?s?\s+(?:student|degree|level|program|thesis)|masterstudent|masterexamen|pursuing\s+a\s+master|enrolled\s+in\s+a\s+master|m\.?sc\.?\s+(?:student|degree|required|or\s+phd|in\b)|civilingenjörsexamen)\b",
    re.IGNORECASE,
)
UNIVERSITY_STUDENT_RE = re.compile(
    r"\b(university\s+student|högskolestudent|universitetsstudent|currently\s+enrolled|studerande|student\s+in|pursuing\s+a\s+degree|exjobb|thesis)\b",
    re.IGNORECASE,
)
HIGH_SCHOOL_RE = re.compile(
    r"\b(gymnasieutbildning|gymnasium|high\s+school)\b",
    re.IGNORECASE,
)
EXP_YEARS_RE = re.compile(
    r"(?:\b(?:at\s+least|minimum(?:\s+of)?|min\.?|minst)\s+)?(\d{1,2}\s*(?:\+|–|-|to|till)\s*\d{0,2}\s*(?:years?|yrs?|år|års)(?:\s+of)?\s+(?:relevant\s+|professional\s+|industry\s+|work\s+|arbetslivs)?(?:experience|erfarenhet)|(?:\b(?:at\s+least|minimum(?:\s+of)?|minst)\s+)(\d{1,2})\s*(?:years?|yrs?|år|års)(?:\s+of)?\s+(?:relevant\s+|professional\s+|industry\s+|work\s+|arbetslivs)?(?:experience|erfarenhet))",
    re.IGNORECASE,
)
EXP_FEW_YEARS_RE = re.compile(
    r"\b(flera\s+års\s+erfarenhet|några\s+års\s+erfarenhet|ett\s+par\s+års\s+erfarenhet|several\s+years\s+of\s+(?:relevant\s+)?experience|multiple\s+years\s+of\s+experience)\b",
    re.IGNORECASE,
)
NO_EXP_RE = re.compile(
    r"\b(no\s+(?:prior\s+)?experience\s+(?:required|needed)|ingen\s+(?:tidigare\s+)?erfarenhet\s+krävs|nyexaminerad|recent\s+graduate|entry[\s-]?level|summer\s+intern|sommarjobb|praktik)\b",
    re.IGNORECASE,
)


def requires_graduate_degree(title: str, description: str) -> bool:
    text = f"{title} {(description or '')[:3500]}"
    if not REQUIRES_GRAD_RE.search(text):
        return False
    # If they explicitly say "Bachelor's or Master's", bachelor students ARE eligible!
    if ACCEPTS_BACHELOR_RE.search(text):
        return False
    return True


def extract_requirements(title: str, description: str) -> tuple[str, str]:
    """Always return explicit (education_req, experience_req) strings for every posting."""
    text = f"{title} {(description or '')[:3500]}"

    has_phd = bool(PHD_RE.search(text))
    has_master = bool(MASTER_RE.search(text))
    has_bachelor = bool(ACCEPTS_BACHELOR_RE.search(text))

    if has_phd and not has_bachelor and not has_master:
        edu = "Expects PhD student / PhD"
    elif (has_master or has_phd) and not has_bachelor:
        edu = "Expects Master's / PhD" if has_phd else "Expects Master's student / degree"
    elif has_bachelor and (has_master or has_phd):
        edu = "Bachelor's or Master's student"
    elif has_bachelor:
        edu = "Bachelor's / Undergraduate"
    elif UNIVERSITY_STUDENT_RE.search(text):
        edu = "University student"
    elif HIGH_SCHOOL_RE.search(text):
        edu = "High school (Gymnasium)"
    else:
        edu = "No specific degree required"

    m_yrs = EXP_YEARS_RE.search(text)
    if m_yrs:
        raw = re.sub(r"\s+", " ", (m_yrs.group(0) or "").strip())
        # Normalize nicely e.g. "3+ years experience"
        num_m = re.search(r"(\d{1,2}\s*(?:\+|–|-|to|till)\s*\d{0,2}|\d{1,2})", raw)
        if num_m:
            yrs = re.sub(r"\s+", "", num_m.group(1)).replace("to", "–").replace("till", "–").replace("-", "–")
            if "+" not in yrs and "–" not in yrs and re.search(r"least|min", raw, re.I):
                yrs += "+"
            exp = f"Expects {yrs} yrs experience"
        else:
            exp = f"Expects {raw[:40]}"
    elif EXP_FEW_YEARS_RE.search(text):
        exp = "Expects several yrs experience"
    elif NO_EXP_RE.search(text):
        exp = "No prior experience required"
    else:
        exp = "No experience requirement stated"

    return edu, exp

SKILL_RULES: list[tuple[str, str]] = [
    ("Python", r"\bpython\b"),
    ("TypeScript", r"\btypescript\b"),
    ("JavaScript", r"\bjavascript\b"),
    ("React", r"\breact\b"),
    ("Node.js", r"\bnode\.?js\b"),
    ("Java", r"\bjava\b(?!script)"),
    ("C# / .NET", r"(?:\bc#|c-sharp|\.net\b)"),
    ("C / C++", r"(?:\bc\+\+|\bembedded\s+c\b)"),
    ("Go", r"\bgolang\b|\bgo\s+developer\b"),
    ("Rust", r"\brust\b"),
    ("SQL", r"\b(?:sql|postgres|postgresql|mysql|mariadb)\b"),
    ("AI / ML", r"\b(?:machine\s+learning|deep\s+learning|pytorch|tensorflow|\bai\b|artificiell\s+intelligens)\b"),
    ("LLM / Agents", r"\b(?:llm|openai|langchain|rag\b|generative\s+ai|gen\s*ai)\b"),
    ("Docker", r"\bdocker\b"),
    ("Kubernetes", r"\b(?:kubernetes|k8s)\b"),
    ("AWS", r"\baws\b|amazon\s+web\s+services"),
    ("Azure", r"\bazure\b"),
    ("GCP", r"\bgcp\b|google\s+cloud"),
    ("Linux", r"\blinux\b|\bubuntu\b"),
    ("Git", r"\bgit\b|\bgithub\b|\bgitlab\b"),
    ("M365 / Windows", r"\b(?:microsoft\s*365|office\s*365|m365|intune|windows\s+server)\b"),
    ("Active Directory", r"\b(?:active\s+directory|entra\s+id)\b"),
    ("Networking", r"\b(?:tcp/ip|nätverk|networking|cisco|firewall|vpn)\b"),
    ("Embedded", r"\b(?:embedded|inbyggda\s+system|firmware|rtos)\b"),
    ("Truckkort", r"\btruckkort\b|\btruck\s+[ab]\d?\b"),
    ("B-körkort", r"\bb[\s-]?körkort\b|\bkörkort\s+b\b"),
    ("Swedish", r"\b(?:svenska|swedish)\b"),
    ("English", r"\b(?:engelska|english)\b"),
]
COMPILED_SKILLS = [(label, re.compile(pat, re.IGNORECASE)) for label, pat in SKILL_RULES]


def is_senior_role(title: str) -> bool:
    t = title or ""
    if ENTRY_OVERRIDE_RE.search(t):
        return False
    return bool(SENIOR_ROLE_RE.search(t))


def extract_duration(
    title: str,
    description: str,
    raw_duration: str = "",
    working_hours: str = "",
    emp_type: str = "",
) -> str:
    combined = f"{title} {raw_duration} {emp_type} {description[:1200]}"
    parts: list[str] = []

    # Detect seasonal / internship timing
    if re.search(r"\b(sommarjobb|sommarvikariat|sommar\s*202\d|summer\s+intern|summer\s+202\d|juni\s*[-–]\s*augusti|june\s*[-–]\s*august)\b", combined, re.IGNORECASE):
        parts.append("Summer")
    elif re.search(r"\b(vår\s*202\d|vårtermin|spring\s+202\d|spring\s+intern)\b", combined, re.IGNORECASE):
        parts.append("Spring")
    elif re.search(r"\b(höst\s*202\d|hösttermin|autumn\s+202\d|fall\s+202\d)\b", combined, re.IGNORECASE):
        parts.append("Autumn")

    # Detect explicit month/week duration (e.g. "6 månader", "3-6 months", "10 weeks")
    m_dur = re.search(
        r"\b(\d{1,2}\s*[-–]\s*\d{1,2}\s*(?:månader|mån|veckor|months?|weeks?)|\d{1,2}\s*(?:månader|mån|veckor|months?|weeks?))\b",
        combined,
        re.IGNORECASE,
    )
    if m_dur:
        parts.append(m_dur.group(1).strip())
    elif raw_duration:
        rd_l = raw_duration.lower()
        if "tillsvidare" in rd_l:
            parts.append("Permanent (Tillsvidare)")
        elif "6 månader eller längre" in rd_l:
            parts.append("6+ months")
        elif "3 månader" in rd_l:
            parts.append("3–6 months")
        elif "11 dagar" in rd_l or "3 mån" in rd_l:
            parts.append("Short-term (<3 mo)")
        elif "sommar" in rd_l:
            if "Summer" not in parts:
                parts.append("Summer")
        else:
            parts.append(raw_duration)
    elif re.search(r"\b(tillsvidare|permanent)\b", combined, re.IGNORECASE):
        parts.append("Permanent")
    elif re.search(r"\b(visstid|tidsbegränsad|fixed[\s-]?term|vikariat|extrajobb|behovsanställning)\b", combined, re.IGNORECASE):
        parts.append("Fixed-term / Extra")

    # Working hours (Full-time / Part-time)
    wh_src = f"{working_hours} {title} {description[:500]}".lower()
    if "deltid" in wh_src or "part-time" in wh_src or "part time" in wh_src or "extrajobb" in wh_src:
        parts.append("Part-time")
    elif "heltid" in wh_src or "full-time" in wh_src or "full time" in wh_src or working_hours:
        parts.append("Full-time" if "heltid" in wh_src or "full" in wh_src else working_hours)

    # Deduplicate preserving order
    clean: list[str] = []
    for p in parts:
        if p and p not in clean:
            clean.append(p)
    return " · ".join(clean[:3]) if clean else "Duration not specified"


def extract_skills(title: str, description: str) -> list[str]:
    text = f"{title} {description[:2500]}"
    found: list[str] = []
    for label, regex in COMPILED_SKILLS:
        if regex.search(text):
            found.append(label)
            if len(found) >= 6:
                break
    return found


def extract_summary(description: str) -> str:
    text = strip_html(description)
    if not text:
        return ""
    if len(text) <= 220:
        return text
    cut = text[:220]
    last_dot = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
    if last_dot >= 95:
        return cut[: last_dot + 1].strip()
    last_space = cut.rfind(" ")
    return (cut[:last_space] if last_space > 80 else cut).rstrip(" ,;:-") + "…"


STOCKHOLM_AREA_RE = re.compile(
    r"\b(stockholm\w*|solna|sundbyberg|kista|nacka|täby|danderyd|lidingö|huddinge|botkyrka|haninge|tyresö|järfälla|sollentuna|upplands[\s-]?väsby|upplands[\s-]?bro|vallentuna|sigtuna|märsta|arlanda|södertälje|värmdö|österåker|nynäshamn|ekerö|salem|norrtälje|bromma|kungsholmen|södermalm|östermalm|vasastan|barkarby|farsta|skärholmen|älvsjö|liljeholmen|hammarby|sickla|arenastaden|flemingsberg|tumba)\b",
    re.IGNORECASE,
)
REMOTE_RE = re.compile(
    r"\b(remote|distans|hemarbete|work\s+from\s+home|worldwide|europe|anywhere)\b",
    re.IGNORECASE,
)
HOUSING_OFFERED_RE = re.compile(
    r"\b(boende\s+ingår|fri\s+bostad|fritt\s+boende|gratis\s+boende|personalboende|personalbostad|vi\s+ordnar\s+boende|hjälper\s+(?:dig\s+)?med\s+boende|bostad\s+erbjuds|boende\s+erbjuds|free\s+housing|housing\s+(?:provided|included|offered)|accommodation\s+(?:provided|included|offered)|relocation\s+package|relocation\s+support)\b",
    re.IGNORECASE,
)


SUMMER_ROLE_RE = re.compile(
    r"\b(sommarjobb\w*|sommarpraktik\w*|sommarvikariat\w*|sommarstudent\w*|sommaranställning\w*|feriearbete\w*|sommar\s*202\d|summer\s+intern\w*|summer\s+job\w*|summer\s+student\w*|summer\s+202\d|juni\s*[-–]\s*augusti|june\s*[-–]\s*august)\b",
    re.IGNORECASE,
)


def enrich_job(
    job: dict[str, Any],
    raw_duration: str = "",
    working_hours: str = "",
    emp_type: str = "",
    apply_email: str = "",
) -> dict[str, Any]:
    title = job.get("title", "")
    desc = job.get("description", "")
    loc_text = f"{job.get('location', '')} {job.get('region', '')}"
    job["duration"] = job.get("duration") or extract_duration(
        title, desc, raw_duration, working_hours or job.get("employment_type", ""), emp_type
    )
    job["skills"] = job.get("skills") or extract_skills(title, desc)
    job["summary"] = job.get("summary") or extract_summary(desc)
    job["is_stockholm"] = bool(STOCKHOLM_AREA_RE.search(loc_text) or STOCKHOLM_AREA_RE.search(title))
    job["is_remote"] = bool(REMOTE_RE.search(loc_text) or REMOTE_RE.search(title))
    job["offers_housing"] = bool(HOUSING_OFFERED_RE.search(f"{title} {desc[:2500]}"))
    job["is_summer"] = bool(SUMMER_ROLE_RE.search(f"{title} {raw_duration} {desc[:1200]}"))
    job["requires_grad_degree"] = requires_graduate_degree(title, desc)
    edu_req, exp_req = extract_requirements(title, desc)
    job["education_req"] = edu_req
    job["experience_req"] = exp_req
    if apply_email and not job.get("apply_email"):
        job["apply_email"] = apply_email
    return job


def classify_job(title: str, description: str, hint: str = "") -> str:
    t = (title or "").lower()
    d = f"{t} {(description or '')[:700].lower()}"

    is_summer = bool(SUMMER_ROLE_RE.search(d))
    is_intern = bool(
        re.search(
            r"\b(intern|internship|praktik|praktikant|trainee|sommarjobb|sommarpraktik|exjobb|thesis|student\s+worker|summer\s+intern|student)\b",
            d,
        )
    )
    is_non_software_eng = bool(
        re.search(
            r"\b(nuclear|kärnkraft|mechanical|maskiningenjör|civil\s+engineer|byggingenjör|chemical\s+engineer|kemiingenjör|electrical\s+power|elkraft|hvac|vvs|process\s+engineer|manufacturing\s+engineer)\b",
            t,
        )
    )
    is_tech = (not is_non_software_eng) and bool(
        re.search(
            r"\b(software|developer|utvecklare|systemutvecklare|programmer|programmerare|coding|python|javascript|typescript|react|node\.?js|java\b|c\+\+|rust\b|ai\s+engineer|ml\s+engineer|machine\s+learning|llm\b|data\s+scien|data\s+engineer|backend|frontend|fullstack|full[\s-]?stack|devops|cloud\s+engineer|cyber\s*security|embedded\s+(?:software|systems?))\b",
            d,
        )
    )
    is_support = bool(
        re.search(
            r"\b(it[\s-]?support|teknisk\s+support|technical\s+support|servicedesk|service\s+desk|helpdesk|it[\s-]?tekniker|supporttekniker)\b",
            d,
        )
    )
    is_warehouse = bool(
        re.search(
            r"\b(lager|lagerarbetare|logistik|truckförare|terminalarbetare|warehouse|fulfillment|plockare|paketutdelare)\b",
            t + " " + (description or "")[:250].lower(),
        )
    )
    is_grocery = bool(
        re.search(
            r"\b(butik|butiksmedarbetare|kassa|ica\b|coop\b|willys|lidl|hemköp|livsmedel|dagligvaru|grocery|cashier)\b",
            t + " " + (description or "")[:250].lower(),
        )
    )
    is_restaurant = bool(
        re.search(
            r"\b(restaurang|kök|kock|barista|café|cafe|servering|servitör|diskare|kitchen|restaurant)\b",
            t + " " + (description or "")[:250].lower(),
        )
    )

    if is_summer:
        return "summer_internship"
    if is_intern and (is_tech or is_support):
        return "internship_tech"
    if is_support:
        return "it_support"
    if is_tech:
        return "coding_ai"
    if is_warehouse:
        return "warehouse"
    if is_grocery:
        return "grocery_retail"
    if is_restaurant:
        return "restaurant"
    return ""


def compute_baseline_score(job: dict[str, Any]) -> tuple[int, str]:
    cat = job.get("category", "")
    title_l = (job.get("title") or "").lower()
    loc_l = (job.get("location") or "").lower()
    desc_l = (job.get("description") or "")[:900].lower()

    score = 52
    reasons: list[str] = []

    if cat == "summer_internship":
        score = 90
        reasons.append("Summer student internship")
    elif cat == "internship_tech":
        score = 84
        reasons.append("Tech/AI internship")
    elif cat == "coding_ai":
        score = 74
        reasons.append("Coding/AI role")
    elif cat == "it_support":
        score = 70
        reasons.append("IT/Tech support")
    elif cat == "warehouse":
        score = 62
        reasons.append("Warehouse/logistics fallback")
    elif cat == "grocery_retail":
        score = 58
        reasons.append("Grocery/retail fallback")
    elif cat == "restaurant":
        score = 55
        reasons.append("Restaurant/café fallback")

    if re.search(r"\b(ai\b|artificial\s+intelligence|machine\s+learning|llm|python|full[\s-]?stack)\b", title_l + " " + desc_l):
        score += 7
        reasons.append("AI/Python keywords")

    if re.search(r"\b(intern|internship|praktik|trainee|sommarjobb|junior|student|exjobb)\b", title_l):
        score += 6
        if "Tech/AI internship" not in reasons:
            reasons.append("Entry/internship level")

    if re.search(r"\b(stockholm|solna|kista|sundbyberg|nacka|täby|huddinge|remote|distans)\b", loc_l):
        score += 4
        reasons.append("Stockholm/Remote")

    score = max(35, min(98, score))
    return score, " · ".join(reasons[:3]) or "Matched search criteria"


SWEDEN_LOC_RE = re.compile(
    r"\b(sweden|sverige|stockholm|solna|kista|sundbyberg|nacka|lidingö|gothenburg|göteborg|malmö|malmo|uppsala|linköping|linkoping|lund|borås|boras|luleå|lulea|kumla|västerås|örebro|nordic|emea|europe|remote|worldwide)\b",
    re.IGNORECASE,
)


def fetch_json(url: str, timeout: int = 15, extra_headers: dict[str, str] | None = None) -> Any:
    headers = {
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    }
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def fetch_text(url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "sv-SE,sv;q=0.9,en;q=0.8",
            "User-Agent": USER_AGENT,
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def ts_to_iso(val: Any) -> str:
    if not val:
        return ""
    if isinstance(val, (int, float)):
        ts = val / 1000.0 if val > 1e12 else float(val)
        try:
            return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat(timespec="seconds")[:19]
        except Exception:
            return ""
    return str(val)[:19]


def scrape_platsbanken() -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    seen_ad_ids: set[str] = set()

    for query, hint, limit in PLATSBANKEN_QUERIES:
        params = urllib.parse.urlencode(
            {
                "q": query,
                "limit": str(limit),
                "sort": "pubdate-desc",
            }
        )
        url = f"https://jobsearch.api.jobtechdev.se/search?{params}"
        try:
            data = fetch_json(url, timeout=20)
        except Exception as exc:
            print(f"Platsbanken query '{query}' failed: {exc}")
            continue

        for hit in data.get("hits") or []:
            ad_id = str(hit.get("id") or "")
            if ad_id and ad_id in seen_ad_ids:
                continue
            if ad_id:
                seen_ad_ids.add(ad_id)

            title = strip_html(hit.get("headline"))
            company = strip_html((hit.get("employer") or {}).get("name")) or "Employer"
            desc_obj = hit.get("description") or {}
            description = strip_html(desc_obj.get("text") or desc_obj.get("text_formatted") or "")
            occupation = strip_html((hit.get("occupation") or {}).get("label"))

            if not title or is_elderly_care(title, description, occupation) or is_senior_role(title):
                continue

            addr = hit.get("workplace_address") or {}
            municipality = strip_html(addr.get("municipality"))
            region = strip_html(addr.get("region"))
            location = municipality or region or "Sweden"

            app_details = hit.get("application_details") or {}
            apply_url = (
                app_details.get("url")
                or hit.get("webpage_url")
                or (f"https://arbetsformedlingen.se/platsbanken/annonser/{ad_id}" if ad_id else "")
            )
            apply_email = str(app_details.get("email") or "").strip()
            if not apply_url:
                continue

            published = str(hit.get("publication_date") or "")[:19]
            deadline = str(hit.get("application_deadline") or "")[:10]
            working_hours = strip_html((hit.get("working_hours_type") or {}).get("label"))
            raw_duration = strip_html((hit.get("duration") or {}).get("label"))
            emp_type_label = strip_html((hit.get("employment_type") or {}).get("label"))
            category = classify_job(title, description, hint)
            if not category:
                continue

            job = {
                "id": make_job_id(company, title, apply_url),
                "title": title,
                "company": company,
                "location": location,
                "region": region,
                "category": category,
                "source": "Platsbanken",
                "url": apply_url,
                "published_at": published,
                "deadline": deadline,
                "employment_type": working_hours,
                "description": description[:3500],
            }
            enrich_job(job, raw_duration=raw_duration, working_hours=working_hours, emp_type=emp_type_label, apply_email=apply_email)
            score, reason = compute_baseline_score(job)
            job["match_score"] = score
            job["match_reason"] = reason
            results.append(job)

    print(f"Platsbanken collected {len(results)} candidate postings.")
    return results


def scrape_eightfold() -> list[dict[str, Any]]:
    """Scrape Eightfold AI career portals (e.g. Ericsson jobs.ericsson.com)."""
    results: list[dict[str, Any]] = []
    queries = ["summer internship", "internship", "student", "AI", "software"]

    for host, domain, display_name in EIGHTFOLD_PORTALS:
        seen_pos_ids: set[str] = set()
        detail_fetches = 0
        referer = f"https://{host}/careers"

        for query in queries:
            positions: list[dict[str, Any]] = []
            endpoints = [
                f"https://{host}/api/apply/v2/jobs?domain={urllib.parse.quote(domain)}&location=Sweden&query={urllib.parse.quote(query)}&start=0&num=30&sort_by=relevance",
                f"https://{host}/api/pcsx/search?domain={urllib.parse.quote(domain)}&location=Sweden&query={urllib.parse.quote(query)}&start=0&sort_by=relevance",
            ]
            for ep in endpoints:
                try:
                    data = fetch_json(ep, timeout=18, extra_headers={"Referer": referer})
                    cand = data.get("positions") or (data.get("data") or {}).get("positions") or []
                    if cand:
                        positions = cand
                        break
                except Exception as exc:
                    print(f"Eightfold {host} ({query}) endpoint error: {exc}")

            for pos in positions:
                pos_id = str(pos.get("id") or pos.get("displayJobId") or "")
                if pos_id and pos_id in seen_pos_ids:
                    continue
                if pos_id:
                    seen_pos_ids.add(pos_id)

                title = strip_html(pos.get("name") or pos.get("title"))
                if not title or is_senior_role(title):
                    continue

                locs = pos.get("locations") or pos.get("standardizedLocations") or []
                loc_str = strip_html(pos.get("location") or (", ".join(str(x) for x in locs[:3]) if isinstance(locs, list) else "")) or "Sweden"
                if not SWEDEN_LOC_RE.search(loc_str):
                    continue

                description = strip_html(pos.get("job_description") or pos.get("description") or "")
                if not description and pos_id and detail_fetches < 25:
                    detail_fetches += 1
                    for detail_ep in (
                        f"https://{host}/api/apply/v2/jobs/{pos_id}?domain={urllib.parse.quote(domain)}",
                        f"https://{host}/api/pcsx/position_details?position_id={pos_id}&domain={urllib.parse.quote(domain)}",
                    ):
                        try:
                            ddata = fetch_json(detail_ep, timeout=14, extra_headers={"Referer": referer})
                            inner = ddata.get("data") if isinstance(ddata.get("data"), dict) else ddata
                            description = strip_html(inner.get("job_description") or inner.get("description") or "")
                            if description:
                                break
                        except Exception:
                            pass

                if is_elderly_care(title, description):
                    continue

                raw_url = pos.get("canonicalPositionUrl") or pos.get("positionUrl") or ""
                if raw_url.startswith("/"):
                    job_url = f"https://{host}{raw_url}"
                elif raw_url:
                    job_url = raw_url
                elif pos_id:
                    job_url = f"https://{host}/careers/job/{pos_id}"
                else:
                    continue

                category = classify_job(title, description, "summer_internship" if "summer" in query else "internship_tech")
                if not category and re.search(r"\b(intern|internship|student|trainee)\b", title, re.IGNORECASE):
                    category = "summer_internship" if SUMMER_ROLE_RE.search(title) else "internship_tech"
                if not category:
                    continue

                job = {
                    "id": make_job_id(display_name, title, job_url),
                    "title": title,
                    "company": display_name,
                    "location": loc_str,
                    "region": "Sweden",
                    "category": category,
                    "source": f"{display_name} Careers",
                    "url": job_url,
                    "published_at": ts_to_iso(pos.get("t_create") or pos.get("postedTs") or pos.get("t_update")),
                    "deadline": "",
                    "employment_type": strip_html(pos.get("work_location_option") or ""),
                    "description": description[:3500],
                }
                enrich_job(job)
                score, reason = compute_baseline_score(job)
                job["match_score"] = min(98, score + 5)
                job["match_reason"] = reason
                results.append(job)

    print(f"Eightfold direct portals collected {len(results)} candidate postings.")
    return results


def scrape_ashby() -> list[dict[str, Any]]:
    """Scrape public Ashby HQ job boards (Swedish & global AI startups)."""
    results: list[dict[str, Any]] = []

    for slug, display_name in ASHBY_COMPANIES:
        url = f"https://api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true"
        try:
            data = fetch_json(url, timeout=14)
        except Exception:
            continue

        for item in data.get("jobs") or []:
            title = strip_html(item.get("title"))
            if not title or is_senior_role(title):
                continue

            sec_locs = [strip_html((s or {}).get("location")) for s in (item.get("secondaryLocations") or []) if isinstance(s, dict)]
            primary_loc = strip_html(item.get("location"))
            workplace = strip_html(item.get("workplaceType"))
            all_locs = " · ".join([x for x in [primary_loc, *sec_locs, workplace] if x])
            if not SWEDEN_LOC_RE.search(all_locs):
                continue

            description = strip_html(item.get("descriptionPlain") or item.get("descriptionHtml") or "")
            if is_elderly_care(title, description):
                continue

            job_url = item.get("jobUrl") or item.get("applyUrl") or ""
            if not job_url:
                continue

            category = classify_job(title, description, "coding_ai")
            if category not in ("summer_internship", "internship_tech", "coding_ai", "it_support"):
                continue

            job = {
                "id": make_job_id(display_name, title, job_url),
                "title": title,
                "company": display_name,
                "location": primary_loc or ("Remote" if workplace.lower() == "remote" else "Sweden"),
                "region": "Sweden" if re.search(r"sweden|stockholm|göteborg|gothenburg|malmö", all_locs, re.I) else "Remote",
                "category": category,
                "source": f"{display_name} Careers",
                "url": job_url,
                "published_at": ts_to_iso(item.get("publishedAt")),
                "deadline": "",
                "employment_type": strip_html(item.get("employmentType")),
                "description": description[:3500],
            }
            enrich_job(job)
            score, reason = compute_baseline_score(job)
            job["match_score"] = min(98, score + 4)
            job["match_reason"] = reason
            results.append(job)

    print(f"Ashby direct boards collected {len(results)} candidate postings.")
    return results


def scrape_smartrecruiters() -> list[dict[str, Any]]:
    """Scrape public SmartRecruiters boards for major employers in Sweden."""
    results: list[dict[str, Any]] = []
    title_interest_re = re.compile(
        r"\b(summer|sommar|intern|internship|praktik|student|trainee|exjobb|thesis|junior|software|developer|utvecklare|programmer|engineer|data|ai\b|ml\b|it[\s-]?support|servicedesk|helpdesk|lager|warehouse|butik|store)\b",
        re.IGNORECASE,
    )

    for slug, display_name in SMARTRECRUITERS_COMPANIES:
        url = f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100"
        try:
            data = fetch_json(url, timeout=14)
        except Exception:
            continue

        detail_fetches = 0
        for item in data.get("content") or []:
            title = strip_html(item.get("name"))
            if not title or is_senior_role(title) or not title_interest_re.search(title):
                continue

            loc_obj = item.get("location") or {}
            country = str(loc_obj.get("country") or "").lower()
            city = strip_html(loc_obj.get("city"))
            region = strip_html(loc_obj.get("region"))
            is_rem = bool(loc_obj.get("remote"))
            loc_str = ", ".join([x for x in [city, region, "Sweden" if country == "se" else country.upper()] if x])
            if is_rem and "remote" not in loc_str.lower():
                loc_str = f"{loc_str} (Remote)" if loc_str else "Remote"

            if country != "se" and not SWEDEN_LOC_RE.search(loc_str):
                continue

            post_id = str(item.get("id") or "")
            job_url = f"https://jobs.smartrecruiters.com/{slug}/{post_id}" if post_id else ""
            description = ""
            ref_url = item.get("ref") or ""
            if ref_url and detail_fetches < 18:
                detail_fetches += 1
                try:
                    ddata = fetch_json(ref_url, timeout=12)
                    sections = ((ddata.get("jobAd") or {}).get("sections") or {})
                    parts = [
                        strip_html((sections.get(k) or {}).get("text"))
                        for k in ("jobDescription", "qualifications", "additionalInformation")
                    ]
                    description = " ".join([p for p in parts if p])
                    if ddata.get("postingUrl"):
                        job_url = ddata["postingUrl"]
                except Exception:
                    pass

            if not job_url or is_elderly_care(title, description):
                continue

            category = classify_job(title, description, "coding_ai")
            if not category:
                continue

            emp_type = strip_html((item.get("typeOfEmployment") or {}).get("label"))
            job = {
                "id": make_job_id(display_name, title, job_url),
                "title": title,
                "company": display_name,
                "location": city or loc_str or "Sweden",
                "region": region or "Sweden",
                "category": category,
                "source": f"{display_name} Careers",
                "url": job_url,
                "published_at": ts_to_iso(item.get("releasedDate")),
                "deadline": "",
                "employment_type": emp_type,
                "description": description[:3500],
            }
            enrich_job(job, working_hours=emp_type)
            score, reason = compute_baseline_score(job)
            job["match_score"] = min(98, score + 4)
            job["match_reason"] = reason
            results.append(job)

    print(f"SmartRecruiters direct boards collected {len(results)} candidate postings.")
    return results


def scrape_lever() -> list[dict[str, Any]]:
    """Scrape public Lever job boards for Swedish/Nordic tech companies."""
    results: list[dict[str, Any]] = []

    for slug, display_name in LEVER_COMPANIES:
        url = f"https://api.lever.co/v0/postings/{slug}?mode=json"
        try:
            data = fetch_json(url, timeout=14)
        except Exception:
            continue
        if not isinstance(data, list):
            continue

        for item in data:
            title = strip_html(item.get("text"))
            cats = item.get("categories") or {}
            location = strip_html(cats.get("location")) or "Sweden"
            workplace = strip_html(item.get("workplaceType"))
            loc_check = f"{location} {workplace}"
            if not title or not SWEDEN_LOC_RE.search(loc_check) or is_senior_role(title):
                continue

            list_parts = [
                f"{strip_html(l.get('text'))}: {strip_html(l.get('content'))}"
                for l in (item.get("lists") or [])
                if isinstance(l, dict)
            ]
            description = " ".join([strip_html(item.get("descriptionPlain") or item.get("description")), *list_parts]).strip()
            if is_elderly_care(title, description):
                continue

            job_url = item.get("hostedUrl") or item.get("applyUrl") or ""
            if not job_url:
                continue

            category = classify_job(title, description, "coding_ai")
            if category not in ("summer_internship", "internship_tech", "coding_ai", "it_support"):
                continue

            commitment = strip_html(cats.get("commitment"))
            job = {
                "id": make_job_id(display_name, title, job_url),
                "title": title,
                "company": display_name,
                "location": location,
                "region": "Sweden",
                "category": category,
                "source": f"{display_name} Careers",
                "url": job_url,
                "published_at": ts_to_iso(item.get("createdAt")),
                "deadline": "",
                "employment_type": commitment,
                "description": description[:3500],
            }
            enrich_job(job, working_hours=commitment)
            score, reason = compute_baseline_score(job)
            job["match_score"] = min(98, score + 4)
            job["match_reason"] = reason
            results.append(job)

    print(f"Lever direct boards collected {len(results)} candidate postings.")
    return results


def scrape_greenhouse() -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []

    for slug, display_name in GREENHOUSE_COMPANIES:
        url = f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true"
        try:
            data = fetch_json(url, timeout=14)
        except Exception:
            continue

        for item in data.get("jobs") or []:
            title = strip_html(item.get("title"))
            location = strip_html((item.get("location") or {}).get("name")) or "Sweden"
            if not title or not SWEDEN_LOC_RE.search(location) or is_senior_role(title):
                continue

            description = strip_html(item.get("content"))
            if is_elderly_care(title, description):
                continue

            job_url = item.get("absolute_url") or ""
            if not job_url:
                continue

            category = classify_job(title, description, "coding_ai")
            if category not in ("summer_internship", "internship_tech", "coding_ai", "it_support"):
                continue

            job = {
                "id": make_job_id(display_name, title, job_url),
                "title": title,
                "company": display_name,
                "location": location,
                "region": "Sweden",
                "category": category,
                "source": f"{display_name} Careers",
                "url": job_url,
                "published_at": str(item.get("updated_at") or "")[:19],
                "deadline": "",
                "employment_type": "",
                "description": description[:3500],
            }
            enrich_job(job)
            score, reason = compute_baseline_score(job)
            job["match_score"] = min(98, score + 4)  # Direct major company board bonus
            job["match_reason"] = reason
            results.append(job)

    print(f"Greenhouse direct boards collected {len(results)} candidate postings.")
    return results


def scrape_jobbsafari() -> list[dict[str, Any]]:
    """Scrape JobbSafari.se (aggregates Ericsson, Saab, and major Swedish company portals)."""
    results: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    ld_re = re.compile(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', re.IGNORECASE | re.DOTALL)

    for query, hint in JOBBSAFARI_QUERIES:
        url = f"https://jobbsafari.se/lediga-jobb?sok={urllib.parse.quote(query)}"
        try:
            page = fetch_text(url, timeout=16)
        except Exception as exc:
            print(f"JobbSafari query '{query}' failed: {exc}")
            continue

        postings: list[dict[str, Any]] = []
        for raw_ld in ld_re.findall(page):
            try:
                parsed = json.loads(raw_ld.strip())
            except Exception:
                continue
            nodes = parsed if isinstance(parsed, list) else [parsed]
            for node in nodes:
                if not isinstance(node, dict):
                    continue
                if node.get("@type") == "JobPosting":
                    postings.append(node)
                elif isinstance(node.get("itemListElement"), list):
                    for el in node["itemListElement"]:
                        item = el.get("item") if isinstance(el, dict) else None
                        if isinstance(item, dict) and item.get("@type") == "JobPosting":
                            postings.append(item)

        for p in postings:
            title = strip_html(p.get("title"))
            org = p.get("hiringOrganization") or {}
            company = strip_html(org.get("name") if isinstance(org, dict) else str(org)) or "Employer"
            description = strip_html(p.get("description"))
            job_url = str(p.get("url") or "")
            if job_url.startswith("/"):
                job_url = f"https://jobbsafari.se{job_url}"
            if not title or not job_url or job_url in seen_urls:
                continue
            seen_urls.add(job_url)

            if is_elderly_care(title, description) or is_senior_role(title):
                continue

            loc_obj = p.get("jobLocation") or {}
            if isinstance(loc_obj, list):
                loc_obj = loc_obj[0] if loc_obj else {}
            addr = loc_obj.get("address") if isinstance(loc_obj, dict) else {}
            location = strip_html((addr or {}).get("addressLocality") or (addr or {}).get("addressRegion")) or "Sweden"

            category = classify_job(title, description, hint)
            if not category:
                continue

            job = {
                "id": make_job_id(company, title, job_url),
                "title": title,
                "company": company,
                "location": location,
                "region": strip_html((addr or {}).get("addressRegion")) or "Sweden",
                "category": category,
                "source": "JobbSafari",
                "url": job_url,
                "published_at": str(p.get("datePosted") or "")[:19],
                "deadline": str(p.get("validThrough") or "")[:10],
                "employment_type": strip_html(str(p.get("employmentType") or "")),
                "description": description[:3500],
            }
            enrich_job(job)
            score, reason = compute_baseline_score(job)
            job["match_score"] = score
            job["match_reason"] = reason
            results.append(job)

    print(f"JobbSafari collected {len(results)} candidate postings.")
    return results


def scrape_remotive() -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    url = "https://remotive.com/api/remote-jobs?category=software-dev&limit=40"
    try:
        data = fetch_json(url, timeout=15)
    except Exception as exc:
        print(f"Remotive fetch failed: {exc}")
        return results

    europe_re = re.compile(r"\b(worldwide|europe|emea|sweden|anywhere|eu)\b", re.IGNORECASE)
    entry_re = re.compile(r"\b(intern|internship|junior|entry|graduate|ai\b|ml\b|python|support)\b", re.IGNORECASE)

    for item in data.get("jobs") or []:
        title = strip_html(item.get("title"))
        company = strip_html(item.get("company_name")) or "Remote Company"
        loc = strip_html(item.get("candidate_required_location")) or "Worldwide"
        if not title or not europe_re.search(loc) or not entry_re.search(title) or is_senior_role(title):
            continue

        description = strip_html(item.get("description"))
        if is_elderly_care(title, description):
            continue

        job_url = item.get("url") or ""
        if not job_url:
            continue

        category = classify_job(title, description, "coding_ai")
        if not category:
            continue
        job = {
            "id": make_job_id(company, title, job_url),
            "title": title,
            "company": company,
            "location": f"Remote ({loc})",
            "region": "Remote",
            "category": category,
            "source": "Remotive",
            "url": job_url,
            "published_at": str(item.get("publication_date") or "")[:19],
            "deadline": "",
            "employment_type": strip_html(item.get("job_type")),
            "description": description[:3500],
        }
        enrich_job(job)
        score, reason = compute_baseline_score(job)
        job["match_score"] = score
        job["match_reason"] = reason
        results.append(job)

    print(f"Remotive collected {len(results)} candidate postings.")
    return results


def deduplicate_jobs(candidates: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Deduplicate across platforms by normalized (company, title) and URL, preferring direct/richer entries."""
    by_key: dict[str, dict[str, Any]] = {}
    seen_urls: set[str] = set()

    def richness(j: dict[str, Any]) -> tuple[int, int]:
        is_direct = 1 if j.get("source") not in ("Platsbanken", "Remotive", "JobbSafari") else 0
        return (is_direct, len(j.get("description") or ""))

    for job in candidates:
        if is_elderly_care(job.get("title", ""), job.get("description", "")) or is_senior_role(job.get("title", "")):
            continue
        url_norm = str(job.get("url") or "").split("?")[0].rstrip("/").lower()
        key = dedupe_key(job.get("company", ""), job.get("title", ""))
        if not key:
            continue

        existing = by_key.get(key)
        if existing:
            if richness(job) > richness(existing):
                by_key[key] = job
            continue

        if url_norm and url_norm in seen_urls:
            continue
        if url_norm:
            seen_urls.add(url_norm)
        by_key[key] = job

    return list(by_key.values())


def scrape_spotify() -> list[dict[str, Any]]:
    """Scrape Spotify's public Life at Spotify JSON API for Sweden/Stockholm roles."""
    results: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    detail_fetches = 0

    for loc_param in ("stockholm", "sweden"):
        url = f"https://api-dot-new-spotifyjobs-com.nw.r.appspot.com/wp-json/animal/v1/job/search?l={loc_param}"
        try:
            data = fetch_json(url, timeout=16)
        except Exception as exc:
            print(f"Spotify API ({loc_param}) error: {exc}")
            continue

        for item in data.get("result") or []:
            jid = str(item.get("id") or "")
            if not jid or jid in seen_ids:
                continue
            seen_ids.add(jid)

            title = strip_html(item.get("text"))
            if not title or is_senior_role(title):
                continue

            locs = item.get("locations") or []
            loc_str = ", ".join(
                strip_html(l.get("location") if isinstance(l, dict) else str(l))
                for l in locs[:3]
            ) or "Stockholm, Sweden"

            job_url = f"https://www.lifeatspotify.com/jobs/{jid}"
            description = ""
            if detail_fetches < 20:
                detail_fetches += 1
                try:
                    ddata = fetch_json(
                        f"https://api-dot-new-spotifyjobs-com.nw.r.appspot.com/wp-json/animal/v1/job/{jid}",
                        timeout=12,
                    )
                    res_obj = ddata.get("result") if isinstance(ddata.get("result"), dict) else ddata
                    parts = [
                        strip_html(res_obj.get(k))
                        for k in ("description", "what_youll_do", "who_you_are", "where_youll_be")
                    ]
                    description = " ".join([p for p in parts if p])
                except Exception:
                    pass

            if is_elderly_care(title, description):
                continue

            category = classify_job(title, description, "internship_tech")
            if not category and re.search(r"\b(intern|internship|summer|student|trainee)\b", title, re.IGNORECASE):
                category = "summer_internship" if SUMMER_ROLE_RE.search(title) else "internship_tech"
            if not category:
                continue

            job = {
                "id": make_job_id("Spotify", title, job_url),
                "title": title,
                "company": "Spotify",
                "location": loc_str,
                "region": "Stockholm",
                "category": category,
                "source": "Spotify Careers",
                "url": job_url,
                "published_at": "",
                "deadline": "",
                "employment_type": strip_html((item.get("job_type") or {}).get("name") if isinstance(item.get("job_type"), dict) else str(item.get("job_type") or "")),
                "description": description[:3500],
            }
            enrich_job(job)
            score, reason = compute_baseline_score(job)
            job["match_score"] = min(98, score + 5)
            job["match_reason"] = reason
            results.append(job)

    print(f"Spotify direct portal collected {len(results)} candidate postings.")
    return results


def scrape_successfactors() -> list[dict[str, Any]]:
    """Scrape SAP SuccessFactors RMK portals (Scania, Volvo Cars, Volvo Group)."""
    results: list[dict[str, Any]] = []
    queries = ["summer", "sommarjobb", "internship", "student", "software"]
    link_re = re.compile(
        r'<a[^>]+href=["\'](/job/[^"\']+)["\'][^>]*>(.*?)</a>',
        re.IGNORECASE | re.DOTALL,
    )
    ld_re = re.compile(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', re.IGNORECASE | re.DOTALL)
    desc_re = re.compile(r'class=["\'][^"\']*jobdescription[^"\']*["\'][^>]*>(.*?)</(?:span|div)>', re.IGNORECASE | re.DOTALL)
    loc_re = re.compile(r'class=["\'][^"\']*jobGeoLocation[^"\']*["\'][^>]*>(.*?)</(?:span|div)>', re.IGNORECASE | re.DOTALL)

    for host, display_name in SUCCESSFACTORS_PORTALS:
        seen_paths: set[str] = set()
        detail_fetches = 0

        for q in queries:
            url = f"https://{host}/search/?q={urllib.parse.quote(q)}&locationsearch=Sweden"
            try:
                page = fetch_text(url, timeout=16)
            except Exception as exc:
                print(f"SuccessFactors {host} ({q}) error: {exc}")
                continue

            for path, raw_title in link_re.findall(page):
                clean_path = path.split("?")[0]
                if clean_path in seen_paths:
                    continue
                title = strip_html(raw_title)
                if not title or len(title) < 4 or is_senior_role(title):
                    continue
                seen_paths.add(clean_path)

                job_url = f"https://{host}{clean_path}"
                description = ""
                location = "Sweden"
                published = ""

                if detail_fetches < 16:
                    detail_fetches += 1
                    try:
                        dpage = fetch_text(job_url, timeout=14)
                        for raw_ld in ld_re.findall(dpage):
                            try:
                                parsed = json.loads(raw_ld.strip())
                                node = parsed[0] if isinstance(parsed, list) and parsed else parsed
                                if isinstance(node, dict) and node.get("@type") == "JobPosting":
                                    description = strip_html(node.get("description"))
                                    published = str(node.get("datePosted") or "")[:19]
                                    loc_obj = node.get("jobLocation") or {}
                                    if isinstance(loc_obj, list):
                                        loc_obj = loc_obj[0] if loc_obj else {}
                                    addr = loc_obj.get("address") if isinstance(loc_obj, dict) else {}
                                    loc_cand = strip_html((addr or {}).get("addressLocality") or (addr or {}).get("addressRegion"))
                                    if loc_cand:
                                        location = loc_cand
                                    break
                            except Exception:
                                continue
                        if not description:
                            dm = desc_re.search(dpage)
                            if dm:
                                description = strip_html(dm.group(1))
                        if location == "Sweden":
                            lm = loc_re.search(dpage)
                            if lm:
                                location = strip_html(lm.group(1)) or "Sweden"
                    except Exception:
                        pass

                if is_elderly_care(title, description):
                    continue
                if not SWEDEN_LOC_RE.search(f"{location} {title} {clean_path}"):
                    continue

                category = classify_job(title, description, "summer_internship" if q in ("summer", "sommarjobb") else "internship_tech")
                if not category and re.search(r"\b(summer|sommar|intern|internship|student|trainee)\b", title, re.IGNORECASE):
                    category = "summer_internship" if SUMMER_ROLE_RE.search(title) else "internship_tech"
                if not category:
                    continue

                job = {
                    "id": make_job_id(display_name, title, job_url),
                    "title": title,
                    "company": display_name,
                    "location": location,
                    "region": "Sweden",
                    "category": category,
                    "source": f"{display_name} Careers",
                    "url": job_url,
                    "published_at": published,
                    "deadline": "",
                    "employment_type": "",
                    "description": description[:3500],
                }
                enrich_job(job)
                score, reason = compute_baseline_score(job)
                job["match_score"] = min(98, score + 5)
                job["match_reason"] = reason
                results.append(job)

    print(f"SuccessFactors direct portals (Scania/Volvo) collected {len(results)} candidate postings.")
    return results


def scrape_saab() -> list[dict[str, Any]]:
    """Scrape Saab's career portal (www.saab.com/career/job-opportunities)."""
    results: list[dict[str, Any]] = []
    seen_slugs: set[str] = set()
    queries = ["summer", "sommarjobb", "internship", "student"]
    slug_re = re.compile(r'href=["\'](/career/job-opportunities/[a-z0-9][a-z0-9_-]{4,})["\']', re.IGNORECASE)
    ld_re = re.compile(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', re.IGNORECASE | re.DOTALL)
    h1_re = re.compile(r"<h1[^>]*>(.*?)</h1>", re.IGNORECASE | re.DOTALL)
    main_re = re.compile(r"<main[^>]*>(.*?)</main>", re.IGNORECASE | re.DOTALL)
    detail_fetches = 0

    for q in queries:
        url = f"https://www.saab.com/career/job-opportunities?query={urllib.parse.quote(q)}"
        try:
            page = fetch_text(url, timeout=16)
        except Exception as exc:
            print(f"Saab career query '{q}' failed: {exc}")
            continue

        for path in slug_re.findall(page):
            clean_path = path.split("?")[0].rstrip("/")
            if clean_path in seen_slugs or detail_fetches >= 18:
                continue
            seen_slugs.add(clean_path)
            detail_fetches += 1

            job_url = f"https://www.saab.com{clean_path}"
            title = ""
            description = ""
            location = "Sweden"
            published = ""

            try:
                dpage = fetch_text(job_url, timeout=14)
                for raw_ld in ld_re.findall(dpage):
                    try:
                        parsed = json.loads(raw_ld.strip())
                        node = parsed[0] if isinstance(parsed, list) and parsed else parsed
                        if isinstance(node, dict) and node.get("@type") == "JobPosting":
                            title = strip_html(node.get("title"))
                            description = strip_html(node.get("description"))
                            published = str(node.get("datePosted") or "")[:19]
                            loc_obj = node.get("jobLocation") or {}
                            if isinstance(loc_obj, list):
                                loc_obj = loc_obj[0] if loc_obj else {}
                            addr = loc_obj.get("address") if isinstance(loc_obj, dict) else {}
                            loc_cand = strip_html((addr or {}).get("addressLocality") or (addr or {}).get("addressRegion"))
                            if loc_cand:
                                location = loc_cand
                            break
                    except Exception:
                        continue
                if not title:
                    hm = h1_re.search(dpage)
                    if hm:
                        title = strip_html(hm.group(1))
                if not description:
                    mm = main_re.search(dpage)
                    if mm:
                        description = strip_html(mm.group(1))
            except Exception:
                continue

            if not title or is_senior_role(title) or is_elderly_care(title, description):
                continue

            category = classify_job(title, description, "summer_internship" if q in ("summer", "sommarjobb") else "internship_tech")
            if not category and re.search(r"\b(summer|sommar|intern|internship|student|trainee)\b", title, re.IGNORECASE):
                category = "summer_internship" if SUMMER_ROLE_RE.search(title) else "internship_tech"
            if not category:
                continue

            job = {
                "id": make_job_id("Saab", title, job_url),
                "title": title,
                "company": "Saab",
                "location": location,
                "region": "Sweden",
                "category": category,
                "source": "Saab Careers",
                "url": job_url,
                "published_at": published,
                "deadline": "",
                "employment_type": "",
                "description": description[:3500],
            }
            enrich_job(job)
            score, reason = compute_baseline_score(job)
            job["match_score"] = min(98, score + 5)
            job["match_reason"] = reason
            results.append(job)

    print(f"Saab direct portal collected {len(results)} candidate postings.")
    return results


def notify_high_match_jobs(new_jobs: list[dict[str, Any]]) -> None:
    """Optionally trigger Cloudflare /api/push broadcast when new eligible internships appear."""
    notify_url = os.environ.get("JOBS_PUSH_NOTIFY_URL", "").strip()
    notify_secret = os.environ.get("PUSH_NOTIFY_SECRET", "").strip()
    if not notify_url or not new_jobs:
        return

    top = sorted(
        new_jobs,
        key=lambda j: (
            1 if j.get("category") == "summer_internship" else 0,
            j.get("match_score", 0),
        ),
        reverse=True,
    )[0]
    prefix = "☀️ New Summer Internship" if top.get("category") == "summer_internship" else "🎯 New Job Match"
    extra = f" (+{len(new_jobs) - 1} more)" if len(new_jobs) > 1 else ""
    job_id = str(top.get("id") or "").strip()
    target_url = f"/jobs.html?job={urllib.parse.quote(job_id)}" if job_id else "/jobs.html"
    payload = json.dumps(
        {
            "action": "notify_job",
            "secret": notify_secret,
            "title": f"{prefix}: {top.get('company')}{extra}",
            "body": f"{top.get('title')} ({top.get('location')})",
            "url": target_url,
            "count": len(new_jobs),
        }
    ).encode("utf-8")

    try:
        req = urllib.request.Request(
            notify_url,
            data=payload,
            method="POST",
            headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            print(f"Triggered job push alert (HTTP {resp.status}).")
    except Exception as exc:
        print(f"Job push alert skipped: {exc}")


def update_jobs(output_path: Path = JOBS_PATH) -> None:
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat(timespec="seconds")
    cutoff_iso = (now - timedelta(days=RETENTION_DAYS)).strftime("%Y-%m-%d")
    today_iso = now.strftime("%Y-%m-%d")

    existing_jobs: list[dict[str, Any]] = []
    if output_path.exists():
        try:
            old_data = json.loads(output_path.read_text(encoding="utf-8"))
            if isinstance(old_data.get("jobs"), list):
                existing_jobs = old_data["jobs"]
        except Exception as exc:
            print(f"Could not read existing {output_path}: {exc}")

    existing_ids = {j.get("id") for j in existing_jobs if j.get("id")}

    # Collect fresh postings from all open sources
    fresh = (
        scrape_eightfold()
        + scrape_spotify()
        + scrape_successfactors()
        + scrape_saab()
        + scrape_ashby()
        + scrape_smartrecruiters()
        + scrape_lever()
        + scrape_greenhouse()
        + scrape_jobbsafari()
        + scrape_platsbanken()
        + scrape_remotive()
    )

    # Stamp first_seen on fresh jobs
    for j in fresh:
        j["first_seen"] = today_iso
        j["is_new"] = j["id"] not in existing_ids

    # Keep unexpired existing jobs within retention window
    retained: list[dict[str, Any]] = []
    for old in existing_jobs:
        if is_elderly_care(old.get("title", ""), old.get("description", "")) or is_senior_role(old.get("title", "")):
            continue
        deadline = str(old.get("deadline") or "")[:10]
        if deadline and deadline < today_iso:
            continue
        seen_date = str(old.get("first_seen") or old.get("published_at") or "")[:10]
        if seen_date and seen_date < cutoff_iso:
            continue
        old["is_new"] = False
        enrich_job(old)
        retained.append(old)

    # Deduplicate fresh + retained (fresh wins on ties if richer/newer)
    merged = deduplicate_jobs(fresh + retained)

    # Sort: prioritize summer & tech internships, then match_score, then newest published_at
    def sort_key(j: dict[str, Any]) -> tuple[int, int, str]:
        cat_prio = 2 if j.get("category") == "summer_internship" else (1 if j.get("category") == "internship_tech" else 0)
        return (
            cat_prio,
            j.get("match_score", 0),
            str(j.get("published_at") or j.get("first_seen") or ""),
        )

    merged.sort(key=sort_key, reverse=True)
    merged = merged[:MAX_JOBS]

    exp_warn_re = re.compile(r"\b([2-9]\d*\+?|\d+\s*[–-]\s*[2-9]|several|multiple)\s*(?:yrs?|years?)", re.IGNORECASE)
    new_high_matches = [
        j for j in merged
        if j.get("is_new")
        and not j.get("requires_grad_degree")
        and not exp_warn_re.search(j.get("experience_req") or "")
        and (j.get("is_stockholm") or j.get("is_remote") or j.get("offers_housing"))
        and (
            j.get("category") in ("summer_internship", "internship_tech")
            or (j.get("category") in ("coding_ai", "it_support") and j.get("match_score", 0) >= 85)
        )
    ]

    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "updated_at": now_iso,
        "total": len(merged),
        "new_count": sum(1 for j in merged if j.get("is_new")),
        "sources": [
            "Direct Company Portals (Ericsson, Spotify, Scania, Volvo, Saab, Ashby, SmartRecruiters, Lever, Greenhouse)",
            "Platsbanken (Arbetsförmedlingen)",
            "JobbSafari.se",
            "Remotive",
        ],
        "jobs": merged,
    }
    output_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {len(merged)} deduplicated jobs to {output_path} ({payload['new_count']} new).")

    if new_high_matches:
        notify_high_match_jobs(new_high_matches)


if __name__ == "__main__":
    update_jobs()
