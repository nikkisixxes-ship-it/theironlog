// =====================================================================================
// PROGRAM TEMPLATE ARCHIVAL (reversible) -- Template Lifecycle, Phase 1
// -------------------------------------------------------------------------------------
// Archiving a committed Program Template MARKS it archived; nothing about the Template
// itself changes. Its subject (planTemplates/{id}), every revision, manifest and
// commit record stay exactly as they are, so every Program Run that pins one of its
// revisions keeps pointing at real, unchanged records. Unarchive brings back the SAME
// Template (same id, same revision history). Archival never uses the canonical
// lifecycleState ('active' / 'terminated' / 'removedFromTemplate'): it is a separate,
// reversible state, kept in its own documents.
//
// STORAGE (written only together, in ONE transaction):
//   planTemplateArchiveEvents/{templateId}_a{n}  create-only; n = 1, 2, 3 ...
//       odd n = 'archive', even n = 'unarchive'
//       { ownerUid, templateId, eventNumber, action, operationId, createdAt }
//   planTemplateArchiveHeads/{templateId}        the current state
//       { ownerUid, templateId, stateNumber: n, archived: (n is odd), lastOperationId, updatedAt }
// A retry of the same attempt (same operationId) is recognised and never adds an event.
//
// WHAT ARCHIVED MEANS (enforced by the server, not only the screen):
//   - Start reads the archive state inside its own transaction and starts nothing
//     (firebase-plan-run.js fsPlanRunStart); the database Rules refuse a new Run too.
//   - A Template save reads it inside the save transaction and is refused with the
//     'templateArchived' conflict (firebase.js); the Rules refuse the head update too.
//   - Existing Runs are untouched: Finish, End and everything in TRAIN never read it.
//
// READ MODEL: one listener on planTemplateArchiveHeads (with metadata changes), the
// same pattern as workout deletion. A state number only ever goes up, so the highest
// known state is the latest. Until the server has confirmed the state, Archive and
// Unarchive are unavailable (and say so); the library uses the best known state.
// =====================================================================================
var TA_OP_KEY = 'ironlog.templateArchiveOp:';
var taStore = { session: null, heads: {}, ready: false, unavailable: false, confirmed: false };
var taBusy = false;
// REVISION 2: ordering marks on this device. A save refusal is marked when the
// editor first sees it; an Unarchive this device commits is marked when it is
// started. "Started after the refusal was seen" proves the Unarchive committed
// after the archive state that caused the refusal, even when the refusal
// carries no archive state number.
var taSeq = 0;
var taLocalUnarchives = {};   // templateId -> { startSeq, stateNumber } of this device's last committed Unarchive

