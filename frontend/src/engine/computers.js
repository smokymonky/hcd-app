// =============================================
// engine/computers.js — Module Engine formula + target helpers
// =============================================
// MODULE ENGINE — Step 2b-2.
//
// This is a DELIBERATE DUPLICATE of the formula map (COMPUTERS), the
// computeField logic, evaluateTarget, and the format helpers from the
// live frontend/src/config/hrOpsFields.js. It exists so the generic
// renderer (ModuleDataEntry) can compute values + evaluate targets
// WITHOUT importing or touching the live HR Ops config — the live module
// must stay byte-identical during the side-by-side parity phase.
//
// Step 3 unifies: once parity is proven, the live module switches to read
// these engine helpers and this duplication is removed. For now, behavior
// here must match the live helpers EXACTLY (same formula keys, same
// tolerance default, same direction handling, same "below target"
// messaging) — parity depends on it.
//
// Formula keys match the config's `formula` names:
//   employee_pct, outsource_pct, female_pct, male_pct,
//   ho_pct, op_pct, total_handled_requests
// =============================================

// =============================================
// COMPUTERS — formula lookup (verbatim from hrOpsFields.js)
// =============================================
export const COMPUTERS = {
  // Headcount composition
  employee_pct: (v) => pctOfSum(v.total_employees, v.outsource_count),
  outsource_pct: (v) => pctOfSum(v.outsource_count, v.total_employees),

  // Gender breakdown
  female_pct: (v) => pctOfSum(v.female_count, v.male_count),
  male_pct: (v) => pctOfSum(v.male_count, v.female_count),

  // Location breakdown
  ho_pct: (v) => pctOfSum(v.ho_count, v.op_count),
  op_pct: (v) => pctOfSum(v.op_count, v.ho_count),

  // Services total — sum of all 17 service counts
  total_handled_requests: (v) => {
    const keys = [
      'contract_renewal', 'help_desk_request', 'iqama_renewal',
      'flight_ticket_booking', 'letters', 'transfer',
      'disciplinary_actions', 'probation_period_confirmation',
      'termination', 'exit_re_entry', 'letter_attestation',
      'professional_license', 'dependent_medical', 'family_visit',
      'business_visit', 'exit_interviews', 'resignation',
    ];
    let total = 0;
    let allEmpty = true;
    for (const k of keys) {
      const n = toNumber(v[k]);
      if (n !== null) {
        total += n;
        allEmpty = false;
      }
    }
    return allEmpty ? null : total;
  },
};

// Helper: returns pct (numeric) of a / (a+b), or null if either is missing.
function pctOfSum(a, b) {
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na === null || nb === null) return null;
  const total = na + nb;
  if (total === 0) return null;
  return (na / total) * 100;
}

