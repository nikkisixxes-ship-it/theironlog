'use strict';
// =============================================================================
// RUN WORKOUT CORRECTIONS -- Phase 1 (versioned HISTORY corrections).
//
// A finished Program Run workout (workouts/{id}, recordKind
// 'canonicalWorkout') is never changed: it is VERSION 1. A correction is a
// numbered, create-only revision (workoutRevisions/{id}_r{n}, n >= 2) linked
// to its predecessor (supersedesRevision n-1), plus the workout's
// current-version head (workoutRevisionHeads/{id}). Both are written in one
// transaction; the Firestore rules (candidate S3C) accept each only together
// with the other, and never allow either to change afterwards.
//
// READ MODEL: appDb.workouts holds each workout's EFFECTIVE version (the
// original's identity with the latest complete revision's content), so
// HISTORY, stats, PR/E1RM badges, exercise history, export and the Logger's
// "last time" all follow corrections without any other change. The
// original is kept on the effective object (non-enumerable _wcBase) and all
// versions stay readable for the details view.
//
// PHASE 1 BOUNDARY (deliberate): nothing here writes a Run, occurrence,
// progression state, decision, application record or reference. A workout
// with a PENDING progression decision cannot be corrected (Phase 2 will
// supersede/recalculate it). Session-basis Working Load / Training Max
// values are recorded in the revision only -- never carried forward.
//
// SESSION BASIS -- three distinct things, never merged:
//   runRecorded   what the Run's records hold for this Session (the value
//                 its progression evaluation used AT FINISH, or the replaced
//                 value) -- read-only, with its source; often not recorded,
//                 and not necessarily what every set used (the value can be
//                 changed during the workout, and the Run does not link such
//                 changes to sets);
//   sessionValue  the value this correction records for the Session;
//   setValues     per set, the value that set actually used, only where it
//                 differed from the session value (entered by the lifter;
//                 never inferred).
// =============================================================================

var WC_REVISION_KIND = 'canonicalWorkoutRevision';
// PHASE 2C: individually logged workouts (no recordKind) are corrected the
// same way -- the saved record stays VERSION 1, each correction is a
// create-only revision of this kind, plus the same current-version head. No
// Program Run record is read or written for them.
var WC_IND_REVISION_KIND = 'individualWorkoutRevision';
var WC_IDENTITY_KEYS = ['planRunId', 'planOccurrenceId', 'planTemplateId', 'headRevisionId', 'planMicrocycleId', 'planSessionId', 'completionState'];
var WC_DRAFT_SCHEMA = 'ironlog.workoutCorrectionDraft';
var WC_DRAFT_VERSION = 1;
var WC_DRAFT_PREFIX = 'ironlog.workoutCorrectionDraft:'; // + uid + ':' + workoutId

// ---- live store (reset for every signed-in session) -------------------------
var wcStore = { session: null, revisions: {}, heads: {}, revReady: false, headReady: false, unavailable: false };
// The open correction (one at a time; it is also currentWorkout._correction).
var wcSession = null;

function wcUid() { return (typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || null; }
function wcClone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
function wcEsc(t) { return (typeof escapeHtml === 'function') ? escapeHtml(String(t == null ? '' : t)) : String(t); }
function wcIsRunWorkout(w) { return !!w && w.recordKind === 'canonicalWorkout'; }
// An individually logged workout: saved by the ordinary Logger (no recordKind
// at all). Imported data is never a workout record (it lives in importedSets).
function wcIsIndividualWorkout(w) {
  return !!w && typeof w === 'object' && !Object.prototype.hasOwnProperty.call(w, 'recordKind') && typeof w.id === 'string' && w.id.length > 0 && w.id.length <= 200 && w.id.indexOf('/') === -1 && Array.isArray(w.exercises);
}
function wcIsCorrectable(w) { return wcIsRunWorkout(w) || wcIsIndividualWorkout(w); }
function wcRevisionId(workoutId, n) { return workoutId + '_r' + n; }
function wcMillis(t) {
  if (t == null) return null;
  if (typeof t === 'number') return t;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.seconds === 'number') return t.seconds * 1000 + Math.floor((t.nanoseconds || 0) / 1e6);
  return null;
}

// ---- pure model --------------------------------------------------------------
function wcRevisionDocValid(r) {
  if (!r || typeof r !== 'object' || (r.recordKind !== WC_REVISION_KIND && r.recordKind !== WC_IND_REVISION_KIND)) return false;
  if (typeof r.workoutId !== 'string' || !r.workoutId) return false;
  if (typeof r.revisionNumber !== 'number' || r.revisionNumber < 2 || Math.floor(r.revisionNumber) !== r.revisionNumber) return false;
  if (r.supersedesRevision !== r.revisionNumber - 1) return false;
  if (typeof r.name !== 'string' || typeof r.date !== 'number') return false;
  if (!Array.isArray(r.exercises) || !r.exercises.length) return false;
  if (!Array.isArray(r.rowNotes) || r.rowNotes.length !== r.exercises.length) return false;
  if (!Array.isArray(r.sessionBasis)) return false;
  return true;
}
function wcIdentityMatches(rev, base) {
  if (!rev || !base || rev.workoutId !== base.id) return false;
  // PHASE 2C: an individual revision applies only to an individual workout
  // (whose record may predate ownerUid), a Run revision only to a Run workout.
  // REVISION 1: an individual version must keep version 1's unit exactly.
  if (wcIsIndividualWorkout(base)) return rev.recordKind === WC_IND_REVISION_KIND && (!base.ownerUid || rev.ownerUid === base.ownerUid) &&
    (Object.prototype.hasOwnProperty.call(base, 'unit') ? base.unit : null) === (Object.prototype.hasOwnProperty.call(rev, 'unit') ? rev.unit : null);
  if (rev.recordKind !== WC_REVISION_KIND || rev.ownerUid !== base.ownerUid) return false;
  return WC_IDENTITY_KEYS.every(function (k) { return rev[k] === base[k]; });
}
// The highest complete revision at or below the head (a head that arrives
// before its revision document keeps showing the last complete version).
function wcLatestRevision(workoutId, base) {
  var head = wcStore.heads[workoutId];
  if (!head || typeof head.currentRevision !== 'number') return null;
  var revs = wcStore.revisions[workoutId] || {};
  for (var n = head.currentRevision; n >= 2; n--) {
    var r = revs[n];
    if (r && wcRevisionDocValid(r) && wcIdentityMatches(r, base)) return r;
  }
  return null;
}
function wcEffective(base) {
  if (!wcIsCorrectable(base)) return base;
  var rev = wcLatestRevision(base.id, base);
  if (!rev) return base;
  var eff = Object.assign({}, base, {
    name: rev.name, date: rev.date, duration: rev.duration, bodyweight: rev.bodyweight, exercises: rev.exercises
  });
  if (Object.prototype.hasOwnProperty.call(rev, 'unit')) eff.unit = rev.unit; else delete eff.unit;
  var head = wcStore.heads[base.id];
  Object.defineProperty(eff, '_wcBase', { value: base, enumerable: false });
  Object.defineProperty(eff, '_wcInfo', {
    value: { revisionNumber: rev.revisionNumber, headRevision: head ? head.currentRevision : rev.revisionNumber, correctedAt: wcMillis(rev.createdAt), rowNotes: rev.rowNotes, sessionBasis: rev.sessionBasis },
    enumerable: false
  });
  return eff;
}
function wcBaseOf(w) { return (w && w._wcBase) ? w._wcBase : w; }
function wcApplyToList(list) { return (list || []).map(function (w) { return wcEffective(wcBaseOf(w)); }); }
function wcIsCorrected(w) { return !!(w && w._wcInfo); }
// Version 1 is the original; later ones are the revisions present up to the head.
function wcVersionsOf(workoutId) {
  var cur = (appDb.workouts || []).filter(function (x) { return x.id === workoutId; })[0];
  var base = wcBaseOf(cur);
  if (!base) return [];
  var v1 = { n: 1, doc: base, at: wcMillis(base.createdAt), rowNotes: base.exercises.map(function () { return ''; }), sessionBasis: null, runRecordedBasis: [] };
  var out = [v1];
  var head = wcStore.heads[workoutId];
  var revs = wcStore.revisions[workoutId] || {};
  var top = head ? head.currentRevision : 1;
  for (var n = 2; n <= top; n++) {
    var r = revs[n];
    if (!r || !wcRevisionDocValid(r) || !wcIdentityMatches(r, base)) continue;
    out.push({ n: n, doc: Object.assign({}, base, { name: r.name, date: r.date, duration: r.duration, bodyweight: r.bodyweight, exercises: r.exercises, unit: r.unit }), at: wcMillis(r.createdAt), rowNotes: r.rowNotes, sessionBasis: r.sessionBasis, revision: r });
  }
  // Version 1 recorded no session or per-set value. What the Run's records
  // hold for this Session is the same for every version (it is read from the
  // Run when a correction is made and stored with it); the latest version's
  // copy is shown for version 1. Nothing is read or inferred here.
  var latest = out.length > 1 ? out[out.length - 1].sessionBasis : null;
  v1.runRecordedBasis = (latest || []).map(function (b) { return { planRuleId: b.planRuleId, exerciseId: b.exerciseId, valueKind: b.valueKind, runRecorded: b.runRecorded || null, runRecordedSource: b.runRecordedSource || 'notRecorded' }; });
  return out;
}

