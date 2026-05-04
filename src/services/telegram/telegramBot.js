const { Telegraf, Markup } = require("telegraf");
const fs = require("fs");
const path = require("path");

const { logger } = require("../../utils/logger");
const { readJsonFile, writeJsonFileAtomic } = require("../../utils/storage");
const { fetchProgresFull } = require("../progres/progresService");

const SUBSCRIBERS_PATH = "./data/subscribers.json";
const BOT_LOCK_PATH = "./data/telegram-bot.lock";

const SECTION_TTL_MS = 15 * 60 * 1000;
const lastFullByChat = new Map();

function mdParens(inner) {
  // In Telegram MarkdownV2, parentheses must be escaped.
  return `\\(${inner}\\)`;
}

function mdTitleWithCount(title, count) {
  return `*${escapeMarkdownV2(title)}* ${mdParens(escapeMarkdownV2(String(count)))}`;
}

function parseGradeNumber(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s.replace(",", "."));
  if (!Number.isFinite(n)) return null;
  return n;
}

function formatGradeLine(moduleName, noteRaw) {
  const name = escapeMarkdownV2(moduleName || "Module");
  if (noteRaw === null || noteRaw === undefined || String(noteRaw).trim() === "") {
    return `• ${name} — ⏳ ${escapeMarkdownV2("en attente")}`;
  }

  const noteText = escapeMarkdownV2(String(noteRaw));
  const n = parseGradeNumber(noteRaw);
  const icon = n === null ? "" : n >= 10 ? "🟢 " : "🔴 ";
  return `• ${name} — ${icon}*${noteText}*`;
}

function setCachedFull(chatId, full) {
  lastFullByChat.set(String(chatId), {
    full,
    fetchedAt: Date.now(),
  });

  // Prevent unbounded growth.
  if (lastFullByChat.size > 200) {
    const firstKey = lastFullByChat.keys().next().value;
    if (firstKey) lastFullByChat.delete(firstKey);
  }
}

function getCachedFull(chatId) {
  const entry = lastFullByChat.get(String(chatId));
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > SECTION_TTL_MS) {
    lastFullByChat.delete(String(chatId));
    return null;
  }
  return entry.full;
}

function asText(v) {
  if (v === null || v === undefined || v === "") return "—";
  return String(v);
}

