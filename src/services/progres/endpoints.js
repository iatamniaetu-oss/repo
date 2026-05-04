const DEFAULT_BASE_URL = "https://progres.mesrs.dz";
const DEFAULT_QUITTANCE_BASE_URL = "https://quittance.mesrs.dz";

function withBase(baseUrl, path) {
  return `${baseUrl.replace(/\/$/, "")}${path}`;
}

module.exports = {
  DEFAULT_BASE_URL,
  DEFAULT_QUITTANCE_BASE_URL,
  withBase,
  paths: {
    login: "/api/authentication/v1/",

    // Media (base64 text payload; decoded client-side)
    studentPhoto: (uuid) => `/api/infos/image/${uuid}`,
    establishmentLogo: (establishmentId) =>
      `/api/infos/logoEtablissement/${establishmentId}`,

    // Student / enrollment
    dias: (uuid) => `/api/infos/bac/${uuid}/dias`,
    bilans: (uuid, idDia) =>
      `/api/infos/bac/${uuid}/dias/${idDia}/periode/bilans`,
    individu: (uuid) => `/api/infos/bac/${uuid}/individu`,
    transportState: (uuid, cardId) => `/api/infos/demandeTransport/${uuid}/${cardId}`,
    accommodationRequests: (uuid) => `/api/infos/bac/${uuid}/demandesHebregement`,

    // Grades
    examGrades: (cardId) => `/api/infos/planningSession/dia/${cardId}/noteExamens`,
    ccGrades: (cardId) => `/api/infos/controleContinue/dia/${cardId}/notesCC`,
    academicDecision: (uuid, cardId) => `/api/infos/bac/${uuid}/dia/${cardId}/annuel/bilan`,

    // Planning / schedule / groups / subjects
    examSchedule: (offerId, levelId) => `/api/infos/Examens/${offerId}/niveau/${levelId}/examens`,
    groups: (cardId) => `/api/infos/dia/${cardId}/groups`,
    subjects: (offerId, levelId) =>
      `/api/infos/offreFormation/${offerId}/niveau/${levelId}/Coefficients`,
    subjectSchedule: (cardId) => `/api/infos/seanceEmploi/inscription/${cardId}`,

    // Academic years / periods
    // NOTE: Some deployments accept multiple casings, but this one is confirmed working.
    currentAcademicYear: "/api/infos/AnneeAcademiqueEncours",
    academicPeriods: (levelId) => `/api/infos/niveau/${levelId}/periodes`,
    academicVacations: (uuid) => `/api/infos/congeacademiques/${uuid}`,

    // Quittance / quitus (different host; no auth in reference app)
    discharge: (uuid) => `/api/${uuid}/qitus`,

    // Debts (present in reference app; schema not fully confirmed)
    debts: (uuid) => `/api/infos/dettes/${uuid}`,
  },
};
