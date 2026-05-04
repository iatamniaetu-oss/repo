require("dotenv").config();

const { startApp } = require("./src/app");

startApp().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("Fatal startup error:", err);
  process.exitCode = 1;
});