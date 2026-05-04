const { ProgresClient } = require("./ProgresClient");
const { normalizeBilans, normalizeIndividu } = require("../../models/normalizers");
const { ProgresError } = require("../../utils/errors");

function pickDiaId(dias, preferredDiaId) {
  if (preferredDiaId) return preferredDiaId;
  if (!Array.isArray(dias) || dias.length === 0) return null;
  return dias[0]?.id ?? null;
}

function findDia(dias, diaId) {
  if (!Array.isArray(dias) || dias.length === 0) return null;
  if (!diaId) return dias[0] || null;
  return dias.find((d) => String(d?.id) === String(diaId)) || dias[0] || null;
}

function cardOfferId(card) {
  return (
    card?.ouvertureOffreFormationId ??
    card?.ouvertureOffreFormation?.id ??
    card?.offreFormationId ??
    card?.offerId ??
    null
  );
}

function cardLevelId(card) {
  return card?.niveauId ?? card?.niveau?.id ?? card?.levelId ?? null;
}

/**
 * Fetches a full summary (dias + bilans + individu) and normalizes bilans.
 * @param {{
 *  uuid: string,
 *  username?: string,
 *  password?: string,
 *  token?: string,
 *  diaId?: string|number,
 *  baseUrl?: string,
 * }} params
 */
async function fetchProgresSummary(params) {
  const { uuid, username, password, token, diaId, baseUrl } = params || {};
  if (!uuid) {
    throw new ProgresError("Missing uuid", { status: 400, code: "MISSING_UUID" });
  }

  const client = new ProgresClient({ baseUrl, username, password, token });

  const [dias, individu] = await Promise.all([
    client.getDias(uuid),
    client.getIndividu(uuid).catch(() => null),
  ]);

  const selectedDiaId = pickDiaId(dias, diaId);
  if (!selectedDiaId) {
    return {
      uuid,
      token: client.token,
      individu: normalizeIndividu(individu),
      dias,
      diaId: null,
      bilansRaw: [],
      bilans: [],
    };
  }

  const bilansRaw = await client.getBilans(uuid, selectedDiaId);
  const bilans = normalizeBilans(bilansRaw);

  return {
    uuid,
    token: client.token,
    individu: normalizeIndividu(individu),
    dias,
    diaId: selectedDiaId,
    bilansRaw,
    bilans,
  };
}

/**
 * Fetches a richer payload aligned with the Kotlin reference app:
 * - transport, accommodation, CC/exam grades, academic decision
 * - groups, subjects, subject schedule, exam schedule
 * - current academic year + periods
 * - quitus (quittance) + debts (best-effort)
 *
 * @param {{
 *  uuid: string,
 *  username?: string,
 *  password?: string,
 *  token?: string,
 *  diaId?: string|number,
 *  baseUrl?: string,
 *  quittanceBaseUrl?: string,
 * }} params
 */