// ---- what changed --------------------------------------------------------------
function wcExName(id) { var e = (typeof getExercise === 'function') ? getExercise(id) : null; return e ? e.name : id; }
function wcSetText(s) {
  if (!s) return '—';
  var w = (s.weight !== '' && s.weight != null) ? String(s.weight) : '';
  var r = (s.reps !== '' && s.reps != null) ? String(s.reps) : '';
  var t = (s.time !== '' && s.time != null) ? String(s.time) + 's' : '';
  var core = w && r ? (w + ' × ' + r) : (r ? (r + ' reps') : (w ? w : (t || 'blank')));
  if (w && t && !r) core = w + ' × ' + t;
  if (s.rpe !== '' && s.rpe != null) core += ' @' + s.rpe;
  return core + (s.completed ? '' : ' (not done)');
}
function wcBasisText(b) { return (b && typeof b.amount === 'number') ? (b.amount + ' ' + (b.unit || '')).trim() : 'not recorded'; }
function wcFmtDate(ms) { return ms == null ? '—' : new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
function wcFmtDur(sec) { return (typeof fmtDuration === 'function' && sec) ? fmtDuration(sec) : (sec ? String(sec) + 's' : '—'); }
// Rows and sets are matched by their recorded ids when both versions have
// them, otherwise by position (older workouts).
function wcDiff(a, b) {
  var out = [];
  if (!a || !b) return out;
  var A = a.doc, B = b.doc;
  if (A.name !== B.name) out.push('Name: “' + A.name + '” → “' + B.name + '”');
  if (A.date !== B.date) out.push('Date: ' + wcFmtDate(A.date) + ' → ' + wcFmtDate(B.date));
  if ((A.duration || null) !== (B.duration || null)) out.push('Duration: ' + wcFmtDur(A.duration) + ' → ' + wcFmtDur(B.duration));
  if (String(A.bodyweight == null ? '' : A.bodyweight) !== String(B.bodyweight == null ? '' : B.bodyweight)) out.push('Bodyweight: ' + (A.bodyweight || '—') + ' → ' + (B.bodyweight || '—'));
  var usedB = {};
  function findRow(ra, i) {
    if (ra.rowId) { for (var j = 0; j < B.exercises.length; j++) if (!usedB[j] && B.exercises[j].rowId === ra.rowId) return j; }
    if (!ra.rowId || !B.exercises.some(function (x) { return !!x.rowId; })) { if (i < B.exercises.length && !usedB[i]) return i; }
    return -1;
  }
  A.exercises.forEach(function (ra, i) {
    var j = findRow(ra, i);
    if (j === -1) { out.push('Removed ' + wcExName(ra.exerciseId)); return; }
    usedB[j] = true;
    var rb = B.exercises[j];
    var label = wcExName(rb.exerciseId);
    if (ra.exerciseId !== rb.exerciseId) out.push('Exercise: ' + wcExName(ra.exerciseId) + ' → ' + label);
    var usedS = {};
    ra.sets.forEach(function (sa, si) {
      var k = -1;
      if (sa.setId) { for (var q = 0; q < rb.sets.length; q++) if (!usedS[q] && rb.sets[q].setId === sa.setId) { k = q; break; } }
      if (k === -1 && !sa.setId && si < rb.sets.length && !usedS[si]) k = si;
      if (k === -1) { out.push(label + ': removed set ' + (si + 1) + ' (' + wcSetText(sa) + ')'); return; }
      usedS[k] = true;
      var sb = rb.sets[k];
      if (wcSetText(sa) !== wcSetText(sb)) out.push(label + ' set ' + (k + 1) + ': ' + wcSetText(sa) + ' → ' + wcSetText(sb));
    });
    rb.sets.forEach(function (sb, q) { if (!usedS[q]) out.push(label + ': added set ' + (q + 1) + ' (' + wcSetText(sb) + ')'); });
    if (JSON.stringify(ra.perfVideos || []) !== JSON.stringify(rb.perfVideos || [])) out.push(label + ': performance videos changed');
    var na = (a.rowNotes && a.rowNotes[i]) || '', nb = (b.rowNotes && b.rowNotes[j]) || '';
    if (na !== nb) out.push(label + ': workout note ' + (na ? (nb ? 'changed' : 'removed') : 'added'));
  });
  B.exercises.forEach(function (rb, j) { if (!usedB[j]) out.push('Added ' + wcExName(rb.exerciseId)); });
  var basisKey = function (x) { return x.planRuleId; };
  var ba = {}, bb = {};
  (a.sessionBasis || []).forEach(function (x) { ba[basisKey(x)] = x; });
  (b.sessionBasis || []).forEach(function (x) { bb[basisKey(x)] = x; });
  Object.keys(bb).forEach(function (k) {
    var x = bb[k], pa = ba[k];
    var noun = x.valueKind === 'trainingMax' ? 'Training Max' : 'Working Load';
    // Version 1 recorded no session value. Against version 1, a session value
    // that simply repeats what the Run recorded is not listed as a change;
    // anything else is shown as "not recorded in version 1 -> value".
    if (pa) {
      if (JSON.stringify(pa.sessionValue || null) !== JSON.stringify(x.sessionValue || null)) {
        out.push(wcExName(x.exerciseId) + ' ' + noun + ' recorded for this session: ' + wcBasisText(pa.sessionValue) + ' → ' + wcBasisText(x.sessionValue));
      }
    } else if (x.sessionValue && JSON.stringify(x.sessionValue) !== JSON.stringify(x.runRecorded || null)) {
      out.push(wcExName(x.exerciseId) + ' ' + noun + ' recorded for this session: not recorded in version 1' + (x.runRecorded ? ' (the Run recorded ' + wcBasisText(x.runRecorded) + ')' : '') + ' → ' + wcBasisText(x.sessionValue));
    }
    // Per-set values used, compared by the set's position in each version.
    var setKey = function (v) { return v.setId || ('#' + v.exerciseIndex + '.' + v.setIndex); };
    var before = {}, after = {};
    ((pa && pa.setValues) || []).forEach(function (v) { before[setKey(v)] = v; });
    (x.setValues || []).forEach(function (v) { after[setKey(v)] = v; });
    Object.keys(after).concat(Object.keys(before).filter(function (q) { return !after[q]; })).forEach(function (q) {
      var A0 = before[q], B0 = after[q];
      if (A0 && B0 && JSON.stringify(A0.value) === JSON.stringify(B0.value)) return;
      var ref = B0 || A0;
      var row = B.exercises[ref.exerciseIndex];
      var label = row ? wcExName(row.exerciseId) : wcExName(x.exerciseId);
      var none = pa ? 'session value' : 'not recorded in version 1';
      out.push(label + ' set ' + (ref.setIndex + 1) + ' used ' + noun + ': ' + (A0 ? wcBasisText(A0.value) : none) + ' → ' + (B0 ? wcBasisText(B0.value) : 'session value'));
    });
  });
  return out;
}

// ---- listeners (called from app-core.js setupListeners) ------------------------
function wcResetStore() { wcStore = { session: null, revisions: {}, heads: {}, revReady: false, headReady: false, unavailable: false }; }
function wcAttachListeners(mySession, onFirstSettled, onChange) {
  wcResetStore();
  wcStore.session = mySession;
  var settledCalled = false;
  function settle() { if (!settledCalled && wcStore.revReady && wcStore.headReady) { settledCalled = true; onFirstSettled(); } }
  function fail(which, err) {
    // Rules not published yet, or a read failure: originals are shown and
    // corrections are unavailable. Never blocks the app.
    console.warn('[IRON LOG corrections] ' + which + ' listener unavailable — showing original workouts; corrections disabled.', err && err.code);
    wcStore.unavailable = true;
    wcStore.revReady = true; wcStore.headReady = true;
    settle();
  }
  if (typeof COL_WORKOUT_REVISIONS === 'undefined' || !COL_WORKOUT_REVISIONS || !COL_WORKOUT_REVISION_HEADS) { fail('setup', null); return []; }
  var u1 = COL_WORKOUT_REVISIONS.onSnapshot(function (snap) {
    if (wcStore.session !== mySession) return;
    var revs = {};
    snap.docs.forEach(function (d) { var r = d.data(); if (r && typeof r.workoutId === 'string' && typeof r.revisionNumber === 'number' && d.id === wcRevisionId(r.workoutId, r.revisionNumber)) { (revs[r.workoutId] = revs[r.workoutId] || {})[r.revisionNumber] = r; } });
    wcStore.revisions = revs; wcStore.revReady = true;
    settle(); if (settledCalled && onChange) onChange();
  }, function (err) { if (wcStore.session !== mySession) return; fail('revisions', err); });
  var u2 = COL_WORKOUT_REVISION_HEADS.onSnapshot(function (snap) {
    if (wcStore.session !== mySession) return;
    var heads = {};
    snap.docs.forEach(function (d) { var h = d.data(); if (h && h.workoutId === d.id && typeof h.currentRevision === 'number') heads[d.id] = h; });
    wcStore.heads = heads; wcStore.headReady = true;
    settle(); if (settledCalled && onChange) onChange();
  }, function (err) { if (wcStore.session !== mySession) return; fail('heads', err); });
  return [u1, u2];
}
function wcCurrentRevisionNumber(workoutId) { var h = wcStore.heads[workoutId]; return h && typeof h.currentRevision === 'number' ? h.currentRevision : 1; }

// ---- persistence: one transaction, revision + head ------------------------------
async function wcCommitRevision(revDoc) {
  var uid = wcUid();
  if (!uid || uid !== revDoc.ownerUid) return { outcome: 'refused', reason: 'accountChanged' };
  if (revDoc.recordKind === WC_IND_REVISION_KIND) return wcCommitIndividualRevision(revDoc, uid);
  // PHASE 2A: the save goes through the Run persistence layer, which writes
  // the revision, the head and any re-checked waiting decision in ONE
  // transaction (or nothing).
  if (wcPhase2Available()) {
    try { return await fsPlanRunPersistence.fsPlanRunCommitWorkoutCorrection({ ownerUid: uid, revision: revDoc }); }
    catch (e) { throw { code: e && (e.sdkCode || e.code) }; }
  }
  var headRef = COL_WORKOUT_REVISION_HEADS.doc(revDoc.workoutId);
  var revRef = COL_WORKOUT_REVISIONS.doc(wcRevisionId(revDoc.workoutId, revDoc.revisionNumber));
  var workoutRef = COL_WORKOUTS.doc(revDoc.workoutId);
  return fsDb.runTransaction(async function (tx) {
    var rSnap = await tx.get(revRef);
    if (rSnap.exists) {
      // This exact attempt may already have committed (reply lost).
      if (rSnap.data().operationId === revDoc.operationId) return { outcome: 'alreadySaved', revisionNumber: revDoc.revisionNumber };
      var h0 = await tx.get(headRef);
      return { outcome: 'versionAdvanced', currentRevision: h0.exists ? h0.data().currentRevision : revDoc.revisionNumber };
    }
    var hSnap = await tx.get(headRef);
    var cur = hSnap.exists ? hSnap.data().currentRevision : 1;
    if (cur !== revDoc.supersedesRevision) return { outcome: 'versionAdvanced', currentRevision: cur };
    if (typeof COL_WORKOUT_DELETION_HEADS !== 'undefined' && COL_WORKOUT_DELETION_HEADS) { var dSnap = await tx.get(COL_WORKOUT_DELETION_HEADS.doc(revDoc.workoutId)); if (dSnap.exists && dSnap.data().deleted === true) return { outcome: 'workoutDeleted' }; }
    var wSnap = await tx.get(workoutRef);
    if (!wSnap.exists || !wcIsRunWorkout(wSnap.data()) || !wcIdentityMatches(revDoc, wSnap.data())) return { outcome: 'refused', reason: 'originalMismatch' };
    var ts = firebase.firestore.FieldValue.serverTimestamp();
    tx.set(revRef, Object.assign({}, revDoc, { createdAt: ts }));
    tx.set(headRef, { ownerUid: uid, workoutId: revDoc.workoutId, currentRevision: revDoc.revisionNumber, changeCount: revDoc.revisionNumber - 1, lastOperationId: revDoc.operationId, updatedAt: ts });
    return { outcome: 'saved', revisionNumber: revDoc.revisionNumber };
  });
}

// ---- PHASE 2A: re-checking a waiting decision ------------------------------------
// The most Program decision records one correction may change (= the most
// enabled Rules a Session can have, PLAN_RUN_SAFETY_CAPS
// .maxEnabledRulesPerOccurrence). Above it the correction is refused whole
// before anything is written; it is never split or partly applied.
var PLAN_RUN_CR_MAX_DECISION_RECORDS = 40;
function wcTooManyHtml(r) {
  return '<p data-testid="wc-too-many">This correction would change too many Program decisions at once (' + Number(r.count) + '; the most is ' + Number(r.limit) + '). A correction is saved as one change, so nothing was saved and no decision was skipped.</p>' +
    '<p>Your changes are still open here. You can undo some of them, or Cancel.</p>';
}
function wcPhase2Available() {
  return typeof fsPlanRunPersistence !== 'undefined' && fsPlanRunPersistence && typeof fsPlanRunPersistence.fsPlanRunCommitWorkoutCorrection === 'function' && typeof fsPlanRunPersistence.fsPlanRunPlanWorkoutCorrection === 'function';
}
// Does this correction have a Program decision still waiting for it?
function wcHasWaitingDecision(s) {
  return !!(s && s.ctx && Array.isArray(s.ctx.rules) && s.ctx.rules.some(function (r) { return r.pendingDecisionIds && r.pendingDecisionIds.length; }));
}
function wcFmtValue(v) { return v && typeof v.amount === 'number' ? (Math.round(v.amount * 100) / 100) + ' ' + v.unit : '—'; }
var WC_NOT_RECALC_TEXT = {
  runNotActive: 'This Program Run is no longer active, so the waiting decision stays as it was (made from version 1).',
  laterSessionRecorded: 'A later Session of this series is already recorded, so the waiting decision stays as it was (made from version 1).',
  evidenceMissing: 'The records needed to re-check it exactly aren’t available, so the waiting decision stays as it was (made from version 1).',
  evidenceInconsistent: 'The records needed to re-check it exactly don’t match, so the waiting decision stays as it was (made from version 1).',
  stateUnavailable: 'Its progression record couldn’t be read, so the waiting decision stays as it was (made from version 1).',
  idTooLong: 'This workout has been corrected too many times to re-check it, so the waiting decision stays as it was.',
  decisionLimit: 'This progression has reached its limit of recorded decisions, so the waiting decision stays as it was.',
  noApprovalMarker: 'The waiting decision stays as it was (made from version 1).'
};
// One line per Rule whose waiting decision the save re-checked (or couldn't).
function wcDecisionEffectLines(plans, future) {
  var out = [];
  (plans || []).forEach(function (pl) {
    if (pl.result === 'none') return;
    var ex = '<b>' + wcEsc(wcExName(pl.exerciseId)) + '</b>: ';
    var will = future ? 'will be ' : 'was ';
    if (pl.result === 'unchanged') { out.push(ex + 'checked against the corrected sets — the waiting ' + (pl.kind === 'success' ? 'proposed increase' : 'recommendation') + ' stays the same.'); return; }
    if (pl.result === 'notRecalculated') { out.push(ex + wcEsc(WC_NOT_RECALC_TEXT[pl.reason] || WC_NOT_RECALC_TEXT.noApprovalMarker)); return; }
    var o = pl.outcome || {};
    var why = o.outcome === 'reviewed' ? 'the corrected sets can’t be evaluated against this prescription'
      : o.outcome === 'notAttempted' ? 'the corrected sets show it wasn’t attempted'
      : (o.decision === 'passed' ? 'the corrected sets are a pass' : 'the corrected sets are a miss');
    var old = pl.kind === 'success' ? 'proposed increase' + (pl.supersededProposal ? ' (' + wcEsc(wcFmtValue(pl.supersededProposal.proposedValue)) + ')' : '') : 'recommendation';
    var line = ex + wcEsc(why) + ', so the waiting ' + old + ' ' + will + 'withdrawn (kept in history). ';
    if (pl.newKind === 'success' && pl.proposal) line += 'A proposed increase to ' + wcEsc(wcFmtValue(pl.proposal.proposedValue)) + ' (+' + wcEsc(wcFmtValue(pl.proposal.increase)) + ') ' + (future ? 'will replace' : 'replaces') + ' it. <b>It still needs your approval.</b>';
    else if (pl.newKind === 'failure') line += 'A new recommendation ' + (future ? 'will replace' : 'replaces') + ' it for you to decide.';
    else line += 'No new decision is needed.';
    out.push(line);
  });
  return out;
}
function wcDecisionEffectHtml(lines) { return '<ul class="wc-effects" data-testid="wc-decision-effects">' + lines.map(function (l) { return '<li>' + l + '</li>'; }).join('') + '</ul>'; }

// ---- drafts (bound to the revision being edited) --------------------------------
function wcDraftKey(uid, workoutId) { return WC_DRAFT_PREFIX + uid + ':' + workoutId; }
function wcLocal() { try { return (typeof localStorage !== 'undefined') ? localStorage : null; } catch (e) { return null; } }
function wcDraftRead(uid, workoutId) {
  var ls = wcLocal(); if (!ls) return null;
  try {
    var d = JSON.parse(ls.getItem(wcDraftKey(uid, workoutId)) || 'null');
    if (!d || d.schema !== WC_DRAFT_SCHEMA || d.version !== WC_DRAFT_VERSION || d.ownerUid !== uid || d.workoutId !== workoutId || typeof d.baseRevision !== 'number' || !d.workout) return null;
    return d;
  } catch (e) { return null; }
}
function wcDraftClear(uid, workoutId) { var ls = wcLocal(); if (ls) try { ls.removeItem(wcDraftKey(uid, workoutId)); } catch (e) {} }
function wcDraftExists(workoutId) { var uid = wcUid(); return !!(uid && wcDraftRead(uid, workoutId)); }
var wcDraftLast = null, wcDraftTimer = null, wcDraftFailed = false;
function wcDraftSaveNow() {
  var s = wcSession;
  if (!s || !currentWorkout || currentWorkout._correction !== s || wcUid() !== s.ownerUid) return;
  var ls = wcLocal(); if (!ls) return;
  (s.basis || []).forEach(function (b0) { wcNormalizeSetValues(currentWorkout.exercises, b0); });
  var body = { schema: WC_DRAFT_SCHEMA, version: WC_DRAFT_VERSION, ownerUid: s.ownerUid, workoutId: s.workoutId, baseRevision: s.baseRevision,
    workout: wcEditorSnapshot(), basis: wcClone(s.basis), pendingRevision: s.pendingRevision ? wcClone(s.pendingRevision) : null };
  // REVISION 1: the editor as it was when the waiting attempt was made.
  if (s.pendingRevision && !s.pendingSnapKey) s.pendingSnapKey = wcDraftSnapKey(body.workout, body.basis);
  body.pendingSnapKey = s.pendingRevision ? s.pendingSnapKey : null;
  var text = JSON.stringify(body);
  if (text === wcDraftLast) return;
  try { ls.setItem(wcDraftKey(s.ownerUid, s.workoutId), JSON.stringify(Object.assign({ savedAt: Date.now() }, body))); wcDraftLast = text; }
  catch (e) { if (!wcDraftFailed && typeof showToast === 'function') { wcDraftFailed = true; showToast('This browser can’t keep a recovery copy of your correction. Save before leaving IRON LOG.', 'error'); } }
}
function wcDraftStart() {
  wcDraftStop();
  wcDraftLast = null;
  wcDraftTimer = setInterval(wcDraftSaveNow, 1500);
}
function wcDraftStop() { if (wcDraftTimer) clearInterval(wcDraftTimer); wcDraftTimer = null; }
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') wcDraftSaveNow(); });
  if (typeof window !== 'undefined') window.addEventListener('pagehide', wcDraftSaveNow);
}
// The editor's workout, including each row's workout note.
function wcEditorSnapshot() {
  var w = Object.assign({}, currentWorkout);
  delete w._isEdit; delete w._correction;
  return wcClone(w);
}

