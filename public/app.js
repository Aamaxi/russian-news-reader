(() => {
  const THEME_KEY = "russian-reader-theme";
  const READ_KEY = "russian-reader-read-v1";
  const BOOKMARKS_KEY = "russian-reader-bookmarks-v1";
  const CARDS_KEY = "russian-reader-cards-v1";
  const DAILY_STATS_KEY = "russian-reader-daily-v1";
  const TUTOR_KEY = "russian-reader-tutor-v1";
  const SYNC_KEY = "russian-reader-sync-key";
  const DAILY_CARD_GOAL = 15;
  const DAY_MS = 24 * 60 * 60 * 1000;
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

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function addDaysIso(isoDate, offsetDays) {
    const base = new Date(`${isoDate}T12:00:00Z`);
    if (Number.isNaN(base.getTime())) return isoDate;
    return new Date(base.getTime() + offsetDays * DAY_MS).toISOString().slice(0, 10);
  }

  function formatCalendarDate(isoDate, includeWeekday = true) {
    const d = new Date(`${isoDate}T12:00:00Z`);
    if (Number.isNaN(d.getTime())) return isoDate;
    return new Intl.DateTimeFormat("en-GB", {
      weekday: includeWeekday ? "short" : undefined,
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(d);
  }

  const state = {
    edition: null,
    filter: "all",
    sortOrder: "newest",
    activeIndex: null,
    activeView: "list",
    selectedWordEl: null,
    selectedWord: "",
    selectedContext: null,
    abortController: null,
    cache: new Map(),
    readMap: loadJsonStorage(READ_KEY, {}),
    bookmarks: loadJsonStorage(BOOKMARKS_KEY, {}),
    cards: loadJsonStorage(CARDS_KEY, {}),
    dailyStats: loadJsonStorage(DAILY_STATS_KEY, {}),
    tutor: loadJsonStorage(TUTOR_KEY, null),
    syncKey: localStorage.getItem(SYNC_KEY) || "",
    briefingCollapsed: false,
    cardMode: "vocab",
    practiceAll: false,
    reviewCardId: null,
    cardRevealed: false,
    activeExam: null,
    activeDrill: null,
    activeDrillTaskId: null,
    tutorShowHistory: false,
    preferredPace: "normal",
  };

  const els = {
    brandHome: document.getElementById("brand-home"),
    menuToggle: document.getElementById("menu-toggle"),
    menuDueDot: document.getElementById("menu-due-dot"),
    headerActions: document.getElementById("header-actions"),
    tutorBtn: document.getElementById("tutor-btn"),
    cardsBtn: document.getElementById("cards-btn"),
    cardsDueBadge: document.getElementById("cards-due-badge"),
    syncBtn: document.getElementById("sync-btn"),
    syncBtnLabel: document.getElementById("sync-btn-label"),
    themeToggle: document.getElementById("theme-toggle"),
    themeIcon: document.getElementById("theme-icon"),
    themeLabel: document.getElementById("theme-label"),
    listView: document.getElementById("list-view"),
    editionMeta: document.getElementById("edition-meta"),
    filterButtons: Array.from(document.querySelectorAll(".filter-btn[data-filter]")),
    sortToggle: document.getElementById("sort-toggle"),
    briefingCard: document.getElementById("briefing-card"),
    briefingToggle: document.getElementById("briefing-toggle"),
    briefingColumns: document.getElementById("briefing-columns"),
    articleList: document.getElementById("article-list"),
    statusMessage: document.getElementById("status-message"),
    readerView: document.getElementById("reader-view"),
    backBtn: document.getElementById("back-to-list"),
    markReadBtn: document.getElementById("mark-read-btn"),
    originalLink: document.getElementById("original-link"),
    readerMeta: document.getElementById("reader-meta"),
    readerTitle: document.getElementById("reader-title"),
    readerHeroWrap: document.getElementById("reader-hero-wrap"),
    readerHero: document.getElementById("reader-hero"),
    readerBody: document.getElementById("reader-body"),
    cardsView: document.getElementById("cards-view"),
    cardsBackBtn: document.getElementById("cards-back-btn"),
    cardModeButtons: Array.from(document.querySelectorAll(".filter-btn[data-card-mode]")),
    exportCsvBtn: document.getElementById("export-csv-btn"),
    cardsGoalText: document.getElementById("cards-goal-text"),
    cardsDueText: document.getElementById("cards-due-text"),
    cardsProgressFill: document.getElementById("cards-progress-fill"),
    flashcard: document.getElementById("flashcard"),
    flashcardKicker: document.getElementById("flashcard-kicker"),
    flashcardFront: document.getElementById("flashcard-front"),
    flashcardContext: document.getElementById("flashcard-context"),
    flashcardBack: document.getElementById("flashcard-back"),
    flashcardAnswer: document.getElementById("flashcard-answer"),
    flashcardMeta: document.getElementById("flashcard-meta"),
    flashcardAspect: document.getElementById("flashcard-aspect"),
    flashcardFullSentence: document.getElementById("flashcard-full-sentence"),
    revealCardBtn: document.getElementById("reveal-card-btn"),
    rateButtons: document.getElementById("rate-buttons"),
    rateBtnItems: Array.from(document.querySelectorAll(".rate-btn")),
    intAgain: document.getElementById("int-again"),
    intHard: document.getElementById("int-hard"),
    intGood: document.getElementById("int-good"),
    intEasy: document.getElementById("int-easy"),
    reviewEmpty: document.getElementById("review-empty"),
    reviewEmptyText: document.getElementById("review-empty-text"),
    fillTutorCardsBtn: document.getElementById("fill-tutor-cards-btn"),
    practiceAllBtn: document.getElementById("practice-all-btn"),
    cardsTutorStatus: document.getElementById("cards-tutor-status"),
    cardsTutorStatusText: document.getElementById("cards-tutor-status-text"),
    savedDeckTitle: document.getElementById("saved-deck-title"),
    savedDeckList: document.getElementById("saved-deck-list"),
    tutorView: document.getElementById("tutor-view"),
    tutorBackBtn: document.getElementById("tutor-back-btn"),
    tutorExamsBtn: document.getElementById("tutor-exams-btn"),
    tutorPaceBtn: document.getElementById("tutor-pace-btn"),
    tutorNextWeekBtn: document.getElementById("tutor-next-week-btn"),
    tutorLevelHeading: document.getElementById("tutor-level-heading"),
    tutorCountdown: document.getElementById("tutor-countdown"),
    startExamBtn: document.getElementById("start-exam-btn"),
    tutorWeakAreas: document.getElementById("tutor-weak-areas"),
    tutorStatus: document.getElementById("tutor-status"),
    tutorStatusText: document.getElementById("tutor-status-text"),
    tutorError: document.getElementById("tutor-error"),
    examPanel: document.getElementById("exam-panel"),
    examTitle: document.getElementById("exam-title"),
    examInstructions: document.getElementById("exam-instructions"),
    cancelExamBtn: document.getElementById("cancel-exam-btn"),
    examForm: document.getElementById("exam-form"),
    examQuestions: document.getElementById("exam-questions"),
    submitExamBtn: document.getElementById("submit-exam-btn"),
    examHistoryPanel: document.getElementById("exam-history-panel"),
    examHistoryTitle: document.getElementById("exam-history-title"),
    closeHistoryBtn: document.getElementById("close-history-btn"),
    examHistoryList: document.getElementById("exam-history-list"),
    drillPanel: document.getElementById("drill-panel"),
    drillTitle: document.getElementById("drill-title"),
    drillTip: document.getElementById("drill-tip"),
    closeDrillBtn: document.getElementById("close-drill-btn"),
    drillForm: document.getElementById("drill-form"),
    drillQuestions: document.getElementById("drill-questions"),
    checkDrillBtn: document.getElementById("check-drill-btn"),
    drillScore: document.getElementById("drill-score"),
    todayPanel: document.getElementById("today-panel"),
    planPanel: document.getElementById("plan-panel"),
    planTitle: document.getElementById("plan-title"),
    planProgressLabel: document.getElementById("plan-progress-label"),
    planNote: document.getElementById("plan-note"),
    planDays: document.getElementById("plan-days"),
    popover: document.getElementById("word-popover"),
    popoverWord: document.getElementById("popover-word"),
    popoverClose: document.getElementById("popover-close"),
    popoverLoading: document.getElementById("popover-loading"),
    popoverResult: document.getElementById("popover-result"),
    popoverTranslation: document.getElementById("popover-translation"),
    popoverBaseForm: document.getElementById("popover-base-form"),
    popoverGrammar: document.getElementById("popover-grammar"),
    popoverAspectRow: document.getElementById("popover-aspect-row"),
    popoverAspect: document.getElementById("popover-aspect"),
    popoverFooter: document.getElementById("popover-footer"),
    saveCardBtn: document.getElementById("save-card-btn"),
    popoverError: document.getElementById("popover-error"),
    syncModal: document.getElementById("sync-modal"),
    syncModalClose: document.getElementById("sync-modal-close"),
    syncForm: document.getElementById("sync-form"),
    syncKeyInput: document.getElementById("sync-key-input"),
    syncSubmitBtn: document.getElementById("sync-submit-btn"),
    syncSignoutBtn: document.getElementById("sync-signout-btn"),
    syncStatus: document.getElementById("sync-status"),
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

  function updateSyncUI() {
    const signedIn = Boolean(state.syncKey);
    els.syncBtn.classList.toggle("is-synced", signedIn);
    els.syncBtnLabel.textContent = signedIn ? "Synced ✓" : "Sign in";
    els.syncSignoutBtn.hidden = !signedIn;
    els.syncSubmitBtn.textContent = signedIn ? "Sync now" : "Sign in & Sync";
  }

  function showSyncStatus(message, isError = false) {
    els.syncStatus.textContent = message;
    els.syncStatus.classList.toggle("is-error", isError);
    els.syncStatus.hidden = !message;
  }

  async function pushStateToCloud() {
    if (!state.syncKey) return;
    try {
      await fetch("/api/state", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sync-Key": state.syncKey,
        },
        body: JSON.stringify({
          readMap: state.readMap,
          bookmarks: state.bookmarks,
          cards: state.cards,
          dailyStats: state.dailyStats,
          tutor: state.tutor,
        }),
      });
    } catch {
      // Keep local state intact if offline.
    }
  }

  function mergeCards(remoteCards, localCards) {
    const merged = { ...(remoteCards || {}) };
    for (const [id, localCard] of Object.entries(localCards || {})) {
      const remoteCard = merged[id];
      if (!remoteCard || (localCard.updatedAt || 0) >= (remoteCard.updatedAt || 0)) {
        merged[id] = localCard;
      }
    }
    return merged;
  }

  function mergeDailyStats(remoteStats, localStats) {
    const merged = { ...(remoteStats || {}) };
    for (const [day, count] of Object.entries(localStats || {})) {
      merged[day] = Math.max(Number(merged[day] || 0), Number(count || 0));
    }
    return merged;
  }

  async function pullAndMergeState(syncKey, pushAfter = true) {
    const response = await fetch("/api/state", {
      method: "GET",
      headers: { "X-Sync-Key": syncKey },
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `Sync failed (HTTP ${response.status}).`);
    }

    state.readMap = { ...(data.readMap || {}), ...state.readMap };
    state.bookmarks = { ...(data.bookmarks || {}), ...state.bookmarks };
    state.cards = mergeCards(data.cards, state.cards);
    state.dailyStats = mergeDailyStats(data.dailyStats, state.dailyStats);
    if (data.tutor && (!state.tutor || (data.tutor.updatedAt || 0) > (state.tutor.updatedAt || 0))) {
      state.tutor = data.tutor;
    }
    saveJsonStorage(READ_KEY, state.readMap);
    saveJsonStorage(BOOKMARKS_KEY, state.bookmarks);
    saveJsonStorage(CARDS_KEY, state.cards);
    saveJsonStorage(DAILY_STATS_KEY, state.dailyStats);
    if (state.tutor) saveJsonStorage(TUTOR_KEY, state.tutor);

    if (pushAfter) {
      await pushStateToCloud();
    }

    updateDueBadge();
    if (state.activeView === "cards") {
      renderCardsView();
    } else if (state.activeView === "tutor") {
      renderTutorView();
    } else if (state.edition) {
      renderList();
      if (state.activeIndex !== null) {
        const active = state.edition.articles?.[state.activeIndex];
        if (active) {
          updateReadButton(active);
          applyParagraphBookmarkUI(getBookmark(active));
        }
      }
    }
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
    pushStateToCloud();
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
    pushStateToCloud();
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

  function getArticleCategory(article) {
    if (article.category === "world") return "world";
    if (article.category === "sweden") return "sweden";
    if (article.category === "ai") return "ai";
    const src = (article.source || "").toLowerCase();
    if (src.includes("bbc") || src.includes("npr") || src.includes("guardian world") || src.includes("guardian us")) {
      return "world";
    }
    if (src.includes("svt") || src.includes("omni") || src.includes("svd") || src.includes("aftonbladet")) {
      return "sweden";
    }
    return "ai";
  }

  function matchesFilter(article, filter) {
    if (filter === "all") return true;
    return getArticleCategory(article) === filter;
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

  function getCardId(word, baseForm) {
    return (baseForm || word || "").trim().toLowerCase();
  }

  function updateSaveCardButton() {
    if (!state.selectedContext) {
      els.popoverFooter.hidden = true;
      return;
    }
    const id = getCardId(state.selectedContext.word, state.selectedContext.base_form);
    const exists = Boolean(id && state.cards[id]);
    els.saveCardBtn.classList.toggle("is-saved", exists);
    els.saveCardBtn.textContent = exists ? "Saved ✓" : "+ Save card";
    els.popoverFooter.hidden = false;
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
    state.selectedContext = null;
    els.popover.hidden = true;
    els.popoverLoading.hidden = true;
    els.popoverResult.hidden = true;
    els.popoverFooter.hidden = true;
    els.popoverError.hidden = true;
  }

  function showPopoverResult(wordEl, data, word, sentence) {
    els.popoverLoading.hidden = true;
    els.popoverError.hidden = true;
    els.popoverWord.textContent = data.stressed || word;
    els.popoverTranslation.textContent = data.translation || "—";
    els.popoverBaseForm.textContent = data.base_form || "—";
    els.popoverGrammar.textContent = data.grammar || "—";
    if (data.aspect_pair) {
      els.popoverAspect.textContent = data.aspect_pair;
      els.popoverAspectRow.hidden = false;
    } else {
      els.popoverAspectRow.hidden = true;
    }
    els.popoverResult.hidden = false;
    state.selectedContext = {
      word,
      stressed: data.stressed || word,
      base_form: data.base_form || word,
      translation: data.translation || "",
      grammar: data.grammar || "",
      aspect_pair: data.aspect_pair || "",
      sentence,
    };
    updateSaveCardButton();
    positionPopover(wordEl);
  }

  function showPopoverError(wordEl, message) {
    els.popoverLoading.hidden = true;
    els.popoverResult.hidden = true;
    els.popoverFooter.hidden = true;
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
    els.popoverFooter.hidden = true;
    els.popoverError.hidden = true;
    els.popoverLoading.hidden = false;
    els.popover.hidden = false;
    positionPopover(wordEl);

    if (state.cache.has(cacheKey)) {
      showPopoverResult(wordEl, state.cache.get(cacheKey), word, sentence);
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
        showPopoverResult(wordEl, data, word, sentence);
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

  function renderBriefing() {
    const briefings = state.edition?.briefings;
    const articles = state.edition?.articles || [];
    if (!briefings || typeof briefings !== "object") {
      els.briefingCard.hidden = true;
      return;
    }

    const groups = [];
    if ((state.filter === "all" || state.filter === "ai") && Array.isArray(briefings.ai) && briefings.ai.length) {
      groups.push({ title: "ИИ и технологии", items: briefings.ai });
    }
    if ((state.filter === "all" || state.filter === "world") && Array.isArray(briefings.world) && briefings.world.length) {
      groups.push({ title: "Мир и США", items: briefings.world });
    }
    if ((state.filter === "all" || state.filter === "sweden") && Array.isArray(briefings.sweden) && briefings.sweden.length) {
      groups.push({ title: "Швеция", items: briefings.sweden });
    }

    if (groups.length === 0) {
      els.briefingCard.hidden = true;
      return;
    }

    els.briefingCard.hidden = false;
    els.briefingCard.classList.toggle("is-collapsed", state.briefingCollapsed);
    els.briefingColumns.hidden = state.briefingCollapsed;
    els.briefingToggle.textContent = state.briefingCollapsed ? "Show" : "Hide";
    els.briefingToggle.setAttribute("aria-expanded", String(!state.briefingCollapsed));

    els.briefingColumns.innerHTML = "";
    const fragment = document.createDocumentFragment();

    for (const group of groups) {
      const section = document.createElement("div");
      section.className = "briefing-group";

      const heading = document.createElement("h3");
      heading.className = "briefing-group-title";
      heading.textContent = group.title;
      section.appendChild(heading);

      const list = document.createElement("ul");
      list.className = "briefing-list";

      for (const bullet of group.items) {
        if (!bullet?.text) continue;
        const li = document.createElement("li");
        li.className = "briefing-item";

        const textSpan = document.createElement("span");
        renderClickableWords(textSpan, bullet.text);
        li.appendChild(textSpan);

        const matchIndex = bullet.article_url
          ? articles.findIndex((a) => a.url === bullet.article_url)
          : -1;
        if (matchIndex !== -1) {
          const jumpBtn = document.createElement("button");
          jumpBtn.type = "button";
          jumpBtn.className = "briefing-jump";
          jumpBtn.textContent = "Читать →";
          jumpBtn.addEventListener("click", () => openArticle(matchIndex, true));
          li.appendChild(jumpBtn);
        }

        list.appendChild(li);
      }

      section.appendChild(list);
      fragment.appendChild(section);
    }

    els.briefingColumns.appendChild(fragment);
  }

  function renderList() {
    renderBriefing();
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

      const row = document.createElement("div");
      row.className = "article-card-row";

      const textCol = document.createElement("div");
      textCol.className = "article-card-text";
      textCol.appendChild(createMetaRow(article, true));

      const title = document.createElement("h2");
      title.className = "article-title";
      title.textContent = article.title || "Untitled article";
      textCol.appendChild(title);

      const firstParagraph = (article.paragraphs || []).find(Boolean);
      if (firstParagraph) {
        const excerpt = document.createElement("p");
        excerpt.className = "article-excerpt";
        excerpt.textContent = firstParagraph;
        textCol.appendChild(excerpt);
      }

      row.appendChild(textCol);

      if (article.image) {
        const thumb = document.createElement("img");
        thumb.className = "article-thumb";
        thumb.src = article.image;
        thumb.alt = "";
        thumb.loading = "lazy";
        thumb.referrerPolicy = "no-referrer";
        thumb.addEventListener("error", () => thumb.remove());
        thumb.addEventListener("load", () => {
          if (thumb.naturalWidth < 120 || thumb.naturalHeight < 80) {
            thumb.remove();
          }
        });
        row.appendChild(thumb);
      }

      card.appendChild(row);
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

    if (article.image) {
      els.readerHero.src = article.image;
      els.readerHero.alt = article.title || "";
      els.readerHeroWrap.hidden = false;
      els.readerHero.onerror = () => {
        els.readerHeroWrap.hidden = true;
      };
      els.readerHero.onload = () => {
        if (els.readerHero.naturalWidth < 200 || els.readerHero.naturalHeight < 120) {
          els.readerHeroWrap.hidden = true;
        }
      };
    } else {
      els.readerHero.removeAttribute("src");
      els.readerHeroWrap.hidden = true;
    }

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

    state.activeView = "reader";
    els.listView.hidden = true;
    els.cardsView.hidden = true;
    els.tutorView.hidden = true;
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
    state.activeView = "list";
    clearSelectedWord();
    els.readerView.hidden = true;
    els.cardsView.hidden = true;
    els.tutorView.hidden = true;
    els.listView.hidden = false;
    renderList();
    if (clearHash && window.location.hash) {
      history.pushState(null, "", window.location.pathname + window.location.search);
    }
  }

  // --- Flashcards & SM-2 Spaced Repetition ---

  function getAllCards() {
    return Object.values(state.cards).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function getDueCards() {
    const now = Date.now();
    return Object.values(state.cards)
      .filter((c) => (c.dueAt || 0) <= now)
      .sort((a, b) => (a.dueAt || 0) - (b.dueAt || 0));
  }

  function getTargetCardCount(task) {
    if (!task) return 0;
    const explicit = Number(task.targetCards);
    if (Number.isFinite(explicit) && explicit > 0) return Math.min(DAILY_CARD_GOAL, Math.max(3, explicit));
    const match = String(task.label || "").match(/\b(\d+)\b/);
    if (match) return Math.min(DAILY_CARD_GOAL, Math.max(3, Number(match[1])));
    const pace = state.tutor?.pace || state.preferredPace || "normal";
    return pace === "lighter" ? 6 : 10;
  }

  function getTodayTutorCardPlan() {
    const t = state.tutor;
    if (!t || !t.cefrLevel) {
      return { controlledByTutor: false, target: DAILY_CARD_GOAL, taskId: null, isExamDay: false };
    }
    const today = todayIso();
    const datedDays = getDatedPlanDays(t);
    const todayPlanDay = datedDays.find((d) => d.date === today);
    const examToday = (t.examHistory || []).some((e) => e.date === today);

    if (!todayPlanDay && examToday) {
      return { controlledByTutor: true, target: 0, taskId: null, isExamDay: true };
    }
    if (!todayPlanDay) {
      return { controlledByTutor: true, target: 0, taskId: null, isExamDay: false };
    }

    const cardsTask = (todayPlanDay.tasks || []).find((tk) => tk.type === "cards");
    if (!cardsTask) {
      return { controlledByTutor: true, target: 0, taskId: null, isExamDay: false };
    }

    return {
      controlledByTutor: true,
      target: getTargetCardCount(cardsTask),
      taskId: cardsTask.id,
      isExamDay: false,
    };
  }

  function updateDueBadge() {
    const plan = getTodayTutorCardPlan();
    const reviewedToday = Number(state.dailyStats[todayIso()] || 0);
    const remaining = plan.controlledByTutor
      ? Math.max(0, plan.target - reviewedToday)
      : Math.min(getDueCards().length, DAILY_CARD_GOAL);

    els.cardsDueBadge.textContent = String(remaining);
    els.cardsDueBadge.hidden = remaining === 0;
    if (els.menuDueDot) {
      els.menuDueDot.textContent = String(remaining);
      els.menuDueDot.hidden = remaining === 0;
    }
  }

  async function fillTutorVocabCards() {
    const plan = getTodayTutorCardPlan();
    const reviewedToday = Number(state.dailyStats[todayIso()] || 0);
    const dueCount = getDueCards().length;
    const needed = Math.max(1, Math.min(10, (plan.target || 10) - reviewedToday - dueCount));

    els.fillTutorCardsBtn.disabled = true;
    els.cardsTutorStatusText.textContent = `Asking your Tutor for ${needed} level-matched Russian ${needed === 1 ? "word" : "words"}…`;
    els.cardsTutorStatus.hidden = false;

    try {
      const existingWords = getAllCards().map((c) => c.base_form || c.word).filter(Boolean);
      const res = await callTutorApi({
        action: "generate_vocab",
        count: needed,
        level: state.tutor?.cefrLevel || "B1.1",
        targetLevel: state.tutor?.targetLevel || "B1.2",
        weakAreas: state.tutor?.weakAreas || [],
        existingWords,
      });

      const now = Date.now();
      for (const item of res.words || []) {
        const id = getCardId(item.word, item.base_form);
        if (!id || state.cards[id]) continue;
        state.cards[id] = {
          id,
          word: item.word || item.base_form || "",
          stressed: item.stressed || item.word || "",
          base_form: item.base_form || item.word || "",
          translation: item.translation || "",
          grammar: item.grammar || "",
          aspect_pair: item.aspect_pair || "",
          sentence: item.sentence || "",
          source: "tutor",
          interval: 0,
          ease: 2.5,
          reps: 0,
          dueAt: now,
          createdAt: now,
          updatedAt: now,
        };
      }
      saveJsonStorage(CARDS_KEY, state.cards);
      pushStateToCloud();
      updateDueBadge();
      renderCardsView();
    } catch (err) {
      els.reviewEmptyText.textContent = err.message || "Could not fetch Tutor words right now.";
    } finally {
      els.cardsTutorStatus.hidden = true;
      els.fillTutorCardsBtn.disabled = false;
    }
  }

  function computeNextSchedule(card, quality) {
    let reps = card.reps || 0;
    let interval = card.interval || 0;
    let ease = card.ease || 2.5;

    if (quality < 3) {
      return { reps: 0, interval: 0, ease: Math.max(1.3, ease - 0.2), dueAt: Date.now() + 60 * 1000 };
    }

    if (reps === 0) {
      interval = quality === 5 ? 4 : 1;
    } else if (reps === 1) {
      interval = quality === 3 ? 2 : quality === 5 ? 6 : 3;
    } else {
      const mult = quality === 3 ? 1.2 : quality === 5 ? ease * 1.3 : ease;
      interval = Math.max(1, Math.round(interval * mult));
    }

    reps += 1;
    ease = Math.max(1.3, ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
    return {
      reps,
      interval,
      ease: Number(ease.toFixed(2)),
      dueAt: Date.now() + interval * DAY_MS,
    };
  }

  function formatInterval(days) {
    if (days <= 0) return "1m";
    if (days === 1) return "1d";
    if (days < 30) return `${days}d`;
    return `${Math.round(days / 30)}mo`;
  }

  function buildClozeSentenceHtml(sentence, word, baseForm) {
    if (!sentence) return "";
    const hint = baseForm && baseForm.toLowerCase() !== word.toLowerCase() ? ` (${baseForm})` : "";
    const safeSentence = sentence.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const safeHint = hint.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const safeRegex = new RegExp(
      word.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i"
    );
    if (safeRegex.test(safeSentence)) {
      return safeSentence.replace(safeRegex, `<span class="cloze-blank">_____${safeHint}</span>`);
    }
    return `${safeSentence} <span class="cloze-blank">_____${safeHint}</span>`;
  }

  function renderSavedDeckList() {
    const all = getAllCards();
    els.savedDeckTitle.textContent = `Saved words (${all.length})`;
    els.savedDeckList.innerHTML = "";

    const fragment = document.createDocumentFragment();
    const now = Date.now();

    for (const card of all) {
      const row = document.createElement("div");
      row.className = "deck-item";

      const main = document.createElement("div");
      main.className = "deck-item-main";

      const wordSpan = document.createElement("span");
      wordSpan.className = "deck-item-word";
      wordSpan.textContent = card.stressed || card.base_form || card.word;

      const transSpan = document.createElement("span");
      transSpan.className = "deck-item-trans";
      transSpan.textContent = `— ${card.translation || ""}`;

      const sub = document.createElement("p");
      sub.className = "deck-item-sub";
      const dueLabel = (card.dueAt || 0) <= now
        ? "Due now"
        : `Due in ${formatInterval(Math.max(1, Math.ceil((card.dueAt - now) / DAY_MS)))}`;
      const originLabel = card.source === "tutor" ? "Tutor pick" : "";
      sub.textContent = [originLabel, card.grammar, card.aspect_pair, dueLabel].filter(Boolean).join(" · ");

      main.appendChild(wordSpan);
      main.appendChild(transSpan);
      main.appendChild(sub);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "deck-delete-btn";
      delBtn.setAttribute("aria-label", `Delete ${card.word}`);
      delBtn.textContent = "✕";
      delBtn.addEventListener("click", () => {
        delete state.cards[card.id];
        saveJsonStorage(CARDS_KEY, state.cards);
        pushStateToCloud();
        updateDueBadge();
        renderCardsView();
      });

      row.appendChild(main);
      row.appendChild(delBtn);
      fragment.appendChild(row);
    }

    els.savedDeckList.appendChild(fragment);
  }

  function renderCardsView() {
    const all = getAllCards();
    const due = getDueCards();
    const plan = getTodayTutorCardPlan();
    const reviewedToday = Number(state.dailyStats[todayIso()] || 0);
    const goal = plan.target;
    const remainingToday = Math.max(0, goal - reviewedToday);
    const pct = goal === 0 ? 100 : Math.min(100, Math.round((reviewedToday / goal) * 100));

    if (plan.controlledByTutor && goal === 0) {
      els.cardsGoalText.textContent = plan.isExamDay
        ? "Today: Exam Day — no flashcards assigned"
        : "Today: Rest day for flashcards";
      els.cardsDueText.textContent = "0 left today";
    } else {
      els.cardsGoalText.textContent = `Today: ${reviewedToday} / ${goal} cards reviewed`;
      els.cardsDueText.textContent = `${remainingToday} left today`;
    }
    els.cardsProgressFill.style.width = `${pct}%`;

    const capReached = !state.practiceAll && remainingToday === 0;
    const pool = state.practiceAll ? all : (capReached ? [] : due);
    const current = pool.find((c) => c.id === state.reviewCardId) || pool[0] || null;
    state.reviewCardId = current ? current.id : null;
    state.cardRevealed = false;

    if (!current) {
      els.flashcard.hidden = true;
      els.reviewEmpty.hidden = false;
      els.fillTutorCardsBtn.hidden = true;

      if (plan.controlledByTutor && goal === 0) {
        els.reviewEmptyText.textContent = plan.isExamDay
          ? "You completed your exam today — no flashcards required! Your Tutor will schedule your next card session tomorrow."
          : "No flashcards assigned by your Tutor today. Enjoy the break, or tap Extra practice below anytime.";
        els.practiceAllBtn.hidden = all.length === 0;
      } else if (remainingToday === 0) {
        els.reviewEmptyText.textContent =
          `All done for today! You finished your ${goal}-card Tutor goal (remaining due cards wait until tomorrow so they never pile up).`;
        els.practiceAllBtn.hidden = all.length === 0;
      } else if (due.length === 0) {
        const needed = remainingToday;
        const levelLabel = state.tutor?.cefrLevel ? ` (${state.tutor.cefrLevel})` : "";
        els.reviewEmptyText.textContent =
          `You have ${needed} ${needed === 1 ? "card" : "cards"} left in today's Tutor goal, but no saved cards are due right now. Let your Tutor pick ${needed} level-matched words, or save words while reading!`;
        els.fillTutorCardsBtn.textContent = `+ Add ${needed} Tutor ${needed === 1 ? "word" : "words"}${levelLabel}`;
        els.fillTutorCardsBtn.hidden = false;
        els.practiceAllBtn.hidden = all.length === 0;
      } else {
        els.reviewEmptyText.textContent =
          `All caught up! You've reviewed ${reviewedToday} ${reviewedToday === 1 ? "card" : "cards"} today.`;
        els.practiceAllBtn.hidden = all.length === 0;
      }
    } else {
      els.reviewEmpty.hidden = true;
      els.flashcard.hidden = false;
      els.flashcardBack.hidden = true;
      els.revealCardBtn.hidden = false;
      els.rateButtons.hidden = true;

      if (state.cardMode === "cloze" && current.sentence) {
        els.flashcardKicker.textContent = "Cloze · Fill in the right form";
        els.flashcardFront.textContent = "";
        els.flashcardContext.innerHTML = buildClozeSentenceHtml(
          current.sentence,
          current.word,
          current.base_form
        );
        els.flashcardAnswer.textContent = current.stressed || current.word;
        els.flashcardMeta.textContent = [current.translation, current.grammar].filter(Boolean).join(" · ");
        els.flashcardFullSentence.textContent = current.sentence;
        els.flashcardFullSentence.hidden = false;
      } else {
        els.flashcardKicker.textContent = current.source === "tutor" ? "Vocab · Tutor pick" : "Vocab";
        els.flashcardFront.textContent = current.word;
        els.flashcardContext.textContent = current.sentence || "";
        els.flashcardAnswer.textContent = current.translation || "—";
        const metaParts = [
          current.stressed && current.stressed !== current.word ? current.stressed : "",
          current.base_form ? `Base: ${current.base_form}` : "",
          current.grammar || "",
        ].filter(Boolean);
        els.flashcardMeta.textContent = metaParts.join(" · ");
        els.flashcardFullSentence.hidden = true;
      }

      if (current.aspect_pair) {
        els.flashcardAspect.textContent = `Aspect pair: ${current.aspect_pair}`;
        els.flashcardAspect.hidden = false;
      } else {
        els.flashcardAspect.hidden = true;
      }

      els.intAgain.textContent = "1m";
      els.intHard.textContent = formatInterval(computeNextSchedule(current, 3).interval);
      els.intGood.textContent = formatInterval(computeNextSchedule(current, 4).interval);
      els.intEasy.textContent = formatInterval(computeNextSchedule(current, 5).interval);
    }

    renderSavedDeckList();
  }

  function openCardsView(pushHash = false) {
    state.activeIndex = null;
    state.activeView = "cards";
    state.practiceAll = false;
    clearSelectedWord();
    els.listView.hidden = true;
    els.readerView.hidden = true;
    els.tutorView.hidden = true;
    els.cardsView.hidden = false;
    renderCardsView();
    window.scrollTo({ top: 0, behavior: "instant" });
    if (pushHash) {
      window.location.hash = "cards";
    }
  }

  // --- Personal Russian Tutor (CEFR Exams, Weekly Plan, Grammar Drills) ---

  function saveTutorState() {
    if (!state.tutor) return;
    state.tutor.updatedAt = Date.now();
    saveJsonStorage(TUTOR_KEY, state.tutor);
    updateDueBadge();
    pushStateToCloud();
  }

  function setTutorLoading(message) {
    els.tutorError.hidden = true;
    els.tutorStatusText.textContent = message || "Working…";
    els.tutorStatus.hidden = !message;
  }

  function showTutorError(message) {
    els.tutorStatus.hidden = true;
    els.tutorError.textContent = message;
    els.tutorError.hidden = !message;
  }

  async function callTutorApi(payload) {
    const response = await fetch("/api/tutor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `Tutor request failed (HTTP ${response.status}).`);
    }
    return data;
  }

  function getAvailableArticlesSummary() {
    const articles = state.edition?.articles || [];
    return articles.slice(0, 12).map((a) => ({
      title: a.title || "",
      category: getArticleCategory(a),
      url: a.url || "",
      paragraphs: Array.isArray(a.paragraphs) ? a.paragraphs.length : 3,
    }));
  }

  function getTargetWordCount(task) {
    if (!task) return 0;
    const explicit = Number(task.targetWords);
    if (Number.isFinite(explicit) && explicit > 0) return explicit;
    const match = String(task.label || "").match(/\b(\d+)\s+(?:new\s+|unfamiliar\s+|unknown\s+)?words?\b/i);
    if (match) return Number(match[1]);
    return task.type === "read" ? 3 : 0;
  }

  function countWordsSavedToday() {
    const today = todayIso();
    let count = 0;
    for (const card of Object.values(state.cards || {})) {
      if (!card?.createdAt) continue;
      const d = new Date(card.createdAt);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      if (iso === today) count += 1;
    }
    return count;
  }

  function resolveRecommendedArticles(datedDays) {
    const articles = state.edition?.articles || [];
    const recMap = new Map();
    if (!articles.length) return recMap;

    const candidates = articles.map((article, index) => ({
      index,
      article,
      category: getArticleCategory(article),
      unread: !isRead(article),
      paraCount: Array.isArray(article.paragraphs) ? article.paragraphs.length : 3,
    }));
    const usedIndices = new Set();

    for (const day of datedDays || []) {
      for (const task of day.tasks || []) {
        if (task.type !== "read") continue;

        if (task.articleUrl) {
          const exact = candidates.find((c) => c.article.url === task.articleUrl);
          if (exact) {
            usedIndices.add(exact.index);
            recMap.set(task.id, exact);
            continue;
          }
        }

        const labelLower = String(task.label || "").toLowerCase();
        let pref = task.sourcePref || "any";
        if (pref === "any") {
          if (/world|international|\bus\b|geopolit|economy|global/.test(labelLower)) pref = "world";
          else if (/swed|svt|svd|omni|aftonbladet/.test(labelLower)) pref = "sweden";
          else if (/\bai\b|tech|artificial|nvidia/.test(labelLower)) pref = "ai";
        }
        const wantsShort = /\bshort\b|\bbrief\b|\bquick\b/.test(labelLower);

        const ranked = candidates.slice().sort((a, b) => {
          const aUsed = usedIndices.has(a.index) ? 1 : 0;
          const bUsed = usedIndices.has(b.index) ? 1 : 0;
          if (aUsed !== bUsed) return aUsed - bUsed;

          if (a.unread !== b.unread) return a.unread ? -1 : 1;

          if (pref !== "any") {
            const aMatch = a.category === pref;
            const bMatch = b.category === pref;
            if (aMatch !== bMatch) return aMatch ? -1 : 1;
          }

          if (wantsShort && a.paraCount !== b.paraCount) {
            return a.paraCount - b.paraCount;
          }
          return a.index - b.index;
        });

        if (ranked.length) {
          usedIndices.add(ranked[0].index);
          recMap.set(task.id, ranked[0]);
        }
      }
    }

    return recMap;
  }

  function buildTaskListElement(tasks, completedMap, options = {}) {
    const { articleRecs = new Map(), isToday = false } = options;
    const savedToday = isToday ? countWordsSavedToday() : 0;
    const taskList = document.createElement("div");
    taskList.className = "plan-task-list";

    for (const task of tasks || []) {
      const isDone = Boolean(completedMap[task.id]);
      const rec = task.type === "read" ? articleRecs.get(task.id) : null;
      const targetWords = task.type === "read" ? getTargetWordCount(task) : 0;

      const row = document.createElement("div");
      row.className = `plan-task${isDone ? " is-done" : ""}`;

      const content = document.createElement("div");
      content.className = "plan-task-content";

      const label = document.createElement("label");
      label.className = "plan-task-label";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = isDone;
      checkbox.addEventListener("change", () => {
        if (!state.tutor.completedTasks) state.tutor.completedTasks = {};
        if (checkbox.checked) {
          state.tutor.completedTasks[task.id] = true;
        } else {
          delete state.tutor.completedTasks[task.id];
        }
        saveTutorState();
        renderTutorView();
      });

      const text = document.createElement("span");
      text.textContent = task.label || "";
      label.appendChild(checkbox);
      label.appendChild(text);
      content.appendChild(label);

      if (rec) {
        const recBtn = document.createElement("button");
        recBtn.type = "button";
        recBtn.className = "plan-article-link";
        const catLabel = rec.category === "world" ? "World & US" : rec.category === "sweden" ? "Sweden" : "AI & Tech";
        const readTag = isRead(rec.article) ? " · Read ✓" : "";
        const titleSpan = document.createElement("span");
        titleSpan.className = "plan-article-title";
        titleSpan.textContent = rec.article.title || "Open article";
        const metaSpan = document.createElement("span");
        metaSpan.className = "plan-article-meta";
        metaSpan.textContent = `${catLabel} · ${rec.paraCount} ¶${readTag}`;
        recBtn.appendChild(titleSpan);
        recBtn.appendChild(metaSpan);
        recBtn.addEventListener("click", () => openArticle(rec.index, true));
        content.appendChild(recBtn);
      }

      if (targetWords > 0) {
        const goalNote = document.createElement("span");
        const met = isToday && savedToday >= targetWords;
        goalNote.className = `plan-word-goal${met ? " is-met" : ""}`;
        goalNote.textContent = isToday
          ? (met
            ? `✓ ${savedToday} / ${targetWords} new words saved today`
            : `Words saved today: ${savedToday} / ${targetWords} — tap unfamiliar words & click + Save card`)
          : `Goal: tap & save ${targetWords} unfamiliar words`;
        content.appendChild(goalNote);
      }

      if (task.type === "cards" && isToday) {
        const cardTarget = getTargetCardCount(task);
        const reviewedToday = Number(state.dailyStats[todayIso()] || 0);
        const met = reviewedToday >= cardTarget;
        const cardNote = document.createElement("span");
        cardNote.className = `plan-word-goal${met ? " is-met" : ""}`;
        cardNote.textContent = met
          ? `✓ ${reviewedToday} / ${cardTarget} cards reviewed today`
          : `Reviewed today: ${reviewedToday} / ${cardTarget} (auto-checks when done)`;
        content.appendChild(cardNote);
      }

      row.appendChild(content);

      const actionBtn = document.createElement("button");
      actionBtn.type = "button";
      actionBtn.className = "briefing-jump";
      if (task.type === "drill") {
        actionBtn.textContent = "Start drill";
        actionBtn.addEventListener("click", () => startGrammarDrill(task.topic || task.label, task.id));
      } else if (task.type === "cards") {
        actionBtn.textContent = "Cards →";
        actionBtn.addEventListener("click", () => openCardsView(true));
      } else if (rec) {
        actionBtn.textContent = "Open →";
        actionBtn.addEventListener("click", () => openArticle(rec.index, true));
      } else {
        actionBtn.textContent = "Read →";
        actionBtn.addEventListener("click", () => closeArticle(true));
      }
      row.appendChild(actionBtn);
      taskList.appendChild(row);
    }

    return taskList;
  }

  function getDatedPlanDays(tutor) {
    const plan = tutor?.weeklyPlan;
    if (!plan || !Array.isArray(plan.days) || !plan.days.length) return [];
    const startDate = plan.startedAt || todayIso();
    const examOnStartDate = (tutor.examHistory || []).some((e) => e.date === startDate);
    const startOffset = examOnStartDate ? 1 : 0;
    return plan.days.map((day, idx) => ({
      ...day,
      dayNumber: day.day || idx + 1,
      date: day.date || addDaysIso(startDate, startOffset + idx),
    }));
  }

  function renderExamHistory(examHistory) {
    els.examHistoryTitle.textContent = `Past Exams (${examHistory.length})`;
    els.examHistoryList.innerHTML = "";
    const fragment = document.createDocumentFragment();

    // Show newest exam first
    const ordered = examHistory.map((exam, idx) => ({ exam, number: idx + 1 })).reverse();
    for (const { exam, number } of ordered) {
      const card = document.createElement("div");
      card.className = "tutor-panel";

      const header = document.createElement("div");
      header.className = "tutor-panel-header";
      const headerLeft = document.createElement("div");

      const kicker = document.createElement("p");
      kicker.className = "briefing-kicker";
      const label = number === 1 ? "Placement Exam" : `Milestone Exam #${number}`;
      kicker.textContent = `${label} · ${formatDate(exam.date)}`;

      const headline = document.createElement("h3");
      headline.className = "tutor-panel-title";
      headline.textContent = `Estimated Level: ${exam.cefr_level} (${exam.score}/${exam.max_score})`;

      headerLeft.appendChild(kicker);
      headerLeft.appendChild(headline);
      header.appendChild(headerLeft);
      card.appendChild(header);

      if (exam.summary) {
        const summary = document.createElement("p");
        summary.className = "report-summary";
        summary.textContent = exam.summary;
        card.appendChild(summary);
      }

      const hasImproved = Array.isArray(exam.improved) && exam.improved.length;
      const hasWeak = Array.isArray(exam.weak_areas) && exam.weak_areas.length;
      if (hasImproved || hasWeak) {
        const lists = document.createElement("div");
        lists.className = "report-lists";

        if (hasImproved) {
          const wrap = document.createElement("div");
          const h4 = document.createElement("h4");
          h4.className = "report-subhead";
          h4.textContent = "Strengths & Improvements";
          const ul = document.createElement("ul");
          ul.className = "report-bullets";
          for (const item of exam.improved) {
            const li = document.createElement("li");
            li.textContent = item;
            ul.appendChild(li);
          }
          wrap.appendChild(h4);
          wrap.appendChild(ul);
          lists.appendChild(wrap);
        }

        if (hasWeak) {
          const wrap = document.createElement("div");
          const h4 = document.createElement("h4");
          h4.className = "report-subhead";
          h4.textContent = "Focus Next";
          const ul = document.createElement("ul");
          ul.className = "report-bullets";
          for (const item of exam.weak_areas) {
            const li = document.createElement("li");
            li.textContent = item;
            ul.appendChild(li);
          }
          wrap.appendChild(h4);
          wrap.appendChild(ul);
          lists.appendChild(wrap);
        }

        card.appendChild(lists);
      }

      if (Array.isArray(exam.feedback) && exam.feedback.length) {
        const details = document.createElement("details");
        details.className = "report-details";
        const summaryEl = document.createElement("summary");
        summaryEl.textContent = "View question-by-question feedback";
        details.appendChild(summaryEl);

        const fbList = document.createElement("div");
        fbList.className = "report-feedback-list";
        for (const fb of exam.feedback) {
          const row = document.createElement("div");
          row.className = `feedback-row ${fb.correct ? "is-correct" : "is-wrong"}`;
          row.textContent = `${fb.correct ? "✓" : "✕"} ${String(fb.id || "").toUpperCase()}: ${fb.explanation}`;
          fbList.appendChild(row);
        }
        details.appendChild(fbList);
        card.appendChild(details);
      }

      fragment.appendChild(card);
    }

    els.examHistoryList.appendChild(fragment);
  }

  function renderTodaySpotlight(tutor, datedDays, today, completedMap, articleRecs) {
    els.todayPanel.innerHTML = "";
    const examToday = (tutor.examHistory || []).slice().reverse().find((e) => e.date === today);
    const todayPlanDay = datedDays.find((d) => d.date === today);
    const firstPlanDay = datedDays[0] || null;
    const lastPlanDay = datedDays[datedDays.length - 1] || null;

    if (todayPlanDay) {
      const head = document.createElement("div");
      head.className = "tutor-panel-header";
      const left = document.createElement("div");

      const kicker = document.createElement("p");
      kicker.className = "briefing-kicker";
      kicker.textContent = `Today · ${formatCalendarDate(today)}`;

      const title = document.createElement("h3");
      title.className = "tutor-panel-title";
      title.textContent = todayPlanDay.focus
        ? `Today's Focus: ${todayPlanDay.focus}`
        : `Today's Study Tasks (Day ${todayPlanDay.dayNumber})`;

      left.appendChild(kicker);
      left.appendChild(title);

      const tasks = todayPlanDay.tasks || [];
      const doneCount = tasks.filter((tk) => completedMap[tk.id]).length;
      const badge = document.createElement("span");
      badge.className = `day-badge ${tasks.length && doneCount === tasks.length ? "is-done" : "is-today"}`;
      badge.textContent = tasks.length && doneCount === tasks.length
        ? "All done ✓"
        : `${doneCount} / ${tasks.length} done`;

      head.appendChild(left);
      head.appendChild(badge);
      els.todayPanel.appendChild(head);
      els.todayPanel.appendChild(buildTaskListElement(tasks, completedMap, { articleRecs, isToday: true }));
      els.todayPanel.hidden = false;
      return todayPlanDay.date;
    }

    if (examToday) {
      const head = document.createElement("div");
      head.className = "tutor-panel-header";
      const left = document.createElement("div");

      const kicker = document.createElement("p");
      kicker.className = "briefing-kicker";
      kicker.textContent = `Today · ${formatCalendarDate(today)}`;

      const title = document.createElement("h3");
      title.className = "tutor-panel-title";
      title.textContent = `Exam Completed — ${examToday.cefr_level} (${examToday.score}/${examToday.max_score})`;

      left.appendChild(kicker);
      left.appendChild(title);

      const badge = document.createElement("span");
      badge.className = "day-badge is-done";
      badge.textContent = "Done ✓";

      head.appendChild(left);
      head.appendChild(badge);
      els.todayPanel.appendChild(head);

      if (examToday.summary) {
        const summary = document.createElement("p");
        summary.className = "report-summary";
        summary.textContent = examToday.summary;
        els.todayPanel.appendChild(summary);
      }

      if (firstPlanDay) {
        const nextNote = document.createElement("p");
        nextNote.className = "tutor-panel-sub";
        nextNote.textContent = `Your 7-day study plan starts ${formatCalendarDate(firstPlanDay.date)} — preview the schedule below.`;
        els.todayPanel.appendChild(nextNote);
      }

      const actions = document.createElement("div");
      actions.className = "today-actions";
      const reportBtn = document.createElement("button");
      reportBtn.type = "button";
      reportBtn.className = "secondary-btn";
      reportBtn.textContent = "View full exam report";
      reportBtn.addEventListener("click", () => {
        state.tutorShowHistory = true;
        renderTutorView();
      });
      actions.appendChild(reportBtn);
      els.todayPanel.appendChild(actions);
      els.todayPanel.hidden = false;
      return null;
    }

    if (lastPlanDay && today > lastPlanDay.date) {
      const head = document.createElement("div");
      head.className = "tutor-panel-header";
      const left = document.createElement("div");

      const kicker = document.createElement("p");
      kicker.className = "briefing-kicker";
      kicker.textContent = `Today · ${formatCalendarDate(today)}`;

      const title = document.createElement("h3");
      title.className = "tutor-panel-title";
      title.textContent = `Week ${tutor.weeklyPlan?.weekNumber || 1} finished!`;

      const sub = document.createElement("p");
      sub.className = "tutor-panel-sub";
      sub.textContent = "Ready for a fresh set of 7 daily assignments tailored to your progress?";

      left.appendChild(kicker);
      left.appendChild(title);
      left.appendChild(sub);

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "primary-btn";
      nextBtn.textContent = "Start Next Week's Plan";
      nextBtn.addEventListener("click", () => regeneratePlan(true));

      head.appendChild(left);
      head.appendChild(nextBtn);
      els.todayPanel.appendChild(head);
      els.todayPanel.hidden = false;
      return null;
    }

    els.todayPanel.hidden = true;
    return null;
  }

  function renderTutorView() {
    const t = state.tutor;
    const pace = t?.pace || state.preferredPace || "normal";
    els.tutorPaceBtn.textContent = pace === "lighter" ? "Pace: Lighter" : "Pace: Normal";

    if (!t || !t.cefrLevel) {
      els.tutorLevelHeading.textContent = "Take your CEFR placement exam";
      els.tutorCountdown.textContent = "10 short questions (A1–C1) to find your level and generate a custom 7-day study plan.";
      els.startExamBtn.textContent = "Take Placement Exam";
      els.tutorWeakAreas.hidden = true;
      els.tutorExamsBtn.hidden = true;
      els.tutorNextWeekBtn.hidden = true;
      els.examHistoryPanel.hidden = true;
      els.todayPanel.hidden = true;
      els.planPanel.hidden = true;
      return;
    }

    els.tutorLevelHeading.textContent = `${t.cefrLevel} → Target: ${t.targetLevel || "Next level"}`;
    const daysLeft = t.nextExamDueAt
      ? Math.ceil((t.nextExamDueAt - Date.now()) / DAY_MS)
      : 30;
    if (daysLeft <= 0) {
      els.tutorCountdown.textContent = "Monthly milestone exam is due! Take it to measure your progress.";
      els.startExamBtn.textContent = "Take Monthly Exam";
    } else {
      els.tutorCountdown.textContent = `Next milestone exam in ${daysLeft} ${daysLeft === 1 ? "day" : "days"} (or take one early anytime).`;
      els.startExamBtn.textContent = "Take Re-Exam";
    }

    const examHistory = Array.isArray(t.examHistory) ? t.examHistory : [];
    els.tutorExamsBtn.hidden = examHistory.length === 0;
    els.tutorExamsBtn.textContent = state.tutorShowHistory
      ? "← Today's plan"
      : `Past exams (${examHistory.length})`;
    els.tutorNextWeekBtn.hidden = false;

    if (Array.isArray(t.weakAreas) && t.weakAreas.length) {
      els.tutorWeakAreas.innerHTML = "";
      for (const area of t.weakAreas) {
        const chip = document.createElement("span");
        chip.className = "tutor-chip";
        chip.textContent = area;
        els.tutorWeakAreas.appendChild(chip);
      }
      els.tutorWeakAreas.hidden = false;
    } else {
      els.tutorWeakAreas.hidden = true;
    }

    if (state.activeExam) {
      els.examHistoryPanel.hidden = true;
      els.todayPanel.hidden = true;
      els.planPanel.hidden = true;
      return;
    }

    if (state.tutorShowHistory && examHistory.length) {
      renderExamHistory(examHistory);
      els.examHistoryPanel.hidden = false;
      els.todayPanel.hidden = true;
      els.planPanel.hidden = true;
      return;
    }

    els.examHistoryPanel.hidden = true;

    const plan = t.weeklyPlan;
    const allDatedDays = getDatedPlanDays(t);
    const completedMap = t.completedTasks || {};
    const today = todayIso();
    const tomorrow = addDaysIso(today, 1);
    const upcomingDays = allDatedDays.filter((d) => d.date >= today).slice(0, 7);
    const activeDays = upcomingDays.length ? upcomingDays : allDatedDays;
    const articleRecs = resolveRecommendedArticles(activeDays);

    const spotlightDate = renderTodaySpotlight(t, allDatedDays, today, completedMap, articleRecs);

    if (activeDays.length) {
      els.planPanel.hidden = false;
      const rangeLabel = `${formatCalendarDate(activeDays[0].date, false)} – ${formatCalendarDate(activeDays[activeDays.length - 1].date, false)}`;
      els.planTitle.textContent = `Upcoming 7-Day Schedule · ${rangeLabel}`;
      if (plan.note) {
        els.planNote.textContent = plan.note;
        els.planNote.hidden = false;
      } else {
        els.planNote.hidden = true;
      }

      let totalTasks = 0;
      let doneTasks = 0;
      for (const day of activeDays) {
        for (const task of day.tasks || []) {
          totalTasks += 1;
          if (completedMap[task.id]) doneTasks += 1;
        }
      }

      els.planDays.innerHTML = "";
      const fragment = document.createDocumentFragment();

      for (const day of activeDays) {
        // Avoid duplicating today's tasks when already featured in the Today spotlight
        if (spotlightDate && day.date === spotlightDate) continue;

        const tasks = day.tasks || [];
        const dayDoneCount = tasks.filter((tk) => completedMap[tk.id]).length;
        const isAllDone = tasks.length > 0 && dayDoneCount === tasks.length;
        const isTomorrow = day.date === tomorrow;
        const isPast = day.date < today;

        const card = document.createElement("div");
        card.className = "plan-day-card"
          + (isTomorrow ? " is-tomorrow" : "")
          + (isPast ? " is-past" : "");

        const head = document.createElement("div");
        head.className = "plan-day-head";

        const titleWrap = document.createElement("div");
        titleWrap.className = "plan-day-title-wrap";

        const dayTitle = document.createElement("h4");
        dayTitle.className = "plan-day-title";
        dayTitle.textContent = formatCalendarDate(day.date);

        titleWrap.appendChild(dayTitle);

        if (isTomorrow) {
          const badge = document.createElement("span");
          badge.className = "day-badge is-tomorrow";
          badge.textContent = "Tomorrow";
          titleWrap.appendChild(badge);
        } else if (isAllDone) {
          const badge = document.createElement("span");
          badge.className = "day-badge is-done";
          badge.textContent = "Done ✓";
          titleWrap.appendChild(badge);
        } else if (isPast) {
          const badge = document.createElement("span");
          badge.className = "day-badge";
          badge.textContent = "Past";
          titleWrap.appendChild(badge);
        }

        const dayFocus = document.createElement("span");
        dayFocus.className = "plan-day-focus";
        dayFocus.textContent = day.focus || "";

        head.appendChild(titleWrap);
        head.appendChild(dayFocus);
        card.appendChild(head);
        card.appendChild(buildTaskListElement(tasks, completedMap, { articleRecs, isToday: false }));
        fragment.appendChild(card);
      }

      els.planDays.appendChild(fragment);
      els.planProgressLabel.textContent = `${doneTasks} / ${totalTasks} done`;
    } else {
      els.planPanel.hidden = true;
    }
  }

  function renderExamForm(exam) {
    els.examTitle.textContent = exam.title || "Russian CEFR Exam";
    els.examInstructions.textContent = exam.instructions || "Answer what you can so your level estimate is accurate.";
    els.examQuestions.innerHTML = "";

    const fragment = document.createDocumentFragment();
    (exam.questions || []).forEach((q, idx) => {
      const box = document.createElement("div");
      box.className = "exam-q";

      const meta = document.createElement("div");
      meta.className = "exam-q-meta";
      meta.textContent = `Q${idx + 1} · ${q.level || ""} · ${q.skill || q.type}`.replace(/\s·\s·\s/g, " · ");
      box.appendChild(meta);

      const prompt = document.createElement("p");
      prompt.className = "exam-q-prompt";
      prompt.textContent = q.prompt || "";
      box.appendChild(prompt);

      if (q.type === "mcq" && Array.isArray(q.options) && q.options.length) {
        const optsWrap = document.createElement("div");
        optsWrap.className = "exam-options";
        for (const opt of q.options) {
          const label = document.createElement("label");
          label.className = "exam-option";
          const radio = document.createElement("input");
          radio.type = "radio";
          radio.name = q.id;
          radio.value = opt;
          const span = document.createElement("span");
          span.textContent = opt;
          label.appendChild(radio);
          label.appendChild(span);
          optsWrap.appendChild(label);
        }
        box.appendChild(optsWrap);
      } else if (q.type === "write") {
        const area = document.createElement("textarea");
        area.name = q.id;
        area.className = "exam-textarea";
        area.placeholder = "Write your Russian answer here…";
        box.appendChild(area);
      } else {
        const input = document.createElement("input");
        input.type = "text";
        input.name = q.id;
        input.className = "sync-input";
        input.placeholder = "Type the Russian word…";
        box.appendChild(input);
      }

      fragment.appendChild(box);
    });

    els.examQuestions.appendChild(fragment);
    els.examPanel.hidden = false;
    els.examHistoryPanel.hidden = true;
    els.todayPanel.hidden = true;
    els.planPanel.hidden = true;
    els.drillPanel.hidden = true;
  }

  async function startExam() {
    els.startExamBtn.disabled = true;
    setTutorLoading("Generating your 10-question CEFR Russian exam…");
    try {
      const savedWords = getAllCards().slice(0, 12).map((c) => c.base_form || c.word);
      const exam = await callTutorApi({
        action: "generate_exam",
        currentLevel: state.tutor?.cefrLevel || "",
        weakAreas: state.tutor?.weakAreas || [],
        savedWords,
        isReexam: Boolean(state.tutor?.cefrLevel),
      });
      state.activeExam = exam;
      state.tutorShowHistory = false;
      setTutorLoading("");
      renderExamForm(exam);
    } catch (err) {
      showTutorError(err.message || "Could not generate exam.");
    } finally {
      els.startExamBtn.disabled = false;
    }
  }

  async function submitExam(event) {
    event.preventDefault();
    if (!state.activeExam) return;

    const formData = new FormData(els.examForm);
    const answers = {};
    for (const q of state.activeExam.questions || []) {
      answers[q.id] = String(formData.get(q.id) || "").trim();
    }

    const prevHistory = state.tutor?.examHistory || [];
    const previousExam = prevHistory.length ? prevHistory[prevHistory.length - 1] : null;
    const pace = state.tutor?.pace || state.preferredPace || "normal";

    els.submitExamBtn.disabled = true;
    setTutorLoading("Grading your exam and building your personalized 7-day study plan…");
    try {
      const graded = await callTutorApi({
        action: "grade_exam",
        questions: state.activeExam.questions,
        answers,
        previousExam,
        pace,
        availableArticles: getAvailableArticlesSummary(),
      });

      const report = {
        date: todayIso(),
        score: graded.score ?? 0,
        max_score: graded.max_score ?? (state.activeExam.questions?.length || 10),
        cefr_level: graded.cefr_level || "B1.1",
        target_level: graded.target_level || "B1.2",
        summary: graded.summary || "",
        improved: Array.isArray(graded.improved) ? graded.improved : [],
        weak_areas: Array.isArray(graded.weak_areas) ? graded.weak_areas : [],
        feedback: Array.isArray(graded.feedback) ? graded.feedback : [],
      };

      const nextWeekNum = (state.tutor?.weeklyPlan?.weekNumber || 0) + 1;
      state.tutor = {
        cefrLevel: report.cefr_level,
        targetLevel: report.target_level,
        weakAreas: report.weak_areas,
        pace,
        nextExamDueAt: Date.now() + 30 * DAY_MS,
        examHistory: [...prevHistory, report],
        weeklyPlan: {
          weekNumber: nextWeekNum,
          startedAt: todayIso(),
          note: "",
          days: Array.isArray(graded.weekly_plan) ? graded.weekly_plan : [],
        },
        completedTasks: {},
        updatedAt: Date.now(),
      };
      state.activeExam = null;
      state.tutorShowHistory = false;
      els.examPanel.hidden = true;
      saveTutorState();
      setTutorLoading("");
      renderTutorView();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      showTutorError(err.message || "Could not grade exam.");
    } finally {
      els.submitExamBtn.disabled = false;
    }
  }

  async function regeneratePlan(isNextWeek, newPace = null) {
    if (!state.tutor) return;
    const pace = newPace || state.tutor.pace || "normal";
    setTutorLoading(
      isNextWeek
        ? "Refreshing your 7-day rolling study plan…"
        : `Adjusting study plan to ${pace} pace…`
    );
    try {
      const plan = await callTutorApi({
        action: "generate_plan",
        tutorState: state.tutor,
        pace,
        isNextWeek,
        availableArticles: getAvailableArticlesSummary(),
      });
      const today = todayIso();
      const examToday = (state.tutor.examHistory || []).some((e) => e.date === today);
      const startOffset = examToday ? 1 : 0;
      const stampedDays = (Array.isArray(plan.days) ? plan.days : []).map((d, idx) => ({
        ...d,
        date: addDaysIso(today, startOffset + idx),
      }));
      state.tutor.pace = pace;
      state.tutor.weeklyPlan = {
        weekNumber: plan.weekNumber || ((state.tutor.weeklyPlan?.weekNumber || 1) + (isNextWeek ? 1 : 0)),
        startedAt: today,
        note: plan.note || "",
        days: stampedDays,
      };
      state.tutor.completedTasks = {};
      saveTutorState();
      setTutorLoading("");
      renderTutorView();
    } catch (err) {
      showTutorError(err.message || "Could not update study plan.");
    }
  }

  async function ensureRollingSchedule() {
    const t = state.tutor;
    if (!t || !t.cefrLevel || state.activeExam || state.extendingPlan) return;

    const today = todayIso();
    const examToday = (t.examHistory || []).some((e) => e.date === today);
    const windowStart = examToday ? addDaysIso(today, 1) : today;
    const targetDates = Array.from({ length: 7 }, (_, i) => addDaysIso(windowStart, i));

    const existingDays = getDatedPlanDays(t);
    const existingByDate = new Map(existingDays.map((d) => [d.date, d]));
    const missingDates = targetDates.filter((d) => !existingByDate.has(d));

    if (!missingDates.length) return;

    state.extendingPlan = true;
    setTutorLoading(`Adding ${missingDates.length} new ${missingDates.length === 1 ? "day" : "days"} to keep your 7-day schedule ahead…`);
    try {
      const res = await callTutorApi({
        action: "extend_plan",
        tutorState: t,
        pace: t.pace || state.preferredPace || "normal",
        missingDates,
        recentFocuses: existingDays.slice(-5).map((d) => d.focus).filter(Boolean),
        availableArticles: getAvailableArticlesSummary(),
      });

      const newDays = Array.isArray(res.days) ? res.days : [];
      newDays.forEach((day, idx) => {
        const assignedDate = (day.date && missingDates.includes(day.date))
          ? day.date
          : missingDates[idx];
        if (!assignedDate) return;
        existingByDate.set(assignedDate, {
          ...day,
          date: assignedDate,
        });
      });

      const cutoffDate = addDaysIso(today, -7);
      const mergedDays = Array.from(existingByDate.values())
        .filter((d) => d.date >= cutoffDate)
        .sort((a, b) => a.date.localeCompare(b.date));

      if (!t.weeklyPlan) {
        t.weeklyPlan = { weekNumber: 1, startedAt: windowStart, note: "", days: [] };
      }
      t.weeklyPlan.days = mergedDays;
      saveTutorState();
      setTutorLoading("");
      renderTutorView();
    } catch {
      // Non-fatal: keep showing existing days if offline or rate-limited
      setTutorLoading("");
    } finally {
      state.extendingPlan = false;
    }
  }

  async function startGrammarDrill(topic, taskId) {
    setTutorLoading(`Preparing a 5-question drill on "${topic}"…`);
    try {
      const drill = await callTutorApi({
        action: "generate_drill",
        topic,
        level: state.tutor?.cefrLevel || "B1",
      });
      state.activeDrill = drill;
      state.activeDrillTaskId = taskId;
      setTutorLoading("");

      els.drillTitle.textContent = drill.topic || topic;
      els.drillTip.textContent = drill.tip || "";
      els.drillScore.hidden = true;
      els.drillQuestions.innerHTML = "";

      const fragment = document.createDocumentFragment();
      (drill.questions || []).forEach((q, idx) => {
        const box = document.createElement("div");
        box.className = "exam-q";
        box.dataset.drillId = q.id;

        const prompt = document.createElement("p");
        prompt.className = "exam-q-prompt";
        prompt.textContent = `${idx + 1}. ${q.prompt || ""}`;
        box.appendChild(prompt);

        if (q.type === "mcq" && Array.isArray(q.options) && q.options.length) {
          const optsWrap = document.createElement("div");
          optsWrap.className = "exam-options";
          for (const opt of q.options) {
            const label = document.createElement("label");
            label.className = "exam-option";
            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = `drill-${q.id}`;
            radio.value = opt;
            const span = document.createElement("span");
            span.textContent = opt;
            label.appendChild(radio);
            label.appendChild(span);
            optsWrap.appendChild(label);
          }
          box.appendChild(optsWrap);
        } else {
          const input = document.createElement("input");
          input.type = "text";
          input.name = `drill-${q.id}`;
          input.className = "sync-input";
          input.placeholder = "Type the Russian word…";
          box.appendChild(input);
        }

        const fb = document.createElement("p");
        fb.className = "drill-feedback";
        fb.hidden = true;
        box.appendChild(fb);

        fragment.appendChild(box);
      });

      els.drillQuestions.appendChild(fragment);
      els.drillPanel.hidden = false;
      els.drillPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      showTutorError(err.message || "Could not generate grammar drill.");
    }
  }

  function checkGrammarDrill(event) {
    event.preventDefault();
    if (!state.activeDrill) return;

    const formData = new FormData(els.drillForm);
    const normalize = (s) => String(s || "").trim().toLowerCase().replace(/ё/g, "е");
    let correctCount = 0;
    const questions = state.activeDrill.questions || [];

    for (const q of questions) {
      const userAns = String(formData.get(`drill-${q.id}`) || "").trim();
      const isCorrect = normalize(userAns) === normalize(q.answer);
      if (isCorrect) correctCount += 1;

      const box = els.drillQuestions.querySelector(`.exam-q[data-drill-id="${q.id}"]`);
      const fb = box?.querySelector(".drill-feedback");
      if (fb) {
        fb.className = `drill-feedback ${isCorrect ? "is-correct" : "is-wrong"}`;
        fb.textContent = isCorrect
          ? `✓ Correct! ${q.explanation || ""}`
          : `✕ Answer: ${q.answer}. ${q.explanation || ""}`;
        fb.hidden = false;
      }
    }

    els.drillScore.textContent = `Score: ${correctCount} / ${questions.length}`;
    els.drillScore.hidden = false;

    if (state.activeDrillTaskId && state.tutor) {
      if (!state.tutor.completedTasks) state.tutor.completedTasks = {};
      state.tutor.completedTasks[state.activeDrillTaskId] = true;
      saveTutorState();
      renderTutorView();
    }
  }

  function openTutorView(pushHash = false) {
    state.activeIndex = null;
    state.activeView = "tutor";
    state.tutorShowHistory = false;
    clearSelectedWord();
    els.listView.hidden = true;
    els.readerView.hidden = true;
    els.cardsView.hidden = true;
    els.tutorView.hidden = false;
    renderTutorView();
    ensureRollingSchedule();
    window.scrollTo({ top: 0, behavior: "instant" });
    if (pushHash) {
      window.location.hash = "tutor";
    }
  }

  function revealCurrentCard() {
    if (!state.reviewCardId || state.cardRevealed) return;
    state.cardRevealed = true;
    els.flashcardBack.hidden = false;
    els.revealCardBtn.hidden = true;
    els.rateButtons.hidden = false;
  }

  function rateCurrentCard(quality) {
    if (!state.reviewCardId) return;
    const card = state.cards[state.reviewCardId];
    if (!card) return;

    const next = computeNextSchedule(card, quality);
    state.cards[card.id] = {
      ...card,
      ...next,
      updatedAt: Date.now(),
    };
    const today = todayIso();
    state.dailyStats[today] = Number(state.dailyStats[today] || 0) + 1;

    const cardPlan = getTodayTutorCardPlan();
    if (cardPlan.taskId && state.dailyStats[today] >= cardPlan.target && state.tutor) {
      if (!state.tutor.completedTasks) state.tutor.completedTasks = {};
      if (!state.tutor.completedTasks[cardPlan.taskId]) {
        state.tutor.completedTasks[cardPlan.taskId] = true;
        state.tutor.updatedAt = Date.now();
        saveJsonStorage(TUTOR_KEY, state.tutor);
      }
    }

    saveJsonStorage(CARDS_KEY, state.cards);
    saveJsonStorage(DAILY_STATS_KEY, state.dailyStats);
    pushStateToCloud();

    state.reviewCardId = null;
    updateDueBadge();
    renderCardsView();
  }

  function exportCardsCsv() {
    const all = getAllCards();
    if (all.length === 0) return;

    const escapeCsv = (val) => `"${String(val || "").replace(/"/g, '""')}"`;
    const header = ["Front", "Back", "Base Form", "Grammar", "Aspect Pair", "Sentence"];
    const rows = [header.map(escapeCsv).join(",")];

    for (const c of all) {
      rows.push(
        [
          c.stressed || c.word,
          c.translation,
          c.base_form,
          c.grammar,
          c.aspect_pair,
          c.sentence,
        ]
          .map(escapeCsv)
          .join(",")
      );
    }

    const blob = new Blob(["\uFEFF" + rows.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `russian-flashcards-${todayIso()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function syncFromHash() {
    if (window.location.hash === "#cards") {
      openCardsView(false);
      return;
    }
    if (window.location.hash === "#tutor") {
      openTutorView(false);
      return;
    }
    const match = window.location.hash.match(/^#article-(\d+)$/);
    if (!match) {
      if (state.activeView !== "list") closeArticle(false);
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
    function closeMobileMenu() {
      els.headerActions.classList.remove("is-open");
      els.menuToggle.setAttribute("aria-expanded", "false");
    }

    els.menuToggle.addEventListener("click", (event) => {
      event.stopPropagation();
      const isOpen = els.headerActions.classList.toggle("is-open");
      els.menuToggle.setAttribute("aria-expanded", String(isOpen));
    });

    els.headerActions.addEventListener("click", (event) => {
      if (event.target.closest("button")) {
        closeMobileMenu();
      }
    });

    document.addEventListener("click", (event) => {
      if (!els.headerActions.classList.contains("is-open")) return;
      if (els.headerActions.contains(event.target) || els.menuToggle.contains(event.target)) return;
      closeMobileMenu();
    });

    els.themeToggle.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "light";
      applyTheme(current === "dark" ? "light" : "dark");
    });

    els.tutorBtn.addEventListener("click", () => openTutorView(true));
    els.tutorBackBtn.addEventListener("click", () => closeArticle(true));
    els.startExamBtn.addEventListener("click", startExam);
    els.cancelExamBtn.addEventListener("click", () => {
      state.activeExam = null;
      els.examPanel.hidden = true;
      renderTutorView();
    });
    els.examForm.addEventListener("submit", submitExam);
    els.tutorExamsBtn.addEventListener("click", () => {
      state.tutorShowHistory = !state.tutorShowHistory;
      renderTutorView();
    });
    els.closeHistoryBtn.addEventListener("click", () => {
      state.tutorShowHistory = false;
      renderTutorView();
    });
    els.tutorNextWeekBtn.addEventListener("click", () => regeneratePlan(true));
    els.tutorPaceBtn.addEventListener("click", () => {
      const currentPace = state.tutor?.pace || state.preferredPace || "normal";
      const nextPace = currentPace === "normal" ? "lighter" : "normal";
      state.preferredPace = nextPace;
      if (state.tutor?.weeklyPlan) {
        regeneratePlan(false, nextPace);
      } else {
        els.tutorPaceBtn.textContent = nextPace === "lighter" ? "Pace: Lighter" : "Pace: Normal";
      }
    });
    els.closeDrillBtn.addEventListener("click", () => {
      state.activeDrill = null;
      state.activeDrillTaskId = null;
      els.drillPanel.hidden = true;
    });
    els.drillForm.addEventListener("submit", checkGrammarDrill);

    els.cardsBtn.addEventListener("click", () => openCardsView(true));
    els.cardsBackBtn.addEventListener("click", () => closeArticle(true));

    els.cardModeButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.cardMode = btn.dataset.cardMode || "vocab";
        els.cardModeButtons.forEach((b) => {
          const isActive = b === btn;
          b.classList.toggle("active", isActive);
          b.setAttribute("aria-selected", String(isActive));
        });
        renderCardsView();
      });
    });

    els.revealCardBtn.addEventListener("click", revealCurrentCard);
    els.rateBtnItems.forEach((btn) => {
      btn.addEventListener("click", () => rateCurrentCard(Number(btn.dataset.quality)));
    });
    els.fillTutorCardsBtn.addEventListener("click", fillTutorVocabCards);
    els.practiceAllBtn.addEventListener("click", () => {
      state.practiceAll = true;
      renderCardsView();
    });
    els.exportCsvBtn.addEventListener("click", exportCardsCsv);

    els.saveCardBtn.addEventListener("click", () => {
      if (!state.selectedContext) return;
      const ctx = state.selectedContext;
      const id = getCardId(ctx.word, ctx.base_form);
      if (!id) return;

      if (state.cards[id]) {
        delete state.cards[id];
      } else {
        const now = Date.now();
        state.cards[id] = {
          id,
          word: ctx.word,
          stressed: ctx.stressed,
          base_form: ctx.base_form,
          translation: ctx.translation,
          grammar: ctx.grammar,
          aspect_pair: ctx.aspect_pair,
          sentence: ctx.sentence,
          interval: 0,
          ease: 2.5,
          reps: 0,
          dueAt: now,
          createdAt: now,
          updatedAt: now,
        };
      }
      saveJsonStorage(CARDS_KEY, state.cards);
      pushStateToCloud();
      updateSaveCardButton();
      updateDueBadge();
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
    els.briefingCard.addEventListener("click", handleWordInteraction);
    els.briefingCard.addEventListener("keydown", handleWordInteraction);

    els.briefingToggle.addEventListener("click", () => {
      state.briefingCollapsed = !state.briefingCollapsed;
      renderBriefing();
    });

    els.popoverClose.addEventListener("click", clearSelectedWord);

    document.addEventListener("click", (event) => {
      if (els.popover.hidden) return;
      if (els.popover.contains(event.target) || event.target.closest(".word")) return;
      clearSelectedWord();
    });

    els.syncBtn.addEventListener("click", () => {
      els.syncKeyInput.value = state.syncKey;
      showSyncStatus("");
      els.syncModal.hidden = false;
      els.syncKeyInput.focus();
    });

    els.syncModalClose.addEventListener("click", () => {
      els.syncModal.hidden = true;
    });

    els.syncModal.addEventListener("click", (event) => {
      if (event.target === els.syncModal) {
        els.syncModal.hidden = true;
      }
    });

    els.syncForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const key = els.syncKeyInput.value.trim();
      if (key.length < 3) {
        showSyncStatus("Sync code must be at least 3 characters.", true);
        return;
      }

      els.syncSubmitBtn.disabled = true;
      showSyncStatus("Syncing…");
      try {
        state.syncKey = key;
        localStorage.setItem(SYNC_KEY, key);
        await pullAndMergeState(key, true);
        updateSyncUI();
        showSyncStatus("Synced! Use the same code on your other devices.");
      } catch (err) {
        showSyncStatus(err.message || "Could not sync right now.", true);
      } finally {
        els.syncSubmitBtn.disabled = false;
      }
    });

    els.syncSignoutBtn.addEventListener("click", () => {
      state.syncKey = "";
      localStorage.removeItem(SYNC_KEY);
      els.syncKeyInput.value = "";
      updateSyncUI();
      showSyncStatus("Signed out. Progress stays saved locally on this device.");
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (!els.syncModal.hidden) els.syncModal.hidden = true;
        if (!els.popover.hidden) clearSelectedWord();
        return;
      }
      if (state.activeView === "cards" && els.syncModal.hidden && state.reviewCardId) {
        if ((event.key === " " || event.key === "Enter") && !state.cardRevealed) {
          event.preventDefault();
          revealCurrentCard();
        } else if (state.cardRevealed) {
          const map = { "1": 1, "2": 3, "3": 4, "4": 5 };
          if (map[event.key]) {
            event.preventDefault();
            rateCurrentCard(map[event.key]);
          }
        }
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

  // --- TEMPORARY TEST LAB (remove on next feature request) ---
  function initTemporaryTestLab() {
    const toggleBtn = document.getElementById("test-lab-toggle");
    const closeBtn = document.getElementById("test-lab-close");
    const panel = document.getElementById("test-lab-panel");
    const notifStatus = document.getElementById("test-notif-status");
    const notifBtn = document.getElementById("test-notif-btn");
    const timerDisplay = document.getElementById("test-timer-display");
    const timerToday = document.getElementById("test-timer-today");
    const timerBtn = document.getElementById("test-timer-btn");
    const shortcutToggle = document.getElementById("test-shortcut-toggle");
    if (!toggleBtn || !panel) return;

    let swReg = null;
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").then((reg) => {
        swReg = reg;
      }).catch(() => {});
    }

    function updateNotifStatus() {
      const isStandalone = window.matchMedia("(display-mode: standalone)").matches || Boolean(window.navigator.standalone);
      if (!("Notification" in window)) {
        notifStatus.textContent = isStandalone
          ? "Notifications API not available in this browser."
          : "Open from your iPhone Home Screen icon (not a regular browser tab) to enable iOS notifications.";
        return;
      }
      notifStatus.textContent = `Permission: ${Notification.permission}${isStandalone ? " · Home Screen app ✓" : " · Browser tab"}`;
    }

    function urlBase64ToUint8Array(base64String) {
      const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
      const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
      const rawData = atob(base64);
      const output = new Uint8Array(rawData.length);
      for (let i = 0; i < rawData.length; i += 1) {
        output[i] = rawData.charCodeAt(i);
      }
      return output;
    }

    notifBtn.addEventListener("click", async () => {
      if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
        notifStatus.textContent = "Web Push isn't available here — open from your iPhone Home Screen icon!";
        return;
      }

      notifBtn.disabled = true;
      notifBtn.textContent = "Scheduling push…";
      try {
        let perm = Notification.permission;
        if (perm === "default") {
          perm = await Notification.requestPermission();
        }
        updateNotifStatus();
        if (perm !== "granted") {
          notifStatus.textContent = "Permission denied — enable notifications for Читалка in iOS Settings.";
          return;
        }

        const reg = swReg || (await navigator.serviceWorker.ready);
        const keyRes = await fetch("/api/push", { cache: "no-store" });
        const keyData = await keyRes.json().catch(() => ({}));
        if (!keyRes.ok || !keyData.publicKey) {
          throw new Error(keyData.error || "Could not get Web Push key from server.");
        }

        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
          });
        }

        const pushRes = await fetch("/api/push", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subscription: sub.toJSON(),
            delaySeconds: 10,
          }),
        });
        const pushData = await pushRes.json().catch(() => ({}));
        if (!pushRes.ok) {
          throw new Error(pushData.error || `Push schedule failed (HTTP ${pushRes.status}).`);
        }

        notifStatus.textContent = "Push scheduled on Cloudflare! ✓ Lock your iPhone or close the app right now — it will arrive in ~10 seconds.";
      } catch (err) {
        notifStatus.textContent = `Push error: ${err.message}`;
      } finally {
        notifBtn.disabled = false;
        notifBtn.textContent = "Notify me in 10s";
      }
    });

    const TIMER_KEY = "temp-study-timer-v1";
    let timerState = loadJsonStorage(TIMER_KEY, { runningSince: null, today: todayIso(), todaySec: 0, useShortcut: false });
    if (timerState.today !== todayIso()) {
      timerState.today = todayIso();
      timerState.todaySec = 0;
    }
    shortcutToggle.checked = Boolean(timerState.useShortcut);
    shortcutToggle.addEventListener("change", () => {
      timerState.useShortcut = shortcutToggle.checked;
      saveJsonStorage(TIMER_KEY, timerState);
    });

    function formatHms(totalSec) {
      const h = String(Math.floor(totalSec / 3600)).padStart(2, "0");
      const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
      const s = String(totalSec % 60).padStart(2, "0");
      return `${h}:${m}:${s}`;
    }

    function renderTimer() {
      const liveSec = timerState.runningSince
        ? Math.max(0, Math.floor((Date.now() - timerState.runningSince) / 1000))
        : 0;
      timerDisplay.textContent = formatHms(liveSec);
      const totalTodayMin = Math.floor((timerState.todaySec + liveSec) / 60);
      timerToday.textContent = `Studied today: ${totalTodayMin}m${timerState.runningSince ? " (Focus running…)" : ""}`;
      timerBtn.textContent = timerState.runningSince ? "Stop Study Timer" : "Start Study Timer";
    }

    timerBtn.addEventListener("click", () => {
      if (timerState.runningSince) {
        const elapsed = Math.max(0, Math.floor((Date.now() - timerState.runningSince) / 1000));
        timerState.todaySec += elapsed;
        timerState.runningSince = null;
        saveJsonStorage(TIMER_KEY, timerState);
        renderTimer();
        if (timerState.useShortcut) {
          window.location.href = "shortcuts://run-shortcut?name=Stop%20Study%20Focus";
        }
      } else {
        timerState.runningSince = Date.now();
        saveJsonStorage(TIMER_KEY, timerState);
        renderTimer();
        if (timerState.useShortcut) {
          window.location.href = "shortcuts://run-shortcut?name=Start%20Study%20Focus";
        }
      }
    });

    setInterval(renderTimer, 1000);
    renderTimer();
    updateNotifStatus();

    toggleBtn.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      if (!panel.hidden) updateNotifStatus();
    });
    closeBtn.addEventListener("click", () => {
      panel.hidden = true;
    });
  }

  async function init() {
    applyTheme(getInitialTheme());
    updateSyncUI();
    updateDueBadge();
    bindEvents();
    initTemporaryTestLab();

    try {
      const response = await fetch("data/edition.json", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      state.edition = await response.json();
      renderList();
      syncFromHash();

      if (state.syncKey) {
        pullAndMergeState(state.syncKey, false).catch(() => {});
      }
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
