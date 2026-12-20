(() => {
  const THEME_KEY = "russian-reader-theme";
  const READ_KEY = "russian-reader-read-v1";
  const BOOKMARKS_KEY = "russian-reader-bookmarks-v1";
  const WORD_PATTERN = /[\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*/gu;

  const BOOKMARK_SVG =
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M4 2.25h8a.75.75 0 0 1 .75.75v11.15a.35.35 0 0 1-.57.27L8 11.1l-4.18 3.32a.35.35 0 0 1-.57-.27V3a.75.75 0 0 1 .75-.75Z" stroke="currentColor" stroke-width="1.4" fill="currentColor" fill-opacity="var(--bm-fill, 0)"/>' +
    "</svg>";

  function loadJsonStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJsonStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota / private-mode errors.
    }
  }

  const state = {
    edition: null,
    filter: "all",
    sortOrder: "newest",
    activeIndex: null,
    selectedWordEl: null,
    selectedWord: "",
    abortController: null,
    cache: new Map(),
    readMap: loadJsonStorage(READ_KEY, {}),
    bookmarks: loadJsonStorage(BOOKMARKS_KEY, {}),
  };

  const els = {
    brandHome: document.getElementById("brand-home"),
    themeToggle: document.getElementById("theme-toggle"),
    themeIcon: document.getElementById("theme-icon"),
    themeLabel: document.getElementById("theme-label"),
    listView: document.getElementById("list-view"),
    editionMeta: document.getElementById("edition-meta"),
    filterButtons: Array.from(document.querySelectorAll(".filter-btn")),
    sortToggle: document.getElementById("sort-toggle"),
    articleList: document.getElementById("article-list"),
    statusMessage: document.getElementById("status-message"),
    readerView: document.getElementById("reader-view"),
    backBtn: document.getElementById("back-to-list"),
    markReadBtn: document.getElementById("mark-read-btn"),
    originalLink: document.getElementById("original-link"),
    readerMeta: document.getElementById("reader-meta"),
    readerTitle: document.getElementById("reader-title"),
    readerBody: document.getElementById("reader-body"),
    popover: document.getElementById("word-popover"),
    popoverWord: document.getElementById("popover-word"),
    popoverClose: document.getElementById("popover-close"),
    popoverLoading: document.getElementById("popover-loading"),
    popoverResult: document.getElementById("popover-result"),
    popoverTranslation: document.getElementById("popover-translation"),
    popoverBaseForm: document.getElementById("popover-base-form"),
    popoverGrammar: document.getElementById("popover-grammar"),
    popoverError: document.getElementById("popover-error"),
  };

  function getArticleId(article) {
    if (!article) return "";
    if (article.url && article.source !== "Сводка дня · Швеция") {
      return article.url;
    }
    return `${article.source || ""}::${article.date || ""}::${article.title || ""}`;
  }

  function isRead(article) {
    return Boolean(state.readMap[getArticleId(article)]);
  }

  function setRead(article, read) {
    const id = getArticleId(article);
    if (!id) return;
    if (read) {
      state.readMap[id] = Date.now();
    } else {
      delete state.readMap[id];
    }
    saveJsonStorage(READ_KEY, state.readMap);
  }

  function getBookmark(article) {
    const val = state.bookmarks[getArticleId(article)];
    return typeof val === "number" ? val : null;
  }

  function setBookmark(article, paragraphIndex) {
    const id = getArticleId(article);
    if (!id) return;
    if (paragraphIndex === null) {
      delete state.bookmarks[id];
    } else {
      state.bookmarks[id] = paragraphIndex;
    }
    saveJsonStorage(BOOKMARKS_KEY, state.bookmarks);
  }

  function getInitialTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_KEY, theme);
    const isDark = theme === "dark";
    els.themeIcon.textContent = isDark ? "☀" : "☾";
    els.themeLabel.textContent = isDark ? "Light" : "Dark";
  }

  function isSwedenArticle(article) {
    if (article.category === "sweden") return true;
    if (article.category === "ai") return false;
    const src = (article.source || "").toLowerCase();
    return src.includes("svt") || src.includes("omni");
  }

  function matchesFilter(article, filter) {
    if (filter === "sweden") return isSwedenArticle(article);
    if (filter === "ai") return !isSwedenArticle(article);
    return true;
  }

  function parseDateValue(dateStr) {
    if (!dateStr) return 0;
    const ts = Date.parse(dateStr);
    return Number.isNaN(ts) ? 0 : ts;
  }

  function formatDate(dateStr) {
    if (!dateStr) return "";
    const parsed = new Date(dateStr);
    if (Number.isNaN(parsed.getTime())) return dateStr;
    return parsed.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }

  function formatEditionTimestamp(isoStr) {
    if (!isoStr) return "Current edition";
    const parsed = new Date(isoStr);
    if (Number.isNaN(parsed.getTime())) return "Current edition";
    return `Edition · ${parsed.toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    })}`;
  }

  function createMetaRow(article, showStatus = false) {
    const row = document.createElement("div");
    row.className = "article-meta";

    const source = document.createElement("span");
    source.className = "source-name";
    source.textContent = article.source || "News";
    row.appendChild(source);

    const formatted = formatDate(article.date);
    if (formatted) {
      const dot = document.createElement("span");
      dot.className = "meta-dot";
      dot.textContent = "•";
      dot.setAttribute("aria-hidden", "true");

      const date = document.createElement("time");
      date.dateTime = article.date;
      date.textContent = formatted;

      row.appendChild(dot);
      row.appendChild(date);
    }

    if (showStatus) {
      if (isRead(article)) {
        const pill = document.createElement("span");
        pill.className = "status-pill";
        pill.textContent = "Read";
        row.appendChild(pill);
      } else if (getBookmark(article) !== null) {
        const pill = document.createElement("span");
        pill.className = "status-pill is-progress";
        pill.textContent = "Saved spot";
        row.appendChild(pill);
      }
    }

    return row;
  }

  function updateReadButton(article) {
    const read = isRead(article);
    els.markReadBtn.classList.toggle("is-read", read);
    els.markReadBtn.setAttribute("aria-pressed", String(read));
    els.markReadBtn.textContent = read ? "Read ✓" : "Mark as read";
  }

  function extractSentence(wordEl) {
    const block = wordEl.closest("p, h1") || wordEl.parentElement;
    if (!block) return wordEl.textContent || "";

    const fullText = (block.textContent || "").replace(/\s+/g, " ").trim();
    if (!fullText) return "";

    const range = document.createRange();
    range.setStart(block, 0);
    range.setEndBefore(wordEl);
    const offset = range.toString().replace(/\s+/g, " ").length;

    const sentences = fullText.match(/[^.!?…]+[.!?…]*/g) || [fullText];
    let cursor = 0;
    for (const part of sentences) {
      const end = cursor + part.length;
      if (offset <= end) {
        return part.trim();
      }
      cursor = end;
    }
    return fullText;
  }

  function positionPopover(wordEl) {
    const margin = 12;
    const gap = 8;
    const wordRect = wordEl.getBoundingClientRect();
    const popRect = els.popover.getBoundingClientRect();

    let left = wordRect.left + wordRect.width / 2 - popRect.width / 2;
    left = Math.max(margin, Math.min(left, window.innerWidth - popRect.width - margin));

    let top = wordRect.bottom + gap;
    if (top + popRect.height > window.innerHeight - margin) {
      const aboveTop = wordRect.top - popRect.height - gap;
      if (aboveTop >= margin) {
        top = aboveTop;
      } else {
        top = Math.max(margin, window.innerHeight - popRect.height - margin);
      }
    }

    els.popover.style.left = `${Math.round(left)}px`;
    els.popover.style.top = `${Math.round(top)}px`;
  }

  function clearSelectedWord() {
    if (state.abortController) {
      state.abortController.abort();
      state.abortController = null;
    }
    if (state.selectedWordEl) {
      state.selectedWordEl.classList.remove("selected");
      state.selectedWordEl = null;
    }
    state.selectedWord = "";
    els.popover.hidden = true;
    els.popoverLoading.hidden = true;
    els.popoverResult.hidden = true;
    els.popoverError.hidden = true;
  }

  function showPopoverResult(wordEl, data) {
    els.popoverLoading.hidden = true;
    els.popoverError.hidden = true;
    els.popoverTranslation.textContent = data.translation || "—";
    els.popoverBaseForm.textContent = data.base_form || "—";
    els.popoverGrammar.textContent = data.grammar || "—";
    els.popoverResult.hidden = false;
    positionPopover(wordEl);
  }

  function showPopoverError(wordEl, message) {
    els.popoverLoading.hidden = true;
    els.popoverResult.hidden = true;
    els.popoverError.textContent = message;
    els.popoverError.hidden = false;
    positionPopover(wordEl);
  }

  async function selectWord(wordEl) {
    if (state.selectedWordEl === wordEl) {
      clearSelectedWord();
      return;
    }

    clearSelectedWord();

    const word = wordEl.dataset.word || wordEl.textContent || "";
    const sentence = extractSentence(wordEl);
    const cacheKey = `${word.toLowerCase()}||${sentence}`;

    state.selectedWordEl = wordEl;
    state.selectedWord = word;
    wordEl.classList.add("selected");

    els.popoverWord.textContent = word;
    els.popoverResult.hidden = true;
    els.popoverError.hidden = true;
    els.popoverLoading.hidden = false;
    els.popover.hidden = false;
    positionPopover(wordEl);

    if (state.cache.has(cacheKey)) {
      showPopoverResult(wordEl, state.cache.get(cacheKey));
      return;
    }

    const controller = new AbortController();
    state.abortController = controller;

    try {
      const response = await fetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ word, sentence }),
        signal: controller.signal,
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || `Translation failed (HTTP ${response.status}).`);
      }

      state.cache.set(cacheKey, data);
      if (state.selectedWordEl === wordEl) {
        showPopoverResult(wordEl, data);
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      if (state.selectedWordEl === wordEl) {
        showPopoverError(
          wordEl,
          err.message || "Could not reach /api/translate."
        );
      }
    } finally {
      if (state.abortController === controller) {
        state.abortController = null;
      }
    }
  }

  function renderClickableWords(container, text) {
    let lastIndex = 0;
    WORD_PATTERN.lastIndex = 0;

    for (const match of text.matchAll(WORD_PATTERN)) {
      const index = match.index ?? 0;
      const word = match[0];

      if (index > lastIndex) {
        container.appendChild(document.createTextNode(text.slice(lastIndex, index)));
      }

      const span = document.createElement("span");
      span.className = "word";
      span.setAttribute("role", "button");
      span.setAttribute("tabindex", "0");
      span.dataset.word = word;
      span.textContent = word;
      container.appendChild(span);

      lastIndex = index + word.length;
    }

    if (lastIndex < text.length) {
      container.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }

  function applyParagraphBookmarkUI(bookmarkedIdx) {
    const rows = els.readerBody.querySelectorAll(".paragraph-row");
    rows.forEach((row) => {
      const idx = Number(row.dataset.paragraphIndex);
      const isMarked = bookmarkedIdx !== null && idx === bookmarkedIdx;
      row.classList.toggle("is-bookmarked", isMarked);

      const btn = row.querySelector(".bookmark-btn");
      if (btn) {
        btn.style.setProperty("--bm-fill", isMarked ? "1" : "0");
        btn.setAttribute("aria-pressed", String(isMarked));
        btn.title = isMarked ? "Clear saved reading spot" : "Mark where you stopped reading";
      }

      const existingTag = row.querySelector(".bookmark-tag");
      if (isMarked && !existingTag) {
        const tag = document.createElement("div");
        tag.className = "bookmark-tag";
        tag.textContent = "Stopped here";
        const contentWrap = row.querySelector(".paragraph-content");
        if (contentWrap) contentWrap.prepend(tag);
      } else if (!isMarked && existingTag) {
        existingTag.remove();
      }
    });
  }

  function renderList() {
    const articles = state.edition?.articles || [];
    els.articleList.innerHTML = "";
    els.statusMessage.hidden = true;

    const visible = articles
      .map((article, index) => ({ article, index }))
      .filter(({ article }) => matchesFilter(article, state.filter))
      .sort((a, b) => {
        const diff = parseDateValue(b.article.date) - parseDateValue(a.article.date);
        if (diff !== 0) {
          return state.sortOrder === "newest" ? diff : -diff;
        }
        return state.sortOrder === "newest" ? a.index - b.index : b.index - a.index;
      });

    const total = articles.length;
    const unreadCount = articles.filter((a) => !isRead(a)).length;
    const countLabel = state.filter === "all"
      ? `${total} ${total === 1 ? "article" : "articles"} · ${unreadCount} unread`
      : `${visible.length} of ${total} shown`;
    els.editionMeta.textContent = `${formatEditionTimestamp(state.edition?.generated_at)} · ${countLabel}`;

    if (visible.length === 0) {
      els.statusMessage.textContent = "No articles match this filter yet.";
      els.statusMessage.hidden = false;
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const { article, index } of visible) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "article-card";
      if (isRead(article)) card.classList.add("is-read");
      card.addEventListener("click", () => openArticle(index, true));

      card.appendChild(createMetaRow(article, true));

      const title = document.createElement("h2");
      title.className = "article-title";
      title.textContent = article.title || "Untitled article";
      card.appendChild(title);

      const firstParagraph = (article.paragraphs || []).find(Boolean);
      if (firstParagraph) {
        const excerpt = document.createElement("p");
        excerpt.className = "article-excerpt";
        excerpt.textContent = firstParagraph;
        card.appendChild(excerpt);
      }

      fragment.appendChild(card);
    }

    els.articleList.appendChild(fragment);
  }

  function openArticle(index, pushHash = false) {
    const article = state.edition?.articles?.[index];
    if (!article) return;

    state.activeIndex = index;
    clearSelectedWord();
    updateReadButton(article);

    els.readerMeta.replaceChildren(...createMetaRow(article, false).childNodes);
    els.readerTitle.innerHTML = "";
    renderClickableWords(els.readerTitle, article.title || "Untitled article");

    els.readerBody.innerHTML = "";
    const paragraphs = Array.isArray(article.paragraphs) ? article.paragraphs : [];
    const savedBookmark = getBookmark(article);

    paragraphs.forEach((text, pIdx) => {
      if (!text) return;

      const row = document.createElement("div");
      row.className = "paragraph-row";
      row.dataset.paragraphIndex = String(pIdx);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "bookmark-btn";
      btn.setAttribute("aria-label", "Bookmark reading position");
      btn.innerHTML = BOOKMARK_SVG;
      btn.addEventListener("click", () => {
        const current = getBookmark(article);
        const next = current === pIdx ? null : pIdx;
        setBookmark(article, next);
        applyParagraphBookmarkUI(next);
      });

      const contentWrap = document.createElement("div");
      contentWrap.className = "paragraph-content";

      const p = document.createElement("p");
      renderClickableWords(p, text);
      contentWrap.appendChild(p);

      row.appendChild(btn);
      row.appendChild(contentWrap);
      els.readerBody.appendChild(row);
    });

    applyParagraphBookmarkUI(savedBookmark);

    if (article.url) {
      els.originalLink.href = article.url;
      els.originalLink.hidden = false;
    } else {
      els.originalLink.hidden = true;
    }

    els.listView.hidden = true;
    els.readerView.hidden = false;

    if (savedBookmark !== null) {
      const targetRow = els.readerBody.querySelector(
        `.paragraph-row[data-paragraph-index="${savedBookmark}"]`
      );
      if (targetRow) {
        requestAnimationFrame(() => {
          targetRow.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      }
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });
    }

    if (pushHash) {
      window.location.hash = `article-${index}`;
    }
  }

  function closeArticle(clearHash = false) {
    state.activeIndex = null;
    clearSelectedWord();
    els.readerView.hidden = true;
    els.listView.hidden = false;
    renderList();
    if (clearHash && window.location.hash) {
      history.pushState(null, "", window.location.pathname + window.location.search);
    }
  }

  function syncFromHash() {
    const match = window.location.hash.match(/^#article-(\d+)$/);
    if (!match) {
      if (state.activeIndex !== null) closeArticle(false);
      return;
    }
    const index = Number(match[1]);
    if (state.edition?.articles?.[index]) {
      openArticle(index, false);
    }
  }

  function handleWordInteraction(event) {
    const wordEl = event.target.closest(".word");
    if (!wordEl) return;
    if (event.type === "keydown" && event.key !== "Enter" && event.key !== " ") return;
    if (event.type === "keydown") event.preventDefault();
    selectWord(wordEl);
  }

  function bindEvents() {
    els.themeToggle.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "light";
      applyTheme(current === "dark" ? "light" : "dark");
    });

    els.filterButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filter = btn.dataset.filter || "all";
        els.filterButtons.forEach((b) => {
          const isActive = b === btn;
          b.classList.toggle("active", isActive);
          b.setAttribute("aria-selected", String(isActive));
        });
        renderList();
      });
    });

    els.sortToggle.addEventListener("click", () => {
      state.sortOrder = state.sortOrder === "newest" ? "oldest" : "newest";
      els.sortToggle.textContent = state.sortOrder === "newest" ? "Newest ↓" : "Oldest ↑";
      renderList();
    });

    els.markReadBtn.addEventListener("click", () => {
      if (state.activeIndex === null) return;
      const article = state.edition?.articles?.[state.activeIndex];
      if (!article) return;
      const nextRead = !isRead(article);
      setRead(article, nextRead);
      if (nextRead) {
        setBookmark(article, null);
        applyParagraphBookmarkUI(null);
      }
      updateReadButton(article);
    });

    els.backBtn.addEventListener("click", () => closeArticle(true));
    els.brandHome.addEventListener("click", (event) => {
      event.preventDefault();
      closeArticle(true);
    });

    els.readerView.addEventListener("click", handleWordInteraction);
    els.readerView.addEventListener("keydown", handleWordInteraction);

    els.popoverClose.addEventListener("click", clearSelectedWord);

    document.addEventListener("click", (event) => {
      if (els.popover.hidden) return;
      if (els.popover.contains(event.target) || event.target.closest(".word")) return;
      clearSelectedWord();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !els.popover.hidden) {
        clearSelectedWord();
      }
    });

    window.addEventListener("resize", () => {
      if (state.selectedWordEl && !els.popover.hidden) {
        positionPopover(state.selectedWordEl);
      }
    });

    window.addEventListener("scroll", () => {
      if (state.selectedWordEl && !els.popover.hidden) {
        positionPopover(state.selectedWordEl);
      }
    }, { passive: true });

    window.addEventListener("hashchange", syncFromHash);
  }

  async function init() {
    applyTheme(getInitialTheme());
    bindEvents();

    try {
      const response = await fetch("data/edition.json", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      state.edition = await response.json();
      renderList();
      syncFromHash();
    } catch (error) {
      els.editionMeta.textContent = "Unable to load edition";
      els.statusMessage.textContent =
        "Could not load public/data/edition.json. Serve public/ over HTTP (e.g. python3 -m http.server -d public).";
      els.statusMessage.hidden = false;
      console.error("Failed to load edition.json:", error);
    }
  }

  init();
})();
