"""Scrape curated AI (TLDR AI + tech RSS) and Swedish news (Omni + SVT), deduplicate, summarize/translate to Russian, and save edition.json."""

from __future__ import annotations

import argparse
import json
import os
import re
from datetime import datetime, timezone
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
TLDR_AI_ARCHIVES_URL = "https://tldr.tech/ai/archives"
AI_RSS_FEEDS = [
    ("TechCrunch AI", "https://techcrunch.com/category/artificial-intelligence/feed/"),
    ("The Verge AI", "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml"),
    ("MIT Technology Review", "https://www.technologyreview.com/topic/artificial-intelligence/feed/"),
]

AI_TARGET = 9
OMNI_TARGET = 3
SVT_TARGET = 3
MAX_TOTAL_ARTICLES = AI_TARGET + OMNI_TARGET + SVT_TARGET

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
            final_url, title, body, date_str = extract_article_content(url)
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
                }
            )
        except Exception as exc:
            print(f"  Skipping SVT {url}: {exc}")
    return candidates


def fetch_omni_candidates(limit: int = 6) -> list[dict]:
    """Fetch top Swedish/world news briefs from Omni's public RSS feed."""
    try:
        feed = parse_rss_with_timeout(OMNI_RSS_URL)
    except Exception as exc:
        print(f"  Omni RSS fetch failed: {exc}")
        return []

    candidates: list[dict] = []
    seen: set[str] = set()
    for entry in feed.entries:
        url = (getattr(entry, "link", "") or "").strip()
        title = (getattr(entry, "title", "") or "").strip()
        if not url or not title or url in seen:
            continue
        seen.add(url)

        date_str = parse_rss_date(entry)
        summary_html = getattr(entry, "summary", "") or getattr(entry, "description", "") or ""
        rss_summary = BeautifulSoup(summary_html, "html.parser").get_text(" ", strip=True)

        body = ""
        try:
            _, extracted_title, extracted_body, extracted_date = extract_article_content(url)
            if len(extracted_body) >= MIN_ARTICLE_CHARS:
                body = extracted_body
                title = extracted_title or title
                date_str = extracted_date or date_str
        except Exception:
            pass

        if not body and len(rss_summary) >= 80:
            body = clean_extracted_text(rss_summary)
        if not body:
            continue

        candidates.append(
            {
                "category": "sweden",
                "source": "Omni",
                "title": title,
                "url": url,
                "date": date_str,
                "body": body,
            }
        )
        if len(candidates) >= limit:
            break

    return candidates


def fetch_tldr_ai_candidates(limit: int = 8) -> list[dict]:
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


def fetch_ai_rss_candidates(limit: int = 8) -> list[dict]:
    """Fetch recent AI articles from direct publisher RSS feeds (skipping podcasts/videos)."""
    candidates: list[dict] = []
    seen: set[str] = set()

    for source_name, feed_url in AI_RSS_FEEDS:
        try:
            feed = parse_rss_with_timeout(feed_url)
        except Exception as exc:
            print(f"  AI RSS error ({source_name}): {exc}")
            continue

        for entry in feed.entries[:5]:
            url = (getattr(entry, "link", "") or "").strip()
            if not url or url in seen:
                continue
            path_lower = urlparse(url).path.lower()
            if any(skip in path_lower for skip in ("/podcast", "/video", "/videos", "/live")):
                continue
            seen.add(url)

            try:
                final_url, extracted_title, body, extracted_date = extract_article_content(url)
                if len(body) < MIN_ARTICLE_CHARS:
                    continue
                candidates.append(
                    {
                        "category": "ai",
                        "source": source_name,
                        "title": extracted_title or (getattr(entry, "title", "") or "").strip(),
                        "url": final_url,
                        "date": extracted_date or parse_rss_date(entry),
                        "body": body,
                    }
                )
                if len(candidates) >= limit:
                    return candidates
            except Exception as exc:
                print(f"  Skipping AI {url}: {exc}")

    return candidates


def extract_article_content(url: str) -> tuple[str, str, str, str]:
    """Return (final_url, title, clean_body, date) extracted with trafilatura."""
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
    return final_url, title, clean_extracted_text(body), date_str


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


def select_distinct_stories(
    client, model: str, candidates: list[dict], target: int, label: str
) -> tuple[list[dict], str]:
    """Use Gemini to pick the biggest, non-duplicate stories from a candidate pool."""
    if len(candidates) <= target:
        return candidates, model

    numbered = "\n".join(
        f"{idx}. [{c['source']}] {c['title']}" for idx, c in enumerate(candidates)
    )
    prompt = (
        f"You are an editor curating the top {target} distinct {label} stories.\n"
        "Select the most important stories and NEVER pick two stories about the same event or announcement.\n"
        f"Return ONLY valid JSON: {{\"indices\": [list of up to {target} integer indices in priority order]}}.\n\n"
        f"CANDIDATES:\n{numbered}"
    )

    try:
        data, used_model = call_gemini_json(client, model, prompt)
        picked: list[dict] = []
        seen_idx: set[int] = set()
        for idx in data.get("indices", []):
            if isinstance(idx, int) and 0 <= idx < len(candidates) and idx not in seen_idx:
                seen_idx.add(idx)
                picked.append(candidates[idx])
                if len(picked) >= target:
                    break
        if picked:
            return picked, used_model
    except Exception as exc:
        print(f"  Dedup selection failed for {label} ({exc}); falling back to top {target}.")

    return candidates[:target], model


