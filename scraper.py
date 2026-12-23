"""Scrape curated AI (TLDR AI + tech RSS) and Swedish news (Omni + SVT), deduplicate, summarize/translate to Russian, and save edition.json."""

from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urljoin, urlparse, urlunparse

import feedparser
import requests
import trafilatura
from bs4 import BeautifulSoup
from dotenv import load_dotenv

SVT_BASE_URL = "https://www.svt.se"
SVT_HOME_URL = "https://www.svt.se/nyheter"
OMNI_RSS_URL = "https://omni.se/rss.xml"
SVD_RSS_URL = "https://www.svd.se/feed/articles.rss"
AFTONBLADET_RSS_URL = "https://rss.aftonbladet.se/rss2/small/pages/sections/nyheter/"
TLDR_AI_ARCHIVES_URL = "https://tldr.tech/ai/archives"
BENCHLM_OVERALL_URL = "https://benchlm.ai/"
BENCHLM_CODING_URL = "https://benchlm.ai/coding"
BENCHLEADER_ERDOS_URL = "https://www.benchleader.com/benchmarks/frontiermath_erdos"
HPS_ROBOTS_URL = "https://humanoid.press/hps-global-leaderboard/"
AI_RSS_FEEDS = [
    ("The Decoder", "https://the-decoder.com/feed/"),
    ("TechCrunch AI", "https://techcrunch.com/category/artificial-intelligence/feed/"),
    ("The Verge AI", "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml"),
    ("Ars Technica AI", "https://arstechnica.com/ai/feed/"),
    ("The Guardian AI", "https://www.theguardian.com/technology/artificialintelligenceai/rss"),
    ("VentureBeat AI", "https://venturebeat.com/category/ai/feed/"),
    ("Wired AI", "https://www.wired.com/feed/tag/ai/latest/rss"),
    ("MIT Tech Review", "https://www.technologyreview.com/topic/artificial-intelligence/feed"),
]
WORLD_RSS_FEEDS = [
    ("BBC World", "https://feeds.bbci.co.uk/news/world/rss.xml"),
    ("BBC US", "https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml"),
    ("The Guardian World", "https://www.theguardian.com/world/rss"),
    ("The Guardian US", "https://www.theguardian.com/us-news/rss"),
    ("NPR World", "https://feeds.npr.org/1004/rss.xml"),
]

AI_TARGET = 10
WORLD_TARGET = 7
SWEDEN_TARGET = 7
CULTURE_TARGET = 3
MAX_AI_ARTICLES = 14
MAX_NEWS_ARTICLES = 20
RETENTION_DAYS = 2
MAX_TOTAL_ARTICLES = AI_TARGET + WORLD_TARGET + SWEDEN_TARGET + CULTURE_TARGET

AI_TECH_ROUTING_RE = re.compile(
    r"\b(ai|a\.i\.|artificial intelligence|artificiell intelligens|openai|anthropic|"
    r"claude|chatgpt|gemini|deepseek|nvidia|semiconductor|microchip|chips?|gpu|"
    r"cyberattack|cybersecurity|cyber|hacker|ransomware|robot|robotics|humanoid|"
    r"big tech|apple|google|microsoft|meta|tesla|spacex|tiktok|data center|datacenter)\b",
    re.IGNORECASE,
)

MIN_ARTICLE_CHARS = 180
MAX_INPUT_CHARS = 8000
REQUEST_TIMEOUT = 20
DEFAULT_MODEL = "gemini-3.8-flash"
FALLBACK_MODELS = [
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-4-hydrogen",
]
OUTPUT_PATH = Path("public/data/edition.json")
LEADERBOARDS_PATH = Path("public/data/leaderboards.json")

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9,sv-SE;q=0.8",
}

EXCLUDED_SVT_SEGMENTS = {
    "amne",
    "arkiv",
    "kontakt",
    "min-lista",
    "nyhetsbrev",
    "om",
    "sahar-arbetar-svt",
    "senaste",
    "tema",
    "tipsa",
    "video",
}

BOILERPLATE_RE = re.compile(
    r"(aktivera javascript|enable javascript|requires javascript|"
    r"javascript is disabled|your browser does not support|"
    r"accept cookies|cookie policy|subscribe to continue)",
    re.IGNORECASE,
)


def fetch_html(url: str) -> tuple[str, str]:
    """Fetch a URL and return (final_url, html_text)."""
    resp = requests.get(url, headers=HEADERS, timeout=REQUEST_TIMEOUT, allow_redirects=True)
    resp.raise_for_status()
    resp.encoding = resp.apparent_encoding or "utf-8"
    return resp.url, resp.text


