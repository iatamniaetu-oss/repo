const axios = require("axios");

const { retry } = require("../../utils/retry");
const { logger } = require("../../utils/logger");
const { ProgresError } = require("../../utils/errors");
const {
  DEFAULT_BASE_URL,
  DEFAULT_QUITTANCE_BASE_URL,
  withBase,
  paths,
} = require("./endpoints");

class ProgresClient {
  /**
   * @param {{
   *  baseUrl?: string,
   *  username?: string,
   *  password?: string,
   *  token?: string,
   *  timeoutMs?: number,
   * }} [options]
   */
  constructor(options = {}) {
    this.baseUrl = options.baseUrl || DEFAULT_BASE_URL;
    this.quittanceBaseUrl =
      options.quittanceBaseUrl || DEFAULT_QUITTANCE_BASE_URL;
    this.username = options.username;
    this.password = options.password;
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? 15000;

    // Full auth payload from /api/authentication/v1/ (token + ids)
    this.auth = options.auth;

    this.http = axios.create({
      timeout: this.timeoutMs,
      headers: {
        "User-Agent": "progres-client/1.0",
        Accept: "application/json",
      },
    });
  }

  setCredentials({ username, password }) {
    this.username = username;
    this.password = password;
  }

  setToken(token) {
    this.token = token;
  }

  setAuth(auth) {
    this.auth = auth;
    if (auth?.token) this.token = auth.token;
  }

  async login() {
    if (!this.username || !this.password) {
      throw new ProgresError("Missing PROGRES credentials (username/password)", {
        status: 400,
        code: "MISSING_CREDENTIALS",
      });
    }

    const url = withBase(this.baseUrl, paths.login);
    const res = await retry(
      async () => {
        try {
          return await this.http.post(url, {
            username: this.username,
            password: this.password,
          });
        } catch (err) {
          throw this._normalizeAxiosError(err);
        }
      },
      {
        retries: 2,
        onRetry: (err, attempt) =>
          logger.warn({ err, attempt }, "Retrying PROGRES login"),
      }
    );

    const token = res?.data?.token;
    if (!token) {
      throw new ProgresError("Login succeeded but token is missing", {
        status: 502,
        code: "TOKEN_MISSING",
        details: res?.data,
      });
    }

    this.token = token;
    this.auth = res?.data;
    return token;
  }

  async ensureToken() {
    if (this.token) return this.token;
    return this.login();
  }

