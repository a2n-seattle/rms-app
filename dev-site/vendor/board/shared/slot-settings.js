// Issue #851: the build-slot sizing settings, pure (browser + Node). The governor (scripts/dev-governor.mjs) reads them (state database, then env, then DEFAULTS),
// Life's route and the worker validate with the same RANGES, and the Dev board's Slots dialog labels the fields from FIELDS.
export const DEFAULTS = Object.freeze({ reserveRamGb: 3, perBuilderRamGb: 1, maxBuilders: 3, minBuilders: 1, reserveCores: 2, stallHours: 4, assignIdleMin: 15 });
export const RANGES = Object.freeze({ reserveRamGb: [1, 8], perBuilderRamGb: [0.5, 4], maxBuilders: [1, 8], minBuilders: [0, 8], reserveCores: [0, 6], stallHours: [1, 24], assignIdleMin: [5, 120] });
export const ENV_KEYS = Object.freeze({ reserveRamGb: 'DEV_RESERVE_RAM_GB', perBuilderRamGb: 'DEV_PER_BUILDER_GB', maxBuilders: 'DEV_MAX_BUILDERS', minBuilders: 'DEV_MIN_BUILDERS', reserveCores: 'DEV_RESERVE_CORES', stallHours: 'DEV_STALL_HOURS', assignIdleMin: 'DEV_ASSIGN_IDLE_MIN' });
export const FIELDS = Object.freeze([
  { key: 'reserveRamGb', label: 'RAM kept free (GB)', hint: 'for the-col and everything else on the Mac', step: 0.5, whole: false },
  { key: 'perBuilderRamGb', label: 'RAM per extra builder (GB)', hint: 'each builder beyond the first needs this much available', step: 0.5, whole: false },
  { key: 'minBuilders', label: 'Fewest slots', hint: 'above 1 it is a hard minimum: memory pressure, swap, load and RAM do not lower it (a pause, the usage check and CI red still give 0)', step: 1, whole: true },
  { key: 'maxBuilders', label: 'Most slots', hint: 'a hard cap on top of the RAM and load rules', step: 1, whole: true },
  { key: 'reserveCores', label: 'Cores kept free', hint: 'each builder is planned at 2 cores', step: 1, whole: true },
  { key: 'stallHours', label: 'Stalled after (hours)', hint: 'a build with no report, commit or PR this long is shown as stalled and its slot goes to the next entry; it is never killed', step: 1, whole: false },
  { key: 'assignIdleMin', label: 'Assigned slot idle after (minutes)', hint: 'a slot given to an issue whose builder has not started (no builder, grant or worktree activity) goes to the next entry after this long', step: 5, whole: true },
]);
export const KEYS = Object.freeze(FIELDS.map((f) => f.key));

const inRange = (k, v) => typeof v === 'number' && Number.isFinite(v) && v >= RANGES[k][0] && v <= RANGES[k][1] && (!FIELDS.find((f) => f.key === k).whole || Number.isInteger(v));
export const validValue = (k, v) => KEYS.includes(k) && inRange(k, v);

/** body of numbers (every key optional) -> { values } | { error }. Pure. Unknown keys and out-of-range numbers are refused with a message, never clamped. */
export function validateSettings(input, current = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'settings must be an object' };
  const values = {};
  for (const [k, v] of Object.entries(input)) {
    if (!KEYS.includes(k)) return { error: `unknown setting ${String(k).slice(0, 30)}` };
    if (!inRange(k, v)) return { error: `${k} must be ${FIELDS.find((f) => f.key === k).whole ? 'a whole number ' : 'a number '}from ${RANGES[k][0]} to ${RANGES[k][1]}` };
    values[k] = v;
  }
  if (!Object.keys(values).length) return { error: 'no setting given' };
  const lo = values.minBuilders ?? current?.minBuilders, hi = values.maxBuilders ?? current?.maxBuilders;   // issue #885: the pair is checked together (submitted values over the current ones)
  if (typeof lo === 'number' && typeof hi === 'number' && lo > hi) return { error: `minBuilders (${lo}) must not be above maxBuilders (${hi})` };
  return { values };
}

/** Pure. env + the database's saved values -> { values, source } where each source is 'database' | 'env' | 'default'. A saved or env value outside RANGES is ignored (falls through). */
export function resolveSettings(env = {}, saved = {}) {
  const values = {}, source = {};
  for (const k of KEYS) {
    const e = env[ENV_KEYS[k]] === undefined || env[ENV_KEYS[k]] === '' ? NaN : Number(env[ENV_KEYS[k]]);
    if (validValue(k, saved?.[k])) { values[k] = saved[k]; source[k] = 'database'; }
    else if (Number.isFinite(e) && e >= (k === 'reserveCores' ? 0 : 0.1)) { values[k] = e; source[k] = 'env'; }   // env keeps its old freedom (it is Jeremy's file); only a database value is range-checked
    else { values[k] = DEFAULTS[k]; source[k] = 'default'; }
  }
  return { values, source };
}
