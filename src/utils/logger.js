const pino = require("pino");

function createLogger() {
  const level = process.env.LOG_LEVEL || "info";
  return pino({
    level,
    transport:
      process.env.NODE_ENV !== "production"
        ? {
            target: "pino-pretty",
            options: { colorize: true, translateTime: "SYS:standard" },
          }
        : undefined,
  });
}

const logger = createLogger();

module.exports = { logger, createLogger };
