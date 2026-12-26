'use strict';
// =============================================================================
// FIXED PERCENTAGE REFERENCES -- Estimated 1RM and 1RM for Program Runs.
//
// Product decisions (confirmed 2026-12-23, scope Option A):
//  - PLAN has one "Load Percentage" load with a Reference: Training Max
//    (loadType 'percentTM', unchanged progression value), Estimated 1RM
//    (loadType 'percentE1RM') or 1RM (loadType 'percent1RM').
//  - One fixed reference per Program Run x exercise x reference type. It is
//    confirmed at Run Start (from an explicitly chosen HISTORY result, or typed)
//    and changes only by an explicit change. HISTORY changes never update it.
//  - A change applies to Sessions that have not started. A started Session
//    keeps the values it started with: the Mark-In-Progress transaction stamps
//    them (planProgramRunSessionReferenceStamps/{occurrenceId}), and a started
//    Session is resolved ONLY from its stamp -- never from a later value.
//  - No deferred (blank) reference, no automatic refresh, no new Rules.
//
// REVISION 1 (Codex review):
//  - Start also records, for each Session that uses fixed references, exactly
//    which ones it needs (planProgramRunSessionReferenceRequirements/
//    {occurrenceId}: referenceIds, sorted). Starting that Session must stamp
//    exactly those, in that order (enforced by the app and the Rules); a
//    Session with a requirement cannot start without its stamp.
//  - A HISTORY source must match the reference type (Estimated 1RM <- an
//    E1RM result; 1RM <- a single used as 1RM).
//  - A HISTORY result is refused while the workout's correction data is not
//    fully loaded or its latest version can't be confirmed.
//  - A change is sent with the ids of this editor's earlier unconfirmed
//    attempts, so a lost reply followed by an edit is reconciled exactly.
//
// REVISION 2 (Codex review -- Repeat Prescription):
//  - Repeat Prescription can move an earlier Session's sets into a later
//    Session of the same Progression series (same exercise; only in series
//    that keep frozen prescriptions -- memberPrescriptions/scheduleRefs).
//    Loads, the requirement and the stamp now follow the EFFECTIVE sets.
//  - A Session's requirement lists every reference it could need: its own
//    sets, or for each series assignment the sets of any EARLIER member
//    (what scheduleRefs can name). Repeats in different series are
//    independent, so any mix of those choices can occur together.
//  - The limit (6 exercise/reference-type pairs per Session) applies to what
//    can actually occur together. Start refuses a Program only if some
//    reachable combination exceeds 6, naming the Session and the combination.
//    (REVISION 3: counted exactly, per exercise -- no search and no
//    count-everything fallback.)
//  - Requirement of 1..6 ids: the stamp holds exactly those (as Revision 1).
//    Requirement of 7..12 ids (possible together only in different
//    combinations): the stamp holds exactly the pairs the Session starts
//    with (0..6), each listed in the requirement.
//
// This file: pure model helpers (shapes, ids, validation), HISTORY evidence
// (read-only; it never annotates or changes a workout) and load resolution.
// Persistence lives in firebase-plan-run.js; screens in
// app-plan-run-fixed-refs-ui.js.
// =============================================================================

var PLAN_FIXED_REF_LOAD_TYPES = Object.freeze({ percentE1RM: 'e1rm', percent1RM: 'oneRm' });
var PLAN_FIXED_REF_KINDS = Object.freeze(['e1rm', 'oneRm']);
var PLAN_FIXED_REF_LABELS = Object.freeze({ e1rm: 'Estimated 1RM', oneRm: '1RM' });
// A Session may use at most this many fixed references (the stamp written at
// Session start is checked entry by entry by the database Rules).
var PLAN_FIXED_REF_MAX_PER_SESSION = 6; // product decision (Codex review): 6 distinct exercise/reference-type pairs per Session
var PLAN_FIXED_REF_MAX_AMOUNT = 100000;
var PLAN_FIXED_REF_START_ENTRY_KEYS = Object.freeze(['exerciseId', 'referenceKind', 'amount', 'unit', 'source']);
var PLAN_FIXED_REF_HISTORY_SOURCE_KEYS = Object.freeze(['type', 'workoutId', 'revisionNumber', 'exerciseId', 'rowId', 'setId', 'exerciseIndex', 'setIndex', 'weight', 'reps', 'unit', 'formula', 'workoutDate', 'value']);
var PLAN_FIXED_REF_DOC_KEYS = Object.freeze(['recordType', 'schemaVersion', 'ownerUid', 'planRunId', 'referenceId', 'exerciseId', 'referenceKind', 'version', 'currentValue', 'source', 'lastOperationId', 'createdAt', 'updatedAt']);
var PLAN_FIXED_REF_STAMP_KEYS = Object.freeze(['recordType', 'schemaVersion', 'ownerUid', 'planRunId', 'occurrenceId', 'entries', 'createdAt']);
var PLAN_FIXED_REF_STAMP_ENTRY_KEYS = Object.freeze(['referenceId', 'exerciseId', 'referenceKind', 'version', 'amount', 'unit']);
var PLAN_FIXED_REF_REQUIREMENT_KEYS = Object.freeze(['recordType', 'schemaVersion', 'ownerUid', 'planRunId', 'occurrenceId', 'referenceIds', 'createdAt']);
var PLAN_FIXED_REF_SOURCE_TYPE_FOR_KIND = Object.freeze({ e1rm: 'historyE1rm', oneRm: 'historySingle' });
var PLAN_FIXED_REF_MAX_PRIOR_ATTEMPTS = 10;
// REVISION 2: a requirement may list up to 12 possible pairs (6 exercises x
// 2 types); no combination that can occur together exceeds 6.
var PLAN_FIXED_REF_MAX_REQUIREMENT = 12;
var PLAN_FIXED_REF_FORMULAS = Object.freeze(['epley', 'brzycki', 'wathan']);

function fxIsObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function fxExactKeys(o, keys) {
  if (!fxIsObj(o)) return false;
  var k = Object.keys(o);
  return k.length === keys.length && keys.every(function (x) { return Object.prototype.hasOwnProperty.call(o, x); });
}
function fxIsId(v) { return typeof planRunIsId === 'function' ? planRunIsId(v) : (typeof v === 'string' && v.length > 0 && v.length <= 200); }
function fxKindForLoadType(loadType) { return Object.prototype.hasOwnProperty.call(PLAN_FIXED_REF_LOAD_TYPES, loadType) ? PLAN_FIXED_REF_LOAD_TYPES[loadType] : null; }
function fxKey(exerciseId, kind) { return exerciseId + '|' + kind; }
function fxAmountValid(a) { return typeof a === 'number' && Number.isFinite(a) && a > 0 && a <= PLAN_FIXED_REF_MAX_AMOUNT; }
function fxUnitValid(u) { return u === 'lb' || u === 'kg'; }

// The fixed references one Session's assignments use: one per (prescribed
// exercise, reference type), in a stable order.
function fxRefsUsedByAssignments(assignments) {
  var seen = {}, out = [];
  (assignments || []).forEach(function (a) {
    (a.orderedSets || []).forEach(function (os) {
      var kind = fxKindForLoadType(os && os.prescribed ? os.prescribed.loadType : null);
      if (!kind) return;
      var k = fxKey(a.exerciseId, kind);
      if (!seen[k]) { seen[k] = true; out.push({ exerciseId: a.exerciseId, kind: kind }); }
    });
  });
  return out.sort(function (x, y) { var a = fxKey(x.exerciseId, x.kind), b = fxKey(y.exerciseId, y.kind); return a < b ? -1 : a > b ? 1 : 0; });
}
// REVISION 2 -- what each Session could need, given Repeat Prescription.
// `occurrences` in any order; schedule order is (microcycleOrdinal,
// sessionOrdinal) when present, otherwise the given order. Each assignment:
// { exerciseId, orderedSets, rules: [{ enabled, progressionSeriesId?, successRequiresApproval? }] }.
// A series can move prescriptions only if it keeps frozen member
// prescriptions, which Start does when a member Rule asks for success
// approval (the same test as Start's `needsApproval`).
// Returns, per occurrence (same order as given):
//   { occurrenceId, own: [pairs], possible: [pairs], maxTogether, worst: [pairs], viaRepeat }
function fxPairsOfSets(exerciseId, orderedSets) {
  var kinds = {};
  (orderedSets || []).forEach(function (os) { var k = fxKindForLoadType(os && os.prescribed ? os.prescribed.loadType : null); if (k) kinds[k] = true; });
  return PLAN_FIXED_REF_KINDS.filter(function (k) { return kinds[k]; }).map(function (k) { return { exerciseId: exerciseId, kind: k }; });
}
function fxSortPairs(list) {
  var seen = {}, out = [];
  list.forEach(function (r) { var k = fxKey(r.exerciseId, r.kind); if (!seen[k]) { seen[k] = true; out.push(r); } });
  return out.sort(function (x, y) { var a = fxKey(x.exerciseId, x.kind), b = fxKey(y.exerciseId, y.kind); return a < b ? -1 : a > b ? 1 : 0; });
}
function fxRuleSeriesId(rl) {
  return (rl && rl.enabled === true && typeof rl.progressionSeriesId === 'string' && rl.progressionSeriesId) ? rl.progressionSeriesId : null;
}
function fxSessionReferencePlan(occurrences) {
  var occs = (occurrences || []).map(function (o, i) { return { o: o, i: i }; });
  var hasOrd = occs.every(function (x) { return typeof x.o.microcycleOrdinal === 'number' && typeof x.o.sessionOrdinal === 'number'; });
  var sched = occs.slice().sort(function (x, y) { return hasOrd ? ((x.o.microcycleOrdinal - y.o.microcycleOrdinal) || (x.o.sessionOrdinal - y.o.sessionOrdinal)) : (x.i - y.i); });
  var pos = {}; sched.forEach(function (x, p) { pos[x.i] = p; });
  var members = {}, shiftable = {};
  occs.forEach(function (x) {
    (x.o.assignments || []).forEach(function (a) {
      (a.rules || []).forEach(function (rl) {
        var sid = fxRuleSeriesId(rl);
        if (sid === null) return;
        (members[sid] = members[sid] || []).push({ p: pos[x.i], orderedSets: a.orderedSets });
        if (rl.successRequiresApproval === true) shiftable[sid] = true;
      });
    });
  });
  return occs.map(function (x) {
    var here = pos[x.i];
    var perAsg = (x.o.assignments || []).map(function (a) {
      var opts = [], seen = {};
      var add = function (pairs) { var k = pairs.map(function (r) { return r.kind; }).join(','); if (!seen[k]) { seen[k] = true; opts.push(pairs); } };
      add(fxPairsOfSets(a.exerciseId, a.orderedSets));
      (a.rules || []).forEach(function (rl) {
        var sid = fxRuleSeriesId(rl);
        if (sid === null || !shiftable[sid]) return;
        members[sid].forEach(function (m) { if (m.p < here) add(fxPairsOfSets(a.exerciseId, m.orderedSets)); });
      });
      return opts;
    });
    var own = fxSortPairs([].concat.apply([], perAsg.map(function (opts) { return opts[0]; })));
    var possible = fxSortPairs([].concat.apply([], perAsg.map(function (opts) { return [].concat.apply([], opts); })));
    // REVISION 3 -- EXACT largest combination that can occur together (one
    // option per assignment). A pair belongs to the assignment's exercise, so
    // exercises are independent: the largest combination is, per exercise,
    // its largest reachable set of reference types (at most 2), summed. For
    // one exercise, both types can occur together exactly when one option
    // holds both, or one assignment can hold Estimated 1RM while a DIFFERENT
    // assignment of the same exercise holds 1RM; otherwise one type if any
    // option holds one. No search, no fallback.
    var byEx = {}, exOrder = [];
    perAsg.forEach(function (opts, ai) {
      var ex = (x.o.assignments[ai] || {}).exerciseId;
      if (!byEx[ex]) { byEx[ex] = []; exOrder.push(ex); }
      byEx[ex].push(opts.map(function (pairs) { var h = {}; pairs.forEach(function (r) { h[r.kind] = true; }); return h; }));
    });
    var best = [];
    exOrder.forEach(function (ex) {
      var asgs = byEx[ex];
      var hasBoth = asgs.some(function (opts) { return opts.some(function (h) { return h.e1rm && h.oneRm; }); });
      var withE = [], withO = [];
      asgs.forEach(function (opts, i) {
        if (opts.some(function (h) { return h.e1rm; })) withE.push(i);
        if (opts.some(function (h) { return h.oneRm; })) withO.push(i);
      });
      var split = withE.some(function (i) { return withO.some(function (j) { return j !== i; }); });
      if (hasBoth || split) { best.push({ exerciseId: ex, kind: 'e1rm' }, { exerciseId: ex, kind: 'oneRm' }); }
      else if (withE.length) best.push({ exerciseId: ex, kind: 'e1rm' });
      else if (withO.length) best.push({ exerciseId: ex, kind: 'oneRm' });
    });
    best = fxSortPairs(best);
    var bestN = best.length;
    return { occurrenceId: x.o.occurrenceId, own: own, possible: possible, maxTogether: bestN, worst: best, viaRepeat: bestN > own.length };
  });
}
function fxRefsRequiredByOccurrences(occurrences) {
  var all = [];
  // REVISION 2: every pair any Session could need (including through Repeat Prescription).
  fxSessionReferencePlan(occurrences).forEach(function (p) { all = all.concat(p.possible); });
  var seen = {}, out = [];
  all.forEach(function (r) { var k = fxKey(r.exerciseId, r.kind); if (!seen[k]) { seen[k] = true; out.push(r); } });
  return out.sort(function (x, y) { var a = fxKey(x.exerciseId, x.kind), b = fxKey(y.exerciseId, y.kind); return a < b ? -1 : a > b ? 1 : 0; });
}
// Deterministic reference id: sha256 of the canonical encoding of
// {exerciseId, planRunId, referenceKind} (the database Rules recompute it).
function fxBuildReferenceId(planRunId, exerciseId, kind, hashDeps) {
  var deps = typeof planRunResolveHashDeps === 'function' ? planRunResolveHashDeps(hashDeps) : null;
  if (!deps || !fxIsId(planRunId) || !fxIsId(exerciseId) || PLAN_FIXED_REF_KINDS.indexOf(kind) === -1) return null;
  if (/["\\]/.test(exerciseId) || /["\\]/.test(planRunId)) return null; // the Rules build the same string without escaping
  return deps.sha256Hex(deps.buildCanonicalEncoding({ exerciseId: exerciseId, planRunId: planRunId, referenceKind: kind }));
}