def parse_rss_with_timeout(url: str):
    """Fetch an RSS feed with an explicit timeout before parsing."""
    resp = requests.get(url, headers=HEADERS, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    return feedparser.parse(resp.content)


def clean_extracted_text(text: str) -> str:
    """Remove JavaScript/cookie boilerplate lines and cap excessive length."""
    cleaned_lines = [
        line.strip()
        for line in text.splitlines()
        if line.strip() and not BOILERPLATE_RE.search(line)
    ]
    cleaned = "\n\n".join(cleaned_lines)
    if len(cleaned) > MAX_INPUT_CHARS:
        cleaned = cleaned[:MAX_INPUT_CHARS].rsplit(" ", 1)[0]
    return cleaned.strip()


def is_svt_article_path(path: str) -> bool:
    """Return True if a path is a standard SVT Nyheter text article (skipping videos & liveblogs)."""
    if not path.startswith("/nyheter/"):
        return False

    parts = [p for p in path.split("/") if p]
    if len(parts) < 3 or parts[0] != "nyheter":
        return False

    section = parts[1].lower()
    slug = parts[-1].lower()
    if section in EXCLUDED_SVT_SEGMENTS or slug in EXCLUDED_SVT_SEGMENTS:
        return False
    # Skip liveblogs ("senaste-nytt-...") which are giant fragmented feeds.
    if slug.startswith("senaste-nytt"):
        return False
    if section == "lokalt":
        return len(parts) >= 4
    return True


def extract_svt_article_urls(html: str, limit: int = 8) -> list[str]:
    """Extract top SVT Nyheter article URLs in top-to-bottom homepage DOM order."""
    soup = BeautifulSoup(html, "html.parser")
    container = soup.find("main") or soup

    urls: list[str] = []
    seen: set[str] = set()

    for anchor in container.find_all("a", href=True):
        if anchor.find_parent(["nav", "header", "footer", "aside"]):
            continue

        absolute = urljoin(SVT_BASE_URL, anchor["href"].strip())
        parsed = urlparse(absolute)
        if parsed.netloc not in {"www.svt.se", "svt.se"}:
            continue
        if not is_svt_article_path(parsed.path):
            continue

        clean_url = urlunparse(("https", "www.svt.se", parsed.path.rstrip("/"), "", "", ""))
        if clean_url in seen:
            continue
        seen.add(clean_url)
        urls.append(clean_url)
        if len(urls) >= limit:
            break

    return urls


BAD_IMAGE_PATTERNS = (
    ".svg",
    ".ico",
    "favicon",
    "logo",
    "avatar",
    "placeholder",
    "default-image",
    "sprite",
    "1x1",
    "pixel",
    "blank.",
    "gravatar",
)


def clean_image_url(url: str | None, base_url: str = "") -> str:
    """Validate and normalize an article hero image URL, filtering out logos/icons."""
    if not url:
        return ""
    candidate = urljoin(base_url, url.strip()) if base_url else url.strip()
    parsed = urlparse(candidate)
    if parsed.scheme != "https" or not parsed.netloc:
        return ""
    lowered = candidate.lower()
    if any(bad in lowered for bad in BAD_IMAGE_PATTERNS):
        return ""
    return candidate


def extract_rss_image(entry, base_url: str = "") -> str:
    """Extract an image URL from RSS media_content, media_thumbnail, or enclosures."""
    for media in getattr(entry, "media_content", None) or []:
        img = clean_image_url(media.get("url"), base_url)
        if img:
            return img
    for thumb in getattr(entry, "media_thumbnail", None) or []:
        img = clean_image_url(thumb.get("url"), base_url)
        if img:
            return img
    for enc in getattr(entry, "enclosures", None) or []:
        if str(enc.get("type", "")).startswith("image/"):
            img = clean_image_url(enc.get("href") or enc.get("url"), base_url)
            if img:
                return img
    return ""


def fetch_svt_candidates(limit: int = 6) -> list[dict]:
    """Fetch top SVT Nyheter text articles."""
    try:
        _, html = fetch_html(SVT_HOME_URL)
        urls = extract_svt_article_urls(html, limit=limit)
    except Exception as exc:
        print(f"  SVT homepage fetch failed: {exc}")
        return []

    candidates: list[dict] = []
    for url in urls:
        try:
            final_url, title, body, date_str, image_url = extract_article_content(url)
            if len(body) < MIN_ARTICLE_CHARS:
                continue
            if not title:
                title = Path(urlparse(url).path).name.replace("-", " ").capitalize()
            candidates.append(
                {
                    "category": "sweden",
                    "source": "SVT Nyheter",
                    "title": title,
                    "url": final_url,
                    "date": date_str,
                    "body": body,
                    "image": image_url,
                }
            )
        except Exception as exc:
            print(f"  Skipping SVT {url}: {exc}")
    return candidates


def fetch_swedish_rss_candidates(source_name: str, feed_url: str, limit: int = 5) -> list[dict]:
    """Fetch recent Swedish news items from a public RSS feed."""
    try:
        feed = parse_rss_with_timeout(feed_url)
    except Exception as exc:
        print(f"  {source_name} RSS fetch failed: {exc}")
        return []

    candidates: list[dict] = []
    seen: set[str] = set()
    for entry in feed.entries:
        url = (getattr(entry, "link", "") or "").strip()
        title = (getattr(entry, "title", "") or "").strip()
        if not url or not title or url in seen:
            continue
        path_lower = urlparse(url).path.lower()
        if any(skip in path_lower for skip in ("/video", "/tv/", "/podcast", "/sportbladet")):
            continue
        seen.add(url)

        date_str = parse_rss_date(entry)
        summary_html = getattr(entry, "summary", "") or getattr(entry, "description", "") or ""
        rss_summary = BeautifulSoup(summary_html, "html.parser").get_text(" ", strip=True)
        image_url = extract_rss_image(entry, url)

        body = ""
        try:
            _, extracted_title, extracted_body, extracted_date, extracted_image = extract_article_content(url)
            if len(extracted_body) >= MIN_ARTICLE_CHARS:
                body = extracted_body
                title = extracted_title or title
                date_str = extracted_date or date_str
            if extracted_image:
                image_url = extracted_image
        except Exception:
            pass

        if not body and len(rss_summary) >= 80:
            body = clean_extracted_text(rss_summary)
        if not body:
            continue

        candidates.append(
            {
                "category": "sweden",
                "source": source_name,
                "title": title,
                "url": url,
                "date": date_str,
                "body": body,
                "image": image_url,
            }
        )
        if len(candidates) >= limit:
            break

    return candidates


def fetch_tldr_ai_candidates(limit: int = 5) -> list[dict]:
    """Scrape the latest TLDR AI newsletter issue(s) for curated, non-duplicate AI stories."""
    try:
        _, archive_html = fetch_html(TLDR_AI_ARCHIVES_URL)
    except Exception as exc:
        print(f"  TLDR AI archives fetch failed: {exc}")
        return []

    soup = BeautifulSoup(archive_html, "html.parser")
    issue_links: list[tuple[str, str]] = []
    seen_issues: set[str] = set()

    for a in soup.find_all("a", href=True):
        href = a["href"].strip()
        match = re.search(r"/ai/(\d{4}-\d{2}-\d{2})$", href)
        if not match:
            continue
        issue_url = urljoin("https://tldr.tech", href)
        if issue_url in seen_issues:
            continue
        seen_issues.add(issue_url)
        issue_links.append((match.group(1), issue_url))
        if len(issue_links) >= 2:
            break

    candidates: list[dict] = []
    seen_urls: set[str] = set()

    for issue_date, issue_url in issue_links:
        try:
            _, issue_html = fetch_html(issue_url)
        except Exception as exc:
            print(f"  TLDR AI issue fetch failed ({issue_url}): {exc}")
            continue

        issue_soup = BeautifulSoup(issue_html, "html.parser")
        for article_el in issue_soup.find_all("article"):
            link = article_el.find("a", href=True)
            if not link:
                continue
            raw_title = link.get_text(" ", strip=True)
            if not raw_title or "(sponsor)" in raw_title.lower():
                continue

            # Strip trailing "(4 minute read)" / "(GitHub Repo)" tags from the headline.
            title = re.sub(r"\s*\([^)]*(?:read|repo|website|sponsor)[^)]*\)\s*$", "", raw_title, flags=re.IGNORECASE).strip()
            story_url = urljoin(issue_url, link["href"].strip())
            if not story_url or story_url in seen_urls:
                continue

            # Extract the TLDR summary text right below the headline.
            summary_parts = [
                el.get_text(" ", strip=True)
                for el in article_el.find_all(["div", "p"])
                if el.get_text(" ", strip=True) and el.get_text(" ", strip=True) != raw_title
            ]
            # Deduplicate nested container text while keeping order.
            summary = ""
            for part in summary_parts:
                if len(part) > len(summary) and raw_title not in part:
                    summary = part
            if not summary:
                full = article_el.get_text(" ", strip=True)
                summary = full.replace(raw_title, "", 1).strip()

            summary = clean_extracted_text(summary)
            if len(summary) < 80:
                continue

            seen_urls.add(story_url)
            candidates.append(
                {
                    "category": "ai",
                    "source": "TLDR AI",
                    "title": title or raw_title,
                    "url": story_url,
                    "date": issue_date,
                    "body": summary,
                }
            )
            if len(candidates) >= limit:
                return candidates

    return candidates


def parse_rss_date(entry) -> str:
    """Extract YYYY-MM-DD from an RSS entry if present."""
    published = getattr(entry, "published", "") or getattr(entry, "updated", "")
    if not published:
        return ""
    try:
        return parsedate_to_datetime(published).date().isoformat()
    except (TypeError, ValueError):
        return published[:10]


def fetch_multi_rss_candidates(
    feeds: list[tuple[str, str]], category: str, per_feed: int = 2
) -> list[dict]:
    """Fetch recent articles across publisher RSS feeds (skipping podcasts/videos/liveblogs)."""
    candidates: list[dict] = []
    seen: set[str] = set()

    for source_name, feed_url in feeds:
        try:
            feed = parse_rss_with_timeout(feed_url)
        except Exception as exc:
            print(f"  {category.upper()} RSS error ({source_name}): {exc}")
            continue

        added_from_feed = 0
        for entry in feed.entries[:6]:
            url = (getattr(entry, "link", "") or "").strip()
            if not url or url in seen:
                continue
            path_lower = urlparse(url).path.lower()
            if any(skip in path_lower for skip in ("/podcast", "/video", "/videos", "/live", "/audio")):
                continue
            seen.add(url)

            try:
                final_url, extracted_title, body, extracted_date, extracted_image = extract_article_content(url)
                if len(body) < MIN_ARTICLE_CHARS:
                    continue
                image_url = extracted_image or extract_rss_image(entry, final_url)
                candidates.append(
                    {
                        "category": category,
                        "source": source_name,
                        "title": extracted_title or (getattr(entry, "title", "") or "").strip(),
                        "url": final_url,
                        "date": extracted_date or parse_rss_date(entry),
                        "body": body,
                        "image": image_url,
                    }
                )
                added_from_feed += 1
                if added_from_feed >= per_feed:
                    break
            except Exception as exc:
                print(f"  Skipping {category} {url}: {exc}")

    return candidates


def extract_article_content(url: str) -> tuple[str, str, str, str, str]:
    """Return (final_url, title, clean_body, date, image_url) extracted with trafilatura."""
    final_url, html = fetch_html(url)
    metadata = trafilatura.extract_metadata(html, default_url=final_url)
    body = (
        trafilatura.extract(
            html,
            url=final_url,
            include_comments=False,
            include_tables=False,
            output_format="txt",
        )
        or ""
    ).strip()

    title = (metadata.title or "").strip() if metadata else ""
    date_str = (metadata.date or "").strip() if metadata else ""
    image_url = clean_image_url(metadata.image, final_url) if metadata and metadata.image else ""
    return final_url, title, clean_extracted_text(body), date_str, image_url


def get_model_candidates(primary_model: str) -> list[str]:
    """Return an ordered deduplicated list of Gemini models to try."""
    models = [primary_model, *FALLBACK_MODELS]
    seen: set[str] = set()
    ordered: list[str] = []
    for m in models:
        if m and m not in seen:
            seen.add(m)
            ordered.append(m)
    return ordered


def call_gemini_json(client, model: str, prompt: str) -> tuple[dict, str]:
    """Call Gemini with automatic free-tier model fallback on 503/429/404."""
    from google.genai import types

    last_exc: Exception | None = None
    for candidate in get_model_candidates(model):
        try:
            response = client.models.generate_content(
                model=candidate,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    thinking_config=types.ThinkingConfig(thinking_level="LOW"),
                ),
            )
            return json.loads(response.text), candidate
        except Exception as exc:
            last_exc = exc
            msg = str(exc)
            if any(code in msg for code in ("503", "429", "404", "UNAVAILABLE", "RESOURCE_EXHAUSTED")):
                print(f"  Model {candidate} unavailable ({msg[:110]}); trying next model...")
                continue
            raise

    assert last_exc is not None
    raise last_exc


