const SHEET_STEPS = [];
const SHEET_PROBLEMS = [];
const PROBLEM_INDEX = new Map();

(function buildCatalog() {
  let stepNum = 0;
  for (const [stepName, subMap] of Object.entries(RAW_STRIVER_A2Z)) {
    stepNum++;
    const stepObj = { stepNumber: stepNum, name: stepName, subtopics: [], problemIds: [] };
    for (const [subName, qList] of Object.entries(subMap)) {
      const subObj = { name: subName, problemIds: [] };
      qList.forEach((q, idx) => {
        const id = q.id || `${stepNum}.${stepObj.subtopics.length + 1}-${idx + 1}`;
        const platform = q.leetcode && q.gfg ? "LeetCode · GFG" : q.leetcode ? "LeetCode" : q.gfg ? "GFG" : "Practice";
        const prob = {
          id,
          source: "a2z",
          stepNumber: stepNum,
          stepName,
          subTopic: subName,
          title: (q.qnTitle || "").trim(),
          difficulty: (q.difficulty || "medium").toLowerCase(),
          leetcode: q.leetcode || "",
          gfg: q.gfg || "",
          url: q.leetcode || q.gfg || "",
          platform,
          cfMeta: null
        };
        SHEET_PROBLEMS.push(prob);
        PROBLEM_INDEX.set(id, prob);
        subObj.problemIds.push(id);
        stepObj.problemIds.push(id);
      });
      stepObj.subtopics.push(subObj);
    }
    SHEET_STEPS.push(stepObj);
  }
})();

const DB_NAME = "DSA_HQ_DB";
const DB_VERSION = 1;
let dbInstance = null;
let storageMode = "IndexedDB";

const DEFAULT_SETTINGS = {
  displayName: "Ujjwal",
  dailyTarget: 3,
  weeklyTarget: 18,
  theme: "light",
  soundEnabled: true,
  sidebarCollapsed: false,
  targetDate: "",
  studyDays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  platforms: ["LeetCode", "Codeforces", "GeeksforGeeks"],
  revisionIntervals: [1, 3, 7, 14, 30]
};

const STATE = {
  view: "dashboard",
  progress: {},
  customProblems: [],
  settings: { ...DEFAULT_SETTINGS },
  dailyActivity: {},
  dailyJournal: {},
  studyLogs: [],

  sheetSearch: "",
  sheetStepFilter: "all",
  sheetDiffFilter: "all",
  sheetStatusFilter: "all",
  sheetSort: "default",
  sheetBookmarkOnly: false,
  expandedSteps: new Set([1]),
  expandedSubtopics: new Set(),
  selectedIds: new Set(),
  revTab: "due",
  analyticsRange: "14d",
  activeModalProblemId: null,
  modalFocusMode: false,
  modalNotesTab: "edit",
  selectedHeatDate: "",
  cmdActiveIdx: 0,
  cmdItems: [],
  lastUndo: null
};

function openDB() {
  return new Promise((resolve) => {
    try {
      if (!window.indexedDB) {
        storageMode = "LocalStorage";
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      };
      req.onsuccess = () => {
        dbInstance = req.result;
        storageMode = "IndexedDB";
        resolve(dbInstance);
      };
      req.onerror = () => {
        storageMode = "LocalStorage";
        resolve(null);
      };
    } catch {
      storageMode = "LocalStorage";
      resolve(null);
    }
  });
}

