// =============================================================================
// RELEASE C -- PROGRAM RUN TRAINING MAX / WORKING LOAD LOGGER CONTROLS
// (spec revision 3.9 section 5; readiness review of December 11, 2026).
//
// What this file adds, on top of Release B's accepted protocol (nothing here
// writes to the database by any other path):
//  - A TM / WL badge on each Program Run logger row whose Rule needs the
//    lifter's approval ("TM: 205", "WL: 100", "Set TM", "Set Working Load",
//    "… saving", "unconfirmed").
//  - An editor that reads the reference fresh (fsPlanRunReadReferenceForEdit),
//    shows its scope, the current value, any change since the workout opened
//    and any pending recommendation, and saves ONLY through the shared attempt
//    controller (prepareEdit -> send / Check Status / Retry / Stop), which
//    sends fsPlanRunEditReference with the exact Release B package.
//  - Refilling the row's sets ONLY after a confirmed save, through the
//    canonical resolution (planRunLoggerRunSets).
//  - Finish waits while an edit for one of this workout's references is
//    sending or unconfirmed. The updater already waits (C2 'referenceSave').
//
// Identity. A row is identified by its Program assignment id plus its
// reference (stateKind + stateId), never by exercise id or position. Every
// asynchronous result is applied only if the same owner, the same account
// session (planRunUiAccountGen), the same workout, the same row and the same
// request are still current.
//
// Local reference context (spec 5.4, "referencesAtLaunch / referenceEdits").
// Kept OUTSIDE the server package, the workout document and the recovery
// draft (AW_DRAFT_VERSION is unchanged):
//  - What each row's reference was when the workout opened, and the value
//    this workout last confirmed, in localStorage under
//    'ironlog.runRefContext:' + owner (one workout per owner, like the draft).
//    It is display/refill context only: if it is lost, the badges are read
//    again from the server and "changed since this workout opened" is not
//    shown. Release B ignores this key, so a rollback is unaffected.
//  - Each edit attempt's workout, row and refill facts, as extra fields of its
//    own attempt record (the attempt store keeps any extra field and B's
//    record check accepts them). No new record type and no database version
//    change, so B can still read the store.
// =============================================================================

var PLAN_RUN_REF_CTX_PREFIX = 'ironlog.runRefContext:';
var PLAN_RUN_REF_UNRESOLVED = ['prepared', 'sending', 'unconfirmed'];
// CORRECTION 1 (F2): "needs review" (integrityConflict) is unresolved too,
// exactly as the shared attempt store treats it. It blocks Finish, keeps its
// review state and is never fenced, cleared, downgraded or replaced here.
var PLAN_RUN_REF_BLOCKING = PLAN_RUN_REF_UNRESOLVED.concat(['integrityConflict']);
var planRunRefEdit = {
  ctx: null,              // the open workout's reference context (see above)
  attempts: {},           // stateKind_stateId -> newest edit attempt record (this owner)
  attemptsState: 'idle',  // 'idle' | 'loading' | 'ready' | 'error'
  attemptsFor: null,      // owner + '|' + workoutId the attempts were read for
  attemptsSeq: 0,
  editor: null,           // the open editor (one at a time)
  reqSeq: 0,
  refill: null,           // the Keep / Replace question on screen
  refillHandled: {}       // operationId -> true once its refill is complete in this page
};