def enforce_source_diversity(
    items: list[dict], target: int, max_per_source: int = 2
) -> list[dict]:
    """Select up to target items while capping how many come from any single source."""
    picked: list[dict] = []
    counts: dict[str, int] = {}
    overflow: list[dict] = []

    for item in items:
        src = item["source"]
        if counts.get(src, 0) < max_per_source:
            picked.append(item)
            counts[src] = counts.get(src, 0) + 1
            if len(picked) >= target:
                return picked
        else:
            overflow.append(item)

    # Only fill remaining slots from overflow if there aren't enough diverse sources.
    for item in overflow:
        if len(picked) >= target:
            break
        picked.append(item)
    return picked


def select_distinct_stories(
    client,
    model: str,
    candidates: list[dict],
    target: int,
    label: str,
    max_per_source: int = 2,
    extra_rules: str = "",
) -> tuple[list[dict], str]:
    """Use Gemini to pick the biggest, freshest, non-duplicate stories across diverse sources."""
    if len(candidates) <= target:
        return enforce_source_diversity(candidates, target, max_per_source=max_per_source), model

    numbered = "\n".join(
        f"{idx}. [{c['source']} | {len(c.get('body', ''))} chars] ({c['date'] or 'recent'}) {c['title']}"
        for idx, c in enumerate(candidates)
    )
    prompt = (
        f"You are an editor curating the top {target} distinct {label} stories.\n"
        "Rules:\n"
        "- Pick the biggest, freshest, most interesting stories.\n"
        "- NEVER pick two stories about the same event or announcement; if multiple sources cover the same story, pick the single version with the MOST information (higher char count).\n"
        f"- Spread your picks across DIFFERENT sources (at most {max_per_source} per source).\n"
        + (f"{extra_rules}\n" if extra_rules else "")
        + f"Return ONLY valid JSON: {{\"indices\": [list of up to {target} integer indices in priority order]}}.\n\n"
        f"CANDIDATES:\n{numbered}"
    )

    try:
        data, used_model = call_gemini_json(client, model, prompt)
        ordered: list[dict] = []
        seen_idx: set[int] = set()
        for idx in data.get("indices", []):
            if isinstance(idx, int) and 0 <= idx < len(candidates) and idx not in seen_idx:
                seen_idx.add(idx)
                ordered.append(candidates[idx])
        for idx, item in enumerate(candidates):
            if idx not in seen_idx:
                ordered.append(item)
        if ordered:
            return enforce_source_diversity(ordered, target, max_per_source=max_per_source), used_model
    except Exception as exc:
        print(f"  Dedup selection failed for {label} ({exc}); falling back to diverse slice.")

    return enforce_source_diversity(candidates, target, max_per_source=max_per_source), model


def curate_world_and_sweden(
    client,
    model: str,
    candidates: list[dict],
    world_target: int,
    sweden_target: int,
    culture_target: int,
    ai_titles: list[str],
) -> tuple[list[dict], list[dict], list[dict], str]:
    """Curate unified News articles tagged strictly by topic: sweden, world, or culture."""
    if not candidates:
        return [], [], [], model

    numbered = "\n".join(
        f"{idx}. [{c['source']} | {len(c.get('body', ''))} chars] ({c['date'] or 'recent'}) {c['title']}"
        for idx, c in enumerate(candidates)
    )
    ai_block = "; ".join(ai_titles[:12]) if ai_titles else "none"

    prompt = (
        "You are a sharp news editor curating a unified SVT-style front-page News feed, tagging every selected article into ONE of three topic buckets:\n"
        f"1. \"sweden\" (aim for up to {sweden_target} articles): Stories happening IN Sweden or directly about Sweden (Swedish politics, Riksdag/government, Swedish courts, Swedish society, Swedish defense/economy).\n"
        f"2. \"world\" (aim for up to {world_target} articles): International & US news — geopolitics, wars, protests (e.g. Middle East, Ukraine, US politics, Europe, China), and global macro-economy.\n"
        f"3. \"culture\" (aim for up to {culture_target} articles): Notable culture, film, music, books, obituaries of major artists/public figures, and interesting Swedish or international human-interest stories.\n\n"
        "STRICT RULES:\n"
        "- Classify strictly by ACTUAL TOPIC, NOT by publisher! If a Swedish paper (SVT, Omni, SvD, Aftonbladet) writes about Trump, Cuba, Ukraine, or Israel, tag it \"world\" (NOT \"sweden\").\n"
        "- NEVER include AI, tech, chips, robotics, or cybersecurity stories here — those belong in the separate AI & Tech tab.\n"
        f"- Avoid repeating topics already covered in today's AI & Tech section: {ai_block}\n"
        "- NEVER pick two articles about the same event across ANY bucket (pick ONLY the single version with the MOST information / highest char count).\n"
        "- STRICTLY EXCLUDE routine sports match recaps/scores, minor local traffic accidents, road closures (e.g. E4 shut down), and isolated minor local police blotter.\n"
        "- Spread picks across different sources (prefer at most 3 per source per bucket).\n"
        '- Return ONLY valid JSON: {"sweden": [indices...], "world": [indices...], "culture": [indices...]}.\n\n'
        f"CANDIDATES:\n{numbered}"
    )

    try:
        data, used_model = call_gemini_json(client, model, prompt)
        used_idx: set[int] = set()
        sweden_ordered: list[dict] = []
        world_ordered: list[dict] = []
        culture_ordered: list[dict] = []

        for idx in data.get("sweden", []):
            if isinstance(idx, int) and 0 <= idx < len(candidates) and idx not in used_idx:
                used_idx.add(idx)
                sweden_ordered.append({**candidates[idx], "category": "sweden"})

        for idx in data.get("world", []):
            if isinstance(idx, int) and 0 <= idx < len(candidates) and idx not in used_idx:
                used_idx.add(idx)
                world_ordered.append({**candidates[idx], "category": "world"})

        for idx in data.get("culture", []):
            if isinstance(idx, int) and 0 <= idx < len(candidates) and idx not in used_idx:
                used_idx.add(idx)
                culture_ordered.append({**candidates[idx], "category": "culture"})

        if world_ordered or sweden_ordered or culture_ordered:
            return (
                enforce_source_diversity(world_ordered, world_target, max_per_source=3),
                enforce_source_diversity(sweden_ordered, sweden_target, max_per_source=4),
                enforce_source_diversity(culture_ordered, culture_target, max_per_source=2),
                used_model,
            )
    except Exception as exc:
        print(f"  News curation failed ({exc}); falling back to category split.")

    world_fallback = [c for c in candidates if c.get("category") == "world"]
    sweden_fallback = [c for c in candidates if c.get("category") != "world"]
    return (
        enforce_source_diversity(world_fallback, world_target, max_per_source=3),
        enforce_source_diversity(sweden_fallback, sweden_target, max_per_source=4),
        [],
        model,
    )


