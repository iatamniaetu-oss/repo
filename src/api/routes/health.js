const express = require("express");

const healthRouter = express.Router();

healthRouter.get("/", (_req, res) => {
  res.json({ ok: true, service: "progres-bot", ts: new Date().toISOString() });
});

module.exports = { healthRouter };
