(() => {
  const THEME_KEY = "russian-reader-theme";
  const READ_KEY = "russian-reader-read-v1";
  const SEEN_KEY = "russian-reader-seen-v1";
  const CARDS_KEY = "russian-reader-cards-v1";
  const DAILY_STATS_KEY = "russian-reader-daily-v1";
  const TUTOR_KEY = "russian-reader-tutor-v1";
  const STUDY_KEY = "russian-reader-study-v1";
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

  function createDefaultStudyState() {
    const now = Date.now();
    return {
      subjects: [
        { id: "subj-russian", name: "Russian", color: "#c84b31", archived: false, createdAt: now },
        { id: "subj-math", name: "Multivariable Calculus", color: "#3b82f6", archived: false, createdAt: now },
      ],
      sessions: [],
      activeTimer: null,
      useFocusShortcut: false,
      updatedAt: 0,
    };
  }

  const state = {
    edition: null,
    filter: "ai",
    activeIndex: null,
    activeView: "list",
    selectedWordEl: null,
    selectedWord: "",
    selectedContext: null,
    abortController: null,
    cache: new Map(),
    readMap: loadJsonStorage(READ_KEY, {}),
    seenMap: loadJsonStorage(SEEN_KEY, {}),
    cards: loadJsonStorage(CARDS_KEY, {}),
    dailyStats: loadJsonStorage(DAILY_STATS_KEY, {}),
    tutor: loadJsonStorage(TUTOR_KEY, null),
    study: loadJsonStorage(STUDY_KEY, null) || createDefaultStudyState(),
    syncKey: localStorage.getItem(SYNC_KEY) || "",
    cardMode: "vocab",
    practiceAll: false,
    reviewCardId: null,
    cardRevealed: false,
    activeExam: null,
    activeDrill: null,
    activeDrillTaskId: null,
    tutorShowHistory: false,
    preferredPace: "normal",
    leaderboards: null,
    activeBoardId: "ai_overall",
    lbShowInfo: false,
    lbShowChanges: false,
    lbShowMeter: false,
    lbExpandedKey: null,
    animateNextClose: false,
    windowScrollBound: false,
  };

  const els = {
    brandHome: document.getElementById("brand-home"),
    menuToggle: document.getElementById("menu-toggle"),
    menuDueDot: document.getElementById("menu-due-dot"),
    headerActions: document.getElementById("header-actions"),
    studyBtn: document.getElementById("study-btn"),
    studyLiveDot: document.getElementById("study-live-dot"),
    studyView: document.getElementById("study-view"),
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
    feedLayout: document.getElementById("feed-layout"),
    feedMain: document.getElementById("feed-main"),
    leaderboardPanel: document.getElementById("leaderboard-panel"),
    lbChangesBtn: document.getElementById("lb-changes-btn"),
    lbChangesPanel: document.getElementById("lb-changes-panel"),
    lbInfoBtn: document.getElementById("lb-info-btn"),
    lbTabs: document.getElementById("lb-tabs"),
    lbSubtabs: document.getElementById("lb-subtabs"),
    lbMeter: document.getElementById("lb-meter"),
    lbBoardTitle: document.getElementById("lb-board-title"),
    lbBoardUnit: document.getElementById("lb-board-unit"),
    lbExplainer: document.getElementById("lb-explainer"),
    lbList: document.getElementById("lb-list"),
    lbUpdated: document.getElementById("lb-updated"),
    lbSourceLink: document.getElementById("lb-source-link"),
    articleList: document.getElementById("article-list"),
    statusMessage: document.getElementById("status-message"),
    readerView: document.getElementById("reader-view"),
    backBtn: document.getElementById("back-to-list"),
    markReadBtn: document.getElementById("mark-read-btn"),
    originalLink: document.getElementById("original-link"),
    readerMeta: document.getElementById("reader-meta"),
    readerTitle: document.getElementById("reader-title"),
    readerSummary: document.getElementById("reader-summary"),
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
          seenMap: state.seenMap,
          cards: state.cards,
          dailyStats: state.dailyStats,
          tutor: state.tutor,
          study: state.study,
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
    state.seenMap = { ...(data.seenMap || {}), ...state.seenMap };
    state.cards = mergeCards(data.cards, state.cards);
    state.dailyStats = mergeDailyStats(data.dailyStats, state.dailyStats);
    if (data.tutor && (!state.tutor || (data.tutor.updatedAt || 0) > (state.tutor.updatedAt || 0))) {
      state.tutor = data.tutor;
    }
    if (data.study && (!state.study || (data.study.updatedAt || 0) > (state.study.updatedAt || 0))) {
      state.study = data.study;
    }
    saveJsonStorage(READ_KEY, state.readMap);
    saveJsonStorage(SEEN_KEY, state.seenMap);
    saveJsonStorage(CARDS_KEY, state.cards);
    saveJsonStorage(DAILY_STATS_KEY, state.dailyStats);
    if (state.tutor) saveJsonStorage(TUTOR_KEY, state.tutor);
    if (state.study) saveJsonStorage(STUDY_KEY, state.study);

    if (pushAfter) {
      await pushStateToCloud();
    }

    updateDueBadge();
    if (typeof window.__renderStudyView === "function") {
      window.__renderStudyView();
    }
    if (state.activeView === "cards") {
      renderCardsView();
    } else if (state.activeView === "tutor") {
      renderTutorView();
    } else if (state.activeView === "study") {
      // Already rendered above
    } else if (state.edition) {
      renderList();
      if (state.activeIndex !== null) {
        const active = state.edition.articles?.[state.activeIndex];
        if (active) {
          updateReadButton(active);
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

  function isSeen(article) {
    return Boolean(state.seenMap[getArticleId(article)]);
  }

  function markSeen(article) {
    const id = getArticleId(article);
    if (!id || state.seenMap[id]) return false;
    state.seenMap[id] = Date.now();
    saveJsonStorage(SEEN_KEY, state.seenMap);
    pushStateToCloud();
    return true;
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
    const meta = document.getElementById("theme-color-meta");
    if (meta) meta.setAttribute("content", isDark ? "#141312" : "#faf9f6");
  }

  function updateActiveNavUI(view) {
    const activeTab = view === "reader" ? "list" : view;
    document.querySelectorAll(".ios-tab-item[data-nav-tab]").forEach((btn) => {
      const active = btn.dataset.navTab === activeTab;
      btn.classList.toggle("is-active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    if (els.studyBtn) els.studyBtn.classList.toggle("is-active", activeTab === "study");
    if (els.tutorBtn) els.tutorBtn.classList.toggle("is-active", activeTab === "tutor");
    if (els.cardsBtn) els.cardsBtn.classList.toggle("is-active", activeTab === "cards");
  }

  function triggerEnterAnimation(el) {
    if (!el) return;
    el.classList.remove("is-entering");
    void el.offsetWidth;
    el.classList.add("is-entering");
    el.addEventListener(
      "animationend",
      () => el.classList.remove("is-entering"),
      { once: true }
    );
  }

  function getArticleCategory(article) {
    if (article.category === "world") return "world";
    if (article.category === "sweden") return "sweden";
    if (article.category === "culture") return "culture";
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
    const cat = getArticleCategory(article);
    if (filter === "all") return true;
    if (filter === "news") return cat !== "ai";
    return cat === filter;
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

  function getCategoryInfo(article) {
    const cat = getArticleCategory(article);
    if (cat === "ai") return { label: "AI & Tech", cls: "is-ai" };
    if (cat === "world") return { label: "World & US", cls: "is-world" };
    if (cat === "sweden") return { label: "Sweden", cls: "is-sweden" };
    if (cat === "culture") return { label: "Culture", cls: "is-culture" };
    return null;
  }

  function createMetaRow(article, showStatus = false, showCategory = false) {
    const row = document.createElement("div");
    row.className = "article-meta";

    if (showCategory) {
      const catInfo = getCategoryInfo(article);
      if (catInfo) {
        const kicker = document.createElement("span");
        kicker.className = `category-kicker ${catInfo.cls}`;
        kicker.textContent = catInfo.label;
        row.appendChild(kicker);
      }
    }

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
      } else if (isSeen(article)) {
        const pill = document.createElement("span");
        pill.className = "status-pill is-seen";
        pill.textContent = "Seen";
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

  function handleWindowPopoverScroll() {
    if (state.selectedWordEl && !els.popover.hidden) {
      positionPopover(state.selectedWordEl);
    }
  }

  function clearSelectedWord() {
    if (state.windowScrollBound) {
      window.removeEventListener("scroll", handleWindowPopoverScroll);
      state.windowScrollBound = false;
    }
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
    els.popoverGrammar.textContent = data.grammar
      ? String(data.grammar).replace(/\s*\/\s*/g, " / ")
      : "—";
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

    if (!els.readerView.contains(wordEl) && !state.windowScrollBound) {
      window.addEventListener("scroll", handleWindowPopoverScroll, { passive: true });
      state.windowScrollBound = true;
    }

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

  function getBriefingSummaryMap() {
    const map = new Map();
    const briefings = state.edition?.briefings;
    if (!briefings || typeof briefings !== "object") return map;
    for (const key of ["ai", "world", "sweden"]) {
      const items = briefings[key];
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (item?.article_url && item?.text && !map.has(item.article_url)) {
          map.set(item.article_url, item.text);
        }
      }
    }
    return map;
  }

  async function loadLeaderboards() {
    try {
      const resp = await fetch("data/leaderboards.json", { cache: "no-store" });
      if (!resp.ok) return;
      state.leaderboards = await resp.json();
      renderLeaderboards();
    } catch (err) {
      console.warn("Could not load leaderboards.json:", err);
    }
  }

  function renderLeaderboards() {
    const boards = state.leaderboards?.boards;
    if (!Array.isArray(boards) || !boards.length || !els.leaderboardPanel) {
      if (els.leaderboardPanel) els.leaderboardPanel.hidden = true;
      return;
    }

    els.leaderboardPanel.hidden = false;
    const activeBoard = boards.find((b) => b.id === state.activeBoardId) || boards[0];
    state.activeBoardId = activeBoard.id;

    // Recent Changes ("Что изменилось") button & collapsible drawer
    const changelog = Array.isArray(state.leaderboards?.changelog) ? state.leaderboards.changelog : [];
    const recentCutoffMs = Date.now() - 14 * 86400000;
    const hasRecentChanges = changelog.some((c) => {
      const ts = parseDateValue(c?.date);
      return ts > 0 && ts >= recentCutoffMs;
    });
    if (els.lbChangesBtn) {
      if (changelog.length > 0) {
        els.lbChangesBtn.hidden = false;
        els.lbChangesBtn.classList.toggle("is-open", state.lbShowChanges);
        els.lbChangesBtn.setAttribute("aria-expanded", String(state.lbShowChanges));
        els.lbChangesBtn.innerHTML = "";
        if (hasRecentChanges) {
          const dot = document.createElement("span");
          dot.className = "lb-changes-dot";
          dot.setAttribute("aria-hidden", "true");
          els.lbChangesBtn.appendChild(dot);
        }
        const label = document.createElement("span");
        label.textContent = `Новое (${changelog.length})`;
        els.lbChangesBtn.appendChild(label);
      } else {
        els.lbChangesBtn.hidden = true;
        state.lbShowChanges = false;
      }
    }
    if (els.lbChangesPanel) {
      els.lbChangesPanel.hidden = !state.lbShowChanges || changelog.length === 0;
      if (!els.lbChangesPanel.hidden) {
        els.lbChangesPanel.innerHTML = "";
        const heading = document.createElement("p");
        heading.className = "lb-changes-title";
        heading.textContent = "Последние сдвиги на радаре";
        els.lbChangesPanel.appendChild(heading);

        const list = document.createElement("div");
        list.className = "lb-changes-list";
        for (const entry of changelog.slice(0, 8)) {
          const row = document.createElement("div");
          row.className = "lb-change-row";
          const dot = document.createElement("span");
          const kind = String(entry.kind || "score");
          dot.className = `lb-change-dot is-${kind}`;
          dot.setAttribute("aria-hidden", "true");

          const body = document.createElement("div");
          body.className = "lb-change-body";
          if (entry.date) {
            const dt = document.createElement("span");
            dt.className = "lb-change-date";
            const parsed = new Date(entry.date);
            dt.textContent = Number.isNaN(parsed.getTime())
              ? entry.date
              : parsed.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
            body.appendChild(dt);
          }
          const txtSpan = document.createElement("span");
          renderClickableWords(txtSpan, entry.text_ru || entry.text || "");
          body.appendChild(txtSpan);

          row.append(dot, body);
          list.appendChild(row);
        }
        els.lbChangesPanel.appendChild(list);
      }
    }

    // Top-level board selector tabs (deduplicated by subtab_group so Robots has 1 tab + sub-toggle)
    const topTabs = [];
    const seenGroups = new Set();
    for (const board of boards) {
      const group = board.subtab_group;
      if (group) {
        if (seenGroups.has(group)) continue;
        seenGroups.add(group);
      }
      topTabs.push(board);
    }

    els.lbTabs.innerHTML = "";
    for (const tabBoard of topTabs) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isActive = tabBoard.subtab_group
        ? activeBoard.subtab_group === tabBoard.subtab_group
        : tabBoard.id === activeBoard.id;
      btn.className = `lb-tab-btn${isActive ? " active" : ""}`;
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(isActive));
      btn.textContent = tabBoard.tab || tabBoard.title;
      btn.addEventListener("click", () => {
        if (isActive) return;
        state.activeBoardId = tabBoard.id;
        state.lbExpandedKey = null;
        renderLeaderboards();
        triggerEnterAnimation(els.lbList);
      });
      els.lbTabs.appendChild(btn);
    }

    // Sub-tabs (e.g. Humanoids | Robot Brains under Robots)
    if (els.lbSubtabs) {
      const subGroup = activeBoard.subtab_group
        ? boards.filter((b) => b.subtab_group === activeBoard.subtab_group)
        : [];
      if (subGroup.length > 1) {
        els.lbSubtabs.hidden = false;
        els.lbSubtabs.innerHTML = "";
        for (const sub of subGroup) {
          const btn = document.createElement("button");
          btn.type = "button";
          const isSubActive = sub.id === activeBoard.id;
          btn.className = `lb-subtab-btn${isSubActive ? " active" : ""}`;
          btn.setAttribute("role", "tab");
          btn.setAttribute("aria-selected", String(isSubActive));
          btn.textContent = sub.subtab_label || sub.title;
          btn.addEventListener("click", () => {
            if (state.activeBoardId === sub.id) return;
            state.activeBoardId = sub.id;
            state.lbExpandedKey = null;
            renderLeaderboards();
            triggerEnterAnimation(els.lbList);
          });
          els.lbSubtabs.appendChild(btn);
        }
      } else {
        els.lbSubtabs.hidden = true;
      }
    }

    // Visual Reality Meter (0-300 AGI -> Superintelligence OR 0-100% Human Physical Capability)
    const scale = activeBoard.scale_id ? state.leaderboards?.scales?.[activeBoard.scale_id] : null;
    if (els.lbMeter) {
      if (scale) {
        els.lbMeter.hidden = false;
        els.lbMeter.innerHTML = "";
        const pct = Math.max(2, Math.min(100, Math.round((scale.current / scale.max) * 100)));

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "lb-meter-btn";
        toggleBtn.setAttribute("aria-expanded", String(state.lbShowMeter));
        toggleBtn.addEventListener("click", () => {
          state.lbShowMeter = !state.lbShowMeter;
          renderLeaderboards();
        });

        const topRow = document.createElement("div");
        topRow.className = "lb-meter-top";
        const titleEl = document.createElement("span");
        titleEl.className = "lb-meter-title";
        titleEl.textContent = scale.title || "";
        const valEl = document.createElement("span");
        valEl.className = "lb-meter-val";
        valEl.textContent = scale.display_val
          || (scale.max === 100 ? `${scale.current}% / 100%` : `${scale.current} / ${scale.max}`);
        if (scale.previous_val) {
          const prevEl = document.createElement("span");
          prevEl.className = "lb-meter-prev";
          prevEl.textContent = `↑ было ${scale.previous_val}`;
          valEl.appendChild(prevEl);
        }
        topRow.append(titleEl, valEl);
        toggleBtn.appendChild(topRow);

        const track = document.createElement("div");
        track.className = "lb-meter-track";
        const fill = document.createElement("div");
        fill.className = `lb-meter-fill${String(activeBoard.scale_id || "").startsWith("robots_") ? " is-robots" : ""}`;
        fill.style.width = `${pct}%`;
        track.appendChild(fill);
        toggleBtn.appendChild(track);

        const subRow = document.createElement("div");
        subRow.className = "lb-meter-sub";
        const badgeTxt = document.createElement("span");
        badgeTxt.textContent = scale.badge_ru || "";
        const chevron = document.createElement("span");
        chevron.className = "lb-meter-chevron";
        chevron.textContent = state.lbShowMeter ? "Скрыть ▲" : "Уровни ▼";
        subRow.append(badgeTxt, chevron);
        toggleBtn.appendChild(subRow);

        els.lbMeter.appendChild(toggleBtn);

        if (state.lbShowMeter) {
          const details = document.createElement("div");
          details.className = "lb-meter-details";
          if (scale.summary_ru) {
            const p = document.createElement("p");
            p.className = "lb-explainer-desc";
            renderClickableWords(p, scale.summary_ru);
            details.appendChild(p);
          }
          if (Array.isArray(scale.tiers_ru)) {
            const list = document.createElement("div");
            list.className = "lb-levels-list";
            for (const tier of scale.tiers_ru) {
              const row = document.createElement("div");
              row.className = "lb-level-row";
              const range = document.createElement("span");
              range.className = "lb-level-range";
              range.textContent = tier.range || "";
              const body = document.createElement("div");
              body.className = "lb-level-text";
              if (tier.label) {
                const strong = document.createElement("strong");
                strong.className = "lb-tier-label";
                strong.textContent = `${tier.label} — `;
                body.appendChild(strong);
              }
              const span = document.createElement("span");
              renderClickableWords(span, tier.text || "");
              body.appendChild(span);
              row.append(range, body);
              list.appendChild(row);
            }
            details.appendChild(list);
          }
          if (scale.source_url) {
            const srcLink = document.createElement("a");
            srcLink.className = "lb-item-link";
            srcLink.href = scale.source_url;
            srcLink.target = "_blank";
            srcLink.rel = "noopener noreferrer";
            srcLink.textContent = `Источник: ${scale.source_name || "Source"} ↗`;
            details.appendChild(srcLink);
          }
          els.lbMeter.appendChild(details);
        }
      } else {
        els.lbMeter.hidden = true;
      }
    }

    els.lbBoardTitle.textContent = activeBoard.title || "";
    els.lbBoardUnit.textContent = activeBoard.unit || "";

    // Benchmark Russian explainer + real-world milestone levels (clickable words!)
    els.lbInfoBtn.setAttribute("aria-expanded", String(state.lbShowInfo));
    els.lbInfoBtn.classList.toggle("is-open", state.lbShowInfo);
    els.lbExplainer.hidden = !state.lbShowInfo;
    if (state.lbShowInfo) {
      els.lbExplainer.innerHTML = "";
      if (activeBoard.description_ru) {
        const desc = document.createElement("p");
        desc.className = "lb-explainer-desc";
        renderClickableWords(desc, activeBoard.description_ru);
        els.lbExplainer.appendChild(desc);
      }
      if (Array.isArray(activeBoard.levels_ru) && activeBoard.levels_ru.length) {
        const levelsTitle = document.createElement("p");
        levelsTitle.className = "lb-levels-heading";
        levelsTitle.textContent = "Что означают баллы:";
        els.lbExplainer.appendChild(levelsTitle);

        const list = document.createElement("div");
        list.className = "lb-levels-list";
        for (const lvl of activeBoard.levels_ru) {
          const row = document.createElement("div");
          row.className = "lb-level-row";

          const range = document.createElement("span");
          range.className = "lb-level-range";
          range.textContent = lvl.range || "";
          row.appendChild(range);

          const txt = document.createElement("span");
          txt.className = "lb-level-text";
          renderClickableWords(txt, lvl.text || "");
          row.appendChild(txt);

          list.appendChild(row);
        }
        els.lbExplainer.appendChild(list);
      }
    }

    // Ranked items
    els.lbList.innerHTML = "";
    const fragment = document.createDocumentFragment();
    for (const item of activeBoard.items || []) {
      const key = `${activeBoard.id}:${item.name}`;
      const isExpanded = state.lbExpandedKey === key;

      const wrap = document.createElement("div");
      wrap.className = `lb-item${isExpanded ? " is-expanded" : ""}`;

      const rowBtn = document.createElement("button");
      rowBtn.type = "button";
      rowBtn.className = "lb-row";
      rowBtn.setAttribute("aria-expanded", String(isExpanded));
      rowBtn.addEventListener("click", () => {
        state.lbExpandedKey = state.lbExpandedKey === key ? null : key;
        renderLeaderboards();
      });

      const rankEl = document.createElement("span");
      rankEl.className = `lb-rank${item.rank <= 3 ? ` is-top-${item.rank}` : ""}`;
      rankEl.textContent = String(item.rank);
      rowBtn.appendChild(rankEl);

      const info = document.createElement("div");
      info.className = "lb-item-info";

      const nameRow = document.createElement("div");
      nameRow.className = "lb-item-name-row";

      const nameEl = document.createElement("span");
      nameEl.className = "lb-item-name";
      nameEl.textContent = item.name || "";
      nameRow.appendChild(nameEl);

      if (item.date) {
        const ts = Date.parse(item.date);
        if (!Number.isNaN(ts)) {
          const ageDays = (Date.now() - ts) / (1000 * 60 * 60 * 24);
          if (ageDays >= -1 && ageDays <= 14) {
            const newTag = document.createElement("span");
            newTag.className = "lb-new-tag";
            newTag.textContent = "NEW";
            nameRow.appendChild(newTag);
          }
        }
      }
      info.appendChild(nameRow);

      const subRow = document.createElement("span");
      subRow.className = "lb-item-sub";
      const shortDate = item.date ? formatDate(item.date) : "";
      subRow.textContent = shortDate ? `${item.org || ""} · ${shortDate}` : (item.org || "");
      if (item.badge) {
        const badge = document.createElement("span");
        const bLower = item.badge.toLowerCase();
        const bCls = bLower === "open" || bLower === "live" || bLower === "on sale"
          ? "is-positive"
          : bLower === "pilot" || bLower === "early access"
            ? "is-warn"
            : "";
        badge.className = `lb-badge ${bCls}`;
        badge.textContent = item.badge;
        subRow.appendChild(badge);
      }
      info.appendChild(subRow);
      rowBtn.appendChild(info);

      const scoreWrap = document.createElement("div");
      scoreWrap.className = "lb-score-wrap";

      const scoreEl = document.createElement("span");
      scoreEl.className = "lb-score";
      scoreEl.textContent = item.score || "";
      scoreWrap.appendChild(scoreEl);

      if (item.delta) {
        const deltaEl = document.createElement("span");
        const isUp = String(item.delta).startsWith("+");
        deltaEl.className = `lb-delta ${isUp ? "is-up" : "is-down"}`;
        deltaEl.title = "7-day HPS score change";
        deltaEl.textContent = `${isUp ? "▲" : "▼"} ${item.delta} / wk`;
        scoreWrap.appendChild(deltaEl);
      }
      rowBtn.appendChild(scoreWrap);
      wrap.appendChild(rowBtn);

      if (isExpanded && (item.note_ru || item.url)) {
        const note = document.createElement("div");
        note.className = "lb-item-note";
        if (item.note_ru) {
          const noteText = document.createElement("div");
          renderClickableWords(noteText, item.note_ru);
          note.appendChild(noteText);
        }
        if (item.url) {
          const link = document.createElement("a");
          link.className = "lb-item-link";
          link.href = item.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = "Подробнее / Сайт ↗";
          note.appendChild(link);
        }
        wrap.appendChild(note);
      }

      fragment.appendChild(wrap);
    }
    els.lbList.appendChild(fragment);

    // Footer metadata
    if (state.leaderboards.updated_at) {
      els.lbUpdated.textContent = `Updated ${formatDate(state.leaderboards.updated_at)}`;
    } else {
      els.lbUpdated.textContent = "";
    }
    if (activeBoard.source_url) {
      els.lbSourceLink.href = activeBoard.source_url;
      els.lbSourceLink.textContent = `${activeBoard.source_name || "Source"} ↗`;
      els.lbSourceLink.hidden = false;
    } else {
      els.lbSourceLink.hidden = true;
    }
  }

  function renderList() {
    const isRankingsTab = state.filter === "rankings";
    if (els.feedLayout) {
      els.feedLayout.classList.toggle("is-rankings-mode", isRankingsTab);
    }
    if (isRankingsTab) {
      els.editionMeta.textContent = "Live AI Models & Humanoid Robotics Rankings";
      renderLeaderboards();
      return;
    }

    const articles = state.edition?.articles || [];
    const summaryMap = getBriefingSummaryMap();
    els.articleList.innerHTML = "";
    els.statusMessage.hidden = true;

    const visible = articles
      .map((article, index) => ({ article, index }))
      .filter(({ article }) => matchesFilter(article, state.filter))
      .sort((a, b) => {
        const diff = parseDateValue(b.article.date) - parseDateValue(a.article.date);
        return diff !== 0 ? diff : a.index - b.index;
      });

    const unreadCount = visible.filter(({ article }) => !isRead(article)).length;
    const countLabel = `${visible.length} ${visible.length === 1 ? "article" : "articles"} · ${unreadCount} unread`;
    els.editionMeta.textContent = `${formatEditionTimestamp(state.edition?.generated_at)} · ${countLabel}`;

    if (visible.length === 0) {
      els.statusMessage.textContent = "No articles in this section yet.";
      els.statusMessage.hidden = false;
      return;
    }

    const showCategory = state.filter === "news";
    const fragment = document.createDocumentFragment();
    for (const { article, index } of visible) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "article-card";
      card.dataset.articleId = getArticleId(article);
      if (isRead(article)) card.classList.add("is-read");
      card.addEventListener("click", () => openArticle(index, true));

      if (article.image) {
        card.classList.add("is-hero");
        const media = document.createElement("div");
        media.className = "article-card-media";

        const img = document.createElement("img");
        img.className = "article-card-hero-img";
        img.src = article.image;
        img.alt = "";
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        const dropMedia = () => {
          media.remove();
          card.classList.remove("is-hero");
        };
        img.addEventListener("error", dropMedia);
        img.addEventListener("load", () => {
          if (img.naturalWidth < 200 || img.naturalHeight < 120) {
            dropMedia();
          }
        });

        media.appendChild(img);
        card.appendChild(media);
      }

      const body = document.createElement("div");
      body.className = "article-card-body";
      body.appendChild(createMetaRow(article, true, showCategory));

      const title = document.createElement("h2");
      title.className = "article-title";
      title.textContent = article.title || "Untitled article";
      body.appendChild(title);

      const standfirst = (article.summary || "").trim()
        || (article.url && summaryMap.get(article.url))
        || (article.paragraphs || []).find(Boolean);
      if (standfirst) {
        const excerpt = document.createElement("p");
        excerpt.className = "article-excerpt";
        excerpt.textContent = standfirst;
        body.appendChild(excerpt);
      }

      card.appendChild(body);
      fragment.appendChild(card);
    }

    els.articleList.appendChild(fragment);
  }

  function updateArticleCardStatusInPlace(article) {
    const id = getArticleId(article);
    if (!id) return;
    const card = els.articleList.querySelector(`.article-card[data-article-id="${CSS.escape(id)}"]`);
    if (!card) return;
    const read = isRead(article);
    const seen = isSeen(article);
    card.classList.toggle("is-read", read);
    const meta = card.querySelector(".article-meta");
    if (!meta) return;
    const existing = meta.querySelector(".status-pill");
    if (read) {
      if (existing) {
        existing.className = "status-pill";
        existing.textContent = "Read";
      } else {
        const pill = document.createElement("span");
        pill.className = "status-pill";
        pill.textContent = "Read";
        meta.appendChild(pill);
      }
    } else if (seen) {
      if (existing) {
        existing.className = "status-pill is-seen";
        existing.textContent = "Seen";
      } else {
        const pill = document.createElement("span");
        pill.className = "status-pill is-seen";
        pill.textContent = "Seen";
        meta.appendChild(pill);
      }
    } else if (existing) {
      existing.remove();
    }
  }

  function hideReaderImmediately() {
    if (state.readerCloseTimer) {
      clearTimeout(state.readerCloseTimer);
      state.readerCloseTimer = null;
    }
    els.readerView.hidden = true;
    els.readerView.classList.remove("is-slide-out");
    els.readerView.style.overflowY = "";
  }

  function openArticle(index, pushHash = false) {
    const article = state.edition?.articles?.[index];
    if (!article) return;

    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    state.activeIndex = index;
    if (markSeen(article)) {
      updateArticleCardStatusInPlace(article);
    }

    if (pushHash) {
      const targetHash = `#article-${index}`;
      if (window.location.hash !== targetHash) {
        history.pushState({ view: "reader", article: index, from: state.activeView }, "", targetHash);
      }
    }

    clearSelectedWord();
    updateReadButton(article);

    els.readerMeta.replaceChildren(...createMetaRow(article, false).childNodes);
    els.readerTitle.innerHTML = "";
    renderClickableWords(els.readerTitle, article.title || "Untitled article");

    if (els.readerSummary) {
      const summaryText = (article.summary || "").trim()
        || (article.url && getBriefingSummaryMap().get(article.url))
        || "";
      els.readerSummary.innerHTML = "";
      if (summaryText) {
        renderClickableWords(els.readerSummary, summaryText);
        els.readerSummary.hidden = false;
      } else {
        els.readerSummary.hidden = true;
      }
    }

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

    paragraphs.forEach((text) => {
      if (!text) return;
      const p = document.createElement("p");
      renderClickableWords(p, text);
      els.readerBody.appendChild(p);
    });

    if (article.url) {
      els.originalLink.href = article.url;
      els.originalLink.hidden = false;
    } else {
      els.originalLink.hidden = true;
    }

    if (state.readerCloseTimer) {
      clearTimeout(state.readerCloseTimer);
      state.readerCloseTimer = null;
    }

    state.activeView = "reader";
    els.cardsView.hidden = true;
    els.tutorView.hidden = true;
    els.studyView.hidden = true;
    els.listView.hidden = false;

    els.readerView.style.overflowY = "";
    if (pushHash) {
      els.readerView.classList.add("is-slide-out");
      els.readerView.hidden = false;
      els.readerView.scrollTop = 0;
      void els.readerView.offsetWidth;
      els.readerView.classList.remove("is-slide-out");
    } else {
      els.readerView.classList.remove("is-slide-out");
      els.readerView.hidden = false;
      els.readerView.scrollTop = 0;
    }
    updateActiveNavUI("reader");
  }

  function closeArticle(clearHash = false) {
    const returningFromReader = state.activeView === "reader";
    const shouldAnimate = state.animateNextClose;
    state.animateNextClose = false;
    state.activeIndex = null;
    state.activeView = "list";
    clearSelectedWord();

    if (returningFromReader && !els.readerView.hidden) {
      if (shouldAnimate) {
        els.readerView.style.overflowY = "hidden";
        els.readerView.classList.add("is-slide-out");
        if (state.readerCloseTimer) clearTimeout(state.readerCloseTimer);
        state.readerCloseTimer = setTimeout(() => {
          els.readerView.hidden = true;
          els.readerView.classList.remove("is-slide-out");
          els.readerView.style.overflowY = "";
          state.readerCloseTimer = null;
        }, 240);
      } else {
        hideReaderImmediately();
      }
      els.cardsView.hidden = true;
      els.tutorView.hidden = true;
      els.studyView.hidden = true;
      els.listView.hidden = false;
      updateActiveNavUI("list");
    } else {
      hideReaderImmediately();
      els.cardsView.hidden = true;
      els.tutorView.hidden = true;
      els.studyView.hidden = true;
      els.listView.hidden = false;
      updateActiveNavUI("list");
      renderList();
      triggerEnterAnimation(els.listView);
      window.scrollTo(0, 0);
    }

    if (clearHash && window.location.hash) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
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
    const tabCardsBadge = document.getElementById("tab-cards-badge");
    if (tabCardsBadge) {
      tabCardsBadge.textContent = String(remaining);
      tabCardsBadge.hidden = remaining === 0;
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
    if (pushHash && window.location.hash !== "#cards") {
      history.pushState({ view: "cards" }, "", "#cards");
    }
    state.activeIndex = null;
    state.activeView = "cards";
    state.practiceAll = false;
    clearSelectedWord();
    hideReaderImmediately();
    els.listView.hidden = true;
    els.tutorView.hidden = true;
    els.studyView.hidden = true;
    els.cardsView.hidden = false;
    updateActiveNavUI("cards");
    triggerEnterAnimation(els.cardsView);
    renderCardsView();
    window.scrollTo({ top: 0, behavior: "instant" });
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
    if (pushHash && window.location.hash !== "#tutor") {
      history.pushState({ view: "tutor" }, "", "#tutor");
    }
    state.activeIndex = null;
    state.activeView = "tutor";
    state.tutorShowHistory = false;
    clearSelectedWord();
    hideReaderImmediately();
    els.listView.hidden = true;
    els.cardsView.hidden = true;
    els.studyView.hidden = true;
    els.tutorView.hidden = false;
    updateActiveNavUI("tutor");
    triggerEnterAnimation(els.tutorView);
    renderTutorView();
    ensureRollingSchedule();
    window.scrollTo({ top: 0, behavior: "instant" });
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
    if (window.location.hash === "#study") {
      if (state.activeView !== "study" && typeof window.__openStudyView === "function") {
        window.__openStudyView(false);
      }
      return;
    }
    if (window.location.hash === "#cards") {
      if (state.activeView !== "cards") openCardsView(false);
      return;
    }
    if (window.location.hash === "#tutor") {
      if (state.activeView !== "tutor") openTutorView(false);
      return;
    }
    const match = window.location.hash.match(/^#article-(\d+)$/);
    if (!match) {
      if (state.activeView !== "list") closeArticle(false);
      return;
    }
    const index = Number(match[1]);
    if (state.activeView === "reader" && state.activeIndex === index) return;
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
        const nextFilter = btn.dataset.filter || "ai";
        if (nextFilter === state.filter) return;
        state.filter = nextFilter;
        els.filterButtons.forEach((b) => {
          const isActive = b === btn;
          b.classList.toggle("active", isActive);
          b.setAttribute("aria-selected", String(isActive));
        });
        renderList();
        triggerEnterAnimation(els.articleList);
      });
    });

    els.markReadBtn.addEventListener("click", () => {
      if (state.activeIndex === null) return;
      const article = state.edition?.articles?.[state.activeIndex];
      if (!article) return;
      const nextRead = !isRead(article);
      setRead(article, nextRead);
      updateReadButton(article);
      updateArticleCardStatusInPlace(article);
    });

    els.backBtn.addEventListener("click", () => {
      state.animateNextClose = true;
      if (history.state?.view === "reader") {
        window.history.back();
      } else {
        closeArticle(true);
      }
    });
    els.brandHome.addEventListener("click", (event) => {
      event.preventDefault();
      if (state.activeView === "reader") {
        state.animateNextClose = true;
        if (history.state?.view === "reader" && history.state?.from === "list") {
          window.history.back();
          return;
        }
      }
      closeArticle(true);
    });

    els.readerView.addEventListener("click", handleWordInteraction);
    els.readerView.addEventListener("keydown", handleWordInteraction);
    els.readerView.addEventListener("scroll", () => {
      if (state.selectedWordEl && !els.popover.hidden) {
        positionPopover(state.selectedWordEl);
      }
    }, { passive: true });

    if (els.lbChangesBtn) {
      els.lbChangesBtn.addEventListener("click", () => {
        state.lbShowChanges = !state.lbShowChanges;
        renderLeaderboards();
      });
    }
    if (els.lbInfoBtn) {
      els.lbInfoBtn.addEventListener("click", () => {
        state.lbShowInfo = !state.lbShowInfo;
        renderLeaderboards();
      });
    }
    if (els.leaderboardPanel) {
      els.leaderboardPanel.addEventListener("click", handleWordInteraction);
      els.leaderboardPanel.addEventListener("keydown", handleWordInteraction);
    }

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

    window.addEventListener("popstate", syncFromHash);
    window.addEventListener("hashchange", syncFromHash);
  }

  // --- YPT-Style Study Timer, Statistics & Session Logger ---
  function initStudyModule() {
    const SUBJECT_COLORS = [
      "#f97316", "#c84b31", "#3b82f6", "#10b981", "#8b5cf6",
      "#ec4899", "#eab308", "#06b6d4", "#6366f1", "#64748b",
    ];
    const DAILY_GOAL_SEC = 4 * 3600;

    const studyBackBtn = document.getElementById("study-back-btn");
    const subTabBtns = Array.from(document.querySelectorAll("[data-study-tab]"));
    const tabPanels = {
      timer: document.getElementById("study-tab-timer"),
      stats: document.getElementById("study-tab-stats"),
      log: document.getElementById("study-tab-log"),
    };

    const heroCard = document.querySelector(".study-hero-card");
    const todayDateEl = document.getElementById("study-today-date");
    const mainClockEl = document.getElementById("study-main-clock");
    const activeLabelEl = document.getElementById("study-active-label");
    const goalFillEl = document.getElementById("study-goal-fill");
    const goalCaptionEl = document.getElementById("study-goal-caption");
    const shortcutToggle = document.getElementById("study-shortcut-toggle");

    const addToggleBtn = document.getElementById("study-add-toggle");
    const addForm = document.getElementById("study-add-form");
    const subjectInput = document.getElementById("study-subject-input");
    const colorPickerEl = document.getElementById("study-color-picker");
    const subjectListEl = document.getElementById("study-subject-list");
    const editToggleBtn = document.getElementById("study-edit-toggle");
    const editDoneBtn = document.getElementById("study-edit-done");
    const editPanel = document.getElementById("study-edit-panel");
    const editListEl = document.getElementById("study-edit-list");
    const archivedSection = document.getElementById("study-archived-section");
    const archivedSummary = document.getElementById("study-archived-summary");
    const archivedListEl = document.getElementById("study-archived-list");

    const statsModeBtns = Array.from(document.querySelectorAll("[data-stats-mode]"));
    const statsNavArrows = document.getElementById("stats-nav-arrows");
    const statsPrevBtn = document.getElementById("stats-prev-btn");
    const statsNextBtn = document.getElementById("stats-next-btn");
    const statsRangeLabel = document.getElementById("stats-range-label");
    const statsPeriodControls = document.getElementById("stats-period-controls");
    const statsPeriodStart = document.getElementById("stats-period-start");
    const statsPeriodEnd = document.getElementById("stats-period-end");
    const statsMonthWrap = document.getElementById("stats-month-wrap");
    const heatmapGrid = document.getElementById("stats-heatmap-grid");
    const statsWeekWrap = document.getElementById("stats-week-wrap");
    const barChartEl = document.getElementById("stats-bar-chart");
    const detailKicker = document.getElementById("stats-detail-kicker");
    const detailTitle = document.getElementById("stats-detail-title");
    const scopeToggleBtn = document.getElementById("stats-scope-toggle");
    const kpiRowEl = document.getElementById("stats-kpi-row");
    const breakdownEl = document.getElementById("stats-breakdown");

    const logForm = document.getElementById("study-log-form");
    const logSubjectSelect = document.getElementById("log-subject-select");
    const logDateInput = document.getElementById("log-date-input");
    const logStartInput = document.getElementById("log-start-input");
    const logEndInput = document.getElementById("log-end-input");
    const logDurationPreview = document.getElementById("log-duration-preview");
    const logListEl = document.getElementById("study-log-list");

    const nowDate = new Date();
    const ui = {
      subTab: "timer",
      selectedColor: SUBJECT_COLORS[0],
      editingSubjects: false,
      statsMode: "month",
      viewYear: nowDate.getFullYear(),
      viewMonth: nowDate.getMonth(), // 0-indexed
      weekOffset: 0,
      selectedDay: todayIso(),
      periodStart: addDaysIso(todayIso(), -13),
      periodEnd: todayIso(),
    };

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    function ensureStudyState() {
      if (!state.study || !Array.isArray(state.study.subjects)) {
        state.study = createDefaultStudyState();
      }
      if (!Array.isArray(state.study.sessions)) state.study.sessions = [];
      return state.study;
    }

    function saveStudyState() {
      const s = ensureStudyState();
      s.updatedAt = Date.now();
      saveJsonStorage(STUDY_KEY, s);
      pushStateToCloud();
    }

    function formatHms(totalSec) {
      const sec = Math.max(0, Math.floor(totalSec));
      const h = String(Math.floor(sec / 3600)).padStart(2, "0");
      const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
      const s = String(sec % 60).padStart(2, "0");
      return `${h}:${m}:${s}`;
    }

    function formatHm(totalSec) {
      const sec = Math.max(0, Math.floor(totalSec));
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      if (h === 0) return `${m}m`;
      if (m === 0) return `${h}h`;
      return `${h}h ${m}m`;
    }

    function formatShortHours(totalSec) {
      if (!totalSec) return "";
      const hrs = totalSec / 3600;
      return hrs >= 1 ? `${hrs.toFixed(1).replace(/\.0$/, "")}h` : `${Math.max(1, Math.round(totalSec / 60))}m`;
    }

    function getHeatLevel(totalSec) {
      if (totalSec <= 0) return "";
      const h = totalSec / 3600;
      if (h < 2) return "hm-l1";
      if (h < 3) return "hm-l2";
      if (h < 4) return "hm-l3";
      if (h < 5) return "hm-l4";
      if (h < 6) return "hm-l5";
      return "hm-l6";
    }

    function getSubjectMap() {
      const s = ensureStudyState();
      return new Map(s.subjects.map((sub) => [sub.id, sub]));
    }

    function getAllSessionsWithLive() {
      const s = ensureStudyState();
      const list = s.sessions.slice();
      if (s.activeTimer?.subjectId && s.activeTimer?.startedAt) {
        const elapsed = Math.max(0, Math.floor((Date.now() - s.activeTimer.startedAt) / 1000));
        if (elapsed > 0) {
          list.push({
            id: "__live__",
            subjectId: s.activeTimer.subjectId,
            date: todayIso(),
            startTs: s.activeTimer.startedAt,
            endTs: Date.now(),
            durationSec: elapsed,
            isLive: true,
          });
        }
      }
      return list;
    }

    function stopActiveTimer(triggerShortcut = true) {
      const s = ensureStudyState();
      if (!s.activeTimer) return;
      const elapsed = Math.max(0, Math.floor((Date.now() - s.activeTimer.startedAt) / 1000));
      if (elapsed >= 5) {
        const startDate = new Date(s.activeTimer.startedAt);
        const dateIso = `${startDate.getFullYear()}-${String(startDate.getMonth() + 1).padStart(2, "0")}-${String(startDate.getDate()).padStart(2, "0")}`;
        s.sessions.push({
          id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          subjectId: s.activeTimer.subjectId,
          date: dateIso,
          startTs: s.activeTimer.startedAt,
          endTs: Date.now(),
          durationSec: elapsed,
        });
      }
      s.activeTimer = null;
      saveStudyState();
      updateLiveDot();
      if (triggerShortcut && s.useFocusShortcut) {
        window.location.href = "shortcuts://run-shortcut?name=Stop%20Study%20Focus";
      }
    }

    function toggleSubjectTimer(subjectId) {
      const s = ensureStudyState();
      if (s.activeTimer?.subjectId === subjectId) {
        stopActiveTimer(true);
      } else {
        const wasRunning = Boolean(s.activeTimer);
        if (wasRunning) stopActiveTimer(false);
        s.activeTimer = { subjectId, startedAt: Date.now() };
        saveStudyState();
        updateLiveDot();
        if (!wasRunning && s.useFocusShortcut) {
          window.location.href = "shortcuts://run-shortcut?name=Start%20Study%20Focus";
        }
      }
      renderStudyView();
    }

    function updateLiveDot() {
      const s = ensureStudyState();
      if (els.studyLiveDot) {
        els.studyLiveDot.hidden = !s.activeTimer;
      }
      const tabStudyDot = document.getElementById("tab-study-dot");
      if (tabStudyDot) {
        tabStudyDot.hidden = !s.activeTimer;
      }
    }

    function renderColorPicker() {
      colorPickerEl.innerHTML = "";
      for (const color of SUBJECT_COLORS) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `color-swatch${ui.selectedColor === color ? " is-selected" : ""}`;
        btn.style.backgroundColor = color;
        btn.setAttribute("aria-label", `Select color ${color}`);
        btn.addEventListener("click", () => {
          ui.selectedColor = color;
          renderColorPicker();
        });
        colorPickerEl.appendChild(btn);
      }
    }

    function renderTimerTab() {
      const s = ensureStudyState();
      const today = todayIso();
      const sessionsToday = getAllSessionsWithLive().filter((sess) => sess.date === today);
      const secBySubject = new Map();
      let totalTodaySec = 0;
      for (const sess of sessionsToday) {
        totalTodaySec += sess.durationSec || 0;
        secBySubject.set(sess.subjectId, (secBySubject.get(sess.subjectId) || 0) + (sess.durationSec || 0));
      }

      todayDateEl.textContent = `Today · ${formatCalendarDate(today)}`;
      mainClockEl.textContent = formatHms(totalTodaySec);

      const subjMap = getSubjectMap();
      const activeSubj = s.activeTimer ? subjMap.get(s.activeTimer.subjectId) : null;
      heroCard.classList.toggle("is-running", Boolean(activeSubj));
      if (activeSubj) {
        activeLabelEl.textContent = `Studying: ${activeSubj.name}`;
      } else {
        activeLabelEl.textContent = "Tap any subject below to start studying";
      }

      const pct = Math.min(100, Math.round((totalTodaySec / DAILY_GOAL_SEC) * 100));
      goalFillEl.style.width = `${pct}%`;
      goalCaptionEl.textContent = `${pct}% of 4h daily goal (${formatHm(totalTodaySec)} / 4h)`;
      shortcutToggle.checked = Boolean(s.useFocusShortcut);

      const activeSubjects = s.subjects.filter((sub) => !sub.archived);
      const archivedSubjects = s.subjects.filter((sub) => sub.archived);

      subjectListEl.innerHTML = "";
      const frag = document.createDocumentFragment();
      for (const sub of activeSubjects) {
        const isActive = s.activeTimer?.subjectId === sub.id;
        const row = document.createElement("div");
        row.className = `study-subject-row${isActive ? " is-active" : ""}`;
        row.style.setProperty("--subject-color", sub.color);

        const left = document.createElement("div");
        left.className = "study-subject-left";

        const playBtn = document.createElement("button");
        playBtn.type = "button";
        playBtn.className = "study-play-btn";
        playBtn.style.backgroundColor = sub.color;
        playBtn.setAttribute("aria-label", isActive ? `Stop ${sub.name}` : `Start ${sub.name}`);
        playBtn.textContent = isActive ? "■" : "▶";
        playBtn.addEventListener("click", () => toggleSubjectTimer(sub.id));

        const nameEl = document.createElement("span");
        nameEl.className = "study-subject-name";
        nameEl.textContent = sub.name;

        left.appendChild(playBtn);
        left.appendChild(nameEl);

        const right = document.createElement("div");
        right.className = "study-subject-right";

        const timeEl = document.createElement("span");
        timeEl.className = "study-subject-time";
        timeEl.textContent = formatHms(secBySubject.get(sub.id) || 0);
        right.appendChild(timeEl);

        row.appendChild(left);
        row.appendChild(right);
        frag.appendChild(row);
      }
      subjectListEl.appendChild(frag);

      editToggleBtn.hidden = ui.editingSubjects;
      editPanel.hidden = !ui.editingSubjects;
    }

    function renderEditSubjectsPanel() {
      const s = ensureStudyState();
      const activeSubjects = s.subjects.filter((sub) => !sub.archived);
      const archivedSubjects = s.subjects.filter((sub) => sub.archived);

      function deleteSubject(sub) {
        const sessCount = s.sessions.filter((item) => item.subjectId === sub.id).length;
        if (sessCount > 0) {
          const ok = window.confirm(
            `Delete "${sub.name}" and its ${sessCount} logged ${sessCount === 1 ? "session" : "sessions"}? (Tip: use Archive if you want to keep its stats.)`
          );
          if (!ok) return;
        }
        if (s.activeTimer?.subjectId === sub.id) stopActiveTimer(false);
        s.subjects = s.subjects.filter((item) => item.id !== sub.id);
        s.sessions = s.sessions.filter((item) => item.subjectId !== sub.id);
        saveStudyState();
        renderTimerTab();
        renderEditSubjectsPanel();
      }

      function moveActiveSubject(activeIdx, delta) {
        const targetIdx = activeIdx + delta;
        if (targetIdx < 0 || targetIdx >= activeSubjects.length) return;
        const aId = activeSubjects[activeIdx].id;
        const bId = activeSubjects[targetIdx].id;
        const iA = s.subjects.findIndex((item) => item.id === aId);
        const iB = s.subjects.findIndex((item) => item.id === bId);
        if (iA === -1 || iB === -1) return;
        const tmp = s.subjects[iA];
        s.subjects[iA] = s.subjects[iB];
        s.subjects[iB] = tmp;
        saveStudyState();
        renderTimerTab();
        renderEditSubjectsPanel();
      }

      editListEl.innerHTML = "";
      activeSubjects.forEach((sub, idx) => {
        const item = document.createElement("div");
        item.className = "study-edit-item";

        const top = document.createElement("div");
        top.className = "study-edit-top";

        const nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.className = "sync-input";
        nameInput.value = sub.name;
        nameInput.maxLength = 48;
        nameInput.setAttribute("aria-label", `Rename ${sub.name}`);
        nameInput.addEventListener("change", () => {
          const nextName = nameInput.value.trim();
          if (nextName && nextName !== sub.name) {
            sub.name = nextName;
            saveStudyState();
            renderTimerTab();
          } else {
            nameInput.value = sub.name;
          }
        });

        const upBtn = document.createElement("button");
        upBtn.type = "button";
        upBtn.className = "study-order-btn";
        upBtn.textContent = "↑";
        upBtn.disabled = idx === 0;
        upBtn.setAttribute("aria-label", `Move ${sub.name} up`);
        upBtn.addEventListener("click", () => moveActiveSubject(idx, -1));

        const downBtn = document.createElement("button");
        downBtn.type = "button";
        downBtn.className = "study-order-btn";
        downBtn.textContent = "↓";
        downBtn.disabled = idx === activeSubjects.length - 1;
        downBtn.setAttribute("aria-label", `Move ${sub.name} down`);
        downBtn.addEventListener("click", () => moveActiveSubject(idx, 1));

        top.appendChild(nameInput);
        top.appendChild(upBtn);
        top.appendChild(downBtn);

        const bottom = document.createElement("div");
        bottom.className = "study-edit-bottom";

        const swatches = document.createElement("div");
        swatches.className = "study-color-picker";
        for (const color of SUBJECT_COLORS) {
          const sw = document.createElement("button");
          sw.type = "button";
          sw.className = `color-swatch${sub.color === color ? " is-selected" : ""}`;
          sw.style.backgroundColor = color;
          sw.setAttribute("aria-label", `Set ${sub.name} color to ${color}`);
          sw.addEventListener("click", () => {
            sub.color = color;
            saveStudyState();
            renderTimerTab();
            renderEditSubjectsPanel();
          });
          swatches.appendChild(sw);
        }

        const actions = document.createElement("div");
        actions.className = "study-edit-actions";

        const archiveBtn = document.createElement("button");
        archiveBtn.type = "button";
        archiveBtn.className = "study-archive-btn";
        archiveBtn.textContent = "Archive";
        archiveBtn.addEventListener("click", () => {
          if (s.activeTimer?.subjectId === sub.id) stopActiveTimer(false);
          sub.archived = true;
          saveStudyState();
          renderTimerTab();
          renderEditSubjectsPanel();
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "deck-delete-btn";
        delBtn.setAttribute("aria-label", `Delete ${sub.name}`);
        delBtn.textContent = "✕";
        delBtn.addEventListener("click", () => deleteSubject(sub));

        actions.appendChild(archiveBtn);
        actions.appendChild(delBtn);

        bottom.appendChild(swatches);
        bottom.appendChild(actions);

        item.appendChild(top);
        item.appendChild(bottom);
        editListEl.appendChild(item);
      });

      if (archivedSubjects.length) {
        archivedSection.hidden = false;
        archivedSummary.textContent = `Archived subjects (${archivedSubjects.length})`;
        archivedListEl.innerHTML = "";
        for (const sub of archivedSubjects) {
          const row = document.createElement("div");
          row.className = "study-subject-row";
          const left = document.createElement("div");
          left.className = "study-subject-left";
          const dot = document.createElement("span");
          dot.className = "breakdown-dot";
          dot.style.backgroundColor = sub.color;
          const nameEl = document.createElement("span");
          nameEl.className = "study-subject-name";
          nameEl.textContent = sub.name;
          left.appendChild(dot);
          left.appendChild(nameEl);

          const right = document.createElement("div");
          right.className = "study-subject-right";

          const restoreBtn = document.createElement("button");
          restoreBtn.type = "button";
          restoreBtn.className = "study-archive-btn";
          restoreBtn.textContent = "Restore";
          restoreBtn.addEventListener("click", () => {
            sub.archived = false;
            saveStudyState();
            renderTimerTab();
            renderEditSubjectsPanel();
          });

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "deck-delete-btn";
          delBtn.setAttribute("aria-label", `Delete ${sub.name}`);
          delBtn.textContent = "✕";
          delBtn.addEventListener("click", () => deleteSubject(sub));

          right.appendChild(restoreBtn);
          right.appendChild(delBtn);
          row.appendChild(left);
          row.appendChild(right);
          archivedListEl.appendChild(row);
        }
      } else {
        archivedSection.hidden = true;
      }
    }

    function renderSummaryCard(kickerText, sessions, dayCount, showScopeReset) {
      const subjMap = getSubjectMap();
      let totalSec = 0;
      let maxFocusSec = 0;
      const bySubj = new Map();

      for (const sess of sessions) {
        const dur = sess.durationSec || 0;
        totalSec += dur;
        if (dur > maxFocusSec) maxFocusSec = dur;
        bySubj.set(sess.subjectId, (bySubj.get(sess.subjectId) || 0) + dur);
      }

      detailKicker.textContent = kickerText;
      detailTitle.textContent = formatHm(totalSec);
      scopeToggleBtn.hidden = !showScopeReset;

      const avgSec = dayCount > 1 ? Math.round(totalSec / dayCount) : null;
      kpiRowEl.innerHTML = "";
      const kpis = [
        { label: "Total Study", val: formatHm(totalSec) },
        { label: "Max Focus", val: formatHm(maxFocusSec) },
        ...(avgSec !== null ? [{ label: "Daily Avg", val: formatHm(avgSec) }] : []),
        { label: "Sessions", val: String(sessions.length) },
      ];
      for (const k of kpis) {
        const box = document.createElement("div");
        box.className = "stats-kpi";
        const lbl = document.createElement("div");
        lbl.className = "stats-kpi-label";
        lbl.textContent = k.label;
        const val = document.createElement("div");
        val.className = "stats-kpi-val";
        val.textContent = k.val;
        box.appendChild(lbl);
        box.appendChild(val);
        kpiRowEl.appendChild(box);
      }

      breakdownEl.innerHTML = "";
      if (totalSec === 0) {
        const empty = document.createElement("p");
        empty.className = "tutor-panel-sub";
        empty.textContent = "No study sessions recorded for this selection yet.";
        breakdownEl.appendChild(empty);
        return;
      }

      const sorted = Array.from(bySubj.entries()).sort((a, b) => b[1] - a[1]);
      for (const [subjId, sec] of sorted) {
        const sub = subjMap.get(subjId) || { name: "Other", color: "#64748b" };
        const pct = Math.round((sec / totalSec) * 100);

        const row = document.createElement("div");
        row.className = "breakdown-row";

        const top = document.createElement("div");
        top.className = "breakdown-top";

        const nameWrap = document.createElement("span");
        nameWrap.className = "breakdown-name";
        const dot = document.createElement("span");
        dot.className = "breakdown-dot";
        dot.style.backgroundColor = sub.color;
        nameWrap.appendChild(dot);
        nameWrap.appendChild(document.createTextNode(sub.name));

        const meta = document.createElement("span");
        meta.className = "breakdown-meta";
        meta.textContent = `${pct}% · ${formatHm(sec)}`;

        top.appendChild(nameWrap);
        top.appendChild(meta);

        const track = document.createElement("div");
        track.className = "breakdown-track";
        const fill = document.createElement("div");
        fill.className = "breakdown-fill";
        fill.style.width = `${pct}%`;
        fill.style.backgroundColor = sub.color;
        track.appendChild(fill);

        row.appendChild(top);
        row.appendChild(track);
        breakdownEl.appendChild(row);
      }
    }

    function getMondayOfWeek(baseIso, offsetWeeks) {
      const d = new Date(`${baseIso}T12:00:00Z`);
      const dow = (d.getUTCDay() + 6) % 7; // Mon=0..Sun=6
      return addDaysIso(baseIso, -dow + offsetWeeks * 7);
    }

    function renderStatsTab() {
      const allSessions = getAllSessionsWithLive();
      const subjMap = getSubjectMap();
      const today = todayIso();

      statsModeBtns.forEach((btn) => {
        const active = btn.dataset.statsMode === ui.statsMode;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-selected", String(active));
      });

      statsNavArrows.hidden = ui.statsMode === "period";
      statsPeriodControls.hidden = ui.statsMode !== "period";
      statsMonthWrap.hidden = ui.statsMode !== "month";
      statsWeekWrap.hidden = ui.statsMode !== "week";

      if (ui.statsMode === "month") {
        const monthDate = new Date(Date.UTC(ui.viewYear, ui.viewMonth, 1, 12));
        const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(monthDate);
        statsRangeLabel.textContent = monthLabel;

        const yearStr = String(ui.viewYear);
        const monthStr = String(ui.viewMonth + 1).padStart(2, "0");
        const prefix = `${yearStr}-${monthStr}-`;
        const daysInMonth = new Date(Date.UTC(ui.viewYear, ui.viewMonth + 1, 0)).getUTCDate();
        const firstDow = (new Date(Date.UTC(ui.viewYear, ui.viewMonth, 1)).getUTCDay() + 6) % 7; // Mon=0

        const secByDay = new Map();
        const monthSessions = [];
        for (const sess of allSessions) {
          if (sess.date && sess.date.startsWith(prefix)) {
            monthSessions.push(sess);
            secByDay.set(sess.date, (secByDay.get(sess.date) || 0) + (sess.durationSec || 0));
          }
        }

        heatmapGrid.innerHTML = "";
        for (let i = 0; i < firstDow; i += 1) {
          const empty = document.createElement("div");
          empty.className = "hm-cell is-empty";
          heatmapGrid.appendChild(empty);
        }

        for (let day = 1; day <= daysInMonth; day += 1) {
          const iso = `${prefix}${String(day).padStart(2, "0")}`;
          const sec = secByDay.get(iso) || 0;
          const level = getHeatLevel(sec);
          const cell = document.createElement("button");
          cell.type = "button";
          cell.className = `hm-cell ${level}${iso === ui.selectedDay ? " is-selected" : ""}${iso === today ? " is-today" : ""}`;
          const num = document.createElement("span");
          num.textContent = String(day);
          cell.appendChild(num);
          if (sec > 0) {
            const hrs = document.createElement("span");
            hrs.className = "hm-cell-hrs";
            hrs.textContent = formatShortHours(sec);
            cell.appendChild(hrs);
          }
          cell.addEventListener("click", () => {
            ui.selectedDay = ui.selectedDay === iso ? null : iso;
            renderStatsTab();
          });
          heatmapGrid.appendChild(cell);
        }

        if (ui.selectedDay && ui.selectedDay.startsWith(prefix)) {
          const daySessions = monthSessions.filter((s) => s.date === ui.selectedDay);
          scopeToggleBtn.textContent = "Show full month";
          renderSummaryCard(formatCalendarDate(ui.selectedDay), daySessions, 1, true);
        } else {
          renderSummaryCard(`Full Month · ${monthLabel}`, monthSessions, daysInMonth, false);
        }
      } else if (ui.statsMode === "week") {
        const monday = getMondayOfWeek(today, ui.weekOffset);
        const weekDates = Array.from({ length: 7 }, (_, i) => addDaysIso(monday, i));
        const sunday = weekDates[6];
        statsRangeLabel.textContent = `${formatCalendarDate(monday, false)} – ${formatCalendarDate(sunday, false)}`;

        const weekSet = new Set(weekDates);
        const weekSessions = allSessions.filter((s) => weekSet.has(s.date));
        const dayTotals = weekDates.map((d) => {
          const ds = weekSessions.filter((s) => s.date === d);
          const bySubj = new Map();
          let total = 0;
          for (const sess of ds) {
            total += sess.durationSec || 0;
            bySubj.set(sess.subjectId, (bySubj.get(sess.subjectId) || 0) + (sess.durationSec || 0));
          }
          return { date: d, total, bySubj };
        });

        const maxDaySec = Math.max(DAILY_GOAL_SEC, ...dayTotals.map((d) => d.total));
        const dayLabels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
        barChartEl.innerHTML = "";

        dayTotals.forEach((d, idx) => {
          const col = document.createElement("button");
          col.type = "button";
          col.className = `stacked-col${ui.selectedDay === d.date ? " is-selected" : ""}`;

          const hrs = document.createElement("span");
          hrs.className = "stacked-col-hrs";
          hrs.textContent = formatShortHours(d.total);

          const track = document.createElement("div");
          track.className = "stacked-bar-track";
          for (const [subjId, sec] of d.bySubj.entries()) {
            const sub = subjMap.get(subjId) || { color: "#64748b" };
            const seg = document.createElement("div");
            seg.className = "stacked-seg";
            seg.style.height = `${Math.max(2, (sec / maxDaySec) * 100)}%`;
            seg.style.backgroundColor = sub.color;
            track.appendChild(seg);
          }

          const lbl = document.createElement("span");
          lbl.className = "stacked-col-label";
          lbl.textContent = dayLabels[idx];

          col.appendChild(hrs);
          col.appendChild(track);
          col.appendChild(lbl);
          col.addEventListener("click", () => {
            ui.selectedDay = ui.selectedDay === d.date ? null : d.date;
            renderStatsTab();
          });
          barChartEl.appendChild(col);
        });

        if (ui.selectedDay && weekSet.has(ui.selectedDay)) {
          const daySessions = weekSessions.filter((s) => s.date === ui.selectedDay);
          scopeToggleBtn.textContent = "Show full week";
          renderSummaryCard(formatCalendarDate(ui.selectedDay), daySessions, 1, true);
        } else {
          renderSummaryCard(`Week · ${statsRangeLabel.textContent}`, weekSessions, 7, false);
        }
      } else {
        statsPeriodStart.value = ui.periodStart;
        statsPeriodEnd.value = ui.periodEnd;
        const start = ui.periodStart <= ui.periodEnd ? ui.periodStart : ui.periodEnd;
        const end = ui.periodStart <= ui.periodEnd ? ui.periodEnd : ui.periodStart;
        const periodSessions = allSessions.filter((s) => s.date >= start && s.date <= end);
        const dayDiff = Math.max(1, Math.round((new Date(`${end}T12:00:00Z`) - new Date(`${start}T12:00:00Z`)) / DAY_MS) + 1);
        renderSummaryCard(`Period · ${formatCalendarDate(start, false)} – ${formatCalendarDate(end, false)}`, periodSessions, dayDiff, false);
      }
    }

    function updateLogDurationPreview() {
      const [sh, sm] = String(logStartInput.value || "0:0").split(":").map(Number);
      const [eh, em] = String(logEndInput.value || "0:0").split(":").map(Number);
      let mins = (eh * 60 + em) - (sh * 60 + sm);
      if (mins <= 0) mins += 24 * 60;
      logDurationPreview.textContent = `Duration: ${formatHm(mins * 60)}`;
    }

    function renderLogTab() {
      const s = ensureStudyState();
      const subjMap = getSubjectMap();
      const activeSubjects = s.subjects.filter((sub) => !sub.archived);

      const prevVal = logSubjectSelect.value;
      logSubjectSelect.innerHTML = "";
      for (const sub of activeSubjects) {
        const opt = document.createElement("option");
        opt.value = sub.id;
        opt.textContent = sub.name;
        logSubjectSelect.appendChild(opt);
      }
      if (prevVal && activeSubjects.some((sub) => sub.id === prevVal)) {
        logSubjectSelect.value = prevVal;
      }
      if (!logDateInput.value) logDateInput.value = todayIso();
      updateLogDurationPreview();

      logListEl.innerHTML = "";
      const recent = s.sessions.slice().sort((a, b) => (b.startTs || 0) - (a.startTs || 0)).slice(0, 30);
      if (!recent.length) {
        const p = document.createElement("p");
        p.className = "tutor-panel-sub";
        p.textContent = "No study sessions logged yet.";
        logListEl.appendChild(p);
        return;
      }

      for (const sess of recent) {
        const sub = subjMap.get(sess.subjectId) || { name: "Subject", color: "#64748b" };
        const row = document.createElement("div");
        row.className = "deck-item";

        const main = document.createElement("div");
        main.className = "deck-item-main";

        const titleLine = document.createElement("div");
        titleLine.className = "breakdown-name";
        const dot = document.createElement("span");
        dot.className = "breakdown-dot";
        dot.style.backgroundColor = sub.color;
        titleLine.appendChild(dot);
        titleLine.appendChild(document.createTextNode(`${sub.name} · ${formatHm(sess.durationSec)}`));

        const subLine = document.createElement("p");
        subLine.className = "deck-item-sub";
        const startStr = sess.startTs
          ? new Date(sess.startTs).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
          : "";
        const endStr = sess.endTs
          ? new Date(sess.endTs).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
          : "";
        subLine.textContent = `${formatCalendarDate(sess.date)}${startStr && endStr ? ` · ${startStr} – ${endStr}` : ""}`;

        main.appendChild(titleLine);
        main.appendChild(subLine);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "deck-delete-btn";
        delBtn.setAttribute("aria-label", "Delete session");
        delBtn.textContent = "✕";
        delBtn.addEventListener("click", () => {
          s.sessions = s.sessions.filter((item) => item.id !== sess.id);
          saveStudyState();
          renderStudyView();
        });

        row.appendChild(main);
        row.appendChild(delBtn);
        logListEl.appendChild(row);
      }
    }

    function renderStudyView() {
      updateLiveDot();
      subTabBtns.forEach((btn) => {
        const active = btn.dataset.studyTab === ui.subTab;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-selected", String(active));
      });
      tabPanels.timer.hidden = ui.subTab !== "timer";
      tabPanels.stats.hidden = ui.subTab !== "stats";
      tabPanels.log.hidden = ui.subTab !== "log";

      if (ui.subTab === "timer") renderTimerTab();
      else if (ui.subTab === "stats") renderStatsTab();
      else renderLogTab();
    }

    function openStudyView(pushHash = false) {
      if (pushHash && window.location.hash !== "#study") {
        history.pushState({ view: "study" }, "", "#study");
      }
      state.activeIndex = null;
      state.activeView = "study";
      clearSelectedWord();
      hideReaderImmediately();
      els.listView.hidden = true;
      els.cardsView.hidden = true;
      els.tutorView.hidden = true;
      els.studyView.hidden = false;
      updateActiveNavUI("study");
      triggerEnterAnimation(els.studyView);
      renderStudyView();
      window.scrollTo({ top: 0, behavior: "instant" });
    }

    window.__openStudyView = openStudyView;
    window.__renderStudyView = renderStudyView;

    document.querySelectorAll(".ios-tab-item[data-nav-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.navTab;
        if (target === "study") openStudyView(true);
        else if (target === "tutor") openTutorView(true);
        else if (target === "cards") openCardsView(true);
        else {
          if (state.activeView === "reader") {
            state.animateNextClose = true;
            if (history.state?.view === "reader" && history.state?.from === "list") {
              window.history.back();
              return;
            }
          }
          closeArticle(true);
        }
      });
    });

    els.studyBtn.addEventListener("click", () => openStudyView(true));
    studyBackBtn.addEventListener("click", () => closeArticle(true));

    subTabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextTab = btn.dataset.studyTab || "timer";
        if (nextTab === ui.subTab) return;
        ui.subTab = nextTab;
        renderStudyView();
        triggerEnterAnimation(tabPanels[ui.subTab]);
      });
    });

    shortcutToggle.addEventListener("change", () => {
      const s = ensureStudyState();
      s.useFocusShortcut = shortcutToggle.checked;
      saveStudyState();
    });

    editToggleBtn.addEventListener("click", () => {
      ui.editingSubjects = true;
      renderTimerTab();
      renderEditSubjectsPanel();
      editPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });

    editDoneBtn.addEventListener("click", () => {
      ui.editingSubjects = false;
      renderTimerTab();
    });

    addToggleBtn.addEventListener("click", () => {
      addForm.hidden = !addForm.hidden;
      addToggleBtn.textContent = addForm.hidden ? "+ Add subject" : "Cancel";
      if (!addForm.hidden) {
        renderColorPicker();
      }
    });

    addForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const name = subjectInput.value.trim();
      if (!name) return;
      const s = ensureStudyState();
      s.subjects.push({
        id: `subj-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name,
        color: ui.selectedColor,
        archived: false,
        createdAt: Date.now(),
      });
      subjectInput.value = "";
      addForm.hidden = true;
      addToggleBtn.textContent = "+ Add subject";
      saveStudyState();
      renderStudyView();
    });

    statsModeBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.dataset.statsMode || "month";
        if (nextMode === ui.statsMode) return;
        ui.statsMode = nextMode;
        renderStatsTab();
        const activeWrap = nextMode === "month"
          ? statsMonthWrap
          : nextMode === "week"
            ? statsWeekWrap
            : statsPeriodControls;
        triggerEnterAnimation(activeWrap);
      });
    });

    statsPrevBtn.addEventListener("click", () => {
      if (ui.statsMode === "month") {
        ui.viewMonth -= 1;
        if (ui.viewMonth < 0) {
          ui.viewMonth = 11;
          ui.viewYear -= 1;
        }
        ui.selectedDay = null;
      } else {
        ui.weekOffset -= 1;
        ui.selectedDay = null;
      }
      renderStatsTab();
    });

    statsNextBtn.addEventListener("click", () => {
      if (ui.statsMode === "month") {
        ui.viewMonth += 1;
        if (ui.viewMonth > 11) {
          ui.viewMonth = 0;
          ui.viewYear += 1;
        }
        ui.selectedDay = null;
      } else {
        ui.weekOffset += 1;
        ui.selectedDay = null;
      }
      renderStatsTab();
    });

    scopeToggleBtn.addEventListener("click", () => {
      ui.selectedDay = null;
      renderStatsTab();
    });

    statsPeriodStart.addEventListener("change", () => {
      if (statsPeriodStart.value) {
        ui.periodStart = statsPeriodStart.value;
        renderStatsTab();
      }
    });
    statsPeriodEnd.addEventListener("change", () => {
      if (statsPeriodEnd.value) {
        ui.periodEnd = statsPeriodEnd.value;
        renderStatsTab();
      }
    });

    logStartInput.addEventListener("input", updateLogDurationPreview);
    logEndInput.addEventListener("input", updateLogDurationPreview);
    logForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const subjectId = logSubjectSelect.value;
      const dateStr = logDateInput.value || todayIso();
      if (!subjectId || !dateStr) return;

      const [sh, sm] = String(logStartInput.value || "0:0").split(":").map(Number);
      const [eh, em] = String(logEndInput.value || "0:0").split(":").map(Number);
      let mins = (eh * 60 + em) - (sh * 60 + sm);
      if (mins <= 0) mins += 24 * 60;

      const startTs = new Date(`${dateStr}T${logStartInput.value}:00`).getTime();
      const durationSec = mins * 60;
      const s = ensureStudyState();
      s.sessions.push({
        id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        subjectId,
        date: dateStr,
        startTs: Number.isNaN(startTs) ? Date.now() : startTs,
        endTs: Number.isNaN(startTs) ? Date.now() : startTs + durationSec * 1000,
        durationSec,
      });
      saveStudyState();
      renderStudyView();
    });

    setInterval(() => {
      const s = ensureStudyState();
      if (s.activeTimer && state.activeView === "study" && ui.subTab === "timer") {
        renderTimerTab();
      }
    }, 1000);

    renderColorPicker();
    updateLiveDot();
  }

  async function init() {
    applyTheme(getInitialTheme());
    updateSyncUI();
    updateDueBadge();
    bindEvents();
    initStudyModule();
    loadLeaderboards();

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