function idbGet(key) {
  return new Promise((resolve) => {
    if (!dbInstance) {
      try {
        const raw = localStorage.getItem("dsahq_" + key);
        resolve(raw ? JSON.parse(raw) : null);
      } catch { resolve(null); }
      return;
    }
    try {
      const tx = dbInstance.transaction("kv", "readonly");
      const req = tx.objectStore("kv").get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

function idbSet(key, value) {
  return new Promise((resolve) => {
    if (!dbInstance) {
      try { localStorage.setItem("dsahq_" + key, JSON.stringify(value)); } catch {}
      resolve();
      return;
    }
    try {
      const tx = dbInstance.transaction("kv", "readwrite");
      tx.objectStore("kv").put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch { resolve(); }
  });
}

async function loadAllState() {
  await openDB();
  const [prog, custom, settings, act, dJournal] = await Promise.all([
    idbGet("progress"),
    idbGet("customProblems"),
    idbGet("settings"),
    idbGet("dailyActivity"),
    idbGet("dailyJournal")
  ]);
  if (prog && typeof prog === "object") STATE.progress = prog;
  if (Array.isArray(custom)) {
    STATE.customProblems = custom;
    custom.forEach(p => PROBLEM_INDEX.set(p.id, p));
  }
  if (settings && typeof settings === "object") {
    STATE.settings = { ...DEFAULT_SETTINGS, ...settings };
  }
  if (act && typeof act === "object") STATE.dailyActivity = act;
  if (dJournal && typeof dJournal === "object") STATE.dailyJournal = dJournal;
  applyTheme();
}

async function persistState() {
  await Promise.all([
    idbSet("progress", STATE.progress),
    idbSet("customProblems", STATE.customProblems),
    idbSet("settings", STATE.settings),
    idbSet("dailyActivity", STATE.dailyActivity),
    idbSet("dailyJournal", STATE.dailyJournal)
  ]);
}

const STATUS_META = {
  not_started: { label: "Not Started", short: "Not Started", cls: "" },
  attempted: { label: "Attempted", short: "Attempted", cls: "st-attempted" },
  solved_ind: { label: "Solved Independently", short: "Solved (Ind.)", cls: "st-solved_ind" },
  solved_hints: { label: "Solved With Hints", short: "Solved (Hints)", cls: "st-solved_hints" },
  needs_revision: { label: "Needs Revision", short: "Needs Rev.", cls: "st-needs_revision" }
};

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDaysISO(isoDate, days) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderSimpleMarkdown(md) {
  if (!md || !md.trim()) return `<p class="text-mut italic">Nothing written yet.</p>`;
  let html = esc(md);
  html = html.replace(/```([\s\S]*?)```/g, "<pre><code>$1</code></pre>");
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/^### (.+)$/gm, "<h3>$1</h3>");
  html = html.replace(/^## (.+)$/gm, "<h2>$1</h2>");
  html = html.replace(/^# (.+)$/gm, "<h1>$1</h1>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  html = html.replace(/^- (.+)$/gm, "<li>$1</li>");
  html = html.replace(/(<li>[\s\S]*?<\/li>)/g, "<ul>$1</ul>");
  html = html.replace(/\n\n/g, "</p><p>");
  return `<p>${html}</p>`;
}

function getAllProblems() {
  return [...SHEET_PROBLEMS, ...STATE.customProblems];
}

function getProg(id) {
  if (!STATE.progress[id]) {
    return {
      status: "not_started",
      dateSolved: "",
      bookmarked: false,
      brute: false,
      better: false,
      optimal: false,
      solutionLink: "",
      timeComplexity: "",
      spaceComplexity: "",
      solveMinutes: 0,
      struggleCount: 0,
      journal: {
        approach: "", stuck: "", learned: "", observations: "",
        optimalApproach: "", mistakes: "", explanation: ""
      },
      revision: { stage: 0, nextDate: "", history: [] }
    };
  }
  return STATE.progress[id];
}

function ensureProg(id) {
  if (!STATE.progress[id]) STATE.progress[id] = getProg(id);
  if (!STATE.progress[id].journal) {
    STATE.progress[id].journal = { approach: "", stuck: "", learned: "", observations: "", optimalApproach: "", mistakes: "", explanation: "" };
  }
  if (!STATE.progress[id].revision) {
    STATE.progress[id].revision = { stage: 0, nextDate: "", history: [] };
  }
  return STATE.progress[id];
}

function isSolvedStatus(st) {
  return st === "solved_ind" || st === "solved_hints";
}

function recordActivity(isoDate, delta) {
  if (!isoDate) return;
  STATE.dailyActivity[isoDate] = Math.max(0, (STATE.dailyActivity[isoDate] || 0) + delta);
  if (STATE.dailyActivity[isoDate] === 0) delete STATE.dailyActivity[isoDate];
}

function updateProblemStatus(id, newStatus, skipRender = false) {
  const p = ensureProg(id);
  const wasSolved = isSolvedStatus(p.status);
  const nowSolved = isSolvedStatus(newStatus);
  p.status = newStatus;

  if (!wasSolved && nowSolved) {
    const today = todayISO();
    p.dateSolved = today;
    recordActivity(today, 1);

    if (!p.revision.nextDate && STATE.settings.revisionIntervals.length > 0) {
      p.revision.stage = 1;
      p.revision.nextDate = addDaysISO(today, STATE.settings.revisionIntervals[0]);
    }
  } else if (wasSolved && !nowSolved) {
    if (p.dateSolved) {
      recordActivity(p.dateSolved, -1);
      p.dateSolved = "";
    }
    if (newStatus === "needs_revision") {
      p.revision.stage = Math.max(1, p.revision.stage || 1);
      p.revision.nextDate = todayISO();
    }
  } else if (newStatus === "needs_revision" && !p.revision.nextDate) {
    p.revision.stage = 1;
    p.revision.nextDate = todayISO();
  }

  if (!wasSolved && nowSolved) {
    const todayCount = STATE.dailyActivity[todayISO()] || 0;
    if (todayCount === STATE.settings.dailyTarget) {
      celebrateGoal();
      showToast(`Daily target reached (${todayCount}/${STATE.settings.dailyTarget})!`);
    }
  }
  persistState();
  if (!skipRender) renderAll();
}

function scheduleRevision(id, stageIndex = 1) {
  const p = ensureProg(id);
  const intervals = STATE.settings.revisionIntervals.length ? STATE.settings.revisionIntervals : [1, 3, 7, 14, 30];
  const idx = Math.max(0, Math.min(intervals.length - 1, stageIndex - 1));
  p.revision.stage = stageIndex;
  p.revision.nextDate = addDaysISO(todayISO(), intervals[idx]);
  persistState();
  showToast(`Revision #${stageIndex} scheduled for ${p.revision.nextDate}`);
  renderAll();
}

function completeRevisionCheck(id, recalled) {
  const p = ensureProg(id);
  const intervals = STATE.settings.revisionIntervals.length ? STATE.settings.revisionIntervals : [1, 3, 7, 14, 30];
  const today = todayISO();
  p.revision.history.push({ date: today, stage: p.revision.stage || 1, recalled });
  recordActivity(today, 1);

  if (recalled) {
    const nextStage = (p.revision.stage || 1) + 1;
    if (nextStage > intervals.length) {
      p.revision.stage = intervals.length + 1;
      p.revision.nextDate = "";
      if (p.status === "needs_revision") p.status = "solved_ind";
      showToast("All spaced repetition cycles mastered!");
    } else {
      p.revision.stage = nextStage;
      p.revision.nextDate = addDaysISO(today, intervals[nextStage - 1]);
      showToast(`Great recall! Next revision on ${p.revision.nextDate}`);
    }
  } else {
    p.struggleCount = (p.struggleCount || 0) + 1;
    p.status = "needs_revision";
    p.revision.stage = 1;
    p.revision.nextDate = addDaysISO(today, intervals[0] || 1);
    showToast(`Flagged for reinforcement, rescheduled for ${p.revision.nextDate}`);
  }
  persistState();
  renderAll();
}

function computeMetrics() {
  const all = getAllProblems();
  let solved = 0, solvedInd = 0, solvedHints = 0, attempted = 0, needsRev = 0, unsolved = 0;
  const diff = { easy: { s: 0, t: 0 }, medium: { s: 0, t: 0 }, hard: { s: 0, t: 0 } };
  let totalMinutes = 0, timedCount = 0;
  let revTotal = 0, revSuccess = 0;
  const today = todayISO();
  let overdueRev = 0, dueTodayRev = 0;

  for (const prob of all) {
    const p = getProg(prob.id);
    const dKey = diff[prob.difficulty] ? prob.difficulty : "medium";
    diff[dKey].t++;
    if (p.status === "solved_ind") { solved++; solvedInd++; diff[dKey].s++; }
    else if (p.status === "solved_hints") { solved++; solvedHints++; diff[dKey].s++; }
    else if (p.status === "attempted") { attempted++; unsolved++; }
    else if (p.status === "needs_revision") { needsRev++; unsolved++; }
    else { unsolved++; }

    if (p.solveMinutes > 0) { totalMinutes += p.solveMinutes; timedCount++; }
    if (p.revision && Array.isArray(p.revision.history)) {
      for (const h of p.revision.history) {
        revTotal++;
        if (h.recalled) revSuccess++;
      }
    }
    if (p.revision && p.revision.nextDate) {
      if (p.revision.nextDate < today) overdueRev++;
      else if (p.revision.nextDate === today) dueTodayRev++;
    }
  }

  const activeDates = Object.keys(STATE.dailyActivity).filter(k => STATE.dailyActivity[k] > 0).sort();
  let longestStreak = 0, currentStreak = 0;
  if (activeDates.length > 0) {
    const toDayNum = (iso) => Math.floor(new Date(iso + "T00:00:00").getTime() / 86400000);
    const days = activeDates.map(toDayNum);
    let run = 1;
    longestStreak = 1;
    for (let i = 1; i < days.length; i++) {
      if (days[i] === days[i - 1] + 1) { run++; longestStreak = Math.max(longestStreak, run); }
      else if (days[i] !== days[i - 1]) { run = 1; }
    }
    const todayNum = toDayNum(today);
    const lastNum = days[days.length - 1];
    if (lastNum === todayNum || lastNum === todayNum - 1) {
      currentStreak = 1;
      for (let i = days.length - 2; i >= 0; i--) {
        if (days[i] === days[i + 1] - 1) currentStreak++;
        else break;
      }
    }
  }

  const solvedToday = STATE.dailyActivity[today] || 0;
  let solvedWeek = 0, solvedMonth = 0, activeDaysLast30 = 0;
  for (let i = 0; i < 30; i++) {
    const dt = addDaysISO(today, -i);
    const c = STATE.dailyActivity[dt] || 0;
    if (i < 7) solvedWeek += c;
    solvedMonth += c;
    if (c > 0) activeDaysLast30++;
  }

  const topicStats = SHEET_STEPS.map(step => {
    let s = 0, rev = 0;
    for (const id of step.problemIds) {
      const p = getProg(id);
      if (isSolvedStatus(p.status)) s++;
      if (p.status === "needs_revision") rev++;
    }
    const total = step.problemIds.length;
    return { stepNumber: step.stepNumber, name: step.name, solved: s, total, pct: total ? (s / total) * 100 : 0, needsRev: rev };
  });

  const a2zSolved = topicStats.reduce((acc, t) => acc + t.solved, 0);
  const consistencyScore = Math.min(100, Math.round((activeDaysLast30 / 30) * 100));

  return {
    total: all.length, a2zTotal: SHEET_PROBLEMS.length, a2zSolved,
    solved, solvedInd, solvedHints, attempted, needsRev, unsolved,
    pct: all.length ? (solved / all.length) * 100 : 0,
    diff, currentStreak, longestStreak, solvedToday, solvedWeek, solvedMonth,
    overdueRev, dueTodayRev, dueTotal: overdueRev + dueTodayRev,
    avgMinutes: timedCount ? Math.round(totalMinutes / timedCount) : null,
    revSuccessRate: revTotal ? Math.round((revSuccess / revTotal) * 100) : null,
    revTotal, consistencyScore, topicStats
  };
}

let toastTimer = null;
function showToast(msg, undoFn = null) {
  const el = document.getElementById("toast");
  const txt = document.getElementById("toastText");
  const undoBtn = document.getElementById("toastUndoBtn");
  txt.textContent = msg;
  STATE.lastUndo = undoFn;
  if (undoFn) {
    undoBtn.classList.remove("hidden");
    undoBtn.onclick = () => {
      const fn = STATE.lastUndo;
      STATE.lastUndo = null;
      el.classList.add("hidden");
      if (fn) fn();
    };
  } else {
    undoBtn.classList.add("hidden");
  }
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), undoFn ? 4200 : 2600);
}


let atelierAudioCtx = null;
function playAtelierChime(kind = "solve") {
  if (STATE.settings && STATE.settings.soundEnabled === false) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!atelierAudioCtx) atelierAudioCtx = new AudioCtx();
    if (atelierAudioCtx.state === "suspended") atelierAudioCtx.resume();
    const now = atelierAudioCtx.currentTime;
    const patterns = {
      solve: [{ f: 523.25, t: 0, d: 0.14, g: 0.06 }, { f: 659.25, t: 0.09, d: 0.22, g: 0.06 }],
      goal: [{ f: 523.25, t: 0, d: 0.13, g: 0.06 }, { f: 659.25, t: 0.09, d: 0.14, g: 0.06 }, { f: 783.99, t: 0.18, d: 0.28, g: 0.07 }],
      pomo: [{ f: 587.33, t: 0, d: 0.24, g: 0.07 }, { f: 880.0, t: 0.22, d: 0.34, g: 0.07 }],
      copy: [{ f: 698.46, t: 0, d: 0.1, g: 0.04 }]
    };
    const notes = patterns[kind] || patterns.solve;
    notes.forEach(n => {
      const osc = atelierAudioCtx.createOscillator();
      const gain = atelierAudioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(n.f, now + n.t);
      gain.gain.setValueAtTime(0.0001, now + n.t);
      gain.gain.exponentialRampToValueAtTime(n.g, now + n.t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
      osc.connect(gain);
      gain.connect(atelierAudioCtx.destination);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.d + 0.02);
    });
  } catch {}
}

const BASE_DOC_TITLE = "DSA HQ | My Personal Problem Solving Lab";
function syncDocumentTitle() {
  if (pomoRunning) {
    const m = String(Math.floor(pomoSeconds / 60)).padStart(2, "0");
    const s = String(pomoSeconds % 60).padStart(2, "0");
    document.title = `${m}:${s} | DSA HQ`;
  } else {
    document.title = BASE_DOC_TITLE;
  }
}

function animateKpiCounters() {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelectorAll(".kpi-card .serif").forEach(el => {
    const raw = el.textContent.trim();
    const match = raw.match(/^(\d+)(.*)$/);
    if (!match) return;
    const target = parseInt(match[1], 10);
    const suffix = match[2] || "";
    if (!Number.isFinite(target) || target <= 1 || target > 9999) return;
    const startTime = performance.now();
    const duration = 380;
    const step = (now) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const val = Math.round(target * eased);
      el.textContent = `${val}${suffix}`;
      if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

function copyProblemSummary(id) {
  const prob = PROBLEM_INDEX.get(id);
  if (!prob) return;
  const p = ensureProg(id);
  const lines = [
    `## ${prob.title}`,
    `Topic: ${prob.stepName} (${prob.subTopic})`,
    `Difficulty: ${prob.difficulty}`,
    `Status: ${p.status}`
  ];
  if (p.timeComplexity || p.spaceComplexity) {
    lines.push(`Complexity: Time ${p.timeComplexity || "N/A"} | Space ${p.spaceComplexity || "N/A"}`);
  }
  const j = p.journal || {};
  if (j.optimal) lines.push(`\nOptimal Idea:\n${j.optimal}`);
  if (j.learned) lines.push(`\nKey Pattern:\n${j.learned}`);
  if (j.mistakes) lines.push(`\nMistakes to Avoid:\n${j.mistakes}`);
  if (j.explanation) lines.push(`\nNotes:\n${j.explanation}`);
  const text = lines.join("\n");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      playAtelierChime("copy");
      showToast("Markdown summary copied to clipboard.");
    }).catch(() => showToast("Could not copy to clipboard."));
  } else {
    showToast("Clipboard unavailable in this browser.");
  }
}

function celebrateGoal() {
  playAtelierChime("goal");
  if (typeof window.confetti === "function") {
    window.confetti({
      particleCount: 42,
      spread: 62,
      origin: { y: 0.72 },
      colors: ["#73202e", "#9a7438", "#2c6649"]
    });
  }
}

function applyTheme() {
  const html = document.documentElement;
  if (STATE.settings.theme === "light") {
    html.classList.remove("dark");
    html.classList.add("light");
  } else {
    html.classList.remove("light");
    html.classList.add("dark");
  }
  const icon = document.getElementById("themeIcon");
  if (icon) icon.setAttribute("data-lucide", STATE.settings.theme === "light" ? "moon" : "sun");
  if (window.lucide) lucide.createIcons();
}

let confirmCb = null;
function openConfirm(title, body, onOk) {
  document.getElementById("confirmTitle").textContent = title;
  document.getElementById("confirmBody").textContent = body;
  confirmCb = onOk;
  document.getElementById("confirmModal").classList.remove("hidden");
  document.getElementById("confirmModal").classList.add("flex");
}

const POMO_PRESETS = [25, 50, 5];
let pomoPresetIdx = 0;
let pomoTotalSeconds = POMO_PRESETS[0] * 60;
let pomoSeconds = pomoTotalSeconds;
let pomoRunning = false;
let pomoInterval = null;
function updatePomoUI() {
  const m = String(Math.floor(pomoSeconds / 60)).padStart(2, "0");
  const s = String(pomoSeconds % 60).padStart(2, "0");
  const disp = document.getElementById("pomoPresetBtn");
  if (disp) disp.textContent = `${m}:${s}`;
  const btn = document.getElementById("pomoToggleBtn");
  if (btn) btn.textContent = pomoRunning ? "Pause" : "Start";
  syncDocumentTitle();
  const fabTxt = document.getElementById("floatFabText");
  if (fabTxt) fabTxt.textContent = `${m}:${s}`;
  const popDisp = document.getElementById("floatTimerDisplay");
  if (popDisp) popDisp.textContent = `${m}:${s}`;
  const popBtn = document.getElementById("floatTimerToggleBtn");
  if (popBtn) popBtn.textContent = pomoRunning ? "Pause" : "Start";
  const pill = document.getElementById("pomoPill");
  if (pill) pill.classList.toggle("running", pomoRunning);
  const bar = document.getElementById("pomoHairline");
  if (bar) {
    const pct = pomoRunning || pomoSeconds < pomoTotalSeconds ? ((pomoTotalSeconds - pomoSeconds) / pomoTotalSeconds) * 100 : 0;
    bar.style.width = `${pct.toFixed(1)}%`;
  }
  const modalDisp = document.getElementById("modalPomoDisplay");
  if (modalDisp) modalDisp.textContent = `${m}:${s}`;
}

function cyclePomoPreset() {
  if (pomoRunning) return;
  pomoPresetIdx = (pomoPresetIdx + 1) % POMO_PRESETS.length;
  pomoTotalSeconds = POMO_PRESETS[pomoPresetIdx] * 60;
  pomoSeconds = pomoTotalSeconds;
  updatePomoUI();
  showToast(`Timer preset: ${POMO_PRESETS[pomoPresetIdx]} min`);
}

function togglePomo() {
  if (pomoRunning) {
    clearInterval(pomoInterval);
    pomoRunning = false;
  } else {
    pomoRunning = true;
    pomoInterval = setInterval(() => {
      if (pomoSeconds > 0) {
        pomoSeconds--;
        updatePomoUI();
      } else {
        clearInterval(pomoInterval);
        pomoRunning = false;
        const mins = POMO_PRESETS[pomoPresetIdx];
        pomoSeconds = pomoTotalSeconds;
        updatePomoUI();
        if (STATE.activeModalProblemId) {
          const p = ensureProg(STATE.activeModalProblemId);
          p.solveMinutes = (p.solveMinutes || 0) + mins;
          persistState();
        }
        showToast(`Timer complete: ${mins} min logged!`);
      }
    }, 1000);
  }
  updatePomoUI();
}

function resetPomo() {
  clearInterval(pomoInterval);
  pomoRunning = false;
  pomoSeconds = pomoTotalSeconds;
  updatePomoUI();
}

let activeCharts = [];
function destroyCharts() {
  activeCharts.forEach(c => { try { c.destroy(); } catch {} });
  activeCharts = [];
}

function renderHeatmapHTML() {
  const today = todayISO();
  const weeks = 36;
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const cols = [];
  const monthLabels = [];
  let lastMonth = -1;
  for (let w = weeks - 1; w >= 0; w--) {
    const colTopIso = addDaysISO(today, -(w * 7 + 6));
    const mIdx = parseInt(colTopIso.slice(5, 7), 10) - 1;
    monthLabels.push(mIdx !== lastMonth ? months[mIdx] : "");
    lastMonth = mIdx;

    const cells = [];
    for (let d = 6; d >= 0; d--) {
      const offset = w * 7 + d;
      const iso = addDaysISO(today, -offset);
      const count = STATE.dailyActivity[iso] || 0;
      const level = count === 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : count <= 5 ? 3 : 4;
      const isSel = STATE.selectedHeatDate === iso;
      cells.push(`<button type="button" class="heat-cell ${isSel ? "heat-selected" : ""}" data-heat-date="${iso}" style="background: var(--heat-${level}); border:0; padding:0;" title="${iso}: ${count} recorded activity"></button>`);
    }
    cols.push(`<div class="heat-col">${cells.join("")}</div>`);
  }
  return `
    <div class="flex gap-2 items-start">
      <div class="hidden sm:flex flex-col justify-between text-[9.5px] mono text-mut pt-4 pb-0.5 h-[106px] shrink-0">
        <span>Mon</span><span>Wed</span><span>Fri</span>
      </div>
      <div class="flex-1 min-w-0 overflow-x-auto">
        <div class="grid gap-[3px] mb-1.5 text-[9.5px] mono text-mut" style="grid-template-columns: repeat(36, minmax(0, 1fr));">
          ${monthLabels.map(m => `<span class="overflow-visible whitespace-nowrap">${m}</span>`).join("")}
        </div>
        <div class="heat-grid">${cols.join("")}</div>
      </div>
    </div>
  `;
}

function renderMicroRing(pct, size, stroke, color, label, sub, attrs = "") {
  const r = (size - stroke * 2) / 2;
  const cx = size / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - Math.max(0, Math.min(100, pct)) / 100);
  const clickable = attrs ? "clickable" : "";
  return `
    <div class="micro-ring-card ${clickable}" ${attrs}>
      <div class="relative" style="width:${size}px;height:${size}px;">
        <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" class="-rotate-90">
          <circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="var(--bg-elevated)" stroke-width="${stroke}"></circle>
          <circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" class="eh-ring-draw"
            stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"></circle>
          <circle cx="${size - stroke}" cy="${cx}" r="${Math.max(2, stroke * 0.55)}" fill="${color}"></circle>
        </svg>
        <div class="absolute inset-0 flex items-center justify-center mono text-[11px] font-semibold">${pct}%</div>
      </div>
      <div class="text-[11px] font-medium text-center leading-tight">${esc(label)}</div>
      <div class="mono text-[10px] text-mut text-center">${esc(sub)}</div>
    </div>
  `;
}

function renderDashboard(metrics) {
  const today = todayISO();
  const dailyPct = Math.min(100, Math.round((metrics.solvedToday / Math.max(1, STATE.settings.dailyTarget)) * 100));
  const dailyRem = Math.max(0, STATE.settings.dailyTarget - metrics.solvedToday);
  const todayNote = STATE.dailyJournal[today] || "";
  const niceDate = new Date().toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

  let countdownText = "Set target date";
  if (STATE.settings.targetDate && STATE.settings.targetDate > today) {
    const daysLeft = Math.max(1, Math.round((new Date(STATE.settings.targetDate) - new Date(today)) / 86400000));
    countdownText = `${daysLeft}d to target`;
  }

  const now = new Date();
  const mondayOffset = (now.getDay() + 6) % 7;
  const weekLabels = ["M", "T", "W", "T", "F", "S", "S"];
  const weekPills = weekLabels.map((lbl, idx) => {
    const d = new Date(now);
    d.setDate(now.getDate() - mondayOffset + idx);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const cnt = STATE.activity[iso] || 0;
    const isToday = iso === today;
    return `<div class="week-day-pill ${cnt > 0 ? "hit" : ""} ${isToday ? "today" : ""}" title="${iso}: ${cnt} solved">
      <span>${lbl}</span>
      <span class="text-[9px] mt-0.5">${cnt > 0 ? cnt : "."}</span>
    </div>`;
  }).join("");

  const optimalCount = getAllProblems().filter(p => getProg(p.id).approaches?.optimal).length;
  const inProgCount = getAllProblems().filter(p => getProg(p.id).status === "in_progress").length;
  const totalP = Math.max(1, metrics.total);
  const optPct = Math.round((optimalCount / totalP) * 100);
  const inProgPct = Math.round((inProgCount / totalP) * 100);
  const revPct = Math.min(100, Math.round((metrics.dueTotal / Math.max(1, metrics.solved || 1)) * 100));

  const diffRings = ["easy", "medium", "hard"].map(diff => {
    const st = metrics.diffStats[diff] || { solved: 0, total: 1 };
    const pct = st.total ? Math.round((st.solved / st.total) * 100) : 0;
    const col = diff === "easy" ? "var(--green)" : diff === "medium" ? "var(--amber)" : "var(--red)";
    const title = diff.charAt(0).toUpperCase() + diff.slice(1);
    return renderMicroRing(pct, 66, 4.5, col, title, `${st.solved}/${st.total}`, `data-filter-diff="${diff}"`);
  }).join("");

  const quickTopics = metrics.topicStats.slice(0, 6).map(t => {
    const shortName = t.name.length > 14 ? t.name.slice(0, 14) + ".." : t.name;
    return renderMicroRing(t.pct, 58, 4, "var(--accent)", shortName, `${t.solved}/${t.total}`, `data-jump-step="${t.stepNumber}"`);
  }).join("");

  const nextUnsolved = getAllProblems().filter(p => !isSolvedStatus(getProg(p.id).status)).slice(0, 4);
  const weakest = [...metrics.topicStats].sort((a, b) => a.pct - b.pct)[0];
  const firstDue = metrics.dueList && metrics.dueList[0] ? PROBLEM_INDEX.get(metrics.dueList[0].id) : null;

  const selectedHeatDay = STATE.selectedHeatDate;
  const heatSolvedOnDay = selectedHeatDay
    ? getAllProblems().filter(p => getProg(p.id).solvedDate === selectedHeatDay)
    : [];

  return `
    <div class="flex flex-col gap-4 eh-fade-up">

      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2.5">
          <span class="mono text-xs px-2 py-0.5 elevated text-sec">${niceDate}</span>
          <span class="mono text-xs px-2 py-0.5 elevated" style="color: var(--accent);">${countdownText}</span>
        </div>
        <div class="flex items-center gap-2">
          <button id="dashOpenSheetBtn" class="btn-ghost text-xs flex items-center gap-1.5">
            <i data-lucide="list-checks" class="w-3.5 h-3.5"></i> Open Sheet
          </button>
          <button id="dashShuffleBtn" class="btn-primary text-xs flex items-center gap-1.5">
            <i data-lucide="shuffle" class="w-3.5 h-3.5"></i> Random Unsolved
          </button>
        </div>
      </div>

      <div class="bento-matrix">

        <div class="bento-row bento-row-3">

          <div class="bento-cell kpi-card">
            <div class="bento-head">
              <span class="bento-title">Daily Goal</span>
              <span class="bento-hint">${dailyRem > 0 ? `${dailyRem} to go` : "goal hit"}</span>
            </div>
            <div class="flex items-center gap-4">
              <div class="relative w-16 h-16 shrink-0">
                <svg viewBox="0 0 64 64" width="64" height="64" class="-rotate-90">
                  <circle cx="32" cy="32" r="26" fill="none" stroke="var(--bg-elevated)" stroke-width="4.5"></circle>
                  <circle cx="32" cy="32" r="26" fill="none" stroke="var(--accent)" stroke-width="4.5" stroke-linecap="round" class="eh-ring-draw"
                    stroke-dasharray="${(2 * Math.PI * 26).toFixed(1)}"
                    stroke-dashoffset="${((2 * Math.PI * 26) * (1 - dailyPct / 100)).toFixed(1)}"></circle>
                  <circle cx="58" cy="32" r="2.6" fill="var(--accent)"></circle>
                </svg>
                <div class="absolute inset-0 flex items-center justify-center mono text-xs font-semibold">${dailyPct}%</div>
              </div>
              <div class="min-w-0 flex-1">
                <div class="serif text-3xl font-semibold leading-none">${metrics.solvedToday} <span class="text-base text-mut font-normal">/ ${STATE.settings.dailyTarget}</span></div>
                <div class="flex items-center gap-1.5 mt-3 flex-wrap">
                  ${[2, 4, 6, 10].map(t => `<button class="goal-pill ${STATE.settings.dailyTarget === t ? "active" : ""}" data-set-goal="${t}">${t}</button>`).join("")}
                </div>
              </div>
            </div>
          </div>

          <div class="bento-cell kpi-card">
            <div class="bento-head">
              <span class="bento-title">Streak</span>
              <span class="bento-hint">best ${metrics.bestStreak}d</span>
            </div>
            <div class="flex items-baseline gap-2">
              <span class="serif text-3xl font-semibold leading-none">${metrics.currentStreak}</span>
              <span class="text-xs text-mut">days active</span>
            </div>
            <div class="week-strip">${weekPills}</div>
          </div>

          <div class="bento-cell kpi-card">
            <div class="bento-head">
              <span class="bento-title">Lifetime Stats</span>
              <span class="bento-hint">${metrics.solved}/${metrics.total} solved</span>
            </div>
            <div class="grid grid-cols-4 gap-1">
              ${renderMicroRing(metrics.pct, 52, 3.8, "var(--accent)", "Solved", String(metrics.solved), 'data-filter-status="solved_ind"')}
              ${renderMicroRing(optPct, 52, 3.8, "var(--green)", "Optimal", String(optimalCount), 'data-filter-status="all"')}
              ${renderMicroRing(inProgPct, 52, 3.8, "var(--amber)", "Active", String(inProgCount), 'data-filter-status="in_progress"')}
              ${renderMicroRing(revPct, 52, 3.8, "var(--red)", "Due", String(metrics.dueTotal), 'id="dashRevCard"')}
            </div>
          </div>

        </div>

        <div class="bento-row bento-row-2">

          <div class="bento-cell">
            <div class="bento-head">
              <span class="bento-title">By Difficulty</span>
              <span class="bento-hint">Click to practice</span>
            </div>
            <div class="grid grid-cols-3 gap-2">
              ${diffRings}
            </div>
          </div>

          <div class="bento-cell">
            <div class="bento-head">
              <span class="bento-title">Topics Quick Launch</span>
              <span class="bento-hint">Click to practice</span>
            </div>
            <div class="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
              ${quickTopics}
            </div>
          </div>

        </div>

        <div class="bento-row bento-row-heat">

          <div class="bento-cell">
            <div class="bento-head">
              <span class="bento-title">Activity Heatmap</span>
              <span class="bento-hint">36 weeks, accent = goal hit</span>
            </div>
            ${renderHeatmapHTML()}
            ${selectedHeatDay ? `
              <div class="mt-3 p-2.5 elevated rounded flex items-center justify-between gap-2 text-xs">
                <div>
                  <span class="mono font-semibold">${selectedHeatDay}</span>:
                  <span class="text-sec">${STATE.activity[selectedHeatDay] || 0} logged</span>
                  ${heatSolvedOnDay.length ? `<span class="text-mut">(${heatSolvedOnDay.map(x => esc(x.title)).slice(0, 3).join(", ")})</span>` : ""}
                </div>
                <button id="clearHeatDateBtn" class="btn-ghost text-[11px] px-2 py-0.5">Clear</button>
              </div>
            ` : ""}
          </div>

          <div class="bento-cell">
            <div class="bento-head">
              <span class="bento-title">Do Next</span>
              <span class="bento-hint">Recommended actions</span>
            </div>
            <div class="flex flex-col gap-2">
              <div class="do-next-row">
                <div class="min-w-0">
                  <div class="text-xs font-semibold">Revise Due Queue</div>
                  <div class="text-[11px] text-mut truncate">${firstDue ? esc(firstDue.title) : "All revisions caught up"}</div>
                </div>
                <button class="btn-ghost text-[11px] shrink-0" id="doNextReviseBtn">Revise (${metrics.dueTotal})</button>
              </div>
              ${nextUnsolved[0] ? `
              <div class="do-next-row">
                <div class="min-w-0">
                  <div class="text-xs font-semibold">Continue A2Z</div>
                  <div class="text-[11px] text-mut truncate">${esc(nextUnsolved[0].title)}</div>
                </div>
                <button class="btn-primary text-[11px] shrink-0" data-open-problem="${nextUnsolved[0].id}">Solve</button>
              </div>` : ""}
              ${weakest ? `
              <div class="do-next-row">
                <div class="min-w-0">
                  <div class="text-xs font-semibold">Strengthen Weak Topic</div>
                  <div class="text-[11px] text-mut truncate">${esc(weakest.name)} (${weakest.pct}%)</div>
                </div>
                <button class="btn-ghost text-[11px] shrink-0" data-jump-step="${weakest.stepNumber}">Practice</button>
              </div>` : ""}
              <div class="do-next-row">
                <div class="min-w-0">
                  <div class="text-xs font-semibold">Random Challenge</div>
                  <div class="text-[11px] text-mut truncate">Pick an unsolved problem at random</div>
                </div>
                <button class="btn-ghost text-[11px] shrink-0" id="doNextRandomBtn">Surprise</button>
              </div>
            </div>
          </div>

        </div>

        <div class="bento-row bento-row-2">

          <div class="bento-cell">
            <div class="bento-head">
              <span class="bento-title">Up Next Queue</span>
              <span class="bento-hint">1 click solve</span>
            </div>
            <div class="flex flex-col gap-2">
              ${nextUnsolved.length ? nextUnsolved.map(prob => `
                <div class="flex items-center justify-between gap-2 py-1.5 border-b border-hairline last:border-b-0">
                  <button class="text-left min-w-0 flex-1 cursor-pointer hover:underline" data-open-problem="${prob.id}">
                    <div class="text-xs font-medium truncate">${esc(prob.title)}</div>
                    <div class="mono text-[10px] text-mut truncate">${esc(prob.stepName)}</div>
                  </button>
                  <span class="badge badge-${prob.difficulty} capitalize">${esc(prob.difficulty)}</span>
                  <button class="btn-ghost text-[11px] px-2 py-1" data-quick-solve="${prob.id}" title="Mark Solved">Done</button>
                </div>
              `).join("") : `<div class="text-xs text-mut">Every problem is solved.</div>`}
            </div>
          </div>

          <div class="bento-cell">
            <div class="bento-head">
              <span class="bento-title">Daily Lab Note</span>
              <span class="bento-hint">${today}</span>
            </div>
            <textarea id="dailyNoteInput" rows="5" class="field text-xs" placeholder="Write key patterns, edge cases, or today's focus takeaways...">${esc(todayNote)}</textarea>
            <div class="flex items-center justify-between mt-2">
              <span id="dailyNoteSaved" class="mono text-[10px] text-mut">Autosaves locally</span>
              <button id="saveDailyNoteBtn" class="btn-ghost text-[11px]">Save Note</button>
            </div>
          </div>

        </div>

      </div>

    </div>
  `;
}

function renderSheetView(metrics) {
  const q = STATE.sheetSearch.trim().toLowerCase();
  const filterProb = (prob) => {
    const p = getProg(prob.id);
    if (STATE.sheetStepFilter !== "all" && String(prob.stepNumber) !== STATE.sheetStepFilter) return false;
    if (STATE.sheetDiffFilter !== "all" && prob.difficulty !== STATE.sheetDiffFilter) return false;
    if (STATE.sheetStatusFilter !== "all" && p.status !== STATE.sheetStatusFilter) return false;
    if (STATE.sheetBookmarkOnly && !p.bookmarked) return false;
    if (q) {
      const hay = `${prob.title} ${prob.stepName} ${prob.subTopic} ${prob.id} ${p.journal?.approach || ""} ${p.journal?.learned || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };

  const diffOrder = { easy: 1, medium: 2, hard: 3 };
  const sortProbs = (list) => {
    if (STATE.sheetSort === "default") return list;
    return [...list].sort((a, b) => {
      if (STATE.sheetSort === "difficulty") return (diffOrder[a.difficulty] || 2) - (diffOrder[b.difficulty] || 2);
      if (STATE.sheetSort === "title") return a.title.localeCompare(b.title);
      if (STATE.sheetSort === "status") return getProg(a.id).status.localeCompare(getProg(b.id).status);
      if (STATE.sheetSort === "date") return (getProg(b.id).dateSolved || "").localeCompare(getProg(a.id).dateSolved || "");
      return 0;
    });
  };

  let totalMatched = 0;
  const stepsHtml = SHEET_STEPS.map(step => {
    const stepProbs = step.problemIds.map(id => PROBLEM_INDEX.get(id)).filter(filterProb);
    if (stepProbs.length === 0) return "";
    totalMatched += stepProbs.length;

    const stepSolved = step.problemIds.filter(id => isSolvedStatus(getProg(id).status)).length;
    const stepPct = step.problemIds.length ? (stepSolved / step.problemIds.length) * 100 : 0;
    const isExpanded = STATE.expandedSteps.has(step.stepNumber) || q.length > 0 || STATE.sheetStepFilter !== "all" || STATE.sheetStatusFilter !== "all";

    const subtopicsHtml = isExpanded ? step.subtopics.map((sub, sIdx) => {
      const subProbs = sortProbs(sub.problemIds.map(id => PROBLEM_INDEX.get(id)).filter(filterProb));
      if (subProbs.length === 0) return "";
      const subKey = `${step.stepNumber}-${sIdx}`;
      const subSolved = sub.problemIds.filter(id => isSolvedStatus(getProg(id).status)).length;
      const subCollapsed = STATE.expandedSubtopics.has(subKey);

      return `
        <div class="border-t border-hairline">
          <button class="w-full px-4 py-2.5 flex items-center justify-between text-xs elevated hover:opacity-90 cursor-pointer" data-toggle-sub="${subKey}">
            <span class="flex items-center gap-2 font-medium text-sec text-left">
              <i data-lucide="${subCollapsed ? "chevron-right" : "chevron-down"}" class="w-3.5 h-3.5 shrink-0"></i>
              <span>${esc(sub.name)}</span>
            </span>
            <span class="mono text-[11px] text-mut shrink-0 ml-2">${subSolved} / ${sub.problemIds.length}</span>
          </button>
          ${subCollapsed ? "" : `
            <div class="overflow-x-auto">
              <table class="w-full text-left border-collapse text-xs">
                <thead>
                  <tr class="border-b border-hairline text-[11px] text-mut">
                    <th class="py-2 pl-4 pr-2 w-8"></th>
                    <th class="py-2 px-2">Problem</th>
                    <th class="py-2 px-2 w-24">Difficulty</th>
                    <th class="py-2 px-2 w-24 hidden sm:table-cell">B / E / O</th>
                    <th class="py-2 px-2 w-40">Status</th>
                    <th class="py-2 px-2 w-28 hidden md:table-cell">Links</th>
                    <th class="py-2 px-2 w-24 hidden lg:table-cell">Solved</th>
                    <th class="py-2 pl-2 pr-4 w-20 text-right">Journal</th>
                  </tr>
                </thead>
                <tbody>
                  ${subProbs.map(prob => {
                    const p = getProg(prob.id);
                    const hasNotes = Boolean(p.journal?.approach || p.journal?.learned || p.journal?.explanation || p.journal?.mistakes);
                    const checked = STATE.selectedIds.has(prob.id);
                    return `
                      <tr class="border-b border-hairline sheet-row ${isSolvedStatus(p.status) ? "row-solved" : ""}">
                        <td class="py-2.5 pl-4 pr-2">
                          <input type="checkbox" class="bulk-cb cursor-pointer" data-id="${esc(prob.id)}" ${checked ? "checked" : ""} />
                        </td>
                        <td class="py-2.5 px-2">
                          <div class="flex items-center gap-2">
                            <button type="button" class="quick-dot ${isSolvedStatus(p.status) ? "is-solved" : p.status === "attempted" ? "is-attempted" : p.status === "needs_revision" ? "is-rev" : ""}" data-quick-toggle="${esc(prob.id)}" title="Click to toggle Solved Independently">${isSolvedStatus(p.status) ? "✓" : p.status === "attempted" ? "·" : p.status === "needs_revision" ? "!" : ""}</button>
                            <button type="button" class="cursor-pointer ${p.bookmarked ? "" : "text-mut opacity-45 hover:opacity-100"}" style="${p.bookmarked ? "color:var(--gold)" : ""}" data-bookmark="${esc(prob.id)}" title="Bookmark">★</button>
                            <button type="button" class="text-left font-medium hover:underline cursor-pointer ${isSolvedStatus(p.status) ? "text-sec" : ""}" data-open-problem="${esc(prob.id)}">${esc(prob.title)}</button>
                            ${p.timeComplexity ? `<span class="hidden xl:inline mono text-[10px] px-1.5 py-0.5 rounded elevated text-mut">${esc(p.timeComplexity)}</span>` : ""}
                          </div>
                        </td>
                        <td class="py-2.5 px-2">
                          <span class="badge badge-${prob.difficulty} capitalize">${esc(prob.difficulty)}</span>
                        </td>
                        <td class="py-2.5 px-2 hidden sm:table-cell">
                          <div class="flex items-center gap-1">
                            <button type="button" class="approach-pill ${p.brute ? "done" : ""}" data-approach="brute" data-pid="${esc(prob.id)}" title="Toggle Brute Force">B</button>
                            <button type="button" class="approach-pill ${p.better ? "done" : ""}" data-approach="better" data-pid="${esc(prob.id)}" title="Toggle Better">E</button>
                            <button type="button" class="approach-pill ${p.optimal ? "done" : ""}" data-approach="optimal" data-pid="${esc(prob.id)}" title="Toggle Optimal">O</button>
                          </div>
                        </td>
                        <td class="py-2.5 px-2">
                          <select class="status-select ${STATUS_META[p.status]?.cls || ""}" data-status-id="${esc(prob.id)}">
                            ${Object.entries(STATUS_META).map(([k, m]) => `<option value="${k}" ${p.status === k ? "selected" : ""}>${m.short}</option>`).join("")}
                          </select>
                        </td>
                        <td class="py-2.5 px-2 hidden md:table-cell">
                          <div class="flex items-center gap-2">
                            ${prob.leetcode ? `<a href="${esc(prob.leetcode)}" target="_blank" rel="noopener" class="mono text-[11px] hover:underline" style="color:var(--accent)">LC</a>` : ""}
                            ${prob.gfg ? `<a href="${esc(prob.gfg)}" target="_blank" rel="noopener" class="mono text-[11px] hover:underline" style="color:var(--green)">GFG</a>` : ""}
                            ${p.solutionLink ? `<a href="${esc(p.solutionLink)}" target="_blank" rel="noopener" class="mono text-[11px] hover:underline text-sec">Sol</a>` : ""}
                          </div>
                        </td>
                        <td class="py-2.5 px-2 hidden lg:table-cell mono text-[11px] text-mut">${p.dateSolved || "Not yet"}</td>
                        <td class="py-2.5 pl-2 pr-4 text-right">
                          <button class="btn-ghost py-1 px-2 text-[11px]" data-open-problem="${esc(prob.id)}">
                            ${hasNotes ? "Notes ✓" : "Open"}
                          </button>
                        </td>
                      </tr>
                    `;
                  }).join("")}
                </tbody>
              </table>
            </div>
          `}
        </div>
      `;
    }).join("") : "";

    return `
      <div class="surface rounded-xl overflow-hidden" style="${isExpanded ? 'border-color: var(--border-strong);' : ''}">
        <button class="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:opacity-95 cursor-pointer text-left" data-toggle-step="${step.stepNumber}">
          <div class="flex items-center gap-3 min-w-0">
            <i data-lucide="${isExpanded ? "chevron-down" : "chevron-right"}" class="w-4 h-4 text-sec shrink-0"></i>
            <span class="mono text-xs px-2 py-0.5 rounded elevated text-sec shrink-0">Step ${String(step.stepNumber).padStart(2, "0")}</span>
            <span class="text-sm font-semibold truncate">${esc(step.name)}</span>
          </div>
          <div class="flex items-center gap-3 shrink-0">
            <div class="hidden sm:block w-24 h-1.5 rounded-full overflow-hidden" style="background:var(--bg-base);">
              <div class="h-full rounded-full" style="width:${stepPct}%; background:${stepPct === 100 ? "var(--green)" : "var(--accent)"};"></div>
            </div>
            <span class="mono text-xs text-sec w-20 text-right">${stepSolved}/${step.problemIds.length} (${stepPct.toFixed(0)}%)</span>
          </div>
        </button>
        ${subtopicsHtml}
      </div>
    `;
  }).join("");

  return `
    <div class="flex flex-col gap-4">

      <div class="surface rounded-xl p-3.5 flex flex-wrap items-center gap-2.5">
        <div class="flex-1 min-w-[200px] relative">
          <input id="sheetSearchInput" type="text" value="${esc(STATE.sheetSearch)}" class="input-ctrl w-full pl-8" placeholder="Search title, topic, subtopic, or notes..." />
          <i data-lucide="search" class="w-3.5 h-3.5 text-mut absolute left-2.5 top-2.5 pointer-events-none"></i>
        </div>
        <select id="sheetStepSelect" class="input-ctrl">
          <option value="all">All 18 Steps</option>
          ${SHEET_STEPS.map(s => `<option value="${s.stepNumber}" ${STATE.sheetStepFilter === String(s.stepNumber) ? "selected" : ""}>Step ${s.stepNumber}: ${esc(s.name)}</option>`).join("")}
        </select>
        <select id="sheetDiffSelect" class="input-ctrl">
          <option value="all">All Difficulties</option>
          <option value="easy" ${STATE.sheetDiffFilter === "easy" ? "selected" : ""}>Easy</option>
          <option value="medium" ${STATE.sheetDiffFilter === "medium" ? "selected" : ""}>Medium</option>
          <option value="hard" ${STATE.sheetDiffFilter === "hard" ? "selected" : ""}>Hard</option>
        </select>
        <select id="sheetStatusSelect" class="input-ctrl">
          <option value="all">All Statuses</option>
          ${Object.entries(STATUS_META).map(([k, m]) => `<option value="${k}" ${STATE.sheetStatusFilter === k ? "selected" : ""}>${m.label}</option>`).join("")}
        </select>
        <select id="sheetSortSelect" class="input-ctrl">
          <option value="default" ${STATE.sheetSort === "default" ? "selected" : ""}>Sort: Sheet Order</option>
          <option value="difficulty" ${STATE.sheetSort === "difficulty" ? "selected" : ""}>Sort: Difficulty</option>
          <option value="status" ${STATE.sheetSort === "status" ? "selected" : ""}>Sort: Status</option>
          <option value="date" ${STATE.sheetSort === "date" ? "selected" : ""}>Sort: Recently Solved</option>
          <option value="title" ${STATE.sheetSort === "title" ? "selected" : ""}>Sort: Title A to Z</option>
        </select>
        <button id="sheetBookmarkToggle" class="btn-ghost text-xs ${STATE.sheetBookmarkOnly ? "border-amber-500/60" : ""}" style="${STATE.sheetBookmarkOnly ? "color:var(--gold)" : ""}">★ Bookmarked</button>
        <button id="expandAllBtn" class="btn-ghost text-xs">Expand All</button>
        <button id="collapseAllBtn" class="btn-ghost text-xs">Collapse All</button>
        <div class="w-full flex flex-wrap items-center gap-1.5 pt-2 mt-0.5 border-t border-hairline">
          <span class="eyebrow mr-1">Quick Filters</span>
          <button type="button" class="chip-btn ${STATE.sheetStatusFilter === "all" && STATE.sheetDiffFilter === "all" && !STATE.sheetBookmarkOnly ? "active" : ""}" data-qchip="reset">All</button>
          <button type="button" class="chip-btn ${STATE.sheetStatusFilter === "not_started" ? "active" : ""}" data-qchip="status:not_started">Unsolved</button>
          <button type="button" class="chip-btn ${STATE.sheetStatusFilter === "solved_ind" ? "active" : ""}" data-qchip="status:solved_ind">Solved</button>
          <button type="button" class="chip-btn ${STATE.sheetStatusFilter === "needs_revision" ? "active" : ""}" data-qchip="status:needs_revision">Needs Revision</button>
          <button type="button" class="chip-btn ${STATE.sheetDiffFilter === "easy" ? "active" : ""}" data-qchip="diff:easy">Easy</button>
          <button type="button" class="chip-btn ${STATE.sheetDiffFilter === "medium" ? "active" : ""}" data-qchip="diff:medium">Medium</button>
          <button type="button" class="chip-btn ${STATE.sheetDiffFilter === "hard" ? "active" : ""}" data-qchip="diff:hard">Hard</button>
          ${(STATE.sheetSearch || STATE.sheetStepFilter !== "all" || STATE.sheetDiffFilter !== "all" || STATE.sheetStatusFilter !== "all" || STATE.sheetBookmarkOnly) ? `<button type="button" class="chip-btn ml-auto" style="border-color:var(--accent); color:var(--accent);" data-qchip="resetAll">Clear All</button>` : ""}
        </div>
      </div>

      ${STATE.selectedIds.size > 0 ? `
        <div class="elevated rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="font-medium mono">${STATE.selectedIds.size} selected</span>
          <div class="flex flex-wrap items-center gap-2">
            <select id="bulkStatusSelect" class="input-ctrl text-xs">
              ${Object.entries(STATUS_META).map(([k, m]) => `<option value="${k}">${m.label}</option>`).join("")}
            </select>
            <button id="applyBulkBtn" class="btn-primary text-xs">Apply Status</button>
            <button id="clearBulkBtn" class="btn-ghost text-xs">Clear</button>
          </div>
        </div>
      ` : ""}

      <div class="flex items-center justify-between text-xs text-mut px-1">
        <span>Showing <strong class="mono text-sec">${totalMatched}</strong> of ${SHEET_PROBLEMS.length} A2Z problems</span>
        <span class="mono">${metrics.a2zSolved} / ${metrics.a2zTotal} completed (${((metrics.a2zSolved / Math.max(1, metrics.a2zTotal)) * 100).toFixed(1)}%)</span>
      </div>

      <div class="flex flex-col gap-3">
        ${stepsHtml || `<div class="surface rounded-xl p-8 text-center text-sm text-mut">No problems match your current filters.</div>`}
      </div>
    </div>
  `;
}

function renderRevisionsView() {
  const today = todayISO();
  const all = getAllProblems();
  const overdue = [], dueToday = [], upcoming = [], struggles = [], completed = [];

  for (const prob of all) {
    const p = getProg(prob.id);
    const rev = p.revision || { stage: 0, nextDate: "", history: [] };
    if (rev.nextDate) {
      if (rev.nextDate < today) overdue.push({ prob, p });
      else if (rev.nextDate === today) dueToday.push({ prob, p });
      else upcoming.push({ prob, p });
    }
    if ((p.struggleCount || 0) > 0 || p.status === "needs_revision") struggles.push({ prob, p });
    if (rev.history && rev.history.length > 0) completed.push({ prob, p });
  }
  upcoming.sort((a, b) => a.p.revision.nextDate.localeCompare(b.p.revision.nextDate));
  struggles.sort((a, b) => (b.p.struggleCount || 0) - (a.p.struggleCount || 0));

  const tabs = [
    { id: "due", label: "Due & Overdue", count: overdue.length + dueToday.length },
    { id: "upcoming", label: "Upcoming", count: upcoming.length },
    { id: "struggles", label: "Repeated Struggles", count: struggles.length },
    { id: "completed", label: "Revision History", count: completed.length }
  ];

  const list = STATE.revTab === "due" ? [...overdue, ...dueToday]
             : STATE.revTab === "upcoming" ? upcoming
             : STATE.revTab === "struggles" ? struggles
             : completed;

  return `
    <div class="flex flex-col gap-4">
      <div class="surface rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="serif text-lg font-medium tracking-[0.04em]">Spaced Repetition Queue</h2>
          <p class="text-xs text-mut mt-0.5">Active intervals: <span class="mono text-sec">${STATE.settings.revisionIntervals.join("d → ")}d</span> (configurable in Profile &amp; Data)</p>
        </div>
        <div class="flex flex-wrap gap-1.5">
          ${tabs.map(t => `
            <button class="px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${STATE.revTab === t.id ? "btn-primary" : "btn-ghost"}" data-rev-tab="${t.id}">
              ${t.label} <span class="mono opacity-80 ml-1">${t.count}</span>
            </button>
          `).join("")}
        </div>
      </div>

      <div class="flex flex-col gap-2.5">
        ${list.length === 0 ? `
          <div class="surface rounded-xl p-10 text-center">
            <div class="text-sm font-medium">Queue is clear</div>
            <p class="text-xs text-mut mt-1">Solving a problem automatically schedules your first revision for the next day, or you can schedule any problem from its Journal drawer.</p>
          </div>
        ` : list.map(({ prob, p }) => {
          const isOverdue = p.revision.nextDate && p.revision.nextDate < today;
          return `
            <div class="surface rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <button class="text-sm font-semibold hover:underline cursor-pointer text-left" data-open-problem="${esc(prob.id)}">${esc(prob.title)}</button>
                  <span class="badge badge-${prob.difficulty} capitalize">${esc(prob.difficulty)}</span>
                  ${isOverdue ? `<span class="badge badge-hard">Overdue (${p.revision.nextDate})</span>` : p.revision.nextDate ? `<span class="badge elevated text-sec mono">Due ${p.revision.nextDate}</span>` : `<span class="badge badge-easy">Mastered</span>`}
                  ${p.struggleCount ? `<span class="badge badge-medium">Struggled ×${p.struggleCount}</span>` : ""}
                </div>
                <div class="text-xs text-mut mt-1">${esc(prob.stepName || prob.platform)} · Stage #${p.revision.stage || 1} · ${(p.revision.history || []).length} past review(s)</div>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <button class="btn-ghost text-xs" data-open-problem="${esc(prob.id)}">Notes</button>
                <button class="px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer" style="background:rgba(62,207,142,0.15); color:var(--green); border:1px solid rgba(62,207,142,0.35);" data-rev-recall="${esc(prob.id)}">Recalled</button>
                <button class="px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer" style="background:rgba(242,109,109,0.14); color:var(--red); border:1px solid rgba(242,109,109,0.35);" data-rev-forgot="${esc(prob.id)}">Needed Hint</button>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    </div>
  `;
}

function renderCpView() {
  return `
    <div class="flex flex-col gap-4">
      <div class="surface rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="serif text-lg font-medium tracking-[0.04em]">Competitive Programming &amp; Custom Problems</h2>
          <p class="text-xs text-mut mt-0.5">Track Codeforces, LeetCode, CodeChef, AtCoder, CSES, and custom contest problems independently of A2Z.</p>
        </div>
        <button id="cpAddBtnInline" class="btn-primary text-xs flex items-center gap-1.5">
          <i data-lucide="plus" class="w-3.5 h-3.5"></i> Add Custom Problem
        </button>
      </div>

      ${STATE.customProblems.length === 0 ? `
        <div class="surface rounded-xl p-10 text-center">
          <div class="text-sm font-medium">No custom problems added yet</div>
          <p class="text-xs text-mut mt-1">Add Codeforces problems (with contest ID, index &amp; rating), CSES sets, AtCoder tasks, or interview problems.</p>
        </div>
      ` : `
        <div class="surface rounded-xl overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="border-b border-hairline text-[11px] text-mut">
                <th class="py-2.5 pl-4 pr-2">Problem</th>
                <th class="py-2.5 px-2">Platform</th>
                <th class="py-2.5 px-2">Contest / Rating</th>
                <th class="py-2.5 px-2">Difficulty</th>
                <th class="py-2.5 px-2">Status</th>
                <th class="py-2.5 pl-2 pr-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${STATE.customProblems.map(prob => {
                const p = getProg(prob.id);
                const cfInfo = prob.cfMeta && (prob.cfMeta.contestId || prob.cfMeta.rating)
                  ? `${prob.cfMeta.contestId || ""}${prob.cfMeta.problemIndex || ""} ${prob.cfMeta.rating ? `(${prob.cfMeta.rating})` : ""}`
                  : (prob.subTopic || "None");
                return `
                  <tr class="border-b border-hairline sheet-row ${isSolvedStatus(p.status) ? "row-solved" : ""}">
                    <td class="py-2.5 pl-4 pr-2">
                      <button class="font-medium hover:underline cursor-pointer text-left" data-open-problem="${esc(prob.id)}">${esc(prob.title)}</button>
                      <div class="text-[11px] text-mut">${esc(prob.stepName)}</div>
                    </td>
                    <td class="py-2.5 px-2"><span class="badge elevated text-sec">${esc(prob.platform)}</span></td>
                    <td class="py-2.5 px-2 mono text-sec">${esc(cfInfo)}</td>
                    <td class="py-2.5 px-2"><span class="badge badge-${prob.difficulty} capitalize">${esc(prob.difficulty)}</span></td>
                    <td class="py-2.5 px-2">
                      <select class="status-select ${STATUS_META[p.status]?.cls || ""}" data-status-id="${esc(prob.id)}">
                        ${Object.entries(STATUS_META).map(([k, m]) => `<option value="${k}" ${p.status === k ? "selected" : ""}>${m.short}</option>`).join("")}
                      </select>
                    </td>
                    <td class="py-2.5 pl-2 pr-4 text-right whitespace-nowrap">
                      ${prob.url ? `<a href="${esc(prob.url)}" target="_blank" rel="noopener" class="btn-ghost py-1 px-2 text-[11px] mr-1">Link</a>` : ""}
                      <button class="btn-ghost py-1 px-2 text-[11px] mr-1" data-open-problem="${esc(prob.id)}">Journal</button>
                      <button class="btn-ghost py-1 px-2 text-[11px]" style="color:var(--red)" data-del-cp="${esc(prob.id)}">Delete</button>
                    </td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      `}
    </div>
  `;
}

function renderAnalyticsView(metrics) {
  const mistakes = getAllProblems()
    .map(prob => ({ prob, p: getProg(prob.id) }))
    .filter(({ p }) => p.journal && p.journal.mistakes && p.journal.mistakes.trim());

  return `
    <div class="flex flex-col gap-4">
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div class="surface kpi-card rounded-xl p-4">
          <div class="text-xs text-sec">Independent Solve Rate</div>
          <div class="text-xl font-semibold mono mt-1">${metrics.solved ? Math.round((metrics.solvedInd / metrics.solved) * 100) + "%" : "N/A"}</div>
          <div class="text-[11px] text-mut mt-1 mono">${metrics.solvedInd} indep · ${metrics.solvedHints} hints</div>
        </div>
        <div class="surface kpi-card rounded-xl p-4">
          <div class="text-xs text-sec">Revision Success Rate</div>
          <div class="text-xl font-semibold mono mt-1">${metrics.revSuccessRate !== null ? metrics.revSuccessRate + "%" : "N/A"}</div>
          <div class="text-[11px] text-mut mt-1 mono">${metrics.revTotal} total recall checks</div>
        </div>
        <div class="surface kpi-card rounded-xl p-4">
          <div class="text-xs text-sec">Avg. Solving Time</div>
          <div class="text-xl font-semibold mono mt-1">${metrics.avgMinutes !== null ? metrics.avgMinutes + " min" : "N/A"}</div>
          <div class="text-[11px] text-mut mt-1">From logged problem timers</div>
        </div>
        <div class="surface kpi-card rounded-xl p-4">
          <div class="text-xs text-sec">30 Day Consistency</div>
          <div class="text-xl font-semibold mono mt-1">${metrics.consistencyScore}%</div>
          <div class="text-[11px] text-mut mt-1">Active days in last 30 days</div>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div class="surface kpi-card rounded-xl p-4">
          <div class="flex items-center justify-between mb-3">
            <h2 class="serif text-lg font-medium tracking-[0.04em]">Activity Over Time (Real Logs)</h2>
            <div class="flex gap-1">
              <button class="px-2 py-1 rounded text-[11px] cursor-pointer ${STATE.analyticsRange === "14d" ? "btn-primary" : "btn-ghost"}" data-range="14d">14 Days</button>
              <button class="px-2 py-1 rounded text-[11px] cursor-pointer ${STATE.analyticsRange === "8w" ? "btn-primary" : "btn-ghost"}" data-range="8w">8 Weeks</button>
            </div>
          </div>
          <div class="relative h-64"><canvas id="chartActivity"></canvas></div>
        </div>

        <div class="surface kpi-card rounded-xl p-4">
          <h2 class="serif text-lg font-medium tracking-[0.04em] mb-3">Difficulty &amp; Independence Split</h2>
          <div class="grid grid-cols-2 gap-3 h-64">
            <div class="relative h-full"><canvas id="chartDifficulty"></canvas></div>
            <div class="relative h-full"><canvas id="chartIndependence"></canvas></div>
          </div>
        </div>
      </div>

      <div class="surface kpi-card rounded-xl p-4">
        <h2 class="serif text-lg font-medium tracking-[0.04em] mb-3">Topic Wise Completion (%)</h2>
        <div class="relative h-80"><canvas id="chartTopics"></canvas></div>
      </div>

      <div class="surface kpi-card rounded-xl p-4">
        <h2 class="serif text-lg font-medium tracking-[0.04em] mb-2">Personal Mistake Notebook (${mistakes.length})</h2>
        ${mistakes.length === 0 ? `<p class="text-xs text-mut">Record mistakes inside any problem's Journal drawer to build your personal pre interview checklist here.</p>` : `
          <div class="flex flex-col gap-2">
            ${mistakes.map(({ prob, p }) => `
              <div class="elevated rounded-lg p-3 text-xs">
                <button class="font-semibold hover:underline cursor-pointer" data-open-problem="${esc(prob.id)}">${esc(prob.title)}</button>
                <span class="text-mut ml-2">${esc(prob.stepName)}</span>
                <p class="text-sec mt-1">${esc(p.journal.mistakes)}</p>
              </div>
            `).join("")}
          </div>
        `}
      </div>
    </div>
  `;
}

function initAnalyticsCharts(metrics) {
  destroyCharts();
  if (!window.Chart) return;
  const isLight = STATE.settings.theme === "light";
  const gridColor = isLight ? "#e3e0d8" : "#232734";
  const textColor = isLight ? "#535865" : "#98a0b3";
  const today = todayISO();

  const actCtx = document.getElementById("chartActivity");
  if (actCtx) {
    const labels = [], values = [];
    if (STATE.analyticsRange === "14d") {
      for (let i = 13; i >= 0; i--) {
        const iso = addDaysISO(today, -i);
        labels.push(iso.slice(5));
        values.push(STATE.dailyActivity[iso] || 0);
      }
    } else {
      for (let w = 7; w >= 0; w--) {
        let sum = 0;
        for (let d = 0; d < 7; d++) sum += STATE.dailyActivity[addDaysISO(today, -(w * 7 + d))] || 0;
        labels.push(`W${w}`);
        values.push(sum);
      }
    }
    activeCharts.push(new Chart(actCtx, {
      type: "bar",
      data: { labels, datasets: [{ label: "Solves & Revisions", data: values, backgroundColor: "#73202e", borderRadius: 4 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false }, ticks: { color: textColor, font: { size: 11 } } },
          y: { beginAtZero: true, grid: { color: gridColor }, ticks: { stepSize: 1, color: textColor, font: { size: 11 } } }
        }
      }
    }));
  }

  const diffCtx = document.getElementById("chartDifficulty");
  if (diffCtx) {
    const hasAny = metrics.solved > 0;
    activeCharts.push(new Chart(diffCtx, {
      type: "doughnut",
      data: {
        labels: hasAny ? ["Easy", "Medium", "Hard"] : ["No Solves Yet"],
        datasets: [{
          data: hasAny ? [metrics.diff.easy.s, metrics.diff.medium.s, metrics.diff.hard.s] : [1],
          backgroundColor: hasAny ? ["#2c6649", "#9e6b21", "#73202e"] : [gridColor],
          borderWidth: 0
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: "68%",
        plugins: { legend: { position: "bottom", labels: { color: textColor, boxWidth: 10, font: { size: 11 } } } }
      }
    }));
  }

  const indCtx = document.getElementById("chartIndependence");
  if (indCtx) {
    const hasAny = metrics.solved > 0;
    activeCharts.push(new Chart(indCtx, {
      type: "doughnut",
      data: {
        labels: hasAny ? ["Independent", "With Hints"] : ["No Solves Yet"],
        datasets: [{
          data: hasAny ? [metrics.solvedInd, metrics.solvedHints] : [1],
          backgroundColor: hasAny ? ["#2c6649", "#9a7438"] : [gridColor],
          borderWidth: 0
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: "68%",
        plugins: { legend: { position: "bottom", labels: { color: textColor, boxWidth: 10, font: { size: 11 } } } }
      }
    }));
  }

  const topCtx = document.getElementById("chartTopics");
  if (topCtx) {
    activeCharts.push(new Chart(topCtx, {
      type: "bar",
      data: {
        labels: metrics.topicStats.map(t => `${t.stepNumber}. ${t.name.slice(0, 22)}`),
        datasets: [{
          label: "% Completed",
          data: metrics.topicStats.map(t => Number(t.pct.toFixed(1))),
          backgroundColor: "#73202e",
          borderRadius: 3
        }]
      },
      options: {
        indexAxis: "y", responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { min: 0, max: 100, grid: { color: gridColor }, ticks: { color: textColor, font: { size: 11 } } },
          y: { grid: { display: false }, ticks: { color: textColor, font: { size: 10 } } }
        }
      }
    }));
  }
}

function renderSettingsView() {
  const s = STATE.settings;
  return `
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <form id="settingsForm" class="surface rounded-xl p-5 flex flex-col gap-3.5 text-xs">
        <div>
          <h2 class="serif text-lg font-medium tracking-[0.04em]">Profile &amp; Study Preferences</h2>
          <p class="text-mut mt-0.5">Personalize targets, spaced repetition intervals, and workspace defaults.</p>
        </div>
        <div>
          <label class="block text-sec mb-1">Display Name</label>
          <input id="setDisplayName" type="text" value="${esc(s.displayName)}" class="input-ctrl w-full" />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-sec mb-1">Daily Question Target</label>
            <input id="setDailyTarget" type="number" min="1" max="50" value="${s.dailyTarget}" class="input-ctrl w-full mono" />
          </div>
          <div>
            <label class="block text-sec mb-1">Weekly Question Target</label>
            <input id="setWeeklyTarget" type="number" min="1" max="300" value="${s.weeklyTarget}" class="input-ctrl w-full mono" />
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-sec mb-1">Target Completion Date</label>
            <input id="setTargetDate" type="date" value="${esc(s.targetDate)}" class="input-ctrl w-full mono" />
          </div>
          <div>
            <label class="block text-sec mb-1">Preferred Theme</label>
            <select id="setTheme" class="input-ctrl w-full">
              <option value="dark" ${s.theme === "dark" ? "selected" : ""}>Noir Espresso Dark</option>
              <option value="light" ${s.theme === "light" ? "selected" : ""}>Carmina Ivory Atelier (Default)</option>
            </select>
          </div>
        </div>
        <div>
          <label class="block text-sec mb-1">Spaced Repetition Intervals (comma separated days)</label>
          <input id="setIntervals" type="text" value="${esc(s.revisionIntervals.join(", "))}" class="input-ctrl w-full mono" />
        </div>
        <div>
          <label class="block text-sec mb-1">Preferred Platforms (comma separated)</label>
          <input id="setPlatforms" type="text" value="${esc(s.platforms.join(", "))}" class="input-ctrl w-full" />
        </div>
        <div class="pt-1">
          <button type="submit" class="btn-primary">Save Preferences</button>
        </div>
      </form>

      <div class="flex flex-col gap-4">
        <div class="surface rounded-xl p-5 flex flex-col gap-3 text-xs">
          <div>
            <h2 class="serif text-lg font-medium tracking-[0.04em]">Data Storage, Backups &amp; Imports</h2>
            <p class="text-mut mt-0.5">Active engine: <strong class="mono text-sec">${storageMode}</strong>. Your progress is stored locally and completely separate from the Striver A2Z dataset.</p>
          </div>
          <div class="grid grid-cols-2 gap-2.5">
            <button id="exportJsonBtn" class="btn-ghost flex items-center justify-center gap-1.5"><i data-lucide="download" class="w-3.5 h-3.5"></i> Export JSON Backup</button>
            <button id="exportCsvBtn" class="btn-ghost flex items-center justify-center gap-1.5"><i data-lucide="file-spreadsheet" class="w-3.5 h-3.5"></i> Export CSV</button>
          </div>
          <div class="elevated rounded-lg p-3">
            <label class="block font-medium text-sec mb-1.5">Restore Progress from JSON Backup</label>
            <input id="importJsonInput" type="file" accept=".json" class="text-xs w-full" />
          </div>
          <div class="elevated rounded-lg p-3">
            <label class="block font-medium text-sec mb-1.5">Import Custom / Codolio Sheet (JSON or CSV)</label>
            <p class="text-[11px] text-mut mb-1.5">Accepts JSON array of {title, url, platform, difficulty, topic} or CSV with headers.</p>
            <input id="importSheetInput" type="file" accept=".json,.csv" class="text-xs w-full" />
          </div>
          <div class="pt-2 border-t border-hairline flex items-center justify-between">
            <span class="text-mut">Reset all personal progress</span>
            <button id="resetAllBtn" class="btn-ghost text-xs" style="color:var(--red); border-color:rgba(242,109,109,0.35);">Reset Progress</button>
          </div>
        </div>

        <div class="surface rounded-xl p-4 text-[11px] text-mut leading-relaxed">
          <strong class="text-sec">Attribution:</strong> The 455 question Striver A2Z DSA Sheet structure and links are adapted from the public repository <code>sujalshekhar/StriverSDEsheetTracker</code>. All tracking, spaced repetition, CP management, journal, and analytics modules are built independently for DSA HQ.
        </div>
      </div>
    </div>
  `;
}

function openProblemModal(id) {
  const prob = PROBLEM_INDEX.get(id);
  if (!prob) return;
  STATE.activeModalProblemId = id;
  const modal = document.getElementById("problemModal");
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  renderProblemDrawer();
}

function closeProblemModal() {
  STATE.activeModalProblemId = null;
  STATE.modalFocusMode = false;
  const modal = document.getElementById("problemModal");
  modal.classList.add("hidden");
  modal.classList.remove("flex");
}

function renderProblemDrawer() {
  const id = STATE.activeModalProblemId;
  if (!id) return;
  const prob = PROBLEM_INDEX.get(id);
  const p = ensureProg(id);
  const drawer = document.getElementById("problemDrawer");
  drawer.className = STATE.modalFocusMode
    ? "w-full h-full surface flex flex-col overflow-hidden drawer-enter"
    : "w-full max-w-2xl h-full surface border-l border-hairline flex flex-col overflow-hidden drawer-enter";

  drawer.innerHTML = `
    <div class="px-5 py-3.5 border-b border-hairline flex items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="badge badge-${prob.difficulty} capitalize">${esc(prob.difficulty)}</span>
          <span class="mono text-[11px] text-mut">${esc(prob.stepName)}</span>
        </div>
        <h2 class="text-base font-semibold mt-1 truncate">${esc(prob.title)}</h2>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button id="modalPrevBtn" class="btn-ghost p-1.5" title="Previous Problem"><i data-lucide="chevron-left" class="w-3.5 h-3.5"></i></button>
        <button id="modalNextBtn" class="btn-ghost p-1.5" title="Next Problem"><i data-lucide="chevron-right" class="w-3.5 h-3.5"></i></button>
        <button id="modalCopyBtn" class="btn-ghost p-1.5" title="Copy Markdown Summary"><i data-lucide="copy" class="w-3.5 h-3.5"></i></button>
        <button id="modalPomoBtn" class="btn-ghost text-xs mono flex items-center gap-1" title="Start/Pause Pomodoro"><span id="modalPomoDisplay">${String(Math.floor(pomoSeconds/60)).padStart(2,"0")}:${String(pomoSeconds%60).padStart(2,"0")}</span></button>
        <button id="toggleFocusModeBtn" class="btn-ghost text-xs">${STATE.modalFocusMode ? "Exit Focus" : "Focus Mode"}</button>
        <button id="closeModalBtn" class="btn-ghost p-1.5"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
    </div>

    <div class="flex-1 overflow-y-auto p-5 flex flex-col gap-4 text-xs">

      <div class="elevated rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <select id="modalStatusSelect" class="status-select ${STATUS_META[p.status]?.cls || ""}">
            ${Object.entries(STATUS_META).map(([k, m]) => `<option value="${k}" ${p.status === k ? "selected" : ""}>${m.label}</option>`).join("")}
          </select>
          <button id="modalBookmarkBtn" class="btn-ghost py-1 px-2 text-xs" style="${p.bookmarked ? "color:var(--gold)" : ""}">
            ${p.bookmarked ? "★ Bookmarked" : "☆ Bookmark"}
          </button>
          <button id="modalScheduleRevBtn" class="btn-ghost py-1 px-2 text-xs">
            ${p.revision.nextDate ? `Rev: ${p.revision.nextDate}` : "+ Schedule Revision"}
          </button>
        </div>
        <div class="flex items-center gap-2">
          ${prob.leetcode ? `<a href="${esc(prob.leetcode)}" target="_blank" rel="noopener" class="btn-ghost py-1 px-2 text-xs" style="color:var(--accent)">LeetCode ↗</a>` : ""}
          ${prob.gfg ? `<a href="${esc(prob.gfg)}" target="_blank" rel="noopener" class="btn-ghost py-1 px-2 text-xs" style="color:var(--green)">GFG ↗</a>` : ""}
          ${!prob.leetcode && !prob.gfg && prob.url ? `<a href="${esc(prob.url)}" target="_blank" rel="noopener" class="btn-ghost py-1 px-2 text-xs" style="color:var(--accent)">Open Problem ↗</a>` : ""}
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div class="elevated rounded-lg p-3 flex items-center justify-between">
          <span class="text-sec">Approaches</span>
          <div class="flex gap-2">
            <label class="flex items-center gap-1 cursor-pointer"><input type="checkbox" id="mBrute" ${p.brute ? "checked" : ""} /> B</label>
            <label class="flex items-center gap-1 cursor-pointer"><input type="checkbox" id="mBetter" ${p.better ? "checked" : ""} /> E</label>
            <label class="flex items-center gap-1 cursor-pointer"><input type="checkbox" id="mOptimal" ${p.optimal ? "checked" : ""} /> O</label>
          </div>
        </div>
        <div>
          <label class="block text-mut mb-1">Time Complexity</label>
          <input id="mTimeComp" type="text" value="${esc(p.timeComplexity)}" class="input-ctrl w-full mono" placeholder="O(n log n)" />
        </div>
        <div>
          <label class="block text-mut mb-1">Space Complexity</label>
          <input id="mSpaceComp" type="text" value="${esc(p.spaceComplexity)}" class="input-ctrl w-full mono" placeholder="O(n)" />
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div class="sm:col-span-2">
          <label class="block text-mut mb-1">Solution Link (GitHub / Submission URL)</label>
          <input id="mSolLink" type="url" value="${esc(p.solutionLink)}" class="input-ctrl w-full" placeholder="https://github.com/..." />
        </div>
        <div>
          <label class="block text-mut mb-1">Solve Time (min)</label>
          <input id="mSolveMin" type="number" min="0" value="${p.solveMinutes || 0}" class="input-ctrl w-full mono" />
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block text-sec font-medium mb-1">My Approach</label>
          <textarea id="jApproach" rows="3" class="input-ctrl w-full">${esc(p.journal.approach)}</textarea>
        </div>
        <div>
          <label class="block text-sec font-medium mb-1">Optimal Approach</label>
          <textarea id="jOptimal" rows="3" class="input-ctrl w-full">${esc(p.journal.optimalApproach)}</textarea>
        </div>
        <div>
          <label class="block text-sec font-medium mb-1">Where I Got Stuck</label>
          <textarea id="jStuck" rows="2" class="input-ctrl w-full">${esc(p.journal.stuck)}</textarea>
        </div>
        <div>
          <label class="block text-sec font-medium mb-1">Mistakes I Made</label>
          <textarea id="jMistakes" rows="2" class="input-ctrl w-full">${esc(p.journal.mistakes)}</textarea>
        </div>
        <div>
          <label class="block text-sec font-medium mb-1">What I Learned</label>
          <textarea id="jLearned" rows="2" class="input-ctrl w-full">${esc(p.journal.learned)}</textarea>
        </div>
        <div>
          <label class="block text-sec font-medium mb-1">Important Observations</label>
          <textarea id="jObs" rows="2" class="input-ctrl w-full">${esc(p.journal.observations)}</textarea>
        </div>
      </div>

      <div>
        <div class="flex items-center justify-between mb-1.5">
          <label class="text-sec font-medium">Solution Explanation (Markdown)</label>
          <div class="flex gap-1">
            <button type="button" id="mdTabEdit" class="px-2 py-0.5 rounded text-[11px] cursor-pointer ${STATE.modalNotesTab === "edit" ? "btn-primary" : "btn-ghost"}">Write</button>
            <button type="button" id="mdTabPreview" class="px-2 py-0.5 rounded text-[11px] cursor-pointer ${STATE.modalNotesTab === "preview" ? "btn-primary" : "btn-ghost"}">Preview</button>
          </div>
        </div>
        ${STATE.modalNotesTab === "edit"
          ? `<textarea id="jExplanation" rows="6" class="input-ctrl w-full mono" placeholder="## Intuition\nWrite clean notes or code snippets in Markdown...">${esc(p.journal.explanation)}</textarea>`
          : `<div class="elevated rounded-lg p-3.5 md-preview min-h-[120px]">${renderSimpleMarkdown(p.journal.explanation)}</div>`
        }
      </div>

      ${p.revision.history && p.revision.history.length ? `
        <div class="elevated rounded-lg p-3">
          <div class="text-sec font-medium mb-1.5">Revision History</div>
          <div class="flex flex-wrap gap-1.5">
            ${p.revision.history.map(h => `<span class="badge ${h.recalled ? "badge-easy" : "badge-hard"} mono">${h.date} · S${h.stage} ${h.recalled ? "✓" : "✗"}</span>`).join("")}
          </div>
        </div>
      ` : ""}
    </div>

    <div class="px-5 py-3 border-t border-hairline flex items-center justify-between">
      <div class="flex items-center gap-3">
        <span class="mono text-[11px] text-mut">Solved date: ${p.dateSolved || "Not yet"}</span>
        <span id="autosaveStatus" class="mono text-[10.5px] opacity-0 transition-opacity" style="color:var(--green)">Autosaved</span>
      </div>
      <button id="saveModalBtn" class="btn-primary text-xs">Save Journal</button>
    </div>
  `;

  if (window.lucide) lucide.createIcons();

  document.getElementById("closeModalBtn").onclick = closeProblemModal;
  document.getElementById("modalPomoBtn").onclick = togglePomo;
  document.getElementById("toggleFocusModeBtn").onclick = () => { STATE.modalFocusMode = !STATE.modalFocusMode; renderProblemDrawer(); };
  document.getElementById("modalStatusSelect").onchange = (e) => { updateProblemStatus(id, e.target.value, false); renderProblemDrawer(); };
  document.getElementById("modalBookmarkBtn").onclick = () => { p.bookmarked = !p.bookmarked; persistState(); renderProblemDrawer(); renderAll(); };
  document.getElementById("modalScheduleRevBtn").onclick = () => { scheduleRevision(id, Math.max(1, p.revision.stage || 1)); renderProblemDrawer(); };

  const saveJournalFields = () => {
    p.brute = document.getElementById("mBrute").checked;
    p.better = document.getElementById("mBetter").checked;
    p.optimal = document.getElementById("mOptimal").checked;
    p.timeComplexity = document.getElementById("mTimeComp").value.trim();
    p.spaceComplexity = document.getElementById("mSpaceComp").value.trim();
    p.solutionLink = document.getElementById("mSolLink").value.trim();
    p.solveMinutes = Math.max(0, parseInt(document.getElementById("mSolveMin").value, 10) || 0);
    p.journal.approach = document.getElementById("jApproach").value;
    p.journal.optimalApproach = document.getElementById("jOptimal").value;
    p.journal.stuck = document.getElementById("jStuck").value;
    p.journal.mistakes = document.getElementById("jMistakes").value;
    p.journal.learned = document.getElementById("jLearned").value;
    p.journal.observations = document.getElementById("jObs").value;
    const expEl = document.getElementById("jExplanation");
    if (expEl) p.journal.explanation = expEl.value;
    persistState();
  };

  const allList = getAllProblems();
  const curIdx = allList.findIndex(x => x.id === id);
  const prevBtn = document.getElementById("modalPrevBtn");
  const nextBtn = document.getElementById("modalNextBtn");
  if (prevBtn) prevBtn.onclick = () => { saveJournalFields(); if (curIdx > 0) openProblemModal(allList[curIdx - 1].id); };
  if (nextBtn) nextBtn.onclick = () => { saveJournalFields(); if (curIdx >= 0 && curIdx < allList.length - 1) openProblemModal(allList[curIdx + 1].id); };

  let autoTimer = null;
  const triggerAutosave = () => {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      saveJournalFields();
      const st = document.getElementById("autosaveStatus");
      if (st) { st.style.opacity = "1"; setTimeout(() => { st.style.opacity = "0"; }, 1400); }
    }, 550);
  };
  ["mBrute","mBetter","mOptimal","mTimeComp","mSpaceComp","mSolLink","mSolveMin","jApproach","jOptimal","jStuck","jMistakes","jLearned","jObs","jExplanation"].forEach(fid => {
    const el = document.getElementById(fid);
    if (el) el.addEventListener(el.type === "checkbox" ? "change" : "input", triggerAutosave);
  });

  document.getElementById("mdTabEdit").onclick = () => { saveJournalFields(); STATE.modalNotesTab = "edit"; renderProblemDrawer(); };
  document.getElementById("mdTabPreview").onclick = () => { saveJournalFields(); STATE.modalNotesTab = "preview"; renderProblemDrawer(); };
  document.getElementById("modalCopyBtn").onclick = () => { saveJournalFields(); copyProblemSummary(id); };
  document.getElementById("saveModalBtn").onclick = () => { saveJournalFields(); showToast("Journal saved."); renderAll(); };
}

function renderAll() {
  const metrics = computeMetrics();

  document.getElementById("navSheetBadge").textContent = `${metrics.a2zSolved}/${metrics.a2zTotal}`;
  document.getElementById("navCpBadge").textContent = String(STATE.customProblems.length);
  const revBadge = document.getElementById("navRevBadge");
  if (metrics.dueTotal > 0) {
    revBadge.textContent = String(metrics.dueTotal);
    revBadge.classList.remove("hidden");
  } else {
    revBadge.classList.add("hidden");
  }

  const dailyPct = Math.min(100, Math.round((metrics.solvedToday / Math.max(1, STATE.settings.dailyTarget)) * 100));
  document.getElementById("sidebarGoalText").textContent = `${metrics.solvedToday} / ${STATE.settings.dailyTarget}`;
  document.getElementById("sidebarGoalBar").style.width = `${dailyPct}%`;
  document.getElementById("sidebarStreak").textContent = `Streak: ${metrics.currentStreak}d`;
  document.getElementById("sidebarStorageStatus").textContent = storageMode;

  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.view === STATE.view);
  });

  const titles = {
    dashboard: ["Dashboard", `Welcome back, ${STATE.settings.displayName}`],
    sheet: ["Striver A2Z DSA Sheet", "18 Steps · 61 Subtopics · 455 Problems"],
    revisions: ["Smart Revision Queue", "Spaced repetition recall & reinforcement"],
    cp: ["Competitive Programming", "Codeforces, LeetCode, CodeChef, AtCoder, CSES & Custom"],
    analytics: ["Personal Analytics", "Computed strictly from your recorded activity"],
    settings: ["Profile, Settings & Data", "Local first storage, JSON/CSV backups & imports"]
  };
  document.getElementById("topbarTitle").textContent = titles[STATE.view][0];
  document.getElementById("topbarSubtitle").textContent = titles[STATE.view][1];

  const main = document.getElementById("mainContent");
  destroyCharts();
  main.classList.remove("view-enter"); void main.offsetWidth; main.classList.add("view-enter");
  if (STATE.view === "dashboard") main.innerHTML = renderDashboard(metrics);
  else if (STATE.view === "sheet") main.innerHTML = renderSheetView(metrics);
  else if (STATE.view === "revisions") main.innerHTML = renderRevisionsView();
  else if (STATE.view === "cp") main.innerHTML = renderCpView();
  else if (STATE.view === "analytics") {
    main.innerHTML = renderAnalyticsView(metrics);
    initAnalyticsCharts(metrics);
  }
  else if (STATE.view === "settings") main.innerHTML = renderSettingsView();

  bindDynamicEvents();
  if (window.lucide) lucide.createIcons();
  if (STATE.view === "dashboard") animateKpiCounters();
}

function bindDynamicEvents() {
  const main = document.getElementById("mainContent");

  main.querySelectorAll("[data-jump-step]").forEach(el => {
    el.onclick = () => {
      const sNum = Number(el.dataset.jumpStep);
      STATE.sheetStepFilter = String(sNum);
      STATE.expandedSteps.add(sNum);
      STATE.view = "sheet";
      renderAll();
    };
  });

  const dashRev = document.getElementById("dashRevCard");
  if (dashRev) dashRev.onclick = () => { STATE.view = "revisions"; renderAll(); };
  const dashSheet = document.getElementById("dashOpenSheetBtn");
  if (dashSheet) dashSheet.onclick = () => { STATE.view = "sheet"; renderAll(); };

  const dashShuf = document.getElementById("dashShuffleBtn");
  if (dashShuf) dashShuf.onclick = pickRandomUnsolved;

  const goalDec = document.getElementById("goalDecBtn");
  if (goalDec) goalDec.onclick = () => {
    STATE.settings.dailyTarget = Math.max(1, STATE.settings.dailyTarget - 1);
    persistState(); renderAll();
  };
  
  main.querySelectorAll("[data-set-goal]").forEach(btn => {
    btn.onclick = () => {
      STATE.settings.dailyTarget = Number(btn.dataset.setGoal);
      persistState();
      renderAll();
      showToast(`Daily goal set to ${STATE.settings.dailyTarget} problems.`);
    };
  });
  const doNextRev = document.getElementById("doNextReviseBtn");
  if (doNextRev) doNextRev.onclick = () => { STATE.view = "revisions"; renderAll(); };
  const doNextRand = document.getElementById("doNextRandomBtn");
  if (doNextRand) doNextRand.onclick = pickRandomUnsolved;
  const saveNoteBtn = document.getElementById("saveDailyNoteBtn");
  const noteInput = document.getElementById("dailyNoteInput");
  if (saveNoteBtn && noteInput) {
    saveNoteBtn.onclick = () => {
      STATE.dailyJournal[todayISO()] = noteInput.value;
      persistState();
      showToast("Daily note saved.");
    };
  }

  const goalInc = document.getElementById("goalIncBtn");
  if (goalInc) goalInc.onclick = () => {
    STATE.settings.dailyTarget = Math.min(50, STATE.settings.dailyTarget + 1);
    persistState(); renderAll();
  };

  main.querySelectorAll("[data-filter-status]").forEach(el => {
    el.onclick = () => {
      STATE.sheetStatusFilter = el.dataset.filterStatus;
      STATE.sheetStepFilter = "all";
      STATE.sheetDiffFilter = "all";
      STATE.view = "sheet";
      renderAll();
    };
  });
  main.querySelectorAll("[data-filter-diff]").forEach(el => {
    el.onclick = () => {
      STATE.sheetDiffFilter = el.dataset.filterDiff;
      STATE.sheetStepFilter = "all";
      STATE.sheetStatusFilter = "all";
      STATE.view = "sheet";
      renderAll();
    };
  });
  main.querySelectorAll("[data-heat-date]").forEach(el => {
    el.onclick = () => {
      const d = el.dataset.heatDate;
      STATE.selectedHeatDate = (STATE.selectedHeatDate === d) ? "" : d;
      renderAll();
    };
  });
  const clrHeat = document.getElementById("clearHeatDateBtn");
  if (clrHeat) clrHeat.onclick = () => { STATE.selectedHeatDate = ""; renderAll(); };

  main.querySelectorAll("[data-quick-solve]").forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.quickSolve;
      const prev = getProg(id).status;
      updateProblemStatus(id, "solved_ind");
      showToast("Marked Solved Independently", () => updateProblemStatus(id, prev));
    };
  });
  main.querySelectorAll("[data-quick-toggle]").forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.quickToggle;
      const prev = getProg(id).status;
      const next = isSolvedStatus(prev) ? "not_started" : "solved_ind";
      updateProblemStatus(id, next);
      showToast(next === "solved_ind" ? "Marked Solved Independently" : "Marked Not Started", () => updateProblemStatus(id, prev));
    };
  });
  main.querySelectorAll("[data-approach]").forEach(btn => {
    btn.onclick = () => {
      const p = ensureProg(btn.dataset.pid);
      const field = btn.dataset.approach;
      p[field] = !p[field];
      persistState();
      renderAll();
    };
  });

  const saveDJ = document.getElementById("saveDailyJournalBtn");
  if (saveDJ) saveDJ.onclick = () => {
    const val = document.getElementById("dailyJournalInput").value;
    STATE.dailyJournal[todayISO()] = val;
    persistState();
    showToast("Daily learning log saved.");
  };

  const sInput = document.getElementById("sheetSearchInput");
  if (sInput) {
    sInput.oninput = (e) => {
      STATE.sheetSearch = e.target.value;
      const pos = e.target.selectionStart;
      renderAll();
      const el = document.getElementById("sheetSearchInput");
      if (el) { el.focus(); el.setSelectionRange(pos, pos); }
    };
  }
  const bindSel = (id, prop) => {
    const el = document.getElementById(id);
    if (el) el.onchange = (e) => { STATE[prop] = e.target.value; renderAll(); };
  };
  bindSel("sheetStepSelect", "sheetStepFilter");
  bindSel("sheetDiffSelect", "sheetDiffFilter");
  bindSel("sheetStatusSelect", "sheetStatusFilter");
  bindSel("sheetSortSelect", "sheetSort");

  const bmTog = document.getElementById("sheetBookmarkToggle");
  if (bmTog) bmTog.onclick = () => { STATE.sheetBookmarkOnly = !STATE.sheetBookmarkOnly; renderAll(); };
  const expAll = document.getElementById("expandAllBtn");
  if (expAll) expAll.onclick = () => { SHEET_STEPS.forEach(s => STATE.expandedSteps.add(s.stepNumber)); STATE.expandedSubtopics.clear(); renderAll(); };
  const colAll = document.getElementById("collapseAllBtn");
  if (colAll) colAll.onclick = () => { STATE.expandedSteps.clear(); renderAll(); };
  main.querySelectorAll("[data-qchip]").forEach(btn => {
    btn.onclick = () => {
      const val = btn.dataset.qchip;
      if (val === "reset") {
        STATE.sheetStatusFilter = "all";
        STATE.sheetDiffFilter = "all";
        STATE.sheetBookmarkOnly = false;
      } else if (val === "resetAll") {
        STATE.sheetSearch = "";
        STATE.sheetStepFilter = "all";
        STATE.sheetDiffFilter = "all";
        STATE.sheetStatusFilter = "all";
        STATE.sheetBookmarkOnly = false;
      } else if (val.startsWith("status:")) {
        const target = val.slice(7);
        STATE.sheetStatusFilter = STATE.sheetStatusFilter === target ? "all" : target;
      } else if (val.startsWith("diff:")) {
        const target = val.slice(5);
        STATE.sheetDiffFilter = STATE.sheetDiffFilter === target ? "all" : target;
      }
      renderAll();
    };
  });

  main.querySelectorAll("[data-toggle-step]").forEach(btn => {
    btn.onclick = () => {
      const n = Number(btn.dataset.toggleStep);
      if (STATE.expandedSteps.has(n)) STATE.expandedSteps.delete(n);
      else STATE.expandedSteps.add(n);
      renderAll();
    };
  });
  main.querySelectorAll("[data-toggle-sub]").forEach(btn => {
    btn.onclick = () => {
      const k = btn.dataset.toggleSub;
      if (STATE.expandedSubtopics.has(k)) STATE.expandedSubtopics.delete(k);
      else STATE.expandedSubtopics.add(k);
      renderAll();
    };
  });
  main.querySelectorAll("[data-status-id]").forEach(sel => {
    sel.onchange = (e) => updateProblemStatus(sel.dataset.statusId, e.target.value);
  });
  main.querySelectorAll("[data-bookmark]").forEach(btn => {
    btn.onclick = () => {
      const p = ensureProg(btn.dataset.bookmark);
      p.bookmarked = !p.bookmarked;
      persistState();
      renderAll();
    };
  });
  main.querySelectorAll("[data-open-problem]").forEach(btn => {
    btn.onclick = () => openProblemModal(btn.dataset.openProblem);
  });
  main.querySelectorAll(".bulk-cb").forEach(cb => {
    cb.onchange = () => {
      if (cb.checked) STATE.selectedIds.add(cb.dataset.id);
      else STATE.selectedIds.delete(cb.dataset.id);
      renderAll();
    };
  });
  const applyBulk = document.getElementById("applyBulkBtn");
  if (applyBulk) applyBulk.onclick = () => {
    const st = document.getElementById("bulkStatusSelect").value;
    STATE.selectedIds.forEach(id => updateProblemStatus(id, st, true));
    const cnt = STATE.selectedIds.size;
    STATE.selectedIds.clear();
    showToast(`Updated ${cnt} problem(s).`);
    renderAll();
  };
  const clearBulk = document.getElementById("clearBulkBtn");
  if (clearBulk) clearBulk.onclick = () => { STATE.selectedIds.clear(); renderAll(); };

  main.querySelectorAll("[data-rev-tab]").forEach(btn => {
    btn.onclick = () => { STATE.revTab = btn.dataset.revTab; renderAll(); };
  });
  main.querySelectorAll("[data-rev-recall]").forEach(btn => {
    btn.onclick = () => completeRevisionCheck(btn.dataset.revRecall, true);
  });
  main.querySelectorAll("[data-rev-forgot]").forEach(btn => {
    btn.onclick = () => completeRevisionCheck(btn.dataset.revForgot, false);
  });

  const cpAdd = document.getElementById("cpAddBtnInline");
  if (cpAdd) cpAdd.onclick = openAddCpModal;
  main.querySelectorAll("[data-del-cp]").forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.delCp;
      openConfirm("Delete Custom Problem", "Remove this custom problem and its notes from your tracker?", () => {
        STATE.customProblems = STATE.customProblems.filter(p => p.id !== id);
        PROBLEM_INDEX.delete(id);
        delete STATE.progress[id];
        persistState();
        showToast("Custom problem removed.");
        renderAll();
      });
    };
  });

  main.querySelectorAll("[data-range]").forEach(btn => {
    btn.onclick = () => { STATE.analyticsRange = btn.dataset.range; renderAll(); };
  });

  const setForm = document.getElementById("settingsForm");
  if (setForm) {
    setForm.onsubmit = (e) => {
      e.preventDefault();
      STATE.settings.displayName = document.getElementById("setDisplayName").value.trim() || "Ujjwal";
      STATE.settings.dailyTarget = Math.max(1, parseInt(document.getElementById("setDailyTarget").value, 10) || 3);
      STATE.settings.weeklyTarget = Math.max(1, parseInt(document.getElementById("setWeeklyTarget").value, 10) || 18);
      STATE.settings.targetDate = document.getElementById("setTargetDate").value;
      STATE.settings.theme = document.getElementById("setTheme").value;
      const ivs = document.getElementById("setIntervals").value.split(",").map(x => parseInt(x.trim(), 10)).filter(n => n > 0);
      if (ivs.length) STATE.settings.revisionIntervals = ivs;
      STATE.settings.platforms = document.getElementById("setPlatforms").value.split(",").map(x => x.trim()).filter(Boolean);
      applyTheme();
      persistState();
      showToast("Preferences saved.");
      renderAll();
    };
  }

  const expJson = document.getElementById("exportJsonBtn");
  if (expJson) expJson.onclick = exportBackupJSON;
  const expCsv = document.getElementById("exportCsvBtn");
  if (expCsv) expCsv.onclick = exportProgressCSV;

  const impJson = document.getElementById("importJsonInput");
  if (impJson) impJson.onchange = handleImportBackupJSON;
  const impSheet = document.getElementById("importSheetInput");
  if (impSheet) impSheet.onchange = handleImportCustomSheet;

  const resetBtn = document.getElementById("resetAllBtn");
  if (resetBtn) resetBtn.onclick = () => {
    openConfirm("Reset All Personal Progress", "This clears all solved statuses, notes, streaks, and revision schedules. Export a JSON backup first if you want to keep a copy.", () => {
      STATE.progress = {};
      STATE.dailyActivity = {};
      STATE.dailyJournal = {};
      persistState();
      showToast("Progress reset.");
      renderAll();
    });
  };
}

function downloadBlob(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function exportBackupJSON() {
  const payload = {
    app: "DSA HQ",
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: STATE.settings,
    progress: STATE.progress,
    customProblems: STATE.customProblems,
    dailyActivity: STATE.dailyActivity,
    dailyJournal: STATE.dailyJournal
  };
  downloadBlob(JSON.stringify(payload, null, 2), `dsa-hq-backup-${todayISO()}.json`, "application/json");
  showToast("JSON backup downloaded.");
}

function exportProgressCSV() {
  const escCsv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["ID", "Source", "Topic", "Subtopic", "Title", "Difficulty", "Status", "DateSolved", "TimeComp", "SpaceComp", "URL", "Notes"]];
  for (const prob of getAllProblems()) {
    const p = getProg(prob.id);
    rows.push([
      prob.id, prob.source, prob.stepName, prob.subTopic, prob.title, prob.difficulty,
      p.status, p.dateSolved, p.timeComplexity, p.spaceComplexity, prob.url, p.journal?.learned || ""
    ]);
  }
  const csv = rows.map(r => r.map(escCsv).join(",")).join("\n");
  downloadBlob(csv, `dsa-hq-progress-${todayISO()}.csv`, "text/csv");
  showToast("CSV exported.");
}

function handleImportBackupJSON(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || typeof data.progress !== "object") throw new Error("Invalid backup structure");
      STATE.progress = data.progress;
      if (Array.isArray(data.customProblems)) {
        STATE.customProblems = data.customProblems;
        data.customProblems.forEach(p => PROBLEM_INDEX.set(p.id, p));
      }
      if (data.settings) STATE.settings = { ...DEFAULT_SETTINGS, ...data.settings };
      if (data.dailyActivity) STATE.dailyActivity = data.dailyActivity;
      if (data.dailyJournal) STATE.dailyJournal = data.dailyJournal;
      applyTheme();
      persistState();
      showToast("Backup restored successfully.");
      renderAll();
    } catch (err) {
      showToast("Import failed: " + err.message);
    }
  };
  reader.readAsText(file);
}

function handleImportCustomSheet(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      let items = [];
      const text = String(reader.result || "").trim();
      if (file.name.endsWith(".json")) {
        const parsed = JSON.parse(text);
        items = Array.isArray(parsed) ? parsed : (parsed.questions || parsed.problems || []);
      } else {
        const lines = text.split(/\r?\n/).filter(Boolean);
        const headers = lines[0].split(",").map(h => h.trim().toLowerCase().replace(/^"|"$/g, ""));
        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].split(",").map(c => c.trim().replace(/^"|"$/g, ""));
          const obj = {};
          headers.forEach((h, idx) => obj[h] = cols[idx] || "");
          items.push(obj);
        }
      }
      let added = 0;
      items.forEach((it, idx) => {
        const title = it.title || it.qnTitle || it.name;
        if (!title) return;
        const id = `imp-${Date.now()}-${idx}`;
        const prob = {
          id, source: "custom", stepNumber: 0,
          stepName: it.topic || "Imported Sheet", subTopic: it.subtopic || "",
          title: String(title).trim(),
          difficulty: (it.difficulty || "medium").toLowerCase(),
          leetcode: "", gfg: "", url: it.url || it.link || "",
          platform: it.platform || "Imported", cfMeta: null
        };
        STATE.customProblems.push(prob);
        PROBLEM_INDEX.set(id, prob);
        added++;
      });
      persistState();
      showToast(`Imported ${added} problem(s) into CP & Custom.`);
      renderAll();
    } catch (err) {
      showToast("Sheet import error: " + err.message);
    }
  };
  reader.readAsText(file);
}

function openAddCpModal() {
  document.getElementById("addCpModal").classList.remove("hidden");
  document.getElementById("addCpModal").classList.add("flex");
  document.getElementById("cpTitle").focus();
}
function closeAddCpModal() {
  document.getElementById("addCpModal").classList.add("hidden");
  document.getElementById("addCpModal").classList.remove("flex");
}

function openCmdPalette() {
  document.getElementById("cmdModal").classList.remove("hidden");
  document.getElementById("cmdModal").classList.add("flex");
  const inp = document.getElementById("cmdInput");
  inp.value = "";
  inp.focus();
  renderCmdResults("");
}
function closeCmdPalette() {
  document.getElementById("cmdModal").classList.add("hidden");
  document.getElementById("cmdModal").classList.remove("flex");
}

function renderCmdResults(query) {
  const q = query.trim().toLowerCase();
  const actions = [
    { label: "Go to Dashboard", tag: "View", run: () => { STATE.view = "dashboard"; renderAll(); } },
    { label: "Go to Striver A2Z Sheet (455)", tag: "View", run: () => { STATE.view = "sheet"; renderAll(); } },
    { label: "Go to Smart Revision Queue", tag: "View", run: () => { STATE.view = "revisions"; renderAll(); } },
    { label: "Go to CP & Custom Problems", tag: "View", run: () => { STATE.view = "cp"; renderAll(); } },
    { label: "Go to Personal Analytics", tag: "View", run: () => { STATE.view = "analytics"; renderAll(); } },
    { label: "Pick Random Unsolved Problem", tag: "Action", run: pickRandomUnsolved },
    { label: "Toggle Dark / Light Theme", tag: "Action", run: () => { STATE.settings.theme = STATE.settings.theme === "dark" ? "light" : "dark"; applyTheme(); persistState(); renderAll(); } },
    { label: "Export JSON Backup", tag: "Action", run: exportBackupJSON }
  ];

  const matchedActions = actions.filter(a => !q || a.label.toLowerCase().includes(q));
  const matchedProbs = q.length >= 2
    ? getAllProblems().filter(p => p.title.toLowerCase().includes(q) || p.stepName.toLowerCase().includes(q)).slice(0, 12)
    : [];

  const container = document.getElementById("cmdResults");
  const items = [
    ...matchedActions.map(a => ({ ...a, type: "action" })),
    ...matchedProbs.map(p => ({ label: p.title, tag: p.difficulty, sub: p.stepName, run: () => openProblemModal(p.id) }))
  ];

  STATE.cmdItems = items;
  if (STATE.cmdActiveIdx >= items.length) STATE.cmdActiveIdx = 0;
  container.innerHTML = items.length ? items.map((it, idx) => `
    <button class="cmd-item w-full px-3 py-2 rounded-md border border-transparent flex items-center justify-between text-xs hover:bg-white/[0.05] cursor-pointer text-left ${idx === STATE.cmdActiveIdx ? "cmd-active" : ""}" data-cmd-idx="${idx}">
      <span class="truncate font-medium">${esc(it.label)} ${it.sub ? `<span class="text-mut font-normal ml-1.5">${esc(it.sub)}</span>` : ""}</span>
      <span class="mono text-[10px] text-mut uppercase ml-2 shrink-0">${esc(it.tag)}</span>
    </button>
  `).join("") : `<div class="p-4 text-center text-xs text-mut">No matching commands or problems.</div>`;

  container.querySelectorAll("[data-cmd-idx]").forEach(btn => {
    btn.onclick = () => {
      closeCmdPalette();
      items[Number(btn.dataset.cmdIdx)].run();
    };
  });
}

function pickRandomUnsolved() {
  const unsolved = getAllProblems().filter(p => !isSolvedStatus(getProg(p.id).status));
  if (!unsolved.length) {
    showToast("All problems solved!");
    return;
  }
  const chosen = unsolved[Math.floor(Math.random() * unsolved.length)];
  openProblemModal(chosen.id);
}

document.addEventListener("DOMContentLoaded", async () => {
  await loadAllState();

  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.onclick = () => {
      STATE.view = btn.dataset.view;
      closeMobileSidebar();
      renderAll();
    };
  });

  const closeMobileSidebar = () => {
    document.getElementById("sidebar").classList.add("-translate-x-full");
    document.getElementById("mobileBackdrop").classList.add("hidden");
  };
  document.getElementById("openSidebarBtn").onclick = () => {
    document.getElementById("sidebar").classList.remove("-translate-x-full");
    document.getElementById("mobileBackdrop").classList.remove("hidden");
  };
  document.getElementById("closeSidebarBtn").onclick = closeMobileSidebar;
  document.getElementById("mobileBackdrop").onclick = closeMobileSidebar;

  document.getElementById("themeToggleBtn").onclick = () => {
    STATE.settings.theme = STATE.settings.theme === "dark" ? "light" : "dark";
    applyTheme();
    persistState();
    renderAll();
  };
  document.getElementById("randomProblemBtn").onclick = pickRandomUnsolved;
  document.getElementById("pomoPresetBtn").onclick = cyclePomoPreset;
  document.getElementById("pomoToggleBtn").onclick = togglePomo;
  document.getElementById("pomoResetBtn").onclick = resetPomo;
  document.getElementById("openCmdBtn").onclick = openCmdPalette;
  const openShortcuts = () => {
    const m = document.getElementById("shortcutsModal");
    m.classList.remove("hidden"); m.classList.add("flex");
  };
  const closeShortcuts = () => {
    const m = document.getElementById("shortcutsModal");
    m.classList.add("hidden"); m.classList.remove("flex");
  };
  const scBtn = document.getElementById("openShortcutsBtn");
  if (scBtn) scBtn.onclick = openShortcuts;
  const scClose = document.getElementById("closeShortcutsBtn");
  if (scClose) scClose.onclick = closeShortcuts;
  document.getElementById("shortcutsModal").onclick = (e) => { if (e.target.id === "shortcutsModal") closeShortcuts(); };
  document.getElementById("quickAddCpBtn").onclick = openAddCpModal;

  document.getElementById("closeAddCpBtn").onclick = closeAddCpModal;
  document.getElementById("cancelAddCpBtn").onclick = closeAddCpModal;
  document.getElementById("cpPlatform").onchange = (e) => {
    document.getElementById("cfFieldsBox").style.display = e.target.value === "Codeforces" ? "grid" : "none";
  };
  document.getElementById("addCpForm").onsubmit = (e) => {
    e.preventDefault();
    const platform = document.getElementById("cpPlatform").value;
    const id = `cp-${Date.now()}`;
    const prob = {
      id, source: "custom", stepNumber: 0,
      stepName: document.getElementById("cpTopic").value.trim() || platform,
      subTopic: platform,
      title: document.getElementById("cpTitle").value.trim(),
      difficulty: document.getElementById("cpDifficulty").value,
      leetcode: platform === "LeetCode" ? document.getElementById("cpUrl").value.trim() : "",
      gfg: "",
      url: document.getElementById("cpUrl").value.trim(),
      platform,
      cfMeta: platform === "Codeforces" ? {
        contestName: document.getElementById("cpContestName").value.trim(),
        contestId: document.getElementById("cpContestId").value.trim(),
        problemIndex: document.getElementById("cpProblemIndex").value.trim(),
        rating: parseInt(document.getElementById("cpRating").value, 10) || null
      } : null
    };
    STATE.customProblems.unshift(prob);
    PROBLEM_INDEX.set(id, prob);
    persistState();
    e.target.reset();
    closeAddCpModal();
    showToast("Custom problem added.");
    STATE.view = "cp";
    renderAll();
  };

  document.getElementById("confirmCancelBtn").onclick = () => {
    document.getElementById("confirmModal").classList.add("hidden");
    document.getElementById("confirmModal").classList.remove("flex");
  };
  document.getElementById("confirmOkBtn").onclick = () => {
    document.getElementById("confirmModal").classList.add("hidden");
    document.getElementById("confirmModal").classList.remove("flex");
    if (confirmCb) confirmCb();
  };

  document.getElementById("cmdInput").oninput = (e) => { STATE.cmdActiveIdx = 0; renderCmdResults(e.target.value); };
  document.getElementById("cmdInput").onkeydown = (e) => {
    if (!STATE.cmdItems.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      STATE.cmdActiveIdx = (STATE.cmdActiveIdx + 1) % STATE.cmdItems.length;
      renderCmdResults(e.target.value);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      STATE.cmdActiveIdx = (STATE.cmdActiveIdx - 1 + STATE.cmdItems.length) % STATE.cmdItems.length;
      renderCmdResults(e.target.value);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = STATE.cmdItems[STATE.cmdActiveIdx];
      if (chosen) { closeCmdPalette(); chosen.run(); }
    }
  };
  document.getElementById("cmdModal").onclick = (e) => { if (e.target.id === "cmdModal") closeCmdPalette(); };
  document.getElementById("problemModal").onclick = (e) => { if (e.target.id === "problemModal") closeProblemModal(); };

  document.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : "";
    const typing = tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openCmdPalette();
      return;
    }
    if (e.key === "Escape") {
      closeCmdPalette();
      closeAddCpModal();
      closeProblemModal();
      closeShortcuts();
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const viewMap = { "1": "dashboard", "2": "sheet", "3": "revisions", "4": "cp", "5": "analytics", "6": "settings" };
    if (viewMap[e.key]) {
      STATE.view = viewMap[e.key];
      renderAll();
    } else if (e.key === "/") {
      e.preventDefault();
      if (STATE.view !== "sheet") { STATE.view = "sheet"; renderAll(); }
      const inp = document.getElementById("sheetSearchInput");
      if (inp) inp.focus();
    } else if (e.key.toLowerCase() === "r") {
      pickRandomUnsolved();
    } else if (e.key.toLowerCase() === "n") {
      openAddCpModal();
    } else if (e.key.toLowerCase() === "t") {
      STATE.settings.theme = STATE.settings.theme === "dark" ? "light" : "dark";
      applyTheme(); persistState(); renderAll();
    } else if (e.key.toLowerCase() === "m") {
      STATE.settings.soundEnabled = STATE.settings.soundEnabled === false;
      persistState();
      if (STATE.settings.soundEnabled) playAtelierChime("copy");
      showToast(STATE.settings.soundEnabled ? "Sound chimes enabled." : "Sound chimes muted.");
    } else if (STATE.activeModalProblemId && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      const btn = document.getElementById(e.key === "ArrowLeft" ? "modalPrevBtn" : "modalNextBtn");
      if (btn) btn.click();
    } else if (e.key === "?") {
      openShortcuts();
    }
  });

  const applySidebarCollapsed = () => {
    document.body.classList.toggle("sidebar-collapsed", !!STATE.settings.sidebarCollapsed);
  };
  applySidebarCollapsed();
  const pinBtn = document.getElementById("pinSidebarBtn");
  if (pinBtn) pinBtn.onclick = () => {
    STATE.settings.sidebarCollapsed = true;
    applySidebarCollapsed();
    persistState();
  };
  const reopenBtn = document.getElementById("reopenSidebarBtn");
  if (reopenBtn) reopenBtn.onclick = () => {
    STATE.settings.sidebarCollapsed = false;
    applySidebarCollapsed();
    persistState();
  };

  const renderStudyLogs = () => {
    const box = document.getElementById("floatTimerLogs");
    if (!box) return;
    const logs = (STATE.studyLogs || []).slice(0, 5);
    if (!logs.length) {
      box.innerHTML = '<div class="text-mut">No study sessions logged yet.</div>';
      return;
    }
    box.innerHTML = logs.map(l => `
      <div class="flex items-center justify-between gap-2 py-0.5 border-b border-hairline last:border-b-0">
        <span class="truncate text-sec">${esc(l.label)}</span>
        <span class="mono text-mut shrink-0">${l.mins}m</span>
      </div>
    `).join("");
  };

  const syncTargetCountdown = () => {
    const inp = document.getElementById("floatTargetDateInput");
    const lbl = document.getElementById("floatTargetCountdown");
    if (inp) inp.value = STATE.settings.targetDate || "";
    if (lbl) {
      const today = todayISO();
      if (STATE.settings.targetDate && STATE.settings.targetDate > today) {
        const d = Math.max(1, Math.round((new Date(STATE.settings.targetDate) - new Date(today)) / 86400000));
        lbl.textContent = `${d} days left`;
      } else {
        lbl.textContent = "Not set";
      }
    }
  };

  const floatFab = document.getElementById("floatingTimerFab");
  const floatPop = document.getElementById("floatingTimerPopover");
  const closeFloatBtn = document.getElementById("closeFloatTimerBtn");
  if (floatFab && floatPop) {
    floatFab.onclick = () => {
      floatPop.classList.toggle("hidden");
      renderStudyLogs();
      syncTargetCountdown();
      updatePomoUI();
    };
  }
  if (closeFloatBtn && floatPop) {
    closeFloatBtn.onclick = () => floatPop.classList.add("hidden");
  }
  document.querySelectorAll(".float-preset").forEach(btn => {
    btn.onclick = () => {
      const mins = Number(btn.dataset.floatMin);
      clearInterval(pomoInterval);
      pomoRunning = false;
      pomoTotalSeconds = mins * 60;
      pomoSeconds = pomoTotalSeconds;
      document.querySelectorAll(".float-preset").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      updatePomoUI();
    };
  });
  const ftToggle = document.getElementById("floatTimerToggleBtn");
  if (ftToggle) ftToggle.onclick = togglePomo;
  const ftReset = document.getElementById("floatTimerResetBtn");
  if (ftReset) ftReset.onclick = resetPomo;
  const ftLog = document.getElementById("floatTimerLogBtn");
  if (ftLog) ftLog.onclick = () => {
    const lblInp = document.getElementById("floatTimerLabel");
    const elapsed = Math.max(1, Math.round((pomoTotalSeconds - pomoSeconds) / 60) || Math.round(pomoTotalSeconds / 60));
    const label = (lblInp && lblInp.value.trim()) || "Focused DSA Session";
    STATE.studyLogs = STATE.studyLogs || [];
    STATE.studyLogs.unshift({ label, mins: elapsed, date: todayISO() });
    STATE.studyLogs = STATE.studyLogs.slice(0, 30);
    if (lblInp) lblInp.value = "";
    persistState();
    renderStudyLogs();
    playAtelierChime("copy");
    showToast(`Logged ${elapsed}m session.`);
  };
  const ftDate = document.getElementById("floatTargetDateInput");
  if (ftDate) ftDate.onchange = () => {
    STATE.settings.targetDate = ftDate.value;
    persistState();
    syncTargetCountdown();
    renderAll();
  };

  const scrollBtn = document.getElementById("scrollTopBtn");
  if (scrollBtn) {
    const toggleScrollBtn = () => {
      if (window.scrollY > 360) scrollBtn.classList.add("visible");
      else scrollBtn.classList.remove("visible");
    };
    window.addEventListener("scroll", toggleScrollBtn, { passive: true });
    scrollBtn.onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });
    toggleScrollBtn();
  }

  renderAll();
});