function taResetStore() { taStore = { session: null, heads: {}, ready: false, unavailable: false, confirmed: false }; taLocalUnarchives = {}; }
function taUid() { return (typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || null; }
function taEsc(t) { return (typeof escapeHtml === 'function') ? escapeHtml(String(t == null ? '' : t)) : String(t); }
function taHeadValid(h, id) {
  return !!h && h.templateId === id && typeof h.stateNumber === 'number' && h.stateNumber >= 1 && Math.floor(h.stateNumber) === h.stateNumber &&
    typeof h.archived === 'boolean' && h.archived === (h.stateNumber % 2 === 1);
}
// Never replaces a known state with an older one (a cached or slower report,
// or an old attempt's reply).
function taKnowState(tid, h) {
  var cur = taStore.heads[tid];
  if (!cur || h.stateNumber > cur.stateNumber) { taStore.heads[tid] = h; return true; }
  return false;
}
function taAttachListeners(mySession, onFirstSettled, onChange) {
  taResetStore();
  taStore.session = mySession;
  var settled = false;
  function settle() { if (!settled) { settled = true; onFirstSettled(); } }
  if (typeof COL_TEMPLATE_ARCHIVE_HEADS === 'undefined' || !COL_TEMPLATE_ARCHIVE_HEADS) { taStore.unavailable = true; taStore.ready = true; settle(); return []; }
  var u = COL_TEMPLATE_ARCHIVE_HEADS.onSnapshot({ includeMetadataChanges: true }, function (snap) {
    if (taStore.session !== mySession) return;
    var changed = false;
    snap.docs.forEach(function (d) { var h = d.data(); if (taHeadValid(h, d.id) && taKnowState(d.id, h)) changed = true; });
    var confirmed = !(snap.metadata && snap.metadata.fromCache);
    if (confirmed !== taStore.confirmed || taStore.unavailable || !taStore.ready) changed = true;
    taStore.confirmed = confirmed; taStore.ready = true; taStore.unavailable = false;
    taForgetLandedOps();
    var first = !settled; settle(); if (changed && onChange) onChange(first);
  }, function (err) {
    if (taStore.session !== mySession) return;
    // Can't tell which Templates are archived: the library shows every Template
    // (none is hidden by a guess) and says so; Archive/Unarchive are unavailable.
    // Start and Save are still checked by the server.
    console.warn('[IRON LOG template archive] state listener unavailable -- showing every Template; archive/unarchive disabled.', err && err.code);
    taStore.unavailable = true; taStore.ready = true; taStore.confirmed = false;
    var first = !settled; settle(); if (onChange) onChange(first);
  });
  return [u];
}
// Usable only once the server has confirmed the state.
function taConfirmed() { return taStore.ready && !taStore.unavailable && taStore.confirmed; }
function taAvailable() { return taConfirmed() && typeof COL_TEMPLATE_ARCHIVE_HEADS !== 'undefined' && !!COL_TEMPLATE_ARCHIVE_HEADS && !!COL_TEMPLATE_ARCHIVE_EVENTS; }
function taIsArchived(id) { if (!id || taStore.unavailable) return false; var h = taStore.heads[id]; return !!(h && h.archived === true); }
function taStateNumber(id) { var h = taStore.heads[id]; return h ? h.stateNumber : 0; }
function taArchivedIds() { return taStore.unavailable ? [] : Object.keys(taStore.heads).filter(function (id) { return taStore.heads[id].archived === true; }); }
function taEventId(tid, n) { return tid + '_a' + n; }
function taNewOperationId() { return 'taop_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10); }

// ---- an attempt that wasn't confirmed is remembered, so "Try again" (even after a
// reload) re-sends the SAME attempt and can never add a second event ---------------
function taOpKey(uid, tid) { return TA_OP_KEY + uid + ':' + tid; }
function taOpRead(uid, tid) { try { var o = JSON.parse(localStorage.getItem(taOpKey(uid, tid)) || 'null'); return o && typeof o.operationId === 'string' ? o : null; } catch (e) { return null; } }
function taOpWrite(uid, tid, o) { try { localStorage.setItem(taOpKey(uid, tid), JSON.stringify(o)); } catch (e) {} }
function taOpClear(uid, tid) { try { localStorage.removeItem(taOpKey(uid, tid)); } catch (e) {} }
function taForgetLandedOps() {
  var uid = taUid(); if (!uid) return;
  Object.keys(taStore.heads).forEach(function (tid) { var o = taOpRead(uid, tid); if (o && taStore.heads[tid].stateNumber >= o.expectedState + 1) taOpClear(uid, tid); });
}

// ---- the save: the event and the state, together, or nothing -----------------------
// Checked against the CURRENT committed state inside the transaction: the expected
// state number must still be the latest, and the Template must be a committed,
// active canonical Template of this account. Nothing else is read or written.
async function taCommit(uid, tid, action, operationId, expectedState) {
  var n = expectedState + 1;
  var evRef = COL_TEMPLATE_ARCHIVE_EVENTS.doc(taEventId(tid, n));
  var headRef = COL_TEMPLATE_ARCHIVE_HEADS.doc(tid);
  var tplRef = fsDb.collection('users').doc(uid).collection('planTemplates').doc(tid);
  var delRef = fsDb.collection('users').doc(uid).collection('planTemplateDeletions').doc(tid);
  return fsDb.runTransaction(async function (tx) {
    // TEMPLATE DELETION: a permanently deleted Template can't be archived or unarchived.
    if ((await tx.get(delRef)).exists) return { outcome: 'deleted' };
    var e = await tx.get(evRef);
    var h = await tx.get(headRef);
    var current = h.exists ? h.data() : null;
    var cur = current ? current.stateNumber : 0;
    var curArchived = current ? current.archived === true : false;
    // This exact attempt may already have committed (its reply was lost).
    // Every outcome also reports the state the server holds now (`current`).
    if (e.exists) return e.data().operationId === operationId ? { outcome: 'alreadySaved', stateNumber: n, current: current } : { outcome: 'changed', stateNumber: cur, archived: curArchived, current: current };
    if (cur !== expectedState || (action === 'archive') === curArchived) return { outcome: 'changed', stateNumber: cur, archived: curArchived, current: current };
    var t = await tx.get(tplRef);
    var td = t.exists ? t.data() : null;
    if (!td || td.ownerUid !== uid || td.templateId !== tid || td.recordType !== 'planTemplateSubject' || td.lifecycleState !== 'active') return { outcome: 'refused' };
    var ts = firebase.firestore.FieldValue.serverTimestamp();
    tx.set(evRef, { ownerUid: uid, templateId: tid, eventNumber: n, action: action, operationId: operationId, createdAt: ts });
    tx.set(headRef, { ownerUid: uid, templateId: tid, stateNumber: n, archived: action === 'archive', lastOperationId: operationId, updatedAt: ts });
    return { outcome: 'saved', stateNumber: n, current: { ownerUid: uid, templateId: tid, stateNumber: n, archived: action === 'archive', lastOperationId: operationId } };
  });
}

// ---- Archive ---------------------------------------------------------------------------
function taStartArchive(tid, name) {
  if (taBusy || !tid) return;
  if (taIsArchived(tid)) { taRefreshViews(); return; }
  if (!taAvailable()) {
    wcExplain('Archiving unavailable', '<p data-testid="ta-unconfirmed">The app couldn’t confirm with the server which Program Templates are archived (check your connection), so it can’t archive one right now. Nothing was changed.</p>');
    return;
  }
  var nm = name ? '“' + taEsc(name) + '”' : 'this Program Template';
  wcExplain('Archive Template?',
    '<p data-testid="ta-confirm-intro">' + nm + ' will leave your Program Library, and no new Run can be started from it.</p>' +
    '<p data-testid="ta-confirm-runs">Runs you already started from it continue unchanged in TRAIN, using the version they started with. Its workouts, decisions and history are kept.</p>' +
    '<p>You can view it, duplicate it, or unarchive it any time from <b>Archived Templates</b> in the Programs ••• menu.</p>', [
      { label: 'Archive Template', cls: 'btn-primary', testid: 'ta-confirm-archive-btn', action: function () { taRun(tid, 'archive'); } },
      { label: 'Cancel', cls: 'btn-ghost', testid: 'ta-cancel-btn', action: function () {} }
    ]);
}
// ---- Unarchive -------------------------------------------------------------------------
// No confirmation: it only brings the Template back. It never creates or restarts a Run.
function taStartUnarchive(tid) {
  if (taBusy || !tid || !taIsArchived(tid)) return;
  if (typeof tdIsDeleted === 'function' && tdIsDeleted(tid)) { taRefreshViews(); return; }
  if (!taAvailable()) {
    wcExplain('Unarchiving unavailable', '<p data-testid="ta-unconfirmed">The app couldn’t confirm with the server which Program Templates are archived (check your connection), so it can’t unarchive one right now. Nothing was changed.</p>');
    return;
  }
  taRun(tid, 'unarchive');
}

function taLabel(action) { return action === 'archive' ? { done: 'archived', verb: 'archive', not: 'Not archived' } : { done: 'unarchived', verb: 'unarchive', not: 'Not unarchived' }; }
// `retry` ({operationId, expectedState}) re-sends that exact earlier attempt:
// if it already landed, the save finds its own event and reports it as done.
async function taRun(tid, action, retry) {
  var uid = taUid(); if (!uid || taBusy) return;
  var L = taLabel(action);
  // Confirmation is rechecked right before EVERY save (an open dialog, a retry):
  // while the state isn't server-confirmed nothing is sent.
  if (!taAvailable()) {
    wcExplain(L.not, '<p data-testid="ta-unconfirmed">The app couldn’t confirm with the server which Program Templates are archived (check your connection), so nothing was sent. Try again once you’re back online.</p>', [
      { label: 'Try again', cls: 'btn-primary', testid: 'ta-retry-btn', action: function () { taRun(tid, action, retry); } },
      { label: 'Close', cls: 'btn-ghost', testid: 'ta-close-btn', action: function () {} }
    ]);
    return;
  }
  var startSeq = ++taSeq;
  var expected = retry ? retry.expectedState : taStateNumber(tid);
  var mem = retry ? null : taOpRead(uid, tid);
  var op = retry ? retry.operationId : (mem && mem.action === action && mem.expectedState === expected) ? mem.operationId : taNewOperationId();
  taOpWrite(uid, tid, { action: action, operationId: op, expectedState: expected });
  taBusy = true; taRefreshViews();
  var res;
  try { res = await taCommit(uid, tid, action, op, expected); }
  catch (e) { res = { outcome: 'error', code: e && e.code }; }
  taBusy = false;
  if (taUid() !== uid) return;
  if (res.outcome === 'saved' || res.outcome === 'alreadySaved') {
    taOpClear(uid, tid);
    // Only a FRESH commit made by this call counts as "unarchived after"
    // anything seen before the call started (a retry that finds an earlier
    // attempt already landed may predate it).
    if (action === 'unarchive' && res.outcome === 'saved') taLocalUnarchives[tid] = { startSeq: startSeq, stateNumber: res.stateNumber };
    taKnowState(tid, { ownerUid: uid, templateId: tid, stateNumber: res.stateNumber, archived: action === 'archive', lastOperationId: op });
    if (res.current && taHeadValid(res.current, tid)) taKnowState(tid, res.current);
    taRefreshViews();
    var latest = taStore.heads[tid];
    if (latest && latest.stateNumber > res.stateNumber) {
      wcExplain('Changed again on another device', latest.archived
        ? '<p data-testid="ta-superseded">Your ' + L.verb + ' went through, but this Template was archived again on another device afterwards. It is archived now.</p>'
        : '<p data-testid="ta-superseded">Your ' + L.verb + ' went through, but this Template was unarchived afterwards on another device. It is in your Program Library now.</p>');
      return;
    }
    if (typeof showToast === 'function') showToast(action === 'archive' ? 'Template archived. Find it in Archived Templates.' : 'Template unarchived. It is back in your Program Library.', 'success');
    return;
  }
  if (res.outcome === 'changed') {
    taOpClear(uid, tid);
    if (res.current && taHeadValid(res.current, tid)) taKnowState(tid, res.current);
    // The message describes the LATEST known state, never an outdated one.
    var latestC = taStore.heads[tid];
    var nowArchived = latestC ? latestC.archived === true : !!res.archived;
    taRefreshViews();
    if (nowArchived === (action === 'archive')) wcExplain('Already ' + L.done, '<p data-testid="ta-already">This Template was already ' + L.done + ' on another device. Nothing more was changed.</p>');
    else wcExplain(L.not, '<p data-testid="ta-changed">This Template was changed on another device (it is now ' + (nowArchived ? 'archived' : 'not archived') + '). Nothing was changed here.</p>');
    return;
  }
  taRefreshViews();
  if (res.outcome === 'deleted') { taOpClear(uid, tid); wcExplain(L.not, '<p data-testid="ta-deleted">This Program Template was permanently deleted, so it can’t be ' + L.done + ' or restored. Nothing was changed.</p>'); return; }
  if (res.outcome === 'refused') { taOpClear(uid, tid); wcExplain(L.not, '<p data-testid="ta-refused">This Program Template couldn’t be confirmed as a saved Template of this account. Nothing was changed.</p>'); return; }
  if (res.code === 'permission-denied') { taOpClear(uid, tid); wcExplain(L.not, '<p data-testid="ta-denied">The database refused this change. Nothing was changed.</p>'); return; }
  // Unknown: maybe saved, maybe not. The attempt is remembered.
  wcExplain('Not confirmed', '<p data-testid="ta-not-confirmed">The app couldn’t confirm that the Template was ' + L.done + ' (check your connection). “Try again” checks whether it was and never repeats it.</p>', [
    { label: 'Try again', cls: 'btn-primary', testid: 'ta-retry-btn', action: function () { taRun(tid, action, { operationId: op, expectedState: expected }); } },
    { label: 'Close', cls: 'btn-ghost', testid: 'ta-close-btn', action: function () {} }
  ]);
}

// ---- REVISION 2: when is a 'templateArchived' save refusal out of date? ----
// The refusal is recorded the first time the editor sees it, with the archive
// state number that caused it when the save reports one (both refusal paths in
// firebase.js do: the save transaction's own read, or the server read after a
// rules refusal). It is out of date only when, for the SAME Template, still not
// archived now:
//   (a) its number is known and the server has confirmed a later state that is
//       not archived (stateNumber > that number), or
//   (b) this device committed an Unarchive of it that it STARTED after seeing
//       the refusal (needed when no number came with the refusal).
// Nothing else clears it: not a listener update about another Template, not a
// delayed (older) report of this one, not a cache-only state.
function taEditorRefusal(est) {
  var o = est && est.outcome;
  if (!(o && o.status === 'conflict' && o.error && o.error.blockReason === 'templateArchived')) { if (est) est._taRefusal = null; return null; }
  if (!est._taRefusal || est._taRefusal.outcome !== o) {
    var d = o.error.details || {};
    var n = d.archiveStateNumber;
    var known = (typeof n === 'number' && n >= 1 && Math.floor(n) === n && n % 2 === 1) ? n : null;
    est._taRefusal = { outcome: o, tid: est.lastSavedTemplateId || null, stateNumber: known, seq: ++taSeq };
  }
  return est._taRefusal;
}
function taRefusalOutdated(est) {
  var f = taEditorRefusal(est);
  if (!f || !f.tid || est.busy || f.tid !== (est.lastSavedTemplateId || null)) return false;
  var h = taStore.heads[f.tid];
  if (!h || h.archived !== false || taStore.unavailable) return false;
  if (f.stateNumber !== null && taConfirmed() && h.stateNumber > f.stateNumber) return true;
  var lu = taLocalUnarchives[f.tid];
  return !!(lu && lu.startSeq > f.seq && h.stateNumber >= lu.stateNumber);
}
// Clears an out-of-date refusal (replaced by a short note). Returns true when it did.
function taReconcileEditorConflict(est) {
  if (!taRefusalOutdated(est)) return false;
  est.outcome = null; est._taRefusal = null; est._taUnarchivedNotice = true;
  return true;
}

// ---- keeping every open screen in step with the state ---------------------------------
// The library (list, Archived Templates, Profile) redraws; an open editor redraws only
// when its own Template's archived state changed (so typing is never interrupted);
// an open Start screen that is not sending moves to the archived message.
function taRefreshViews() {
  // Each screen is refreshed on its own, so a problem drawing one never stops the others.
  try {
    if (typeof planCanonicalEditorState !== 'undefined' && planCanonicalEditorState) {
      // REVISION 1: compared with what THIS editor last showed -- its own
      // Template id and archived state (recorded by the editor's render) --
      // so a different Template, or a new editor, is never mistaken for the
      // one shown before.
      var est = planCanonicalEditorState;
      var tid = est.lastSavedTemplateId || null;
      var arch = tid ? taIsArchived(tid) : false;
      var shown = est._taArchivedShown;
      // REVISION 2: a "Not saved ... archived" conflict is cleared only when
      // this Template is known to have been unarchived after the archive
      // state that refused the save (taReconcileEditorConflict).
      var outdated = taReconcileEditorConflict(est);
      if (outdated || !shown || shown.tid !== tid || shown.archived !== arch) { if (typeof planCanonicalEditorRender === 'function') planCanonicalEditorRender(); }
    } else if (typeof planCanonicalLibraryState !== 'undefined' && planCanonicalLibraryState && typeof planCanonicalLibraryRender === 'function') {
      planCanonicalLibraryRender();
    }
  } catch (e) { console.warn('[IRON LOG template archive] PLAN refresh failed', e); }
  try { if (typeof planRunStartOnArchiveChange === 'function') planRunStartOnArchiveChange(); }
  catch (e2) { console.warn('[IRON LOG template archive] Start refresh failed', e2); }
}
