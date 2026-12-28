"""Local Semi-Automated Job Application Filler for Читалка Jobs Radar.

Runs in its OWN isolated Playwright Chromium window on your PC — it does NOT
take over your mouse or keyboard, so you can keep using your computer normally.

Workflow:
1. On your Jobs Radar webpage, star the jobs you want ("★ Want this").
2. Click "⚡ Batch Tailor Wanted" -> "⬇ Export apply-queue.json".
3. Run:  python apply_bot.py ~/Downloads/apply-queue.json
4. For each job, this script:
   - Generates a crisp, single-page A4 PDF of the tailored CV in ./generated_pdfs/
   - Opens the job's application URL in Playwright Chromium
   - Auto-fills standard fields (Name, Email, Phone, LinkedIn/GitHub, Cover Letter)
     and attaches your tailored CV PDF automatically when a file input is present
   - PAUSES right before Submit so you can double-check everything and click Submit!

Install once on your PC:
    pip install playwright
    playwright install chromium
"""

from __future__ import annotations

import html
import json
import re
import sys
from pathlib import Path
from typing import Any

from playwright.sync_api import sync_playwright

PDF_DIR = Path("generated_pdfs")
LOG_FILE = Path("applied_log.json")


def safe_filename(text: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "_", text or "job").strip("_")
    return slug[:60] or "job"