// ---- opening a correction ----------------------------------------------------------
function wcAvailable() {
  return !wcStore.unavailable && typeof COL_WORKOUT_REVISIONS !== 'undefined' && !!COL_WORKOUT_REVISIONS &&
    typeof fsPlanRunPersistence !== 'undefined' && !!fsPlanRunPersistence.fsPlanRunReadCorrectionContext;
}
// PHASE 2C: an individual correction needs only the correction records.
function wcAvailableIndividual() {
  return !wcStore.unavailable && wcStore.revReady && wcStore.headReady && typeof COL_WORKOUT_REVISIONS !== 'undefined' && !!COL_WORKOUT_REVISIONS && !!COL_WORKOUT_REVISION_HEADS && typeof fsDb !== 'undefined' && !!fsDb;
}
function wcIsIndividualSession(s) { return !!(s && s.kind === 'individual'); }
function wcExplain(title, html, buttons) {
  var old = document.getElementById('wc-overlay'); if (old && old.parentNode) old.remove();
  var el = document.createElement('div');
  el.id = 'wc-overlay';
  el.setAttribute('data-testid', 'wc-overlay');
  el.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.8);z-index:300;display:flex;align-items:center;justify-content:center;padding:20px';
  var btns = (buttons && buttons.length ? buttons : [{ label: 'OK', cls: 'btn-primary', testid: 'wc-ok-btn', action: function () {} }]);
  el.innerHTML = '<div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:22px;width:100%;max-width:420px;max-height:85vh;overflow:auto">' +
    '<h3 style="font-family:var(--font-display);font-size:20px;font-weight:800;text-transform:uppercase;margin-bottom:8px">' + wcEsc(title) + '</h3>' +
    '<div style="font-size:14px;color:var(--text2);line-height:1.5">' + html + '</div>' +
    '<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:16px">' + btns.map(function (b, i) { return '<button class="btn ' + (b.cls || 'btn-secondary') + '" style="flex:1 1 130px;white-space:normal" data-wc-i="' + i + '" data-testid="' + (b.testid || '') + '">' + wcEsc(b.label) + '</button>'; }).join('') + '</div></div>';
  el.addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('[data-wc-i]') : null;
    if (!t) return;
    el.remove();
    var b = btns[+t.getAttribute('data-wc-i')];
    if (b && b.action) b.action();
  });
  document.body.appendChild(el);
  return el;
}
function wcCloseOverlay() { var old = document.getElementById('wc-overlay'); if (old && old.parentNode) old.remove(); }

var wcOpening = false;
async function wcOpenCorrection(wid) {
  if (wcOpening) return;
  // WORKOUT DELETION: a deleted workout can't be corrected until it is restored.
  if (typeof wdIsDeleted === 'function' && wdIsDeleted(wid)) { wcExplain('Workout deleted', 'This workout is deleted. Restore it from Deleted workouts in HISTORY before correcting it.'); return; }
  var w = (appDb.workouts || []).filter(function (x) { return x.id === wid; })[0];
  if (!w) return;
  var individual = wcIsIndividualWorkout(wcBaseOf(w));
  if (!wcIsRunWorkout(w) && !individual) return;
  var uid = wcUid();
  if (!uid || (!individual && w.ownerUid !== uid)) return;
  if (individual ? !wcAvailableIndividual() : !wcAvailable()) { wcExplain('Corrections unavailable', 'Corrections can’t be saved right now (the app couldn’t read correction records). Your workout is unchanged.'); return; }
  if (currentWorkout) { showToast('Finish or cancel the open workout before correcting another one.', 'error'); return; }
  if (typeof awDraftBlocksOpeningWorkout === 'function' && awDraftBlocksOpeningWorkout({ historyEdit: true })) return;
  wcOpening = true;
  var ctx;
  if (individual) {
    // PHASE 2C: no Program Run records exist for (or are read for) it.
    ctx = { outcome: 'verified', individual: true, rules: [], runStatus: null };
  } else {
    try {
      ctx = await fsPlanRunPersistence.fsPlanRunReadCorrectionContext({ ownerUid: uid, planRunId: w.planRunId, occurrenceId: w.planOccurrenceId, workoutId: w.id });
    } catch (e) { ctx = { outcome: 'error' }; }
  }
  wcOpening = false;
  if (wcUid() !== uid) return;
  if (!ctx || ctx.outcome !== 'verified') {
    wcExplain('Can’t correct right now', 'The app couldn’t read this workout’s Program Run records' + (ctx && ctx.outcome === 'error' ? ' (check your connection)' : '') + '. Nothing was changed. Try again later.');
    return;
  }
  // FOLLOW-UP 1: a workout with a progression decision still waiting can be
  // edited too. The edit is saved as a new version only; the waiting
  // decision stays as it is, worked out from version 1, and the Run is not
  // changed.
  var current = wcCurrentRevisionNumber(wid);
  var draft = wcDraftRead(uid, wid);
  if (draft) {
    // Our own interrupted save may already have committed.
    var latest = wcLatestRevision(wid, wcBaseOf(w));
    // REVISION 1: look at that version number itself (a later save elsewhere
    // doesn't hide it), and keep any edits made after the attempt.
    var pend = draft.pendingRevision;
    var mine = pend ? (wcStore.revisions[wid] || {})[pend.revisionNumber] : null;
    if (pend && mine && mine.operationId === pend.operationId) {
      var untouched = typeof draft.pendingSnapKey === 'string' && wcDraftSnapKey(draft.workout, draft.basis) === draft.pendingSnapKey;
      if (untouched) { wcDraftClear(uid, wid); draft = null; showToast('Your earlier correction was saved.', 'success'); }
      else {
        draft.baseRevision = pend.revisionNumber; draft.pendingRevision = null; draft.pendingSnapKey = null;
        var ls0 = wcLocal(); if (ls0) try { ls0.setItem(wcDraftKey(uid, wid), JSON.stringify(draft)); } catch (e) {}
        showToast('Your earlier correction was saved as version ' + pend.revisionNumber + '. Changes you made after it aren’t saved yet.', 'success');
      }
    }
  }
  if (draft && draft.baseRevision === current) {
    wcExplain('Unsaved correction', 'You have an unsaved correction of this workout from ' + wcFmtDate(draft.savedAt) + '. Restore it, or discard it and start again from version ' + current + '?', [
      { label: 'Restore', cls: 'btn-primary', testid: 'wc-draft-restore-btn', action: function () { wcStartEditor(w, ctx, draft); } },
      { label: 'Discard draft', cls: 'btn-ghost', testid: 'wc-draft-discard-btn', action: function () { wcDraftClear(uid, wid); wcStartEditor(w, ctx, null); } }
    ]);
    return;
  }
  if (draft && draft.baseRevision !== current) { wcShowConflict(w, ctx, draft, current); return; }
  wcStartEditor(w, ctx, null);
}
// Another device saved a newer version than the one this draft started from:
// the draft is never saved over it.
function wcShowConflict(w, ctx, draft, current) {
  var uid = wcUid(), wid = w.id;
  var versions = wcVersionsOf(wid);
  var baseV = versions.filter(function (v) { return v.n === draft.baseRevision; })[0];
  var curV = versions.filter(function (v) { return v.n === current; })[0];
  var draftV = baseV ? { doc: Object.assign({}, baseV.doc, wcDraftContent(draft.workout)), rowNotes: (draft.workout.exercises || []).map(function (e) { return e.workoutNote || ''; }), sessionBasis: wcBasisForRevision(draft.basis, draft.workout.exercises || []) } : null;
  var theirs = (baseV && curV) ? wcDiff(baseV, curV) : [];
  var mine = (baseV && draftV) ? wcDiff(baseV, draftV) : [];
  var list = function (xs) { return xs.length ? '<ul style="margin:6px 0 0 18px">' + xs.map(function (x) { return '<li>' + wcEsc(x) + '</li>'; }).join('') + '</ul>' : '<div style="color:var(--text3)">No differences.</div>'; };
  wcExplain('Changed on another device', 'This workout was corrected elsewhere (now version ' + current + ') after your unsaved correction started from version ' + draft.baseRevision + '. Your correction can’t be saved over it.' +
    '<div style="margin-top:10px;font-weight:600">Saved on the other device:</div>' + list(theirs) +
    '<div style="margin-top:10px;font-weight:600">Your unsaved changes:</div>' + list(mine) +
    '<div style="margin-top:10px">Start again from version ' + current + ' (you can re-enter your changes), or keep your draft for now.</div>', [
    { label: 'Start again from version ' + current, cls: 'btn-primary', testid: 'wc-conflict-restart-btn', action: function () { wcDraftClear(uid, wid); var w2 = (appDb.workouts || []).filter(function (x) { return x.id === wid; })[0]; if (w2) wcStartEditor(w2, ctx, null); } },
    { label: 'Keep draft for now', cls: 'btn-ghost', testid: 'wc-conflict-keep-btn', action: function () {} }
  ]);
}
function wcDraftContent(dw) { return { name: dw.name, date: dw.date, duration: dw.duration, bodyweight: dw.bodyweight, exercises: (dw.exercises || []).map(function (e) { var c = Object.assign({}, e); delete c.workoutNote; return c; }) }; }