// ---- Source (provenance) ------------------------------------------------------
// 'manual' -> { type: 'manual' } only.
// 'historyE1rm' / 'historySingle' -> the frozen facts of the chosen HISTORY set.
function fxSourceValid(src, exerciseId, amount, unit, kind) {
  if (!fxIsObj(src)) return false;
  if (src.type === 'manual') return fxExactKeys(src, ['type']);
  if (src.type !== 'historyE1rm' && src.type !== 'historySingle') return false;
  // REVISION 1: the source type must match the reference type.
  if (PLAN_FIXED_REF_SOURCE_TYPE_FOR_KIND[kind] !== src.type) return false;
  if (!fxExactKeys(src, PLAN_FIXED_REF_HISTORY_SOURCE_KEYS)) return false;
  if (!fxIsId(src.workoutId) || src.exerciseId !== exerciseId) return false;
  if (!Number.isInteger(src.revisionNumber) || src.revisionNumber < 1) return false;
  if (!(src.rowId === null || (typeof src.rowId === 'string' && src.rowId.length > 0 && src.rowId.length <= 64))) return false;
  if (!(src.setId === null || (typeof src.setId === 'string' && src.setId.length > 0 && src.setId.length <= 64))) return false;
  if (!Number.isInteger(src.exerciseIndex) || src.exerciseIndex < 0 || !Number.isInteger(src.setIndex) || src.setIndex < 0) return false;
  if (typeof src.weight !== 'string' || !src.weight || src.weight.length > 32) return false;
  if (!Number.isInteger(src.reps) || src.reps < 1) return false;
  if (src.type === 'historySingle' && src.reps !== 1) return false;
  if (src.unit !== unit || !fxUnitValid(src.unit)) return false;
  if (src.type === 'historyE1rm' ? PLAN_FIXED_REF_FORMULAS.indexOf(src.formula) === -1 : src.formula !== null) return false;
  if (typeof src.workoutDate !== 'number' || !Number.isFinite(src.workoutDate)) return false;
  if (src.value !== amount) return false;
  return true;
}
function fxStartEntryValid(e) {
  return fxExactKeys(e, PLAN_FIXED_REF_START_ENTRY_KEYS) && fxIsId(e.exerciseId) && PLAN_FIXED_REF_KINDS.indexOf(e.referenceKind) !== -1 &&
    fxAmountValid(e.amount) && fxUnitValid(e.unit) && fxSourceValid(e.source, e.exerciseId, e.amount, e.unit, e.referenceKind);
}