def build_cv_html(cv: dict[str, Any], fallback_title: str) -> str:
    e = lambda s: html.escape(str(s or ""))
    skills = "".join(f'<span class="tag">{e(s)}</span>' for s in (cv.get("skills") or []))
    projects = ""
    if cv.get("projects"):
        projects = "<h3>Projects</h3>" + "".join(
            f'<div class="item"><strong>{e(p.get("name"))}</strong><p>{e(p.get("details"))}</p></div>'
            for p in cv["projects"]
        )
    experience = ""
    if cv.get("experience"):
        experience = "<h3>Experience</h3>" + "".join(
            f'<div class="item"><div class="head"><strong>{e(x.get("role"))} — {e(x.get("org"))}</strong><span>{e(x.get("dates"))}</span></div>'
            f'<ul>{"".join(f"<li>{e(b)}</li>" for b in (x.get("bullets") or []))}</ul></div>'
            for x in cv["experience"]
        )
    education = ""
    if cv.get("education"):
        education = "<h3>Education</h3>" + "".join(
            f'<div class="item"><div class="head"><strong>{e(ed.get("degree"))} — {e(ed.get("school"))}</strong><span>{e(ed.get("dates"))}</span></div>'
            f'<p>{e(ed.get("details"))}</p></div>'
            for ed in cv["education"]
        )

    return f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
  @page {{ size: A4; margin: 14mm; }}
  body {{ font-family: Georgia, serif; color: #18181b; line-height: 1.45; margin: 0; font-size: 10.5pt; }}
  h1 {{ font-family: Inter, Arial, sans-serif; font-size: 20pt; margin: 0; }}
  .headline {{ font-family: Inter, Arial, sans-serif; color: #c84b31; font-weight: 600; margin: 2px 0 6px; font-size: 11pt; }}
  .contact {{ font-family: Inter, Arial, sans-serif; color: #52525b; font-size: 9pt; border-bottom: 1.5px solid #e4e4e7; padding-bottom: 8px; margin-bottom: 12px; }}
  h3 {{ font-family: Inter, Arial, sans-serif; font-size: 9.5pt; text-transform: uppercase; letter-spacing: 0.06em; border-bottom: 1px solid #e4e4e7; padding-bottom: 3px; margin: 14px 0 6px; }}
  .tags {{ display: flex; flex-wrap: wrap; gap: 5px; font-family: Inter, Arial, sans-serif; font-size: 8.8pt; }}
  .tag {{ background: #f4f4f5; padding: 2px 7px; border-radius: 4px; }}
  .item {{ margin: 6px 0; }}
  .head {{ display: flex; justify-content: space-between; font-family: Inter, Arial, sans-serif; font-size: 10pt; }}
  ul {{ margin: 3px 0 0; padding-left: 16px; }}
  p {{ margin: 3px 0 0; }}
</style></head><body>
  <h1>{e(cv.get("name") or "[Your Name]")}</h1>
  <div class="headline">{e(cv.get("headline") or fallback_title)}</div>
  <div class="contact">{e(cv.get("contact") or "")}</div>
  {"<h3>Profile</h3><p>" + e(cv.get("summary")) + "</p>" if cv.get("summary") else ""}
  {"<h3>Skills</h3><div class='tags'>" + skills + "</div>" if skills else ""}
  {projects}{experience}{education}
</body></html>"""


def try_fill(page, selectors: list[str], value: str) -> bool:
    if not value:
        return False
    for sel in selectors:
        try:
            loc = page.locator(sel).first
            if loc.is_visible(timeout=400):
                loc.fill(value, timeout=1500)
                return True
        except Exception:
            continue
    return False


def auto_fill_application(page, profile: dict[str, str], cover_text: str, cv_pdf_path: Path | None) -> list[str]:
    filled: list[str] = []
    full_name = profile.get("name", "").strip()
    parts = full_name.split()
    first = parts[0] if parts else ""
    last = " ".join(parts[1:]) if len(parts) > 1 else ""

    if try_fill(page, ['input[name*="first" i]', 'input[id*="first" i]', 'input[autocomplete="given-name"]', 'input[placeholder*="förnamn" i]'], first):
        filled.append("first_name")
    if try_fill(page, ['input[name*="last" i]', 'input[id*="last" i]', 'input[autocomplete="family-name"]', 'input[placeholder*="efternamn" i]'], last):
        filled.append("last_name")
    if "first_name" not in filled and try_fill(page, ['input[name="name" i]', 'input[autocomplete="name"]', 'input[placeholder*="namn" i]'], full_name):
        filled.append("full_name")

    if try_fill(page, ['input[type="email"]', 'input[name*="email" i]', 'input[name*="epost" i]', 'input[autocomplete="email"]'], profile.get("email", "")):
        filled.append("email")
    if try_fill(page, ['input[type="tel"]', 'input[name*="phone" i]', 'input[name*="telefon" i]', 'input[autocomplete="tel"]'], profile.get("phone", "")):
        filled.append("phone")
    if try_fill(page, ['input[name*="linkedin" i]', 'input[placeholder*="linkedin" i]'], profile.get("linkedin", "")):
        filled.append("linkedin")
    if try_fill(page, ['input[name*="github" i]', 'input[name*="portfolio" i]', 'input[name*="website" i]'], profile.get("github", "")):
        filled.append("github")

    if cover_text and try_fill(page, ['textarea[name*="cover" i]', 'textarea[name*="letter" i]', 'textarea[name*="message" i]', 'textarea[name*="personligt" i]', 'textarea'], cover_text):
        filled.append("cover_letter")

    if cv_pdf_path and cv_pdf_path.exists():
        try:
            file_inputs = page.locator('input[type="file"]')
            if file_inputs.count() > 0:
                file_inputs.first.set_input_files(str(cv_pdf_path.resolve()))
                filled.append("cv_pdf")
        except Exception:
            pass

    return filled


def main() -> None:
    if len(sys.argv) < 2:
        print("Usage: python apply_bot.py <path-to-apply-queue.json>")
        sys.exit(1)

    queue_path = Path(sys.argv[1]).expanduser()
    data = json.loads(queue_path.read_text(encoding="utf-8"))
    profile = data.get("profile") or {}
    items = data.get("items") or []
    if not items:
        print("No jobs in apply-queue.json! Star jobs on Jobs Radar first.")
        return

    PDF_DIR.mkdir(exist_ok=True)
    done_log: dict[str, str] = json.loads(LOG_FILE.read_text(encoding="utf-8")) if LOG_FILE.exists() else {}

    with sync_playwright() as p:
        # 1. Pre-render all tailored CVs into crisp A4 PDFs silently in headless Chromium
        headless = p.chromium.launch(headless=True)
        pdf_map: dict[str, Path] = {}
        for item in items:
            if item.get("cv"):
                pdf_page = headless.new_page()
                pdf_page.set_content(build_cv_html(item["cv"], item.get("title", "")))
                out_pdf = PDF_DIR / f"CV_{safe_filename(item.get('company', ''))}_{safe_filename(item.get('title', ''))}.pdf"
                pdf_page.pdf(path=str(out_pdf), format="A4", print_background=True)
                pdf_page.close()
                pdf_map[item["id"]] = out_pdf
                print(f"Generated A4 PDF: {out_pdf}")
        headless.close()

        # 2. Open a dedicated visible Chromium window (never touches your mouse/keyboard)
        browser = p.chromium.launch(headless=False)
        context = browser.new_context(viewport={"width": 1200, "height": 860})

        for idx, item in enumerate(items, 1):
            jid = item["id"]
            if jid in done_log:
                print(f"[{idx}/{len(items)}] Skipping already-processed: {item['title']} @ {item['company']}")
                continue

            print(f"\n[{idx}/{len(items)}] Opening: {item['title']} @ {item['company']}")
            print(f"    URL: {item['url']}")
            page = context.new_page()
            try:
                page.goto(item["url"], wait_until="domcontentloaded", timeout=25000)
                page.wait_for_timeout(1500)
                filled = auto_fill_application(page, profile, item.get("cover_letter_text", ""), pdf_map.get(jid))
                print(f"    Auto-filled: {', '.join(filled) if filled else 'none (click Apply on page to open form)'}")
                if pdf_map.get(jid):
                    print(f"    Tailored CV PDF ready at: {pdf_map[jid].resolve()}")
            except Exception as exc:
                print(f"    Page load note: {exc}")

            choice = input("    Review the form & click Submit in Chromium, then press [Enter] for next (or type 'skip' / 'quit'): ").strip().lower()
            page.close()
            if choice == "quit":
                break
            if choice != "skip":
                done_log[jid] = item.get("url", "")
                LOG_FILE.write_text(json.dumps(done_log, indent=2), encoding="utf-8")

        browser.close()
    print("\nAll done! Check applied_log.json for your submitted jobs.")


if __name__ == "__main__":
    main()