function pickText(...vals) {
  for (const v of vals) {
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return null;
}

function compactJson(obj) {
  try {
    return JSON.stringify(obj);
  } catch {
    return String(obj);
  }
}

function buildSectionsKeyboard() {
  const btn = (label, key) => Markup.button.callback(label, `progres:${key}`);
  return Markup.inlineKeyboard(
    [
      [btn("Summary", "summary"), btn("Warnings", "warnings")],
      [btn("Transport", "transport"), btn("Accommodation", "accommodation")],
      [btn("CC grades", "cc"), btn("Exam grades", "exam")],
      [btn("Groups", "groups"), btn("Subjects", "subjects")],
      [btn("Subject schedule", "subjectSchedule"), btn("Exam schedule", "examSchedule")],
      [btn("Academic", "academic"), btn("Quitus & Debts", "finance")],
    ],
    { columns: 2 }
  );
}

function formatSectionMarkdown(full, section) {
  const extras = full?.extras || {};

  const groupBy = (items, keyFn) => {
    const map = new Map();
    for (const item of items || []) {
      const key = (keyFn(item) || "Other").trim();
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    }
    return map;
  };

  const semesterOrder = (label) => {
    const m = String(label || "").match(/(\d+)/);
    if (!m) return -1;
    return Number(m[1]);
  };

  const orderedKeys = (map) => {
    const keys = Array.from(map.keys());
    // Prefer Semestre 6 then Semestre 5 then others.
    keys.sort((a, b) => {
      const na = semesterOrder(a);
      const nb = semesterOrder(b);
      if (na !== nb) return nb - na;
      if (a === "Other") return 1;
      if (b === "Other") return -1;
      return String(a).localeCompare(String(b));
    });
    return keys;
  };

  const periodIdToLabel = (() => {
    const map = new Map();
    const raw = Array.isArray(full?.bilansRaw) ? full.bilansRaw : [];
    for (const b of raw) {
      const id = b?.id;
      const label = pickText(b?.periodeLibelleFr, b?.periodeLibelleAr);
      if (id !== null && id !== undefined && label) {
        map.set(String(id), label);
      }
    }
    return map;
  })();

  if (section === "summary") {
    return formatSummaryMarkdown(full);
  }

  if (section === "warnings") {
    const errors = Array.isArray(extras?.errors) ? extras.errors : [];
    const lines = ["*Warnings*", ""];
    if (errors.length === 0) {
      lines.push("• —");
      return lines.join("\n");
    }
    for (const e of errors) {
      const name = asText(e?.name);
      const msg = asText(e?.message);
      const code = e?.code ? ` (${asText(e.code)})` : "";
      const status = e?.status ? ` [${asText(e.status)}]` : "";
      lines.push(`• ${escapeMarkdownV2(name)}: ${escapeMarkdownV2(msg + code + status)}`);
    }
    return lines.join("\n");
  }

  if (section === "transport") {
    const ts = extras?.transportState;
    const lines = ["*Transport*", ""];
    if (!ts) {
      lines.push("• —");
      return lines.join("\n");
    }
    const transportPayed = ts?.transportPayed;
    const paidLabel =
      transportPayed === true
        ? "paid"
        : transportPayed === false
          ? "not paid"
          : "—";
    lines.push(`• Status: *${escapeMarkdownV2(paidLabel)}*`);
    const requestedAt = pickText(ts?.dateDemandeTransport);
    const expiresAt = pickText(ts?.dateExpirationCardSetram);
    if (requestedAt) lines.push(`• Requested: *${escapeMarkdownV2(requestedAt)}*`);
    if (expiresAt) lines.push(`• Expires: *${escapeMarkdownV2(expiresAt)}*`);
    return lines.join("\n");
  }

  if (section === "accommodation") {
    const acc = Array.isArray(extras?.accommodationRequests)
      ? extras.accommodationRequests
      : [];
    const lines = [
      mdTitleWithCount("Accommodation requests", acc.length),
      "",
    ];
    if (acc.length === 0) {
      lines.push("• —");
      return lines.join("\n");
    }
    for (const r of acc) lines.push(`• ${escapeMarkdownV2(compactJson(r))}`);
    return lines.join("\n");
  }

  if (section === "cc") {
    const cc = Array.isArray(extras?.ccGrades) ? extras.ccGrades : [];
    const lines = [mdTitleWithCount("CC grades", cc.length), ""]; 
    if (cc.length === 0) {
      lines.push("• —");
      return lines.join("\n");
    }
    const grouped = groupBy(cc, (g) =>
      pickText(g?.llPeriode, g?.llPeriodeAr, g?.periodeLibelleFr, g?.periodeLibelleAr)
    );
    for (const key of orderedKeys(grouped)) {
      const items = grouped.get(key);
      lines.push(
        `*${escapeMarkdownV2(key)}* ${mdParens(escapeMarkdownV2(String(items.length)))}`
      );
      for (const g of items) {
        const moduleName =
          pickText(
            g?.rattachementMcMcLibelleFr,
            g?.rattachementMcMcLibelleAr,
            g?.mcLibelleFr,
            g?.mcLibelleAr
          ) || "Module";

        const noteRaw = g?.note;
        const absent = g?.absent === true ? "absent" : null;
        const recours = g?.recoursAccorde
          ? "recours accordé"
          : g?.recoursDemande
            ? "recours demandé"
            : null;
        const tail = [absent, recours].filter(Boolean).join(", ");

        const baseLine = formatGradeLine(moduleName, noteRaw);
        lines.push(`${baseLine}${tail ? " " + mdParens(escapeMarkdownV2(tail)) : ""}`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  if (section === "exam") {
    const exam = Array.isArray(extras?.examGrades) ? extras.examGrades : [];
    const lines = [mdTitleWithCount("Exam grades", exam.length), ""]; 
    if (exam.length === 0) {
      lines.push("• —");
      return lines.join("\n");
    }
    const grouped = groupBy(exam, (g) => {
      const pid = g?.idPeriode;
      if (pid !== null && pid !== undefined) {
        return periodIdToLabel.get(String(pid)) || "Other";
      }
      return "Other";
    });
    for (const key of orderedKeys(grouped)) {
      const items = grouped.get(key);
      lines.push(
        `*${escapeMarkdownV2(key)}* ${mdParens(escapeMarkdownV2(String(items.length)))}`
      );
      for (const g of items) {
        const moduleName =
          pickText(g?.mcLibelleFr, g?.mcLibelleAr) ||
          pickText(g?.rattachementMcMcLibelleFr, g?.rattachementMcMcLibelleAr) ||
          "Module";
        const noteRaw = g?.noteExamen;
        const coef = g?.rattachementMcCoefficient;
        const session = pickText(g?.planningSessionIntitule);
        const recours = g?.recoursAccorde
          ? "recours accordé"
          : g?.recoursDemande
            ? "recours demandé"
            : null;
        const tailBits = [];
        if (coef !== null && coef !== undefined && coef !== "") tailBits.push(`coef ${asText(coef)}`);
        if (session) tailBits.push(session);
        if (recours) tailBits.push(recours);
        const tail = tailBits.length
          ? " " + mdParens(tailBits.map(escapeMarkdownV2).join(" — "))
          : "";

        const baseLine = formatGradeLine(moduleName, noteRaw);
        lines.push(`${baseLine}${tail}`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  if (section === "groups") {
    const groups = Array.isArray(extras?.groups) ? extras.groups : [];
    const lines = [mdTitleWithCount("Groups", groups.length), ""]; 
    if (groups.length === 0) {
      lines.push("• —");
      return lines.join("\n");
    }
    const grouped = groupBy(groups, (g) => pickText(g?.periodeLibelleLongLt));
    for (const key of orderedKeys(grouped)) {
      const items = grouped.get(key);
      lines.push(
        `*${escapeMarkdownV2(key)}* ${mdParens(escapeMarkdownV2(String(items.length)))}`
      );
      for (const g of items) {
        const sectionName = pickText(g?.nomSection) || "";
        const grp = pickText(g?.nomGroupePedagogique) || "";
        const label = [sectionName && grp ? `${sectionName} / ${grp}` : sectionName || grp]
          .filter(Boolean)
          .join(" — ");
        lines.push(`• ${escapeMarkdownV2(label || compactJson(g))}`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  if (section === "subjects") {
    const subjects = Array.isArray(extras?.subjects) ? extras.subjects : [];
    const lines = [mdTitleWithCount("Subjects", subjects.length), ""]; 
    if (subjects.length === 0) {
      lines.push("• —");
      return lines.join("\n");
    }
    const grouped = groupBy(subjects, (s) => pickText(s?.periodeLibelleFr, s?.periodeLibelleAr));
    for (const key of orderedKeys(grouped)) {
      const items = grouped.get(key);
      lines.push(
        `*${escapeMarkdownV2(key)}* ${mdParens(escapeMarkdownV2(String(items.length)))}`
      );
      for (const s of items) {
        const name = pickText(s?.mcLibelleFr, s?.mcLibelleAr) || "Module";
        const ccCoef = asText(s?.coefficientControleContinu);
        const ciCoef = asText(s?.coefficientControleIntermediaire);
        const exCoef = asText(s?.coefficientExamen);
        const coef = `CC ${ccCoef}, CI ${ciCoef}, EX ${exCoef}`;
        lines.push(`• ${escapeMarkdownV2(name)} ${mdParens(escapeMarkdownV2(coef))}`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  if (section === "subjectSchedule") {
    const subjSchedule = Array.isArray(extras?.subjectSchedule)
      ? extras.subjectSchedule
      : [];
    const lines = [
      mdTitleWithCount("Subject schedule", subjSchedule.length),
      "",
    ];
    if (subjSchedule.length === 0) {
      lines.push("• —");
      return lines.join("\n");
    }
    for (const e of subjSchedule) lines.push(`• ${escapeMarkdownV2(compactJson(e))}`);
    return lines.join("\n");
  }

  if (section === "examSchedule") {
    const examSchedule = Array.isArray(extras?.examSchedule) ? extras.examSchedule : [];
    const lines = [
      mdTitleWithCount("Exam schedule", examSchedule.length),
      "",
    ];
    if (examSchedule.length === 0) {
      lines.push("• —");
      return lines.join("\n");
    }
    const grouped = groupBy(examSchedule, (e) =>
      pickText(e?.libellePeriode, e?.libellePeriodeAr)
    );
    for (const key of orderedKeys(grouped)) {
      const items = grouped.get(key);
      lines.push(
        `*${escapeMarkdownV2(key)}* ${mdParens(escapeMarkdownV2(String(items.length)))}`
      );
      for (const e of items) {
        const date = pickText(e?.dateExamen) || "";
        const time = pickText(e?.heureDebut) || "";
        const duration = pickText(e?.duree) || "";
        const salle = pickText(e?.libelleSalle) || "";
        const mc = pickText(e?.mcLibelleFr, e?.mcLibelleAr) || "Examen";
        const type = pickText(e?.typeSession) || "";
        const head = [date, time].filter(Boolean).join(" ");
        const tail = [duration && `durée ${duration}`, salle && `salle ${salle}`, type && `type ${type}`]
          .filter(Boolean)
          .join(" — ");
        lines.push(
          `• ${escapeMarkdownV2([head, mc].filter(Boolean).join(" — "))}${tail ? " " + mdParens(escapeMarkdownV2(tail)) : ""}`
        );
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  if (section === "academic") {
    const lines = ["*Academic*", ""]; 
    const year = extras?.currentAcademicYear;
    lines.push("*Academic year*");
    lines.push(`• ${escapeMarkdownV2(year ? compactJson(year) : "—")}`);
    lines.push("");

    const periods = Array.isArray(extras?.academicPeriods) ? extras.academicPeriods : [];
    lines.push(mdTitleWithCount("Academic periods", periods.length));
    if (periods.length === 0) {
      lines.push("• —");
    } else {
      for (const p of periods) {
        const label = pickText(p?.libelleLongLt, p?.libelleLongAr, p?.libelleLongFrNiveau);
        const rang = p?.rang !== undefined && p?.rang !== null ? `#${asText(p.rang)}` : "";
        lines.push(`• ${escapeMarkdownV2([rang, label].filter(Boolean).join(" ") || compactJson(p))}`);
      }
    }
    lines.push("");

    const vacations = Array.isArray(extras?.academicVacations) ? extras.academicVacations : [];
    lines.push(mdTitleWithCount("Vacations", vacations.length));
    if (vacations.length === 0) {
      lines.push("• —");
    } else {
      for (const v of vacations) lines.push(`• ${escapeMarkdownV2(compactJson(v))}`);
    }
    return lines.join("\n");
  }

  if (section === "finance") {
    const lines = ["*Quitus & Debts*", ""]; 
    const discharge = extras?.discharge;
    lines.push("*Quitus*");
    lines.push(`• ${escapeMarkdownV2(discharge ? "available" : "—")}`);
    if (discharge) lines.push(`• ${escapeMarkdownV2(compactJson(discharge))}`);
    lines.push("");

    const debts = Array.isArray(extras?.debts) ? extras.debts : [];
    lines.push(mdTitleWithCount("Debts", debts.length));
    if (debts.length === 0) {
      lines.push("• —");
    } else {
      for (const d of debts) lines.push(`• ${escapeMarkdownV2(compactJson(d))}`);
    }
    return lines.join("\n");
  }

  return "*Section*\n\n• —";
}

function formatSectionPlainText(full, section) {
  const extras = full?.extras || {};

  const line = (text = "") => String(text);
  const header = (title, count) => `${title} (${count})`;
  const groupedBlock = (title, items, renderItem) => {
    const lines = [line(title)];
    if (!items || items.length === 0) {
      lines.push("  - —");
      return lines;
    }
    for (const item of items) lines.push(`  - ${renderItem(item)}`);
    return lines;
  };

  if (section === "cc") {
    const cc = Array.isArray(extras?.ccGrades) ? extras.ccGrades : [];
    const grouped = new Map();
    for (const g of cc) {
      const key = pickText(g?.llPeriode, g?.llPeriodeAr, g?.periodeLibelleFr, g?.periodeLibelleAr) || "Other";
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(g);
    }
    const lines = [header("CC grades", cc.length), ""];
    for (const key of Array.from(grouped.keys()).sort((a, b) => (String(b).includes("6") ? 1 : 0) - (String(a).includes("6") ? 1 : 0))) {
      const items = grouped.get(key);
      lines.push(header(key, items.length));
      for (const g of items) {
        const moduleName =
          pickText(g?.rattachementMcMcLibelleFr, g?.rattachementMcMcLibelleAr, g?.mcLibelleFr, g?.mcLibelleAr) ||
          "Module";
        const note = g?.note === null || g?.note === undefined || g?.note === "" ? "en attente" : String(g.note);
        lines.push(`  - ${moduleName} — ${note}`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  if (section === "exam") {
    const exam = Array.isArray(extras?.examGrades) ? extras.examGrades : [];
    const periodIdToLabel = (() => {
      const map = new Map();
      const raw = Array.isArray(full?.bilansRaw) ? full.bilansRaw : [];
      for (const b of raw) {
        const id = b?.id;
        const label = pickText(b?.periodeLibelleFr, b?.periodeLibelleAr);
        if (id !== null && id !== undefined && label) map.set(String(id), label);
      }
      return map;
    })();
    const grouped = new Map();
    for (const g of exam) {
      const pid = g?.idPeriode;
      const key = pid !== null && pid !== undefined ? periodIdToLabel.get(String(pid)) || "Other" : "Other";
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(g);
    }
    const lines = [header("Exam grades", exam.length), ""];
    for (const key of Array.from(grouped.keys()).sort((a, b) => (String(b).includes("6") ? 1 : 0) - (String(a).includes("6") ? 1 : 0))) {
      const items = grouped.get(key);
      lines.push(header(key, items.length));
      for (const g of items) {
        const moduleName =
          pickText(g?.mcLibelleFr, g?.mcLibelleAr, g?.rattachementMcMcLibelleFr, g?.rattachementMcMcLibelleAr) ||
          "Module";
        const note = g?.noteExamen === null || g?.noteExamen === undefined || g?.noteExamen === "" ? "en attente" : String(g.noteExamen);
        lines.push(`  - ${moduleName} — ${note}`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  if (section === "subjects") {
    const subjects = Array.isArray(extras?.subjects) ? extras.subjects : [];
    const lines = [header("Subjects", subjects.length), ""];
    for (const s of subjects) {
      const name = pickText(s?.mcLibelleFr, s?.mcLibelleAr) || "Module";
      const ccCoef = asText(s?.coefficientControleContinu);
      const ciCoef = asText(s?.coefficientControleIntermediaire);
      const exCoef = asText(s?.coefficientExamen);
      lines.push(`  - ${name} (${ccCoef} / ${ciCoef} / ${exCoef})`);
    }
    return lines.join("\n");
  }

  if (section === "groups") {
    const groups = Array.isArray(extras?.groups) ? extras.groups : [];
    const lines = [header("Groups", groups.length), ""];
    for (const g of groups) {
      const sectionName = pickText(g?.nomSection) || "";
      const grp = pickText(g?.nomGroupePedagogique) || "";
      lines.push(`  - ${sectionName || grp || compactJson(g)}`);
    }
    return lines.join("\n");
  }

  if (section === "examSchedule") {
    const examSchedule = Array.isArray(extras?.examSchedule) ? extras.examSchedule : [];
    const lines = [header("Exam schedule", examSchedule.length), ""];
    for (const e of examSchedule) {
      const date = pickText(e?.dateExamen) || "";
      const time = pickText(e?.heureDebut) || "";
      const mc = pickText(e?.mcLibelleFr, e?.mcLibelleAr) || "Examen";
      lines.push(`  - ${[date, time, mc].filter(Boolean).join(" — ")}`);
    }
    return lines.join("\n");
  }

  return formatSummaryMarkdown(full).replace(/\\/g, "");
}

function escapeMarkdownV2(text) {
  return String(text).replace(/[_*\[\]()~`>#+\-=|{}.!]/g, "\\$&");
}

function splitTelegramMessage(text, maxLen = 3800) {
  const s = String(text || "");
  if (s.length <= maxLen) return [s];

  const parts = [];
  let i = 0;
  while (i < s.length) {
    let end = Math.min(i + maxLen, s.length);
    const slice = s.slice(i, end);

    // Prefer splitting on newlines.
    const lastNl = slice.lastIndexOf("\n");
    if (lastNl > 500) end = i + lastNl;

    parts.push(s.slice(i, end));
    i = end;
  }

  return parts;
}

async function sendMarkdownV2Safe(telegram, chatId, text, fallbackText = null) {
  const chunks = splitTelegramMessage(text);
  for (const chunk of chunks) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await telegram.sendMessage(chatId, chunk, { parse_mode: "MarkdownV2" });
    } catch (err) {
      const description =
        err?.response?.description || err?.description || err?.message || "";
      const isParseError =
        /can't parse entities/i.test(description) ||
        /Bad Request: can't parse entities/i.test(description);

      if (!isParseError) throw err;

      // Fallback: send a clean plain-text version.
      // eslint-disable-next-line no-await-in-loop
      const plain = fallbackText || chunk.replace(/[\\*_`\[\]()~>#+\-=|{}.!]/g, "");
      await telegram.sendMessage(chatId, plain);
      return;
    }
  }
}

function tryAcquireBotLock() {
  const lockPath = path.resolve(BOT_LOCK_PATH);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  try {
    const fd = fs.openSync(lockPath, "wx");
    fs.writeFileSync(
      fd,
      JSON.stringify(
        { pid: process.pid, startedAt: new Date().toISOString() },
        null,
        2
      )
    );
    fs.closeSync(fd);
    return { acquired: true, lockPath };
  } catch (err) {
    if (err?.code !== "EEXIST") throw err;

    try {
      const raw = fs.readFileSync(lockPath, "utf8");
      const parsed = JSON.parse(raw);
      const pid = Number(parsed?.pid);

      if (Number.isFinite(pid) && pid > 0) {
        try {
          process.kill(pid, 0);
          return { acquired: false, lockPath, pid };
        } catch {
          // Stale lock, overwrite.
          fs.unlinkSync(lockPath);
          return tryAcquireBotLock();
        }
      }
    } catch {
      // Corrupt lock, overwrite.
      try {
        fs.unlinkSync(lockPath);
      } catch {}
      return tryAcquireBotLock();
    }

    return { acquired: false, lockPath };
  }
}

function releaseBotLock(lockPath) {
  try {
    fs.unlinkSync(lockPath);
  } catch {}
}

function formatSummaryMarkdown(summary) {
  const name = summary?.individu
    ? `${summary.individu.prenom || ""} ${summary.individu.nom || ""}`.trim()
    : "";

  const header = name
    ? `*PROGRES* — ${escapeMarkdownV2(name)}`
    : `*PROGRES*`;

  const lines = [header, ""];

  const bilans = Array.isArray(summary?.bilans) ? summary.bilans : [];
  if (bilans.length === 0) {
    lines.push("_No results available yet._");
    return lines.join("\n");
  }

  for (const sem of bilans) {
    const moyenne =
      sem.moyenne === null || sem.moyenne === undefined
        ? "—"
        : String(sem.moyenne);
    const pendingSuffix = sem?.pending ? " (en attente)" : "";
    lines.push(
      `*${escapeMarkdownV2(sem.semestre)}*  — moyenne: *${escapeMarkdownV2(moyenne)}*${escapeMarkdownV2(
        pendingSuffix
      )}`
    );

    const modules = Array.isArray(sem.modules) ? sem.modules : [];
    for (const m of modules) {
      const note = m.note === null ? "—" : String(m.note);
      const bullet = m.note === null ? "•" : m.note >= 10 ? "🟢" : "🔴";
      lines.push(
        `${bullet} ${escapeMarkdownV2(m.name)}: *${escapeMarkdownV2(note)}*`
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

function formatExtrasMarkdown(full) {
  const extras = full?.extras || {};

  const lines = ["*Extras*", ""]; 

  // Warnings from best-effort endpoints
  const errors = Array.isArray(extras?.errors) ? extras.errors : [];
  if (errors.length > 0) {
    lines.push("*Warnings*");
    for (const e of errors) {
      const name = asText(e?.name);
      const msg = asText(e?.message);
      const code = e?.code ? ` (${asText(e.code)})` : "";
      lines.push(`• ${escapeMarkdownV2(name)}: ${escapeMarkdownV2(msg + code)}`);
    }
    lines.push("");
  }

  // Transport
  lines.push("*Transport*");
  const ts = extras?.transportState;
  if (!ts) {
    lines.push("• —");
  } else {
    const transportPayed = ts?.transportPayed;
    const paidLabel =
      transportPayed === true
        ? "paid"
        : transportPayed === false
          ? "not paid"
          : "—";
    lines.push(`• Status: *${escapeMarkdownV2(paidLabel)}*`);
    const requestedAt = pickText(ts?.dateDemandeTransport);
    const expiresAt = pickText(ts?.dateExpirationCardSetram);
    if (requestedAt) lines.push(`• Requested: *${escapeMarkdownV2(requestedAt)}*`);
    if (expiresAt) lines.push(`• Expires: *${escapeMarkdownV2(expiresAt)}*`);
  }
  lines.push("");

  // Accommodation
  const acc = Array.isArray(extras?.accommodationRequests)
    ? extras.accommodationRequests
    : [];
  lines.push(`*Accommodation requests* (${escapeMarkdownV2(String(acc.length))})`);
  if (acc.length === 0) {
    lines.push("• —");
  } else {
    for (const r of acc) {
      lines.push(`• ${escapeMarkdownV2(compactJson(r))}`);
    }
  }
  lines.push("");

  // CC grades
  const cc = Array.isArray(extras?.ccGrades) ? extras.ccGrades : [];
  lines.push(`*CC grades* (${escapeMarkdownV2(String(cc.length))})`);
  if (cc.length === 0) {
    lines.push("• —");
  } else {
    for (const g of cc) {
      const period =
        pickText(g?.llPeriode, g?.llPeriodeAr, g?.periodeLibelleFr, g?.periodeLibelleAr) ||
        "Période";
      const moduleName =
        pickText(
          g?.rattachementMcMcLibelleFr,
          g?.rattachementMcMcLibelleAr,
          g?.mcLibelleFr,
          g?.mcLibelleAr
        ) || "Module";

      const note = asText(g?.note);
      const absent = g?.absent === true ? "absent" : null;
      const recours = g?.recoursAccorde
        ? "recours accordé"
        : g?.recoursDemande
          ? "recours demandé"
          : null;

      const tail = [absent, recours].filter(Boolean).join(", ");
      lines.push(
        `• ${escapeMarkdownV2(period)} — ${escapeMarkdownV2(moduleName)}: *${escapeMarkdownV2(note)}*${tail ? " (" + escapeMarkdownV2(tail) + ")" : ""}`
      );
    }
  }
  lines.push("");

  // Exam grades
  const exam = Array.isArray(extras?.examGrades) ? extras.examGrades : [];
  lines.push(`*Exam grades* (${escapeMarkdownV2(String(exam.length))})`);
  if (exam.length === 0) {
    lines.push("• —");
  } else {
    for (const g of exam) {
      const moduleName =
        pickText(g?.mcLibelleFr, g?.mcLibelleAr) ||
        pickText(g?.rattachementMcMcLibelleFr, g?.rattachementMcMcLibelleAr) ||
        "Module";
      const note = asText(g?.noteExamen);
      const coef = g?.rattachementMcCoefficient;
      const session = pickText(g?.planningSessionIntitule);
      const recours = g?.recoursAccorde
        ? "recours accordé"
        : g?.recoursDemande
          ? "recours demandé"
          : null;
      const tailBits = [];
      if (coef !== null && coef !== undefined && coef !== "") tailBits.push(`coef ${asText(coef)}`);
      if (session) tailBits.push(session);
      if (recours) tailBits.push(recours);
      const tail = tailBits.length ? " (" + tailBits.map(escapeMarkdownV2).join(" — ") + ")" : "";
      lines.push(`• ${escapeMarkdownV2(moduleName)}: *${escapeMarkdownV2(note)}*${tail}`);
    }
  }
  lines.push("");

  // Academic decision
  lines.push("*Decision*");
  const decision = extras?.academicDecision;
  if (decision) {
    const decisionLabel =
      decision?.decisionLibelleFr ||
      decision?.decisionLibelleAr ||
      decision?.decisionLibelle ||
      decision?.libelleFr ||
      decision?.libelleAr ||
      null;
    if (decisionLabel) lines.push(`• *${escapeMarkdownV2(String(decisionLabel))}*`);
    else lines.push(`• ${escapeMarkdownV2(compactJson(decision))}`);
  } else {
    lines.push("• —");
  }
  lines.push("");

  // Groups
  const groups = Array.isArray(extras?.groups) ? extras.groups : [];
  lines.push(`*Groups* (${escapeMarkdownV2(String(groups.length))})`);
  if (groups.length === 0) {
    lines.push("• —");
  } else {
    for (const g of groups) {
      const period = pickText(g?.periodeLibelleLongLt) || "";
      const section = pickText(g?.nomSection) || "";
      const grp = pickText(g?.nomGroupePedagogique) || "";
      const label = [period, section && grp ? `${section} / ${grp}` : section || grp]
        .filter(Boolean)
        .join(" — ");
      lines.push(`• ${escapeMarkdownV2(label || compactJson(g))}`);
    }
  }
  lines.push("");

  // Subjects
  const subjects = Array.isArray(extras?.subjects) ? extras.subjects : [];
  lines.push(`*Subjects* (${escapeMarkdownV2(String(subjects.length))})`);
  if (subjects.length === 0) {
    lines.push("• —");
  } else {
    for (const s of subjects) {
      const period = pickText(s?.periodeLibelleFr, s?.periodeLibelleAr) || "";
      const name = pickText(s?.mcLibelleFr, s?.mcLibelleAr) || "Module";
      const ccCoef = asText(s?.coefficientControleContinu);
      const ciCoef = asText(s?.coefficientControleIntermediaire);
      const exCoef = asText(s?.coefficientExamen);
      const coef = `CC ${ccCoef}, CI ${ciCoef}, EX ${exCoef}`;
      const head = period ? `${period} — ${name}` : name;
      lines.push(`• ${escapeMarkdownV2(head)} (${escapeMarkdownV2(coef)})`);
    }
  }
  lines.push("");

  // Subject schedule
  const subjSchedule = Array.isArray(extras?.subjectSchedule)
    ? extras.subjectSchedule
    : [];
  lines.push(`*Subject schedule* (${escapeMarkdownV2(String(subjSchedule.length))})`);
  if (subjSchedule.length === 0) {
    lines.push("• —");
  } else {
    for (const e of subjSchedule) {
      lines.push(`• ${escapeMarkdownV2(compactJson(e))}`);
    }
  }
  lines.push("");

  // Exam schedule
  const examSchedule = Array.isArray(extras?.examSchedule) ? extras.examSchedule : [];
  lines.push(`*Exam schedule* (${escapeMarkdownV2(String(examSchedule.length))})`);
  if (examSchedule.length === 0) {
    lines.push("• —");
  } else {
    for (const e of examSchedule) {
      const date = pickText(e?.dateExamen) || "";
      const time = pickText(e?.heureDebut) || "";
      const duration = pickText(e?.duree) || "";
      const salle = pickText(e?.libelleSalle) || "";
      const period = pickText(e?.libellePeriode, e?.libellePeriodeAr) || "";
      const mc = pickText(e?.mcLibelleFr, e?.mcLibelleAr) || "Examen";
      const type = pickText(e?.typeSession) || "";
      const head = [date, time].filter(Boolean).join(" ");
      const tail = [duration && `durée ${duration}`, salle && `salle ${salle}`, type && `type ${type}`, period]
        .filter(Boolean)
        .join(" — ");
      lines.push(
        `• ${escapeMarkdownV2([head, mc].filter(Boolean).join(" — "))}${tail ? " (" + escapeMarkdownV2(tail) + ")" : ""}`
      );
    }
  }
  lines.push("");

  // Academic year / periods / vacations
  const year = extras?.currentAcademicYear;
  lines.push("*Academic year*");
  if (year) lines.push(`• ${escapeMarkdownV2(compactJson(year))}`);
  else lines.push("• —");
  lines.push("");

  const periods = Array.isArray(extras?.academicPeriods) ? extras.academicPeriods : [];
  lines.push(`*Academic periods* (${escapeMarkdownV2(String(periods.length))})`);
  if (periods.length === 0) {
    lines.push("• —");
  } else {
    for (const p of periods) {
      const label = pickText(p?.libelleLongLt, p?.libelleLongAr, p?.libelleLongFrNiveau);
      const rang = p?.rang !== undefined && p?.rang !== null ? `#${asText(p.rang)}` : "";
      lines.push(`• ${escapeMarkdownV2([rang, label].filter(Boolean).join(" ") || compactJson(p))}`);
    }
  }
  lines.push("");

  const vacations = Array.isArray(extras?.academicVacations) ? extras.academicVacations : [];
  lines.push(`*Vacations* (${escapeMarkdownV2(String(vacations.length))})`);
  if (vacations.length === 0) {
    lines.push("• —");
  } else {
    for (const v of vacations) {
      lines.push(`• ${escapeMarkdownV2(compactJson(v))}`);
    }
  }
  lines.push("");

  // Quitus + debts
  lines.push("*Quitus*" );
  const discharge = extras?.discharge;
  lines.push(`• ${escapeMarkdownV2(discharge ? "available" : "—")}`);
  if (discharge) lines.push(`• ${escapeMarkdownV2(compactJson(discharge))}`);
  lines.push("");

  const debts = Array.isArray(extras?.debts) ? extras.debts : [];
  lines.push(`*Debts* (${escapeMarkdownV2(String(debts.length))})`);
  if (debts.length === 0) {
    lines.push("• —");
  } else {
    for (const d of debts) {
      lines.push(`• ${escapeMarkdownV2(compactJson(d))}`);
    }
  }

  return lines.join("\n");
}

async function addSubscriber(chatId) {
  const existing = (await readJsonFile(SUBSCRIBERS_PATH, { chatIds: [] })) || {
    chatIds: [],
  };
  const set = new Set(existing.chatIds || []);
  set.add(chatId);
  await writeJsonFileAtomic(SUBSCRIBERS_PATH, { chatIds: Array.from(set) });
}

function startTelegramBot() {
  const token = process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    logger.info("Telegram bot disabled (missing BOT_TOKEN)");
    return null;
  }

  const lock = tryAcquireBotLock();
  if (!lock.acquired) {
    logger.warn(
      { lockPath: lock.lockPath, pid: lock.pid },
      "Telegram bot lock is already held; skipping bot launch to avoid 409 conflicts"
    );
    return null;
  }

  logger.info({ hasBotToken: true }, "Telegram bot initializing");

  const bot = new Telegraf(token);

  bot.catch((err, ctx) => {
    logger.error(
      { err, updateType: ctx?.updateType, chatId: ctx?.chat?.id },
      "Telegram bot unhandled error"
    );
  });

  // Debug: log each update so we can see whether Telegram is delivering messages.
  bot.use(async (ctx, next) => {
    logger.info(
      {
        updateType: ctx?.updateType,
        chatId: ctx?.chat?.id,
        fromId: ctx?.from?.id,
      },
      "Telegram update received"
    );
    return next();
  });

  bot.start(async (ctx) => {
    try {
      await addSubscriber(ctx.chat.id);
    } catch (err) {
      logger.warn({ err }, "Failed to persist subscriber");
    }

    await ctx.reply("Welcome. Use /check to fetch your latest PROGRES results.");
  });

  bot.command("check", async (ctx) => {
    const chatId = ctx.chat.id;
    try {
      await addSubscriber(chatId);
      await ctx.reply("Fetching results…");

      const uuid = process.env.PROGRES_UUID;
      const username = process.env.PROGRES_USER;
      const password = process.env.PROGRES_PASS;
      const diaId = process.env.PROGRES_DIA_ID;
      const baseUrl = process.env.PROGRES_BASE_URL;
      const quittanceBaseUrl = process.env.PROGRES_QUITTANCE_BASE_URL;

      if (!uuid || !username || !password) {
        return await ctx.reply(
          "Server is missing PROGRES env vars: PROGRES_UUID, PROGRES_USER, PROGRES_PASS"
        );
      }

      const full = await fetchProgresFull({
        uuid,
        username,
        password,
        diaId,
        baseUrl,
        quittanceBaseUrl,
      });

      setCachedFull(chatId, full);

      // Send summary first, then show a menu of sections.
      await sendMarkdownV2Safe(ctx.telegram, chatId, formatSummaryMarkdown(full));
      await ctx.reply("Select a section:", buildSectionsKeyboard());
    } catch (err) {
      logger.error({ err }, "Telegram /check failed");
      await ctx.reply("Error fetching results.");
    }
  });

  bot.action(/^progres:(.+)$/i, async (ctx) => {
    try {
      await ctx.answerCbQuery();
      const chatId = ctx.chat?.id;
      const section = String(ctx?.match?.[1] || "").trim();
      if (!chatId) return;

      const full = getCachedFull(chatId);
      if (!full) {
        await ctx.reply("Session expired. Please run /check again.");
        return;
      }

      const text = formatSectionMarkdown(full, section);
      const fallbackText = formatSectionPlainText(full, section);
      await sendMarkdownV2Safe(ctx.telegram, chatId, text, fallbackText);
    } catch (err) {
      logger.error({ err }, "Telegram section action failed");
      try {
        await ctx.reply("Error.");
      } catch {}
    }
  });

  // Preflight: validates token/connectivity and ensures webhook is disabled.
  (async () => {
    try {
      const me = await bot.telegram.getMe();
      logger.info(
        { username: me?.username, id: me?.id },
        "Telegram bot authenticated"
      );

      // If a webhook is set, long polling can break. Ensure it's removed.
      try {
        const webhookInfo = await bot.telegram.getWebhookInfo();
        if (webhookInfo?.url) {
          logger.warn(
            { url: webhookInfo.url },
            "Webhook is set; deleting it to enable long polling"
          );
        }
        await bot.telegram.deleteWebhook({ drop_pending_updates: true });
      } catch (err) {
        logger.warn({ err }, "Failed to delete webhook (continuing)");
      }

      bot
        .launch({ dropPendingUpdates: true })
        .then(() => {
          logger.info("Telegram bot started (long polling via Telegraf)");
        })
        .catch((err) => {
          // Keep the HTTP server running even if Telegram fails (bad token, conflict, network, etc.)
          logger.error({ err }, "Telegram bot failed to start");
          releaseBotLock(lock.lockPath);
        });
    } catch (err) {
      // Keep the HTTP server running even if Telegram fails (bad token, conflict, network, etc.)
      logger.error({ err }, "Telegram bot failed to start");
      releaseBotLock(lock.lockPath);
    }
  })();

  process.once("SIGINT", () => {
    bot.stop("SIGINT");
    releaseBotLock(lock.lockPath);
  });
  process.once("SIGTERM", () => {
    bot.stop("SIGTERM");
    releaseBotLock(lock.lockPath);
  });
  return bot;
}

module.exports = {
  startTelegramBot,
  formatSummaryMarkdown,
  formatExtrasMarkdown,
  escapeMarkdownV2,
  sendMarkdownV2Safe,
};