// The editor's basis rows: one per enabled Rule of the Session, starting from
// the current version's recorded basis (or what the Run's records establish).
function wcInitialBasis(w, ctx) {
  var prior = {};
  ((w._wcInfo && w._wcInfo.sessionBasis) || []).forEach(function (b) { prior[b.planRuleId] = b; });
  return ctx.rules.map(function (r) {
    var p = prior[r.planRuleId];
    return {
      planRuleId: r.planRuleId, planAssignmentId: r.planAssignmentId, exerciseId: r.exerciseId, valueKind: r.valueKind,
      stateKind: r.stateKind, key: r.key, seriesName: r.seriesName || null,
      runRecorded: r.basis ? { amount: r.basis.amount, unit: r.basis.unit } : null,
      runRecordedSource: r.basisSource,
      sessionValue: p ? wcClone(p.sessionValue) : (r.basis ? { amount: r.basis.amount, unit: r.basis.unit } : null),
      decisions: r.decisions
    };
  });
}
// Per-set "value used" lives on the editor's set objects while editing
// (s._wcUsed[planRuleId]); it is never part of the workout record itself.
function wcApplySetValuesToEditor(exercises, sessionBasis) {
  (sessionBasis || []).forEach(function (b) {
    (b.setValues || []).forEach(function (sv) {
      var ex = exercises[sv.exerciseIndex], st = ex && ex.sets[sv.setIndex];
      if (!st || !sv.value || wcSameValue(sv.value, b.sessionValue)) return;
      st._wcUsed = st._wcUsed || {};
      st._wcUsed[b.planRuleId] = { amount: sv.value.amount, unit: sv.value.unit };
    });
  });
}
// Two recorded values are the same when both exist, in the same unit, and the
// amounts agree to the stored precision (3 decimals).
function wcRound3(n) { return Math.round(n * 1000) / 1000; }
function wcSameValue(a, b) {
  return !!a && !!b && typeof a.amount === 'number' && typeof b.amount === 'number' &&
    (a.unit === 'kg' ? 'kg' : 'lb') === (b.unit === 'kg' ? 'kg' : 'lb') && wcRound3(a.amount) === wcRound3(b.amount);
}
// A set's own value is an override only when it DIFFERS from the session
// value. Equal values are never kept (normalized away), so "varies by set",
// drafts, saved revisions and "what changed" all agree.
function wcSetOverride(st, b) {
  var u = st && st._wcUsed && st._wcUsed[b.planRuleId];
  if (!u || typeof u.amount !== 'number') return null;
  return wcSameValue(u, b.sessionValue) ? null : u;
}
function wcNormalizeSetValues(exercises, b) {
  wcSetsForBasis(exercises, b).forEach(function (x) {
    var u = x.st._wcUsed && x.st._wcUsed[b.planRuleId];
    if (u && wcSameValue(u, b.sessionValue)) { delete x.st._wcUsed[b.planRuleId]; if (!Object.keys(x.st._wcUsed).length) delete x.st._wcUsed; }
  });
}
function wcVariesBySet(exercises, b) {
  return wcSetsForBasis(exercises, b).some(function (x) { return !!wcSetOverride(x.st, b); });
}
function wcSetsForBasis(exercises, b) {
  var out = [];
  (exercises || []).forEach(function (ex, ei) {
    if (!ex || ex.origin === 'added' || ex.planAssignmentId !== b.planAssignmentId) return;
    (ex.sets || []).forEach(function (st, si) { out.push({ ex: ex, st: st, exerciseIndex: ei, setIndex: si }); });
  });
  return out;
}
// `exercises`: the editor's rows, in the SAME order as the revision's
// exercises (setValues index into the revision itself).
function wcBasisForRevision(basis, exercises) {
  return (basis || []).map(function (b) {
    var sv = b.sessionValue ? { amount: b.sessionValue.amount, unit: b.sessionValue.unit } : null;
    var rr = b.runRecorded ? { amount: b.runRecorded.amount, unit: b.runRecorded.unit } : null;
    var setValues = [];
    wcSetsForBasis(exercises, b).forEach(function (x) {
      var u = wcSetOverride(x.st, b);
      if (!u) return;
      setValues.push({ exerciseIndex: x.exerciseIndex, setIndex: x.setIndex, setId: x.st.setId || null, planSetId: x.st.planSetId || null, value: { amount: u.amount, unit: u.unit } });
    });
    return { planRuleId: b.planRuleId, planAssignmentId: b.planAssignmentId, exerciseId: b.exerciseId, valueKind: b.valueKind,
      runRecorded: rr, runRecordedSource: b.runRecordedSource,
      sessionValue: sv,
      sessionValueSource: !sv ? 'notRecorded' : (JSON.stringify(sv) === JSON.stringify(rr) ? 'runRecorded' : 'corrected'),
      setValues: setValues };
  });
}

function wcStartEditor(w, ctx, draft) {
  var uid = wcUid();
  if (!uid || currentWorkout) return;
  var base = wcBaseOf(w);
  var current = wcCurrentRevisionNumber(w.id);
  wcSession = {
    ownerUid: uid, workoutId: w.id, baseRevision: current, base: base, ctx: ctx, kind: ctx.individual ? 'individual' : 'run',
    basis: draft ? draft.basis : wcInitialBasis(w, ctx),
    pendingRevision: draft && draft.pendingRevision && draft.pendingRevision.supersedesRevision === current ? draft.pendingRevision : null,
    pendingSnapKey: draft && draft.pendingRevision && draft.pendingRevision.supersedesRevision === current && typeof draft.pendingSnapKey === 'string' ? draft.pendingSnapKey : null,
    saving: false
  };
  if (typeof clearAllPRDebounceTimers === 'function') clearAllPRDebounceTimers();
  var src = draft ? draft.workout : wcClone(w);
  var rowNotes = (!draft && w._wcInfo && w._wcInfo.rowNotes) ? w._wcInfo.rowNotes : null;
  currentWorkout = src;
  if (rowNotes) currentWorkout.exercises.forEach(function (e, i) { e.workoutNote = rowNotes[i] || ''; });
  if (!draft && w._wcInfo && w._wcInfo.sessionBasis) wcApplySetValuesToEditor(currentWorkout.exercises, w._wcInfo.sessionBasis);
  currentWorkout._isEdit = true;        // every existing history-edit protection (no rest timer, no active draft, no live timer)
  currentWorkout._correction = wcSession;
  var nameDisplay = document.getElementById('log-session-name-display'); if (nameDisplay) nameDisplay.textContent = (currentWorkout.name || 'WORKOUT').toUpperCase();
  wcRenderTimerDisplay();
  var bar = document.getElementById('active-bar'); if (bar) bar.classList.remove('visible');
  wcRenderBanner();
  wcSetFinishLabel(true);
  renderWorkoutExercises();
  showPage('page-log');
  wcDraftStart();
  wcDraftSaveNow();
  wcLoadDeviceHints();
}
function wcRenderTimerDisplay() {
  var timerEl = document.getElementById('log-timer-display');
  if (timerEl && currentWorkout) { timerEl.textContent = currentWorkout.duration ? fmtDuration(currentWorkout.duration) : '0:00'; timerEl.style.opacity = '0.5'; timerEl.style.pointerEvents = 'none'; }
}
function wcSetFinishLabel(on) {
  var b = document.getElementById('log-finish-btn');
  if (b) b.textContent = on ? 'Save Correction' : 'Finish Workout';
}
function wcRenderBanner() {
  var old = document.getElementById('wc-banner'); if (old && old.parentNode) old.remove();
  var s = wcSession;
  if (!s || !currentWorkout || currentWorkout._correction !== s) return;
  var host = document.getElementById('log-exercises') || document.getElementById('workout-exercises');
  var parent = host ? host.parentNode : document.getElementById('page-log');
  if (!parent) return;
  var el = document.createElement('div');
  el.id = 'wc-banner';
  el.setAttribute('data-testid', 'wc-banner');
  el.className = 'wc-banner';
  var ended = s.ctx.runStatus !== 'active';
  if (wcIsIndividualSession(s)) {
    el.innerHTML = '<div class="wc-banner-title">Correcting a workout</div>' +
      '<div class="wc-banner-text">Editing version ' + s.baseRevision + '. Saving keeps every earlier version and adds version ' + (s.baseRevision + 1) + '. It changes this workout’s record and your stats only.</div>' +
      '<div class="wc-banner-actions"><button class="btn btn-ghost btn-sm" data-testid="wc-time-btn" onclick="wcOpenTimeModal()">Date &amp; Duration</button></div>';
    if (host) parent.insertBefore(el, host); else parent.insertBefore(el, parent.firstChild);
    return;
  }
  el.innerHTML = '<div class="wc-banner-title">Correcting a Program Run workout</div>' +
    '<div class="wc-banner-text">Editing version ' + s.baseRevision + '. Saving keeps every earlier version and adds version ' + (s.baseRevision + 1) + '. ' +
    (!ended && wcHasWaitingDecision(s)
      ? 'A Program decision is still waiting for this workout: saving re-checks it against your corrected sets (an increase always needs your approval). Decisions already made, your Run’s current values and later sessions stay as they are.</div>'
      : 'It changes this workout’s record and your stats only' + (ended ? ' (this Run has ended)' : '') + ': Program decisions already made, your Run’s current values and later sessions stay as they are.</div>') +
    '<div class="wc-banner-actions"><button class="btn btn-ghost btn-sm" data-testid="wc-time-btn" onclick="wcOpenTimeModal()">Date &amp; Duration</button></div>';
  if (host) parent.insertBefore(el, host); else parent.insertBefore(el, parent.firstChild);
}

// ---- correction-mode Logger hooks (called from app-core.js) -----------------------
function wcActive() { return !!(currentWorkout && currentWorkout._correction && currentWorkout._correction === wcSession); }
// Change Exercise in a correction relabels the WHOLE row: it records which
// exercise was actually performed (the live Logger instead keeps performed
// sets under the old exercise). Plan identity is kept; the origin follows the
// same rules Finish checks, against the effective prescription and the
// active series exercise of that Session. A series-level switch is never
// undone here.
function wcResolveOrigin(ex, newExId) {
  var s = wcSession;
  var occ = s.ctx.effectiveOccurrence;
  var a = (occ.assignments || []).filter(function (x) { return x.planAssignmentId === ex.planAssignmentId; })[0];
  if (!a) return 'substituted';
  var active = Object.prototype.hasOwnProperty.call(s.ctx.activeExerciseByAssignmentId, a.planAssignmentId) ? s.ctx.activeExerciseByAssignmentId[a.planAssignmentId] : null;
  if (active !== null) return newExId === active ? 'runReplacement' : 'substituted';
  return newExId === a.exerciseId ? 'prescribed' : 'substituted';
}
function wcChangeExerciseApply(idx, newExId) {
  var ex = currentWorkout.exercises[idx];
  if (typeof closeModal === 'function') closeModal('modal-ex-browser');
  if (!ex || newExId === ex.exerciseId) return;
  var oldName = wcExName(ex.exerciseId);
  ex.exerciseId = newExId;
  if (ex.origin !== 'added' && !wcIsIndividualSession(wcSession)) ex.origin = wcResolveOrigin(ex, newExId);
  renderWorkoutExercises();
  if (typeof refreshCurrentWorkoutPRBadges === 'function') refreshCurrentWorkoutPRBadges();
  showToast('Corrected: ' + oldName + ' → ' + wcExName(newExId) + '. Its sets are kept.', 'success');
  wcDraftSaveNow();
}
function wcDeleteExercise(idx) {
  var ex = currentWorkout.exercises[idx];
  if (!ex) return;
  if (currentWorkout.exercises.length <= 1) { showToast('A workout needs at least one exercise.', 'error'); return; }
  confirm2('Remove Exercise', 'Remove ' + wcExName(ex.exerciseId) + ' and all its sets from this workout’s record? Earlier versions keep it.', function () {
    currentWorkout.exercises.splice(idx, 1);
    renderWorkoutExercises();
    if (typeof refreshCurrentWorkoutPRBadges === 'function') refreshCurrentWorkoutPRBadges();
    wcDraftSaveNow();
  }, 'Remove');
}
// Notes: in a correction, the note edited is THIS workout's note for the row
// (saved in the revision). The exercise-wide note is shown, never changed.
function wcNotesHtml(ex, idx) {
  var wn = typeof ex.workoutNote === 'string' ? ex.workoutNote : '';
  var shared = (typeof getExNote === 'function') ? getExNote(ex.exerciseId) : '';
  return '<div><div class="ex-notes-label">Notes for this workout <span class="ex-notes-hide-btn" id="notes-hide-btn-' + idx + '" onclick="toggleNotesSection(' + idx + ')">Hide</span></div>' +
    '<div class="ex-notes-content" id="ex-notes-content-' + idx + '" data-testid="wc-workout-note" onclick="openNotesEditModal(' + idx + ')" style="cursor:pointer">' +
    (wn ? wcEsc(wn) : '<span style="color:var(--text3);font-style:italic">Tap to add a note for this workout...</span>') + '</div>' +
    (shared ? '<div class="wc-shared-note" data-testid="wc-shared-note"><span>Exercise note (all workouts, not changed here):</span> ' + wcEsc(shared) + '</div>' : '') + '</div>';
}
function wcOpenNote(exIdx) {
  var ex = currentWorkout.exercises[exIdx];
  notesEditExIdx = exIdx;
  document.getElementById('notes-edit-modal-title').textContent = wcExName(ex.exerciseId) + ' — this workout';
  document.getElementById('notes-edit-textarea').value = ex.workoutNote || '';
  openModal('modal-notes-edit');
}
function wcSaveNote() {
  if (notesEditExIdx === null) return;
  var ex = currentWorkout.exercises[notesEditExIdx];
  ex.workoutNote = document.getElementById('notes-edit-textarea').value.trim();
  closeModal('modal-notes-edit');
  var el = document.getElementById('ex-notes-content-' + notesEditExIdx);
  if (el) el.innerHTML = ex.workoutNote ? wcEsc(ex.workoutNote) : '<span style="color:var(--text3);font-style:italic">Tap to add a note for this workout...</span>';
  showToast('Workout note updated (saved with the correction)', 'success');
  wcDraftSaveNow();
}