def build_category_briefing(
    client, model: str, category_articles: list[dict], label: str
) -> tuple[list[dict], str]:
    """Generate concise Russian bullet points linked directly to each translated article."""
    if not category_articles:
        return [], model

    lines = []
    for idx, art in enumerate(category_articles):
        lead = (art.get("paragraphs") or [""])[0][:280].replace("\n", " ")
        lines.append(f"{idx}. [{art['source']}] {art['title']} — {lead}")

    prompt = (
        f"You are a Russian news editor writing crisp 1-sentence standfirst summaries for today's {label}.\n"
        f"For EVERY story below ({len(category_articles)} articles), write ONE punchy, informative "
        "Russian sentence (15-28 words) summarizing the key takeaway.\n"
        "Rules:\n"
        "- Each bullet MUST reference the exact integer index of the matching article so the reader can click through.\n"
        "- Do not repeat the same article index twice.\n"
        "- Write in natural journalistic Russian.\n"
        '- Return ONLY valid JSON: {"bullets": [{"article_index": 0, "text": "..."}]}.\n\n'
        "ARTICLES:\n" + "\n".join(lines)
    )

    try:
        data, used_model = call_gemini_json(client, model, prompt)
        bullets: list[dict] = []
        seen_idx: set[int] = set()
        for item in data.get("bullets", []):
            idx = item.get("article_index")
            text = str(item.get("text", "")).strip()
            if (
                isinstance(idx, int)
                and 0 <= idx < len(category_articles)
                and idx not in seen_idx
                and text
            ):
                seen_idx.add(idx)
                bullets.append(
                    {
                        "text": text,
                        "article_url": category_articles[idx]["url"],
                    }
                )
        if bullets:
            return bullets, used_model
    except Exception as exc:
        print(f"  Briefing generation failed for {label}: {exc}")

    # Graceful fallback: use article titles as bullets.
    fallback = [
        {"text": art["title"], "article_url": art["url"]}
        for art in category_articles
    ]
    return fallback, model


def translate_and_summarize(
    client, model: str, title: str, body: str, source: str
) -> tuple[str, str, list[str], str]:
    """Translate (and cleanly summarize long articles) into natural journalistic Russian with a lead overview."""
    prompt = (
        "You are a Russian news editor. Translate the following article into natural, "
        "journalistic Russian.\n"
        "Rules:\n"
        "- The title, summary, and every paragraph MUST be in Russian (never leave Swedish or English untranslated; keep proper brand/model names like OpenAI, Anthropic, Nvidia, Mistral, Gemini, SVT, SvD as usual).\n"
        "- Write a crisp 1–2 sentence lead \"summary\" (20–40 words) giving the reader a clear general overview of the whole article BEFORE they read the full text. Do NOT just repeat the headline verbatim.\n"
        "- For \"paragraphs\", focus on the biggest, most important points in 2 to 5 crisp, well-structured paragraphs (summarize long articles rather than dumping walls of text).\n"
        "- Completely omit any website boilerplate, JavaScript/cookie warnings, photo credits, or video-player notices.\n"
        '- Return ONLY valid JSON with keys "title" (string), "summary" (string), and "paragraphs" (list of non-empty strings).\n\n'
        f"SOURCE: {source}\n"
        f"TITLE:\n{title}\n\n"
        f"BODY:\n{body}"
    )

    data, used_model = call_gemini_json(client, model, prompt)
    ru_title = str(data.get("title", "")).strip()
    ru_summary = str(data.get("summary", "")).strip()
    ru_paragraphs = [str(p).strip() for p in data.get("paragraphs", []) if str(p).strip()]

    # Retry once if the model forgot to translate the headline into Cyrillic.
    if ru_title and not re.search(r"[А-Яа-яЁё]", ru_title):
        retry_prompt = (
            "Translate this headline into natural Russian (Cyrillic script). "
            'Return ONLY valid JSON: {"title": "..."}.\n\n'
            f"HEADLINE: {ru_title}"
        )
        try:
            retry_data, used_model = call_gemini_json(client, used_model, retry_prompt)
            fixed_title = str(retry_data.get("title", "")).strip()
            if fixed_title and re.search(r"[А-Яа-яЁё]", fixed_title):
                ru_title = fixed_title
        except Exception:
            pass

    if not ru_title or not ru_paragraphs:
        raise ValueError("Translation response missing title or paragraphs")
    if ru_summary and not re.search(r"[А-Яа-яЁё]", ru_summary):
        ru_summary = ""
    return ru_title, ru_summary, ru_paragraphs, used_model


def load_existing_edition(
    output_path: Path = OUTPUT_PATH,
) -> tuple[dict[str, dict], dict[str, str], list[str]]:
    """Load cached translated articles and standfirst summaries from existing edition.json."""
    articles_by_url: dict[str, dict] = {}
    briefings_by_url: dict[str, str] = {}
    previous_urls: list[str] = []
    if not output_path.exists():
        return articles_by_url, briefings_by_url, previous_urls
    try:
        data = json.loads(output_path.read_text(encoding="utf-8"))
        for art in data.get("articles", []):
            url = art.get("url")
            title = art.get("title", "")
            paragraphs = art.get("paragraphs") or []
            if url and title and paragraphs and re.search(r"[А-Яа-яЁё]", title):
                articles_by_url[url] = art
                previous_urls.append(url)
        briefings = data.get("briefings") or {}
        if isinstance(briefings, dict):
            for items in briefings.values():
                if not isinstance(items, list):
                    continue
                for item in items:
                    url = item.get("article_url")
                    text = str(item.get("text", "")).strip()
                    if url and text:
                        briefings_by_url[url] = text
    except Exception as exc:
        print(f"Could not read existing edition cache ({exc}); translating fresh.")
    return articles_by_url, briefings_by_url, previous_urls


