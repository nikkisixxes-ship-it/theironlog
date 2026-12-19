// ==================== EXACT STATISTICS ARITHMETIC (pure) ====================
// PR-E1RM-SPEC-R4 §7. Whole-number (BigInt) arithmetic only, so every device
// gives the same answer. Four layers, kept apart:
//   0. eligibility  -- the caller's own check (the app passes its existing
//                      coercePositiveFiniteNumber, unchanged); its floating-
//                      point result decides yes/no only, never the value;
//   1. read         -- a value that counts is read from its stored digits;
//   2. conversion   -- exact grams (1 lb = 453.59237 g exactly);
//   3. comparison   -- exact rational order, no tolerance, no rounding;
//   4. display      -- rounding for people only; never read back.
// Values are fractions {n, d} (BigInt, d > 0, lowest terms).
(function (root) {
  'use strict';
  const gcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
  function Q(n, d) { if (d === undefined) d = 1n; if (d === 0n) throw new Error('division by zero'); if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d) || 1n; return { n: n / g, d: d / g }; }
  const mul = (a, b) => Q(a.n * b.n, a.d * b.d);
  const add = (a, b) => Q(a.n * b.d + b.n * a.d, a.d * b.d);
  const cmp = (a, b) => { const l = a.n * b.d, r = b.n * a.d; return l > r ? 1 : l < r ? -1 : 0; };
  const pow10 = k => 10n ** BigInt(k);
  const LB_G = Q(45359237n, 100000n), KG_G = Q(1000n);
  const ONE = Q(1n);

  // ---- 0 + 1: eligibility, then the stored digits ----
  const DEC = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;
  const RADIX = /^0[xX][0-9a-fA-F]+$|^0[oO][0-7]+$|^0[bB][01]+$/;
  function decimalOf(t) {
    const m = DEC.exec(t);
    if (!m || (m[2] === '' && (m[3] === undefined || m[3] === ''))) return null;
    const sign = m[1] === '-' ? -1n : 1n, intp = m[2] || '0', frac = m[3] || '', ex = parseInt(m[4] || '0', 10);
    const n = BigInt(intp + frac) * sign, scale = frac.length - ex;
    return scale >= 0 ? Q(n, pow10(scale)) : Q(n * pow10(-scale), 1n);
  }
  // eligible: the app's field check (e.g. coercePositiveFiniteNumber). Returns
  // the exact value, or null when the value doesn't count.
  function read(v, eligible) {
    const n = eligible(v);
    if (n === null || n === undefined) return null;
    if (typeof v === 'string') {
      const t = v.trim();
      const d = decimalOf(t); if (d) return d;
      if (RADIX.test(t)) return Q(BigInt(t));
      throw new Error('stats: accepted text that is neither decimal nor 0x/0o/0b: ' + JSON.stringify(v));
    }
    const d = decimalOf(String(n));                     // a stored number, or another coercible type
    if (!d) throw new Error('stats: unreadable number ' + String(n));
    return d;
  }

  // ---- 2: conversion ----
  function toGrams(q, unit) { if (unit === 'lb') return mul(q, LB_G); if (unit === 'kg') return mul(q, KG_G); throw new Error('stats: unit ' + unit); }
  function gramsTo(q, unit) { if (unit === 'lb') return mul(q, Q(LB_G.d, LB_G.n)); if (unit === 'kg') return mul(q, Q(1n, 1000n)); throw new Error('stats: unit ' + unit); }

  // ---- E1RM factor: the selected formula, existing behaviour ----
  // reps exactly 1 -> 1 (any formula); Brzycki reps >= 37 -> 1; no other limits.
  // Wathan's e^x by a fixed routine (60-digit working precision, result to 40
  // digits): Math.exp may differ in its last digit between browsers.
  const SCALE = pow10(60), R40 = pow10(40);
  function expFixed(x) { // e^x, x rational >= 0, as an integer at SCALE
    let k = 0; while (cmp(x, Q(1n, 2n)) > 0) { x = Q(x.n, x.d * 2n); k++; }
    const xs = (x.n * SCALE) / x.d; let term = SCALE, sum = SCALE;
    for (let i = 1n; i < 200n; i++) { term = (term * xs) / (SCALE * i); if (term === 0n) break; sum += term; }
    for (let i = 0; i < k; i++) sum = (sum * sum) / SCALE;
    return sum;
  }
  function factor(formula, reps) {
    if (cmp(reps, ONE) === 0) return ONE;
    if (formula === 'brzycki') { if (cmp(reps, Q(37n)) >= 0) return ONE; return Q(36n * reps.d, 37n * reps.d - reps.n); }
    if (formula === 'wathan') {
      const x = mul(Q(75n, 1000n), reps);                       // 0.075 * reps
      if (cmp(x, Q(100n)) > 0) return Q(1000n, 488n);           // e^-x below 40-digit precision: exactly 100/48.8
      const E = expFixed(x);
      const X = (pow10(100) + E / 2n) / E;                       // e^-x * 10^40, rounded
      return Q(1000n * R40, 488n * R40 + 538n * X);              // 100 / (48.8 + 53.8 e^-x)
    }
    return add(ONE, Q(reps.n, reps.d * 30n));                    // Epley: 1 + reps/30
  }

  // ---- 4: display (never fed back) ----
  // A fraction rounded to dp decimals, half away from zero, as text.
  function fixed(q, dp) {
    const s = pow10(dp), neg = q.n < 0n, n = neg ? -q.n : q.n;
    const r = (n * s * 2n + q.d) / (q.d * 2n);
    let str = (r / s).toString();
    if (dp) str += '.' + (r % s).toString().padStart(dp, '0');
    return (neg && r !== 0n ? '-' : '') + str;
  }
  // As fixed(), with trailing zeros (and a bare point) removed: 264.50 -> "264.5", 100.00 -> "100".
  function short(q, dp) { const t = fixed(q, dp); return t.indexOf('.') === -1 ? t : t.replace(/0+$/, '').replace(/\.$/, ''); }
  // An approximate number, for chart drawing only (never compared).
  function approx(q) { return Number(q.n * 1000000n / q.d) / 1000000; }
  // The smallest multiple of inc (rational > 0) that is >= q.
  function ceilTo(q, inc) { const k = (q.n * inc.d + (q.d * inc.n) - 1n) / (q.d * inc.n); return mul(Q(k < 0n ? 0n : k), inc); }

  const api = { Q, mul, add, cmp, read, decimalOf, toGrams, gramsTo, factor, fixed, short, approx, ceilTo, LB_G, ONE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.IronStatsExact = api;
})(typeof self !== 'undefined' ? self : this);
