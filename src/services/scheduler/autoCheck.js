const crypto = require("crypto");

const { fetchProgresCcExam } = require("../progres/progresService");
const { logger } = require("../../utils/logger");
const { stableStringify } = require("../../utils/stableStringify");
const { readJsonFile, writeJsonFileAtomic } = require("../../utils/storage");
const { escapeMarkdownV2, sendMarkdownV2Safe } = require("../telegram/telegramBot");

const SNAPSHOT_PATH = "./data/lastSnapshot.json";
const SUBSCRIBERS_PATH = "./data/subscribers.json";

function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function pickText(...vals) {
  for (const v of vals) {
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return null;
}

function hasValue(v) {
  return v !== null && v !== undefined && String(v) !== "" && String(v) !== "—";
}

function isSemester6Label(label) {
  const s = String(label || "").toLowerCase();
  if (!s) return false;
  // Latin + Arabic-ish patterns.
  if (/(semestre|\bs)\s*6\b/i.test(s)) return true;
  if (/(سداسي|سدا?سي)\s*(6|السادس)/i.test(String(label || ""))) return true;
  return false;
}

function buildPeriodIdToLabel(bilansRaw) {
  const map = new Map();
  for (const b of bilansRaw || []) {
    const id = b?.id;
    const label = pickText(b?.periodeLibelleFr, b?.periodeLibelleAr);
    if (id !== null && id !== undefined && label) map.set(String(id), label);
  }
  return map;
}

function ccIdentity(g) {
  const period = pickText(g?.llPeriode, g?.llPeriodeAr, g?.periodeLibelleFr, g?.periodeLibelleAr) || "";
  const moduleName =
    pickText(
      g?.rattachementMcMcLibelleFr,
      g?.rattachementMcMcLibelleAr,
      g?.mcLibelleFr,
      g?.mcLibelleAr
    ) ||
    "Module";

  const id =
    g?.id ??
    g?.idRattachementMc ??
    g?.rattachementMcId ??
    g?.rattachementMc?.id ??
    g?.rattachementMcMcId ??
    g?.rattachementMcMc?.id ??
    null;

  return `${period}::${id !== null && id !== undefined ? String(id) : moduleName}`;
}

function examIdentity(g, periodLabel) {
  const moduleName =
    pickText(g?.mcLibelleFr, g?.mcLibelleAr) ||
    pickText(g?.rattachementMcMcLibelleFr, g?.rattachementMcMcLibelleAr) ||
    "Module";
  const session = pickText(g?.planningSessionIntitule, g?.typeSession) || "";

  const id =
    g?.id ??
    g?.idRattachementMc ??
    g?.rattachementMcId ??
    g?.rattachementMc?.id ??
    null;
  const suffix = id !== null && id !== undefined ? String(id) : moduleName;
  return `${periodLabel || ""}::${suffix}::${session}`;
}

function indexEntries(entries, identityFn) {
  const map = new Map();
  for (const e of entries || []) {
    const id = identityFn(e);
    map.set(id, e);
  }
  return map;
}

function findNewOrUpdated({ prevEntries, nextEntries, identityFn, noteFn }) {
  const prev = indexEntries(prevEntries, identityFn);
  const next = indexEntries(nextEntries, identityFn);
  const out = [];

  for (const [id, item] of next) {
    const prevItem = prev.get(id);
    const prevNote = prevItem ? noteFn(prevItem) : null;
    const nextNote = noteFn(item);

    const prevHas = hasValue(prevNote);
    const nextHas = hasValue(nextNote);

    const isNew = !prevItem && nextHas;
    const isPublished = prevItem && !prevHas && nextHas;
    const isUpdated = prevItem && prevHas && nextHas && String(prevNote) !== String(nextNote);

    if (isNew || isPublished || isUpdated) {
      out.push(item);
    }
  }
  return out;
}

async function loadSubscribers() {
  const data = await readJsonFile(SUBSCRIBERS_PATH, { chatIds: [] });
  return Array.isArray(data?.chatIds) ? data.chatIds : [];
}

async function runAutoCheckOnce({ bot } = {}) {
  const enabled = (process.env.AUTO_CHECK_ENABLED || "true").toLowerCase();
  if (enabled === "false") return { ran: false, reason: "disabled" };

  const uuid = process.env.PROGRES_UUID;
  const username = process.env.PROGRES_USER;
  const password = process.env.PROGRES_PASS;
  const diaId = process.env.PROGRES_DIA_ID;
  const baseUrl = process.env.PROGRES_BASE_URL;

  if (!uuid || !username || !password) {
    return { ran: false, reason: "missing_env" };
  }

  const snap = await fetchProgresCcExam({
    uuid,
    username,
    password,
    diaId,
    baseUrl,
  });

  const periodIdToLabel = buildPeriodIdToLabel(snap.bilansRaw);

  const ccS6 = (Array.isArray(snap.ccGrades) ? snap.ccGrades : []).filter((g) => {
    const label = pickText(g?.llPeriode, g?.llPeriodeAr, g?.periodeLibelleFr, g?.periodeLibelleAr);
    return isSemester6Label(label);
  });

  const examS6 = (Array.isArray(snap.examGrades) ? snap.examGrades : []).filter((g) => {
    const pid = g?.idPeriode;
    const label = pid !== null && pid !== undefined ? periodIdToLabel.get(String(pid)) : null;
    return isSemester6Label(label);
  });

  // Hash only what matters for this feature.
  const nextHash = sha256(
    stableStringify({
      ccS6: ccS6.map((g) => ({ id: ccIdentity(g), note: g?.note ?? null })),
      examS6: examS6.map((g) => {
        const pid = g?.idPeriode;
        const label = pid !== null && pid !== undefined ? periodIdToLabel.get(String(pid)) : null;
        return { id: examIdentity(g, label), note: g?.noteExamen ?? null };
      }),
    })
  );
  const prev = await readJsonFile(SNAPSHOT_PATH, null);

  const isOldSnapshot =
    prev &&
    (Object.prototype.hasOwnProperty.call(prev, "bilans") ||
      (!Object.prototype.hasOwnProperty.call(prev, "ccS6") &&
        !Object.prototype.hasOwnProperty.call(prev, "examS6")));

  if (!prev || isOldSnapshot) {
    await writeJsonFileAtomic(SNAPSHOT_PATH, {
      hash: nextHash,
      ccS6,
      examS6,
      checkedAt: new Date().toISOString(),
    });
    logger.info("Auto-check initialized snapshot (no notifications)");
    return { ran: true, notified: false, reason: isOldSnapshot ? "migrated" : "first_run" };
  }

  if (prev.hash === nextHash) {
    logger.info("Auto-check: no changes");
    return { ran: true, notified: false, reason: "no_change" };
  }

  const newlyPublishedCc = findNewOrUpdated({
    prevEntries: prev.ccS6 || [],
    nextEntries: ccS6,
    identityFn: ccIdentity,
    noteFn: (g) => g?.note ?? null,
  });

  const newlyPublishedExam = findNewOrUpdated({
    prevEntries: prev.examS6 || [],
    nextEntries: examS6,
    identityFn: (g) => {
      const pid = g?.idPeriode;
      const label = pid !== null && pid !== undefined ? periodIdToLabel.get(String(pid)) : null;
      return examIdentity(g, label);
    },
    noteFn: (g) => g?.noteExamen ?? null,
  });

  await writeJsonFileAtomic(SNAPSHOT_PATH, {
    hash: nextHash,
    ccS6,
    examS6,
    checkedAt: new Date().toISOString(),
  });

  if (newlyPublishedCc.length === 0 && newlyPublishedExam.length === 0) {
    logger.info("Auto-check: changed but no NEW S6 CC/Exam grades");
    return { ran: true, notified: false, reason: "changed_no_new_grades" };
  }

  if (!bot) {
    logger.warn("Auto-check: new S6 grades found but bot is not running");
    return { ran: true, notified: false, reason: "bot_missing" };
  }

  const chatIds = await loadSubscribers();
  if (chatIds.length === 0) {
    logger.info("Auto-check: no subscribers to notify");
    return { ran: true, notified: false, reason: "no_subscribers" };
  }

  const lines = ["*New S6 grades detected\!*", ""];

  if (newlyPublishedCc.length > 0) {
    lines.push("*CC (Semestre 6)*");
    for (const g of newlyPublishedCc) {
      const moduleName =
        pickText(
          g?.rattachementMcMcLibelleFr,
          g?.rattachementMcMcLibelleAr,
          g?.mcLibelleFr,
          g?.mcLibelleAr
        ) || "Module";
      const note = g?.note;
      if (!hasValue(note)) continue;
      lines.push(`• ${escapeMarkdownV2(moduleName)}: *${escapeMarkdownV2(String(note))}*`);
    }
    lines.push("");
  }

  if (newlyPublishedExam.length > 0) {
    lines.push("*Exam (Semestre 6)*");
    for (const g of newlyPublishedExam) {
      const moduleName =
        pickText(g?.mcLibelleFr, g?.mcLibelleAr) ||
        pickText(g?.rattachementMcMcLibelleFr, g?.rattachementMcMcLibelleAr) ||
        "Module";
      const note = g?.noteExamen;
      if (!hasValue(note)) continue;
      lines.push(`• ${escapeMarkdownV2(moduleName)}: *${escapeMarkdownV2(String(note))}*`);
    }
    lines.push("");
  }

  const message = lines.join("\n");

  for (const chatId of chatIds) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await sendMarkdownV2Safe(bot.telegram, chatId, message);
    } catch (err) {
      logger.warn({ err, chatId }, "Failed to send notification");
    }
  }

  logger.info({ count: chatIds.length }, "Auto-check: notifications sent");
  return { ran: true, notified: true, reason: "new_grades" };
}

function startAutoCheck({ bot } = {}) {
  const intervalMs = Number(
    process.env.AUTO_CHECK_INTERVAL_MS || 15 * 60 * 1000
  );

  let inProgress = false;

  const runSafely = async () => {
    if (inProgress) {
      logger.warn("Auto-check: previous run still in progress; skipping this tick");
      return;
    }

    inProgress = true;
    try {
      await runAutoCheckOnce({ bot });
    } catch (err) {
      logger.error({ err }, "Auto-check run failed");
    } finally {
      inProgress = false;
    }
  };

  // Run once on start
  runSafely();

  setInterval(() => {
    runSafely();
  }, intervalMs);

  logger.info({ intervalMs }, "Auto-check scheduler started");
}

module.exports = { startAutoCheck, runAutoCheckOnce };
