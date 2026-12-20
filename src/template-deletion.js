// =====================================================================================
// PROGRAM TEMPLATE PERMANENT DELETION -- Template Lifecycle, Phase 2
// -------------------------------------------------------------------------------------
// Only an ARCHIVED, committed canonical Template that no Program Run has ever used and
// that no other Template depends on (duplication provenance) can be deleted, after an
// explicit confirmation. Deletion cannot be undone.
//
// TWO STEPS
//  1. DELETE (one transaction, all or nothing): creates the deletion record
//       planTemplateDeletions/{templateId}
//         { ownerUid, templateId, operationId, deletedAt, archiveStateNumber,
//           headRevisionId, headSequence, purgeState: 'pending', purgedAt: null }
//     and removes the Template's head (planTemplates/{id}) and its library summary.
//     From this moment the Template is gone everywhere: it can't be listed, opened,
//     edited, started, unarchived, or have its id used again (the Rules refuse a new
//     head with this id, a new Run for it, and any archive change for it).
//     Checked in the transaction (and by the Rules) against the stored records:
//       - the head exists, is this account's active canonical Template, and matches
//         the revision position recorded in the deletion record;
//       - its archive state is ARCHIVED and is exactly the state the screen showed;
//       - its Run slot (planProgramRunActiveSlot, created by every Start and never
//         removed) does not exist: no Run has ever been started from it;
//       - it has not been deleted already.
//  2. CLEAN-UP (resumable, idempotent): removes the Template's remaining stored records
//     -- every revision, manifest and chunk, commit gateway and operation record, and
//     its archive events/state -- in batches. Each removal is allowed by the Rules only
//     for records that belong to a Template with a deletion record. When everything is
//     gone the record is marked purgeState 'complete'. If clean-up is interrupted it
//     resumes (this session, or the next one) from whatever is left.
//
// WHAT IS KEPT: only the deletion record (the id, when, the last revision position and
// the archive state it was deleted from), so the identity is never reused and the
// succession stays identifiable. Runs, workouts, decisions and every other Template are
// never touched (an eligible Template has no Runs; the Rules allow no other removal).
//
// ELIGIBILITY beyond the transaction (read from the server just before deleting; any
// failure to read means "can't be checked" and nothing is deleted):
//   - no Program Run, workout or workout version names it (also catches any Run without
//     a slot);
//   - no Template-level progression state names it;
//   - no record of ANOTHER Template carries duplicatedFromSubjectId naming any record
//     in this Template's history.
// =====================================================================================
var TD_OP_KEY = 'ironlog.templateDeleteOp:';
var TD_TEMPLATE_COLLECTIONS = [
  'planTemplateRevisions', 'planGraphManifests', 'planGraphManifestChunks',
  'planAssignmentRevisions', 'planScheduleOpportunityRevisions', 'planPrescriptionRevisions',
  'planSetGroupRevisions', 'planRuleRevisions', 'planImplementationRelationshipRevisions',
  'planAssignments', 'planScheduleOpportunities', 'planPrescriptions', 'planSetGroups',
  'planRules', 'planImplementationRelationships'
];
// Records that name their Template only through the commit that created them.
var TD_GATEWAY_COLLECTIONS = ['planSetRevisions', 'planSets'];
// Removed last (the gateway is how a set record proves which Template it belongs to).
var TD_COMMIT_COLLECTIONS = ['canonicalOperations', 'planCommitGateways'];
var TD_LINEAGE_COLLECTIONS = TD_TEMPLATE_COLLECTIONS.concat(TD_GATEWAY_COLLECTIONS);
var TD_BATCH = 400;
var TD_BATCH_GATEWAYS = 10;   // the Rules' lookup limit is 20 per request (tested: 19 allowed, 20 refused)

var tdStore = { session: null, deleted: {}, ready: false, unavailable: false, confirmed: false };
var tdBusy = false;
var tdPurging = {};
var tdEligibility = {};   // templateId -> { status: 'checking'|'eligible'|'blocked'|'unknown', reasons, expectedState, at }

