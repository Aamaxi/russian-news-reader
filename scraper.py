"""Scrape top SVT Nyheter and AI news articles, translate to Russian, and save edition.json."""

from __future__ import annotations

import argparse
import html as html_lib
import json
import os
import re
import subprocess
import tempfile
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
AI_NEWS_RSS_URL = (
    "https://news.google.com/rss/search"
    "?q=artificial+intelligence&hl=en-US&gl=US&ceid=US:en"
)
AI_FALLBACK_RSS_URLS = [
    ("TechCrunch AI", "https://techcrunch.com/category/artificial-intelligence/feed/"),
    ("The Verge AI", "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml"),
    ("MIT Technology Review", "https://www.technologyreview.com/topic/artificial-intelligence/feed/"),
]

MAX_TOTAL_ARTICLES = 10
SVT_TARGET = 6
AI_TARGET = 5
MIN_ARTICLE_CHARS = 200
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
    "Accept-Language": "sv-SE,sv;q=0.9,en;q=0.8",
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
}


def fetch_html(url: str) -> tuple[str, str]:
    """Fetch a URL and return (final_url, html_text)."""
    resp = requests.get(url, headers=HEADERS, timeout=REQUEST_TIMEOUT, allow_redirects=True)
    resp.raise_for_status()
    resp.encoding = resp.apparent_encoding or "utf-8"
    return resp.url, resp.text


def is_svt_article_path(path: str) -> bool:
    """Return True if a path looks like an SVT Nyheter article or video clip."""
    if not path.startswith("/nyheter/"):
        return False

    parts = [p for p in path.split("/") if p]
    if len(parts) < 3 or parts[0] != "nyheter":
        return False

    section = parts[1].lower()
    if section in EXCLUDED_SVT_SEGMENTS:
        return False
    if parts[-1].lower() in EXCLUDED_SVT_SEGMENTS:
        return False

    # Regional articles live at /nyheter/lokalt/<region>/<slug>.
    if section == "lokalt":
        return len(parts) >= 4

    # All other editorial articles/videos live at /nyheter/<section>/<slug>.
    return True


def extract_svt_article_urls(html: str, limit: int = SVT_TARGET) -> list[str]:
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

        clean_path = parsed.path.rstrip("/")
        clean_url = urlunparse(("https", "www.svt.se", clean_path, "", "", ""))

        if clean_url in seen:
            continue

        seen.add(clean_url)
        urls.append(clean_url)
        if len(urls) >= limit:
            break

    return urls


def fetch_svt_urls(limit: int = SVT_TARGET) -> list[str]:
    """Fetch the SVT Nyheter homepage and return top article URLs in editorial order."""
    _, html = fetch_html(SVT_HOME_URL)
    return extract_svt_article_urls(html, limit=limit)