// ---- session basis (Working Load / Training Max of THIS session) ------------------
function wcBasisForRow(ex) {
  if (!wcActive() || !ex || ex.origin === 'added' || !ex.planAssignmentId) return [];
  return wcSession.basis.filter(function (b) { return b.planAssignmentId === ex.planAssignmentId; });
}
function wcBasisBadgeHtml(ex, idx) {
  return wcBasisForRow(ex).map(function (b, k) {
    var label = b.valueKind === 'trainingMax' ? 'TM' : 'WL';
    var txt = b.sessionValue ? (b.sessionValue.amount + ' ' + b.sessionValue.unit) : 'not recorded';
    var varies = wcVariesBySet(currentWorkout.exercises, b);
    if (varies) txt += b.sessionValue ? ' · varies by set' : ' · set values recorded';
    return '<span class="ex-meta-badge" data-testid="wc-basis-badge" style="cursor:pointer" onclick="wcOpenBasisModal(' + idx + ',' + k + ')">' + label + ': ' + wcEsc(txt) + '</span>';
  }).join('');
}
var wcBasisEdit = null;
// Device-local hint: Working Load / Training Max edits this device saved
// DURING this workout (Release C keeps them in its attempt store, tagged with
// the workout). Shown as a hint only -- it is never treated as the value a set
// used, and another device's edits are not visible here.
var wcDeviceHints = { workoutId: null, byKey: {} };
function wcLoadDeviceHints() {
  var s = wcSession;
  wcDeviceHints = { workoutId: s ? s.workoutId : null, byKey: {} };
  if (!s || typeof planRunAttemptsApi !== 'function') return;
  var api = null; try { api = planRunAttemptsApi(); } catch (e) { api = null; }
  if (!api || typeof api.storeFor !== 'function') return;
  Promise.resolve().then(function () { return api.storeFor(s.ownerUid); }).then(function (st) { return st.all(); }).then(function (all) {
    if (wcSession !== s) return;
    var by = {};
    (all || []).forEach(function (a) {
      if (!a || a.type !== 'runProgressionReferenceEdit' || a.phase !== 'committed' || a.workoutId !== s.workoutId || !a.pkg || !a.pkg.newValue) return;
      var k = a.pkg.stateKind + ':' + a.pkg.ruleOrSeriesId;
      (by[k] = by[k] || []).push({ at: a.createdAt || null, value: { amount: a.pkg.newValue.amount, unit: a.pkg.newValue.unit } });
    });
    Object.keys(by).forEach(function (k) { by[k].sort(function (x, y) { return (x.at || 0) - (y.at || 0); }); });
    wcDeviceHints = { workoutId: s.workoutId, byKey: by };
  }, function () { /* hint only */ });
}
function wcDeviceHintsFor(b) {
  if (!wcSession || wcDeviceHints.workoutId !== wcSession.workoutId) return [];
  return wcDeviceHints.byKey[b.stateKind + ':' + b.key] || [];
}
function wcOpenBasisModal(idx, k) {
  var ex = currentWorkout.exercises[idx];
  var b = wcBasisForRow(ex)[k];
  if (!b) return;
  wcBasisEdit = b;
  var kind = b.valueKind === 'trainingMax' ? 'Training Max' : 'Working Load';
  var src = {
    runDecision: 'the value the Run used to evaluate this session at Finish (from its decision record)',
    runReplacement: 'the value in effect at Finish (from the Run’s replacement record)',
    establishedByThisWorkout: 'none — this workout established the starting value',
    notRecorded: 'the Run didn’t record the value this session was based on'
  }[b.runRecordedSource] || 'not recorded';
  var unit = (b.sessionValue && b.sessionValue.unit) || (b.runRecorded && b.runRecorded.unit) || (typeof workoutUnitLabel === 'function' ? String(workoutUnitLabel(currentWorkout)).toLowerCase() : 'lb');
  if (unit !== 'kg') unit = 'lb';
  var hints = wcDeviceHintsFor(b);
  var decisions = (b.decisions || []).filter(function (d) { return d.status !== 'pending'; });
  var sets = wcSetsForBasis(currentWorkout.exercises, b);
  var setRows = sets.map(function (x, i) {
    var u = wcSetOverride(x.st, b);
    var lbl = (sets.some(function (y) { return y.ex !== x.ex; }) ? wcEsc(wcExName(x.ex.exerciseId)) + ' — ' : '') + 'Set ' + (x.setIndex + 1) + ': ' + wcEsc(wcSetText(x.st));
    return '<div class="wc-setval-row"><span class="wc-setval-label">' + lbl + '</span>' +
      '<input type="number" step="any" min="0" inputmode="decimal" class="wc-setval-input" data-wc-set="' + i + '" data-testid="wc-set-value-' + i + '" placeholder="session value" value="' + (u ? wcEsc(u.amount) : '') + '">' +
      '<span class="wc-setval-same" data-wc-same="' + i + '" data-testid="wc-set-same-' + i + '" hidden>same as session value — not stored</span></div>';
  }).join('');
  var html =
    '<div class="wc-basis-section" data-testid="wc-run-recorded"><div class="wc-basis-h">Recorded by the Run</div>' +
      '<div><b>' + wcEsc(wcBasisText(b.runRecorded)) + '</b>' + (b.seriesName ? ' <span style="color:var(--text3)">(series “' + wcEsc(b.seriesName) + '”)</span>' : '') + '</div>' +
      '<div class="wc-basis-note">' + wcEsc(src) + '. It may not be what every set used: if the ' + kind + ' changed during the workout, earlier sets used the earlier value, and the Run doesn’t record which sets used which.</div>' +
      (hints.length ? '<div class="wc-basis-note" data-testid="wc-device-hint">On this device, during this workout, the ' + kind + ' was changed to ' + hints.map(function (h) { return '<b>' + wcEsc(wcBasisText(h.value)) + '</b>' + (h.at ? ' (' + wcEsc(wcFmtDate(h.at)) + ')' : ''); }).join(', then ') + '. Use this as a reminder only.</div>' : '') +
      (decisions.length ? '<div class="wc-basis-note">The Program decision from this workout used this value and stays as it is (based on version 1), whether decided or still waiting.</div>' : '') +
    '</div>' +
    '<div class="wc-basis-section"><div class="wc-basis-h">Recorded for this session (this correction)</div>' +
      '<div class="wc-basis-amount-row"><input type="number" step="any" min="0" inputmode="decimal" id="wc-basis-amount" class="wc-basis-amount" data-testid="wc-basis-amount" placeholder="not recorded" value="' + (b.sessionValue ? wcEsc(b.sessionValue.amount) : '') + '">' +
      '<select id="wc-basis-unit" class="wc-basis-unit" data-testid="wc-basis-unit" aria-label="Unit"><option value="lb"' + (unit === 'lb' ? ' selected' : '') + '>lb</option><option value="kg"' + (unit === 'kg' ? ' selected' : '') + '>kg</option></select></div>' +
      '<div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap">' +
        (b.runRecorded ? '<button type="button" class="btn btn-ghost btn-sm" data-testid="wc-basis-use-run-btn" id="wc-basis-use-run">Use Run-recorded value</button>' : '') +
        '<button type="button" class="btn btn-ghost btn-sm" data-testid="wc-basis-clear-btn" id="wc-basis-clear">Not recorded</button></div>' +
      '<div class="wc-basis-note">Leave blank if you don’t know it.</div>' +
    '</div>' +
    (sets.length ? '<div class="wc-basis-section"><div class="wc-basis-h">Value each set actually used</div>' +
      '<div class="wc-basis-note">Fill in only the sets that used a different ' + kind + ' (for example, sets done before it was changed). Blank means the session value (or “not recorded” when no session value is recorded). Same unit as above. A value equal to the session value isn’t stored.</div>' + setRows +
      '<div class="wc-varies-status" id="wc-varies-status" data-testid="wc-varies-status"></div></div>' : '') +
    '<div class="wc-basis-note" style="margin-top:10px">This corrects this workout’s record only. It doesn’t change your Run’s current ' + kind + ', later sessions, or the weights logged above.</div>' +
    '<div id="wc-basis-error" data-testid="wc-basis-error" style="color:var(--red);font-size:13px;margin-top:6px"></div>';
  var el = wcExplain(kind + ' for this session', html, [
    { label: 'Cancel', cls: 'btn-ghost', testid: 'wc-basis-cancel-btn', action: function () { wcBasisEdit = null; } },
    { label: 'Save', cls: 'btn-primary', testid: 'wc-basis-save-btn', action: function () {} }
  ]);
  var amountEl = el.querySelector('#wc-basis-amount');
  var useRun = el.querySelector('#wc-basis-use-run');
  if (useRun) useRun.addEventListener('click', function (ev) { ev.stopPropagation(); amountEl.value = b.runRecorded.amount; el.querySelector('#wc-basis-unit').value = b.runRecorded.unit === 'kg' ? 'kg' : 'lb'; });
  var clr = el.querySelector('#wc-basis-clear');
  if (clr) clr.addEventListener('click', function (ev) { ev.stopPropagation(); amountEl.value = ''; });
  // Live: which set values differ from the session value being typed.
  var parseOrNull = function (t) { var r = String(t || '').trim(); if (r === '') return null; var n = parseFloat(r); return (isFinite(n) && n > 0 && n <= 100000) ? wcRound3(n) : NaN; };
  var refreshVaries = function () {
    var unitNow = el.querySelector('#wc-basis-unit').value === 'kg' ? 'kg' : 'lb';
    var sessNum = parseOrNull(amountEl.value);
    var sess = (sessNum === null || isNaN(sessNum)) ? null : { amount: sessNum, unit: unitNow };
    var differ = 0;
    var inputs0 = el.querySelectorAll('[data-wc-set]');
    for (var q = 0; q < inputs0.length; q++) {
      var v = parseOrNull(inputs0[q].value);
      var same = v !== null && !isNaN(v) && wcSameValue({ amount: v, unit: unitNow }, sess);
      inputs0[q].placeholder = sess ? 'session value' : 'not recorded';
      var tag = el.querySelector('[data-wc-same="' + inputs0[q].getAttribute('data-wc-set') + '"]');
      if (tag) tag.hidden = !same;
      if (v !== null && !isNaN(v) && !same) differ++;
    }
    var st = el.querySelector('#wc-varies-status');
    if (st) {
      var plural = differ > 1 ? 's' : '';
      if (!sess) {
        // No session value: nothing to compare with; report only what is recorded per set.
        st.textContent = differ
          ? ('No session value is recorded. ' + (differ === 1 ? '1 set has its own recorded value' : differ + ' sets have their own recorded values') + '; the other sets are not recorded.')
          : 'No session value is recorded, and no set values are recorded.';
      } else {
        st.textContent = differ ? ('Varies by set: ' + differ + ' set' + plural + ' used a different value from the session value.') : 'All sets use the session value.';
      }
    }
  };
  el.addEventListener('input', function (ev) { if (ev.target && (ev.target.id === 'wc-basis-amount' || ev.target.hasAttribute('data-wc-set'))) refreshVaries(); });
  el.addEventListener('change', function (ev) { if (ev.target && ev.target.id === 'wc-basis-unit') refreshVaries(); });
  if (useRun) useRun.addEventListener('click', function () { refreshVaries(); });
  if (clr) clr.addEventListener('click', function () { refreshVaries(); });
  refreshVaries();
  var saveBtn = el.querySelector('[data-testid="wc-basis-save-btn"]');
  if (saveBtn) saveBtn.addEventListener('click', function (ev) {
    ev.stopPropagation();
    var err = el.querySelector('#wc-basis-error');
    var u = el.querySelector('#wc-basis-unit').value === 'kg' ? 'kg' : 'lb';
    var okNum = function (v) { return isFinite(v) && v > 0 && v <= 100000; };
    var raw = String(amountEl.value || '').trim();
    var amt = raw === '' ? null : parseFloat(raw);
    if (amt !== null && !okNum(amt)) { err.textContent = 'Enter a number greater than 0, or leave it blank.'; return; }
    var perSet = [];
    var inputs = el.querySelectorAll('[data-wc-set]');
    for (var i = 0; i < inputs.length; i++) {
      var r0 = String(inputs[i].value || '').trim();
      if (r0 === '') { perSet.push(null); continue; }
      var v0 = parseFloat(r0);
      if (!okNum(v0)) { err.textContent = 'Set values must be numbers greater than 0 (or blank).'; return; }
      perSet.push(v0);
    }
    if (!wcBasisEdit) return;
    wcBasisEdit.sessionValue = amt === null ? null : { amount: Math.round(amt * 1000) / 1000, unit: u };
    sets.forEach(function (x, i2) {
      var v = perSet[i2];
      // Equal to the session value: not an override, so not stored.
      if (v != null && wcSameValue({ amount: wcRound3(v), unit: u }, wcBasisEdit.sessionValue)) v = null;
      if (v == null) { if (x.st._wcUsed) { delete x.st._wcUsed[b.planRuleId]; if (!Object.keys(x.st._wcUsed).length) delete x.st._wcUsed; } return; }
      x.st._wcUsed = x.st._wcUsed || {};
      x.st._wcUsed[b.planRuleId] = { amount: wcRound3(v), unit: u };
    });
    // A session value changed to match existing set values also clears them.
    wcNormalizeSetValues(currentWorkout.exercises, wcBasisEdit);
    wcBasisEdit = null;
    wcCloseOverlay();
    renderWorkoutExercises();
    wcDraftSaveNow();
  }, true);
}

