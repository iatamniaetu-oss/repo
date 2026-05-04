class ProgresError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string, details?: any }} [options]
   */
  constructor(message, options = {}) {
    super(message);
    this.name = "ProgresError";
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
  }
}

module.exports = { ProgresError };
