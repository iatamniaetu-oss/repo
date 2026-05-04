function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Simple retry helper with exponential backoff.
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{
 *   retries?: number,
 *   minTimeoutMs?: number,
 *   factor?: number,
 *   shouldRetry?: (err: any) => boolean,
 *   onRetry?: (err: any, attempt: number) => void
 * }} [options]
 * @returns {Promise<T>}
 */
async function retry(fn, options = {}) {
  const retries = options.retries ?? 3;
  const minTimeoutMs = options.minTimeoutMs ?? 300;
  const factor = options.factor ?? 2;
  const shouldRetry =
    options.shouldRetry ??
    ((err) => {
      const status = err?.status || err?.response?.status;
      return (
        status === 429 ||
        status >= 500 ||
        err?.code === "ECONNRESET" ||
        err?.code === "ETIMEDOUT" ||
        err?.code === "ENOTFOUND"
      );
    });

  let attempt = 0;
  // attempt=0 means first try
  // attempt=1..retries means retries
  // total tries = retries + 1
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= retries || !shouldRetry(err)) {
        throw err;
      }
      attempt += 1;
      options.onRetry?.(err, attempt);
      const delay = minTimeoutMs * Math.pow(factor, attempt - 1);
      await sleep(delay);
    }
  }
}

module.exports = { retry };