function tdResetStore() { tdStore = { session: null, deleted: {}, ready: false, unavailable: false, confirmed: false }; tdPurging = {}; tdEligibility = {}; }
function tdUid() { return (typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || null; }
function tdEsc(t) { return (typeof escapeHtml === 'function') ? escapeHtml(String(t == null ? '' : t)) : String(t); }
function tdUser() { return fsDb.collection('users').doc(tdUid()); }
function tdIsDeleted(id) { return !!(id && tdStore.deleted[id]); }
function tdConfirmed() { return tdStore.ready && !tdStore.unavailable && tdStore.confirmed; }
function tdNewOperationId() { return 'tdop_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10); }
function tdRecordValid(d, id) { return !!d && d.templateId === id && typeof d.operationId === 'string' && (d.purgeState === 'pending' || d.purgeState === 'complete'); }

function tdAttachListeners(mySession, onChange) {
  tdResetStore();
  tdStore.session = mySession;
  if (typeof COL_TEMPLATE_DELETIONS === 'undefined' || !COL_TEMPLATE_DELETIONS) { tdStore.unavailable = true; tdStore.ready = true; return []; }
  var u = COL_TEMPLATE_DELETIONS.onSnapshot({ includeMetadataChanges: true }, function (snap) {
    if (tdStore.session !== mySession) return;
    var changed = false;
    snap.docs.forEach(function (d) {
      var r = d.data();
      if (!tdRecordValid(r, d.id)) return;
      var cur = tdStore.deleted[d.id];
      // A deletion is permanent: once known it is never forgotten; only its
      // clean-up state can move forward (pending -> complete).
      if (!cur || (cur.purgeState === 'pending' && r.purgeState === 'complete')) { tdStore.deleted[d.id] = r; changed = true; }
    });
    var confirmed = !(snap.metadata && snap.metadata.fromCache);
    if (confirmed !== tdStore.confirmed || tdStore.unavailable || !tdStore.ready) changed = true;
    tdStore.confirmed = confirmed; tdStore.ready = true; tdStore.unavailable = false;
    if (changed && onChange) onChange();
    // Resume any clean-up left unfinished (from this or another session).
    if (confirmed) Object.keys(tdStore.deleted).forEach(function (id) { if (tdStore.deleted[id].purgeState === 'pending') tdPurge(id); });
  }, function (err) {
    if (tdStore.session !== mySession) return;
    console.warn('[IRON LOG template deletion] deletion listener unavailable -- deleting disabled.', err && err.code);
    tdStore.unavailable = true; tdStore.ready = true; tdStore.confirmed = false;
    if (onChange) onChange();
  });
  return [u];
}

// ---- remembered attempt (as for archive): "Try again" re-sends the same one -------------
function tdOpKey(uid, tid) { return TD_OP_KEY + uid + ':' + tid; }
function tdOpRead(uid, tid) { try { var o = JSON.parse(localStorage.getItem(tdOpKey(uid, tid)) || 'null'); return o && typeof o.operationId === 'string' ? o : null; } catch (e) { return null; } }
function tdOpWrite(uid, tid, o) { try { localStorage.setItem(tdOpKey(uid, tid), JSON.stringify(o)); } catch (e) {} }
function tdOpClear(uid, tid) { try { localStorage.removeItem(tdOpKey(uid, tid)); } catch (e) {} }

function tdSlotId(uid, tid) {
  if (typeof planRunBuildActiveSlotId !== 'function') return null;
  try { return planRunBuildActiveSlotId(uid, tid) || null; } catch (e) { return null; }
}
async function tdServerGet(ref) { return ref.get({ source: 'server' }); }
async function tdServerQuery(q) { return q.get({ source: 'server' }); }
function tdChunks(list, n) { var out = []; for (var i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; }

// ---- eligibility (read from the server; any failure = can't be checked) -----------------
// Returns { status: 'eligible'|'blocked'|'unknown', reasons: [{code, text}], expectedState }.
//   - It stops as soon as one blocker is confirmed: no further queries are started.
//   - A confirmed blocker is kept even if another check (already running) then fails.
//   - 'eligible' only when EVERY check completed and found nothing; any failure with no
//     confirmed blocker is 'unknown' (never eligible).
//   - Independent queries run side by side, at most TD_QUERY_CONCURRENCY at a time.
var TD_QUERY_CONCURRENCY = 8;
var TD_REASON = {
  deleted: 'It has already been permanently deleted.',
  notTemplate: 'It couldn’t be confirmed as a saved Template of this account.',
  notArchived: 'It isn’t archived. Only archived Templates can be deleted.',
  usedByRun: 'A Program Run was started from it. Templates that any Run has used (active, ended or completed) are kept so that Run history stays complete.',
  usedByWorkout: 'A logged workout refers to it.',
  progressionState: 'Saved progression values refer to it.',
  duplicationDependency: 'Another Template was created from parts of this one and still refers to it.',
  duplicationUnknownOwner: 'A copied record refers to this Template and its owner couldn’t be identified.'
};
// Runs task functions with at most `limit` in flight. Each task gets the shared state and
// may set state.blocker. Stops starting tasks once a blocker is confirmed or a task fails;
// waits for the ones already running. Resolves (never rejects).
function tdPool(tasks, limit, state) {
  var next = 0;
  return new Promise(function (resolve) {
    var running = 0;
    // Each task is started in its own call, so it runs its own query.
    function start(task) {
      Promise.resolve().then(function () { return task(state); })
        .catch(function (e) { state.failed = state.failed || e || true; })
        .then(function () { running--; pump(); });
    }
    function pump() {
      if (running === 0 && (next >= tasks.length || state.blocker || state.failed)) { resolve(); return; }
      while (running < limit && next < tasks.length && !state.blocker && !state.failed) {
        running++;
        start(tasks[next++]);
      }
    }
    pump();
  });
}
async function tdCheckEligibility(tid) {
  var uid = tdUid();
  var state = { blocker: null, failed: null };
  function block(code) { if (!state.blocker) state.blocker = { code: code === 'duplicationUnknownOwner' ? 'duplicationDependency' : code, text: TD_REASON[code] }; }
  function blocked(extra) { return Object.assign({ status: 'blocked', reasons: [state.blocker] }, extra || {}); }
  function unknown(e) { return { status: 'unknown', reasons: [{ code: 'unknown', text: 'The app couldn’t check with the server whether it can be deleted (check your connection).' }], error: e && e.code }; }
  var ad = null;
  try {
    var user = tdUser();
    // Stage 1 (in order; each is a definitive gate).
    if ((await tdServerGet(user.collection('planTemplateDeletions').doc(tid))).exists) { block('deleted'); return blocked(); }
    var head = await tdServerGet(user.collection('planTemplates').doc(tid));
    var hd = head.exists ? head.data() : null;
    if (!hd || hd.ownerUid !== uid || hd.templateId !== tid || hd.recordType !== 'planTemplateSubject' || hd.lifecycleState !== 'active') { block('notTemplate'); return blocked(); }
    var ah = await tdServerGet(user.collection('planTemplateArchiveHeads').doc(tid));
    ad = ah.exists ? ah.data() : null;
    if (!ad || ad.archived !== true) { block('notArchived'); return blocked({ expectedState: ad ? ad.stateNumber : 0 }); }
    var slotId = tdSlotId(uid, tid);
    if (!slotId) return unknown();
  } catch (e) { return state.blocker ? blocked() : unknown(e); }
  var expectedState = ad.stateNumber;

  // Stage 2: every direct reference, side by side.
  var q1 = function (col) { return function (st) { return tdServerQuery(user.collection(col).where('planTemplateId', '==', tid).limit(1)); }; };
  await tdPool([
    async function () { if ((await tdServerGet(user.collection('planProgramRunActiveSlot').doc(slotId))).exists) block('usedByRun'); },
    async function () { if (!(await q1('planProgramRuns')()).empty) block('usedByRun'); },
    async function () { if (!(await q1('workouts')()).empty) block('usedByWorkout'); },
    async function () { if (!(await q1('workoutRevisions')()).empty) block('usedByWorkout'); },
    async function () { if (!(await q1('planProgressionState')()).empty) block('progressionState'); }
  ], TD_QUERY_CONCURRENCY, state);
  if (state.blocker) return blocked({ expectedState: expectedState });
  if (state.failed) return unknown(state.failed);

  // Stage 3: duplication provenance. Every record in this Template's history (its manifest
  // chunks list them all, and its own records name them), then any record of ANOTHER
  // Template copied from one of them.
  var ids = {}; ids[tid] = true;
  var gather = [async function () {
    (await tdServerQuery(user.collection('planGraphManifestChunks').where('templateId', '==', tid))).docs.forEach(function (c) {
      (c.data().entries || []).forEach(function (e) { if (e && typeof e.subjectId === 'string') ids[e.subjectId] = true; });
    });
  }].concat(TD_TEMPLATE_COLLECTIONS.filter(function (col) { return col !== 'planGraphManifestChunks'; }).map(function (col) {   // chunks: read just above
    return async function () { (await tdServerQuery(user.collection(col).where('templateId', '==', tid))).docs.forEach(function (d) { var x = d.data(); if (typeof x.subjectId === 'string') ids[x.subjectId] = true; }); };
  }));
  await tdPool(gather, TD_QUERY_CONCURRENCY, state);
  if (state.failed) return unknown(state.failed);

  var gatewayTemplate = {};
  async function ownerTemplateOf(x) {
    if (typeof x.templateId === 'string') return x.templateId;
    if (typeof x.gatewayId !== 'string') return null;
    if (!(x.gatewayId in gatewayTemplate)) gatewayTemplate[x.gatewayId] = tdServerGet(user.collection('planCommitGateways').doc(x.gatewayId)).then(function (g) { return g.exists ? (g.data().templateId || null) : null; });
    return gatewayTemplate[x.gatewayId];
  }
  var parts = tdChunks(Object.keys(ids).sort(), 30);
  var lineage = [];
  TD_LINEAGE_COLLECTIONS.forEach(function (col) {
    parts.forEach(function (part) {
      lineage.push(async function (st) {
        var hits = await tdServerQuery(user.collection(col).where('duplicatedFromSubjectId', 'in', part));
        for (var hi = 0; hi < hits.docs.length && !st.blocker; hi++) {
          var owner = await ownerTemplateOf(hits.docs[hi].data());
          if (owner === tid) continue;                       // copied within this same Template
          if (owner && tdIsDeleted(owner)) continue;          // a deleted Template (being cleaned up)
          block(owner ? 'duplicationDependency' : 'duplicationUnknownOwner');
        }
      });
    });
  });
  await tdPool(lineage, TD_QUERY_CONCURRENCY, state);
  if (state.blocker) return blocked({ expectedState: expectedState });
  if (state.failed) return unknown(state.failed);
  return { status: 'eligible', reasons: [], expectedState: expectedState };
}
// Runs a fresh check for a Profile (results are only ever used for what is shown;
// the deletion itself checks again).
function tdRefreshEligibility(tid) {
  if (!tid) return;
  var mine = { status: 'checking', reasons: [], at: Date.now() };
  tdEligibility[tid] = mine;
  tdRefreshViews();
  tdCheckEligibility(tid).then(function (r) {
    if (tdEligibility[tid] !== mine) return;
    tdEligibility[tid] = Object.assign({ at: Date.now() }, r);
    tdRefreshViews();
  });
}

// ---- step 1: the deletion transaction ---------------------------------------------------
async function tdCommit(uid, tid, operationId, expectedState) {
  var user = fsDb.collection('users').doc(uid);
  var recRef = user.collection('planTemplateDeletions').doc(tid);
  var headRef = user.collection('planTemplates').doc(tid);
  var sumRef = user.collection('planTemplateSummaries').doc(tid);
  var archRef = user.collection('planTemplateArchiveHeads').doc(tid);
  var slotId = tdSlotId(uid, tid);
  if (!slotId) return { outcome: 'unknown' };
  var slotRef = user.collection('planProgramRunActiveSlot').doc(slotId);
  return fsDb.runTransaction(async function (tx) {
    var rec = await tx.get(recRef);
    if (rec.exists) return rec.data().operationId === operationId ? { outcome: 'alreadyDeleted' } : { outcome: 'deletedElsewhere' };
    var h = await tx.get(headRef);
    var hd = h.exists ? h.data() : null;
    if (!hd || hd.ownerUid !== uid || hd.templateId !== tid || hd.recordType !== 'planTemplateSubject' || hd.lifecycleState !== 'active') return { outcome: 'refused' };
    var a = await tx.get(archRef);
    var ad = a.exists ? a.data() : null;
    if (!ad || ad.archived !== true) return { outcome: 'notArchived', current: ad };
    if (ad.stateNumber !== expectedState) return { outcome: 'changed', current: ad };
    var s = await tx.get(slotRef);
    if (s.exists) return { outcome: 'usedByRun' };
    await tx.get(sumRef);
    tx.set(recRef, {
      ownerUid: uid, templateId: tid, operationId: operationId,
      deletedAt: firebase.firestore.FieldValue.serverTimestamp(),
      archiveStateNumber: ad.stateNumber, headRevisionId: hd.headRevisionId, headSequence: hd.headSequence,
      purgeState: 'pending', purgedAt: null
    });
    tx.delete(headRef);
    tx.delete(sumRef);
    return { outcome: 'deleted' };
  });
}

// ---- step 2: clean-up ---------------------------------------------------------------------
// Groups set records into batches of at most TD_BATCH records and TD_BATCH_GATEWAYS gateways.
function tdGatewayBatches(items) {
  items = items.slice().sort(function (x, y) { return x.gw < y.gw ? -1 : x.gw > y.gw ? 1 : 0; });
  var out = [], cur = [], gws = {}, n = 0;
  items.forEach(function (it) {
    if (cur.length >= TD_BATCH || (!gws[it.gw] && n >= TD_BATCH_GATEWAYS)) { out.push(cur); cur = []; gws = {}; n = 0; }
    if (!gws[it.gw]) { gws[it.gw] = true; n++; }
    cur.push(it.ref);
  });
  if (cur.length) out.push(cur);
  return out;
}

async function tdPurge(tid) {
  var uid = tdUid();
  if (!uid || tdPurging[tid]) return tdPurging[tid];
  var run = (async function () {
    try {
      var user = tdUser();
      var commitDocs = [], first = [], seen = {};
      function add(list, ref) { if (!seen[ref.path]) { seen[ref.path] = true; list.push(ref); } }
      var gateways = await tdServerQuery(user.collection('planCommitGateways').where('templateId', '==', tid));
      var gatewayIds = gateways.docs.map(function (d) { return d.id; });
      for (var i = 0; i < TD_TEMPLATE_COLLECTIONS.length; i++) {
        (await tdServerQuery(user.collection(TD_TEMPLATE_COLLECTIONS[i]).where('templateId', '==', tid))).docs.forEach(function (d) { add(first, d.ref); });
      }
      // Set records prove their Template through their gateway: the Rules look up each
      // different gateway in a batch, and a request may make at most 20 lookups. So these
      // go in their own batches, each touching at most TD_BATCH_GATEWAYS gateways.
      var setDocs = [];
      for (var j = 0; j < TD_GATEWAY_COLLECTIONS.length; j++) {
        var parts = tdChunks(gatewayIds, 30);
        for (var p = 0; p < parts.length; p++) (await tdServerQuery(user.collection(TD_GATEWAY_COLLECTIONS[j]).where('gatewayId', 'in', parts[p]))).docs.forEach(function (d) { if (!seen[d.ref.path]) { seen[d.ref.path] = true; setDocs.push({ ref: d.ref, gw: d.data().gatewayId }); } });
      }
      (await tdServerQuery(user.collection('planTemplateArchiveEvents').where('templateId', '==', tid))).docs.forEach(function (d) { add(first, d.ref); });
      add(first, user.collection('planTemplateArchiveHeads').doc(tid));
      add(first, user.collection('planTemplateSummaries').doc(tid));
      for (var k = 0; k < TD_COMMIT_COLLECTIONS.length; k++) {
        (await tdServerQuery(user.collection(TD_COMMIT_COLLECTIONS[k]).where('templateId', '==', tid))).docs.forEach(function (d) { add(commitDocs, d.ref); });
      }
      // Records first (a set record proves its Template through its gateway), then
      // the commit records.
      var phases = [tdChunks(first, TD_BATCH), tdGatewayBatches(setDocs), tdChunks(commitDocs, TD_BATCH)];
      for (var ph = 0; ph < phases.length; ph++) {
        var batches = phases[ph];
        for (var b = 0; b < batches.length; b++) {
          var wb = fsDb.batch();
          batches[b].forEach(function (ref) { wb.delete(ref); });
          await wb.commit();
        }
      }
      var recRef = user.collection('planTemplateDeletions').doc(tid);
      await fsDb.runTransaction(async function (tx) {
        var rec = await tx.get(recRef);
        if (rec.exists && rec.data().purgeState === 'pending') tx.update(recRef, { purgeState: 'complete', purgedAt: firebase.firestore.FieldValue.serverTimestamp() });
      });
      return { outcome: 'complete', removed: first.length + commitDocs.length };
    } catch (e) {
      // Left pending; resumed next time the deletion records are read.
      console.warn('[IRON LOG template deletion] clean-up interrupted for ' + tid + ' -- will resume.', e && e.code);
      return { outcome: 'interrupted', code: e && e.code };
    } finally {
      delete tdPurging[tid];
    }
  })();
  tdPurging[tid] = run;
  return run;
}

// ---- UI flow ----------------------------------------------------------------------------
function tdStartDelete(tid, name) {
  if (tdBusy || !tid) return;
  var el = tdEligibility[tid];
  if (!tdConfirmed() || !(typeof taAvailable === 'function' && taAvailable())) {
    wcExplain('Deleting unavailable', '<p data-testid="td-unconfirmed">The app couldn’t confirm with the server which Templates are archived or deleted (check your connection), so it can’t delete one right now. Nothing was changed.</p>');
    return;
  }
  if (!el || el.status !== 'eligible') { tdRefreshEligibility(tid); return; }
  var nm = name ? '“' + tdEsc(name) + '”' : 'this Program Template';
  wcExplain('Delete permanently?',
    '<p data-testid="td-confirm-intro">' + nm + ' and its whole revision history will be <b>permanently deleted</b>.</p>' +
    '<p data-testid="td-confirm-final"><b>This can’t be undone.</b> It can’t be restored, edited or used to start a Run afterwards. No Run, workout or other Template is affected.</p>', [
      { label: 'Delete permanently', cls: 'btn-danger', testid: 'td-confirm-delete-btn', action: function () { tdRun(tid, null, name); } },
      { label: 'Cancel', cls: 'btn-ghost', testid: 'td-cancel-btn', action: function () {} }
    ]);
}

async function tdRun(tid, retry, name) {
  var uid = tdUid(); if (!uid || tdBusy) return;
  if (!tdConfirmed() || !(typeof taAvailable === 'function' && taAvailable())) {
    wcExplain('Not deleted', '<p data-testid="td-unconfirmed">The app couldn’t confirm with the server which Templates are archived or deleted (check your connection), so nothing was sent.</p>', [
      { label: 'Try again', cls: 'btn-primary', testid: 'td-retry-btn', action: function () { tdRun(tid, retry, name); } },
      { label: 'Close', cls: 'btn-ghost', testid: 'td-close-btn', action: function () {} }
    ]);
    return;
  }
  tdBusy = true; tdRefreshViews();
  var res, expected, op;
  try {
    if (retry) { expected = retry.expectedState; op = retry.operationId; }
    else {
      // Rechecked from the server right before every deletion (the Profile's
      // check may be out of date).
      var el = await tdCheckEligibility(tid);
      tdEligibility[tid] = Object.assign({ at: Date.now() }, el);
      if (el.status !== 'eligible') { tdBusy = false; tdRefreshViews(); tdExplainNotEligible(el); return; }
      expected = el.expectedState;
      var mem = tdOpRead(uid, tid);
      op = (mem && mem.expectedState === expected) ? mem.operationId : tdNewOperationId();
    }
    tdOpWrite(uid, tid, { operationId: op, expectedState: expected });
    res = await tdCommit(uid, tid, op, expected);
  } catch (e) { res = { outcome: 'error', code: e && e.code }; }
  tdBusy = false;
  if (tdUid() !== uid) return;
  if (res.outcome === 'deleted' || res.outcome === 'alreadyDeleted') {
    tdOpClear(uid, tid);
    tdStore.deleted[tid] = tdStore.deleted[tid] || { templateId: tid, operationId: op, purgeState: 'pending' };
    delete tdEligibility[tid];
    tdAfterDeleted(tid);
    if (typeof showToast === 'function') showToast('Template permanently deleted.', 'success');
    tdPurge(tid);
    return;
  }
  tdRefreshViews();
  if (res.outcome === 'deletedElsewhere') { tdOpClear(uid, tid); tdStore.deleted[tid] = tdStore.deleted[tid] || { templateId: tid, purgeState: 'pending' }; tdAfterDeleted(tid); wcExplain('Already deleted', '<p data-testid="td-already">This Template was already permanently deleted on another device.</p>'); return; }
  if (res.outcome === 'notArchived') { tdOpClear(uid, tid); tdRefreshEligibility(tid); wcExplain('Not deleted', '<p data-testid="td-not-archived">This Template is no longer archived (it was unarchived on another device), so it can’t be deleted. Nothing was changed.</p>'); return; }
  if (res.outcome === 'changed') { tdOpClear(uid, tid); tdRefreshEligibility(tid); wcExplain('Not deleted', '<p data-testid="td-changed">This Template’s archive state changed on another device after it was checked. Nothing was changed. Check it again before deleting.</p>'); return; }
  if (res.outcome === 'usedByRun') { tdOpClear(uid, tid); tdRefreshEligibility(tid); wcExplain('Not deleted', '<p data-testid="td-used">A Program Run was started from this Template, so it is kept. Nothing was changed.</p>'); return; }
  if (res.outcome === 'refused') { tdOpClear(uid, tid); wcExplain('Not deleted', '<p data-testid="td-refused">This Template couldn’t be confirmed as a saved Template of this account. Nothing was changed.</p>'); return; }
  if (res.code === 'permission-denied') { tdOpClear(uid, tid); tdRefreshEligibility(tid); wcExplain('Not deleted', '<p data-testid="td-denied">The database refused the deletion. Nothing was changed.</p>'); return; }
  wcExplain('Not confirmed', '<p data-testid="td-not-confirmed">The app couldn’t confirm whether the Template was deleted (check your connection). “Try again” checks whether it was and never repeats it.</p>', [
    { label: 'Try again', cls: 'btn-primary', testid: 'td-retry-btn', action: function () { tdRun(tid, { operationId: op, expectedState: expected }, name); } },
    { label: 'Close', cls: 'btn-ghost', testid: 'td-close-btn', action: function () {} }
  ]);
}
function tdExplainNotEligible(el) {
  var items = (el.reasons || []).map(function (r) { return '<li data-testid="td-reason-' + r.code + '">' + tdEsc(r.text) + '</li>'; }).join('');
  wcExplain(el.status === 'unknown' ? 'Can’t check right now' : 'Can’t be deleted', '<p data-testid="td-not-eligible">This Template can’t be permanently deleted. Nothing was changed.</p><ul>' + items + '</ul>');
}
// After a deletion: a Profile of it goes back to Archived Templates.
function tdAfterDeleted(tid) {
  try {
    var st = (typeof planCanonicalLibraryState !== 'undefined') ? planCanonicalLibraryState : null;
    if (st) {
      st.items = st.items.filter(function (it) { return it.templateId !== tid; });
      if (st.profile && st.profile.templateId === tid) { st.view = 'archived'; st.profile = null; }
    }
  } catch (e) {}
  tdRefreshViews();
}
function tdRefreshViews() {
  try {
    if (typeof planCanonicalEditorState !== 'undefined' && planCanonicalEditorState) {
      var est = planCanonicalEditorState, tid = est.lastSavedTemplateId || null;
      var del = tid ? tdIsDeleted(tid) : false;
      if (!!est._tdDeletedShown !== del) { if (typeof planCanonicalEditorRender === 'function') planCanonicalEditorRender(); }
    } else if (typeof planCanonicalLibraryState !== 'undefined' && planCanonicalLibraryState && typeof planCanonicalLibraryRender === 'function') {
      var st = planCanonicalLibraryState;
      // Anything deleted leaves every list at once.
      if (st.items && st.items.some(function (it) { return tdIsDeleted(it.templateId); })) st.items = st.items.filter(function (it) { return !tdIsDeleted(it.templateId); });
      planCanonicalLibraryRender();
    }
  } catch (e) { console.warn('[IRON LOG template deletion] PLAN refresh failed', e); }
  try { if (typeof planRunStartOnArchiveChange === 'function') planRunStartOnArchiveChange(); }
  catch (e2) { console.warn('[IRON LOG template deletion] Start refresh failed', e2); }
}
