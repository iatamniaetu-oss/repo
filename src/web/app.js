function $(id) {
  return document.getElementById(id);
}

function setStatus(text, kind = "info") {
  const el = $("status");
  el.textContent = text;
  el.className = kind === "error" ? "status error" : "status";
}

function noteClass(note) {
  if (note === null || note === undefined) return "note unknown";
  return note >= 10 ? "note ok" : "note bad";
}

function semesterClass(title) {
  const value = String(title || "").toLowerCase();
  if (value.includes("6")) return "semester semester-s6";
  if (value.includes("5")) return "semester semester-s5";
  return "semester";
}

function noteBadge(note) {
  if (note === null || note === undefined) return "pending";
  return note >= 10 ? "pass" : "fail";
}

function createSemesterCard(sem) {
  const card = document.createElement("article");
  card.className = `card ${semesterClass(sem.semestre)}`;

  const moyenne = sem.moyenne === null || sem.moyenne === undefined ? "—" : sem.moyenne;
  const mods = Array.isArray(sem.modules) ? sem.modules : [];
  const passed = mods.filter((m) => m.note !== null && m.note !== undefined && m.note >= 10).length;
  const pending = mods.filter((m) => m.note === null || m.note === undefined).length;

  const list = mods
    .map((m) => {
      const note = m.note === null ? "—" : m.note;
      const badge = noteBadge(m.note);
      const ue = m.ue ? `<div class="item-ue">${m.ue}</div>` : "";
      return `
        <li class="item">
          <div class="item-main">
            <div class="item-name">${m.name}</div>
            ${ue}
          </div>
          <div class="note-wrap">
            <span class="status-pill ${badge}">${badge === "pending" ? "Pending" : note}</span>
          </div>
        </li>
      `;
    })
    .join("");

  card.innerHTML = `
    <div class="card-head">
      <div>
        <div class="eyebrow">Semester</div>
        <div class="title">${sem.semestre}</div>
      </div>
      <div class="metrics">
        <span class="metric">Moyenne <strong>${moyenne}</strong></span>
        <span class="metric">Passed <strong>${passed}</strong></span>
        <span class="metric">Pending <strong>${pending}</strong></span>
      </div>
    </div>
    <ul class="list">${list}</ul>
  `;

  return card;
}

function render(summary) {
  const container = $("content");
  container.innerHTML = "";

  const header = document.createElement("div");
  header.className = "card profile";
  const name = summary?.individu
    ? `${summary.individu.prenom || ""} ${summary.individu.nom || ""}`.trim()
    : "";
  header.innerHTML = `
    <div class="row profile-row">
      <div>
        <div class="eyebrow">Student</div>
        <div class="title">${name || "—"}</div>
        <div class="subtle">Your academic data grouped by semester</div>
      </div>
      <div class="hero-chip">DIA: ${summary.diaId || "—"}</div>
    </div>
  `;
  container.appendChild(header);

  const bilans = Array.isArray(summary?.bilans) ? summary.bilans : [];
  if (bilans.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No results available yet.";
    container.appendChild(empty);
    return;
  }

  for (const sem of bilans) {
    container.appendChild(createSemesterCard(sem));
  }
}

async function fetchSummary({ username, password, uuid }) {
  const res = await fetch("/api/progres/summary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password, uuid }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.message || "Request failed");
  return data;
}

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();

  const username = $("username").value.trim();
  const password = $("password").value;
  const uuid = $("uuid").value.trim();

  setStatus("Loading…");

  try {
    const summary = await fetchSummary({ username, password, uuid });
    setStatus("Loaded.");
    render(summary);
  } catch (err) {
    setStatus(err.message || "Error", "error");
  }
});