// Start package: `fixedReferences` is present exactly when the Run's
// occurrences use a fixed reference, with exactly one confirmed entry per
// (exercise, reference type) they use -- no fewer, no extras, no blanks.
function fxValidateStartFixedReferences(pkg, hasKey) {
  var required = fxRefsRequiredByOccurrences(pkg.occurrences);
  // REVISION 2: the limit applies to what can occur together in a Session,
  // including after Repeat Prescription.
  var plan = fxSessionReferencePlan(pkg.occurrences);
  for (var i = 0; i < plan.length; i++) {
    if (plan[i].maxTogether > PLAN_FIXED_REF_MAX_PER_SESSION || plan[i].possible.length > PLAN_FIXED_REF_MAX_REQUIREMENT) return { ok: false, reason: 'tooManyFixedReferencesInOneSession' };
  }
  if (!required.length) return hasKey ? { ok: false, reason: 'fixedReferencesNotUsed' } : { ok: true };
  if (!hasKey || !Array.isArray(pkg.fixedReferences)) return { ok: false, reason: 'fixedReferencesMissing' };
  var byKey = {};
  for (var j = 0; j < pkg.fixedReferences.length; j++) {
    var e = pkg.fixedReferences[j];
    if (!fxStartEntryValid(e)) return { ok: false, reason: 'malformedFixedReference' };
    var k = fxKey(e.exerciseId, e.referenceKind);
    if (byKey[k]) return { ok: false, reason: 'duplicateFixedReference' };
    byKey[k] = true;
  }
  if (Object.keys(byKey).length !== required.length) return { ok: false, reason: 'fixedReferencesDoNotMatchSessions' };
  for (var r = 0; r < required.length; r++) if (!byKey[fxKey(required[r].exerciseId, required[r].kind)]) return { ok: false, reason: 'fixedReferencesDoNotMatchSessions' };
  return { ok: true };
}