def collect_articles(dry_run: bool = False) -> tuple[list[dict] | None, dict | None]:
    """Collect, deduplicate, translate, and summarize AI & Tech, World & US, and Swedish news."""
    print("Fetching AI publisher RSS stories...")
    ai_rss_items = fetch_multi_rss_candidates(AI_RSS_FEEDS, "ai", per_feed=3)
    print(f"Found {len(ai_rss_items)} AI RSS stories across publishers.")

    print("Fetching TLDR AI newsletter stories...")
    tldr_items = fetch_tldr_ai_candidates(limit=6)
    print(f"Found {len(tldr_items)} TLDR AI stories.")

    print("Fetching World & US RSS stories...")
    world_rss_items = fetch_multi_rss_candidates(WORLD_RSS_FEEDS, "world", per_feed=3)
    print(f"Found {len(world_rss_items)} World & US RSS stories.")

    print("Fetching SvD RSS stories...")
    svd_items = fetch_swedish_rss_candidates("SvD", SVD_RSS_URL, limit=8)
    print(f"Found {len(svd_items)} SvD stories.")

    print("Fetching Omni RSS stories...")
    omni_items = fetch_swedish_rss_candidates("Omni", OMNI_RSS_URL, limit=10)
    print(f"Found {len(omni_items)} Omni stories.")

    print("Scraping SVT Nyheter homepage...")
    svt_items = fetch_svt_candidates(limit=12)
    print(f"Found {len(svt_items)} SVT stories.")

    print("Fetching Aftonbladet RSS stories...")
    aftonbladet_items = fetch_swedish_rss_candidates("Aftonbladet", AFTONBLADET_RSS_URL, limit=8)
    print(f"Found {len(aftonbladet_items)} Aftonbladet stories.")

    ai_pool = ai_rss_items + tldr_items
    world_and_sweden_pool = world_rss_items + svd_items + omni_items + svt_items + aftonbladet_items

    # Route mainstream AI / tech / cybersecurity stories from general news into AI & Tech pool.
    ai_seen_urls = {item["url"] for item in ai_pool}
    for item in world_and_sweden_pool:
        if item["url"] in ai_seen_urls:
            continue
        if AI_TECH_ROUTING_RE.search(item.get("title", "")):
            ai_pool.append({**item, "category": "ai"})
            ai_seen_urls.add(item["url"])

    if dry_run:
        for i, item in enumerate(ai_pool, start=1):
            print(f"  [AI {i}] ({item['source']}, {item['date']}) {item['title']} -> {item['url']}")
        for i, item in enumerate(world_and_sweden_pool, start=1):
            print(f"  [NEWS {i}] ({item['source']}, {item['date']}) {item['title']} -> {item['url']}")
        return [], {"ai": [], "world": [], "sweden": [], "culture": []}

    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY is not set. Add it to .env or your environment variables."
        )

    from google import genai
    from google.genai import types

    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=45_000),
    )
    model = os.getenv("GEMINI_MODEL", DEFAULT_MODEL)
    print(f"Using Gemini model: {model}")
    today_date = datetime.now(timezone.utc).date()
    today = today_date.isoformat()
    retention_cutoff = (today_date - timedelta(days=RETENTION_DAYS - 1)).isoformat()
    cached_articles, cached_briefings, previous_urls = load_existing_edition()
    if cached_articles:
        print(f"Loaded {len(cached_articles)} cached translated articles from {OUTPUT_PATH}.")

    selected_ai, model = select_distinct_stories(
        client,
        model,
        ai_pool,
        AI_TARGET,
        "AI, tech, cybersecurity, and AI economy (models, research, chips/Nvidia, big tech, robotics)",
        max_per_source=3,
        extra_rules="- Focus on AI development, mainstream AI & tech news, AI cybersecurity/defense, robotics, and major AI economy/chip news (e.g. Nvidia, OpenAI, Anthropic, Google, Apple, Microsoft).",
    )
    selected_ai_urls = {i["url"] for i in selected_ai}
    news_candidates = [i for i in world_and_sweden_pool if i["url"] not in selected_ai_urls]

    selected_world, selected_sweden, selected_culture, model = curate_world_and_sweden(
        client,
        model,
        news_candidates,
        WORLD_TARGET,
        SWEDEN_TARGET,
        CULTURE_TARGET,
        [i["title"] for i in selected_ai],
    )
    print(
        f"Selected {len(selected_ai)} AI & Tech + "
        f"{len(selected_sweden)} Sweden + {len(selected_world)} World & US + {len(selected_culture)} Culture."
    )

    new_translations = 0

    def translate_batch(items: list[dict], category: str) -> list[dict]:
        nonlocal model, new_translations
        out: list[dict] = []
        for item in items:
            cached = cached_articles.get(item["url"])
            if cached:
                out.append(
                    {
                        "title": cached["title"],
                        "summary": str(cached.get("summary") or cached_briefings.get(item["url"]) or "").strip(),
                        "source": cached.get("source") or item["source"],
                        "category": category,
                        "url": item["url"],
                        "date": cached.get("date") or item["date"] or today,
                        "image": item.get("image") or cached.get("image", ""),
                        "paragraphs": cached["paragraphs"],
                    }
                )
                print(f"  Reused cached [{category} | {item['source']}]: {cached['title']}")
                continue

            try:
                ru_title, ru_summary, ru_paragraphs, used_model = translate_and_summarize(
                    client, model, item["title"], item["body"], item["source"]
                )
                if used_model != model:
                    print(f"  Switched active Gemini model to: {used_model}")
                    model = used_model
                new_translations += 1
                out.append(
                    {
                        "title": ru_title,
                        "summary": ru_summary,
                        "source": item["source"],
                        "category": category,
                        "url": item["url"],
                        "date": item["date"] or today,
                        "image": item.get("image", ""),
                        "paragraphs": ru_paragraphs,
                    }
                )
                print(f"  Translated NEW [{category} | {item['source']}]: {ru_title}")
            except Exception as exc:
                print(f"  Error translating [{item['source']}] {item['url']}: {exc}")
        return out

    ai_articles = translate_batch(selected_ai, "ai")
    sweden_articles = translate_batch(selected_sweden, "sweden")
    world_articles = translate_batch(selected_world, "world")
    culture_articles = translate_batch(selected_culture, "culture")
    fresh_news_articles = sweden_articles + world_articles + culture_articles

    # Carry over already-translated articles from today & yesterday (rolling 2-day window)
    # so recent stories stay readable without extra Gemini translation calls.
    all_fresh_urls = {a["url"] for a in (ai_articles + fresh_news_articles)}

    def merge_recent_cached(
        fresh: list[dict], allowed_categories: set[str], max_total: int
    ) -> list[dict]:
        merged = list(fresh)
        seen = set(all_fresh_urls)
        for url in previous_urls:
            if len(merged) >= max_total:
                break
            if url in seen:
                continue
            art = cached_articles.get(url)
            if not art or art.get("category") not in allowed_categories:
                continue
            art_date = str(art.get("date") or "")[:10]
            if art_date and art_date < retention_cutoff:
                continue
            seen.add(url)
            merged.append(
                {
                    **art,
                    "summary": str(art.get("summary") or cached_briefings.get(url) or "").strip(),
                }
            )
        return merged

    ai_articles = merge_recent_cached(ai_articles, {"ai"}, MAX_AI_ARTICLES)
    news_articles = merge_recent_cached(
        fresh_news_articles, {"sweden", "world", "culture"}, MAX_NEWS_ARTICLES
    )

    articles = ai_articles + news_articles
    current_urls = [a["url"] for a in articles]
    had_missing_summary_in_cache = any(
        not (cached_articles.get(u) or {}).get("summary") for u in current_urls
    )

    if (
        new_translations == 0
        and not had_missing_summary_in_cache
        and previous_urls
        and set(current_urls) == set(previous_urls)
    ):
        print("No new articles found since last run; keeping existing edition.json unchanged.")
        return None, None

    def get_or_build_briefing(cat_articles: list[dict], label: str) -> list[dict]:
        nonlocal model
        missing = [
            a for a in cat_articles
            if not (a.get("summary") or "").strip() and a["url"] not in cached_briefings
        ]
        new_map: dict[str, str] = {}
        if missing:
            bullets, used_model = build_category_briefing(client, model, missing, label)
            model = used_model
            for b in bullets:
                if b.get("article_url") and b.get("text"):
                    new_map[b["article_url"]] = b["text"]
        out: list[dict] = []
        for a in cat_articles:
            txt = (
                (a.get("summary") or "").strip()
                or cached_briefings.get(a["url"])
                or new_map.get(a["url"])
                or ""
            )
            if txt:
                a["summary"] = txt
                out.append({"text": txt, "article_url": a["url"]})
        return out

    print(f"Updating article overview summaries ({new_translations} new articles translated)...")
    ai_briefing = get_or_build_briefing(ai_articles, "AI & Tech news")
    news_briefing = get_or_build_briefing(news_articles, "Swedish, World & Culture news")
    print(
        f"Prepared {len(ai_briefing)} AI & Tech and {len(news_briefing)} News summaries."
    )

    briefings = {"ai": ai_briefing, "news": news_briefing}
    return articles, briefings


