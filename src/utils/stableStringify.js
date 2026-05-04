function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    (value.constructor === Object || Object.getPrototypeOf(value) === null)
  );
}

function stableSerialize(value) {
  if (Array.isArray(value)) {
    return value.map(stableSerialize);
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    const out = {};
    for (const k of keys) out[k] = stableSerialize(value[k]);
    return out;
  }
  return value;
}

function stableStringify(value) {
  return JSON.stringify(stableSerialize(value));
}

module.exports = { stableStringify };