// ---- Stored documents -------------------------------------------------------------
function fxRefDocValid(d) {
  return fxExactKeys(d, PLAN_FIXED_REF_DOC_KEYS) && d.recordType === 'planProgramRunFixedReference' && d.schemaVersion === 1 &&
    fxIsId(d.ownerUid) && fxIsId(d.planRunId) && typeof d.referenceId === 'string' && fxIsId(d.exerciseId) &&
    PLAN_FIXED_REF_KINDS.indexOf(d.referenceKind) !== -1 && Number.isInteger(d.version) && d.version >= 1 &&
    fxExactKeys(d.currentValue, ['amount', 'unit']) && fxAmountValid(d.currentValue.amount) && fxUnitValid(d.currentValue.unit) &&
    fxSourceValid(d.source, d.exerciseId, d.currentValue.amount, d.currentValue.unit, d.referenceKind) && typeof d.lastOperationId === 'string';
}
function fxRefDocIdentityOk(d, ownerUid, planRunId, exerciseId, kind, referenceId) {
  return d.ownerUid === ownerUid && d.planRunId === planRunId && d.exerciseId === exerciseId && d.referenceKind === kind && d.referenceId === referenceId;
}
function fxStampEntryValid(e) {
  return fxExactKeys(e, PLAN_FIXED_REF_STAMP_ENTRY_KEYS) && typeof e.referenceId === 'string' && fxIsId(e.exerciseId) &&
    PLAN_FIXED_REF_KINDS.indexOf(e.referenceKind) !== -1 && Number.isInteger(e.version) && e.version >= 1 && fxAmountValid(e.amount) && fxUnitValid(e.unit);
}
function fxStampDocValid(d) {
  return fxExactKeys(d, PLAN_FIXED_REF_STAMP_KEYS) && d.recordType === 'planProgramRunSessionReferenceStamp' && d.schemaVersion === 1 &&
    fxIsId(d.ownerUid) && fxIsId(d.planRunId) && fxIsId(d.occurrenceId) && Array.isArray(d.entries) &&
    d.entries.length >= 0 && d.entries.length <= PLAN_FIXED_REF_MAX_PER_SESSION && d.entries.every(fxStampEntryValid);   // 0 only when its requirement lists 7..12 (Revision 2)
}
// REVISION 1 -- the Session requirement: which references (ids, ascending)
// one Session needs, recorded at Start.
function fxIsRefId(v) { return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v); }
function fxRequirementIdsValid(ids) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > PLAN_FIXED_REF_MAX_REQUIREMENT) return false;
  for (var i = 0; i < ids.length; i++) { if (!fxIsRefId(ids[i])) return false; if (i && !(ids[i - 1] < ids[i])) return false; }
  return true;
}
function fxRequirementDocValid(d) {
  return fxExactKeys(d, PLAN_FIXED_REF_REQUIREMENT_KEYS) && d.recordType === 'planProgramRunSessionReferenceRequirement' && d.schemaVersion === 1 &&
    fxIsId(d.ownerUid) && fxIsId(d.planRunId) && fxIsId(d.occurrenceId) && fxRequirementIdsValid(d.referenceIds);
}
// The ids one Session needs, ascending, or null when an id can't be built.
// Each item: { exerciseId, kind, referenceId }.
function fxRequiredRefsForOccurrence(planRunId, assignments, hashDeps) {
  return fxRefIdsForPairs(planRunId, fxRefsUsedByAssignments(assignments), hashDeps);
}
// REVISION 2: ids for a list of pairs, ascending by id (null if one can't be built).
function fxRefIdsForPairs(planRunId, pairs, hashDeps) {
  var used = pairs, out = [];
  for (var i = 0; i < used.length; i++) {
    var id = fxBuildReferenceId(planRunId, used[i].exerciseId, used[i].kind, hashDeps);
    if (!id) return null;
    out.push({ exerciseId: used[i].exerciseId, kind: used[i].kind, referenceId: id });
  }
  return out.sort(function (a, b) { return a.referenceId < b.referenceId ? -1 : a.referenceId > b.referenceId ? 1 : 0; });
}
// REVISION 2: the sets each assignment of a Session will run, given the
// Session's series documents (the same rule as planRunFailureEffectiveOccurrence:
// the first enabled series Rule with a moved-in prescription).
function fxEffectiveAssignments(occ, seriesDocsById) {
  if (typeof planRunFailureEffectiveOccurrence === 'function') return planRunFailureEffectiveOccurrence(occ, seriesDocsById || null).assignments;
  return occ.assignments;
}
function fxSameIdList(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
// Two sources are the same intended input (used to tell a retry from a new edit).
function fxCanon(v) {
  if (Array.isArray(v)) return '[' + v.map(fxCanon).join(',') + ']';
  if (fxIsObj(v)) return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + fxCanon(v[k]); }).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
