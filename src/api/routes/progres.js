const express = require("express");

const { ProgresClient } = require("../../services/progres/ProgresClient");
const { fetchProgresSummary, fetchProgresFull } = require("../../services/progres/progresService");
const { ProgresError } = require("../../utils/errors");

const progresRouter = express.Router();

function pickProgresToken(req) {
  const header = req.headers["x-progres-token"];
  if (typeof header === "string" && header.trim()) return header.trim();

  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.trim() && !auth.startsWith("Bearer ")) {
    // PROGRES token is usually sent as raw string in Authorization.
    return auth.trim();
  }

  if (typeof req.query.token === "string" && req.query.token.trim()) {
    return req.query.token.trim();
  }

  return undefined;
}

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

progresRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const { username, password, baseUrl } = req.body || {};
    const client = new ProgresClient({ username, password, baseUrl });
    const token = await client.login();
    res.json({ token });
  })
);

progresRouter.post(
  "/summary",
  asyncHandler(async (req, res) => {
    const token = pickProgresToken(req);
    const { uuid, username, password, diaId, baseUrl } = req.body || {};

    const summary = await fetchProgresSummary({
      uuid,
      username,
      password,
      diaId,
      baseUrl,
      token,
    });

    // Don’t return bilansRaw by default (too noisy)
    res.json({
      uuid: summary.uuid,
      token: summary.token,
      individu: summary.individu,
      diaId: summary.diaId,
      dias: summary.dias,
      bilans: summary.bilans,
    });
  })
);

progresRouter.post(
  "/full",
  asyncHandler(async (req, res) => {
    const token = pickProgresToken(req);
    const { uuid, username, password, diaId, baseUrl, quittanceBaseUrl } =
      req.body || {};

    const full = await fetchProgresFull({
      uuid,
      username,
      password,
      diaId,
      baseUrl,
      quittanceBaseUrl,
      token,
    });

    res.json(full);
  })
);

progresRouter.use((err, _req, res, _next) => {
  if (err?.name === "ProgresError") {
    const status = err.status || 502;
    return res.status(status).json({
      error: err.name,
      message: err.message,
      status,
      code: err.code,
      details: err.details,
    });
  }

  const status = err?.status || 500;
  return res.status(status).json({
    error: "InternalError",
    message: err?.message || "Unexpected error",
    status,
  });
});

module.exports = { progresRouter };