// ---- date & duration ---------------------------------------------------------------
function wcOpenTimeModal() {
  if (!wcActive()) return;
  var d = new Date(currentWorkout.date);
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var local = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  var dur = currentWorkout.duration || 0;
  var html = '<label style="display:block;font-size:13px">Date and start time<input type="datetime-local" id="wc-date" data-testid="wc-date" value="' + local + '" style="width:100%;margin-top:4px"></label>' +
    '<div style="font-size:13px;margin-top:10px">Duration</div><div style="display:flex;gap:8px;margin-top:4px">' +
    '<label style="flex:1;font-size:12px">Hours<input type="number" min="0" step="1" id="wc-dur-h" data-testid="wc-dur-h" value="' + Math.floor(dur / 3600) + '" style="width:100%"></label>' +
    '<label style="flex:1;font-size:12px">Minutes<input type="number" min="0" max="59" step="1" id="wc-dur-m" data-testid="wc-dur-m" value="' + Math.floor((dur % 3600) / 60) + '" style="width:100%"></label>' +
    '<label style="flex:1;font-size:12px">Seconds<input type="number" min="0" max="59" step="1" id="wc-dur-s" data-testid="wc-dur-s" value="' + (dur % 60) + '" style="width:100%"></label></div>' +
    '<div id="wc-time-error" style="color:var(--red);font-size:13px;margin-top:6px"></div>';
  var el = wcExplain('Date & Duration', html, [
    { label: 'Cancel', cls: 'btn-ghost', testid: 'wc-time-cancel-btn', action: function () {} },
    { label: 'Apply', cls: 'btn-primary', testid: 'wc-time-apply-btn', action: function () {} }
  ]);
  var btn = el.querySelector('[data-testid="wc-time-apply-btn"]');
  btn.addEventListener('click', function (ev) {
    ev.stopPropagation();
    var t = new Date(document.getElementById('wc-date').value).getTime();
    var h = parseInt(document.getElementById('wc-dur-h').value || '0', 10), m = parseInt(document.getElementById('wc-dur-m').value || '0', 10), s = parseInt(document.getElementById('wc-dur-s').value || '0', 10);
    var err = document.getElementById('wc-time-error');
    if (!isFinite(t)) { err.textContent = 'Enter a valid date and time.'; return; }
    if (t > Date.now() + 60000) { err.textContent = 'The date can’t be in the future.'; return; }
    if (![h, m, s].every(function (x) { return isFinite(x) && x >= 0; }) || m > 59 || s > 59) { err.textContent = 'Enter a valid duration.'; return; }
    currentWorkout.date = t;
    currentWorkout.duration = h * 3600 + m * 60 + s;
    wcCloseOverlay();
    wcRenderTimerDisplay();
    if (typeof refreshCurrentWorkoutPRBadges === 'function') refreshCurrentWorkoutPRBadges();   // a new date can move PRs
    showToast('Date and duration updated (saved with the correction)', 'success');
    wcDraftSaveNow();
  }, true);
}

