const isWin = process.platform === 'win32';
const FNET_RUNS_KEY = 'FNET_RUNS';
const FNET_RUN_FDS_KEY = 'FNET_RUN_FDS';
const isUnset = (v) => v === undefined || v === null;
const isReservedEndTreeKey = (key) => (
  isWin
    ? key.toLowerCase() === FNET_RUNS_KEY.toLowerCase() || key.toLowerCase() === FNET_RUN_FDS_KEY.toLowerCase()
    : key === FNET_RUNS_KEY || key === FNET_RUN_FDS_KEY
);

function findEnvKey(obj, name) {
  if (!obj) return null;
  if (Object.prototype.hasOwnProperty.call(obj, name)) return name;
  if (isWin) {
    const lower = name.toLowerCase();
    for (const k of Object.keys(obj)) {
      if (k.toLowerCase() === lower) return k;
    }
  }
  return null;
}

function setEnvKey(obj, name, value) {
  if (isWin) {
    const existing = findEnvKey(obj, name);
    obj[existing !== null ? existing : name] = value;
  } else {
    obj[name] = value;
  }
}

function deleteEnvKey(obj, name) {
  if (!obj) return;
  if (isWin) {
    const lower = name.toLowerCase();
    for (const k of Object.keys(obj)) {
      if (k.toLowerCase() === lower) delete obj[k];
    }
  } else {
    delete obj[name];
  }
}

function removeDeletedKey(deleted, name) {
  if (!isWin) {
    deleted.delete(name);
    return;
  }
  const lower = name.toLowerCase();
  for (const k of deleted) {
    if (k.toLowerCase() === lower) deleted.delete(k);
  }
}

/**
 * Creates a per-run environment overlay seeded from process.env and optional initial env.
 *
 * @param {Object} [initialEnv] - Initial run-level environment variables
 * @returns {{ values: Object, deleted: Set<string> }}
 */
export function createEnvOverlay(initialEnv) {
  const values = { ...process.env };
  const deleted = new Set();

  if (initialEnv && typeof initialEnv === 'object') {
    for (const [k, v] of Object.entries(initialEnv)) {
      if (isUnset(v)) {
        deleteEnvKey(values, k);
        deleted.add(k);
      } else {
        setEnvKey(values, k, String(v));
        removeDeletedKey(deleted, k);
      }
    }
  }

  return { values, deleted };
}

/**
 * Gets an environment variable value from a map.
 */
export function getEnvValue(envMap, name) {
  const key = findEnvKey(envMap, name);
  return key !== null ? envMap[key] : undefined;
}

/**
 * Checks whether an environment variable exists in a map.
 */
export function hasEnvKey(envMap, name) {
  return findEnvKey(envMap, name) !== null;
}

/**
 * Sets a variable on the per-run overlay (and clears any shadowed entry in stepEnv).
 */
export function setEnvValue(overlay, name, value, stepEnv = null) {
  setEnvKey(overlay.values, name, value);
  removeDeletedKey(overlay.deleted, name);
  if (stepEnv) {
    deleteEnvKey(stepEnv, name);
  }
}

/**
 * Deletes a variable from the per-run overlay (and stepEnv if present).
 *
 * @returns {boolean} Whether the variable existed before deletion
 */
export function deleteEnvValue(overlay, name, stepEnv = null) {
  const existed = hasEnvKey(mergeStepEnv(overlay, stepEnv), name);
  deleteEnvKey(overlay.values, name);
  overlay.deleted.add(name);
  if (stepEnv) {
    deleteEnvKey(stepEnv, name);
  }
  return existed;
}

/**
 * Returns a fresh env map merging the per-run overlay values with optional step-level env.
 * `null` and `undefined` in stepEnv unset the variable for that step/group.
 */
export function mergeStepEnv(overlay, stepEnv) {
  const merged = { ...overlay.values };
  if (stepEnv && typeof stepEnv === 'object') {
    for (const [k, v] of Object.entries(stepEnv)) {
      if (isUnset(v)) {
        deleteEnvKey(merged, k);
      } else {
        setEnvKey(merged, k, String(v));
      }
    }
  }
  return merged;
}

/**
 * Returns the deleted key set combining run-level deletions and step-level `null`/`undefined` unsets.
 */
export function deletedEnvKeys(overlay, stepEnv) {
  const hasStepUnset = stepEnv && typeof stepEnv === 'object' && Object.values(stepEnv).some(isUnset);
  if (!hasStepUnset) return overlay.deleted;
  const out = new Set(overlay.deleted);
  for (const [k, v] of Object.entries(stepEnv)) {
    if (isUnset(v)) out.add(k);
  }
  return out;
}

/**
 * Removes keys deleted in the run overlay from a spawned child env, unless re-set in baseEnv
 * or reserved for @fnet/end-tree process tracking (FNET_RUNS, FNET_RUN_FDS).
 */
export function applyDeletedEnvKeys(out, baseEnv, deletedKeys) {
  if (!deletedKeys || deletedKeys.size === 0) return out;
  for (const key of deletedKeys) {
    if (isReservedEndTreeKey(key)) {
      continue;
    }
    if (baseEnv && hasEnvKey(baseEnv, key)) {
      continue;
    }
    deleteEnvKey(out, key);
  }
  return out;
}