function fxSameInput(a, b) { return !!a && !!b && a.amount === b.amount && a.unit === b.unit && fxCanon(a.source) === fxCanon(b.source); }

// ---- HISTORY evidence (read-only) -------------------------------------------------
// Every saved set of exactly this exercise that can supply the reference,
// newest first. Uses the app's own evidence walk (effective, corrected
// versions; recorded units; invalid units excluded) and its selected E1RM
// formula. Estimated 1RM: every weighted set with an E1RM. 1RM: recorded
// singles only (offered with "Use as 1RM"). A result in another unit than
// `destUnit` is listed but not usable -- never converted.
// REVISION 1: a workout's version counts as confirmed only once the
// correction data (heads and versions) has fully loaded and agrees with what
// is shown. Before that -- or when a head names a version that hasn't
// arrived -- an uncorrected-looking workout is NOT assumed to be version 1.
function fxWorkoutRevisionNumber(w) {
  if (!w) return { ok: false, n: null };
  if (typeof wcStore === 'undefined' || !wcStore || !wcStore.revReady || !wcStore.headReady || wcStore.unavailable) return { ok: false, n: null };
  var base = (typeof wcBaseOf === 'function') ? wcBaseOf(w) : w;
  var head = base && wcStore.heads ? wcStore.heads[base.id] : null;
  var info = w._wcInfo;
  if (!head) {
    if (info) return { ok: false, n: null };
    return { ok: true, n: 1 };
  }
  if (typeof head.currentRevision !== 'number' || !Number.isInteger(head.currentRevision) || head.currentRevision < 1) return { ok: false, n: null };
  if (head.currentRevision === 1) return info ? { ok: false, n: null } : { ok: true, n: 1 };
  if (!info || typeof info.revisionNumber !== 'number' || info.revisionNumber !== head.currentRevision || info.headRevision !== head.currentRevision) return { ok: false, n: null };
  return { ok: true, n: info.revisionNumber };
}
function fxEvidenceToChoice(ev, kind, formula, destUnit) {
  var X = SX();
  var rev = fxWorkoutRevisionNumber(ev.w);
  var reps = Number(X.fixed(ev.rq, 0));
  var repsExact = X.cmp(ev.rq, X.Q(BigInt(Number.isInteger(reps) ? reps : 0))) === 0;
  var value = kind === 'e1rm' ? Number(X.fixed(X.gramsTo(ev.e, ev.unit), 1)) : Number(X.fixed(X.gramsTo(ev.g, ev.unit), 2));
  var c = {
    type: kind === 'e1rm' ? 'historyE1rm' : 'historySingle',
    workoutId: ev.w.id, revisionNumber: rev.n, exerciseId: ev.row.exerciseId,
    rowId: (typeof ev.row.rowId === 'string' && ev.row.rowId) ? ev.row.rowId : null,
    setId: (typeof ev.s.setId === 'string' && ev.s.setId) ? ev.s.setId : null,
    exerciseIndex: ev.rowIdx, setIndex: ev.setIdx,
    weight: String(ev.s.weight).trim(), reps: reps, unit: ev.unit,
    formula: kind === 'e1rm' ? formula : null, workoutDate: Number(ev.w.date), value: value
  };
  var reason = null;
  if (!rev.ok) reason = 'sourceVersionUnconfirmed';
  else if (!fxIsId(c.workoutId) || !repsExact || !Number.isInteger(reps) || reps < 1 || !fxAmountValid(value) || !Number.isFinite(c.workoutDate)) reason = 'sourceUnreadable';
  else if (c.unit !== destUnit) reason = 'unitMismatch';
  return { source: c, usable: reason === null, reason: reason };
}
function fxHistoryChoices(exerciseId, kind, destUnit) {
  if (typeof statsEvidence !== 'function' || typeof statsLoadKind !== 'function') return [];
  if (statsLoadKind(exerciseId) !== 'weighted') return [];
  if (typeof statsInvalidate === 'function') statsInvalidate();
  var formula = statsFormula();
  var list = statsEvidence(exerciseId).filter(function (ev) {
    if (!ev || !ev.row || ev.row.exerciseId !== exerciseId) return false;
    return kind === 'e1rm' ? ev.e !== null : ev.single === true;
  });
  return list.map(function (ev) { return fxEvidenceToChoice(ev, kind, formula, destUnit); }).reverse();
}
// Re-checks a chosen HISTORY source against HISTORY as it is NOW. Refuses
// (never silently re-derives) when the workout is gone, was corrected since,
// its set/exercise/weight/reps/unit differ, the formula setting changed, or
// the unit isn't the destination unit.
function fxVerifyHistorySource(src, destUnit, kind) {
  if (!fxIsObj(src) || (src.type !== 'historyE1rm' && src.type !== 'historySingle')) return { ok: false, reason: 'sourceUnreadable' };
  // REVISION 1: the reference type is given by the caller, never inferred
  // from the source; a source of the other type is refused.
  if (PLAN_FIXED_REF_KINDS.indexOf(kind) === -1 || PLAN_FIXED_REF_SOURCE_TYPE_FOR_KIND[kind] !== src.type) return { ok: false, reason: 'sourceTypeMismatch' };
  if (src.unit !== destUnit) return { ok: false, reason: 'unitMismatch' };
  if (kind === 'e1rm' && src.formula !== statsFormula()) return { ok: false, reason: 'formulaChanged' };
  var w = (appDb.workouts || []).filter(function (x) { return x && x.id === src.workoutId; })[0];
  if (!w) return { ok: false, reason: 'sourceMissing' };
  var rev = fxWorkoutRevisionNumber(w);
  if (!rev.ok) return { ok: false, reason: 'sourceVersionUnconfirmed' };
  if (rev.n !== src.revisionNumber) return { ok: false, reason: 'sourceCorrected' };
  var choices = fxHistoryChoices(src.exerciseId, kind, destUnit).filter(function (c) {
    var s = c.source;
    return s.workoutId === src.workoutId && s.exerciseIndex === src.exerciseIndex && s.setIndex === src.setIndex;
  });
  if (!choices.length) return { ok: false, reason: 'sourceChanged' };
  var c = choices[0];
  if (!c.usable) return { ok: false, reason: c.reason };
  var keys = PLAN_FIXED_REF_HISTORY_SOURCE_KEYS;
  for (var i = 0; i < keys.length; i++) if (c.source[keys[i]] !== src[keys[i]]) return { ok: false, reason: 'sourceChanged' };
  return { ok: true, value: c.source.value };
}
var FX_REASON_TEXT = {
  unitMismatch: 'It was recorded in a different weight unit than yours. Weights are never converted.',
  sourceCorrected: 'That workout was corrected in HISTORY after you chose it. Choose again.',
  sourceChanged: 'That result changed in HISTORY after you chose it. Choose again.',
  sourceMissing: 'That workout is no longer in HISTORY. Choose again or enter a value.',
  sourceVersionUnconfirmed: 'That workout’s latest version couldn’t be confirmed. Try again shortly.',
  sourceUnreadable: 'That result can’t be read reliably.',
  formulaChanged: 'Your Estimated 1RM formula setting changed after you chose it. Choose again.',
  tooManyFixedReferencesInOneSession: 'A Session in this Program could use more than 6 Estimated 1RM / 1RM references. Each exercise and reference type counts once: an exercise using both Estimated 1RM and 1RM counts as two.',
  sourceTypeMismatch: 'That result is the wrong kind for this reference (an Estimated 1RM needs an Estimated 1RM result; a 1RM needs a single used as 1RM).'
};
function fxReasonText(r) { return FX_REASON_TEXT[r] || 'That result can’t be used.'; }
function fxSourceText(src, unitLabel) {
  if (!src || src.type === 'manual') return 'Entered by you';
  var d = new Date(src.workoutDate);
  var date = isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  var u = src.unit === 'kg' ? 'kg' : 'lbs';
  if (src.type === 'historySingle') return 'From HISTORY: ' + date + ', single of ' + src.weight + ' ' + u + ' (used as 1RM)';
  var f = src.formula ? src.formula.charAt(0).toUpperCase() + src.formula.slice(1) : '';
  return 'From HISTORY: ' + date + ', ' + src.weight + ' ' + u + ' × ' + src.reps + ' (' + f + ')';
}