async function fetchProgresFull(params) {
  const { uuid, username, password, token, diaId, baseUrl, quittanceBaseUrl } =
    params || {};
  if (!uuid) {
    throw new ProgresError("Missing uuid", {
      status: 400,
      code: "MISSING_UUID",
    });
  }

  const client = new ProgresClient({
    baseUrl,
    quittanceBaseUrl,
    username,
    password,
    token,
  });

  const [dias, individu] = await Promise.all([
    client.getDias(uuid),
    client.getIndividu(uuid).catch(() => null),
  ]);

  const selectedDiaId = pickDiaId(dias, diaId);
  const selectedCard = findDia(dias, selectedDiaId);

  const base = {
    uuid,
    token: client.token,
    auth: client.auth,
    individu: normalizeIndividu(individu),
    dias,
    diaId: selectedDiaId,
    selectedCard,
  };

  if (!selectedDiaId) {
    return {
      ...base,
      bilansRaw: [],
      bilans: [],
      extras: {
        transportState: null,
        accommodationRequests: [],
        examGrades: [],
        ccGrades: [],
        academicDecision: null,
        groups: [],
        subjects: [],
        subjectSchedule: [],
        examSchedule: [],
        currentAcademicYear: null,
        academicPeriods: [],
        academicVacations: [],
        discharge: null,
        debts: [],
      },
    };
  }

  const offerId = cardOfferId(selectedCard);
  const levelId = cardLevelId(selectedCard);

  const extrasErrors = [];
  const bestEffort = (name, promise, fallback) =>
    Promise.resolve(promise).catch((err) => {
      extrasErrors.push({
        name,
        message: err?.message || String(err),
        code: err?.code,
        status: err?.status,
      });
      return fallback;
    });

  const bilansRawPromise = client.getBilans(uuid, selectedDiaId);
  const transportPromise = bestEffort(
    "transport",
    client.getTransportState(uuid, selectedDiaId),
    null
  );
  const accommodationPromise = bestEffort(
    "accommodation",
    client.getAccommodationRequests(uuid),
    []
  );
  const examGradesPromise = bestEffort(
    "examGrades",
    client.getExamGrades(selectedDiaId),
    []
  );
  const ccGradesPromise = bestEffort(
    "ccGrades",
    client.getCCGrades(selectedDiaId),
    []
  );
  const decisionPromise = bestEffort(
    "academicDecision",
    client.getAcademicDecision(uuid, selectedDiaId),
    null
  );
  const groupsPromise = bestEffort("groups", client.getGroups(selectedDiaId), []);
  const subjectSchedulePromise = bestEffort(
    "subjectSchedule",
    client.getSubjectSchedule(selectedDiaId),
    []
  );
  const currentYearPromise = bestEffort(
    "currentAcademicYear",
    client.getCurrentAcademicYear(),
    null
  );
  const dischargePromise = bestEffort(
    "quitus",
    client.getDischargeState(uuid),
    null
  );
  const debtsPromise = bestEffort("debts", client.getDebts(uuid), []);

  const subjectsPromise = offerId && levelId
    ? bestEffort("subjects", client.getSubjects(offerId, levelId), [])
    : Promise.resolve([]);

  const examSchedulePromise = offerId && levelId
    ? bestEffort("examSchedule", client.getExamSchedule(offerId, levelId), [])
    : Promise.resolve([]);

  const academicPeriodsPromise = levelId
    ? bestEffort("academicPeriods", client.getAcademicPeriods(levelId), [])
    : Promise.resolve([]);

  // Vacations endpoint often returns 403; best-effort only.
  const academicVacationsPromise = bestEffort(
    "academicVacations",
    client.getAcademicVacations(uuid),
    []
  );

  const [
    bilansRaw,
    transportState,
    accommodationRequests,
    examGrades,
    ccGrades,
    academicDecision,
    groups,
    subjects,
    subjectSchedule,
    examSchedule,
    currentAcademicYear,
    academicPeriods,
    academicVacations,
    discharge,
    debts,
  ] = await Promise.all([
    bilansRawPromise,
    transportPromise,
    accommodationPromise,
    examGradesPromise,
    ccGradesPromise,
    decisionPromise,
    groupsPromise,
    subjectsPromise,
    subjectSchedulePromise,
    examSchedulePromise,
    currentYearPromise,
    academicPeriodsPromise,
    academicVacationsPromise,
    dischargePromise,
    debtsPromise,
  ]);

  const bilans = normalizeBilans(bilansRaw);

  return {
    ...base,
    token: client.token,
    auth: client.auth,
    bilansRaw,
    bilans,
    extras: {
      offerId,
      levelId,
      errors: extrasErrors,
      transportState,
      accommodationRequests,
      examGrades,
      ccGrades,
      academicDecision,
      groups,
      subjects,
      subjectSchedule,
      examSchedule,
      currentAcademicYear,
      academicPeriods,
      academicVacations,
      discharge,
      debts,
    },
  };
}

/**
 * Lightweight fetch for auto-check: only bilans + CC grades + exam grades.
 * This avoids hitting optional endpoints (quitus, vacations, schedules, etc.)
 * on frequent polling intervals.
 *
 * @param {{
 *  uuid: string,
 *  username?: string,
 *  password?: string,
 *  token?: string,
 *  diaId?: string|number,
 *  baseUrl?: string,
 * }} params
 */
async function fetchProgresCcExam(params) {
  const { uuid, username, password, token, diaId, baseUrl } = params || {};
  if (!uuid) {
    throw new ProgresError("Missing uuid", {
      status: 400,
      code: "MISSING_UUID",
    });
  }

  const client = new ProgresClient({ baseUrl, username, password, token });

  const dias = await client.getDias(uuid);
  const selectedDiaId = pickDiaId(dias, diaId);
  if (!selectedDiaId) {
    return {
      uuid,
      token: client.token,
      dias,
      diaId: null,
      bilansRaw: [],
      ccGrades: [],
      examGrades: [],
    };
  }

  const [bilansRaw, ccGrades, examGrades] = await Promise.all([
    client.getBilans(uuid, selectedDiaId),
    client.getCCGrades(selectedDiaId).catch(() => []),
    client.getExamGrades(selectedDiaId).catch(() => []),
  ]);

  return {
    uuid,
    token: client.token,
    dias,
    diaId: selectedDiaId,
    bilansRaw,
    ccGrades,
    examGrades,
  };
}

module.exports = { fetchProgresSummary, fetchProgresFull, fetchProgresCcExam };