  async getDias(uuid) {
    if (!uuid) {
      throw new ProgresError("Missing bac uuid", {
        status: 400,
        code: "MISSING_UUID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.dias(uuid));
    return this._getJson(url, token, { empty: "array" });
  }

  async getBilans(uuid, idDia) {
    if (!uuid || !idDia) {
      throw new ProgresError("Missing uuid or idDia", {
        status: 400,
        code: "MISSING_PARAMS",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.bilans(uuid, idDia));
    return this._getJson(url, token, { empty: "array" });
  }

  async getIndividu(uuid) {
    if (!uuid) {
      throw new ProgresError("Missing bac uuid", {
        status: 400,
        code: "MISSING_UUID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.individu(uuid));
    return this._getJson(url, token, { empty: "null" });
  }

  async getStudentPhoto(uuid) {
    if (!uuid) {
      throw new ProgresError("Missing bac uuid", {
        status: 400,
        code: "MISSING_UUID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.studentPhoto(uuid));
    const base64Text = await this._getText(url, token, {
      accept: "image/jpeg",
      empty: "null",
    });
    if (!base64Text) return null;
    return Buffer.from(String(base64Text).trim(), "base64");
  }

  async getEstablishmentLogo(establishmentId) {
    const id = establishmentId ?? this.auth?.establishmentId;
    if (!id) {
      throw new ProgresError("Missing establishmentId", {
        status: 400,
        code: "MISSING_ESTABLISHMENT_ID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.establishmentLogo(id));
    const base64Text = await this._getText(url, token, {
      accept: "image/jpeg",
      empty: "null",
    });
    if (!base64Text) return null;
    return Buffer.from(String(base64Text).trim(), "base64");
  }

  async getTransportState(uuid, cardId) {
    if (!uuid || !cardId) {
      throw new ProgresError("Missing uuid or cardId", {
        status: 400,
        code: "MISSING_PARAMS",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.transportState(uuid, cardId));
    return this._getJson(url, token, { empty: "null" });
  }

  async getAccommodationRequests(uuid) {
    if (!uuid) {
      throw new ProgresError("Missing bac uuid", {
        status: 400,
        code: "MISSING_UUID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.accommodationRequests(uuid));
    try {
      return await this._getJson(url, token, { empty: "array" });
    } catch (err) {
      // Reference app returns empty list on failures here.
      logger.warn({ err }, "Accommodation requests failed; returning empty list");
      return [];
    }
  }

  async getExamGrades(cardId) {
    if (!cardId) {
      throw new ProgresError("Missing cardId", {
        status: 400,
        code: "MISSING_CARD_ID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.examGrades(cardId));
    return this._getJson(url, token, { empty: "array" });
  }

  async getCCGrades(cardId) {
    if (!cardId) {
      throw new ProgresError("Missing cardId", {
        status: 400,
        code: "MISSING_CARD_ID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.ccGrades(cardId));
    return this._getJson(url, token, { empty: "array" });
  }

  async getAcademicDecision(uuid, cardId) {
    if (!uuid || !cardId) {
      throw new ProgresError("Missing uuid or cardId", {
        status: 400,
        code: "MISSING_PARAMS",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.academicDecision(uuid, cardId));
    const data = await this._getJson(url, token, { empty: "array" });
    return Array.isArray(data) && data.length > 0 ? data[0] : null;
  }

  async getExamSchedule(offerId, levelId) {
    if (!offerId || !levelId) {
      throw new ProgresError("Missing offerId or levelId", {
        status: 400,
        code: "MISSING_PARAMS",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.examSchedule(offerId, levelId));
    return this._getJson(url, token, { empty: "array" });
  }

  async getGroups(cardId) {
    if (!cardId) {
      throw new ProgresError("Missing cardId", {
        status: 400,
        code: "MISSING_CARD_ID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.groups(cardId));
    return this._getJson(url, token, { empty: "array" });
  }

  async getSubjects(offerId, levelId) {
    if (!offerId || !levelId) {
      throw new ProgresError("Missing offerId or levelId", {
        status: 400,
        code: "MISSING_PARAMS",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.subjects(offerId, levelId));
    return this._getJson(url, token, { empty: "array" });
  }

  async getSubjectSchedule(cardId) {
    if (!cardId) {
      throw new ProgresError("Missing cardId", {
        status: 400,
        code: "MISSING_CARD_ID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.subjectSchedule(cardId));
    return this._getJson(url, token, { empty: "array" });
  }

  async getCurrentAcademicYear() {
    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.currentAcademicYear);
    return this._getJson(url, token, { empty: "null" });
  }

  async getAcademicPeriods(levelId) {
    if (!levelId) {
      throw new ProgresError("Missing levelId", {
        status: 400,
        code: "MISSING_LEVEL_ID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.academicPeriods(levelId));
    return this._getJson(url, token, { empty: "array" });
  }

  async getAcademicVacations(uuid) {
    if (!uuid) {
      throw new ProgresError("Missing bac uuid", {
        status: 400,
        code: "MISSING_UUID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.academicVacations(uuid));
    return this._getJson(url, token, { empty: "array" });
  }

  async getDischargeState(uuid) {
    if (!uuid) {
      throw new ProgresError("Missing bac uuid", {
        status: 400,
        code: "MISSING_UUID",
      });
    }

    const url = withBase(this.quittanceBaseUrl, paths.discharge(uuid));
    const data = await this._getJson(url, null, {
      empty: "array",
      noAuth: true,
    });
    return Array.isArray(data) && data.length > 0 ? data[0] : null;
  }

  async getDebts(uuid) {
    if (!uuid) {
      throw new ProgresError("Missing bac uuid", {
        status: 400,
        code: "MISSING_UUID",
      });
    }

    const token = await this.ensureToken();
    const url = withBase(this.baseUrl, paths.debts(uuid));
    return this._getJson(url, token, { empty: "array" });
  }

  async _getText(url, token, { accept, empty = "null", noAuth = false } = {}) {
    const doRequest = async (forceRelogin = false) => {
      if (!noAuth && forceRelogin) {
        this.token = undefined;
        await this.login();
        token = this.token;
      }

      return await retry(
        async () => {
          try {
            const res = await this.http.get(url, {
              responseType: "text",
              headers: {
                ...(accept ? { Accept: accept } : null),
                ...(noAuth
                  ? null
                  : {
                      authorization: token,
                    }),
              },
            });

            const data = res?.data;
            if (typeof data === "string" && data.trim() === "") {
              return null;
            }
            return data;
          } catch (err) {
            throw this._normalizeAxiosError(err);
          }
        },
        {
          retries: 3,
          onRetry: (err, attempt) =>
            logger.warn({ err, attempt }, "Retrying PROGRES request"),
        }
      );
    };

    try {
      return await doRequest(false);
    } catch (err) {
      const status = err?.status;
      if (!noAuth && status === 401 && this.username && this.password) {
        return await doRequest(true);
      }
      throw err;
    }
  }

  async _getJson(url, token, { empty = "null", noAuth = false } = {}) {
    const doRequest = async (forceRelogin = false) => {
      if (!noAuth && forceRelogin) {
        this.token = undefined;
        await this.login();
        token = this.token;
      }

      return await retry(
        async () => {
          try {
            const res = await this.http.get(url, {
              headers: {
                // PROGRES expects raw token in Authorization
                ...(noAuth
                  ? null
                  : {
                      authorization: token,
                    }),
              },
            });

            const data = res?.data;
            const isBlankString =
              typeof data === "string" && data.trim().length === 0;

            if (data === undefined || data === null || isBlankString) {
              if (empty === "array") return [];
              if (empty === "null") return null;
              return data;
            }

            return data;
          } catch (err) {
            throw this._normalizeAxiosError(err);
          }
        },
        {
          retries: 3,
          onRetry: (err, attempt) =>
            logger.warn({ err, attempt }, "Retrying PROGRES request"),
        }
      );
    };

    try {
      return await doRequest(false);
    } catch (err) {
      const status = err?.status;
      if (!noAuth && status === 401 && this.username && this.password) {
        // Token likely expired; relogin once
        return await doRequest(true);
      }
      throw err;
    }
  }

  _normalizeAxiosError(err) {
    if (err?.name === "ProgresError") return err;

    const status = err?.response?.status;
    const details = err?.response?.data;
    const message =
      details?.message ||
      details?.error ||
      err?.message ||
      "Unknown PROGRES error";

    return new ProgresError(message, {
      status,
      code: err?.code,
      details,
    });
  }
}

module.exports = { ProgresClient };