// ---- Load resolution -----------------------------------------------------------
// Fills the fixed-reference sets of ONE assignment's logger sets in place.
// fixedRefs: { byKey: {exercise|kind: {amount, unit, version, from}}, unavailable: {exercise|kind: reason} } or null.
// A set fills only when the row runs its PRESCRIBED exercise, the reference
// is available and in the app's weight unit. Otherwise it stays blank and
// the reason is reported (never a converted, borrowed or guessed value).
function fxResolveAssignmentSets(sets, orderedSets, assignment, rowExerciseId, fixedRefs, appUnit) {
  var notes = [];
  (orderedSets || []).forEach(function (os, i) {
    var p = os && os.prescribed; var kind = fxKindForLoadType(p ? p.loadType : null);
    if (!kind || !sets[i]) return;
    var key = fxKey(assignment.exerciseId, kind);
    var why = null, entry = null;
    if (rowExerciseId !== assignment.exerciseId) why = 'exerciseReplaced';
    else if (!fixedRefs) why = 'unavailable';
    else if (fixedRefs.unavailable && fixedRefs.unavailable[key]) why = fixedRefs.unavailable[key];
    else if (!fixedRefs.byKey || !fixedRefs.byKey[key]) why = 'unavailable';
    else { entry = fixedRefs.byKey[key]; if (entry.unit !== appUnit) why = 'unitMismatch'; }
    var pct = p ? parseFloat(p.percent) : NaN;
    if (!why && isNaN(pct)) why = 'noPercent';
    if (why) { if (notes.indexOf(why + '|' + key) === -1) notes.push(why + '|' + key); return; }
    sets[i].weight = String(resolvePercent1RMWeight(pct, entry.amount));
    sets[i].autoFilled = true;
    sets[i].autoType = 'fixedReference';
  });
  return notes;
}

