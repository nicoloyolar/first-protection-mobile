"use strict";

// RTDB en memoria con lo que usan security.js y watchdog.js: get(), set(),
// remove(), push(), transaction() y orderByChild().equalTo()/endAt().get().
// La transaccion llama al update con el valor actual (null si no existe);
// devolver undefined aborta, igual que el SDK real.
function fakeDb(initial = {}) {
  const data = JSON.parse(JSON.stringify(initial));
  const keysOf = (path) => path.split("/").filter(Boolean);
  const read = (path) => keysOf(path).reduce((node, key) => (node == null ? undefined : node[key]), data);
  const write = (path, value) => {
    const keys = keysOf(path);
    const last = keys.pop();
    const parents = [];
    let node = data;
    for (const key of keys) {
      parents.push([node, key]);
      node = node[key] = node[key] || {};
    }
    if (value !== null) {
      node[last] = JSON.parse(JSON.stringify(value));
      return;
    }
    delete node[last];
    // Como RTDB: un nodo que queda vacio deja de existir.
    for (const [parent, key] of parents.reverse()) {
      if (Object.keys(parent[key]).length) break;
      delete parent[key];
    }
  };
  const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
  const snapshot = (value) => ({ val: () => clone(value), exists: () => value !== undefined && value !== null });
  const query = (path, child, matches) => ({
    get: async () => {
      const result = {};
      for (const [key, value] of Object.entries(read(path) || {})) {
        if (value && matches(value[child])) result[key] = value;
      }
      return snapshot(Object.keys(result).length ? result : null);
    },
  });
  let pushId = 0;

  return {
    data,
    ref(path = "") {
      return {
        get: async () => snapshot(read(path)),
        set: async (value) => write(path, value),
        remove: async () => write(path, null),
        push: async (value) => write(`${path}/push${String(pushId++).padStart(4, "0")}`, value),
        transaction: async (update) => {
          const next = update(clone(read(path)));
          if (next === undefined) return { committed: false };
          write(path, next);
          return { committed: true };
        },
        orderByChild: (child) => ({
          equalTo: (expected) => query(path, child, (value) => value === expected),
          endAt: (max) => query(path, child, (value) => typeof value === "number" && value <= max),
        }),
      };
    },
  };
}

module.exports = { fakeDb };