// Helper: parse any input to number or null.
function toNumber(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

// =============================================
// formatNumber / formatValue (verbatim from hrOpsFields.js)
// =============================================
export function formatNumber(n) {
  const num = parseFloat(n);
  if (!Number.isFinite(num)) return '—';
  if (Number.isInteger(num)) return num.toLocaleString('en-US');
  return num.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

// Format a value per field type (percentage / currency / number).
// NOTE: the engine config uses `type`; the live config used `dataType`.
// This helper reads `field.type` first and falls back to `field.dataType`
// so it works with either shape (parity-safe).
export function formatValue(field, raw) {
  const t = (field && (field.type || field.dataType)) || 'number';
  // L&D 1a: ratio stores 'a/b' → 'X / Y (Z%)'. Handle before the numeric
  // parse/short-circuit below (parseFloat('10/13') would wrongly yield 10).
  if (t === 'ratio') return formatRatio(raw);
  // text/longtext: pass the raw string through (empty → '—'). Must precede the
  // numeric parse below, which would otherwise turn 'IT, Marketing' into '—'.
  if (t === 'text' || t === 'longtext') {
    const s = (raw === null || raw === undefined) ? '' : String(raw);
    return s.trim() === '' ? '—' : s;
  }
  // HR_SYS-1: list stores a JSON array of {title,description}. Inline display is
  // a count summary; the structured render lives in the snapshot/entry. Empty → '—'.
  if (t === 'list') {
    const items = parseList(raw);
    if (items.length === 0) return '—';
    return `${items.length} item${items.length === 1 ? '' : 's'}`;
  }
  if (raw === null || raw === undefined || raw === '') return '—';
  const num = parseFloat(raw);
  if (!Number.isFinite(num)) return '—';
  switch (t) {
    // B5-2 parity: match the live snapshot's formatNumber rounding exactly
    // (toLocaleString maximumFractionDigits:1 rounds 84.05→84.1), not toFixed
    // (which gave 84.0). Applies to hero + cells consistently.
    case 'percentage': return `${num.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;
    case 'currency':   return num.toLocaleString('en-US');
    case 'number':
    default:           return Number.isInteger(num) ? num.toLocaleString('en-US') : num.toLocaleString('en-US', { maximumFractionDigits: 1 });
  }
}

// L&D 1a — ratio display. Given the stored 'a/b' string, returns
// 'X / Y (Z%)' where Z = round(a/b*100). If b is 0/missing → 'X / Y' (no %,
// no divide-by-zero). Whole value empty → '—'. Partial parts show '—'.
export function formatRatio(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return '—';
  const parts = String(raw).split('/');
  const aStr = (parts[0] ?? '').trim();
  const bStr = (parts[1] ?? '').trim();
  const a = aStr === '' ? null : parseFloat(aStr);
  const b = bStr === '' ? null : parseFloat(bStr);
  const aTxt = (a === null || !Number.isFinite(a)) ? '—' : formatNumber(a);
  const bTxt = (b === null || !Number.isFinite(b)) ? '—' : formatNumber(b);
  if (a !== null && Number.isFinite(a) && b !== null && Number.isFinite(b) && b !== 0) {
    const pct = Math.round((a / b) * 100);
    return `${aTxt} / ${bTxt} (${pct}%)`;
  }
  return `${aTxt} / ${bTxt}`;
}

// HR_SYS-1 — list field. Value is a JSON array of {title, description}. Parses
// defensively: bad/empty JSON → []. Each item normalized to {title, description}
// strings. Shared by entry, generic snapshot, and the bespoke HR_SYS snapshot.
export function parseList(raw) {
  if (raw === null || raw === undefined || raw === '') return [];
  let arr;
  try {
    arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (e) {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  return arr.map((it) => ({
    title: (it && it.title != null) ? String(it.title) : '',
    description: (it && it.description != null) ? String(it.description) : '',
  }));
}

// =============================================
// computeField — evaluate a computed field from the values map
// =============================================
// Engine version: reads field.formula (the config's formula name) with a
// fallback to field.computeFormula (live shape) so it's parity-safe.
// Returns the formatted display string ("25.3%", "1,247", "—").
export function computeField(field, values) {
  if (!field || field.source !== 'computed') return null;
  const formulaKey = field.formula || field.computeFormula;
  if (!formulaKey) return null;
  const fn = COMPUTERS[formulaKey];
  if (typeof fn !== 'function') return null;
  const raw = fn(values);
  return formatValue(field, raw);
}

// =============================================
// evaluateFormula — DASHBOARD BUILDER Step B2 (curated formula model)
// =============================================
// Computes a computed field's RAW numeric value from field.formula_type +
// field.formula_args (the DB/curated model from module_fields), replacing
// the old formula-NAME lookup. Returns a number, or null when inputs are
// insufficient (renders as "—"). Curated menu (Design v3 D-B):
//
//   percent_of  { numerator, over:[...] }
//       → values[numerator] / sum(values[over]) * 100
//         null if numerator or any `over` value missing, or denom 0.
//   sum         { section }  (or { fields:[...] })
//       → sum of the active MANUAL fields' values in that section,
//         excluding the computed total itself. Uses `structure` to find
//         the section's fields. The {fields:[...]} variant sums an
//         explicit key list instead.
//   avg         { over:[...] }
//       → mean of the PRESENT values among `over` (missing ignored);
//         null if none present.
//   ratio       { numerator, denominator }
//       → values[numerator] / values[denominator]; null if denom 0/missing.
//
// `structure` is the flat field list (or {sections} / {fields}) — used by
// 'sum { section }' to discover the section's manual fields.
// =============================================
export function evaluateFormula(field, values, structure) {
  if (!field || !field.formula_type) return null;
  const args = field.formula_args || {};
  const type = field.formula_type;

  if (type === 'percent_of') {
    const num = toNum(values[args.numerator]);
    if (num === null) return null;
    const overKeys = Array.isArray(args.over) ? args.over : [];
    let denom = 0;
    for (const k of overKeys) {
      const n = toNum(values[k]);
      if (n === null) return null;   // any missing → null (matches pctOfSum)
      denom += n;
    }
    if (denom === 0) return null;
    return (num / denom) * 100;
  }

  if (type === 'sum') {
    let keys = [];
    if (Array.isArray(args.fields) && args.fields.length) {
      keys = args.fields;
    } else if (args.section) {
      keys = manualFieldKeysInSection(structure, args.section, field.key);
    }
    let total = 0;
    let anyPresent = false;
    for (const k of keys) {
      const n = toNum(values[k]);
      if (n !== null) { total += n; anyPresent = true; }
    }
    return anyPresent ? total : null;
  }

  if (type === 'avg') {
    const overKeys = Array.isArray(args.over) ? args.over : [];
    let total = 0;
    let count = 0;
    for (const k of overKeys) {
      const n = toNum(values[k]);
      if (n !== null) { total += n; count += 1; }
    }
    return count === 0 ? null : total / count;
  }

  if (type === 'ratio') {
    const num = toNum(values[args.numerator]);
    const den = toNum(values[args.denominator]);
    if (num === null || den === null || den === 0) return null;
    return num / den;
  }

  if (type === 'difference') {
    // B6/TA: A − B. Null if either operand is missing.
    const a = toNum(values[args.a]);
    const b = toNum(values[args.b]);
    if (a === null || b === null) return null;
    return a - b;
  }

  return null;
}

// Discover the active MANUAL field keys within a section from the structure,
// excluding a given key (the computed total itself). Accepts a flat array of
// fields, a { sections:[{key,fields:[]}] } object, or a { fields:[] } object.
function manualFieldKeysInSection(structure, sectionKey, excludeKey) {
  let fields = [];
  if (Array.isArray(structure)) {
    fields = structure;
  } else if (structure && Array.isArray(structure.sections)) {
    const s = structure.sections.find((x) => x.key === sectionKey);
    fields = s ? (s.fields || []) : [];
  } else if (structure && Array.isArray(structure.fields)) {
    fields = structure.fields;
  }
  return fields
    .filter((f) => (f.section || sectionKey) === sectionKey)
    .filter((f) => f.source !== 'computed')
    .filter((f) => f.is_active !== false)
    .filter((f) => f.key !== excludeKey)
    .map((f) => f.key);
}

// computeFieldValue — B2 render helper. Evaluates a computed field via the
// curated model and returns the formatted display string ("25.3%", "1,247",
// "—"), mirroring computeField's contract so render code stays simple.
export function computeFieldValue(field, values, structure) {
  if (!field || field.source !== 'computed') return null;
  const raw = evaluateFormula(field, values, structure);
  return formatValue(field, raw);
}

// resolveComputedValues — TA-2 fix (computed-of-computed).
// evaluateFormula only reads operands from the values map, so a computed
// field that references ANOTHER computed field (e.g. a matrix Total-Remaining
// = difference of two computed column totals) resolves to null. This does a
// fixed-point pass: seed with entered values, then repeatedly evaluate any
// still-unresolved computed field, folding each finite result back into the
// map so later passes can use it. Stops when a full pass adds nothing (chains
// resolve; the pass cap guards accidental cycles).
//   fields    = flat list of ALL fields (all sections) for cross-field refs
//   values    = entered values map (manual inputs)
//   structure = passed to evaluateFormula (for sum{section})
// Returns a map of entered + resolved computed RAW numbers.
export function resolveComputedValues(fields, values, structure) {
  const map = { ...(values || {}) };
  const computed = (fields || []).filter((f) => f && f.source === 'computed');
  const MAX_PASSES = 10;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let added = 0;
    for (const f of computed) {
      const cur = map[f.key];
      // Skip if already resolved to a finite number this run.
      if (cur !== undefined && cur !== null && cur !== '' && Number.isFinite(Number(cur))) continue;
      let raw = evaluateFormula(f, map, structure);   // curated formula_type model
      // Fallback to the legacy named-formula lookup (COMPUTERS) for fields that
      // predate formula_type — e.g. HR Ops's total_handled_requests, *_pct,
      // female_pct. evaluateFormula bails (returns null) when field.formula_type
      // is absent, so without this they'd never resolve. Purely additive: only
      // runs when the curated path produced nothing.
      if (raw === null || raw === undefined || !Number.isFinite(raw)) {
        const legacyKey = f.formula || f.computeFormula;
        const fn = legacyKey && COMPUTERS[legacyKey];
        if (typeof fn === 'function') {
          const r = fn(map);
          if (r !== null && r !== undefined && Number.isFinite(Number(r))) raw = Number(r);
        }
      }
      if (raw !== null && raw !== undefined && Number.isFinite(raw)) {
        map[f.key] = raw;
        added += 1;
      }
    }
    if (added === 0) break;
  }
  return map;
}

// Small numeric parser (module-local; mirrors toNumber above for the
// formula evaluator's use).
function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

// =============================================
// evaluateTarget (verbatim behavior from hrOpsFields.js)
// =============================================
// Returns one of:
//   { status: 'pass', message: 'Above 85% target' }
//   { status: 'soft-fail', message: '0.5% below 85% target' }
//   { status: 'hard-fail', message: '5% below 85% target' }
//   { status: 'info', message: 'target: 85%' }      (direction='exact')
//   null                                            (no target configured)
//
// tolerance is per-target (field.target.tolerance). When null/undefined,
// falls back to the canonical default 2.0 — identical to live so the
// Saudization indicator reads the same in the preview.
// =============================================
const DEFAULT_TOLERANCE = 2.0;

export function evaluateTarget(field, rawValue) {
  if (!field || !field.target) return null;
  const actual = parseFloat(rawValue);
  if (!Number.isFinite(actual)) return null;
  const { value: target, direction } = field.target;
  const delta = actual - target;

  if (direction === 'exact') {
    return { status: 'info', message: `target: ${formatValue(field, target)}` };
  }

  // direction === 'above'  → pass when actual >= target
  // direction === 'below'  → pass when actual <= target
  const pass = direction === 'above' ? delta >= 0 : delta <= 0;
  if (pass) {
    const word = direction === 'above' ? 'Above' : 'Below';
    return { status: 'pass', message: `${word} ${formatValue(field, target)} target` };
  }

  const magnitude = Math.abs(delta);
  const tol = (field.target.tolerance == null) ? DEFAULT_TOLERANCE : Number(field.target.tolerance);
  const band = Number.isFinite(tol) && tol >= 0 ? tol : DEFAULT_TOLERANCE;
  const status = magnitude <= band ? 'soft-fail' : 'hard-fail';
  const word = direction === 'above' ? 'below' : 'above';
  return {
    status,
    message: `${formatValue(field, magnitude)} ${word} ${formatValue(field, target)} target`,
  };
}

// =============================================
// Period option builders (verbatim from hrOpsFields.js)
// =============================================
export const SYSTEM_START_YEAR = 2026;

export function buildYearOptions(systemStart = SYSTEM_START_YEAR, refDate = new Date()) {
  const current = refDate.getFullYear();
  const top = current + 1;
  const floor = Math.min(systemStart, current);
  const years = [];
  for (let y = top; y >= floor; y--) years.push(String(y));
  return years.map((y) => ({ value: y, label: y }));
}

export const MONTH_NAMES_FULL = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function buildMonthOptions() {
  return MONTH_NAMES_FULL.map((label, i) => ({ value: String(i + 1), label }));
}