// One plain sentence for the sets a Session left blank (notes from fxResolveAssignmentSets).
function fxBlankNoteText(notes) {
  var reasons = (notes || []).map(function (n) { return n.split('|')[0]; });
  var kinds = (notes || []).map(function (n) { return PLAN_FIXED_REF_LABELS[n.split('|').pop()] || 'reference'; }).filter(function (k, i, a) { return a.indexOf(k) === i; });
  var what = kinds.join(' / ') + ' sets were left blank';
  if (reasons.indexOf('unitMismatch') !== -1) return what + ': the reference is recorded in a different weight unit than your current setting. Nothing is converted.';
  if (reasons.indexOf('exerciseReplaced') !== -1) return what + ': this row runs a different exercise than the one the reference is for.';
  if (reasons.indexOf('startedWithoutStamp') !== -1 || reasons.indexOf('notInStamp') !== -1) return what + ': the value this Session started with wasn’t recorded, so a later value isn’t used.';
  if (reasons.indexOf('notRecorded') !== -1) return what + ': this Program Run has no fixed reference for them.';
  return what + ': the reference isn’t available.';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    PLAN_FIXED_REF_LOAD_TYPES: PLAN_FIXED_REF_LOAD_TYPES, PLAN_FIXED_REF_KINDS: PLAN_FIXED_REF_KINDS, PLAN_FIXED_REF_MAX_PER_SESSION: PLAN_FIXED_REF_MAX_PER_SESSION,
    fxKindForLoadType: fxKindForLoadType, fxKey: fxKey, fxRefsUsedByAssignments: fxRefsUsedByAssignments, fxRefsRequiredByOccurrences: fxRefsRequiredByOccurrences,
    fxBuildReferenceId: fxBuildReferenceId, fxSourceValid: fxSourceValid, fxStartEntryValid: fxStartEntryValid, fxValidateStartFixedReferences: fxValidateStartFixedReferences,
    fxRefDocValid: fxRefDocValid, fxStampDocValid: fxStampDocValid, fxResolveAssignmentSets: fxResolveAssignmentSets
  };
}