// ---- Small helpers ------------------------------------------------------------
function prUid() { return (typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || null; }
function prGen() { return (typeof planRunUiAccountGen !== 'undefined') ? planRunUiAccountGen : 0; }
function prEsc(t) { return (typeof escapeHtml === 'function') ? escapeHtml(String(t == null ? '' : t)) : String(t); }
function prApi() { return (typeof planRunAttemptsApi === 'function') ? planRunAttemptsApi() : null; }
function prAppUnit() { return (typeof appDb !== 'undefined' && appDb && appDb.unit === 'kg') ? 'kg' : 'lb'; }
function prWorkoutUnit() {
  var u = (typeof recordedWorkoutUnit === 'function' && currentWorkout) ? recordedWorkoutUnit(currentWorkout) : null;
  return u || prAppUnit();
}
function prUnitLabel(u) { return u === 'kg' ? 'kg' : 'lb'; }
function prNoun(kind) { return kind === 'trainingMax' ? 'Training Max' : 'Working Load'; }
function prShort(kind) { return kind === 'trainingMax' ? 'TM' : 'WL'; }
function prFmtOrUnset(v) { return v ? prFmt(v) : 'not set'; }
function prFmt(v) { return (typeof planRunFailureFormatValue === 'function') ? planRunFailureFormatValue(v) : (v && v.amount != null ? v.amount + ' ' + v.unit : '—'); }
function prVal(v) { return v && typeof v.amount === 'number' ? { amount: v.amount, unit: v.unit } : null; }
function prSameVal(a, b) { return (!a && !b) || (!!a && !!b && a.amount === b.amount && a.unit === b.unit); }
function prKey(row) { return row.stateKind + '_' + row.stateId; }
function prClone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
function prCtxKey(uid) { return PLAN_RUN_REF_CTX_PREFIX + uid; }
function prStore() { try { return (typeof localStorage !== 'undefined') ? localStorage : null; } catch (e) { return null; } }
function prOpenOwner() { return (typeof awDraftOwnerUid !== 'undefined' && awDraftOwnerUid) || prUid(); }

// ---- Reference identity for the Finish gate (CORRECTION 2) ----------------------
// Every reference (standalone Rule or series) the open Session's assignments
// can use, derived from the VERIFIED occurrence -- at launch, or at Resume
// from the launch-mode check -- independently of the display context and of
// which workout an edit attempt was made in (a cancelled and restarted
// Session has a new workout id but the same references). Until it is known
// for the open workout, Finish waits.
function planRunRefEditKeysForOccurrence(occurrence, planRunId) {
  var keys = {};
  ((occurrence && occurrence.assignments) || []).forEach(function (a) {
    (a.rules || []).forEach(function (rl) {
      if (!rl || !rl.enabled || !planRunValueKindForAdjustment(rl.adjustmentType)) return;
      var sid = planRunRuleEntrySeriesId(rl);
      var stateId = sid !== null ? planRunBuildSeriesStateId(planRunId, sid) : planRunBuildRuleStateId(planRunId, rl.planRuleId);
      if (stateId) keys[(sid !== null ? 'series_' : 'rule_') + stateId] = true;
    });
  });
  return keys;
}
function planRunRefEditSetIdentity(occurrence) {
  var cr = currentWorkout && currentWorkout.canonicalRun;
  if (!cr || !occurrence || occurrence.occurrenceId !== cr.occurrenceId) return false;
  planRunRefEdit.identity = { workoutId: currentWorkout.id, ownerUid: prUid(), state: 'ready', keys: planRunRefEditKeysForOccurrence(occurrence, cr.planRunId) };
  return true;
}
// Resume without a verified occurrence in hand: read it (the same launch-mode
// check Resume uses). Failure leaves Finish waiting, with "Check again".
function planRunRefEditVerifyIdentity() {
  var cr = currentWorkout && currentWorkout.canonicalRun, uid = prUid(), gen = prGen();
  if (!cr || !uid) return Promise.resolve();
  var wid = currentWorkout.id;
  planRunRefEdit.identity = { workoutId: wid, ownerUid: uid, state: 'checking', keys: {} };
  planRunRefEditRenderBanner();
  var p;
  try { p = Promise.resolve(fsPlanRunPersistence.fsPlanRunReadForDisplay({ ownerUid: uid, planRunId: cr.planRunId, occurrenceId: cr.occurrenceId, mode: 'launch' })); }
  catch (e) { p = Promise.reject(e); }
  return (planRunRefEdit.identityPromise = p.then(function (res) {
    if (prUid() !== uid || prGen() !== gen || !currentWorkout || currentWorkout.id !== wid) return;
    if (!res || res.outcome !== 'verified' || !planRunRefEditSetIdentity(res.occurrence)) throw new Error('notVerified');
    if (!planRunRefEdit.resumeOccurrence) planRunRefEdit.resumeOccurrence = { workoutId: wid, occurrence: res.occurrence };
    planRunRefEditRenderBanner();
  }).catch(function () {
    if (prUid() !== uid || prGen() !== gen || !currentWorkout || currentWorkout.id !== wid) return;
    planRunRefEdit.identity = { workoutId: wid, ownerUid: uid, state: 'error', keys: {} };
    planRunRefEditRenderBanner();
  }));
}
// Identity unknown for the open workout and no check in flight (e.g. after an
// account-boundary reset): start one, so Finish never waits forever.
function planRunRefEditEnsureIdentity() {
  if (!currentWorkout || !currentWorkout.canonicalRun) return null;
  var id = planRunRefEdit.identity;
  if (id && id.workoutId === currentWorkout.id && id.ownerUid === prUid()) return id.state === 'checking' ? planRunRefEdit.identityPromise : null;
  return planRunRefEditVerifyIdentity();
}
function planRunRefEditIdentityState() {
  var id = planRunRefEdit.identity;
  if (!currentWorkout || !id || id.workoutId !== currentWorkout.id || id.ownerUid !== prUid()) return 'checking';
  return id.state;
}

// ---- Reference context -----------------------------------------------------------
// The rows of an occurrence that get a control: an enabled Rule that needs the
// lifter's approval (successRequiresApproval === true), with a Training Max or
// Working Load. Legacy (pre-approval) Runs get none (spec 6). `refs` is the
// launch read (may be null); the reference chosen is the one the logger
// itself resolves from (planRunLoggerReferenceForAssignment).
function planRunRefEditRowsFor(occurrence, refs, planRunId) {
  var rows = {};
  ((occurrence && occurrence.assignments) || []).forEach(function (a) {
    var ref = (refs && typeof planRunLoggerReferenceForAssignment === 'function') ? planRunLoggerReferenceForAssignment(a, refs) : null;
    var rule = ref ? ref.rule : null;
    if (!rule) {
      // No launch value (e.g. read again on Resume without one): the logger's
      // own preference order -- a series-linked Rule, else a standalone one.
      var en = (a.rules || []).filter(function (rl) { return rl.enabled; });
      rule = en.filter(function (rl) { return planRunRuleEntrySeriesId(rl) !== null; })[0] || en[0] || null;
    }
    if (!rule || !rule.enabled || rule.successRequiresApproval !== true) return;
    var valueKind = planRunValueKindForAdjustment(rule.adjustmentType);
    if (!valueKind) return;
    var seriesId = planRunRuleEntrySeriesId(rule);
    var stateKind = seriesId !== null ? 'series' : 'rule';
    var stateId = stateKind === 'series' ? planRunBuildSeriesStateId(planRunId, seriesId) : planRunBuildRuleStateId(planRunId, rule.planRuleId);
    if (!stateId) return;
    var v = ref ? ref.value : null;
    var exerciseId = (v && stateKind === 'series' && typeof v.activeExerciseId === 'string') ? v.activeExerciseId : a.exerciseId;
    rows[a.planAssignmentId] = {
      planAssignmentId: a.planAssignmentId, exerciseId: exerciseId, stateKind: stateKind, stateId: stateId,
      ruleOrSeriesId: stateKind === 'series' ? seriesId : rule.planRuleId, planRuleId: rule.planRuleId,
      valueKind: valueKind, adjustmentType: rule.adjustmentType,
      seriesName: (v && v.seriesName) || null, hasFutureMember: !!(v && v.hasFutureMember === true),
      launch: v ? prVal(v.currentValue) : null, launchKnown: !!v, current: v ? prVal(v.currentValue) : null
    };
  });
  return rows;
}
function planRunRefEditSaveCtx() {
  var c = planRunRefEdit.ctx, st = prStore();
  if (!c || !st) return false;
  try { st.setItem(prCtxKey(c.ownerUid), JSON.stringify(c)); return true; } catch (e) { return false; }
}
function planRunRefEditReadCtx(uid, workoutId) {
  var st = prStore(); if (!st || !uid) return null;
  try {
    var c = JSON.parse(st.getItem(prCtxKey(uid)) || 'null');
    if (!c || c.v !== 1 || c.ownerUid !== uid || c.workoutId !== workoutId || !c.rows || typeof c.rows !== 'object') return null;
    return c;
  } catch (e) { return null; }
}
// Called by awDraftClear: the workout was saved, cancelled or discarded.
function planRunRefEditForgetContext(uid) {
  var st = prStore();
  if (st && uid) { try { st.removeItem(prCtxKey(uid)); } catch (e) { /* nothing more to do */ } }
  if (planRunRefEdit.ctx && planRunRefEdit.ctx.ownerUid === uid) planRunRefEdit.ctx = null;
  var bn = (typeof document !== 'undefined') ? document.getElementById('planrun-ref-pending') : null; if (bn) bn.innerHTML = '';
}
// Finish tapped while the device's edit attempts are still being read: Finish
// runs again by itself once they are read (it re-checks everything then).
var planRunRefEditFinishQueued = null;
function planRunRefEditFinishWhenChecked() {
  var wid = currentWorkout && currentWorkout.id, uid = prUid(), gen = prGen();
  if (!wid || planRunRefEditFinishQueued === wid) return;
  planRunRefEditFinishQueued = wid;
  var idWait = planRunRefEditIdentityState() === 'checking' ? planRunRefEditEnsureIdentity() : null;
  Promise.all([planRunRefEditLoadAttempts(), idWait]).then(function () {
    planRunRefEditFinishQueued = null;
    if (!currentWorkout || currentWorkout.id !== wid || prUid() !== uid || prGen() !== gen) return;
    var why = planRunRefEditBlocksFinish();
    if (why) { if (why !== 'checking') showToast(planRunRefEditFinishBlockedMessage(why), 'error'); planRunRefEditRenderBanner(); return; }
    if (typeof finishCanonicalRunWorkout === 'function') finishCanonicalRunWorkout();
  }, function () { planRunRefEditFinishQueued = null; });
}
// CORRECTION 1 (F3): a weight typed or cleared by hand in this workout
// (app-core.js updateSet). Kept in the local context by the set's own id so
// that, after a confirmed save, a field the lifter emptied on purpose is asked
// about (Keep / Replace) instead of being refilled. A set that was auto-filled
// and then cleared is also recognised from the draft itself (its autoType
// stays set while autoFilled is false), so that case needs no local context.
function planRunRefEditNoteWeightTyped(exIdx, setIdx) {
  var c = planRunRefEdit.ctx;
  if (!currentWorkout || !currentWorkout.canonicalRun || !c || c.workoutId !== currentWorkout.id) return;
  var ex = currentWorkout.exercises[exIdx], st = ex && ex.sets[setIdx];
  if (!st || !st.setId) return;
  if (!c.typed) c.typed = {};
  if (c.typed[st.setId]) return;
  c.typed[st.setId] = true;
  planRunRefEditSaveCtx();
}
// The logger has just opened a Program Run Session (before its first render).
function planRunRefEditOnLaunch(occurrence, refs) {
  if (!currentWorkout || !currentWorkout.canonicalRun) return;
  var uid = prUid();
  planRunRefEdit.ctx = { v: 1, ownerUid: uid, workoutId: currentWorkout.id, planRunId: occurrence.planRunId, occurrenceId: occurrence.occurrenceId,
    rows: planRunRefEditRowsFor(occurrence, refs, occurrence.planRunId) };
  planRunRefEditSaveCtx();
  planRunRefEdit.attempts = {}; planRunRefEdit.attemptsState = 'idle'; planRunRefEdit.attemptsFor = null;
  planRunRefEdit.workoutAttemptKeys = {}; planRunRefEdit.resumeOccurrence = null; planRunRefEdit.ctxRereadFailed = null;
  planRunRefEdit.identity = null; planRunRefEditSetIdentity(occurrence);
  planRunRefEditLoadAttempts();
}
// The logger was restored from the recovery draft. The context is read back;
// if it is missing (lost, or the workout began on an earlier build), the
// rows are rebuilt from the occurrence the Resume check just read, with values
// read again (and no "since this workout opened" comparison).
var planRunRefEditResumeOccurrence = null;
function planRunRefEditOnRestore() {
  var occ = planRunRefEditResumeOccurrence; planRunRefEditResumeOccurrence = null;
  if (!currentWorkout || !currentWorkout.canonicalRun) { planRunRefEdit.ctx = null; return; }
  var uid = prUid(), cr = currentWorkout.canonicalRun;
  var c = planRunRefEditReadCtx(uid, currentWorkout.id);
  planRunRefEdit.attempts = {}; planRunRefEdit.attemptsState = 'idle'; planRunRefEdit.attemptsFor = null;
  planRunRefEdit.workoutAttemptKeys = {}; planRunRefEdit.resumeOccurrence = null; planRunRefEdit.ctxRereadFailed = null;
  // CORRECTION 2: the Finish gate's reference identity, from the verified occurrence.
  planRunRefEdit.identity = null;
  if (!planRunRefEditSetIdentity(occ)) planRunRefEditVerifyIdentity();
  if (c && c.planRunId === cr.planRunId && c.occurrenceId === cr.occurrenceId) { planRunRefEdit.ctx = c; planRunRefEditLoadAttempts(); return; }
  planRunRefEdit.ctx = null;
  // CORRECTION 1 (F1): the edit attempts are read at once, independently of
  // rebuilding the display context (Finish waits until they are read).
  planRunRefEditLoadAttempts();
  if (!occ || occ.occurrenceId !== cr.occurrenceId) return;
  planRunRefEdit.resumeOccurrence = { workoutId: currentWorkout.id, occurrence: occ };
  planRunRefEditRereadContext();
}
// Rebuilds the display context from a fresh read (Resume without context, or
// "Read them again" after a failed read). Display only.
function planRunRefEditRereadContext() {
  var ro = planRunRefEdit.resumeOccurrence;
  if (!currentWorkout || !currentWorkout.canonicalRun || !ro || ro.workoutId !== currentWorkout.id) return;
  var occ = ro.occurrence, uid = prUid(), cr = currentWorkout.canonicalRun;
  var wid = currentWorkout.id, gen = prGen();
  planRunRefEdit.ctxRereadFailed = null;
  var p;
  try { p = Promise.resolve(fsPlanRunPersistence.fsPlanRunReadReferencesForOccurrence({ ownerUid: uid, planRunId: cr.planRunId, occurrence: occ })); }
  catch (e) { p = Promise.reject(e); }
  p.then(function (r) {
    if (prUid() !== uid || prGen() !== gen || !currentWorkout || currentWorkout.id !== wid) return;
    if (!r || (r.outcome !== 'verified' && r.outcome !== 'noReferences')) throw new Error('referencesNotRead');
    var refs = r.outcome === 'verified' ? { seriesValuesByRuleId: r.seriesValuesByRuleId || null, ruleValuesByRuleId: r.ruleValuesByRuleId || null } : null;
    var rows = planRunRefEditRowsFor(occ, refs, cr.planRunId);
    Object.keys(rows).forEach(function (k) { rows[k].launch = null; rows[k].launchKnown = false; });
    planRunRefEdit.ctx = { v: 1, ownerUid: uid, workoutId: wid, planRunId: cr.planRunId, occurrenceId: cr.occurrenceId, rows: rows, rebuilt: true };
    planRunRefEditSaveCtx();
    if (typeof renderWorkoutExercises === 'function') renderWorkoutExercises();
    planRunRefEditRenderBanner();
  }).catch(function () {
    // No badges for now; Finish safety does not depend on them. A button
    // above Finish reads the values again (no reload needed).
    if (prUid() !== uid || prGen() !== gen || !currentWorkout || currentWorkout.id !== wid) return;
    planRunRefEdit.ctxRereadFailed = wid;
    planRunRefEditRenderBanner();
  });
}
function planRunRefEditResetForAuthChange() {
  planRunRefEdit.reqSeq++; planRunRefEdit.attemptsSeq++;
  planRunRefEdit.editor = null; planRunRefEdit.refill = null;
  planRunRefEdit.attempts = {}; planRunRefEdit.attemptsState = 'idle'; planRunRefEdit.attemptsFor = null; planRunRefEdit.lastSig = null; planRunRefEdit.lastSigFor = null;
  planRunRefEdit.ctx = null; planRunRefEdit.refillHandled = {}; planRunRefEdit.workoutAttemptKeys = {}; planRunRefEdit.resumeOccurrence = null; planRunRefEdit.ctxRereadFailed = null; planRunRefEdit.identity = null;
  var bn = document.getElementById('planrun-ref-pending'); if (bn) bn.innerHTML = '';
  ['modal-planrun-ref-edit', 'modal-planrun-ref-refill'].forEach(function (id) { var el = document.getElementById(id); if (el) { el.classList.remove('open'); el.innerHTML = ''; } });
}
// The row (if any) this logger exercise row's control belongs to.
function planRunRefEditRowFor(ex) {
  var c = planRunRefEdit.ctx;
  if (!ex || !ex.planAssignmentId || !c || !currentWorkout || !currentWorkout.canonicalRun || c.workoutId !== currentWorkout.id || c.ownerUid !== prOpenOwner()) return null;
  var row = c.rows[ex.planAssignmentId];
  if (!row || ex.exerciseId !== row.exerciseId || ex.origin === 'substituted' || ex.origin === 'added') return null;
  return row;
}
function planRunRefEditRowIndex(aid, row) {
  if (!currentWorkout) return -1;
  for (var i = 0; i < currentWorkout.exercises.length; i++) {
    var ex = currentWorkout.exercises[i];
    if (ex.planAssignmentId !== aid) continue;
    if (row && row.synthetic ? (ex.exerciseId === row.exerciseId && ex.origin !== 'substituted' && ex.origin !== 'added') : planRunRefEditRowFor(ex) === row) return i;
  }
  return -1;
}

// ---- Edit attempts on this device --------------------------------------------------
// Reads this owner's edit attempts; then resumes any confirmed save of this
// workout whose refill was not completed (e.g. the page closed in between).
function planRunRefEditLoadAttempts() {
  var api = prApi(), uid = prUid();
  var wid = currentWorkout && currentWorkout.canonicalRun ? currentWorkout.id : null;
  var seq = ++planRunRefEdit.attemptsSeq, gen = prGen();
  if (!wid || !uid) { planRunRefEdit.attemptsState = 'idle'; return Promise.resolve(); }
  if (!api) { planRunRefEdit.attemptsState = 'error'; planRunRefEdit.attemptsFor = uid + '|' + wid; planRunRefEditRenderBanner(); return Promise.resolve(); }
  if (!(planRunRefEdit.attemptsState === 'ready' && planRunRefEdit.attemptsFor === uid + '|' + wid)) planRunRefEdit.attemptsState = 'loading';
  return Promise.resolve().then(function () { return api.storeFor(uid); }).then(function (s) { return s.all(); }).then(function (all) {
    if (seq !== planRunRefEdit.attemptsSeq || prUid() !== uid || prGen() !== gen) return;
    var by = {};
    all.filter(function (a) { return a.type === 'runProgressionReferenceEdit'; }).forEach(function (a) {
      var k = a.pkg.stateKind + '_' + a.pkg.stateId;
      var unresolved = PLAN_RUN_REF_BLOCKING.indexOf(a.phase) !== -1;
      var cur = by[k];
      // An unresolved (or needs-review) attempt is the one that matters; otherwise the newest.
      if (!cur || (unresolved && PLAN_RUN_REF_BLOCKING.indexOf(cur.phase) === -1) || ((unresolved === (PLAN_RUN_REF_BLOCKING.indexOf(cur.phase) !== -1)) && (a.createdAt || 0) > (cur.createdAt || 0))) by[k] = a;
    });
    // Redraw the logger only when something a badge shows has changed (this
    // runs on the 15-second check too, and a redraw would interrupt typing).
    var sig = function (m) { var c = planRunRefEdit.ctx; return c ? Object.keys(c.rows).map(function (k) { var a = m[prKey(c.rows[k])]; return a ? a.operationId + ':' + a.phase + ':' + (a.workoutId === wid ? 1 : 0) : '-'; }).join('|') : 'noctx'; };
    var before = planRunRefEdit.lastSigFor === uid + '|' + wid ? planRunRefEdit.lastSig : null;
    planRunRefEdit.lastSig = sig(by); planRunRefEdit.lastSigFor = uid + '|' + wid;
    planRunRefEdit.attempts = by;
    planRunRefEdit.workoutAttemptKeys = {};
    all.forEach(function (a) { if (a.type === 'runProgressionReferenceEdit' && a.workoutId === wid) planRunRefEdit.workoutAttemptKeys[a.pkg.stateKind + '_' + a.pkg.stateId] = true; });
    planRunRefEdit.attemptsState = 'ready';
    planRunRefEdit.attemptsFor = uid + '|' + wid;
    if (currentWorkout && currentWorkout.id === wid) {
      all.filter(function (a) { return a.type === 'runProgressionReferenceEdit' && a.phase === 'committed' && a.workoutId === wid && a.refillState !== 'done'; })
        .forEach(function (a) { planRunRefEditAfterCommit(a, null); });
      planRunRefEditEnsureIdentity();
      planRunRefEditRenderBanner();
      if (before !== planRunRefEdit.lastSig && typeof renderWorkoutExercises === 'function' && document.getElementById('page-log') && document.getElementById('page-log').classList.contains('active')) renderWorkoutExercises();
    }
  }, function () {
    if (seq !== planRunRefEdit.attemptsSeq) return;
    planRunRefEdit.attemptsState = 'error'; planRunRefEdit.attemptsFor = uid + '|' + wid;
    planRunRefEditRenderBanner();
  });
}
// Called whenever the device-wide attempt check is refreshed (Settings
// actions, other tabs, the 15-second check).
function planRunRefEditOnAttemptsChanged() {
  if (currentWorkout && currentWorkout.canonicalRun && planRunRefEdit.ctx && planRunRefEdit.attemptsState !== 'loading') planRunRefEditLoadAttempts();
}
function planRunRefEditAttemptFor(row) { var a = planRunRefEdit.attempts[prKey(row)]; return a || null; }
function planRunRefEditUnresolvedFor(row) { var a = planRunRefEditAttemptFor(row); return a && PLAN_RUN_REF_BLOCKING.indexOf(a.phase) !== -1 ? a : null; }

// CORRECTION 1 (F1): the references this workout's Finish depends on, from
// DURABLE identity -- never only from the optional display context:
//   - every reference an edit attempt of THIS workout (owner's store, extra
//     field workoutId) was made for;
//   - every series reference of the open workout (canonicalRun.seriesByAssignmentId,
//     part of the workout itself);
//   - the context's rows, when the context is there.
function planRunRefEditGateKeys() {
  var keys = {}, cr = currentWorkout && currentWorkout.canonicalRun;
  if (!cr) return keys;
  Object.keys(planRunRefEdit.workoutAttemptKeys || {}).forEach(function (k) { keys[k] = true; });
  var sba = cr.seriesByAssignmentId || {};
  Object.keys(sba).forEach(function (aid) {
    var sid = sba[aid] && sba[aid].seriesId;
    var stateId = sid ? planRunBuildSeriesStateId(cr.planRunId, sid) : null;
    if (stateId) keys['series_' + stateId] = true;
  });
  var c = planRunRefEdit.ctx;
  if (c && c.workoutId === currentWorkout.id) Object.keys(c.rows).forEach(function (k) { keys[prKey(c.rows[k])] = true; });
  // CORRECTION 2: every standalone and series reference of the verified occurrence.
  var id = planRunRefEdit.identity;
  if (id && id.state === 'ready' && id.workoutId === currentWorkout.id && id.ownerUid === prUid()) Object.keys(id.keys).forEach(function (k) { keys[k] = true; });
  return keys;
}
// The blocking attempts (unconfirmed or needs review) for this workout's references.
function planRunRefEditBlockingAttempts() {
  var keys = planRunRefEditGateKeys(), out = [];
  Object.keys(keys).forEach(function (k) { var a = planRunRefEdit.attempts[k]; if (a && PLAN_RUN_REF_BLOCKING.indexOf(a.phase) !== -1) out.push(a); });
  return out;
}
// Finish waits (spec 5.2): returns null, or why it must wait. For every
// Program Run workout, the device's edit attempts must have been read for
// this owner and workout first (fails closed while loading or unreadable),
// whether or not the display context exists.
function planRunRefEditBlocksFinish() {
  if (!currentWorkout || !currentWorkout.canonicalRun) return null;
  var ed = planRunRefEdit.editor;
  if (ed && ed.workoutId === currentWorkout.id && ed.phase === 'saving') return 'saving';
  if (planRunRefEdit.refill) return 'refill';
  if (planRunRefEdit.attemptsState !== 'ready' || planRunRefEdit.attemptsFor !== prUid() + '|' + currentWorkout.id) return planRunRefEdit.attemptsState === 'error' ? 'unavailable' : 'checking';
  // CORRECTION 2: an attempt already known to be unresolved for this Session
  // blocks at once; otherwise the Session's reference identity must be known.
  var blocking = planRunRefEditBlockingAttempts();
  if (blocking.some(function (a) { return a.phase === 'integrityConflict'; })) return 'review';
  if (blocking.length) return 'unconfirmed';
  var ids = planRunRefEditIdentityState();
  if (ids === 'error') return 'identity';
  if (ids !== 'ready') return 'checking';
  if (blocking.some(function (a) { return a.phase === 'integrityConflict'; })) return 'review';
  if (blocking.length) return 'unconfirmed';
  return null;
}
function planRunRefEditFinishBlockedMessage(why) {
  if (why === 'unavailable') return 'Saved Training Max / Working Load changes can’t be checked on this device right now, so this workout can’t be finished yet. Use “Check again” above Finish. Nothing was saved.';
  if (why === 'checking') return 'Checking your Training Max / Working Load changes. Try Finish again in a moment. Nothing was saved.';
  if (why === 'refill') return 'Choose Keep or Replace for the sets first. Nothing was saved.';
  if (why === 'identity') return 'This Session’s Training Max / Working Load references couldn’t be checked, so this workout can’t be finished yet. Use “Check again” above Finish. Nothing was saved.';
  if (why === 'review') return 'A Training Max / Working Load change needs review, so this workout can’t be finished yet. Your workout stays open. Nothing was saved.';
  return 'A Training Max / Working Load change isn’t confirmed yet. Use Check Status, Retry or Stop above Finish, then Finish. Nothing was saved.';
}

// CORRECTION 1 (F1, F2): a recovery panel above Finish, shown whenever Finish
// would wait for an edit -- with or without the display context (so no badge
// is needed and no reload). Unconfirmed: Check Status / Retry / Stop on the
// stored attempt (same id, same package). Needs review: explained only;
// nothing is fenced, cleared or replaced. Unreadable store: Check again.
function planRunRefEditRenderBanner() {
  if (typeof document === 'undefined') return;
  var host = document.getElementById('planrun-ref-pending');
  var fin = document.getElementById('log-finish-btn');
  if (!host && fin && fin.parentNode && fin.parentNode.parentNode) {
    host = document.createElement('div'); host.id = 'planrun-ref-pending'; host.setAttribute('data-testid', 'planrun-ref-pending-banner');
    fin.parentNode.parentNode.insertBefore(host, fin.parentNode);
  }
  if (!host) return;
  if (!currentWorkout || !currentWorkout.canonicalRun) { host.innerHTML = ''; return; }
  var why = planRunRefEditBlocksFinish();
  var h = '';
  if (why === 'identity') {
    h = '<div class="prr-banner" data-kind="identity"><p>This Session’s Training Max / Working Load references couldn’t be checked (you may be offline), so Finish waits. Nothing was saved.</p>' +
      '<button class="btn btn-secondary btn-sm" data-testid="planrun-ref-banner-identity" onclick="planRunRefEditVerifyIdentity()">Check again</button></div>';
  } else if (why === 'unavailable') {
    h = '<div class="prr-banner" data-kind="unavailable"><p>Training Max / Working Load changes on this device can’t be checked right now, so Finish waits. Nothing was saved.</p>' +
      '<button class="btn btn-secondary btn-sm" data-testid="planrun-ref-banner-recheck" onclick="planRunRefEditLoadAttempts()">Check again</button></div>';
  } else if (why === 'review' || why === 'unconfirmed') {
    planRunRefEditBlockingAttempts().forEach(function (a) {
      var noun = prNoun(a.pkg.newValue.kind);
      if (a.phase === 'integrityConflict') {
        h += '<div class="prr-banner" data-kind="review" data-testid="planrun-ref-banner-item" data-phase="integrityConflict"><p><b>Needs review:</b> a ' + prEsc(noun) + ' change (' + prEsc(prFmt(a.pkg.newValue)) + ') couldn’t be confirmed because its saved record doesn’t match. Nothing is changed automatically, and Finish waits. Your workout stays open; you can keep it or cancel it. See Settings → Pending saves.</p></div>';
      } else {
        h += '<div class="prr-banner" data-kind="unconfirmed" data-testid="planrun-ref-banner-item" data-phase="' + prEsc(a.phase) + '"><p>Saving ' + prEsc(noun) + ' ' + prEsc(prFmt(a.pkg.newValue)) + ' wasn’t confirmed. It may still have been saved. Finish waits until this is resolved.</p>' +
          '<div class="prr-actions"><button class="btn btn-secondary btn-sm" data-testid="planrun-ref-banner-check" onclick="planRunRefEditBannerAction(\'check\',\'' + prEsc(a.operationId) + '\')">Check Status</button>' +
          '<button class="btn btn-secondary btn-sm" data-testid="planrun-ref-banner-retry" onclick="planRunRefEditBannerAction(\'retry\',\'' + prEsc(a.operationId) + '\')">Retry</button>' +
          '<button class="btn btn-secondary btn-sm" data-testid="planrun-ref-banner-stop" onclick="planRunRefEditBannerAction(\'stop\',\'' + prEsc(a.operationId) + '\')">Stop this save</button></div></div>';
      }
    });
  }
  if (planRunRefEdit.ctxRereadFailed && currentWorkout && planRunRefEdit.ctxRereadFailed === currentWorkout.id) {
    h += '<div class="prr-banner" data-kind="values"><p>This workout’s Training Max / Working Load values couldn’t be read, so their badges aren’t shown.</p><button class="btn btn-secondary btn-sm" data-testid="planrun-ref-banner-reread" onclick="planRunRefEditRereadContext()">Read them again</button></div>';
  }
  host.innerHTML = h;
}
var planRunRefEditBannerBusy = false;
function planRunRefEditBannerAction(kind, op) {
  var api = prApi(), uid = prUid(), gen = prGen(), wid = currentWorkout && currentWorkout.id;
  if (!api || !uid || !wid || planRunRefEditBannerBusy) return;
  var a = planRunRefEditBlockingAttempts().filter(function (x) { return x.operationId === op && x.phase !== 'integrityConflict'; })[0];
  if (!a) return;
  planRunRefEditBannerBusy = true;
  var p = kind === 'check' ? api.checkStatus(a) : kind === 'retry' ? api.retry(a) : api.stop(a);
  Promise.resolve(p).then(function (r) {
    if (prUid() !== uid || prGen() !== gen || !currentWorkout || currentWorkout.id !== wid) return;
    if (r && r.pkg) planRunRefEdit.attempts[r.pkg.stateKind + '_' + r.pkg.stateId] = r;
    if (r && r.phase === 'committed') planRunRefEditAfterCommit(r, null);
    else if (r && r.phase === 'notCommitted') showToast('Not saved' + (r.reason === 'userStopped' ? ' (stopped)' : r.reason === 'conflict' ? ' (changed elsewhere)' : '') + '. Nothing was changed.', '');
  }, function () { showToast('That didn’t complete. Nothing is known yet; try again.', 'error'); })
    .then(function () { planRunRefEditBannerBusy = false; if (typeof planRunAttemptsRefreshHold === 'function') planRunAttemptsRefreshHold(); return planRunRefEditLoadAttempts(); });
}

// ---- Badge ----------------------------------------------------------------------
function planRunRefEditBadgeHtml(ex, idx) {
  var row = planRunRefEditRowFor(ex);
  if (!row) return '';
  var a = planRunRefEditAttemptFor(row), ed = planRunRefEdit.editor;
  var suffix = '';
  if ((ed && ed.row === row && ed.phase === 'saving') || (a && (a.phase === 'prepared' || a.phase === 'sending'))) suffix = ' …saving';
  else if (a && a.phase === 'unconfirmed') suffix = ' unconfirmed';
  else if (a && a.phase === 'integrityConflict') suffix = ' needs review';
  var text;
  if (row.current) text = prShort(row.valueKind) + ': ' + row.current.amount + (row.current.unit !== prWorkoutUnit() ? ' ' + prUnitLabel(row.current.unit) : '');
  else text = row.valueKind === 'trainingMax' ? 'Set TM' : 'Set Working Load';
  return '<span class="ex-meta-badge" style="cursor:pointer" data-testid="planrun-ref-badge" data-kind="' + row.valueKind + '" data-phase="' + (a ? prEsc(a.phase) : '') + '" data-assignment-id="' + prEsc(row.planAssignmentId) + '" onclick="planRunRefEditOpen(this.getAttribute(\'data-assignment-id\'))">' + prEsc(text + suffix) + '</span>';
}

// ---- Editor -------------------------------------------------------------------------
function prModal(id) {
  var el = document.getElementById(id);
  if (!el) { el = document.createElement('div'); el.className = 'modal-overlay'; el.id = id; document.body.appendChild(el); }
  return el;
}
function planRunRefEditCurrent(ed) {
  return !!ed && planRunRefEdit.editor === ed && prUid() === ed.owner && prGen() === ed.gen &&
    !!currentWorkout && currentWorkout.id === ed.workoutId && planRunRefEditRowIndex(ed.aid, ed.row) !== -1;
}
function planRunRefEditOpen(aid) {
  var c = planRunRefEdit.ctx;
  if (!currentWorkout || !c || !aid) return;
  var row = c.rows[aid];
  var idx = row ? planRunRefEditRowIndex(aid, row) : -1;
  if (idx === -1) return;
  // A Finish already prepared (sending, unconfirmed or stopped) carries this
  // workout as it was: no reference change until that Finish is resolved.
  var fs = (typeof planRunLoggerFinishState !== 'undefined') ? planRunLoggerFinishState : null;
  if (fs && (fs.phase === 'pending' || fs.phase === 'uncertain' || fs.phase === 'fenced' || fs.phase === 'needsReview')) {
    showToast('Resolve the current Finish attempt first. Nothing was changed.', 'error'); return;
  }
  var ex = currentWorkout.exercises[idx];
  var name = (typeof getExercise === 'function' && getExercise(ex.exerciseId)) ? getExercise(ex.exerciseId).name : ex.exerciseId;
  var ed = { req: ++planRunRefEdit.reqSeq, owner: prUid(), gen: prGen(), workoutId: currentWorkout.id, aid: aid, row: row, name: name,
    phase: 'loading', read: null, unit: row.current ? row.current.unit : prWorkoutUnit(), input: row.current ? String(row.current.amount) : '',
    ack: false, message: null, attempt: planRunRefEditAttemptFor(row) };
  if (ed.attempt && (ed.attempt.workoutId !== ed.workoutId && PLAN_RUN_REF_BLOCKING.indexOf(ed.attempt.phase) === -1)) ed.attempt = null;
  if (ed.attempt && PLAN_RUN_REF_BLOCKING.indexOf(ed.attempt.phase) === -1) ed.attempt = null;
  planRunRefEdit.editor = ed;
  planRunRefEditRender();
  openModal('modal-planrun-ref-edit');
  planRunRefEditRead(ed);
}
function planRunRefEditRead(ed) {
  var req = ed.req;
  // CORRECTION 1 (F2): a needs-review attempt keeps its review state (never
  // Ready, never ordinary Unconfirmed); it offers no Save, Retry or Stop.
  ed.phase = !ed.attempt ? 'loading' : ed.attempt.phase === 'integrityConflict' ? 'review' : 'unconfirmed';
  if (ed.phase === 'review') ed.message = 'This change couldn’t be confirmed because its saved record doesn’t match, so it needs review (Settings → Pending saves). Nothing is changed automatically, and Finish waits.';
  planRunRefEditRender();
  var p;
  try { p = Promise.resolve(fsPlanRunPersistence.fsPlanRunReadReferenceForEdit({ ownerUid: ed.owner, stateKind: ed.row.stateKind, stateId: ed.row.stateId })); }
  catch (e) { p = Promise.reject(e); }
  p.then(function (r) {
    if (!planRunRefEditCurrent(ed) || ed.req !== req) return;
    if (!r || r.outcome !== 'ok' || !r.state || !r.state.currentValue || r.state.currentValue.kind !== ed.row.valueKind) {
      if (ed.phase !== 'unconfirmed' && ed.phase !== 'review') { ed.phase = 'error'; ed.message = 'This value can’t be read right now. Nothing was changed.'; }
      planRunRefEditRender(); return;
    }
    ed.read = r;
    var fresh = prVal(r.state.currentValue);
    // Typed nothing yet: start from the value just read.
    if (!ed.touched) { ed.unit = fresh ? fresh.unit : prWorkoutUnit(); ed.input = fresh ? String(fresh.amount) : ''; }
    if (ed.phase === 'loading' || ed.phase === 'error' || ed.phase === 'conflict') ed.phase = 'ready';
    planRunRefEditRender();
  }, function () {
    if (!planRunRefEditCurrent(ed) || ed.req !== req) return;
    if (ed.phase !== 'unconfirmed' && ed.phase !== 'review') { ed.phase = 'error'; ed.message = 'This value can’t be read right now (you may be offline). Nothing was changed.'; }
    planRunRefEditRender();
  });
}
function planRunRefEditClose() {
  planRunRefEdit.editor = null;
  var el = document.getElementById('modal-planrun-ref-edit');
  if (el) { el.classList.remove('open'); el.innerHTML = ''; }
  if (typeof renderWorkoutExercises === 'function' && currentWorkout) renderWorkoutExercises();
}
function prPendingDecisionsHtml(state, row) {
  var pend = (state.progressionDecisions || []).filter(function (d) { return d.status === 'pending'; });
  if (!pend.length) return '';
  var cur = state.currentValue;
  var h = '<div class="prr-pending" data-testid="planrun-ref-pending"><div class="prr-label">Waiting for your decision</div><ul>';
  pend.forEach(function (d) {
    var what = d.kind === 'success' && d.proposal ? 'Proposed increase to ' + prFmt(d.proposal.proposedValue)
      : 'After a miss: ' + ((typeof PLAN_RUN_FAILURE_ACTION_LABELS !== 'undefined' && d.recommendation && PLAN_RUN_FAILURE_ACTION_LABELS[d.recommendation.action]) || 'a recommendation');
    var outdated = d.valueAtEvaluation && !prSameVal(prVal(d.valueAtEvaluation), prVal(cur));
    h += '<li data-testid="planrun-ref-pending-item">' + prEsc(what + ' (worked out from ' + prFmt(d.valueAtEvaluation) + ')') + (outdated ? ' <b data-testid="planrun-ref-pending-outdated">Outdated</b>' : '') + '</li>';
  });
  h += '</ul><div class="prr-muted">Saving doesn’t approve, decline or remove these. A recommendation worked out from a different value is shown as Outdated and can only be dismissed.</div>' +
    '<label class="prr-ack"><input type="checkbox" data-testid="planrun-ref-ack" onchange="planRunRefEditAck(this.checked)"' + (planRunRefEdit.editor && planRunRefEdit.editor.ack ? ' checked' : '') + '> I understand</label></div>';
  return h;
}
function planRunRefEditRender() {
  var ed = planRunRefEdit.editor, el = prModal('modal-planrun-ref-edit');
  if (!ed) { el.innerHTML = ''; return; }
  var row = ed.row, noun = prNoun(row.valueKind), wu = prWorkoutUnit();
  var h = '<div class="modal" data-testid="planrun-ref-editor" data-phase="' + ed.phase + '"><div class="modal-header"><div class="modal-title" data-testid="planrun-ref-title">' + prEsc(ed.name + ' ' + noun) + '</div>' +
    '<button class="btn-icon" data-testid="planrun-ref-close" onclick="planRunRefEditClose()">✕</button></div>';
  // Scope.
  var scope = row.stateKind === 'series'
    ? 'Series “' + (row.seriesName || 'this series') + '”: ' + (row.hasFutureMember ? 'this Session and the later Sessions of this series use it.' : 'used by this Session; no later Session of this series is left.')
    : 'Only this exercise in this Session uses it.';
  h += '<div class="prr-scope" data-testid="planrun-ref-scope">' + prEsc(scope) + '</div>';
  var state = ed.read && ed.read.state, fresh = state ? prVal(state.currentValue) : null;
  if (ed.phase === 'loading' && !state) h += '<p class="prr-muted" data-testid="planrun-ref-loading">Reading the current value…</p>';
  if (state) {
    h += '<div class="prr-row"><span>Current ' + noun + '</span><b data-testid="planrun-ref-current">' + prEsc(fresh ? prFmt(fresh) : 'Not set yet') + '</b></div>';
    // Changes since this workout opened (spec 5.1 / 5.4).
    if (row.launchKnown) {
      if (!prSameVal(fresh, row.current)) h += '<p class="prr-note" data-testid="planrun-ref-changed-elsewhere">Changed elsewhere since this workout opened: ' + prEsc(prFmtOrUnset(row.current) + ' → ' + prFmtOrUnset(fresh)) + '</p>';
      else if (!prSameVal(row.current, row.launch)) h += '<p class="prr-muted" data-testid="planrun-ref-changed-here">Changed during this workout: ' + prEsc(prFmtOrUnset(row.launch) + ' → ' + prFmtOrUnset(row.current)) + '</p>';
    }
    h += prPendingDecisionsHtml(state, row);
  }
  if (ed.message) h += '<p class="prr-problem" role="alert" data-testid="planrun-ref-message">' + prEsc(ed.message) + '</p>';
  var a = ed.attempt;
  if (ed.phase === 'unconfirmed' && a) {
    h += '<p class="prr-problem" data-testid="planrun-ref-unconfirmed">Saving ' + prEsc(prFmt(a.pkg.newValue)) + ' wasn’t confirmed. It may still have been saved. Finish waits until this is resolved.</p>' +
      '<div class="prr-actions"><button class="btn btn-secondary btn-sm" data-testid="planrun-ref-check" onclick="planRunRefEditAttemptAction(\'check\')">Check Status</button>' +
      '<button class="btn btn-secondary btn-sm" data-testid="planrun-ref-retry" onclick="planRunRefEditAttemptAction(\'retry\')">Retry</button>' +
      '<button class="btn btn-secondary btn-sm" data-testid="planrun-ref-stop" onclick="planRunRefEditAttemptAction(\'stop\')">Stop this save</button></div>' +
      '<p class="prr-muted">Stop this save: if it already reached the server, it stays saved. Otherwise it is cancelled for good.</p>';
  } else if (ed.phase === 'busy') {
    h += '<p class="prr-muted" data-testid="planrun-ref-busy">Checking…</p>';
  }
  if (ed.phase === 'saving') h += '<p class="prr-muted" data-testid="planrun-ref-saving">Saving…</p>';
  if (ed.phase === 'ready' || ed.phase === 'unchanged') {
    var unset = !fresh;
    if (row.valueKind === 'workingLoad') h += '<p class="prr-note" data-testid="planrun-ref-eval-note">' + (unset ? 'Saving makes this your Working Load now; this workout’s progress will be judged against it.' : 'This workout’s progress is judged against the Working Load saved when you finish.') + '</p>';
    else h += '<p class="prr-note" data-testid="planrun-ref-eval-note">' + (unset ? 'Saving makes this your Training Max now; this workout’s %TM sets and progress use it.' : 'This workout’s progress is judged against the Training Max saved when you finish.') + '</p>';
    h += '<p class="prr-note" data-testid="planrun-ref-cancel-note">Saved to the Program now, even if you cancel this workout.</p>';
    // The unit choice sits on the label's line (right), above the number box.
    h += '<div class="form-group"><div class="prr-unit-row"><label>' + noun + ' (<span data-testid="planrun-ref-unit">' + prUnitLabel(ed.unit) + '</span>)</label>' +
      '<div class="prr-units" data-testid="planrun-ref-units">' + ['lb', 'kg'].map(function (u) {
        return '<button type="button" class="btn btn-sm ' + (u === ed.unit ? 'btn-primary' : 'btn-ghost') + '" data-testid="planrun-ref-unit-' + u + '" aria-pressed="' + (u === ed.unit) + '" onclick="planRunRefEditSwitchUnit(\'' + u + '\')">' + u + '</button>';
      }).join('') + '</div></div>' +
      '<input type="number" inputmode="decimal" step="any" data-testid="planrun-ref-input" id="planrun-ref-input" value="' + prEsc(ed.input) + '" oninput="planRunRefEditInput(this.value)"></div>';
    if (ed.unit !== wu) h += '<p class="prr-note" data-testid="planrun-ref-unit-note">This workout is in ' + wu + ', so a value in ' + prUnitLabel(ed.unit) + ' won’t fill these sets. Nothing is converted.</p>';
    if (ed.phase === 'unchanged') h += '<p class="prr-muted" data-testid="planrun-ref-unchanged">Unchanged. Nothing was saved.</p>';
    var needAck = state && (state.progressionDecisions || []).some(function (d) { return d.status === 'pending'; });
    h += '<button class="btn btn-primary" style="width:100%" data-testid="planrun-ref-save" onclick="planRunRefEditSave()"' + (needAck && !ed.ack ? ' disabled' : '') + '>Save</button>';
  }
  if (ed.phase === 'review') h += '<p class="prr-problem" data-testid="planrun-ref-review">Needs review</p>';
  if (ed.phase === 'conflict' || ed.phase === 'notSaved' || ed.phase === 'error' || ed.phase === 'review') {
    h += '<div class="prr-actions">' + (ed.phase !== 'review' ? '<button class="btn btn-secondary btn-sm" data-testid="planrun-ref-reload" onclick="planRunRefEditReload()">Read the current value</button>' : '') +
      '<button class="btn btn-secondary btn-sm" data-testid="planrun-ref-cancel" onclick="planRunRefEditClose()">Close</button></div>';
  }
  el.innerHTML = h + '</div>';
}
function planRunRefEditAck(v) { var ed = planRunRefEdit.editor; if (!ed) return; ed.ack = !!v; planRunRefEditRender(); }
function planRunRefEditInput(v) { var ed = planRunRefEdit.editor; if (!ed) return; ed.input = String(v); ed.touched = true; if (ed.phase === 'unchanged') { ed.phase = 'ready'; planRunRefEditRender(); var i = document.getElementById('planrun-ref-input'); if (i) { i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (e) { /* number inputs */ } } } }
// Switching the unit empties the box: a number is never relabelled or converted.
function planRunRefEditSwitchUnit(u) {
  var ed = planRunRefEdit.editor; if (!ed || (u !== 'lb' && u !== 'kg') || u === ed.unit) return;
  ed.unit = u; ed.input = ''; ed.touched = true; if (ed.phase === 'unchanged') ed.phase = 'ready';
  planRunRefEditRender();
}
function planRunRefEditReload() { var ed = planRunRefEdit.editor; if (!ed || ed.phase === 'review') return; ed.req = ++planRunRefEdit.reqSeq; ed.message = null; ed.attempt = null; ed.touched = false; ed.phase = 'loading'; planRunRefEditRead(ed); }

// Save: one new attempt (new operation id) through the shared controller.
function planRunRefEditSave() {
  var ed = planRunRefEdit.editor;
  if (!ed || ed.phase !== 'ready' && ed.phase !== 'unchanged') return;
  if (!planRunRefEditCurrent(ed)) { planRunRefEditClose(); showToast('This workout changed, so nothing was saved.', 'error'); return; }
  if (!ed.read) return;
  var amount = Number(String(ed.input).trim());
  var newValue = { amount: amount, kind: ed.row.valueKind, unit: ed.unit };
  if (String(ed.input).trim() === '' || typeof planRunReferenceValueOk !== 'function' || !planRunReferenceValueOk(newValue, ed.row.valueKind)) {
    ed.message = 'Enter a number greater than 0 (up to 100000).'; planRunRefEditRender(); return;
  }
  var api = prApi();
  if (!api) { ed.message = 'Changes can’t be saved on this device (its storage isn’t available). Nothing was changed.'; planRunRefEditRender(); return; }
  var state = ed.read.state;
  var extra = { workoutId: ed.workoutId, planAssignmentId: ed.aid,
    refillContext: { valueKind: ed.row.valueKind, adjustmentType: ed.row.adjustmentType, exerciseId: ed.row.exerciseId,
      temporaryAdjustments: prClone(state.temporaryAdjustments || []), loadAdjustments: prClone(state.loadAdjustments || []) } };
  ed.phase = 'saving'; ed.message = null;
  planRunRefEditRender();
  if (typeof renderWorkoutExercises === 'function') renderWorkoutExercises();
  var req = ed.req;
  Promise.resolve().then(function () {
    return api.prepareEdit({ planRunId: planRunRefEdit.ctx.planRunId, stateKind: ed.row.stateKind, stateId: ed.row.stateId,
      ruleOrSeriesId: ed.row.ruleOrSeriesId, newValue: newValue, expectedBefore: ed.read.expectedBefore }, extra);
  }).then(function (prepared) {
    if (prepared && prepared.unchanged) {
      if (planRunRefEditCurrent(ed) && ed.req === req) { ed.phase = 'unchanged'; planRunRefEditRender(); }
      return null;
    }
    if (prepared.ownerUid !== ed.owner) throw new Error('ownerChanged');
    if (typeof planRunAttemptsRefreshHold === 'function') planRunAttemptsRefreshHold();
    planRunRefEdit.attempts[prKey(ed.row)] = prepared;
    ed.attempt = prepared;
    return api.send(prepared).then(function (res) { return planRunRefEditOnResult(ed, req, res); });
  }).catch(function (e) {
    if (!planRunRefEditCurrent(ed) || ed.req !== req) return;
    if (e && e.code === 'unresolvedAttemptExists' && e.attempt) {
      ed.attempt = e.attempt;
      if (e.attempt.phase === 'integrityConflict') { ed.phase = 'review'; ed.message = 'An earlier change to this value needs review (Settings → Pending saves), so no new change can be saved. Nothing was changed.'; }
      else { ed.phase = 'unconfirmed'; ed.message = 'An earlier change to this value is still unconfirmed. Resolve it first.'; }
    } else {
      ed.phase = 'ready';
      ed.message = 'This change couldn’t be prepared on this device, so nothing was sent. Nothing was changed.';
    }
    planRunRefEditRender();
  }).then(function () {
    if (typeof planRunAttemptsRefreshHold === 'function') planRunAttemptsRefreshHold();
    planRunRefEditLoadAttempts();
  });
}
// Check Status / Retry (same id, same package) / Stop.
function planRunRefEditAttemptAction(kind) {
  var ed = planRunRefEdit.editor, api = prApi();
  if (!ed || !ed.attempt || !api || !planRunRefEditCurrent(ed)) return;
  var req = ed.req, a = ed.attempt;
  ed.phase = kind === 'retry' ? 'saving' : 'busy'; ed.message = null;
  planRunRefEditRender();
  var p = kind === 'check' ? api.checkStatus(a) : kind === 'retry' ? api.retry(a) : api.stop(a);
  Promise.resolve(p).then(function (res) { return planRunRefEditOnResult(ed, req, res); }, function () {
    if (planRunRefEditCurrent(ed) && ed.req === req) { ed.phase = 'unconfirmed'; ed.message = 'That didn’t complete. Nothing is known yet; try again.'; planRunRefEditRender(); }
  }).then(function () {
    if (typeof planRunAttemptsRefreshHold === 'function') planRunAttemptsRefreshHold();
    planRunRefEditLoadAttempts();
  });
}
// One attempt result. A confirmed save refills the row; anything that isn't a
// confirmed commit or a confirmed fence stays unconfirmed (never "Not saved").
function planRunRefEditOnResult(ed, req, a) {
  if (!a) return;
  if (a.operationId && a.pkg) planRunRefEdit.attempts[a.pkg.stateKind + '_' + a.pkg.stateId] = a;
  if (a.phase === 'committed' && a.pkg) {
    var still = planRunRefEditCurrent(ed) && ed.req === req;
    planRunRefEditAfterCommit(a, still ? ed : null);
    return;
  }
  if (!planRunRefEditCurrent(ed) || ed.req !== req) { if (typeof renderWorkoutExercises === 'function' && currentWorkout) renderWorkoutExercises(); return; }
  ed.attempt = a.operationId ? a : ed.attempt;
  if (a.phase === 'notCommitted') {
    ed.attempt = null;
    if (a.reason === 'conflict') { ed.phase = 'conflict'; ed.message = 'Not saved: this value was changed somewhere else while you were editing. Nothing was changed. Read the current value and try again.'; }
    else if (a.reason === 'notEligible' || a.reason === 'runNotActive') { ed.phase = 'notSaved'; ed.message = 'Not saved: this Program Run can’t take this change now (it may have ended). Nothing was changed.'; }
    else { ed.phase = 'notSaved'; ed.message = 'Not saved' + (a.reason === 'userStopped' ? ' (stopped)' : '') + '. Nothing was changed.'; }
  } else if (a.phase === 'integrityConflict') {
    ed.phase = 'review'; ed.message = 'This change couldn’t be confirmed because its saved record doesn’t match, so it needs review (Settings → Pending saves). Nothing is changed automatically, and Finish waits.';
  } else if (a.phase === 'blocked') {
    ed.phase = ed.attempt && ed.attempt.phase === 'integrityConflict' ? 'review' : ed.attempt && PLAN_RUN_REF_UNRESOLVED.indexOf(ed.attempt.phase) !== -1 ? 'unconfirmed' : 'ready';
    ed.message = 'This device’s storage isn’t available, so nothing was sent.';
  } else {
    ed.phase = 'unconfirmed';
  }
  planRunRefEditRender();
  if (typeof renderWorkoutExercises === 'function') renderWorkoutExercises();
}

// ---- After a confirmed save: the row's value and its sets ---------------------------
// `a`: the committed attempt record (its own extra fields say which workout
// and row it was for). `ed`: the editor, if it is still the one on screen.
// Applied only to the SAME owner, workout and row, re-checked here. The set
// refill is idempotent; the Keep / Replace question is asked once.
function planRunRefEditAfterCommit(a, ed) {
  var uid = prUid();
  if (!a || !a.pkg || a.ownerUid !== uid) return;
  var c = planRunRefEdit.ctx;
  var mine = !!currentWorkout && a.workoutId === currentWorkout.id && !!c && c.workoutId === currentWorkout.id && c.ownerUid === uid;
  var row = mine ? c.rows[a.planAssignmentId] : null;
  if (row && (row.stateKind !== a.pkg.stateKind || row.stateId !== a.pkg.stateId)) row = null;
  // CORRECTION 1 (F1): no display context -- the row comes from the attempt's
  // own durable facts (its workout, assignment and reference), re-checked
  // against the open workout below.
  var synthetic = false;
  if (!row && !!currentWorkout && a.workoutId === currentWorkout.id && !c && a.refillContext && a.planAssignmentId) {
    row = { planAssignmentId: a.planAssignmentId, exerciseId: a.refillContext.exerciseId, stateKind: a.pkg.stateKind, stateId: a.pkg.stateId,
      valueKind: a.refillContext.valueKind, adjustmentType: a.refillContext.adjustmentType, synthetic: true };
    synthetic = true;
  }
  var nv = prVal(a.pkg.newValue);
  if (ed) { planRunRefEdit.editor = null; var m = document.getElementById('modal-planrun-ref-edit'); if (m) { m.classList.remove('open'); m.innerHTML = ''; } }
  if (!row) { if (typeof renderWorkoutExercises === 'function' && currentWorkout) renderWorkoutExercises(); return; }
  if (planRunRefEditRunning(a)) return;
  row.current = nv;
  if (!synthetic) planRunRefEditSaveCtx();
  var plan = planRunRefEditRefillPlan(a, row);
  if (plan.apply.length) {
    plan.apply.forEach(function (x) { Object.assign(currentWorkout.exercises[plan.idx].sets[x.si], x.patch); });
    if (typeof awDraftSaveNow === 'function') awDraftSaveNow();
  }
  if (typeof renderWorkoutExercises === 'function') renderWorkoutExercises();
  if (ed) showToast(prNoun(row.valueKind) + ' saved (' + prFmt(nv) + ')' + (plan.note ? '. ' + plan.note : ''), plan.note ? '' : 'success');
  if (plan.ask.length) {
    planRunRefEditMark(a, 'awaitingChoice');
    planRunRefEditAskKeepReplace(a, row, plan);
  } else {
    planRunRefEdit.refillHandled[a.operationId] = true;
    planRunRefEditMark(a, 'done');
  }
}
function planRunRefEditRunning(a) {
  if (planRunRefEdit.refillHandled[a.operationId]) return true;
  return !!(planRunRefEdit.refill && planRunRefEdit.refill.operationId === a.operationId);
}
function planRunRefEditMark(a, refillState) {
  var api = prApi(); if (!api) return Promise.resolve();
  return Promise.resolve().then(function () { return api.recordPhase(a, { refillState: refillState }); }).then(function (r) {
    if (r && r.pkg) planRunRefEdit.attempts[r.pkg.stateKind + '_' + r.pkg.stateId] = r;
  }, function () { /* the refill is idempotent; a missed mark only repeats it on Resume */ });
}
// Which of the row's sets change (spec 5.2 "After committed, refill"):
//   completed                      -> never changed
//   Blank prescription (no load)   -> never filled
//   written weight in PLAN         -> kept as written
//   untouched (still auto-filled from the reference, or empty) -> refilled
//   typed by hand (or a workout-only starting load) and different -> Keep / Replace
// The new loads come from the canonical resolution (planRunLoggerRunSets),
// so %TM rounding, units and accepted reductions agree with the logger.
function planRunRefEditRefillPlan(a, row) {
  var out = { idx: -1, apply: [], ask: [], note: null };
  var idx = planRunRefEditRowIndex(row.planAssignmentId, row);
  if (idx === -1) return out;
  out.idx = idx;
  var nv = a.pkg.newValue, rc = a.refillContext || {};
  var wu = prWorkoutUnit();
  if (nv.unit !== wu || nv.unit !== prAppUnit()) { out.note = 'This workout is in ' + wu + ', so the value in ' + nv.unit + ' doesn’t fill its sets.'; return out; }
  var ex = currentWorkout.exercises[idx];
  var v = { valueKind: row.valueKind, currentValue: { kind: nv.kind, amount: nv.amount, unit: nv.unit },
    temporaryAdjustments: rc.temporaryAdjustments || [], loadAdjustments: rc.loadAdjustments || [] };
  var rule = { adjustmentType: row.adjustmentType };
  ex.sets.forEach(function (s, si) {
    if (!s || s.isSupplemental || !s.planSetId || s.completed) return;
    var p = s.targetData || null;
    if (!p || !p.loadType) return;                                   // Blank
    if (p.loadType === 'fixed' && p.weight !== undefined && p.weight !== null && p.weight !== '') return; // written in PLAN
    var res = planRunLoggerRunSets([{ prescribed: p, planSetId: s.planSetId }], ex.exerciseId, rule, v)[0];
    if (!res || res.weight === '') return;                           // not filled by this reference (e.g. %1RM)
    var patch = { weight: res.weight, autoFilled: true, autoType: res.autoType || null };
    if (res.failureAdjusted) patch.failureAdjusted = true; else if (s.failureAdjusted) patch.failureAdjusted = false;
    if (String(s.weight) === String(res.weight) && s.autoFilled) return;
    var empty = s.weight === '' || s.weight === null || s.weight === undefined;
    var typedHere = !!(planRunRefEdit.ctx && planRunRefEdit.ctx.typed && s.setId && planRunRefEdit.ctx.typed[s.setId]);
    // Untouched: still auto-filled from the reference, or empty and never
    // filled or typed in (no autoType, not typed here). An emptied field that
    // was filled before (autoType kept) or typed in is a manual choice: ask.
    var untouched = (s.autoFilled === true && s.autoType !== 'startingLoad') || (empty && !s.autoFilled && !s.autoType && !typedHere);
    if (untouched) out.apply.push({ si: si, patch: patch });
    else if (String(empty ? '' : s.weight) !== String(res.weight)) out.ask.push({ si: si, patch: patch, typed: empty ? '' : String(s.weight) });
  });
  return out;
}
// Keep / Replace for sets typed by hand. Asked once per confirmed save; the
// answer is recorded on the attempt, so a reload never asks again after it.
function planRunRefEditAskKeepReplace(a, row, plan) {
  var q = { operationId: a.operationId, a: a, row: row, owner: prUid(), gen: prGen(), workoutId: currentWorkout.id };
  planRunRefEdit.refill = q;
  var el = prModal('modal-planrun-ref-refill');
  var unit = a.pkg.newValue.unit;
  var lines = plan.ask.map(function (x) { return '<li data-testid="planrun-ref-refill-set">Set ' + (x.si + 1) + ': ' + (x.typed === '' ? 'empty (you cleared it)' : prEsc(x.typed + ' ' + unit)) + ' → ' + prEsc(x.patch.weight + ' ' + unit) + '</li>'; }).join('');
  el.innerHTML = '<div class="modal" data-testid="planrun-ref-refill"><div class="modal-header"><div class="modal-title">Update your typed loads?</div></div>' +
    '<p>Your new ' + prEsc(prNoun(row.valueKind)) + ' (' + prEsc(prFmt(a.pkg.newValue)) + ') gives different loads for sets you typed or cleared yourself:</p><ul>' + lines + '</ul>' +
    '<p class="prr-muted">Completed sets are never changed.</p>' +
    '<div class="prr-actions"><button class="btn btn-secondary" data-testid="planrun-ref-keep" onclick="planRunRefEditKeepReplace(false)">Keep mine</button>' +
    '<button class="btn btn-primary" data-testid="planrun-ref-replace" onclick="planRunRefEditKeepReplace(true)">Replace</button></div></div>';
  openModal('modal-planrun-ref-refill');
}
function planRunRefEditKeepReplace(replace) {
  var q = planRunRefEdit.refill;
  var el = document.getElementById('modal-planrun-ref-refill');
  if (el) { el.classList.remove('open'); el.innerHTML = ''; }
  planRunRefEdit.refill = null;
  if (!q) return;
  planRunRefEdit.refillHandled[q.operationId] = true;
  if (prUid() !== q.owner || prGen() !== q.gen || !currentWorkout || currentWorkout.id !== q.workoutId) return;
  if (replace) {
    // Recomputed now: a set completed or retyped meanwhile is re-checked.
    var plan = planRunRefEditRefillPlan(q.a, q.row);
    plan.apply.concat(plan.ask).forEach(function (x) { Object.assign(currentWorkout.exercises[plan.idx].sets[x.si], x.patch); });
    if (typeof awDraftSaveNow === 'function') awDraftSaveNow();
    if (typeof renderWorkoutExercises === 'function') renderWorkoutExercises();
  }
  planRunRefEditMark(q.a, 'done');
}

// ---- Outdated recommendations (spec 5.3) --------------------------------------------
// A pending recommendation worked out from a value that is no longer the
// reference's value is Outdated: it can only be dismissed (declined).
function planRunRefEditDecisionOutdated(decision, state) {
  if (!decision || decision.status !== 'pending' || !decision.valueAtEvaluation || !state || !state.currentValue) return false;
  return !prSameVal(prVal(decision.valueAtEvaluation), prVal(state.currentValue));
}
