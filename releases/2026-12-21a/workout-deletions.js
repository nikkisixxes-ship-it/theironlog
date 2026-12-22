// =====================================================================================
// WORKOUT DELETION (reversible)
// -------------------------------------------------------------------------------------
// Deleting a completed workout MARKS it deleted; nothing is removed. The workout record
// (version 1) and every correction version stay exactly as they are, so a Program Run's
// records that name the workout (its Session, rule applications, decisions, Finish
// receipt) keep pointing at a real record, and Restore brings back the same workout
// (same id) showing its latest version.
//
// STORAGE (written only together, in ONE transaction):
//   workoutDeletionEvents/{workoutId}_d{n}  create-only; n = 1, 2, 3 ...
//       odd n = 'delete', even n = 'restore'
//       { ownerUid, workoutId, eventNumber, action, operationId, createdAt }
//   workoutDeletionHeads/{workoutId}        the current state
//       { ownerUid, workoutId, stateNumber: n, deleted: (n is odd), lastOperationId, updatedAt }
// A retry of the same attempt (same operationId) is recognised and never adds an event.
//
// READ MODEL: app-core keeps every workout record in appDb.workoutRecords and shows
// appDb.workouts = the records that are not deleted. HISTORY, Recent Workouts,
// statistics, PRs and exports all read appDb.workouts, so a deleted workout leaves all
// of them; Run-internal lookups read appDb.workoutRecords and are unchanged.
// =====================================================================================
var WD_OP_KEY = 'ironlog.workoutDeletionOp:';
// R1: `confirmed` — the state came from the server (not only the device cache).
var wdStore = { session: null, heads: {}, ready: false, unavailable: false, confirmed: false };
var wdBusy = false;

