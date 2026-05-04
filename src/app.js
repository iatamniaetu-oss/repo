const path = require("path");

const express = require("express");
const cors = require("cors");

const { logger } = require("./utils/logger");
const { createApiRouter } = require("./api/router");
const { startTelegramBot } = require("./services/telegram/telegramBot");
const { startAutoCheck } = require("./services/scheduler/autoCheck");

async function startApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  // API
  app.use("/api", createApiRouter());

  // Dashboard (static)
  app.use(
    "/",
    express.static(path.join(__dirname, "web"), {
      index: "index.html",
    })
  );

  const port = Number(process.env.PORT || 3000);
  const server = await new Promise((resolve) => {
    const s = app.listen(port, () => resolve(s));
  });

  logger.info({ port }, "HTTP server started");

  // Telegram bot (optional)
  const bot = startTelegramBot();

  // Auto-check (optional)
  startAutoCheck({ bot });

  return { app, server, bot };
}

module.exports = { startApp };