def translate_and_summarize(
    client, model: str, title: str, body: str, source: str
) -> tuple[str, list[str], str]:
    """Translate (and cleanly summarize long articles) into natural journalistic Russian."""
    prompt = (
        "You are a Russian news editor. Translate the following article into natural, "
        "journalistic Russian.\n"
        "Rules:\n"
        "- BOTH the title and every paragraph MUST be in Russian (never leave Swedish or English headlines untranslated; keep proper brand/model names like OpenAI, Anthropic, Mistral, Gemini, SVT as usual).\n"
        "- Focus on the biggest, most important points. Write 2 to 5 crisp, well-structured paragraphs (summarize long articles rather than dumping walls of text).\n"
        "- Completely omit any website boilerplate, JavaScript/cookie warnings, photo credits, or video-player notices.\n"
        '- Return ONLY valid JSON with keys "title" (string) and "paragraphs" (list of non-empty strings).\n\n'
        f"SOURCE: {source}\n"
        f"TITLE:\n{title}\n\n"
        f"BODY:\n{body}"
    )

    data, used_model = call_gemini_json(client, model, prompt)
    ru_title = str(data.get("title", "")).strip()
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
    return ru_title, ru_paragraphs, used_model


def collect_articles(dry_run: bool = False) -> list[dict]:
    """Collect, deduplicate, and translate AI, Omni, and SVT news articles."""
    print("Fetching TLDR AI newsletter stories...")
    tldr_items = fetch_tldr_ai_candidates(limit=10)
    print(f"Found {len(tldr_items)} TLDR AI stories.")

    print("Fetching AI publisher RSS stories...")
    ai_rss_items = fetch_ai_rss_candidates(limit=8)
    print(f"Found {len(ai_rss_items)} AI RSS stories.")

    print("Fetching Omni RSS stories...")
    omni_items = fetch_omni_candidates(limit=6)
    print(f"Found {len(omni_items)} Omni stories.")

    print("Scraping SVT Nyheter homepage...")
    svt_items = fetch_svt_candidates(limit=6)
    print(f"Found {len(svt_items)} SVT stories.")

    ai_pool = tldr_items + ai_rss_items
    sweden_pool = omni_items + svt_items

    if dry_run:
        for i, item in enumerate(ai_pool, start=1):
            print(f"  [AI {i}] ({item['source']}) {item['title']} -> {item['url']}")
        for i, item in enumerate(sweden_pool, start=1):
            print(f"  [SE {i}] ({item['source']}) {item['title']} -> {item['url']}")
        return []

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
    today = datetime.now(timezone.utc).date().isoformat()

    # Deduplicate and pick the biggest distinct stories in each section.
    selected_ai, model = select_distinct_stories(client, model, ai_pool, AI_TARGET, "AI news")
    selected_sweden, model = select_distinct_stories(
        client, model, sweden_pool, OMNI_TARGET + SVT_TARGET, "Swedish and world news"
    )
    selected = (selected_ai + selected_sweden)[:MAX_TOTAL_ARTICLES]
    print(f"Selected {len(selected_ai)} AI + {len(selected_sweden)} Sweden stories after deduplication.")

    articles: list[dict] = []
    for item in selected:
        try:
            ru_title, ru_paragraphs, used_model = translate_and_summarize(
                client, model, item["title"], item["body"], item["source"]
            )
            if used_model != model:
                print(f"  Switched active Gemini model to: {used_model}")
                model = used_model
            articles.append(
                {
                    "title": ru_title,
                    "source": item["source"],
                    "category": item["category"],
                    "url": item["url"],
                    "date": item["date"] or today,
                    "paragraphs": ru_paragraphs,
                }
            )
            print(f"  Translated [{item['source']}]: {ru_title}")
        except Exception as exc:
            print(f"  Error translating [{item['source']}] {item['url']}: {exc}")

    return articles


def save_edition(articles: list[dict], output_path: Path = OUTPUT_PATH) -> None:
    """Write the translated edition JSON file."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "articles": articles,
    }
    output_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Saved {len(articles)} articles to {output_path}")


def main() -> None:
    load_dotenv()

    parser = argparse.ArgumentParser(description="Scrape and translate daily news to Russian.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Only fetch and print candidate stories without translating or writing output.",
    )
    args = parser.parse_args()

    articles = collect_articles(dry_run=args.dry_run)
    if not args.dry_run:
        if not articles:
            raise RuntimeError(
                "0 articles were scraped and translated; refusing to overwrite edition.json."
            )
        save_edition(articles)


if __name__ == "__main__":
    main()