def parse_rss_with_timeout(url: str):
    """Fetch an RSS feed with an explicit timeout before parsing."""
    resp = requests.get(url, headers=HEADERS, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    return feedparser.parse(resp.content)


def fetch_ai_news_items(limit: int = AI_TARGET) -> list[dict]:
    """Fetch top AI news entries from the Google News RSS feed."""
    try:
        feed = parse_rss_with_timeout(AI_NEWS_RSS_URL)
    except Exception as exc:
        print(f"  Google News RSS fetch failed: {exc}")
        return []
    items: list[dict] = []
    seen: set[str] = set()

    for entry in feed.entries:
        url = (getattr(entry, "link", "") or "").strip()
        if not url or url in seen:
            continue
        seen.add(url)

        date_str = ""
        published = getattr(entry, "published", "")
        if published:
            try:
                date_str = parsedate_to_datetime(published).date().isoformat()
            except (TypeError, ValueError):
                date_str = published

        source_obj = getattr(entry, "source", None)
        source_name = getattr(source_obj, "title", None) if source_obj else None

        items.append(
            {
                "title": (getattr(entry, "title", "") or "").strip(),
                "url": url,
                "date": date_str,
                "source": source_name or "AI News",
            }
        )
        if len(items) >= limit:
            break

    return items


def clean_vtt(raw: str) -> str:
    """Strip WebVTT headers, timestamps, tags, and duplicate caption lines."""
    lines: list[str] = []
    skip_note = False

    for raw_line in raw.splitlines():
        line = raw_line.strip()
        if not line:
            skip_note = False
            continue
        if skip_note:
            continue
        if line.startswith(("WEBVTT", "Kind:", "Language:", "STYLE", "REGION")):
            continue
        if line.startswith("NOTE"):
            skip_note = True
            continue
        if "-->" in line or line.isdigit():
            continue

        cleaned = re.sub(r"<[^>]+>", "", line)
        cleaned = html_lib.unescape(cleaned)
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        if not cleaned:
            continue
        if lines and cleaned == lines[-1]:
            continue
        lines.append(cleaned)

    text = " ".join(lines)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def fetch_svt_subtitles(url: str) -> str:
    """Download Swedish .vtt subtitles for an SVT video clip via yt-dlp."""
    with tempfile.TemporaryDirectory() as tmpdir:
        output_template = str(Path(tmpdir) / "sub.%(ext)s")
        cmd = [
            "yt-dlp",
            "--skip-download",
            "--write-subs",
            "--sub-langs",
            "sv,sv-SE,sv.*",
            "--sub-format",
            "vtt",
            "--no-warnings",
            "-o",
            output_template,
            url,
        ]
        try:
            result = subprocess.run(
                cmd, capture_output=True, text=True, check=False, timeout=30
            )
        except subprocess.TimeoutExpired:
            print(f"  yt-dlp timed out for {url}")
            return ""
        vtt_files = sorted(Path(tmpdir).glob("*.vtt"))
        if not vtt_files:
            if result.returncode != 0:
                print(f"  yt-dlp subtitle fetch failed for {url}: {result.stderr.strip()}")
            return ""

        return clean_vtt(vtt_files[0].read_text(encoding="utf-8", errors="replace"))


def extract_article_content(url: str) -> tuple[str, str, str, str]:
    """Return (final_url, title, body, date) extracted with trafilatura."""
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
    return final_url, title, body, date_str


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


def translate_article(
    client, model: str, title: str, body: str
) -> tuple[str, list[str], str]:
    """Translate an article's title and body into natural journalistic Russian."""
    from google.genai import types

    prompt = (
        "Translate the following news article title and body into natural, "
        "journalistic Russian. Preserve factual accuracy, tone, and paragraph "
        "breaks (if the source is a video transcript, organize it into clean, "
        "readable paragraphs). Return ONLY valid JSON with the keys "
        '"title" (string) and "paragraphs" (list of non-empty strings).\n\n'
        f"TITLE:\n{title}\n\n"
        f"BODY:\n{body}"
    )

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
            data = json.loads(response.text)
            ru_title = str(data.get("title", "")).strip()
            ru_paragraphs = [
                str(p).strip() for p in data.get("paragraphs", []) if str(p).strip()
            ]
            if not ru_title or not ru_paragraphs:
                raise ValueError("Translation response missing title or paragraphs")
            return ru_title, ru_paragraphs, candidate
        except Exception as exc:
            last_exc = exc
            msg = str(exc)
            if any(code in msg for code in ("503", "429", "404", "UNAVAILABLE", "RESOURCE_EXHAUSTED")):
                print(f"  Model {candidate} unavailable ({msg[:120]}); trying next model...")
                continue
            raise

    assert last_exc is not None
    raise last_exc


def fetch_fallback_ai_news_items(limit: int = AI_TARGET) -> list[dict]:
    """Fetch AI news entries from direct publisher RSS feeds if Google News links fail."""
    items: list[dict] = []
    seen: set[str] = set()

    for default_source, feed_url in AI_FALLBACK_RSS_URLS:
        try:
            feed = parse_rss_with_timeout(feed_url)
        except Exception as exc:
            print(f"  Fallback RSS error ({default_source}): {exc}")
            continue

        for entry in feed.entries[:3]:
            url = (getattr(entry, "link", "") or "").strip()
            if not url or url in seen:
                continue
            seen.add(url)

            date_str = ""
            published = getattr(entry, "published", "") or getattr(entry, "updated", "")
            if published:
                try:
                    date_str = parsedate_to_datetime(published).date().isoformat()
                except (TypeError, ValueError):
                    date_str = published[:10]

            items.append(
                {
                    "title": (getattr(entry, "title", "") or "").strip(),
                    "url": url,
                    "date": date_str,
                    "source": default_source,
                }
            )
            if len(items) >= limit:
                return items

    return items


def collect_articles(dry_run: bool = False) -> list[dict]:
    """Collect, extract, and optionally translate SVT and AI news articles."""
    articles: list[dict] = []

    print(f"Scraping SVT homepage: {SVT_HOME_URL}")
    svt_urls = fetch_svt_urls(limit=SVT_TARGET)
    print(f"Found {len(svt_urls)} SVT article URLs.")

    remaining_for_ai = min(AI_TARGET, MAX_TOTAL_ARTICLES - len(svt_urls))
    print(f"Fetching AI news RSS (limit {remaining_for_ai})...")
    ai_items = fetch_ai_news_items(limit=remaining_for_ai)
    print(f"Found {len(ai_items)} AI news entries.")

    if dry_run:
        for i, url in enumerate(svt_urls, start=1):
            print(f"  [SVT {i}] {url}")
        for i, item in enumerate(ai_items, start=1):
            print(f"  [AI  {i}] {item['title']} -> {item['url']}")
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

    # 1. Process SVT articles first, preserving exact homepage editorial order.
    for url in svt_urls:
        try:
            final_url, title, body, date_str = extract_article_content(url)
            if len(body) < MIN_ARTICLE_CHARS:
                print(f"  Short/empty body for {url}; trying yt-dlp Swedish subtitles...")
                subtitles = fetch_svt_subtitles(final_url)
                if subtitles:
                    body = subtitles
            if not body:
                print(f"  Skipping {url}: no text or subtitles found.")
                continue
            if not title:
                title = Path(urlparse(url).path).name.replace("-", " ").capitalize()

            ru_title, ru_paragraphs, used_model = translate_article(client, model, title, body)
            if used_model != model:
                print(f"  Switched active Gemini model to: {used_model}")
                model = used_model
            articles.append(
                {
                    "title": ru_title,
                    "source": "SVT Nyheter",
                    "url": url,
                    "date": date_str or today,
                    "paragraphs": ru_paragraphs,
                }
            )
            print(f"  Translated SVT: {ru_title}")
        except Exception as exc:  # pragma: no cover - network/API runtime guard
            print(f"  Error processing SVT article {url}: {exc}")

    # 2. Process AI news articles (try Google News RSS first, then direct publisher feeds).
    ai_added = 0
    seen_ai_urls: set[str] = set()

    def process_ai_candidates(candidates: list[dict]) -> None:
        nonlocal ai_added, model
        for item in candidates:
            if len(articles) >= MAX_TOTAL_ARTICLES or ai_added >= remaining_for_ai:
                break
            if item["url"] in seen_ai_urls:
                continue
            seen_ai_urls.add(item["url"])
            try:
                final_url, extracted_title, body, date_str = extract_article_content(item["url"])
                if not body or len(body) < MIN_ARTICLE_CHARS:
                    print(f"  Skipping {item['url']}: no/short article text extracted.")
                    continue
                title = extracted_title or item["title"]
                ru_title, ru_paragraphs, used_model = translate_article(client, model, title, body)
                if used_model != model:
                    print(f"  Switched active Gemini model to: {used_model}")
                    model = used_model
                articles.append(
                    {
                        "title": ru_title,
                        "source": item["source"],
                        "url": final_url,
                        "date": date_str or item["date"] or today,
                        "paragraphs": ru_paragraphs,
                    }
                )
                ai_added += 1
                print(f"  Translated AI: {ru_title}")
            except Exception as exc:  # pragma: no cover - network/API runtime guard
                print(f"  Error processing AI article {item['url']}: {exc}")

    process_ai_candidates(ai_items)
    if ai_added < remaining_for_ai and len(articles) < MAX_TOTAL_ARTICLES:
        print(f"  Only {ai_added}/{remaining_for_ai} AI articles extracted from Google News; trying direct AI RSS feeds...")
        process_ai_candidates(fetch_fallback_ai_news_items(limit=remaining_for_ai * 2))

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
        help="Only fetch and print candidate URLs without translating or writing output.",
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