def save_edition(
    articles: list[dict], briefings: dict, output_path: Path = OUTPUT_PATH
) -> None:
    """Write the translated edition JSON file."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "briefings": briefings,
        "articles": articles,
    }
    output_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Saved {len(articles)} articles to {output_path}")


def _clean_benchlm_model_cell(raw: str) -> tuple[str, str]:
    """Extract (model_name, org) from a BenchLM table Model cell."""
    text = re.sub(r"^#?\d+\s*", "", raw).strip()
    text = re.sub(r"\s*(Supported|Estimated)\b.*$", "", text).strip()
    text = re.sub(r"\s*Self-host\b.*$", "", text).strip()
    known_orgs = [
        "OpenAI", "Anthropic", "Google", "DeepSeek", "Meta", "Alibaba",
        "Moonshot", "Mistral AI", "Mistral", "Amazon", "MiniMax", "StepFun",
        "xAI", "Z.ai", "Zhipu AI", "Nvidia", "Microsoft", "ByteDance",
    ]
    for org in known_orgs:
        if text.endswith(org) and len(text) > len(org):
            return text[: -len(org)].strip(" ·-"), org
    return text, ""


def _fetch_benchlm_overall(
    existing_notes: dict[str, str],
) -> tuple[list[dict], list[dict], list[dict]]:
    """Fetch live BenchLM Overall, Open-Weight, and Latest Confirmed Releases from benchlm.ai."""
    resp = requests.get(BENCHLM_OVERALL_URL, headers=HEADERS, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "html.parser")

    # 1. Extract recent confirmed releases ("<Model> released <Org> · <Mon DD, YYYY>")
    page_text = soup.get_text(" ", strip=True)
    recent_releases: list[dict] = []
    rel_seen: set[str] = set()
    for m in re.finditer(
        r"([A-Za-z0-9][A-Za-z0-9.\- ]{2,34}?)\s+released\s+([A-Za-z][A-Za-z0-9. ]{1,20}?)\s*·\s*([A-Z][a-z]{2}\s+\d{1,2}),\s*20\d\d",
        page_text,
    ):
        name, org, short_date = m.group(1).strip(), m.group(2).strip(), m.group(3).strip()
        if name not in rel_seen:
            rel_seen.add(name)
            recent_releases.append({"name": name, "org": org, "date": short_date})
        if len(recent_releases) >= 5:
            break

    # 2. Parse main LLM leaderboard table
    overall: list[dict] = []
    open_models: list[dict] = []
    seen_overall: set[str] = set()
    seen_open: set[str] = set()

    for table in soup.find_all("table"):
        headers = [th.get_text(" ", strip=True).lower() for th in table.find_all("th")]
        if not headers or "model" not in headers[0]:
            continue
        score_idx = next((i for i, h in enumerate(headers) if h == "score"), 1)
        access_idx = next((i for i, h in enumerate(headers) if "open" in h), -1)
        price_idx = next((i for i, h in enumerate(headers) if "price" in h), -1)

        for tr in table.find_all("tr")[1:]:
            cells = [td.get_text(" ", strip=True) for td in tr.find_all("td")]
            if len(cells) <= score_idx:
                continue
            score_match = re.search(r"\b(\d{2,3}(?:\.\d)?)\b", cells[score_idx])
            if not score_match:
                continue
            score_val = float(score_match.group(1))
            if score_val < 40 or score_val > 100:
                continue
            name, org = _clean_benchlm_model_cell(cells[0])
            if not name:
                continue
            is_open = (
                access_idx >= 0
                and access_idx < len(cells)
                and "open" in cells[access_idx].lower()
            ) or ("self-host" in cells[0].lower())
            price_str = cells[price_idx] if 0 <= price_idx < len(cells) else ""
            default_note = (
                f"Открытая модель от {org or 'разработчиков'}; цена API {price_str}."
                if is_open and "$" in price_str
                else (
                    f"Открытая модель от {org or 'разработчиков'}; веса доступны для скачивания."
                    if is_open
                    else f"Модель от {org or 'лаборатории'}; цена API {price_str or 'по запросу'}."
                )
            )
            entry = {
                "name": name,
                "org": org or "AI Lab",
                "score": f"{score_val:.1f}",
                "badge": "Open" if is_open else "Closed",
                "note_ru": existing_notes.get(name, default_note),
            }
            if name not in seen_overall and len(overall) < 10:
                seen_overall.add(name)
                overall.append({"rank": len(overall) + 1, **entry})
            if is_open and name not in seen_open and len(open_models) < 8:
                seen_open.add(name)
                open_models.append({"rank": len(open_models) + 1, **entry})
        if overall:
            break

    return overall, open_models, recent_releases


def _fetch_benchlm_coding(existing_notes: dict[str, str]) -> list[dict]:
    """Fetch live BenchLM Coding leaderboard (SWE-bench Pro + LiveCodeBench + CursorBench)."""
    resp = requests.get(BENCHLM_CODING_URL, headers=HEADERS, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "html.parser")

    items: list[dict] = []
    seen: set[str] = set()
    for table in soup.find_all("table"):
        headers = [th.get_text(" ", strip=True).lower() for th in table.find_all("th")]
        coding_idx = next((i for i, h in enumerate(headers) if "coding" in h), -1)
        if coding_idx == -1:
            continue
        access_idx = next((i for i, h in enumerate(headers) if "open" in h), -1)
        for tr in table.find_all("tr")[1:]:
            cells = [td.get_text(" ", strip=True) for td in tr.find_all("td")]
            if len(cells) <= coding_idx:
                continue
            m = re.search(r"(\d{2,3}(?:\.\d)?)%", cells[coding_idx])
            if not m:
                continue
            score_val = float(m.group(1))
            name, org = _clean_benchlm_model_cell(cells[0])
            if not name or name in seen:
                continue
            seen.add(name)
            is_open = (
                access_idx >= 0
                and access_idx < len(cells)
                and "open" in cells[access_idx].lower()
            ) or ("self-host" in cells[0].lower())
            items.append(
                {
                    "rank": len(items) + 1,
                    "name": name,
                    "org": org or "AI Lab",
                    "score": f"{score_val:.1f}%",
                    "badge": "Open" if is_open else "Closed",
                    "note_ru": existing_notes.get(
                        name,
                        f"Набирает {score_val:.1f}% в сводном рейтинге программирования BenchLM Coding.",
                    ),
                }
            )
            if len(items) >= 8:
                break
        if items:
            break
    return items


def _fetch_frontiermath_erdos(
    existing_notes: dict[str, str],
    existing_urls: dict[str, str],
) -> list[dict]:
    """Fetch live FrontierMath Erdos (open research math problems) leaderboard from BenchLeader."""
    resp = requests.get(BENCHLEADER_ERDOS_URL, headers=HEADERS, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "html.parser")

    items: list[dict] = []
    seen: set[str] = set()
    for table in soup.find_all("table"):
        headers = [th.get_text(" ", strip=True).lower() for th in table.find_all("th")]
        if not headers or not any("score" in h for h in headers):
            continue
        score_idx = next((i for i, h in enumerate(headers) if "score" in h), 2)
        model_idx = next((i for i, h in enumerate(headers) if "model" in h), 1)
        for tr in table.find_all("tr")[1:]:
            cells = [td.get_text(" ", strip=True) for td in tr.find_all("td")]
            if len(cells) <= max(score_idx, model_idx):
                continue
            m = re.search(r"(\d{1,3}(?:\.\d)?)%", cells[score_idx])
            if not m:
                continue
            score_val = float(m.group(1))
            if score_val <= 0:
                continue
            raw_model = re.sub(r"^New\s+", "", cells[model_idx]).strip()
            name, org = _clean_benchlm_model_cell(raw_model)
            if not name or name in seen:
                continue
            seen.add(name)
            items.append(
                {
                    "rank": len(items) + 1,
                    "name": name,
                    "org": org or "AI Lab",
                    "score": f"{score_val:.1f}%",
                    "badge": "Closed",
                    "url": existing_urls.get(name, BENCHLEADER_ERDOS_URL),
                    "note_ru": existing_notes.get(
                        name,
                        f"Решает {score_val:.1f}% из 68 открытых математических проблем Эрдёша.",
                    ),
                }
            )
            if len(items) >= 8:
                break
        if items:
            break
    return items


def _fetch_hps_robots_board(existing_items: list[dict]) -> list[dict]:
    """Refresh HPS Global humanoid robot scores/deltas from Humanoid Press while keeping Russian notes."""
    resp = requests.get(HPS_ROBOTS_URL, headers=HEADERS, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    text = BeautifulSoup(resp.text, "html.parser").get_text(" ", strip=True)
    if not existing_items or "Figure 03" not in text:
        return existing_items

    updated: list[dict] = []
    for item in existing_items:
        copy = dict(item)
        short_name = copy["name"].replace(" (Electric)", "").replace("Unitree ", "").replace("Apollo 2", "Apollo")
        pattern = re.compile(
            re.escape(short_name) + r".{0,260}?(\d{2}\.\d)\s*(?:▲\s*(\+\d+\.\d)|▼\s*[−-](\d+\.\d))",
            re.IGNORECASE,
        )
        m = pattern.search(text)
        if m:
            copy["score"] = m.group(1)
            if m.group(2):
                copy["delta"] = m.group(2)
            elif m.group(3):
                copy["delta"] = f"-{m.group(3)}"
        updated.append(copy)
    updated.sort(key=lambda x: float(x.get("score") or 0), reverse=True)
    for idx, item in enumerate(updated, start=1):
        item["rank"] = idx
    return updated


def _parse_float_score(val) -> float | None:
    """Parse numeric score strings like '95.2', '30.9%', or '1.1%' into a float."""
    if val is None:
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", str(val))
    return float(m.group(0)) if m else None


def _check_metr_horizon(scale: dict) -> None:
    """Conservatively check METR's time-horizons page for a newer verified 50%-horizon hour figure."""
    current_val = float(scale.get("current") or 0)
    resp = requests.get("https://metr.org/time-horizons/", headers=HEADERS, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    text = BeautifulSoup(resp.text, "html.parser").get_text(" ", strip=True)
    # Only accept an explicit new 50% time-horizon reading higher than current_val (avoid false positives).
    matches = re.findall(
        r"(?:50%\s+time\s+horizon|time\s+horizon[^.\n]{0,60}?50%)[^.\n]{0,80}?(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b",
        text,
        re.IGNORECASE,
    )
    candidates = [float(x) for x in matches if current_val < float(x) <= 500.0]
    if not candidates:
        return
    best = max(candidates)
    if best - current_val >= 1.0:
        scale["previous_val"] = f"{current_val:g} ч"
        scale["current"] = round(best, 1)
        max_v = scale.get("max") or 200
        scale["display_val"] = f"{scale['current']:g} ч / {max_v:g} ч"
        print(f"Updated METR Time Horizon 2.0: {scale['previous_val']} -> {scale['display_val']}")


def _check_hri_index(scale: dict) -> None:
    """Check Humanoid Reality Index for updated stage or verified deployment counts."""
    resp = requests.get(
        "https://theresarobotforthat.com/humanoid-reality-index/",
        headers=HEADERS,
        timeout=REQUEST_TIMEOUT,
    )
    resp.raise_for_status()
    text = BeautifulSoup(resp.text, "html.parser").get_text(" ", strip=True)
    m = re.search(r"(\d{2,3})\s+humanoids?[^.\n]{0,40}?(\d{3,4})\s+(?:verified\s+)?events?", text, re.IGNORECASE)
    if m and scale.get("summary_ru"):
        new_h, new_e = m.group(1), m.group(2)
        scale["summary_ru"] = re.sub(
            r"\(\d+\s+гуманоидов,\s+\d+\s+подтверждённых\s+событий\)",
            f"({new_h} гуманоидов, {new_e} подтверждённых событий)",
            scale["summary_ru"],
        )


def _check_gdpval_real(scale: dict) -> None:
    """Conservatively check Playground GDPval-Real for an updated headline % of U.S. physical work."""
    current_val = float(scale.get("current") or 0)
    resp = requests.get("https://www.withplayground.ai/", headers=HEADERS, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    text = BeautifulSoup(resp.text, "html.parser").get_text(" ", strip=True)
    matches = re.findall(
        r"GDPval(?:-Real)?[^.\n]{0,120}?(\d+(?:\.\d+)?)%",
        text,
        re.IGNORECASE,
    )
    candidates = [float(x) for x in matches if current_val < float(x) <= 100.0]
    if not candidates:
        return
    best = max(candidates)
    if best - current_val >= 0.3:
        scale["previous_val"] = f"{current_val:g}%"
        scale["current"] = round(best, 1)
        scale["display_val"] = f"{scale['current']:g}% от работы в США"
        print(f"Updated GDPval-Real meter: {scale['previous_val']} -> {scale['display_val']}")


def _norm_model_name(name: str | None) -> str:
    """Normalize a model name by stripping punctuation/spacing so renames like 'GPT Ada' -> 'GPT-Ada' match."""
    return re.sub(r"[^a-z0-9а-яё]+", "", str(name or "").lower())


def _dedupe_board_items(items: list[dict]) -> list[dict]:
    """Remove duplicate model rows (e.g. punctuation variants) while preserving rank order."""
    deduped: list[dict] = []
    seen: set[str] = set()
    for it in items:
        key = _norm_model_name(it.get("name"))
        if key and key in seen:
            continue
        if key:
            seen.add(key)
        deduped.append(it)
    return deduped


def _detect_leaderboard_changes(
    before_boards: dict[str, dict],
    after_boards: dict[str, dict],
    before_scales: dict[str, dict],
    after_scales: dict[str, dict],
    today_iso: str,
) -> list[dict]:
    """Compare before/after radar snapshots and return concise Russian changelog entries."""
    changes: list[dict] = []
    board_labels = {
        "ai_overall": "Overall",
        "ai_math": "Math",
        "ai_open": "Open",
        "robots": "Humanoids",
        "robots_gdpval": "Physical Work",
    }

    # 1. Reality Meter milestones
    for scale_id, after_s in after_scales.items():
        before_s = before_scales.get(scale_id)
        if not before_s:
            continue
        b_cur = before_s.get("current")
        a_cur = after_s.get("current")
        if b_cur != a_cur and a_cur is not None:
            title = after_s.get("title") or scale_id
            b_disp = before_s.get("display_val") or str(b_cur)
            a_disp = after_s.get("display_val") or str(a_cur)
            changes.append(
                {
                    "key": f"meter-{scale_id}-{a_cur}",
                    "date": today_iso,
                    "kind": "meter",
                    "text_ru": f"Прорыв на шкале {title}: {b_disp} → {a_disp}.",
                }
            )

    # 2. Board #1 leaders, newly entered models, and meaningful score jumps
    for bid, after_b in after_boards.items():
        if bid not in board_labels:
            continue
        before_b = before_boards.get(bid)
        if not before_b:
            continue
        b_items = before_b.get("items") or []
        a_items = after_b.get("items") or []
        if not b_items or not a_items:
            continue
        label = board_labels[bid]

        b_top = b_items[0].get("name")
        a_top = a_items[0].get("name")
        b_top_norm = _norm_model_name(b_top)
        a_top_norm = _norm_model_name(a_top)
        a_top_score = a_items[0].get("score", "")
        if b_top_norm and a_top_norm and b_top_norm != a_top_norm:
            changes.append(
                {
                    "key": f"leader-{bid}-{a_top_norm}-{today_iso}",
                    "date": today_iso,
                    "kind": "leader",
                    "text_ru": f"Новый лидер в {label}: {a_top} ({a_top_score}) обошёл {b_top}.",
                }
            )

        before_by_norm = {
            _norm_model_name(it.get("name")): it
            for it in b_items
            if _norm_model_name(it.get("name"))
        }
        min_jump = 1.0 if bid == "robots" else 0.5
        for item in a_items[:5]:
            name = item.get("name")
            norm_name = _norm_model_name(name)
            if not norm_name:
                continue
            prev = before_by_norm.get(norm_name)
            if not prev:
                if norm_name != a_top_norm:
                    changes.append(
                        {
                            "key": f"new-{bid}-{norm_name}",
                            "date": today_iso,
                            "kind": "new",
                            "text_ru": f"В топ {label} вошла модель {name} ({item.get('score', '')}).",
                        }
                    )
                continue
            old_num = _parse_float_score(prev.get("score"))
            new_num = _parse_float_score(item.get("score"))
            if old_num is not None and new_num is not None and (new_num - old_num) >= min_jump:
                changes.append(
                    {
                        "key": f"score-{bid}-{norm_name}-{new_num}",
                        "date": today_iso,
                        "kind": "score",
                        "text_ru": f"Рост в {label}: {name} {prev.get('score')} → {item.get('score')}.",
                    }
                )

    return changes


def update_leaderboards(output_path: Path = LEADERBOARDS_PATH) -> None:
    """Refresh real-time AI model and humanoid robotics leaderboards in public/data/leaderboards.json."""
    if not output_path.exists():
        print(f"Skipping leaderboards update: {output_path} not found.")
        return
    try:
        current = json.loads(output_path.read_text(encoding="utf-8"))
    except Exception as exc:
        print(f"Could not read {output_path}: {exc}")
        return

    before_boards_copy = json.loads(
        json.dumps({b["id"]: b for b in current.get("boards", []) if "id" in b})
    )
    before_scales_copy = json.loads(json.dumps(current.get("scales") or {}))

    boards_by_id = {b["id"]: b for b in current.get("boards", []) if "id" in b}
    existing_notes: dict[str, str] = {}
    existing_urls: dict[str, str] = {}
    for board in boards_by_id.values():
        for item in board.get("items", []):
            if item.get("name"):
                if item.get("note_ru"):
                    existing_notes[item["name"]] = item["note_ru"]
                if item.get("url"):
                    existing_urls[item["name"]] = item["url"]

    def _attach_urls(items: list[dict], fallback_url: str) -> list[dict]:
        for it in items:
            if not it.get("url"):
                slug = re.sub(r"[^a-z0-9]+", "-", it["name"].lower()).strip("-")
                it["url"] = existing_urls.get(it["name"], f"https://benchlm.ai/models/{slug}" if slug else fallback_url)
        return items

    before_snapshot = json.dumps(
        {
            "boards": current.get("boards", []),
            "scales": current.get("scales", {}),
            "recent_releases": current.get("recent_releases", []),
            "changelog": current.get("changelog", []),
        },
        ensure_ascii=False,
        sort_keys=True,
    )

    try:
        overall, open_models, recent_releases = _fetch_benchlm_overall(existing_notes)
        if overall and "ai_overall" in boards_by_id:
            boards_by_id["ai_overall"]["items"] = _dedupe_board_items(_attach_urls(overall, BENCHLM_OVERALL_URL))
        if len(open_models) >= 3 and "ai_open" in boards_by_id:
            boards_by_id["ai_open"]["items"] = _dedupe_board_items(_attach_urls(open_models, BENCHLM_OVERALL_URL))
        if recent_releases:
            current["recent_releases"] = recent_releases
        print(
            f"Updated BenchLM Overall ({len(overall)} overall, {len(open_models)} open, "
            f"{len(recent_releases)} recent releases)."
        )
    except Exception as exc:
        print(f"BenchLM Overall fetch failed (keeping cached): {exc}")

    try:
        math_items = _fetch_frontiermath_erdos(existing_notes, existing_urls)
        if math_items and "ai_math" in boards_by_id:
            boards_by_id["ai_math"]["items"] = _dedupe_board_items(math_items)
        print(f"Updated FrontierMath Erdos leaderboard ({len(math_items)} entries).")
    except Exception as exc:
        print(f"FrontierMath Erdos fetch failed (keeping cached): {exc}")

    try:
        coding_items = _fetch_benchlm_coding(existing_notes)
        if coding_items and "ai_coding" in boards_by_id:
            boards_by_id["ai_coding"]["items"] = _dedupe_board_items(_attach_urls(coding_items, BENCHLM_CODING_URL))
        print(f"Updated BenchLM Coding leaderboard ({len(coding_items)} entries).")
    except Exception as exc:
        print(f"BenchLM Coding fetch failed (keeping cached): {exc}")

    try:
        if "robots" in boards_by_id:
            robot_items = _fetch_hps_robots_board(boards_by_id["robots"].get("items", []))
            if robot_items:
                boards_by_id["robots"]["items"] = _dedupe_board_items(robot_items)
                print(f"Updated HPS humanoid robots leaderboard ({len(robot_items)} entries).")
    except Exception as exc:
        print(f"HPS robots leaderboard fetch failed (keeping cached): {exc}")

    scales = current.get("scales") or {}
    if "ai_agi" in scales:
        try:
            _check_metr_horizon(scales["ai_agi"])
        except Exception as exc:
            print(f"METR Time Horizon check skipped ({exc}).")
    if "robots_human" in scales:
        try:
            _check_hri_index(scales["robots_human"])
        except Exception as exc:
            print(f"Humanoid Reality Index check skipped ({exc}).")
    if "robots_gdpval" in scales:
        try:
            _check_gdpval_real(scales["robots_gdpval"])
        except Exception as exc:
            print(f"GDPval-Real check skipped ({exc}).")

    today_date = datetime.now(timezone.utc).date()
    today_iso = today_date.isoformat()
    cutoff_30d = (today_date - timedelta(days=30)).isoformat()
    new_changes = _detect_leaderboard_changes(
        before_boards_copy, boards_by_id, before_scales_copy, scales, today_iso
    )
    existing_log = current.get("changelog") if isinstance(current.get("changelog"), list) else []
    merged_log: list[dict] = []
    seen_keys: set[str] = set()
    seen_texts: set[str] = set()
    for entry in new_changes + existing_log:
        raw_key = entry.get("key") or f"{entry.get('date')}:{entry.get('text_ru')}"
        norm_key = _norm_model_name(raw_key)
        norm_text = _norm_model_name(entry.get("text_ru"))
        if norm_key in seen_keys or (norm_text and norm_text in seen_texts):
            continue
        entry_date = str(entry.get("date") or "")[:10]
        if entry_date and entry_date < cutoff_30d:
            continue
        seen_keys.add(norm_key)
        if norm_text:
            seen_texts.add(norm_text)
        merged_log.append(entry)
        if len(merged_log) >= 12:
            break
    current["changelog"] = merged_log
    if new_changes:
        print(f"Recorded {len(new_changes)} new radar changelog event(s).")

    after_snapshot = json.dumps(
        {
            "boards": current.get("boards", []),
            "scales": current.get("scales", {}),
            "recent_releases": current.get("recent_releases", []),
            "changelog": current.get("changelog", []),
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    if after_snapshot == before_snapshot:
        print("Leaderboards unchanged; keeping existing leaderboards.json.")
        return

    current["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    output_path.write_text(
        json.dumps(current, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Saved updated leaderboards to {output_path}")


def main() -> None:
    load_dotenv()

    parser = argparse.ArgumentParser(description="Scrape and translate daily news to Russian.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Only fetch and print candidate stories without translating or writing output.",
    )
    args = parser.parse_args()

    articles, briefings = collect_articles(dry_run=args.dry_run)
    if not args.dry_run:
        if articles is not None:
            if not articles:
                raise RuntimeError(
                    "0 articles were scraped and translated; refusing to overwrite edition.json."
                )
            save_edition(articles, briefings)
        update_leaderboards()


if __name__ == "__main__":
    main()
