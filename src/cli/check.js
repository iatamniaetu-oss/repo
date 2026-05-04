require("dotenv").config();

const { runAutoCheckOnce } = require("../services/scheduler/autoCheck");
const { logger } = require("../utils/logger");

async function main() {
  const result = await runAutoCheckOnce({ bot: null });
  logger.info({ result }, "Check finished");
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exitCode = 1;
});