// ---- building and saving the revision -----------------------------------------------
// ---- REVISION 1: an unconfirmed attempt and later edits ----------------------------
// Sorted-key JSON: the same content always gives the same text.
function wcCanon(v) {
  if (Array.isArray(v)) return '[' + v.map(wcCanon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort().map(function (k) { return JSON.stringify(k) + ':' + wcCanon(v[k]); }).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
// What a revision records, without its attempt id and save time.
function wcRevContentKey(rev) { var c = Object.assign({}, rev); delete c.operationId; delete c.createdAt; return wcCanon(c); }
// The attempt waiting for confirmation (or none). Its editor fingerprint is
// taken by the next draft write, so a reload can tell later edits apart.
function wcSetPending(s, rev) { s.pendingRevision = rev || null; s.pendingSnapKey = null; }
function wcDraftSnapKey(workout, basis) { return wcCanon({ workout: workout, basis: basis || null }); }
// Would saving now send exactly the waiting attempt's content?
function wcPendingMatchesEditor(s, rev) {
  var b = wcBuildRevision();
  return !!(b && b.ok && wcRevContentKey(b.revision) === wcRevContentKey(rev));
}
// Read on the server (a read-only transaction) what became of the waiting
// attempt: 'saved' (this exact attempt is its version), 'notSaved' (nothing
// took its place), 'other' (another save did), or 'unknown' (couldn't read).
async function wcResolvePriorAttempt(s, rev) {
  try {
    var revRef = COL_WORKOUT_REVISIONS.doc(wcRevisionId(rev.workoutId, rev.revisionNumber));
    var headRef = COL_WORKOUT_REVISION_HEADS.doc(rev.workoutId);
    return await fsDb.runTransaction(async function (tx) {
      var r = await tx.get(revRef);
      if (r.exists) return { state: r.data().operationId === rev.operationId ? 'saved' : 'other' };
      var h = await tx.get(headRef);
      var cur = h.exists ? h.data().currentRevision : 1;
      return { state: cur === rev.supersedesRevision ? 'notSaved' : 'other' };
    });
  } catch (e) { return { state: 'unknown' }; }
}
function wcNewOperationId() { return 'wcop_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10); }
function wcContentKey(doc, rowNotes, basis) {
  return JSON.stringify({ name: doc.name, date: doc.date, duration: doc.duration, bodyweight: doc.bodyweight, unit: doc.unit, exercises: doc.exercises, rowNotes: rowNotes, basis: (basis || []).map(function (b) { return [b.planRuleId, b.sessionValue, (b.setValues || []).map(function (x) { return [x.exerciseIndex, x.setIndex, x.value]; })]; }) });
}
function wcBuildRevision() {
  var s = wcSession, uid = wcUid();
  if (!s || !uid || uid !== s.ownerUid) return { ok: false, message: 'The signed-in account changed. Nothing was saved.' };
  // PHASE 2C: an individual workout's rows and sets keep their own shape (no ids are added).
  if (typeof recordEnsureIds === 'function' && !wcIsIndividualSession(s)) recordEnsureIds(currentWorkout);
  var nameDisplay = document.getElementById('log-session-name-display'); var nm = nameDisplay ? nameDisplay.textContent.trim() : '';
  // PHASE 2C: the heading shows the name in capitals; for an individual
  // workout an untouched heading keeps the name exactly as it was saved.
  if (nm && !(wcIsIndividualSession(s) && typeof currentWorkout.name === 'string' && nm === currentWorkout.name.toUpperCase())) currentWorkout.name = nm;
  if (typeof recomputeAllSetPRFlags === 'function') recomputeAllSetPRFlags(currentWorkout);
  if (typeof sanitizeSetPRFlags === 'function') currentWorkout.exercises.forEach(function (e) { e.sets.forEach(sanitizeSetPRFlags); });
  var editor = wcEditorSnapshot();
  var rowNotes = editor.exercises.map(function (e) { return typeof e.workoutNote === 'string' ? e.workoutNote.trim().slice(0, 4000) : ''; });
  editor.exercises.forEach(function (e) { delete e.workoutNote; });
  var base = s.base;
  if (wcIsIndividualSession(s)) return wcBuildIndividualRevision(s, uid, editor, rowNotes);
  var shim = Object.assign({}, editor, { canonicalRun: { planRunId: base.planRunId, occurrenceId: base.planOccurrenceId, planTemplateId: base.planTemplateId, headRevisionId: base.headRevisionId, planMicrocycleId: base.planMicrocycleId, planSessionId: base.planSessionId } });
  var built = planRunLoggerBuildWorkoutDoc(shim, uid, base.createdAt);
  if (!built.ok) return { ok: false, message: 'This correction has a row or set the app can’t record (' + built.reason + '). Nothing was saved.' };
  var doc = built.workout;
  doc.completionState = base.completionState;
  if (!planRunWorkoutDocValid(doc)) return { ok: false, message: 'This correction isn’t a valid workout record. Nothing was saved.' };
  if (!planRunWorkoutContextMatchesOccurrence(doc, s.ctx.effectiveOccurrence, s.ctx.activeExerciseByAssignmentId)) return { ok: false, message: 'This correction doesn’t match the session’s prescription (an exercise or set no longer belongs to it). Nothing was saved.' };
  if (base.completionState === 'sessionCompleted') {
    if (!planRunOccurrenceEligibleForCompletion(s.ctx.effectiveOccurrence, doc)) return { ok: false, message: 'This workout counts as a completed session. A correction can’t remove all of its completed work (it can’t uncomplete the session). Nothing was saved.' };
  } else if (!doc.exercises.some(function (e) { return e.sets.some(planRunSetHasRecordedPerformance); })) {
    return { ok: false, message: 'A correction must keep at least one completed set. Nothing was saved.' };
  }
  var basis = wcBasisForRevision(s.basis, currentWorkout.exercises);
  var cur = (appDb.workouts || []).filter(function (x) { return x.id === s.workoutId; })[0];
  var curNotes = cur && cur._wcInfo ? cur._wcInfo.rowNotes : (cur ? cur.exercises.map(function () { return ''; }) : []);
  var curBasis = cur && cur._wcInfo ? cur._wcInfo.sessionBasis : wcBasisForRevision(wcInitialBasis({}, s.ctx), []);
  if (cur && wcCurrentRevisionNumber(s.workoutId) === s.baseRevision && wcContentKey(doc, rowNotes, basis) === wcContentKey(cur, curNotes, curBasis)) return { ok: false, nothingChanged: true, message: 'Nothing has changed yet.' };
  var rev = {
    ownerUid: uid, workoutId: s.workoutId, revisionNumber: s.baseRevision + 1, supersedesRevision: s.baseRevision,
    recordKind: WC_REVISION_KIND, operationId: wcNewOperationId(),
    planRunId: base.planRunId, planOccurrenceId: base.planOccurrenceId, planTemplateId: base.planTemplateId, headRevisionId: base.headRevisionId,
    planMicrocycleId: base.planMicrocycleId, planSessionId: base.planSessionId, completionState: base.completionState,
    name: doc.name, date: doc.date, duration: doc.duration, bodyweight: doc.bodyweight, exercises: doc.exercises,
    rowNotes: rowNotes, sessionBasis: basis
  };
  if (Object.prototype.hasOwnProperty.call(doc, 'unit')) rev.unit = doc.unit;
  return { ok: true, revision: rev };
}
// ---- PHASE 2C: individual workouts -------------------------------------------------
// Editor-only fields (leading "_") are never saved; undefined values vanish.
function wcStripPrivate(v) {
  if (Array.isArray(v)) return v.map(wcStripPrivate);
  if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (k) { if (k.charAt(0) !== '_' && v[k] !== undefined) o[k] = wcStripPrivate(v[k]); }); return o; }
  return v;
}
function wcNumOrNull(x) { if (x === '' || x == null) return null; var n = Number(x); return Number.isFinite(n) ? n : null; }
// PR / E1RM flags are recomputed on save; they are never a change by themselves.
function wcIndividualContentKey(doc, rowNotes) {
  var ex = wcStripPrivate(doc.exercises || []).map(function (e) { return Object.assign({}, e, { sets: (e.sets || []).map(function (st) { var c = Object.assign({}, st); delete c.isPR; delete c.isNew1RM; return c; }) }); });
  return JSON.stringify({ name: doc.name, date: doc.date, duration: wcNumOrNull(doc.duration), bodyweight: wcNumOrNull(doc.bodyweight), exercises: ex, rowNotes: rowNotes });
}
function wcBuildIndividualRevision(s, uid, editor, rowNotes) {
  var exercises = wcStripPrivate(editor.exercises || []);
  // Same as the ordinary Logger's save: blank set rows (no weight, reps or
  // time) are left out, and an exercise left with no rows is left out with
  // its note.
  var keptNotes = [];
  exercises = exercises.filter(function (e, i) {
    if (e && Array.isArray(e.sets)) e.sets = e.sets.filter(function (st) { return st && (st.weight || st.reps || st.time); });
    var keep = !(e && Array.isArray(e.sets) && e.sets.length === 0);
    if (keep) keptNotes.push(rowNotes[i] || '');
    return keep;
  });
  rowNotes.length = 0; Array.prototype.push.apply(rowNotes, keptNotes);
  if (!exercises.length) return { ok: false, message: 'A workout needs at least one exercise. Nothing was saved.' };
  for (var i = 0; i < exercises.length; i++) {
    var e = exercises[i];
    if (!e || typeof e.exerciseId !== 'string' || !e.exerciseId || !Array.isArray(e.sets)) return { ok: false, message: 'This correction has a row the app can’t record. Nothing was saved.' };
  }
  if (!exercises.some(function (e) { return e.sets.some(function (st) { return typeof planRunSetHasRecordedPerformance === 'function' ? planRunSetHasRecordedPerformance(st) : !!st.completed; }); })) {
    return { ok: false, message: 'A correction must keep at least one completed set. Nothing was saved.' };
  }
  var name = (typeof editor.name === 'string' && editor.name.trim()) ? editor.name.trim() : ((s.base.name && String(s.base.name).trim()) || 'Workout');
  if (typeof editor.date !== 'number' || !Number.isFinite(editor.date)) return { ok: false, message: 'This correction has no valid date. Nothing was saved.' };
  var doc = { name: name, date: editor.date, duration: wcNumOrNull(editor.duration), bodyweight: wcNumOrNull(editor.bodyweight), exercises: exercises };
  var cur = (appDb.workouts || []).filter(function (x) { return x.id === s.workoutId; })[0];
  var curNotes = cur && cur._wcInfo ? cur._wcInfo.rowNotes : (cur ? cur.exercises.map(function () { return ''; }) : []);
  if (cur && wcCurrentRevisionNumber(s.workoutId) === s.baseRevision && wcIndividualContentKey(doc, rowNotes) === wcIndividualContentKey(cur, curNotes)) return { ok: false, nothingChanged: true, message: 'Nothing has changed yet.' };
  var rev = {
    ownerUid: uid, workoutId: s.workoutId, revisionNumber: s.baseRevision + 1, supersedesRevision: s.baseRevision,
    recordKind: WC_IND_REVISION_KIND, operationId: wcNewOperationId(),
    name: doc.name, date: doc.date, duration: doc.duration, bodyweight: doc.bodyweight, exercises: doc.exercises,
    rowNotes: rowNotes, sessionBasis: []
  };
  // REVISION 1: the weight unit the workout was recorded in is kept exactly
  // as version 1 has it (a record with no unit stays without one; C1 reads
  // it as pounds). The unit can't be changed by a correction.
  if (s.base && Object.prototype.hasOwnProperty.call(s.base, 'unit')) rev.unit = s.base.unit;
  return { ok: true, revision: rev };
}
// One transaction: the revision and the head, or nothing. The same operation
// retried after an unconfirmed attempt is recognised (never a second version).
async function wcCommitIndividualRevision(revDoc, uid) {
  var headRef = COL_WORKOUT_REVISION_HEADS.doc(revDoc.workoutId);
  var revRef = COL_WORKOUT_REVISIONS.doc(wcRevisionId(revDoc.workoutId, revDoc.revisionNumber));
  var workoutRef = COL_WORKOUTS.doc(revDoc.workoutId);
  return fsDb.runTransaction(async function (tx) {
    var rSnap = await tx.get(revRef);
    if (rSnap.exists) {
      if (rSnap.data().operationId === revDoc.operationId) return { outcome: 'alreadySaved', revisionNumber: revDoc.revisionNumber };
      var h0 = await tx.get(headRef);
      return { outcome: 'versionAdvanced', currentRevision: h0.exists ? h0.data().currentRevision : revDoc.revisionNumber };
    }
    var hSnap = await tx.get(headRef);
    var cur = hSnap.exists ? hSnap.data().currentRevision : 1;
    if (cur !== revDoc.supersedesRevision) return { outcome: 'versionAdvanced', currentRevision: cur };
    if (typeof COL_WORKOUT_DELETION_HEADS !== 'undefined' && COL_WORKOUT_DELETION_HEADS) { var dSnap = await tx.get(COL_WORKOUT_DELETION_HEADS.doc(revDoc.workoutId)); if (dSnap.exists && dSnap.data().deleted === true) return { outcome: 'workoutDeleted' }; }
    var wSnap = await tx.get(workoutRef);
    if (!wSnap.exists || !wcIsIndividualWorkout(wSnap.data()) || wSnap.data().id !== revDoc.workoutId) return { outcome: 'refused', reason: 'originalMismatch' };
    var ts = firebase.firestore.FieldValue.serverTimestamp();
    tx.set(revRef, Object.assign({}, revDoc, { createdAt: ts }));
    tx.set(headRef, { ownerUid: uid, workoutId: revDoc.workoutId, currentRevision: revDoc.revisionNumber, changeCount: revDoc.revisionNumber - 1, lastOperationId: revDoc.operationId, updatedAt: ts });
    return { outcome: 'saved', revisionNumber: revDoc.revisionNumber };
  });
}
async function wcSaveCorrection(opts) {
  opts = opts || {};
  var s = wcSession;
  if (!wcActive() || s.saving) return;
  // An interrupted attempt is retried with the SAME operation, so a lost
  // reply can never create a second version.
  var rev = s.pendingRevision;
  // REVISION 1: edits made after an unconfirmed attempt ("Keep editing") are
  // never dropped by re-sending the old attempt. When the editor no longer
  // matches it, the earlier attempt is resolved on the server first.
  if (rev && !wcPendingMatchesEditor(s, rev)) {
    s.saving = true; wcSetSavingUi(true);
    var pr = await wcResolvePriorAttempt(s, rev);
    s.saving = false; wcSetSavingUi(false);
    if (wcSession !== s) return;
    if (pr.state === 'unknown') {
      wcExplain('Not confirmed', 'The app couldn’t check whether your earlier save went through (check your connection). Nothing new was sent. Your newer changes are kept here.', [
        { label: 'Try again', cls: 'btn-primary', testid: 'wc-retry-btn', action: function () { wcSaveCorrection(); } },
        { label: 'Keep editing', cls: 'btn-ghost', testid: 'wc-keep-btn', action: function () {} }
      ]);
      return;
    }
    wcSetPending(s, null);
    if (pr.state === 'saved') {
      // Our earlier attempt is version N. The newer edits build on it.
      s.baseRevision = rev.revisionNumber;
      wcDraftSaveNow();
      if (typeof wcRenderBanner === 'function') wcRenderBanner();
      wcExplain('Your earlier save went through', 'It was saved as version ' + rev.revisionNumber + '. The changes you made after it aren’t saved yet. Save them as version ' + (rev.revisionNumber + 1) + '?', [
        { label: 'Save as version ' + (rev.revisionNumber + 1), cls: 'btn-primary', testid: 'wc-save-newer-btn', action: function () { wcSaveCorrection(); } },
        { label: 'Keep editing', cls: 'btn-ghost', testid: 'wc-keep-btn', action: function () {} }
      ]);
      return;
    }
    // Never saved (or another device moved on): the old attempt is dropped
    // and the editor's CURRENT content is saved the usual way below. The
    // revision id is create-only, so the old attempt and this one can never
    // both become a version.
    wcDraftSaveNow();
    rev = null;
  }
  if (!rev) {
    var b = wcBuildRevision();
    if (!b.ok) { if (b.nothingChanged) showToast(b.message, 'error'); else wcExplain('Not saved', wcEsc(b.message)); return; }
    rev = b.revision;
    // PHASE 2A: a waiting decision is re-checked by the save. Show what it
    // will do first (read-only; the save re-checks inside its transaction).
    if (wcPhase2Available() && wcHasWaitingDecision(s) && !opts.confirmed) {
      s.saving = true; wcSetSavingUi(true);
      var pv = null;
      try { pv = await fsPlanRunPersistence.fsPlanRunPlanWorkoutCorrection({ ownerUid: s.ownerUid, revision: rev }); } catch (e) { pv = null; }
      s.saving = false; wcSetSavingUi(false);
      if (wcSession !== s) return;
      if (pv && pv.outcome === 'tooManyDecisionChanges') {
        wcExplain('Can’t save this correction', wcTooManyHtml(pv), [{ label: 'Keep editing', cls: 'btn-primary', testid: 'wc-confirm-cancel-btn', action: function () {} }]);
        return;
      }
      var lines = (pv && pv.outcome === 'verified') ? wcDecisionEffectLines(pv.plans, true) : [];
      var msg = lines.length ? wcDecisionEffectHtml(lines)
        : '<p>A Program decision is waiting for this workout. Saving re-checks it against your corrected sets' + (pv ? '' : ' (the app couldn’t preview the result right now)') + '.</p>';
      wcExplain('Save correction?', '<p data-testid="wc-confirm-intro">Saving adds version ' + rev.revisionNumber + '.</p>' + msg +
        '<p class="wc-muted">Decisions already made, your Run’s current values and later sessions stay as they are.</p>', [
        { label: 'Save correction', cls: 'btn-primary', testid: 'wc-confirm-save-btn', action: function () { wcSetPending(s, rev); wcDraftSaveNow(); wcSaveCorrection({ confirmed: true }); } },
        { label: 'Keep editing', cls: 'btn-ghost', testid: 'wc-confirm-cancel-btn', action: function () {} }
      ]);
      return;
    }
    wcSetPending(s, rev);
    wcDraftSaveNow();
  }
  if (typeof wdIsDeleted === 'function' && wdIsDeleted(s.workoutId)) { wcDeletedDuringCorrection(s); return; }
  s.saving = true; wcSetSavingUi(true);
  var res;
  try { res = await wcCommitRevision(rev); }
  catch (e) { res = { outcome: 'error', code: e && e.code }; }
  s.saving = false; wcSetSavingUi(false);
  if (wcSession !== s) return;
  if (res.outcome === 'saved' || res.outcome === 'alreadySaved') {
    wcFinish(s, true);
    // A dialog only when a waiting decision was changed or couldn't be
    // re-checked; "re-checked, unchanged" is said in the toast.
    var plansShown = res.outcome === 'saved' ? (res.plans || []).filter(function (p) { return p.result === 'recalculated' || p.result === 'notRecalculated'; }) : [];
    var anyUnchanged = res.outcome === 'saved' && (res.plans || []).some(function (p) { return p.result === 'unchanged'; });
    var done = wcDecisionEffectLines(plansShown, false);
    if (res.outcome === 'saved' && res.decisionsError && wcHasWaitingDecision(s)) done.push('The Program Run records couldn’t be read, so the waiting decision stays as it was (made from version 1).');
    if (done.length) wcExplain('Correction saved as version ' + rev.revisionNumber, wcDecisionEffectHtml(done), [{ label: 'OK', cls: 'btn-primary', testid: 'wc-result-ok-btn', action: function () {} }]);
    else showToast('Correction saved as version ' + rev.revisionNumber + '.' + (anyUnchanged ? ' The waiting decision was re-checked and stays the same.' : ''), 'success');
    // PHASE 2B: offer (never apply) a value for future Sessions.
    if (typeof wcvAfterSave === 'function' && !wcIsIndividualSession(s)) wcvAfterSave(s.workoutId);
    return;
  }
  if (res.outcome === 'workoutDeleted') { wcDeletedDuringCorrection(s); return; }
  if (res.outcome === 'versionAdvanced') {
    wcSetPending(s, null); wcDraftSaveNow();
    var w = (appDb.workouts || []).filter(function (x) { return x.id === s.workoutId; })[0];
    var draft = wcDraftRead(s.ownerUid, s.workoutId);
    wcFinish(s, false);
    if (w && draft) wcShowConflict(w, s.ctx, draft, res.currentRevision);
    return;
  }
  if (res.outcome === 'tooManyDecisionChanges') {
    wcSetPending(s, null); wcDraftSaveNow();
    wcExplain('Can’t save this correction', wcTooManyHtml(res), [{ label: 'OK', cls: 'btn-primary', testid: 'wc-ok-btn', action: function () {} }]);
    return;
  }
  if (res.outcome === 'integrityConflict' || res.outcome === 'budgetExceeded' || res.outcome === 'invalidInput') {
    wcSetPending(s, null); wcDraftSaveNow();
    wcExplain('Not saved', 'The waiting Program decision couldn’t be re-checked safely with this correction. Nothing was saved. Your changes are still open here.');
    return;
  }
  if (res.outcome === 'refused') {
    wcSetPending(s, null); wcDraftSaveNow();
    wcExplain('Not saved', res.reason === 'accountChanged' ? 'The signed-in account changed. Nothing was saved.' : 'The original workout record couldn’t be confirmed. Nothing was saved.');
    return;
  }
  // Unknown: maybe saved, maybe not. The draft keeps this exact attempt.
  var denied = res.code === 'permission-denied';
  if (denied) { wcSetPending(s, null); wcDraftSaveNow(); }
  wcExplain(denied ? 'Not saved' : 'Not confirmed', denied
    ? 'The database refused this correction. Nothing was saved. Your changes are still open here.'
    : 'The app couldn’t confirm the save (check your connection). Your changes are kept. “Try again” checks whether it was saved and never creates a second version.', [
    { label: denied ? 'OK' : 'Try again', cls: 'btn-primary', testid: denied ? 'wc-ok-btn' : 'wc-retry-btn', action: function () { if (!denied) wcSaveCorrection(); } },
    { label: 'Keep editing', cls: 'btn-ghost', testid: 'wc-keep-btn', action: function () {} }
  ]);
}
// WORKOUT DELETION: the workout was deleted (on another device) while this
// correction was open. Nothing is saved; the draft keeps the changes (and any
// unconfirmed attempt) for "Resume correction" after the workout is restored.
function wcDeletedDuringCorrection(s) {
  wcDraftSaveNow();
  wcFinish(s, false);
  wcExplain('Workout deleted', 'This workout was deleted (on another device) while you were correcting it, so the correction wasn’t saved. Your changes are kept: restore the workout from Deleted workouts in HISTORY, then choose Resume correction.');
}
function wcSetSavingUi(on) { var b = document.getElementById('log-finish-btn'); if (b) { b.disabled = !!on; b.textContent = on ? 'Saving…' : (wcActive() ? 'Save Correction' : 'Finish Workout'); } }
// Leaves correction mode: after a save (draft cleared) or a confirmed Cancel.
function wcFinish(s, clearDraft) {
  wcDraftStop();
  if (clearDraft) wcDraftClear(s.ownerUid, s.workoutId);
  if (currentWorkout && currentWorkout._correction === s) {
    if (typeof clearAllPRDebounceTimers === 'function') clearAllPRDebounceTimers();
    var timerEl = document.getElementById('log-timer-display'); if (timerEl) { timerEl.style.opacity = ''; timerEl.style.pointerEvents = ''; }
    if (typeof stopWorkoutTimer === 'function') stopWorkoutTimer();
    currentWorkout = null;
  }
  wcSession = null;
  var old = document.getElementById('wc-banner'); if (old && old.parentNode) old.remove();
  wcSetFinishLabel(false);
  if (typeof showPage === 'function') showPage('page-history');
}
// Account change: the open correction closes (its draft stays under its
// owner's key, last written at most ~1.5 s earlier).
function wcHandleAuthChange(newUid) {
  var s = wcSession;
  if (!s || s.ownerUid === newUid) return;
  wcDraftStop();
  if (currentWorkout && currentWorkout._correction === s) { if (typeof clearAllPRDebounceTimers === 'function') clearAllPRDebounceTimers(); currentWorkout = null; }
  wcSession = null;
  var old = document.getElementById('wc-banner'); if (old && old.parentNode) old.remove();
  wcCloseOverlay();
  wcSetFinishLabel(false);
  if (typeof activePage === 'function' && activePage() === 'page-log' && typeof showPage === 'function') showPage('page-home');
}
// Cancel (confirmed in app-core.js): the unsaved correction and its draft are discarded.
function wcCancelConfirmed() { var s = wcSession; if (s) wcFinish(s, true); }

// ---- HISTORY ----------------------------------------------------------------------
function wcCardIndicatorHtml(w) {
  return wcIsCorrected(w) ? '<span class="wc-corrected-tag" data-testid="wc-corrected-tag">Corrected</span>' : '';
}
function wcHistoryActionsHtml(w) {
  var wid = w.id;
  if (wcIsIndividualWorkout(wcBaseOf(w))) {
    // PHASE 2C: Correct replaces the ordinary in-place Edit.
    var ibtn = wcAvailableIndividual()
      ? '<button class="btn btn-secondary" style="flex:1;justify-content:center" data-testid="wc-correct-btn" onclick="wcOpenCorrection(\'' + wid + '\');event.stopPropagation()">' + (wcDraftExists(wid) ? 'Resume correction' : 'Correct') + '</button>'
      : '<span style="flex:1;text-align:center;font-size:12px;color:var(--text3);align-self:center" data-testid="wc-correct-unavailable">Corrections unavailable right now</span>';
    var idet = wcIsCorrected(w) ? '<button class="btn btn-ghost" style="flex:1;justify-content:center" data-testid="wc-details-btn" onclick="wcOpenDetails(\'' + wid + '\');event.stopPropagation()">Correction details</button>' : '';
    return ibtn + idet;
  }
  var label = wcDraftExists(wid) ? 'Resume Edit' : 'Edit';
  var btn = wcAvailable()
    ? '<button class="btn btn-secondary" style="flex:1;justify-content:center" data-testid="wc-correct-btn" onclick="wcOpenCorrection(\'' + wid + '\');event.stopPropagation()">' + label + '</button>'
    : '<span style="flex:1;text-align:center;font-size:12px;color:var(--text3);align-self:center">Completed via Program Run</span>';
  var details = wcIsCorrected(w) ? '<button class="btn btn-ghost" style="flex:1;justify-content:center" data-testid="wc-details-btn" onclick="wcOpenDetails(\'' + wid + '\');event.stopPropagation()">Correction details</button>' : '';
  return btn + details;
}
function wcOpenDetails(wid) {
  var versions = wcVersionsOf(wid);
  if (versions.length < 2) return;
  var cur = versions[versions.length - 1];
  var indiv = wcIsIndividualWorkout(versions[0].doc);
  var html = indiv
    ? '<div data-testid="wc-details">This workout has ' + versions.length + ' versions. HISTORY and your stats use version ' + cur.n + '. Earlier versions are kept for review and never counted.</div>'
    : '<div data-testid="wc-details">This workout has ' + versions.length + ' versions. HISTORY and your stats use version ' + cur.n + '. Program decisions were made from version 1 (the original record) at the end of the session. A decision still waiting when a correction was saved was re-checked against the corrected version (see Program details).</div>';
  for (var i = versions.length - 1; i >= 1; i--) {
    var changes = wcDiff(versions[i - 1], versions[i]);
    html += '<div class="wc-version" data-testid="wc-version-' + versions[i].n + '"><div class="wc-version-title">Version ' + versions[i].n + ' — corrected ' + wcEsc(wcFmtDate(versions[i].at)) + '</div>' +
      (changes.length ? '<ul style="margin:4px 0 0 18px">' + changes.map(function (c) { return '<li>' + wcEsc(c) + '</li>'; }).join('') + '</ul>' : '<div style="color:var(--text3)">No recorded differences.</div>') +
      '<button class="btn btn-ghost btn-sm" style="margin-top:6px" data-testid="wc-view-version-' + versions[i - 1].n + '" onclick="wcViewVersion(\'' + wid + '\',' + versions[i - 1].n + ')">View version ' + versions[i - 1].n + (versions[i - 1].n === 1 ? ' (original)' : '') + '</button></div>';
  }
  wcExplain('Correction details', html + (!indiv && typeof wcvDetailsHtml === 'function' ? wcvDetailsHtml(wid) : ''));
  if (!indiv && typeof wcvFillDetails === 'function') wcvFillDetails(wid);
}
function wcViewVersion(wid, n) {
  var v = wcVersionsOf(wid).filter(function (x) { return x.n === n; })[0];
  if (!v) return;
  var rows = v.doc.exercises.map(function (e, i) {
    var sets = e.sets.filter(function (s) { return planRunSetHasRecordedPerformance(s) || s.completed; }).map(function (s) { return '<li>' + wcEsc(wcSetText(s)) + '</li>'; }).join('');
    var note = v.rowNotes && v.rowNotes[i] ? '<div style="font-size:12px;color:var(--text3)">Note: ' + wcEsc(v.rowNotes[i]) + '</div>' : '';
    return '<div style="margin-top:8px"><b>' + wcEsc(wcExName(e.exerciseId)) + '</b><ul style="margin:2px 0 0 18px">' + (sets || '<li style="color:var(--text3)">No completed sets</li>') + '</ul>' + note + '</div>';
  }).join('');
  var srcText = function (b) { return { runDecision: 'from the Run’s decision record, value at Finish', runReplacement: 'from the Run’s replacement record, value at Finish', establishedByThisWorkout: 'none — this workout established the starting value', notRecorded: 'the Run’s records don’t establish it' }[b.runRecordedSource] || 'the Run’s records don’t establish it'; };
  // Version 1: the original record has no session or per-set value; the
  // Run-recorded value is shown where the Run's records establish it.
  var basisV1 = n === 1 ? (v.runRecordedBasis || []).map(function (b) {
    var noun = b.valueKind === 'trainingMax' ? 'Training Max' : 'Working Load';
    return '<li data-testid="wc-v1-basis">' + wcEsc(wcExName(b.exerciseId)) + ' ' + noun + ' — recorded by the Run: ' + wcEsc(b.runRecorded ? wcBasisText(b.runRecorded) : 'not recorded') + ' (' + wcEsc(srcText(b)) + ')' +
      '; recorded for this session: <i>not recorded in version 1</i>; values used by individual sets: <i>not recorded in version 1</i></li>';
  }).join('') : '';
  var basis = n === 1 ? basisV1 : (v.sessionBasis || []).map(function (b) {
    var noun = b.valueKind === 'trainingMax' ? 'Training Max' : 'Working Load';
    var per = (b.setValues || []).map(function (x) { var row = v.doc.exercises[x.exerciseIndex]; return wcEsc((row ? wcExName(row.exerciseId) : '') + ' set ' + (x.setIndex + 1)) + ': ' + wcEsc(wcBasisText(x.value)); }).join('; ');
    return '<li>' + wcEsc(wcExName(b.exerciseId)) + ' ' + noun + ' — recorded by the Run: ' + wcEsc(wcBasisText(b.runRecorded)) + '; recorded for this session: ' + wcEsc(wcBasisText(b.sessionValue)) + (per ? '; sets that used a different value: ' + per : '') + '</li>';
  }).join('');
  wcExplain('Version ' + n + (n === 1 ? ' (original)' : ''), '<div data-testid="wc-version-view">' + wcEsc(v.doc.name) + ' · ' + wcEsc(wcFmtDate(v.doc.date)) + (v.doc.duration ? ' · ' + wcEsc(wcFmtDur(v.doc.duration)) : '') +
    (v.doc.bodyweight ? ' · BW ' + wcEsc(v.doc.bodyweight) : '') + '</div>' +
    // REVISION 1: the unit this version's weights are in (no unit recorded = pounds, C1).
    (typeof workoutUnitLabel === 'function' ? '<div data-testid="wc-version-unit" style="font-size:12px;color:var(--text3)">Weights in ' + wcEsc(workoutUnitLabel(v.doc)) + (workoutUnitState(v.doc) === 'none' ? ' (no unit recorded)' : '') + '</div>' : '') + rows + (basis ? '<div style="margin-top:8px">Session basis:<ul style="margin:2px 0 0 18px">' + basis + '</ul></div>' : '') +
    (v.at ? '<div style="margin-top:8px;font-size:12px;color:var(--text3)">' + (n === 1 ? 'Recorded ' : 'Corrected ') + wcEsc(wcFmtDate(v.at)) + '</div>' : ''),
    [{ label: 'Back', cls: 'btn-secondary', testid: 'wc-version-back-btn', action: function () { wcOpenDetails(wid); } }, { label: 'Close', cls: 'btn-ghost', testid: 'wc-version-close-btn', action: function () {} }]);
}
// "Program details" (Run decisions) note on a corrected workout.
function wcProgramDetailsNoteHtml(w) {
  return wcIsCorrected(w) ? '<div class="fr-muted" data-testid="wc-decisions-note" style="margin-bottom:6px">These Program decisions were made from version 1 (the original record). A decision still waiting when a correction was saved was re-checked against the corrected version; one it replaced is marked “Replaced after a correction”.</div>' : '';
}