function wdResetStore() { wdStore = { session: null, heads: {}, ready: false, unavailable: false, confirmed: false }; }
// R1: a workout's state number only ever goes up and its state is never
// removed, so the highest known state is always the latest: a stale (cached
// or slower) report, or an old attempt's reply, never replaces a newer one.
function wdKnowState(wid, h) {
  var cur = wdStore.heads[wid];
  if (!cur || h.stateNumber > cur.stateNumber) { wdStore.heads[wid] = h; return true; }
  return false;
}
function wdAttachListeners(mySession, onFirstSettled, onChange) {
  wdResetStore();
  wdStore.session = mySession;
  var settled = false;
  function settle() { if (!settled) { settled = true; onFirstSettled(); } }
  if (typeof COL_WORKOUT_DELETION_HEADS === 'undefined' || !COL_WORKOUT_DELETION_HEADS) { wdStore.unavailable = true; wdStore.ready = true; settle(); return []; }
  // R1: metadata changes too, so a server confirmation that changes no data
  // (and a fall-back to the cache when the connection is lost) is seen.
  var u = COL_WORKOUT_DELETION_HEADS.onSnapshot({ includeMetadataChanges: true }, function (snap) {
    if (wdStore.session !== mySession) return;
    var changed = false;
    snap.docs.forEach(function (d) { var h = d.data(); if (wdHeadValid(h, d.id) && wdKnowState(d.id, h)) changed = true; });
    var confirmed = !(snap.metadata && snap.metadata.fromCache);
    if (confirmed !== wdStore.confirmed || wdStore.unavailable) changed = true;
    wdStore.confirmed = confirmed; wdStore.ready = true; wdStore.unavailable = false;
    wdForgetLandedOps();
    var first = !settled; settle(); if (!first && changed && onChange) onChange();
  }, function (err) {
    if (wdStore.session !== mySession) return;
    // Can't tell which workouts are deleted: every workout is shown (none is
    // hidden by a guess), HISTORY says so, and Delete/Restore are unavailable.
    console.warn('[IRON LOG deletion] state listener unavailable — showing every workout; delete/restore disabled.', err && err.code);
    wdStore.unavailable = true; wdStore.ready = true; wdStore.confirmed = false;
    var first = !settled; settle(); if (!first && onChange) onChange();
  });
  return [u];
}
function wdHeadValid(h, id) {
  return !!h && h.workoutId === id && typeof h.stateNumber === 'number' && h.stateNumber >= 1 && typeof h.deleted === 'boolean' && h.deleted === (h.stateNumber % 2 === 1);
}
// R1: usable only once the server has confirmed the state (Decision 3 otherwise).
function wdConfirmed() { return wdStore.ready && !wdStore.unavailable && wdStore.confirmed; }
function wdAvailable() { return wdConfirmed() && typeof COL_WORKOUT_DELETION_HEADS !== 'undefined' && !!COL_WORKOUT_DELETION_HEADS && !!COL_WORKOUT_DELETION_EVENTS; }
function wdIsDeleted(id) { var h = wdStore.heads[id]; return !!(h && h.deleted === true); }
function wdStateNumber(id) { var h = wdStore.heads[id]; return h ? h.stateNumber : 0; }
// Which records this workflow covers: individually logged workouts and Program
// Run workouts. Anything else (an unknown record kind) is left as it is.
function wdIsDeletable(w) { return !!w && (wcIsIndividualWorkout(wcBaseOf(w)) || wcIsRunWorkout(wcBaseOf(w))); }
function wdVisibleList(records) { return !wdConfirmed() ? (records || []).slice() : (records || []).filter(function (w) { return !wdIsDeleted(w.id); }); }
function wdDeletedList() { return ((appDb && appDb.workoutRecords) || []).filter(function (w) { return wdIsDeleted(w.id); }).sort(function (a, b) { return b.date - a.date; }); }
function wdEventId(workoutId, n) { return workoutId + '_d' + n; }
function wdNewOperationId() { return 'wdop_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10); }
function wdMillis(t) { return t && typeof t.toMillis === 'function' ? t.toMillis() : (typeof t === 'number' ? t : null); }

// ---- an attempt that wasn't confirmed is remembered, so "Try again" (even after a
// reload) re-sends the SAME attempt and can never add a second event ---------------
function wdOpKey(uid, wid) { return WD_OP_KEY + uid + ':' + wid; }
function wdOpRead(uid, wid) { try { var o = JSON.parse(localStorage.getItem(wdOpKey(uid, wid)) || 'null'); return o && typeof o.operationId === 'string' ? o : null; } catch (e) { return null; } }
function wdOpWrite(uid, wid, o) { try { localStorage.setItem(wdOpKey(uid, wid), JSON.stringify(o)); } catch (e) {} }
function wdOpClear(uid, wid) { try { localStorage.removeItem(wdOpKey(uid, wid)); } catch (e) {} }
function wdForgetLandedOps() {
  var uid = wcUid(); if (!uid) return;
  Object.keys(wdStore.heads).forEach(function (wid) { var o = wdOpRead(uid, wid); if (o && wdStore.heads[wid].stateNumber >= o.expectedState + 1) wdOpClear(uid, wid); });
}

// ---- the save: the event and the state, together, or nothing -----------------------
async function wdCommit(uid, wid, action, operationId, expectedState) {
  var n = expectedState + 1;
  var evRef = COL_WORKOUT_DELETION_EVENTS.doc(wdEventId(wid, n));
  var headRef = COL_WORKOUT_DELETION_HEADS.doc(wid);
  var workoutRef = COL_WORKOUTS.doc(wid);
  return fsDb.runTransaction(async function (tx) {
    var e = await tx.get(evRef);
    var h = await tx.get(headRef);
    var cur = h.exists ? h.data().stateNumber : 0;
    var curDeleted = h.exists ? h.data().deleted === true : false;
    // This exact attempt may already have committed (its reply was lost).
    // R1: every outcome also reports the state the server holds now
    // (`current`), which can be later than this attempt.
    var current = h.exists ? h.data() : null;
    if (e.exists) return e.data().operationId === operationId ? { outcome: 'alreadySaved', stateNumber: n, current: current } : { outcome: 'changed', stateNumber: cur, deleted: curDeleted, current: current };
    if (cur !== expectedState || (action === 'delete') === curDeleted) return { outcome: 'changed', stateNumber: cur, deleted: curDeleted, current: current };
    var w = await tx.get(workoutRef);
    if (!w.exists || !wdIsDeletable(w.data()) || w.data().id !== wid) return { outcome: 'refused' };
    var ts = firebase.firestore.FieldValue.serverTimestamp();
    tx.set(evRef, { ownerUid: uid, workoutId: wid, eventNumber: n, action: action, operationId: operationId, createdAt: ts });
    tx.set(headRef, { ownerUid: uid, workoutId: wid, stateNumber: n, deleted: action === 'delete', lastOperationId: operationId, updatedAt: ts });
    return { outcome: 'saved', stateNumber: n, current: { ownerUid: uid, workoutId: wid, stateNumber: n, deleted: action === 'delete', lastOperationId: operationId } };
  });
}

// ---- Delete --------------------------------------------------------------------------
function wdFind(wid) { return ((appDb && appDb.workoutRecords) || appDb.workouts || []).filter(function (x) { return x.id === wid; })[0] || null; }
async function wdStartDelete(wid) {
  if (wdBusy) return;
  var w = wdFind(wid), uid = wcUid();
  if (!w || !uid || !wdIsDeletable(w) || wdIsDeleted(wid)) return;
  if (!wdAvailable()) { wcExplain('Deleting unavailable', 'The app couldn’t confirm with the server which workouts are deleted (check your connection), so it can’t delete one right now. Nothing was changed.'); return; }
  if (currentWorkout && currentWorkout._correction && currentWorkout._correction.workoutId === wid) { showToast('Save or cancel the correction of this workout first.', 'error'); return; }
  var isRun = wcIsRunWorkout(wcBaseOf(w));
  if (isRun) {
    // A decision from this workout that is still waiting must be made first:
    // approving it later from a workout that no longer counts would be confusing,
    // and deleting must never change the Run.
    if (w.ownerUid !== uid) return;
    wdBusy = true;
    var ctx;
    try { ctx = await fsPlanRunPersistence.fsPlanRunReadCorrectionContext({ ownerUid: uid, planRunId: w.planRunId, occurrenceId: w.planOccurrenceId, workoutId: w.id }); }
    catch (e) { ctx = { outcome: 'error' }; }
    wdBusy = false;
    if (wcUid() !== uid) return;
    if (!ctx || ctx.outcome !== 'verified') { wcExplain('Can’t delete right now', 'The app couldn’t read this workout’s Program Run records' + (ctx && ctx.outcome === 'error' ? ' (check your connection)' : '') + '. Nothing was changed. Try again later.'); return; }
    var waiting = (ctx.rules || []).some(function (r) { return r.pendingDecisionIds && r.pendingDecisionIds.length; });
    if (waiting) { wcExplain('A decision is waiting', 'A Program progression decision from this workout is still waiting. Make that decision on TRAIN first; then you can delete this workout. Nothing was changed.'); return; }
  }
  var draftNote = (typeof wcDraftExists === 'function' && wcDraftExists(wid)) ? '<p>Your unsaved correction of this workout is kept and can be resumed after you restore it.</p>' : '';
  var runNote = isRun
    ? '<p data-testid="wd-run-note">This workout was logged in a Program Run. Deleting it doesn’t change the Run: the Session stays completed, decisions already made stay as they are, and later Sessions are unchanged.</p>' : '';
  wcExplain('Delete this workout?',
    '<p data-testid="wd-confirm-intro">It will be removed from HISTORY, Recent Workouts, your statistics, PRs and exports.</p>' + runNote + draftNote +
    '<p>The workout and all of its versions are kept. You can restore it any time from <b>Deleted workouts</b> in HISTORY.</p>', [
      { label: 'Delete workout', cls: 'btn-danger', testid: 'wd-confirm-delete-btn', action: function () { wdRun(wid, 'delete'); } },
      { label: 'Cancel', cls: 'btn-ghost', testid: 'wd-cancel-btn', action: function () {} }
    ]);
}
// ---- Restore -------------------------------------------------------------------------
function wdStartRestore(wid) {
  if (wdBusy || !wdIsDeleted(wid)) return;
  if (!wdAvailable()) { wcExplain('Restoring unavailable', 'The app couldn’t confirm with the server which workouts are deleted (check your connection), so it can’t restore one right now. Nothing was changed.'); return; }
  wdRun(wid, 'restore');
}

// ---- running one action (delete or restore) ---------------------------------------
function wdLabel(action) { return action === 'delete' ? { done: 'deleted', verb: 'delete', Verb: 'Delete', not: 'Not deleted' } : { done: 'restored', verb: 'restore', Verb: 'Restore', not: 'Not restored' }; }
// `retry` ({operationId, expectedState}) re-sends that exact earlier attempt:
// if it already landed, the save finds its own event and reports it as done.
async function wdRun(wid, action, retry) {
  var uid = wcUid(); if (!uid || wdBusy) return;
  var L = wdLabel(action);
  // R2: confirmation is rechecked right before EVERY save (an open dialog, a
  // retry, a Restore tap): while the state isn't server-confirmed nothing is
  // sent, and a remembered attempt stays remembered for later.
  if (!wdAvailable()) {
    wcExplain(L.not, '<p data-testid="wd-unconfirmed">The app couldn’t confirm with the server which workouts are deleted (check your connection), so nothing was sent. Try again once you’re back online.</p>', [
      { label: 'Try again', cls: 'btn-primary', testid: 'wd-retry-btn', action: function () { wdRun(wid, action, retry); } },
      { label: 'Close', cls: 'btn-ghost', testid: 'wd-close-btn', action: function () {} }
    ]);
    return;
  }
  var expected = retry ? retry.expectedState : wdStateNumber(wid);
  // Otherwise re-send a remembered unconfirmed attempt of the same action from
  // the same state (e.g. after a reload).
  var mem = retry ? null : wdOpRead(uid, wid);
  var op = retry ? retry.operationId : (mem && mem.action === action && mem.expectedState === expected) ? mem.operationId : wdNewOperationId();
  wdOpWrite(uid, wid, { action: action, operationId: op, expectedState: expected });
  wdBusy = true; wdSetBusyUi(true);
  var res;
  try { res = await wdCommit(uid, wid, action, op, expected); }
  catch (e) { res = { outcome: 'error', code: e && e.code }; }
  wdBusy = false; wdSetBusyUi(false);
  if (wcUid() !== uid) return;
  if (res.outcome === 'saved' || res.outcome === 'alreadySaved') {
    wdOpClear(uid, wid);
    // R1: what this attempt wrote, and what the server holds now, are known
    // states; neither replaces a later one already known (e.g. another
    // device's restore delivered by the listener while this retry ran).
    wdKnowState(wid, { ownerUid: uid, workoutId: wid, stateNumber: res.stateNumber, deleted: action === 'delete', lastOperationId: op });
    if (res.current && wdHeadValid(res.current, wid)) wdKnowState(wid, res.current);
    wdRefresh();
    var latest = wdStore.heads[wid];
    if (latest && latest.stateNumber > res.stateNumber) {
      // A later delete/restore (another device) superseded this one.
      wdRefreshDeletedList();
      wcExplain('Changed again on another device', latest.deleted
        ? '<p data-testid="wd-superseded">Your ' + L.verb + ' went through, but this workout was deleted again on another device afterwards. It is deleted now (find it in Deleted workouts in HISTORY).</p>'
        : '<p data-testid="wd-superseded">Your ' + L.verb + ' went through, but this workout was restored afterwards on another device. It is back in HISTORY now.</p>');
      return;
    }
    if (action === 'delete') showToast('Workout deleted. You can restore it from Deleted workouts in HISTORY.', 'success');
    else {
      var v = (typeof wcCurrentRevisionNumber === 'function') ? wcCurrentRevisionNumber(wid) : 1;
      showToast('Workout restored' + (v > 1 ? ' (version ' + v + ', its latest)' : '') + '.', 'success');
      wdRefreshDeletedList();
    }
    return;
  }
  if (res.outcome === 'changed') {
    wdOpClear(uid, wid);
    if (res.current && wdHeadValid(res.current, wid)) wdKnowState(wid, res.current);
    // R3: the message describes the LATEST known state (this reply merged with
    // anything the listener delivered meanwhile), never an outdated one.
    var latestC = wdStore.heads[wid];
    var nowDeleted = latestC ? latestC.deleted === true : !!res.deleted;
    wdRefresh();
    if (nowDeleted === (action === 'delete')) wcExplain('Already ' + L.done, 'This workout was already ' + L.done + ' on another device. Nothing more was changed.');
    else wcExplain(L.not, 'This workout was changed on another device (it is now ' + (nowDeleted ? 'deleted' : 'restored') + '). Nothing was changed here.');
    wdRefreshDeletedList();
    return;
  }
  if (res.outcome === 'refused') { wdOpClear(uid, wid); wcExplain(L.not, 'The workout record couldn’t be confirmed. Nothing was changed.'); return; }
  var denied = res.code === 'permission-denied';
  if (denied) { wdOpClear(uid, wid); wcExplain(L.not, 'The database refused this change. Nothing was changed.'); return; }
  // Unknown: maybe saved, maybe not. The attempt is remembered.
  wcExplain('Not confirmed', 'The app couldn’t confirm that the workout was ' + L.done + ' (check your connection). “Try again” checks whether it was and never repeats it.', [
    { label: 'Try again', cls: 'btn-primary', testid: 'wd-retry-btn', action: function () { wdRun(wid, action, { operationId: op, expectedState: expected }); } },
    { label: 'Close', cls: 'btn-ghost', testid: 'wd-close-btn', action: function () {} }
  ]);
}
function wdSetBusyUi(on) { document.querySelectorAll('[data-wd-btn]').forEach(function (b) { b.disabled = !!on || !wdConfirmed(); }); }
// Re-shows lists after a state change (the same path the listener uses).
function wdRefresh() { if (typeof workoutListsRebuild === 'function') workoutListsRebuild(); }

// ---- HISTORY / Recent Workouts pieces --------------------------------------------------
function wdDeleteButtonHtml(w) {
  if (!w || !wdIsDeletable(w) || !wdConfirmed()) return '';
  return '<button class="btn btn-ghost" data-wd-btn data-testid="wd-delete-btn" style="flex:0 0 auto;justify-content:center;color:var(--danger,#e5484d)" onclick="wdStartDelete(\'' + w.id + '\');event.stopPropagation()">Delete</button>';
}
// Shown at the end of HISTORY: the way to deleted workouts, or why they can't be checked.
function wdHistoryFooterHtml() {
  if (!wdConfirmed()) return '<div class="wd-note" data-testid="wd-unavailable-note" style="margin:12px 0;font-size:13px;color:var(--text3)">The app couldn’t check which workouts you deleted, so any you deleted may be showing (and counted) right now. Deleting and restoring are unavailable until it can.</div>';
  var n = wdDeletedList().length;
  if (!n) return '';
  return '<div style="margin:14px 0;text-align:center"><button class="btn btn-ghost btn-sm" data-testid="wd-deleted-link" onclick="wdOpenDeletedList()">Deleted workouts (' + n + ')</button></div>';
}
// An open Deleted workouts list follows every change (R2: called on each
// listener change): rows come and go as workouts are deleted or restored
// (here or on another device), Restore is disabled while the state isn't
// server-confirmed, and the screen closes once it is empty.
function wdRefreshDeletedList() {
  var el = document.getElementById('wd-list-overlay'); if (!el) return;
  if (wdDeletedList().length) wdOpenDeletedList(); else el.remove();
}
function wdOpenDeletedList() {
  var list = wdDeletedList();
  var old = document.getElementById('wd-list-overlay'); if (old) old.remove();
  var el = document.createElement('div');
  el.id = 'wd-list-overlay';
  el.setAttribute('data-testid', 'wd-list-overlay');
  el.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.8);z-index:290;display:flex;align-items:center;justify-content:center;padding:20px';
  var ok = wdConfirmed() && !wdBusy;
  var rows = list.map(function (w) {
    var h = wdStore.heads[w.id] || {};
    var at = wdMillis(h.updatedAt);
    var sets = (w.exercises || []).reduce(function (a, e) { return a + (e.sets || []).filter(planRunSetHasRecordedPerformance).length; }, 0);
    var v = (typeof wcCurrentRevisionNumber === 'function') ? wcCurrentRevisionNumber(w.id) : 1;
    return '<div data-testid="wd-row-' + wcEsc(w.id) + '" style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border)">' +
      '<div style="flex:1;min-width:0"><div style="font-weight:700">' + wcEsc(w.name || 'Workout') + (wcIsRunWorkout(wcBaseOf(w)) ? ' <span class="wc-muted" style="font-size:12px">· Program Run</span>' : '') + '</div>' +
      '<div style="font-size:12px;color:var(--text3)">' + wcEsc(new Date(w.date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })) + ' · ' + sets + ' sets' + (v > 1 ? ' · version ' + v : '') + (at ? ' · deleted ' + wcEsc(new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) : '') + '</div></div>' +
      '<button class="btn btn-secondary btn-sm" data-wd-btn data-testid="wd-restore-btn-' + wcEsc(w.id) + '"' + (ok ? '' : ' disabled') + ' onclick="wdStartRestore(\'' + w.id + '\')">Restore</button></div>';
  }).join('');
  el.innerHTML = '<div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:22px;width:100%;max-width:460px;max-height:85vh;overflow:auto">' +
    '<h3 style="font-family:var(--font-display);font-size:20px;font-weight:800;text-transform:uppercase;margin-bottom:6px">Deleted workouts</h3>' +
    '<div style="font-size:13px;color:var(--text2);margin-bottom:8px">These don’t count anywhere. Restoring one brings it back as it was, showing its latest version.</div>' +
    (wdConfirmed() ? '' : '<div data-testid="wd-list-unconfirmed" style="font-size:13px;color:var(--danger,#e5484d);margin-bottom:8px">The app couldn’t confirm with the server which workouts are deleted (check your connection). Restore is unavailable until it can.</div>') +
    (rows || '<div style="color:var(--text3);padding:10px 0">No deleted workouts.</div>') +
    '<div style="margin-top:14px"><button class="btn btn-ghost" style="width:100%" data-testid="wd-list-close-btn" onclick="document.getElementById(\'wd-list-overlay\').remove()">Close</button></div></div>';
  document.body.appendChild(el);
}
