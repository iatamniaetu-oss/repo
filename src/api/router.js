const express = require("express");

const { healthRouter } = require("./routes/health");
const { progresRouter } = require("./routes/progres");

function createApiRouter() {
  const router = express.Router();

  router.use("/health", healthRouter);
  router.use("/progres", progresRouter);

  return router;
}

module.exports = { createApiRouter };
