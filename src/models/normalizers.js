function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function noteStatus(note) {
  if (note === null) return "unknown";
  return note >= 10 ? "pass" : "fail";
}

/**
 * Normalizes raw bilans from PROGRES to a dev-friendly shape.
 *
 * Output example:
 * {
 *   semestre: "Semestre 5",
 *   moyenne: 12.86,
 *   modules: [ { ue: "UE ...", name: "Compilation", note: 12.5, status: "pass" } ]
 * }
 */
function normalizeBilans(bilansRaw) {
  if (!Array.isArray(bilansRaw)) return [];

  return bilansRaw.map((bilan) => {
    const semestre =
      bilan?.periodeLibelleFr || bilan?.periodeLibelleAr || "Période";
    const moyenneRaw = toNumber(bilan?.moyenneSemestre);

    const modules = [];
    const ues = Array.isArray(bilan?.bilanUes) ? bilan.bilanUes : [];

    for (const ue of ues) {
      const ueName = ue?.ueLibelleFr || ue?.ueLibelleAr || "UE";
      const mcs = Array.isArray(ue?.bilanMcs) ? ue.bilanMcs : [];
      for (const mc of mcs) {
        const note = toNumber(mc?.moyenneGenerale);
        modules.push({
          ue: ueName,
          name: mc?.mcLibelleFr || mc?.mcLibelleAr || "Module",
          note,
          status: noteStatus(note),
        });
      }
    }

    // Heuristic: if a whole semester comes back as all zeros, it's usually "not published yet"
    // rather than real grades. In that case, treat values as unknown to avoid false "fail".
    const allNotesZeroOrNull =
      modules.length > 0 && modules.every((m) => m.note === null || m.note === 0);
    const pending = moyenneRaw === 0 && allNotesZeroOrNull;

    const moyenne = pending ? null : moyenneRaw;
    const normalizedModules = pending
      ? modules.map((m) =>
          m.note === 0
            ? { ...m, note: null, status: noteStatus(null) }
            : m
        )
      : modules;

    return {
      semestre,
      moyenne,
      pending,
      modules: normalizedModules,
      raw: {
        id: bilan?.id,
      },
    };
  });
}

function normalizeIndividu(individuRaw) {
  if (!individuRaw || typeof individuRaw !== "object") return null;

  return {
    nom: individuRaw?.nomLatin || individuRaw?.nomArabe || individuRaw?.nom,
    prenom:
      individuRaw?.prenomLatin || individuRaw?.prenomArabe || individuRaw?.prenom,
    dateNaissance: individuRaw?.dateNaissance,
    sexe: individuRaw?.sexe,
    raw: individuRaw,
  };
}

module.exports = { normalizeBilans, normalizeIndividu };
