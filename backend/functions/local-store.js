const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function ensureCollection(state, name) {
  if (!state[name]) state[name] = {};
  return state[name];
}

function makeSnapshot(id, record) {
  return {
    id,
    exists: record !== undefined,
    data: () => (record === undefined ? undefined : clone(record)),
  };
}

function createLocalDb(filePath) {
  const dir = path.dirname(filePath);
  let state = {};
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (parsed && typeof parsed === "object") state = parsed;
    } catch {
      state = {};
    }
  }

  let writeQueue = Promise.resolve();

  function persist(snapshotState) {
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshotState, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
  }

  function enqueue(work) {
    const next = writeQueue.then(work, work);
    writeQueue = next.catch(() => {});
    return next;
  }

  function buildDocRef(stateSource, collectionName, id) {
    const docId = id || crypto.randomUUID().replace(/-/g, "").slice(0, 20);
    return {
      id: docId,
      collectionName,
      async get() {
        const current = stateSource();
        const record = current[collectionName]?.[docId];
        return makeSnapshot(docId, record);
      },
      async set(data, options) {
        return enqueue(() => {
          const collection = ensureCollection(state, collectionName);
          if (options?.merge && collection[docId]) {
            collection[docId] = { ...collection[docId], ...clone(data) };
          } else {
            collection[docId] = clone(data);
          }
          persist(state);
        });
      },
      async update(patch) {
        return enqueue(() => {
          const collection = ensureCollection(state, collectionName);
          if (!collection[docId]) {
            throw new Error(`Document ${collectionName}/${docId} does not exist.`);
          }
          collection[docId] = { ...collection[docId], ...clone(patch) };
          persist(state);
        });
      },
    };
  }

  function buildQuery(collectionName, filters = [], ordering = null, maxCount = null) {
    return {
      where(field, op, value) {
        if (op !== "==") throw new Error(`Unsupported query operator: ${op}`);
        return buildQuery(collectionName, [...filters, { field, value }], ordering, maxCount);
      },
      orderBy(field, direction = "asc") {
        return buildQuery(collectionName, filters, { field, direction }, maxCount);
      },
      limit(count) {
        return buildQuery(collectionName, filters, ordering, count);
      },
      async get() {
        const entries = Object.entries(state[collectionName] || {}).filter(([, doc]) =>
          filters.every(({ field, value }) => doc?.[field] === value),
        );
        if (ordering) {
          const dir = ordering.direction === "desc" ? -1 : 1;
          entries.sort(([, a], [, b]) => {
            const first = a?.[ordering.field] ?? "";
            const second = b?.[ordering.field] ?? "";
            if (first === second) return 0;
            return first > second ? dir : -dir;
          });
        }
        const sliced = typeof maxCount === "number" ? entries.slice(0, maxCount) : entries;
        return {
          docs: sliced.map(([id, doc]) => makeSnapshot(id, doc)),
        };
      },
    };
  }

  return {
    collection(collectionName) {
      return {
        doc(id) {
          return buildDocRef(() => state, collectionName, id);
        },
        where(field, op, value) {
          return buildQuery(collectionName).where(field, op, value);
        },
        orderBy(field, direction) {
          return buildQuery(collectionName).orderBy(field, direction);
        },
        limit(count) {
          return buildQuery(collectionName).limit(count);
        },
      };
    },
    runTransaction(fn) {
      return enqueue(async () => {
        const draft = clone(state);
        const transaction = {
          async get(ref) {
            const record = draft[ref.collectionName]?.[ref.id];
            return makeSnapshot(ref.id, record);
          },
          set(ref, data, options) {
            const collection = ensureCollection(draft, ref.collectionName);
            if (options?.merge && collection[ref.id]) {
              collection[ref.id] = { ...collection[ref.id], ...clone(data) };
            } else {
              collection[ref.id] = clone(data);
            }
          },
          update(ref, patch) {
            const collection = ensureCollection(draft, ref.collectionName);
            if (!collection[ref.id]) {
              throw new Error(`Document ${ref.collectionName}/${ref.id} does not exist.`);
            }
            collection[ref.id] = { ...collection[ref.id], ...clone(patch) };
          },
        };
        const result = await fn(transaction);
        state = draft;
        persist(state);
        return result;
      });
    },
  };
}

module.exports = {
  createLocalDb,
};
