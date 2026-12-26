// =============================================================================
// app-plan-run-ui.js -- SLICE 1 (active-Run discovery, read-only TRAIN
// navigation) PLUS SLICE 2 (this round): the occurrence pending -> inProgress
// transition, wired to the existing Slice 1 discovery UI. See the Slice 2
// implementation report for the full trace; this header describes the
// CURRENT combined scope, not just what changed this round.
//
// STATUS / NON-AUTHORIZATION NOTICE: submitted for INDEPENDENT REVIEW ONLY.
// This file itself never calls, and never wires a control to, any of
// fsPlanRunStart / fsPlanRunPreflightStart / fsPlanRunCheckStartStatus /
// fsPlanRunFinish / fsPlanRunPreflightFinish / fsPlanRunCheckFinishStatus /
// fsPlanRunEnd / fsPlanRunPreflightEnd / fsPlanRunCheckEndStatus, or any
// progression-evaluation or recovery-marker function. Starting a Run at all
// is a PLAN-library action, built separately in app-plan-run-start-ui.js
// (not this file). It calls exactly three persistence functions --
// fsPlanRunPersistence.fsPlanRunListActiveRuns,
// fsPlanRunPersistence.fsPlanRunReadForDisplay (both read-only, Slice 1), and
// fsPlanRunPersistence.fsPlanRunMarkOccurrenceInProgress (Slice 2 -- the
// one write THIS FILE performs, a single, idempotent, fully-validated
// status transition on an occurrence already belonging to the caller's own
// active Run; never a resource-creating write, never Start, Finish, or
// End). Every one of these three begins with disabledGate()
// (firebase-plan-run.js) and would issue zero Firestore I/O if the
// capability were disabled -- but it is not. ROUND 5 CORRECTION: this
// comment previously said the capability "is disabled, which is its real,
// hardcoded state today." That was stale/wrong. The real, current value of
// CANONICAL_PLAN_RUN_CAPABILITY_ENABLED (firebase-plan-run.js) is hardcoded
// `true` -- deliberately reactivated during Stage 6 and still enabled
// through the supplemental-set deployment, an independently confirmed
// baseline fact for this round, not a new finding. disabledGate() does not
// throw while the flag is true, so this file's one write DOES issue real
// Firestore I/O in production today.
//
// LOGGER-FINISH SLICE UPDATE (this round): the read-only Session preview
// below (#page-run-session-preview) now offers one additional control,
// "Open Logger" (data-planrun-action="open-logger"), reachable only once an
// occurrence has already been confirmed inProgress -- it hands the SAME
// already-verified `run`/`occurrence` objects this screen already holds to
// app-plan-run-logger-ui.js's planRunLoggerLaunch(run, occurrence), a
// DIFFERENT file, which opens the real, interactive #page-log screen. That
// hand-off call is the only thing this file does differently now; it still
// never itself calls fsPlanRunFinish or any other write beyond the single
// Mark-In-Progress transition named above. See app-plan-run-logger-ui.js's
// own header for the full Finish-side design; this is not a parallel "TRAIN"
// flow -- it is the one, single path into the real logger for a Run-linked
// Session, per the program-run-logger-finish-slice-addendum.md decision.
//
// CAPABILITY GATE: every entry point below checks planRunUiCapabilityEnabled()
// FIRST and returns immediately (rendering nothing / clearing any prior
// content) when it is false -- matching the disabled-by-default posture the
// task requires. The one test-only override this introduces
// (window.__PLAN_RUN_TEST_OVERRIDE_ENABLED__) is a plain global boolean this
// file only ever READS, never sets -- grep this file and index.html and
// confirm neither assigns it; a test harness sets it itself, before this
// file's capability check first runs, exactly like any other page-level
// global a test controls.
//
// SLICE 1 CORRECTION (independent-review Finding 2): every rendered control
// below is wired with real DOM event listeners (event delegation on the two
// stable container elements, `#planrun-home-section` and
// `#page-run-session-preview`), never an inline `onclick="..."` attribute
// built by string-concatenating a Run/occurrence id into executable markup.
// A Run/occurrence id -- validated only by `planRunIsId`, which permits
// quote characters -- travels through the DOM exclusively as an HTML
// ATTRIBUTE VALUE (`data-planrun-run-id`/`data-planrun-occurrence-id`,
// always written through `escapeHtml`, which escapes `"`), read back with
// `getAttribute` (which the DOM always hands back as the exact original
// string, HTML-entity-decoded, with no re-parsing as markup or script) --
// never concatenated into a `<script>`-executable attribute or context.
// This slice's own new "Start Session" control follows the identical
// pattern -- no exception.
//
// SCOPE (see the implementation report for the full trace): renders an
// additive "Program Run" section on the existing Home/TRAIN screen
// (#planrun-home-section, an empty container added to index.html this
// slice, never touching the existing legacy Active-Program carousel markup
// or its own renderHomeCarousel() function); lists the caller's own active
// Runs with loading/empty/error/integrity-conflict states and owner-scoped
// "load more" pagination; opens a tapped Run's own next Session via
// fsPlanRunReadForDisplay in 'display' mode (no eligibility requirement,
// matching this requirement's own "open ... for display" wording); for a
// `pending` next occurrence, offers a "Start Session" control that calls
// fsPlanRunMarkOccurrenceInProgress and, ONLY once that call honestly
// confirms the transition, opens the read-only preview -- merely opening the
// preview screen never itself marks anything in progress, and a rejected or
// uncertain outcome is shown honestly, never as false success; and, for an
// occurrence already inProgress, offers the SAME Session preview screen
// (#page-run-session-preview), reached idempotently -- no further write is
// attempted or needed to reach it. That preview screen's own descriptive
// content is still genuinely read-only (see planRunUiRenderSessionPreviewContent
// below, unchanged from Slice 1); the ONE control it adds this round,
// "Open Logger," hands off to a DIFFERENT file
// (app-plan-run-logger-ui.js's planRunLoggerLaunch) which opens the real,
// interactive #page-log screen -- see that file's own header for the full
// Finish-side design this file deliberately does not duplicate.
//
// END RUN SLICE UPDATE (this round): the active-Run card `planRunUiRenderRunCard`
// renders (below) now additionally renders one small, additive control area
// via `planRunEndRenderControl(run)` -- a DIFFERENT file's function
// (app-plan-run-end-ui.js), called the exact same way "Open Logger" already
// hands off to app-plan-run-logger-ui.js's `planRunLoggerLaunch`: this file
// never itself calls fsPlanRunEnd, fsPlanRunPreflightEnd, or
// fsPlanRunCheckEndStatus, and never tracks any End-attempt state. Six
// `data-planrun-action` values ("end-run-request"/"end-run-retry"/
// "end-run-check-status"/"end-run-dismiss"/"end-run-cancel"/"end-run-abandon"
// -- the last two added by the authoritative End recovery UI integration
// round) are routed, below, to that other file's own functions the identical
// way "start-session"/"resume" already route to this file's own. On a
// confirmed End (or a resolved Cancel), that other file calls back
// into this file's own already-existing, already-accepted
// `planRunUiFetchFirstPage()` to refresh the active list -- the SAME
// mechanism Retry already uses -- rather than this file inventing a second
// list-refresh path.
//
// EXCLUDED, DELIBERATELY, THIS SLICE (no code path anywhere in THIS FILE
// offers any of these -- app-plan-run-start-ui.js, app-plan-run-logger-ui.js,
// and (this round) app-plan-run-end-ui.js are the files that do): Starting a
// Run itself; Save without finishing; Finish / Retry Finish / Check Finish
// Status; End / Retry End / Check End Status; progression evaluation;
// recovery-marker creation or mutation.
//
// SAFETY CORRECTION (this round -- independent-review finding, same-device
// race; see app-plan-run-end-ui.js's own header for the full trace):
// `planRunUiStartSession` below (its real Mark-In-Progress write) now
// refuses to even attempt that write while a DIFFERENT file's End attempt
// for the SAME Run is 'pending' or 'uncertain' -- checked via
// app-plan-run-end-ui.js's own read-only `planRunEndBlocksNewWorkoutForRun`,
// the exact reverse-direction mirror of that file's own
// `planRunLoggerBlocksEndForRun`. `planRunUiRenderRunDetail`'s own "Start
// Session" button, and `planRunUiRenderSessionPreviewContent`'s own "Open
// Logger" button, both reflect the same live check so neither is ever shown
// as a working control during that window -- but per the task's own
// instruction, the entry-point guard exists independently of, and is never
// substituted by, hiding the button. This file still never itself calls
// fsPlanRunEnd/fsPlanRunPreflightEnd/fsPlanRunCheckEndStatus, and still
// never reads app-plan-run-end-ui.js's own `planRunEndStateByRunId`
// directly -- only through that file's one exported read-only check.
//
// TRAIN ACTIVE PROGRAMS CAROUSEL INTEGRATION (this round): the temporary
// "Started From Plan" section (#planrun-home-section) is gone. Each active
// Run's card is now one slide of the established Active Programs carousel
// (app-core.js renderHomeCarousel), ahead of the legacy active-Program cards,
// identified by its own typed key 'run:<planRunId>'. This file still owns
// everything about a Run card -- its markup (planRunUiRenderRunCard), the
// Run list and its paging, the post-Finish guards, Start Session/Resume,
// Retry -- unchanged; only WHERE it is drawn moved. The list's loading /
// error / Retry / "Load more" line is drawn under the carousel in
// #planrun-carousel-status (never a card, never a dot). Clicks are still
// delegated, now from #home-program-section, which holds both.
// =============================================================================

// ---- Capability gate -------------------------------------------------------
function planRunUiCapabilityEnabled() {
  if (typeof window !== 'undefined' && window.__PLAN_RUN_TEST_OVERRIDE_ENABLED__ === true) return true;
  return typeof window !== 'undefined' && window.CANONICAL_PLAN_RUN_CAPABILITY_ENABLED === true;
}

// ---- Safe DOM event binding (independent-review Finding 2) ----------------
// One delegated click listener per stable container, attached exactly once
// (guarded by a plain property on the element itself, so calling this again
// after a later `innerHTML` replacement -- which destroys any listeners
// bound to the replaced descendants, but never one bound to the container
// itself -- is always a safe no-op). Every dynamic value a handler needs
// comes back via `getAttribute` on the actual clicked control, never by
// re-deriving it from string-built markup.
function planRunUiHandleHomeSectionClick(event) {
  var btn = event.target.closest ? event.target.closest('[data-planrun-action]') : null;
  if (!btn) return;
  var action = btn.getAttribute('data-planrun-action');
  if (action === 'retry') { planRunUiRetry(); }
  else if (action === 'load-more') { planRunUiFetchNextPage(); }
  else if (action === 'toggle-run') { planRunUiToggleRunDetail(btn.getAttribute('data-planrun-run-id')); }
  else if (action === 'resume') { planRunUiResumeSession(btn.getAttribute('data-planrun-run-id'), btn.getAttribute('data-planrun-occurrence-id')); }
  else if (action === 'start-session') { planRunUiStartSession(btn.getAttribute('data-planrun-run-id'), btn.getAttribute('data-planrun-occurrence-id')); }
  // END RUN SLICE ADDITION -- routed to app-plan-run-end-ui.js's own
  // functions, the same cross-file hand-off pattern "open-logger" already
  // uses for app-plan-run-logger-ui.js (see this file's own header).
  else if (action === 'end-run-request') { if (typeof planRunEndRequestConfirm === 'function') planRunEndRequestConfirm(btn.getAttribute('data-planrun-run-id')); }
  else if (action === 'end-run-retry') { if (typeof planRunEndRetry === 'function') planRunEndRetry(btn.getAttribute('data-planrun-run-id')); }
  else if (action === 'end-run-check-status') { if (typeof planRunEndCheckStatus === 'function') planRunEndCheckStatus(btn.getAttribute('data-planrun-run-id')); }
  else if (action === 'end-run-dismiss') { if (typeof planRunEndDismiss === 'function') planRunEndDismiss(btn.getAttribute('data-planrun-run-id')); }
  // AUTHORITATIVE END RECOVERY UI INTEGRATION ADDITION -- Cancel-End and
  // Abandon-Occurrence, routed the same way every other end-run-* action
  // above already is.
  else if (action === 'end-run-cancel') { if (typeof planRunEndRequestCancel === 'function') planRunEndRequestCancel(btn.getAttribute('data-planrun-run-id')); }
  else if (action === 'end-run-abandon') { if (typeof planRunEndRequestAbandon === 'function') planRunEndRequestAbandon(btn.getAttribute('data-planrun-run-id')); }
  // USABILITY CORRECTION ADDITION (independent-review finding, this round):
  // the card's own secondary overflow menu (hosts "End Run" when idle).
  else if (action === 'toggle-menu') { planRunUiToggleRunMenu(btn.getAttribute('data-planrun-run-id')); }
  // VISUAL-ALIGNMENT CORRECTION: the card's ••• opens the shared dropdown.
  else if (action === 'open-menu') { planRunUiOpenRunMenu(btn, btn.getAttribute('data-planrun-run-id')); }
  else if (action === 'failure-decisions') { if (typeof planRunFailureUiOpenForRun === 'function') planRunFailureUiOpenForRun(btn.getAttribute('data-planrun-run-id')); }
  else if (action === 'wl-choice') { if (typeof planRunChoiceUiOpenForRun === 'function') planRunChoiceUiOpenForRun(btn.getAttribute('data-planrun-run-id')); }
}
function planRunUiWireHomeSectionEvents(el) {
  if (!el || el.__planRunUiWired) return;
  el.addEventListener('click', planRunUiHandleHomeSectionClick);
  el.__planRunUiWired = true;
}
// =============================================================================
// DEFERRED APPROVAL (follow-up 1, revision 1). A proposed INCREASE is
// decided at the pre-start of the next Session of its series: Approve,
// Decline or Not now. "Not now" writes NOTHING to the database. It is
// remembered on THIS DEVICE only (localStorage), one entry per account and
// Run -- { occurrenceId, decisionIds } -- so a deferred Session stays
// resumable after a reload, and deferring in one Run never replaces another
// Run's deferral. The entry is retired as soon as it no longer applies: when
// that Session is no longer in progress (finished, cancelled, or another
// Session is being previewed) or its decisions are no longer waiting. The
// Finish keeps the waiting proposal (or, on a miss, supersedes it --
// firebase-plan-run.js). Miss decisions and Outdated proposals are not
// deferrable.
// =============================================================================
function planRunUiDeferStoreKey(uid, planRunId) { return 'ironlog-deferred-increase:' + uid + ':' + planRunId; }
function planRunUiDeferRead(planRunId) {
  var uid = planRunUiCurrentUid();
  if (!uid || !planRunId) return null;
  try {
    var v = JSON.parse(localStorage.getItem(planRunUiDeferStoreKey(uid, planRunId)) || 'null');
    if (v && typeof v.occurrenceId === 'string' && Array.isArray(v.decisionIds)) return v;
  } catch (e) {}
  return null;
}
function planRunUiDeferWrite(planRunId, occurrenceId, decisionIds) {
  var uid = planRunUiCurrentUid();
  if (!uid || !planRunId) return;
  try { localStorage.setItem(planRunUiDeferStoreKey(uid, planRunId), JSON.stringify({ occurrenceId: occurrenceId, decisionIds: decisionIds, at: Date.now() })); } catch (e) {}
}
function planRunUiDeferRetire(planRunId) {
  var uid = planRunUiCurrentUid();
  if (!uid || !planRunId) return;
  try { localStorage.removeItem(planRunUiDeferStoreKey(uid, planRunId)); } catch (e) {}
}
// Called with every freshly read Session of a Run (preview / logger launch):
// retires this Run's deferral when it no longer applies to that Session.
function planRunUiDeferReconcile(run, occurrence, seriesValuesByRuleId) {
  var d = planRunUiDeferRead(run && run.planRunId);
  if (!d || !occurrence) return;
  var stillPending = [];
  Object.keys(seriesValuesByRuleId || {}).forEach(function (k) { stillPending = stillPending.concat(seriesValuesByRuleId[k].pendingDecisionIds || []); });
  // REVISION 4: "Not now" is now chosen on the preview BEFORE the Session
  // starts, so it applies to that Session while it is not started or in
  // progress (and is retired once it is finished or its decisions are made).
  var applies = d.occurrenceId === occurrence.occurrenceId && (occurrence.status === 'inProgress' || occurrence.status === 'pending') &&
    d.decisionIds.some(function (id) { return stillPending.indexOf(id) !== -1; });
  // A different Session of this Run being read says nothing about the
  // deferred one unless the Run no longer lists it as unfinished.
  if (d.occurrenceId !== occurrence.occurrenceId) {
    if ((run.remainingOccurrenceIds || []).indexOf(d.occurrenceId) === -1) planRunUiDeferRetire(run.planRunId);
    return;
  }
  if (!applies) planRunUiDeferRetire(run.planRunId);
}
// A series value whose every waiting decision is a proposed increase that
// is not Outdated.
function planRunUiSeriesDeferrable(v) {
  var pds = (v && v.pendingDecisions) || [];
  return pds.length > 0 && pds.every(function (d) {
    if (d.kind !== 'success') return false;
    return !(typeof planRunRefEditDecisionOutdated === 'function' && planRunRefEditDecisionOutdated({ status: 'pending', valueAtEvaluation: d.valueAtEvaluation }, v));
  });
}
function planRunUiDecisionsDeferred(planRunId, occurrenceId, v) {
  if (!planRunUiSeriesDeferrable(v)) return false;
  var d = planRunUiDeferRead(planRunId);
  if (!d || d.occurrenceId !== occurrenceId) return false;
  return (v.pendingDecisionIds || []).every(function (id) { return d.decisionIds.indexOf(id) !== -1; });
}
function planRunUiDeferForPreview(last) {
  var vals = (last && last.refs && last.refs.seriesValuesByRuleId) || {};
  var ids = [];
  Object.keys(vals).forEach(function (k) { var v = vals[k]; if (planRunUiSeriesDeferrable(v)) ids = ids.concat(v.pendingDecisionIds || []); });
  if (ids.length) planRunUiDeferWrite(last.run.planRunId, last.occurrence.occurrenceId, ids);
}
// Was the workout a decision came from edited in HISTORY (a later version)?
function planRunUiDecisionFromCorrectedWorkout(d) {
  if (!d || !d.workoutId || typeof appDb === 'undefined' || !appDb || !Array.isArray(appDb.workouts) || typeof wcIsCorrected !== 'function') return false;
  // WORKOUT DELETION: every record, deleted ones too.
  var w = (appDb.workoutRecords || appDb.workouts).filter(function (x) { return x && x.id === d.workoutId; })[0];
  return !!(w && wcIsCorrected(w));
}

function planRunUiHandlePreviewClick(event) {
  var btn = event.target.closest ? event.target.closest('[data-planrun-action]') : null;
  if (!btn) return;
  var action = btn.getAttribute('data-planrun-action');
  if (action === 'decision-defer') {
    if (planRunUiLastPreviewRunOccurrence) {
      var lastD = planRunUiLastPreviewRunOccurrence;
      planRunUiDeferForPreview(lastD);
      planRunUiRenderSessionPreviewContent(lastD.run, lastD.occurrence, lastD.refs);
    }
    return;
  }
  if (action === 'decision-approve' || action === 'decision-decline') {
    var lastA = planRunUiLastPreviewRunOccurrence;
    var did = btn.getAttribute('data-decision-id');
    if (lastA && did && typeof planRunFailureUiDecideFromPreview === 'function') {
      var rid = lastA.run.planRunId, oid = lastA.occurrence.occurrenceId;
      planRunFailureUiDecideFromPreview(rid, did, { choice: action === 'decision-approve' ? 'accepted' : 'declined' }, function () { planRunUiOpenSessionPreview(rid, oid); });
    }
    return;
  }
  if (action === 'back') { if (typeof planRunLoggerCancelPendingLaunch === 'function') planRunLoggerCancelPendingLaunch(); if (typeof planRunTmDropGate === 'function') planRunTmDropGate(); showPage('page-home'); return; }
  if (action === 'failure-decisions') { if (planRunUiLastPreviewRunOccurrence && typeof planRunFailureUiOpenForRun === 'function') planRunFailureUiOpenForRun(planRunUiLastPreviewRunOccurrence.run.planRunId); return; }
  if (action === 'open-logger') {
    // Hands the SAME already-verified run/occurrence this screen already
    // has (planRunUiLastPreviewRunOccurrence, stamped by
    // planRunUiRenderSessionPreviewContent below) to a DIFFERENT file's
    // launch function -- no read, no write happens here. See
    // app-plan-run-logger-ui.js's own header for what happens next.
    // REVISION 4: a not-started Session is started first (with its waiting
    // decisions already made on this preview), then opened.
    if (planRunUiLastPreviewRunOccurrence && planRunUiLastPreviewRunOccurrence.occurrence.status === 'pending') {
      planRunUiStartThenOpen(planRunUiLastPreviewRunOccurrence);
      return;
    }
    if (planRunUiLastPreviewRunOccurrence && typeof planRunLoggerLaunch === 'function') {
      var last = planRunUiLastPreviewRunOccurrence;
      var handoff = planRunUiCollectStartingLoads(last.run, last.occurrence);
      if (handoff === false) { planRunUiRenderSessionPreviewContent(last.run, last.occurrence, last.refs); return; }
      var launched = planRunLoggerLaunch(last.run, last.occurrence, handoff, planRunUiLaunchContext(last));
      Promise.resolve(launched).then(function (ok) {
        // Entries are cleared ONLY after a launch that actually used them.
        if (ok === true && planRunUiStartingLoadEntries && handoff && planRunUiStartingLoadEntries.key === handoff.key) { planRunUiStartingLoadEntries = null; return; }
        // START-TIME RECHECK (C1): refused because the context changed while
        // starting -- nothing opened; the entries stay and the preview is
        // redrawn (a weight-unit change is explained by the unit notice).
        if (ok && ok.refused === 'staleHandoff' && planRunUiLastPreviewRunOccurrence === last && typeof document !== 'undefined') {
          var pg = document.getElementById('page-run-session-preview');
          if (pg && pg.classList.contains('active')) planRunUiRenderSessionPreviewContent(last.run, last.occurrence, last.refs);
        }
      });
    }
  }
  if (action === 'clear-starting-loads') { planRunUiClearStartingLoads(); return; }
}
// START CONTEXT (correction round): which preview a Start was tapped on. It
// is current only while that same preview (same opening, account, account
// generation, Run and Session) is still the page on screen.
function planRunUiLaunchContext(last) {
  return { previewEpoch: planRunUiPreviewEpoch, ownerUid: planRunUiCurrentUid(), accountGen: planRunUiAccountGen,
    planRunId: last.run.planRunId, occurrenceId: last.occurrence.occurrenceId, last: last };
}
function planRunUiLaunchContextCurrent(ctx) {
  if (!ctx || typeof document === 'undefined') return false;
  var pg = document.getElementById('page-run-session-preview');
  if (!pg || !pg.classList.contains('active')) return false;
  if (ctx.previewEpoch !== planRunUiPreviewEpoch || ctx.ownerUid !== planRunUiCurrentUid() || ctx.accountGen !== planRunUiAccountGen) return false;
  var last = planRunUiLastPreviewRunOccurrence;
  return !!(last && last === ctx.last && last.run.planRunId === ctx.planRunId && last.occurrence.occurrenceId === ctx.occurrenceId);
}
// Clear: empties every starting-load field on the shown preview (which also
// releases the update hold, C2). Nothing is saved or changed elsewhere.
function planRunUiClearStartingLoads() {
  var last = planRunUiLastPreviewRunOccurrence;
  if (!last) return;
  var e = planRunUiStartingLoadEntriesFor(last.run, last.occurrence);
  e.values = {}; e.units = {}; e.errors = {};
  planRunUiRenderSessionPreviewContent(last.run, last.occurrence, last.refs);
}
function planRunUiStartingLoadsHaveValues(e) {
  return !!(e && e.values && Object.keys(e.values).some(function (k) { return String(e.values[k] == null ? '' : e.values[k]).trim() !== ''; }));
}
// UPDATER PROTECTION (C2): typed starting loads are held against an app
// update reload while the Session preview they belong to is on screen.
// Released by Clear (or emptying every field), a launch that used them,
// leaving the preview, or an account change (planRunUiResetState).
function planRunUiStartingLoadsHeld() {
  if (typeof document === 'undefined') return false;
  var pg = document.getElementById('page-run-session-preview');
  if (!pg || !pg.classList.contains('active')) return false;
  var last = planRunUiLastPreviewRunOccurrence, e = planRunUiStartingLoadEntries;
  if (!last || !e || e.key !== planRunUiStartingLoadKey(last.run, last.occurrence)) return false;
  return planRunUiStartingLoadsHaveValues(e);
}
function planRunUiWirePreviewEvents(el) {
  if (!el || el.__planRunUiWired) return;
  el.addEventListener('click', planRunUiHandlePreviewClick);
  el.addEventListener('input', planRunUiHandlePreviewInput);
  el.__planRunUiWired = true;
}
// ---- PRE-START STARTING LOADS ----------------------------------------------
function planRunUiStartingLoadKey(run, occurrence) {
  return [planRunUiCurrentUid() || '', planRunUiAccountGen, run.planRunId, occurrence.occurrenceId].join('|');
}
function planRunUiAppUnit() { return (typeof planRunLoggerAppWeightUnit === 'function') ? planRunLoggerAppWeightUnit() : ''; }
// The entries for THIS preview's context. A different owner/account
// generation/Run/Session starts empty. Each typed number keeps the unit it
// was typed in (`units`). UNIT CHANGE (correction round): if the weight unit
// changes, the numbers are KEPT exactly as typed, with their original unit,
// as a stale draft -- never reinterpreted in the new unit and never cleared
// automatically. A stale number can't be used: the person retypes it in the
// current unit, clears it, or switches the unit back.
function planRunUiStartingLoadEntriesFor(run, occurrence) {
  var key = planRunUiStartingLoadKey(run, occurrence);
  var e = planRunUiStartingLoadEntries;
  if (!e || e.key !== key) e = planRunUiStartingLoadEntries = { key: key, values: {}, units: {}, errors: {} };
  return e;
}
function planRunUiStartingLoadIsStale(e, aid) {
  var raw = String(e.values[aid] == null ? '' : e.values[aid]).trim();
  return raw !== '' && e.units[aid] !== planRunUiAppUnit();
}
function planRunUiStartingLoadStaleIds(e) { return Object.keys(e.values).filter(function (aid) { return planRunUiStartingLoadIsStale(e, aid); }); }
function planRunUiStartingLoadStaleText(e, aid) {
  return 'Typed in ' + e.units[aid] + ' before your weight unit changed to ' + planRunUiAppUnit() + ', so it can\u2019t be used. Retype it in ' + planRunUiAppUnit() + ', or clear it.';
}
function planRunUiHandlePreviewInput(event) {
  var el = event.target;
  if (!el || !el.getAttribute || !el.hasAttribute('data-planrun-starting-load')) return;
  var last = planRunUiLastPreviewRunOccurrence;
  if (!last) return;
  var entries = planRunUiStartingLoadEntriesFor(last.run, last.occurrence);
  var aid = el.getAttribute('data-planrun-assignment-id');
  entries.values[aid] = el.value;
  entries.units[aid] = planRunUiAppUnit();       // a number typed now is in the current unit
  var field = el.closest ? el.closest('[data-testid="planrun-starting-load"]') : null;
  if (field) {
    var st = field.querySelector('[data-testid="planrun-starting-load-stale"]'); if (st) st.remove();
    var lab = field.querySelector('[data-testid="planrun-starting-load-label"]'); if (lab && lab.getAttribute('data-current-label')) lab.textContent = lab.getAttribute('data-current-label');
  }
  if (!planRunUiStartingLoadStaleIds(entries).length) { var note = document.querySelector('[data-testid="planrun-starting-load-unit-changed"]'); if (note) note.remove(); }
  var clr = document.querySelector('[data-testid="planrun-starting-load-clear"]');
  if (clr) clr.hidden = !planRunUiStartingLoadsHaveValues(entries);
  if (entries.errors[aid]) {
    delete entries.errors[aid];
    var err = field ? field.querySelector('[data-testid="planrun-starting-load-error"]') : null;
    if (err) err.remove();
  }
}
// Validates and packages the typed starting loads for the logger. Empty
// fields are simply left out (weights stay empty). Returns false when a
// typed value is not a usable weight, or was typed in another unit (the
// fields are redrawn with a message), else the hand-off (or null when
// nothing was typed).
function planRunUiCollectStartingLoads(run, occurrence) {
  var entries = planRunUiStartingLoadEntriesFor(run, occurrence);
  if (planRunUiStartingLoadStaleIds(entries).length) return false;
  var unit = planRunUiAppUnit();
  var byAssignmentId = {}, any = false, bad = false;
  entries.errors = {};
  Object.keys(entries.values).forEach(function (aid) {
    var raw = String(entries.values[aid] == null ? '' : entries.values[aid]).trim();
    if (raw === '') return;
    var n = Number(raw);
    if (!isFinite(n) || n <= 0 || n > 5000) { entries.errors[aid] = true; bad = true; return; }
    byAssignmentId[aid] = n; any = true;
  });
  if (bad) return false;
  if (!any) return null;
  return { key: entries.key, ownerUid: planRunUiCurrentUid(), accountGen: planRunUiAccountGen, planRunId: run.planRunId, occurrenceId: occurrence.occurrenceId,
    unit: unit, byAssignmentId: byAssignmentId };
}
function planRunUiOrdinal(n) { return n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : n + 'th'; }
// One optional field for an assignment whose sets would otherwise open with
// an empty weight, labelled with the unit and the exercise occurrence, and
// saying which sets it fills.
function planRunUiStartingLoadFieldHtml(a, exName, position, targets, entries, unitLabel) {
  var nB = targets.blank.length, nW = targets.workingLoad.length;
  var setsWord = function (n) { return n + ' set' + (n === 1 ? '' : 's'); };
  var parts = [];
  if (nB) parts.push(setsWord(nB) + ' with no weight in the plan');
  if (nW) parts.push(setsWord(nW) + ' that use' + (nW === 1 ? 's' : '') + ' your Working Load');
  var help = 'Optional. Fills the ' + parts.join(' and the ') + ', for this workout only. Leave it empty to enter weights as you go.';
  if (nW && targets.workingLoadState === 'unset') help += ' Your Working Load isn\u2019t set yet: your first logged weight becomes it when you finish.';
  if (nW && targets.workingLoadState === 'otherUnit' && targets.reference) help += ' It doesn\u2019t change your recorded Working Load (' + targets.reference.amount + ' ' + targets.reference.unit + ').';
  if (nB && targets.workingLoadState === 'set') help += ' Sets that use your Working Load are already filled from it.';
  var val = entries.values[a.planAssignmentId] == null ? '' : entries.values[a.planAssignmentId];
  var label = 'Starting load (' + unitLabel + ') \u2014 ' + exName + (position ? ' (' + position + ')' : '');
  var stale = planRunUiStartingLoadIsStale(entries, a.planAssignmentId);
  var shownLabel = stale ? 'Starting load (typed in ' + entries.units[a.planAssignmentId] + ') \u2014 ' + exName + (position ? ' (' + position + ')' : '') : label;
  return '<div class="rsp-start-load" data-testid="planrun-starting-load" data-assignment-id="' + escapeHtml(a.planAssignmentId) + '">' +
    '<label class="rsp-start-load-label"><span data-testid="planrun-starting-load-label" data-current-label="' + escapeHtml(label) + '">' + escapeHtml(shownLabel) + '</span>' +
    '<input type="number" inputmode="decimal" step="any" min="0" data-testid="planrun-starting-load-input" data-planrun-starting-load data-planrun-assignment-id="' + escapeHtml(a.planAssignmentId) + '" value="' + escapeHtml(String(val)) + '" placeholder="Leave empty"></label>' +
    '<div class="rsp-start-load-help" data-testid="planrun-starting-load-help">' + escapeHtml(help) + '</div>' +
    (entries.errors[a.planAssignmentId] ? '<div class="rsp-start-load-error" data-testid="planrun-starting-load-error">Enter a weight above 0, or leave it empty.</div>' : '') +
    (stale ? '<div class="rsp-start-load-error" data-testid="planrun-starting-load-stale">' + escapeHtml(planRunUiStartingLoadStaleText(entries, a.planAssignmentId)) + '</div>' : '') +
    '</div>';
}

// ---- In-memory UI state (never persisted; a reload always starts fresh --
// this slice's own "do not assume unsaved logger typing survives reload"
// posture applied to this screen's own navigation/list state too). ---------
var planRunUiState = {
  phase: 'idle',            // idle | loading | ok | empty | integrityConflict | error
  runs: [],
  hasMore: false,
  nextCursor: null,
  loadingMore: false,
  loadMoreError: false,
  expandedRunId: null,      // which run card's OPTIONAL extra detail is currently shown (see planRunUiRenderRunDetail)
  detailByRunId: {},        // planRunId -> {phase, run, occurrence, epoch} | {phase:'error', epoch} etc.
  // USABILITY CORRECTION ADDITION (independent-review finding, this round):
  // which run card's secondary overflow menu (End Run, when idle) is open.
  // Independent of expandedRunId -- the two controls no longer overlap.
  menuOpenRunId: null
};

// ---- Stale-response guarding (independent-review Finding 3) ---------------
// Three independent surfaces can each have an async request in flight:
// the list (first page + "load more" share one surface, since a page-2
// response only ever makes sense appended to the page-1 response that
// preceded it), a per-Run detail fetch (one epoch counter shared across all
// Runs, but compared against the epoch stamped into THAT Run's own
// `detailByRunId` entry, so two different Runs' requests can never collide
// with each other), and the read-only Session preview (one screen, so one
// counter). Each surface gets its own monotonically-increasing "epoch": a
// request captures the surface's epoch value and the signed-in UID at the
// moment it starts, and its resolution handler is allowed to touch the
// screen or in-memory state ONLY if, at resolution time, (a) the capability
// is still enabled, (b) the signed-in UID still matches the UID captured at
// request-start, and (c) the surface's epoch (or, for detail, the specific
// Run's stamped epoch) still matches what was captured -- i.e. no newer
// request for that same surface has superseded it. A later request for the
// same surface always bumps the epoch, so an older in-flight response can
// never overwrite a newer one, and an owner change always fails the UID
// check even without an epoch bump. This adds no new persistence write and
// no new state-management layer -- it is a guard purely around applying
// already-existing async results to already-existing in-memory state.
// LOGGER-FINISH SLICE ADDITION -- the exact {run, occurrence} pair last
// rendered onto the read-only preview screen, so its new "Open Logger"
// control can hand off the SAME already-verified objects (no re-fetch) to
// planRunLoggerLaunch. Cleared by every preview-screen entry point below
// before a new fetch begins, so a stale pair can never be handed off after
// a newer request has superseded it (guarded the same way every other
// preview state already is -- see planRunUiIsPreviewResponseCurrent).
var planRunUiLastPreviewRunOccurrence = null;
// PRE-START STARTING LOADS: what the person typed into a Session preview's
// optional starting-load fields -- in memory only, kept across redraws of
// the SAME preview (owner, account generation, Run, Session and weight
// unit), discarded for any other context and on every account change.
var planRunUiStartingLoadEntries = null;   // { key, values: {planAssignmentId: text}, errors: {planAssignmentId: true} }
var planRunUiAccountGen = 0;
var planRunUiListEpoch = 0;          // list surface: first page + next page
var planRunUiDetailEpochCounter = 0; // detail surface: shared counter, compared per-Run (see above)
var planRunUiPreviewEpoch = 0;       // Session-preview surface
var planRunUiLastKnownOwnerUid;      // undefined until first observed -- deliberately distinct from null (signed out)

// ---- POST-FINISH AUTHORITATIVE-STATE GUARD (live Stage 3 smoke finding) ----
// A successful Finish is the one moment this screen KNOWS a fact for certain:
// that Session (occurrence) of that Run is no longer remaining work -- the
// Finish transaction removed it from the Run's remainingOccurrenceIds in the
// same atomic commit that completed it (and completed the Run if it was the
// last one). The reads TRAIN then makes (the active-Run list and each Run's
// Session detail) are ordinary, cache-eligible Firestore reads that are not
// guaranteed to reflect a transaction the instant it commits. Previously
// TRAIN rendered whatever those reads returned, so a read that had not yet
// caught up showed the just-finished Session as the "Next Session" (In
// Progress / Completed), or a completed Run as still active, with nothing
// ever re-reading it. Now planRunLoggerFinishCommit records the committed
// fact here (planRunUiNoteFinishCommitted) BEFORE it refreshes TRAIN, and any
// list or detail result that contradicts it is treated as not-yet-current:
// TRAIN keeps showing its existing loading state and re-reads (bounded,
// increasing delays); if the reads still disagree after the last attempt it
// shows the existing honest "Couldn't load" + Retry state. A just-finished
// Session is never presented as current.
//
// PAGINATION CORRECTION (independent review): the active-Run list is paged
// (20 per page, ordered by startedAt then planRunId, no limit on active
// Runs), so a guarded Run can be on page two or later. Absence from an
// INCOMPLETE first page proves nothing. Each guard therefore records whether
// the commit has been PROVEN reflected (`verified`), and proof comes only
// from authoritative evidence:
//   - an agreeing copy of that Run (listed on any page without the finished
//     Session, or a Session detail read that agrees), or
//   - absence from a COMPLETE list (no further page exists), or
//   - when page one is incomplete and the Run is not on it, ONE targeted
//     read of that Run (planRunUiProveGuardedRuns): it has moved on, or it is
//     no longer active (completed/ended).
// Page one is not shown until every unproven guard is proven; every later
// page is checked the same way before it is appended. A guard is never
// deleted before proof; a proven guard stays (cheaply) as a filter for the
// rest of the signed-in session, because a finished Session can never
// become remaining work again and a completed Run can never become active
// again -- so it can only ever hide data that predates the commit. All
// guards are cleared on any owner change (planRunUiResetState).
var planRunUiJustFinishedByRunId = {};   // planRunId -> { occurrenceId committed by Finish, verified }
var planRunUiAuthoritativeAttempts = 0;  // first-page rechecks spent while any guard is unproven
var planRunUiNextPageAttempts = 0;       // rechecks spent on the current Load More
var PLAN_RUN_UI_AUTHORITATIVE_RETRY_DELAYS_MS = [300, 600, 1200, 2400, 4800];
function planRunUiNoteFinishCommitted(planRunId, occurrenceId) {
  if (typeof planRunId !== 'string' || typeof occurrenceId !== 'string') return;
  planRunUiJustFinishedByRunId[planRunId] = { occurrenceId: occurrenceId, verified: false };
  planRunUiAuthoritativeAttempts = 0;
}
function planRunUiGuardFor(planRunId) {
  return Object.prototype.hasOwnProperty.call(planRunUiJustFinishedByRunId, planRunId) ? planRunUiJustFinishedByRunId[planRunId] : null;
}
function planRunUiMarkGuardVerified(planRunId) {
  var g = planRunUiGuardFor(planRunId);
  if (g) g.verified = true;
  if (!planRunUiUnverifiedGuardIds().length) planRunUiAuthoritativeAttempts = 0;
}
function planRunUiUnverifiedGuardIds() {
  return Object.keys(planRunUiJustFinishedByRunId).filter(function (id) { return !planRunUiJustFinishedByRunId[id].verified; });
}
// True when this Run document (from any list page or from a detail read)
// still lists the just-finished Session as next or remaining work -- i.e. it
// predates the committed Finish.
function planRunUiRunContradictsFinish(run) {
  var g = run ? planRunUiGuardFor(run.planRunId) : null;
  if (!g) return false;
  return run.nextOccurrenceId === g.occurrenceId ||
    (Array.isArray(run.remainingOccurrenceIds) && run.remainingOccurrenceIds.indexOf(g.occurrenceId) !== -1);
}
// Page one is incomplete and these guarded Runs are not on it: read each one
// directly (the same read-only 'display' read used for a Session detail,
// addressed to the finished Session, which always exists). The page is
// shown only when every one is proven; any contradicting, unreadable or
// failed read is treated as not-yet-current (bounded rechecks, then the
// existing error + Retry). Responses that a newer list read or an owner
// change has superseded are dropped.
function planRunUiProveGuardedRuns(result, ids) {
  var epoch = planRunUiListEpoch;
  var uid = planRunUiCurrentUid();
  var pending = ids.length;
  var failed = false;
  planRunUiState = Object.assign(planRunUiState, { phase: 'loading', runs: [], detailByRunId: {} });
  planRunUiRenderSection();
  function current() { return planRunUiIsListResponseCurrent(epoch, uid); }
  function settleOne(ok) {
    if (!current()) return;
    if (!ok) failed = true;
    if (--pending > 0) return;
    if (failed) { planRunUiRetryUntilAuthoritative(); return; }
    planRunUiAcceptFirstPage(result);
  }
  ids.forEach(function (id) {
    var g = planRunUiGuardFor(id);
    var p;
    try {
      p = fsPlanRunPersistence.fsPlanRunReadForDisplay({ ownerUid: uid, planRunId: id, occurrenceId: g.occurrenceId, mode: 'display' });
    } catch (err) { settleOne(false); return; }
    p.then(function (r) {
      if (!current()) return;
      if (!r || r.outcome !== 'verified' || !r.run || planRunUiRunContradictsFinish(r.run)) { settleOne(false); return; }
      // Agreeing copy: the Run has moved on (still active, finished Session
      // removed) or is no longer active (completed/ended). Either proves it.
      planRunUiMarkGuardVerified(id);
      settleOne(true);
    }).catch(function () { settleOne(false); });
  });
}
// Called with a contradicting read: schedules the next list re-read (which
// also re-reads every Session detail) or, after the last attempt, shows the
// existing error + Retry. Returns nothing; the caller has already decided not
// to render the contradicting data.
function planRunUiRetryUntilAuthoritative() {
  var attempt = planRunUiAuthoritativeAttempts++;
  if (attempt >= PLAN_RUN_UI_AUTHORITATIVE_RETRY_DELAYS_MS.length) {
    planRunUiAuthoritativeAttempts = 0;
    planRunUiState = Object.assign(planRunUiState, { phase: 'error', runs: [], detailByRunId: {} });
    planRunUiRenderSection();
    return;
  }
  planRunUiState = Object.assign(planRunUiState, { phase: 'loading', runs: [], detailByRunId: {} });
  planRunUiRenderSection();
  var scheduledEpoch = planRunUiListEpoch;
  var scheduledUid = planRunUiCurrentUid();
  setTimeout(function () {
    // Skip if anything newer already re-read the list, or the owner changed.
    if (scheduledEpoch !== planRunUiListEpoch || planRunUiCurrentUid() !== scheduledUid) return;
    planRunUiFetchFirstPage();
  }, PLAN_RUN_UI_AUTHORITATIVE_RETRY_DELAYS_MS[attempt]);
}

function planRunUiCurrentUid() {
  return (typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || null;
}

function planRunUiIsListResponseCurrent(epoch, expectedUid) {
  return planRunUiCapabilityEnabled() && epoch === planRunUiListEpoch && planRunUiCurrentUid() === expectedUid;
}

function planRunUiIsDetailResponseCurrent(planRunId, epoch, expectedUid) {
  var entry = planRunUiState.detailByRunId[planRunId];
  return planRunUiCapabilityEnabled() && !!entry && entry.epoch === epoch && planRunUiCurrentUid() === expectedUid;
}

function planRunUiIsPreviewResponseCurrent(epoch, expectedUid) {
  return planRunUiCapabilityEnabled() && epoch === planRunUiPreviewEpoch && planRunUiCurrentUid() === expectedUid;
}

// Clears every previously rendered Run row and every in-memory per-Run/
// preview detail. Bumps the list and preview epochs too, so any request
// already in flight for the previous owner is also refused by the epoch
// check even in a case where the UID check alone would not have caught it.
// Does NOT touch the Home section's own rendered DOM (`#planrun-home-
// section`) -- callers that are not immediately followed by a render call
// (i.e. `planRunUiResetForOwner` below) must clear that themselves.
function planRunUiResetState() {
  planRunUiState = { phase: 'idle', runs: [], hasMore: false, nextCursor: null, loadingMore: false, loadMoreError: false, expandedRunId: null, detailByRunId: {}, menuOpenRunId: null };
  planRunUiJustFinishedByRunId = {};
  planRunUiChosen = {};                         // CHOOSE SESSION: in-memory chosen Sessions
  if (typeof planRunFailureUi !== 'undefined' && planRunFailureUi) planRunFailureUi.mandatory = null;   // FINAL-SESSION INCREASE: never carried across accounts
  if (typeof planRunFailureUiStartupDoneFor !== 'undefined') planRunFailureUiStartupDoneFor = null;
  if (typeof planRunFailureUiDiscReset === 'function') planRunFailureUiDiscReset();   // FINAL-SESSION CHECK: restarts for the new account
  planRunUiAuthoritativeAttempts = 0;
  planRunUiNextPageAttempts = 0;
  planRunUiListEpoch++;
  planRunUiPreviewEpoch++;
  planRunUiLastPreviewRunOccurrence = null;
  planRunUiStartingLoadEntries = null;
  planRunUiAccountGen++;
  if (typeof planRunChoiceUiResetForAuthChange === 'function') planRunChoiceUiResetForAuthChange();
  if (typeof planRunPendingSaves !== 'undefined') { planRunPendingSaves.epoch++; planRunPendingSaves.items = []; planRunPendingSaves.loaded = false; planRunPendingSaves.message = null; }
  planRunUiMenuRunId = null;
  var previewEl = (typeof document !== 'undefined') ? document.getElementById('page-run-session-preview') : null;
  if (previewEl) previewEl.innerHTML = '';
}

// ---- Auth-transition reset entry point (independent-review correction: an
// account-change gap remained even with the guards above). -----------------
// `planRunUiRenderHomeSection()`'s own owner-change check below only runs
// when something actually calls it -- in the real app that is `renderHome()`,
// called from `app-core.js`'s `auth.onAuthStateChanged` handler only after
// that handler has already made `#app` visible and has already started (and,
// for the sign-in path, awaited most of) the new owner's own asynchronous
// init. In that window, the PREVIOUS owner's Run list or Session preview
// markup could still be sitting in `#planrun-home-section`/
// `#page-run-session-preview`'s own DOM, visible underneath the now-visible
// `#app`.
//
// This function is the fix: `app-core.js` calls it SYNCHRONOUSLY, at the
// very top of every `onAuthStateChanged` transition (sign-out, sign-in, or
// account switch) -- before `#app` is made visible and before any new
// owner's async init begins -- passing the new owner's uid (or `null` on
// sign-out). It is now the PRIMARY auth boundary for this UI: it clears the
// Home section's own rendered markup directly (something
// `planRunUiResetState()` alone does not do, since nothing else is
// guaranteed to render synchronously afterward here), clears the Session
// preview's markup and in-memory list/detail state via `planRunUiResetState()`,
// bumps every request epoch, and records the new owner so a later
// `planRunUiRenderHomeSection()` call (still kept below, as a defensive
// backstop only -- e.g. for a render path this function is somehow not
// wired ahead of) recognizes the owner as already synced and does not need
// to redundantly reset again, while still correctly detecting and resetting
// for any FURTHER owner change it observes on its own.
function planRunUiResetForOwner(uid) {
  planRunUiLastKnownOwnerUid = uid;
  planRunUiResetState();
  // CAROUSEL INTEGRATION: Run cards now live in the shared carousel, so the
  // carousel's cards and dots are blanked here too, together with the
  // status line (app-core.js's resetLegacyProgramsForAuthChange, called in
  // the same synchronous auth step, clears the legacy side and the
  // remembered selection).
  ['planrun-carousel-status', 'home-program-carousel', 'home-carousel-dots'].forEach(function (id) {
    var homeEl = (typeof document !== 'undefined') ? document.getElementById(id) : null;
    if (homeEl) homeEl.innerHTML = '';
  });
}

// ---- Entry point, called additively from renderHome() (app-core.js). -----
function planRunUiRenderHomeSection() {
  var el = document.getElementById('planrun-carousel-status');
  if (!el) return; // markup absent (e.g. an older cached page) -- fail silent, never throw from a render hook
  planRunUiWireHomeSectionEvents(document.getElementById('home-program-section'));
  var ownerUid = planRunUiCurrentUid();
  if (ownerUid !== planRunUiLastKnownOwnerUid) {
    // DEFENSIVE BACKSTOP ONLY -- the primary auth boundary is
    // `planRunUiResetForOwner`, called synchronously from the real
    // `auth.onAuthStateChanged` handler (app-core.js) before this section
    // could ever be asked to render for a new owner. This still catches
    // the case (e.g. a render path reached before that wiring runs) where
    // this section renders for an owner it has not already been told
    // about -- clearing everything from the previous owner before any
    // fetch for the (possibly new) owner begins or anything is shown.
    planRunUiLastKnownOwnerUid = ownerUid;
    planRunUiResetState();
    el.innerHTML = '';
    planRunUiRenderSection();
  }
  if (!planRunUiCapabilityEnabled()) {
    // Disabled: render nothing, and -- critically -- never call
    // fsPlanRunListActiveRuns at all. Also resets any stale in-memory state
    // from a prior enabled session (e.g. a test that flipped the override
    // off again) so a disabled reload never shows stale rows.
    el.innerHTML = '';
    planRunUiResetState();
    planRunUiRenderSection();
    return;
  }
  planRunUiFetchFirstPage();
}

// ---- Fetching -------------------------------------------------------------
function planRunUiFetchFirstPage() {
  if (!planRunUiCapabilityEnabled()) return;
  var ownerUid = planRunUiCurrentUid();
  if (!ownerUid) { planRunUiState = Object.assign(planRunUiState, { phase: 'error' }); planRunUiRenderSection(); return; }
  // FINAL-SESSION INCREASE: after every sign-in / app start, the account's
  // completed Runs are checked on the server for an increase still waiting
  // (once per account per app start; independent of this list's own result).
  if (typeof planRunFailureUiStartupCheck === 'function') planRunFailureUiStartupCheck();
  var epoch = ++planRunUiListEpoch;
  var expectedUid = ownerUid;
  planRunUiState = Object.assign(planRunUiState, { phase: 'loading' });
  planRunUiRenderSection();
  var p;
  try {
    p = fsPlanRunPersistence.fsPlanRunListActiveRuns(ownerUid, { cursor: null });
  } catch (err) {
    planRunUiState = Object.assign(planRunUiState, { phase: 'error' });
    planRunUiRenderSection();
    return;
  }
  p.then(function (result) {
    if (!planRunUiIsListResponseCurrent(epoch, expectedUid)) return; // superseded/owner changed -- drop silently
    planRunUiApplyFirstPageResult(result);
  }).catch(function (err) {
    if (!planRunUiIsListResponseCurrent(epoch, expectedUid)) return;
    // A thrown CanonicalPlanRun*Error (authorization/unavailable/persistence)
    // -- the existing TRAIN error state with retry, per spec §3A.2.9.
    planRunUiState = Object.assign(planRunUiState, { phase: 'error' });
    planRunUiRenderSection();
  });
}

function planRunUiApplyFirstPageResult(result) {
  if (!result || typeof result.outcome !== 'string') {
    planRunUiState = Object.assign(planRunUiState, { phase: 'error' });
  } else if (result.outcome === 'ok') {
    // POST-FINISH AUTHORITATIVE-STATE GUARD: a list that still shows a
    // just-finished Session as remaining work predates the committed Finish
    // -- never render it; re-read instead (see the guard's header above).
    if (result.runs.some(planRunUiRunContradictsFinish)) { planRunUiRetryUntilAuthoritative(); return; }
    // PAGINATION CORRECTION: a guarded Run listed on this page without the
    // finished Session is proven. A guarded Run NOT on this page is proven
    // absent only if this page is the complete list; otherwise it is read
    // directly before anything is shown.
    var unproven = planRunUiUnverifiedGuardIds().filter(function (id) {
      if (result.runs.some(function (r) { return r.planRunId === id; })) { planRunUiMarkGuardVerified(id); return false; }
      if (!result.hasMore) { planRunUiMarkGuardVerified(id); return false; }
      return true;
    });
    if (unproven.length) { planRunUiProveGuardedRuns(result, unproven); return; }
    planRunUiAcceptFirstPage(result);
    return;
  } else if (result.outcome === 'integrityConflict') {
    // §3A.2.2: a distinct state, no Start/Resume/Choose-Session affordance
    // against anything on this section while it is showing.
    planRunUiState = Object.assign(planRunUiState, { phase: 'integrityConflict', runs: [], hasMore: false, nextCursor: null });
  } else {
    // invalidInput/invalidCursor on a FIRST page (cursor is always null
    // here, so invalidCursor should not be reachable from this call site --
    // treated as the same error state if it somehow occurs, never silently
    // ignored).
    planRunUiState = Object.assign(planRunUiState, { phase: 'error' });
  }
  planRunUiRenderSection();
}

// Renders an accepted first page (every guard proven): the unchanged
// pre-existing "ok" handling.
function planRunUiAcceptFirstPage(result) {
  planRunUiNextPageAttempts = 0;
  planRunUiState = Object.assign(planRunUiState, {
    phase: result.runs.length ? 'ok' : 'empty',
    runs: result.runs,
    hasMore: !!result.hasMore,
    nextCursor: result.hasMore ? result.nextCursor : null,
    loadingMore: false,
    loadMoreError: false,
    // POST-FINISH STALE-TRAIN CORRECTION: a fresh first-page list is the
    // authoritative re-read, so every per-Run Session detail cached under
    // the PREVIOUS list is discarded here and re-read below. Previously
    // this cache was keyed by planRunId only and never invalidated, so
    // after a successful Finish (which advances the Run's
    // nextOccurrenceId) the refreshed list was paired with the OLD
    // occurrence's cached detail -- the just-finished Session kept
    // showing "In Progress" until an app restart cleared memory. Any
    // still-in-flight older detail response is dropped by the existing
    // per-Run epoch check (its entry no longer exists / carries a newer
    // epoch). A plain re-render of the section never reaches this line,
    // so re-rendering alone still never refetches.
    detailByRunId: {}
  });
  // USABILITY CORRECTION (independent-review finding, this round): kick
  // off each new Run's own detail read automatically, the instant the
  // list itself resolves -- never waiting for a "View" click. See
  // planRunUiEnsureRunDetailLoaded's own header for exactly why this is
  // safe alongside the existing, unchanged toggle mechanism.
  result.runs.forEach(function (r) { planRunUiEnsureRunDetailLoaded(r.planRunId); });
  planRunUiRenderSection();
}

function planRunUiFetchNextPage() {
  if (!planRunUiCapabilityEnabled() || !planRunUiState.hasMore || planRunUiState.loadingMore) return;
  var ownerUid = planRunUiCurrentUid();
  if (!ownerUid) return;
  var epoch = ++planRunUiListEpoch;
  var expectedUid = ownerUid;
  planRunUiState.loadingMore = true;
  planRunUiState.loadMoreError = false;
  planRunUiRenderSection();
  var cursor = planRunUiState.nextCursor;
  var p;
  try {
    p = fsPlanRunPersistence.fsPlanRunListActiveRuns(ownerUid, { cursor: cursor });
  } catch (err) {
    planRunUiState.loadingMore = false;
    planRunUiState.loadMoreError = true;
    planRunUiRenderSection();
    return;
  }
  p.then(function (result) {
    if (!planRunUiIsListResponseCurrent(epoch, expectedUid)) return; // superseded/owner changed -- drop silently
    if (!result || typeof result.outcome !== 'string' || (result.outcome !== 'ok' && result.outcome !== 'integrityConflict')) {
      planRunUiState.loadingMore = false;
      planRunUiState.loadMoreError = true;
      planRunUiRenderSection();
      return;
    }
    if (result.outcome === 'integrityConflict') {
      // §3A.2.9: an integrity conflict on ANY page -- first or subsequent --
      // replaces the ENTIRE list, never just withholding the new page.
      planRunUiState = Object.assign(planRunUiState, { phase: 'integrityConflict', runs: [], hasMore: false, nextCursor: null, loadingMore: false, loadMoreError: false });
      planRunUiRenderSection();
      return;
    }
    // PAGINATION CORRECTION: every later page is checked before it is
    // appended. A page that still lists a just-finished Session (or a Run
    // whose final Session was finished) as remaining work predates the
    // commit: it is never shown; "Loading more…" stays up while it is
    // re-read with the same bounded delays, then the existing "Couldn't load
    // more" + Load more state.
    if (result.runs.some(planRunUiRunContradictsFinish)) {
      var attempt = planRunUiNextPageAttempts++;
      if (attempt >= PLAN_RUN_UI_AUTHORITATIVE_RETRY_DELAYS_MS.length) {
        planRunUiNextPageAttempts = 0;
        planRunUiState.loadingMore = false;
        planRunUiState.loadMoreError = true;
        planRunUiRenderSection();
        return;
      }
      var recheckEpoch = planRunUiListEpoch;
      setTimeout(function () {
        if (recheckEpoch !== planRunUiListEpoch || planRunUiCurrentUid() !== expectedUid) return;
        planRunUiState.loadingMore = false; // let planRunUiFetchNextPage run again (it re-sets it)
        planRunUiFetchNextPage();
      }, PLAN_RUN_UI_AUTHORITATIVE_RETRY_DELAYS_MS[attempt]);
      return;
    }
    planRunUiNextPageAttempts = 0;
    result.runs.forEach(function (r) { if (planRunUiGuardFor(r.planRunId)) planRunUiMarkGuardVerified(r.planRunId); });
    planRunUiState.runs = planRunUiState.runs.concat(result.runs);
    planRunUiState.hasMore = !!result.hasMore;
    planRunUiState.nextCursor = result.hasMore ? result.nextCursor : null;
    planRunUiState.loadingMore = false;
    planRunUiState.loadMoreError = false;
    // USABILITY CORRECTION (independent-review finding, this round): same
    // eager detail load as the first page, applied to this newly-appended
    // page's own Runs.
    result.runs.forEach(function (r) { planRunUiEnsureRunDetailLoaded(r.planRunId); });
    planRunUiRenderSection();
  }).catch(function (err) {
    if (!planRunUiIsListResponseCurrent(epoch, expectedUid)) return;
    // §3A.2.9: a next-page failure leaves already-rendered rows in place
    // and shows an inline "couldn't load more" affordance -- never replaces
    // the existing list with the ordinary error state.
    planRunUiState.loadingMore = false;
    planRunUiState.loadMoreError = true;
    planRunUiRenderSection();
  });
}

function planRunUiRetry() {
  planRunUiFetchFirstPage();
}

// ---- Rendering: Run cards inside the Active Programs carousel ------------
// Every state change in this file still calls planRunUiRenderSection(); it
// now repaints the shared carousel (app-core.js renderHomeCarousel), which
// asks this file for the Run cards to show (planRunUiCarouselRuns) and to
// draw the list's status line (planRunUiRenderCarouselStatus).
function planRunUiRenderSection() {
  planRunUiWireHomeSectionEvents(document.getElementById('home-program-section'));
  if (typeof renderHomeCarousel === 'function') renderHomeCarousel();
  else planRunUiRenderCarouselStatus();
}

// The Runs to show as cards: only an accepted list ('ok' -- every post-Finish
// guard already proven), only for the owner this state belongs to. While
// loading, after an error, or on an integrity conflict, none are shown (no
// stale cards); the status line explains instead.
function planRunUiCarouselRuns() {
  if (!planRunUiCapabilityEnabled()) return [];
  if (planRunUiCurrentUid() !== planRunUiLastKnownOwnerUid) return [];
  return planRunUiState.phase === 'ok' ? planRunUiState.runs.slice() : [];
}

// True once the Run list is known (or the capability is off), so the
// carousel may honestly say "No Active Programs" when nothing is active.
function planRunUiCarouselSettled() {
  if (!planRunUiCapabilityEnabled()) return true;
  return planRunUiState.phase === 'ok' || planRunUiState.phase === 'empty';
}

// The Run list's own loading / error / Retry / integrity / "Load more" line,
// under the carousel. Not a card and not a dot.
function planRunUiRenderCarouselStatus() {
  var el = document.getElementById('planrun-carousel-status');
  if (!el) return;
  if (!planRunUiCapabilityEnabled() || planRunUiCurrentUid() !== planRunUiLastKnownOwnerUid) { el.innerHTML = ''; return; }
  var html = '';
  if (planRunUiState.phase === 'loading') {
    html += '<div class="planrun-loading" style="padding:10px 2px;color:var(--text2)">Loading active Program Runs…</div>';
  } else if (planRunUiState.phase === 'error') {
    html += '<div class="planrun-error" style="padding:12px 14px;margin-top:8px;border:1px solid var(--border,#ccc);border-radius:8px">'
      + '<div style="margin-bottom:8px">Couldn’t load your active Program Runs.</div>'
      + '<button class="btn btn-secondary btn-sm" data-planrun-action="retry">Retry</button>'
      + '</div>';
  } else if (planRunUiState.phase === 'integrityConflict') {
    html += '<div class="planrun-integrity-conflict" style="padding:12px 14px;margin-top:8px;border:1px solid var(--border,#ccc);border-radius:8px">'
      + '<div style="margin-bottom:8px">We found a problem with your active Program data and can’t show it safely right now.</div>'
      + '<button class="btn btn-secondary btn-sm" data-planrun-action="retry">Retry</button>'
      + '</div>';
  } else if (planRunUiState.phase === 'ok' && planRunUiState.hasMore) {
    html += '<div style="padding:8px 2px 0">';
    if (planRunUiState.loadingMore) {
      html += '<span style="color:var(--text2)">Loading more…</span>';
    } else {
      html += '<button class="btn btn-secondary btn-sm" data-planrun-action="load-more">Load more</button>';
      if (planRunUiState.loadMoreError) {
        html += ' <span style="color:#b00">Couldn’t load more, try again.</span>';
      }
    }
    html += '</div>';
  }
  // 'idle' and 'empty': nothing here (the carousel itself shows any cards,
  // or "No Active Programs" when there are none of either kind).
  el.innerHTML = html;
}

// VISUAL-ALIGNMENT CORRECTION: a Run card is drawn with the SAME template as
// a legacy active-Program card (app-core.js homeCarouselCardHtml) -- same
// classes, same structure, no inline card styles of its own:
//   session label  -- the Run's next Session ("Week 2 • Bench Day")
//   program name   -- the Run's own name
//   •••            -- the same menu button and the same dropdown menu
//                     (End Run lives there, as before in the ⋯ menu)
//   progress       -- "N% Complete" + bar, from the Run's own counts
//                     (totalOccurrenceCount / remainingOccurrenceIds), with
//                     "In Progress" appended while its Session is open
//   dots           -- the same dot row
// The card's primary action is the legacy card's: tapping the card opens the
// next Session -- Start Session (pending) or Resume (in progress) -- through
// the SAME unchanged entry points (data-planrun-action="start-session" /
// "resume", routed by planRunUiHandleHomeSectionClick). While the Session
// is loading, can't be shown safely, or Start is blocked by an End attempt,
// the card has no action. End Run recovery states (pending, uncertain,
// rejected, blocked by an open Session...) stay visible inside the card,
// exactly as before -- never behind a menu.
function planRunUiRunCardSessionLabel(occ) {
  var ns = occ && occ.nameSnapshot;
  if (typeof ns === 'string' && ns) return ns;
  var mc = (ns && typeof ns.microcycleName === 'string' && ns.microcycleName) ? ns.microcycleName : '';
  var sess = (ns && typeof ns.sessionName === 'string' && ns.sessionName) ? ns.sessionName : '';
  if (mc && sess) return mc + ' • ' + sess;
  return sess || mc || 'Next Session';
}
function planRunUiRenderRunCard(run, dotsHtml) {
  var detail = planRunUiState.detailByRunId[run.planRunId];
  var runIdAttr = escapeHtml(run.planRunId);
  var name = escapeHtml(run.nameSnapshot || run.planTemplateId || 'Program Run');
  var total = Number.isInteger(run.totalOccurrenceCount) && run.totalOccurrenceCount > 0 ? run.totalOccurrenceCount : 0;
  var remaining = Array.isArray(run.remainingOccurrenceIds) ? run.remainingOccurrenceIds.length : total;
  var pct = total > 0 ? Math.max(0, Math.min(100, Math.round(((total - remaining) / total) * 100))) : 0;

  // END RUN (app-plan-run-end-ui.js, untouched): the plain idle "End Run"
  // control moves into the ••• dropdown; every other state it returns is a
  // real recovery/safety state and stays inline, inside the card.
  var endHtml = (typeof planRunEndRenderControl === 'function') ? planRunEndRenderControl(run) : '';
  var endIsPlainIdleButton = endHtml.indexOf('data-testid="planrun-end-run-btn"') !== -1;

  var sessionLabel, action = null, occId = '', inProgress = false, extra = '';
  if (!detail || detail.phase === 'loading') {
    sessionLabel = 'Loading Session…';
  } else if (detail.phase === 'noNextOccurrence') {
    sessionLabel = 'No upcoming Session';
  } else if (detail.phase === 'error' || detail.phase === 'unverified') {
    sessionLabel = 'Session unavailable';
    extra += '<div data-testid="planrun-session-unavailable" style="font-size:13px;color:#b00">This Session can’t be shown safely right now.</div>';
  } else {
    var occ = detail.occurrence;
    // CHOOSE SESSION (follow-up 1): a Session chosen out of order and still
    // in progress is what the card resumes; otherwise the card shows the
    // oldest unfinished Session, as before.
    var chosenOcc = planRunUiChosenInProgress(run.planRunId, occ);
    if (chosenOcc) occ = chosenOcc;
    occId = occ.occurrenceId || '';
    sessionLabel = escapeHtml(planRunUiRunCardSessionLabel(occ));
    if (occ.status === 'inProgress') { action = 'resume'; inProgress = true; }
    else if (occ.status === 'pending') {
      // SAFETY CORRECTION (unchanged rule): never offer Start Session while
      // an End attempt for this SAME Run is pending/uncertain;
      // planRunUiStartSession enforces this independently too.
      if (typeof planRunEndBlocksNewWorkoutForRun === 'function' && planRunEndBlocksNewWorkoutForRun(run.planRunId)) {
        extra += '<div data-testid="planrun-start-session-blocked" data-planrun-run-id="' + runIdAttr + '" style="font-size:13px;color:var(--text2)">This Program Run is being ended — Start Session is unavailable until that finishes.</div>';
      } else {
        action = 'start-session';
      }
    }
  }
  if (endHtml && !endIsPlainIdleButton) extra += endHtml;
  // FAILURE RECOMMENDATIONS: decisions waiting (after a miss, or a proposed
  // increase). The card shows NO decision button or bar (approved design):
  // waiting decisions are reachable from ••• > Review decisions, and are
  // presented automatically when the next Session is opened, where they must
  // be resolved before Start Workout (revision 4). Counting them here is still
  // needed: the ••• menu offers "Review decisions" from this count.
  if (typeof planRunFailureUiEnabled === 'function' && planRunFailureUiEnabled()) {
    planRunFailureUiEnsureCount(run.planRunId, planRunUiListEpoch);
  }

  // RELEASE B: a Working Load still waiting to be chosen (optional).
  if (typeof planRunChoiceUiEnsureCount === 'function') {
    planRunChoiceUiEnsureCount(run.planRunId, planRunUiListEpoch);
    if (planRunChoiceUiPendingCount(run.planRunId) > 0) {
      extra += '<button type="button" class="btn fr-card-btn" data-testid="planrun-wl-choice-btn" data-planrun-action="wl-choice" data-planrun-run-id="' + runIdAttr + '">Choose your Working Load</button>';
    }
  }
  // RELEASE B -- LEGACY RUNS (spec 6): started before progression approvals.
  if (detail && detail.occurrence && planRunUiIsLegacyOccurrence(detail.occurrence)) {
    extra += '<div data-testid="planrun-legacy-note" style="font-size:13px;color:var(--text2)">Started before progression approvals. To use current progression rules, End this Program and start it again from PLAN.</div>';
  }

  var cardAttrs = 'data-testid="planrun-carousel-card" data-carousel-key="' + escapeHtml('run:' + run.planRunId) + '" data-planrun-run-id="' + runIdAttr + '"';
  if (action) {
    cardAttrs += ' data-planrun-action="' + action + '" data-planrun-occurrence-id="' + escapeHtml(occId) + '" role="button" aria-label="' + (action === 'resume' ? 'Resume Session' : 'Start Session') + ': ' + name + '"';
  }
  var menuButton = endIsPlainIdleButton
    ? '<button class="prog-card-menu-btn" data-testid="planrun-overflow-btn" data-planrun-action="open-menu" data-planrun-run-id="' + runIdAttr + '" title="Program options">•••</button>'
    : '';
  return homeCarouselCardHtml({
    extraClass: 'planrun-card planrun-carousel-card',
    cardAttrs: cardAttrs,
    sessionLabel: sessionLabel,
    name: name,
    menuButton: menuButton,
    progressPct: pct,
    progressLabel: pct + '% Complete' + (inProgress ? ' • In Progress' : ''),
    dotsHtml: dotsHtml || '',
    extraHtml: extra ? '<div class="prog-card-extra">' + extra + '</div>' : ''
  });
}

// The Run card's ••• opens the SAME dropdown the legacy card's ••• opens
// (app-core.js showDropdown). The dropdown's item markup is built from
// executable strings, so a Run id (which may legally contain quotes) is
// never written into it: the id is held here and the item calls a fixed,
// argument-free function.
var planRunUiMenuRunId = null;
function planRunUiOpenRunMenu(btn, planRunId) {
  if (typeof showDropdown !== 'function') return;
  planRunUiMenuRunId = planRunId;
  // FOLLOW-UP 1: Choose Session and Open Template are back in the menu (as
  // on the older program card); Review decisions appears while a decision
  // is waiting (proposed increases no longer have a card button).
  var items = [
    { label: 'Choose Session', icon: '☰', action: 'planRunUiMenuChooseSession()' },
    { label: 'Open Template', icon: '→', action: 'planRunUiMenuOpenTemplate()' }
  ];
  if (typeof planRunFailureUiPendingCount === 'function' && planRunFailureUiPendingCount(planRunId) > 0) {
    items.push({ label: 'Review decisions', icon: '✓', action: 'planRunUiMenuReviewDecisions()' });
  }
  // FIXED PERCENTAGE REFERENCES: view or change this Run's Estimated 1RM / 1RM values.
  if (typeof fxOpenForRun === 'function') items.push({ label: 'Fixed references', icon: '%', action: 'planRunUiMenuFixedRefs()' });
  items.push({ label: 'End Run', icon: '✕', action: 'planRunUiMenuEndRun()', danger: true });
  showDropdown(btn, items);
}
function planRunUiMenuFixedRefs() {
  var id = planRunUiMenuRunId;
  planRunUiMenuRunId = null;
  if (id && typeof fxOpenForRun === 'function') fxOpenForRun(id);
}
function planRunUiMenuReviewDecisions() {
  var id = planRunUiMenuRunId;
  planRunUiMenuRunId = null;
  if (id && typeof planRunFailureUiOpenForRun === 'function') planRunFailureUiOpenForRun(id);
}

// ---- OPEN TEMPLATE (follow-up 1) -------------------------------------------
// Opens the Run's own template's profile in PLAN. Read-only: the Run, its
// Sessions and its progression are untouched (the template's later edits
// never change a started Run, which keeps the revision it started from).
function planRunUiMenuOpenTemplate() {
  var id = planRunUiMenuRunId;
  planRunUiMenuRunId = null;
  var run = planRunUiState.runs.filter(function (r) { return r.planRunId === id; })[0];
  if (!run || !run.planTemplateId) return;
  var templateId = run.planTemplateId;
  // TEMPLATE DELETION (Option A): the Run keeps working from its own copy; its Template is gone.
  if (typeof tdIsDeleted === 'function' && tdIsDeleted(templateId)) {
    var nm = typeof escapeHtml === 'function' ? escapeHtml(run.nameSnapshot || 'this Run') : 'this Run';
    var body = '<p data-testid="planrun-template-deleted">The Template that “' + nm + '” was started from has been permanently deleted.</p>' +
      '<p>This Run keeps working: its Sessions, workouts, progression and History are kept.</p>';
    if (typeof wcExplain === 'function') wcExplain('Template deleted', body);
    else if (typeof showToast === 'function') showToast('This Run’s Template was permanently deleted. The Run keeps working.', 'error');
    return;
  }
  showPage('page-programs');
  var tries = 0;
  (function openWhenReady() {
    var st = (typeof planCanonicalLibraryState !== 'undefined') ? planCanonicalLibraryState : null;
    if (typeof planCanonicalEditorState !== 'undefined' && planCanonicalEditorState) {
      // An open template editor is never replaced (it may hold unsaved edits).
      if (typeof showToast === 'function') showToast('Close the template you’re editing first, then use Open Template again.', 'error');
      return;
    }
    if (st && st.status === 'ready' && typeof planCanonicalLibraryOpenProfile === 'function') { planCanonicalLibraryOpenProfile(templateId); return; }
    if (++tries > 50) { if (typeof showToast === 'function') showToast('PLAN isn’t ready yet. Try Open Template again in a moment.', 'error'); return; }
    setTimeout(openWhenReady, 100);
  })();
}

// ---- CHOOSE SESSION (follow-up 1) ------------------------------------------
// Lists the Run's unfinished Sessions (its remainingOccurrenceIds, in
// schedule order) with read-only reads. Choosing one starts it through the
// SAME path as the card (planRunUiStartSession: Training Max check, Mark In
// Progress, preview). Nothing else changes: earlier Sessions are not
// skipped or completed, and the Run's next Session stays the oldest
// unfinished one, so the card returns to it after the chosen Session is
// finished. Only one Session may be in progress at a time.
var planRunUiChosen = {};   // planRunId -> { occurrenceId, occurrence } (this account, in memory)
var planRunUiChooseEpoch = 0;
function planRunUiChosenKey(planRunId) { return 'ironlog-chosen-session:' + (planRunUiCurrentUid() || '') + ':' + planRunId; }
function planRunUiRememberChosen(planRunId, occurrenceId) {
  try { if (occurrenceId) localStorage.setItem(planRunUiChosenKey(planRunId), occurrenceId); else localStorage.removeItem(planRunUiChosenKey(planRunId)); } catch (e) {}
}
// The chosen Session the card should resume instead of the next one: only
// while it is in progress and still unfinished in this Run.
function planRunUiChosenInProgress(planRunId, nextOcc) {
  var c = planRunUiChosen[planRunId];
  if (!c || !c.occurrence || !nextOcc || c.occurrenceId === nextOcc.occurrenceId) return null;
  if (nextOcc.status === 'inProgress') return null;           // the next Session itself is in progress: it wins
  var run = planRunUiState.runs.filter(function (r) { return r.planRunId === planRunId; })[0];
  if (!run || (run.remainingOccurrenceIds || []).indexOf(c.occurrenceId) === -1) return null;
  return c.occurrence.status === 'inProgress' ? c.occurrence : null;
}
// After the card's detail loads: re-reads a chosen Session remembered on
// this device (e.g. after a reload), so an unfinished one is resumed.
function planRunUiRefreshChosen(planRunId) {
  var uid = planRunUiCurrentUid();
  var occId = null;
  try { occId = localStorage.getItem(planRunUiChosenKey(planRunId)); } catch (e) {}
  if (!uid || !occId) { delete planRunUiChosen[planRunId]; return; }
  var run = planRunUiState.runs.filter(function (r) { return r.planRunId === planRunId; })[0];
  if (!run || (run.remainingOccurrenceIds || []).indexOf(occId) === -1) { delete planRunUiChosen[planRunId]; planRunUiRememberChosen(planRunId, null); return; }
  Promise.resolve(fsPlanRunPersistence.fsPlanRunReadForDisplay({ ownerUid: uid, planRunId: planRunId, occurrenceId: occId, mode: 'display' })).then(function (r) {
    if (planRunUiCurrentUid() !== uid) return;
    if (!r || r.outcome !== 'verified' || r.occurrence.status !== 'inProgress') {
      if (r && r.outcome === 'verified') planRunUiRememberChosen(planRunId, null);
      delete planRunUiChosen[planRunId];
    } else {
      planRunUiChosen[planRunId] = { occurrenceId: occId, occurrence: r.occurrence };
    }
    if (typeof planRunUiRenderSection === 'function') planRunUiRenderSection();
  }, function () {});
}
function planRunUiMenuChooseSession() {
  var id = planRunUiMenuRunId;
  planRunUiMenuRunId = null;
  var run = planRunUiState.runs.filter(function (r) { return r.planRunId === id; })[0];
  var uid = planRunUiCurrentUid();
  if (!run || !uid || typeof openModal !== 'function') return;
  var titleEl = document.getElementById('session-modal-title'), body = document.getElementById('session-modal-body');
  if (!titleEl || !body) return;
  titleEl.textContent = 'Choose Session';
  body.innerHTML = '<div data-testid="planrun-choose-loading" style="color:var(--text2);padding:8px 0">Loading Sessions…</div>';
  openModal('modal-session');
  var epoch = ++planRunUiChooseEpoch;
  var ids = (run.remainingOccurrenceIds || []).slice();
  if (run.status !== 'active' || !ids.length) { body.innerHTML = '<div class="plan-profile-empty" data-testid="planrun-choose-empty">No unfinished Sessions in this Program Run.</div>'; return; }
  Promise.all(ids.map(function (oid) {
    return Promise.resolve(fsPlanRunPersistence.fsPlanRunReadForDisplay({ ownerUid: uid, planRunId: run.planRunId, occurrenceId: oid, mode: 'display' })).catch(function () { return null; });
  })).then(function (results) {
    if (epoch !== planRunUiChooseEpoch || planRunUiCurrentUid() !== uid) return;
    if (results.some(function (r) { return !r || r.outcome !== 'verified'; })) {
      body.innerHTML = '<div class="fr-problem" data-testid="planrun-choose-error">This Program Run’s Sessions can’t be shown safely right now. Nothing was changed.</div>';
      return;
    }
    var occs = results.map(function (r) { return r.occurrence; });
    planRunUiChooseState = { planRunId: run.planRunId, occurrences: occs };
    var inProg = occs.filter(function (o) { return o.status === 'inProgress'; });
    var h = '<div class="fr-muted" style="margin-bottom:8px" data-testid="planrun-choose-note">Any unfinished Session can be done next. Sessions you pass over stay unfinished; the Program goes back to the oldest unfinished Session afterwards.</div>';
    occs.forEach(function (o, i) {
      var tag = o.status === 'inProgress' ? 'In progress' : (i === 0 ? 'Next' : '');
      h += '<div class="planrun-choose-row" role="button" tabindex="0" data-testid="planrun-choose-row" data-occurrence-id="' + escapeHtml(o.occurrenceId) + '" data-status="' + escapeHtml(o.status) + '" onclick="planRunUiChooseSessionPick(' + i + ')">' +
        '<span class="planrun-choose-name">' + escapeHtml(planRunUiRunCardSessionLabel(o)) + '</span>' + (tag ? '<span class="planrun-choose-tag">' + tag + '</span>' : '') + '</div>';
    });
    if (inProg.length) h += '<div class="fr-muted" style="margin-top:8px" data-testid="planrun-choose-inprogress-note">“' + escapeHtml(planRunUiRunCardSessionLabel(inProg[0])) + '” is in progress. Resume it, or finish or cancel it, before starting another Session.</div>';
    body.innerHTML = h;
  });
}
var planRunUiChooseState = null;
function planRunUiChooseSessionPick(i) {
  var cs = planRunUiChooseState;
  if (!cs || !cs.occurrences[i]) return;
  var o = cs.occurrences[i];
  var other = cs.occurrences.filter(function (x) { return x.status === 'inProgress' && x.occurrenceId !== o.occurrenceId; })[0];
  if (other) {
    if (typeof showToast === 'function') showToast('“' + planRunUiRunCardSessionLabel(other) + '” is in progress. Resume it, or finish or cancel it, before starting another Session.', 'error');
    return;
  }
  if (typeof closeModal === 'function') closeModal('modal-session');
  var run = planRunUiState.runs.filter(function (r) { return r.planRunId === cs.planRunId; })[0];
  var isNext = !!(run && (run.remainingOccurrenceIds || [])[0] === o.occurrenceId);
  if (isNext) { planRunUiRememberChosen(cs.planRunId, null); delete planRunUiChosen[cs.planRunId]; }
  else if (o.status === 'inProgress') { planRunUiRememberChosen(cs.planRunId, o.occurrenceId); planRunUiChosen[cs.planRunId] = { occurrenceId: o.occurrenceId, occurrence: o }; }
  // REVISION 4: a not-started chosen Session is remembered when Start Workout starts it (planRunUiStartThenOpen).
  if (o.status === 'inProgress') planRunUiResumeSession(cs.planRunId, o.occurrenceId);
  else planRunUiStartSession(cs.planRunId, o.occurrenceId);
}
function planRunUiMenuEndRun() {
  var id = planRunUiMenuRunId;
  planRunUiMenuRunId = null;
  if (id && typeof planRunEndRequestConfirm === 'function') planRunEndRequestConfirm(id);
}

// USABILITY CORRECTION ADDITION (independent-review finding, this round):
// kicks off the identical real read (fsPlanRunReadForDisplay, 'display'
// mode) planRunUiToggleRunDetail already performs on open -- but
// automatically, once per Run, the instant that Run first has somewhere to
// render into, and WITHOUT ever touching expandedRunId. Idempotent: a Run
// that already has a cached-or-in-flight detail entry (by either this
// function or the existing toggle) is never refetched merely because its
// card re-rendered. Shares planRunUiDetailEpochCounter/
// planRunUiIsDetailResponseCurrent with the existing toggle path -- that
// guard already supports multiple concurrent per-Run fetches safely (a
// different Run, or this same Run refetched later by an explicit "View"
// click), so this addition introduces no new stale-response surface.
function planRunUiEnsureRunDetailLoaded(planRunId) {
  if (Object.prototype.hasOwnProperty.call(planRunUiState.detailByRunId, planRunId)) return;
  var run = planRunUiState.runs.filter(function (r) { return r.planRunId === planRunId; })[0];
  if (!run) return;
  if (!run.nextOccurrenceId) {
    // Mirrors planRunUiToggleRunDetail's own identical, already-accepted
    // handling of this data state.
    planRunUiState.detailByRunId[planRunId] = { phase: 'noNextOccurrence' };
    return;
  }
  var epoch = ++planRunUiDetailEpochCounter;
  var expectedUid = planRunUiCurrentUid();
  planRunUiState.detailByRunId[planRunId] = { phase: 'loading', epoch: epoch };
  var ownerUid = expectedUid;
  var p;
  try {
    p = fsPlanRunPersistence.fsPlanRunReadForDisplay({
      ownerUid: ownerUid, planRunId: run.planRunId, occurrenceId: run.nextOccurrenceId, mode: 'display'
    });
  } catch (err) {
    planRunUiState.detailByRunId[planRunId] = { phase: 'error', epoch: epoch };
    planRunUiRenderSection();
    return;
  }
  p.then(function (result) {
    if (!planRunUiIsDetailResponseCurrent(planRunId, epoch, expectedUid)) return; // superseded/owner changed -- drop silently
    if (result && result.outcome === 'verified') {
      // POST-FINISH AUTHORITATIVE-STATE GUARD: the Session detail re-reads
      // the Run document itself; if that copy predates a committed Finish
      // (or the detail is the just-finished Session), do not show it.
      if (planRunUiDetailContradictsFinish(result)) { planRunUiRetryUntilAuthoritative(); return; }
      planRunUiNoteDetailAgrees(planRunId);
      planRunUiState.detailByRunId[planRunId] = { phase: 'verified', run: result.run, occurrence: result.occurrence, epoch: epoch };
      // CHOOSE SESSION (follow-up 1): re-check a chosen Session remembered on
      // this device (read-only): an unfinished one is resumed, a finished or
      // cancelled one is forgotten.
      planRunUiRefreshChosen(planRunId);
    } else {
      planRunUiState.detailByRunId[planRunId] = { phase: 'unverified', outcome: result && result.outcome, epoch: epoch };
    }
    planRunUiRenderSection();
  }).catch(function (err) {
    if (!planRunUiIsDetailResponseCurrent(planRunId, epoch, expectedUid)) return;
    planRunUiState.detailByRunId[planRunId] = { phase: 'error', epoch: epoch };
    planRunUiRenderSection();
  });
}
// A verified detail that agrees with the committed Finish is authoritative
// proof for that Run.
function planRunUiNoteDetailAgrees(planRunId) {
  if (planRunUiGuardFor(planRunId)) planRunUiMarkGuardVerified(planRunId);
}
// A just-finished Session shown as the detail, or a Run copy that still
// lists it as remaining work, contradicts the committed Finish.
function planRunUiDetailContradictsFinish(result) {
  if (!result || !result.run) return false;
  var g = planRunUiGuardFor(result.run.planRunId);
  if (!g) return false;
  return planRunUiRunContradictsFinish(result.run) ||
    (!!result.occurrence && result.occurrence.occurrenceId === g.occurrenceId);
}

// USABILITY CORRECTION ADDITION (independent-review finding, this round):
// toggles this one Run's secondary overflow menu (which hosts the idle
// "End Run" entry point -- see planRunUiRenderRunCard above). Independent
// of expandedRunId/planRunUiToggleRunDetail; at most one Run's menu is
// open at a time, same convention as the existing View/Hide toggle.
function planRunUiToggleRunMenu(planRunId) {
  planRunUiState.menuOpenRunId = (planRunUiState.menuOpenRunId === planRunId) ? null : planRunId;
  planRunUiRenderSection();
}

function planRunUiToggleRunDetail(planRunId) {
  if (planRunUiState.expandedRunId === planRunId) {
    planRunUiState.expandedRunId = null;
    planRunUiRenderSection();
    return;
  }
  planRunUiState.expandedRunId = planRunId;
  var run = planRunUiState.runs.filter(function (r) { return r.planRunId === planRunId; })[0];
  if (!run) { planRunUiRenderSection(); return; }
  if (!run.nextOccurrenceId) {
    // An active Run with no persisted next occurrence -- a data state this
    // slice does not attempt to repair or guess about; shown as a distinct,
    // honest informational line, never silently treated as "nothing to
    // show."
    planRunUiState.detailByRunId[planRunId] = { phase: 'noNextOccurrence' };
    planRunUiRenderSection();
    return;
  }
  var epoch = ++planRunUiDetailEpochCounter;
  var expectedUid = planRunUiCurrentUid();
  planRunUiState.detailByRunId[planRunId] = { phase: 'loading', epoch: epoch };
  planRunUiRenderSection();
  var ownerUid = expectedUid;
  var p;
  try {
    p = fsPlanRunPersistence.fsPlanRunReadForDisplay({
      ownerUid: ownerUid, planRunId: run.planRunId, occurrenceId: run.nextOccurrenceId, mode: 'display'
    });
  } catch (err) {
    planRunUiState.detailByRunId[planRunId] = { phase: 'error', epoch: epoch };
    planRunUiRenderSection();
    return;
  }
  p.then(function (result) {
    if (!planRunUiIsDetailResponseCurrent(planRunId, epoch, expectedUid)) return; // superseded/owner changed -- drop silently
    if (result && result.outcome === 'verified') {
      // POST-FINISH AUTHORITATIVE-STATE GUARD (same check as the automatic
      // detail read above).
      if (planRunUiDetailContradictsFinish(result)) { planRunUiRetryUntilAuthoritative(); return; }
      planRunUiNoteDetailAgrees(planRunId);
      planRunUiState.detailByRunId[planRunId] = { phase: 'verified', run: result.run, occurrence: result.occurrence, epoch: epoch };
      // CHOOSE SESSION (follow-up 1): re-check a chosen Session remembered on
      // this device (read-only): an unfinished one is resumed, a finished or
      // cancelled one is forgotten.
      planRunUiRefreshChosen(planRunId);
    } else {
      // Any non-'verified' outcome (runAbsent/runMalformed/
      // runSelfIdentityMismatch/occurrenceAbsent/occurrenceMalformed/
      // occurrenceSelfIdentityMismatch/occurrenceRunBindingMismatch/
      // invalidInput) is shown as the same honest "can't show this safely"
      // detail state -- never repaired, never guessed at.
      planRunUiState.detailByRunId[planRunId] = { phase: 'unverified', outcome: result && result.outcome, epoch: epoch };
    }
    planRunUiRenderSection();
  }).catch(function (err) {
    if (!planRunUiIsDetailResponseCurrent(planRunId, epoch, expectedUid)) return;
    planRunUiState.detailByRunId[planRunId] = { phase: 'error', epoch: epoch };
    planRunUiRenderSection();
  });
}

// LOGGER-FINISH SLICE CORRECTION (independent-review finding, this round):
// an occurrence's own `nameSnapshot` (PLAN_RUN_OCCURRENCE_KEYS,
// plan-run-model.js's planRunOccurrenceDocValid: `planRunIsPlainObject(v.
// nameSnapshot)`) is a real OBJECT -- `{microcycleName, sessionName}`,
// confirmed against app-plan-run-start-ui.js's own planRunStartBuildPackage,
// the only place this codebase actually constructs one -- never a string.
// Both call sites below previously passed that object straight to
// `escapeHtml` (which requires a real string and throws otherwise, `str.
// replace is not a function`), a defect that never surfaced against this
// slice's OWN prior test fixtures because they used a plain string for
// convenience rather than the real object shape. Confirmed genuinely
// crashing against ANY real occurrence document (every occurrence's own
// nameSnapshot is always this object shape, never a string) -- fixed here,
// disclosed in the delivery report, not silently absorbed. This is a
// display-only fix inside a file already open for this round's own edits;
// it does not touch plan-run-model.js/firebase-plan-run.js.
// (`run.nameSnapshot`, used elsewhere in this file, is a DIFFERENT field --
// the Run's own top-level Program-name string -- and is unaffected.)
function planRunUiFormatOccurrenceName(nameSnapshot, fallback) {
  // Accepts a plain string too (never crashes either way) -- defensive, and
  // keeps this file's own pre-existing test fixtures that predate this
  // correction (a plain string, not yet updated to the real object shape)
  // still rendering exactly as they did before this fix, since a real
  // string is itself a perfectly legitimate display value.
  if (typeof nameSnapshot === 'string' && nameSnapshot) return nameSnapshot;
  if (!nameSnapshot || typeof nameSnapshot !== 'object') return fallback;
  var mc = (typeof nameSnapshot.microcycleName === 'string' && nameSnapshot.microcycleName) ? nameSnapshot.microcycleName : '';
  var sess = (typeof nameSnapshot.sessionName === 'string' && nameSnapshot.sessionName) ? nameSnapshot.sessionName : '';
  if (mc && sess) return mc + ' — ' + sess;
  // DEFENSIVE ADDITION (independent-review finding, this round): this
  // function's own fallback parameter is always a real occurrenceId in
  // production (every real occurrence document satisfies PLAN_RUN_
  // OCCURRENCE_KEYS and is id-validated before ever reaching here), but
  // this detail view now renders unconditionally for every Run card
  // instead of only once "View" is clicked (see planRunUiRenderRunCard),
  // so it is reached far more often -- including against test fixtures
  // built only for an unrelated (e.g. End-recovery) scenario that never
  // exercised this path before and can supply an incomplete stub. A
  // final `|| ''` keeps this pure formatter's own contract (always
  // returns a string, never undefined) rather than letting a malformed
  // fallback crash escapeHtml downstream -- it changes no real,
  // production-shaped call's output.
  return sess || mc || fallback || '';
}

// VISUAL-ALIGNMENT CORRECTION: the former in-card Session detail block
// (planRunUiRenderRunDetail -- "Next Session: … — Not Started" + Start
// Session / Resume buttons + the View/Hide occurrence line) is replaced by
// the shared card template (planRunUiRenderRunCard above).

// ---- SLICE 2 addition: mark the next pending occurrence in progress, then
// (and ONLY then, gated on the persistence layer's own honest outcome) open
// the same read-only preview Resume already uses. -------------------------
// Reuses `planRunUiPreviewEpoch`/`planRunUiIsPreviewResponseCurrent` -- the
// SAME stale-response guard already governing the read-only preview surface
// -- rather than introducing a fourth, parallel epoch counter: this call and
// the preview fetch it may lead into are one continuous logical request to
// the same screen, and an owner change or a newer request for that screen
// must invalidate both halves identically.
// VISUAL-ALIGNMENT CORRECTION -- contextual Training Max (see
// app-plan-run-training-max-ui.js planRunTmGateSession). Both Session entry
// points ask that file first; it returns false at once (no read, no prompt)
// for a Session with no non-series Training Max Rule. Otherwise it shows
// "Checking…" on the Session screen and either continues, or asks for the
// missing value(s) before ANYTHING else happens -- for Start Session that
// means before the Mark-In-Progress write, so Cancel leaves the Session
// untouched -- and Cancel returns to TRAIN.
function planRunUiCachedOccurrence(planRunId, occurrenceId) {
  var d = planRunUiState.detailByRunId[planRunId];
  return (d && d.phase === 'verified' && d.occurrence && d.occurrence.occurrenceId === occurrenceId) ? d.occurrence : null;
}
function planRunUiTrainingMaxGate(planRunId, occurrenceId, proceed) {
  if (typeof planRunTmGateSession !== 'function') return false;
  return planRunTmGateSession({
    planRunId: planRunId, occurrenceId: occurrenceId, occurrence: planRunUiCachedOccurrence(planRunId, occurrenceId), proceed: proceed,
    onChecking: function () {
      // Same screen Start Session / Resume already go to; any older preview
      // request is superseded so it can never paint over this.
      planRunUiPreviewEpoch++;
      planRunUiLastPreviewRunOccurrence = null;
      var container = document.getElementById('page-run-session-preview');
      planRunUiWirePreviewEvents(container);
      if (container) container.innerHTML = '<div data-testid="planrun-tm-checking" style="padding:16px;color:var(--text2)">Checking this Session…</div>'
        + '<div style="padding:0 16px"><button class="btn-secondary" data-planrun-action="back">Back</button></div>';
      showPage('page-run-session-preview');
    },
    onCancel: function () { showPage('page-home'); }
  });
}
function planRunUiResumeSession(planRunId, occurrenceId) {
  if (!planRunUiCapabilityEnabled()) return;
  if (planRunUiTrainingMaxGate(planRunId, occurrenceId, function () { planRunUiOpenSessionPreview(planRunId, occurrenceId); })) return;
  planRunUiOpenSessionPreview(planRunId, occurrenceId);
}

function planRunUiStartSession(planRunId, occurrenceId, trainingMaxChecked) {
  if (!planRunUiCapabilityEnabled()) return;
  // SAFETY CORRECTION (this round) -- see this file's own header and
  // app-plan-run-end-ui.js's for the full trace: never attempt the real
  // Mark-In-Progress write for a Run whose End attempt has not yet
  // resolved one way or the other, however this function was reached.
  if (typeof planRunEndBlocksNewWorkoutForRun === 'function' && planRunEndBlocksNewWorkoutForRun(planRunId)) {
    if (typeof showToast === 'function') showToast('This Program Run is being ended. Wait for that to finish before starting a new Session.', 'error');
    return;
  }
  var run = planRunUiState.runs.filter(function (r) { return r.planRunId === planRunId; })[0];
  var ownerUid = planRunUiCurrentUid();
  if (!run || !ownerUid) return;
  if (trainingMaxChecked !== true && planRunUiTrainingMaxGate(planRunId, occurrenceId, function () { planRunUiStartSession(planRunId, occurrenceId, true); })) return;
  // REVISION 4 (fixed percentage references -- decisions before start): the
  // card no longer marks the Session started. It opens the Session's preview
  // (zero writes), where any waiting decision of its series is made first;
  // "Start Workout" then starts it (Mark-In-Progress, which also freezes its
  // fixed references) and opens the logger -- the same number of taps.
  planRunUiOpenSessionPreview(planRunId, occurrenceId);
}

// REVISION 4: Start Workout on a not-started Session. Marks it started (the
// existing Mark-In-Progress transaction; it refuses while a miss decision of
// its series is waiting, and freezes its fixed references), then opens the
// logger with the same preview's handoff -- no second tap. Anything other
// than a confirmed start leaves the Session not started and says so.
function planRunUiStartThenOpen(last) {
  var run = last.run, occ = last.occurrence;
  if (typeof planRunEndBlocksNewWorkoutForRun === 'function' && planRunEndBlocksNewWorkoutForRun(run.planRunId)) {
    if (typeof showToast === 'function') showToast('This Program Run is being ended. Wait for that to finish before starting a new Session.', 'error');
    return;
  }
  var ownerUid = planRunUiCurrentUid();
  if (!ownerUid || typeof planRunLoggerLaunch !== 'function') return;
  // REVISION 5: the optional Starting Loads are checked BEFORE the Session is
  // started. An unusable entry (not a weight above 0, or typed in another
  // weight unit) redraws this preview with the existing message, keeps what
  // was typed, and writes nothing: the Session stays not started and its
  // fixed references are not frozen.
  var handoff = planRunUiCollectStartingLoads(run, occ);
  if (handoff === false) { planRunUiRenderSessionPreviewContent(last.run, last.occurrence, last.refs); return; }
  var epoch = planRunUiPreviewEpoch, expectedUid = ownerUid;
  var container = document.getElementById('page-run-session-preview');
  var btn = container && container.querySelector('[data-testid="planrun-open-logger-btn"]');
  if (btn) { btn.disabled = true; btn.textContent = 'Starting…'; }
  var p;
  try {
    p = fsPlanRunPersistence.fsPlanRunMarkOccurrenceInProgress({ ownerUid: ownerUid, planRunId: run.planRunId, planTemplateId: run.planTemplateId, headRevisionId: run.headRevisionId, occurrenceId: occ.occurrenceId });
  } catch (err) { planRunUiRenderSessionPreviewError(); return; }
  Promise.resolve(p).then(function (result) {
    if (!planRunUiIsPreviewResponseCurrent(epoch, expectedUid)) return;
    if (result && result.outcome === 'decisionPending') {
      if (typeof showToast === 'function') showToast('A decision for this Session’s Progression is waiting. Make it first; nothing was started.', 'error');
      planRunUiOpenSessionPreview(run.planRunId, occ.occurrenceId);
      return;
    }
    if (!(result && (result.outcome === 'committed' || result.outcome === 'alreadyInProgress'))) { planRunUiRenderSessionPreviewError(); return; }
    var startedOcc = Object.assign({}, occ, { status: 'inProgress' });
    // CHOOSE SESSION: a chosen (not next) Session is remembered once it has started.
    if ((run.remainingOccurrenceIds || [])[0] !== occ.occurrenceId) {
      planRunUiRememberChosen(run.planRunId, occ.occurrenceId);
      planRunUiChosen[run.planRunId] = { occurrenceId: occ.occurrenceId, occurrence: startedOcc };
    }
    var started = Object.assign({}, last, { occurrence: startedOcc });
    planRunUiLastPreviewRunOccurrence = started;
    // The Starting Loads checked above are handed on (same Run and Session).
    var launched = planRunLoggerLaunch(run, startedOcc, handoff, planRunUiLaunchContext(started));
    Promise.resolve(launched).then(function (ok) {
      if (ok === true && planRunUiStartingLoadEntries && handoff && planRunUiStartingLoadEntries.key === handoff.key) { planRunUiStartingLoadEntries = null; return; }
      // Started but not opened (e.g. the context changed): show it, now started.
      if (ok !== true && planRunUiLastPreviewRunOccurrence === started) {
        var pg = document.getElementById('page-run-session-preview');
        if (pg && pg.classList.contains('active')) planRunUiOpenSessionPreview(run.planRunId, occ.occurrenceId);
      }
    });
  }, function () {
    if (!planRunUiIsPreviewResponseCurrent(epoch, expectedUid)) return;
    planRunUiRenderSessionPreviewError();
  });
}

// ---- Read-only Session preview (the deliberate substitute for reusing the
// live, interactive page-log screen -- see this file's own header). -------
function planRunUiOpenSessionPreview(planRunId, occurrenceId) {
  if (!planRunUiCapabilityEnabled()) return;
  var ownerUid = planRunUiCurrentUid();
  var epoch = ++planRunUiPreviewEpoch;
  // START CONTEXT: opening a preview replaces any earlier one; a Start still
  // reading its values for the earlier preview is cancelled.
  if (typeof planRunLoggerCancelPendingLaunch === 'function') planRunLoggerCancelPendingLaunch();
  var expectedUid = ownerUid;
  var container = document.getElementById('page-run-session-preview');
  planRunUiWirePreviewEvents(container);
  if (container) container.innerHTML = '<div style="padding:16px;color:var(--text2)">Loading…</div>';
  showPage('page-run-session-preview');
  var p;
  try {
    p = fsPlanRunPersistence.fsPlanRunReadForDisplay({ ownerUid: ownerUid, planRunId: planRunId, occurrenceId: occurrenceId, mode: 'display' });
  } catch (err) {
    planRunUiRenderSessionPreviewError();
    return;
  }
  p.then(function (result) {
    if (!planRunUiIsPreviewResponseCurrent(epoch, expectedUid)) return; // superseded/owner changed -- drop silently
    if (!(result && result.outcome === 'verified')) { planRunUiRenderSessionPreviewError(); return; }
    // SESSION-PREVIEW CORRECTION: show the SAME exercise the logger will open
    // with. A series-linked assignment whose Run series was durably replaced
    // ("Replace for this active Run") opens in the logger with the series'
    // activeExerciseId; the preview reads that from the very same verified,
    // read-only series read the logger uses (fsPlanRunReadSeriesForOccurrence:
    // owner, Run, series identity, membership of THIS occurrence/assignment/
    // rule and value kind all checked; zero writes). A Session with no
    // series-linked Rule ('noSeries') costs no extra read and renders exactly
    // as before. Anything else -- missing, malformed, foreign or mismatched
    // series state, a failed read -- shows the existing "can't be shown
    // safely" screen rather than a possibly stale original exercise.
    // STARTING-LOAD RESOLUTION: the same committed references the logger
    // reads (series values AND standalone Rule values), so the preview shows
    // the loads the logger will fill.
    return planRunUiReadPreviewReferences(expectedUid, result.occurrence).then(function (refs) {
      if (!planRunUiIsPreviewResponseCurrent(epoch, expectedUid)) return;
      if (refs === false) { planRunUiRenderSessionPreviewError(); return; }
      planRunUiRenderSessionPreviewContent(result.run, result.occurrence, refs);
    });
  }).catch(function (err) {
    if (!planRunUiIsPreviewResponseCurrent(epoch, expectedUid)) return;
    planRunUiRenderSessionPreviewError();
  });
}

// STARTING-LOAD RESOLUTION -- resolves to:
//   null  -- no enabled Rule in this Session (render as before);
//   { seriesValuesByRuleId, ruleValuesByRuleId } -- the logger's own read
//            (fsPlanRunReadReferencesForOccurrence);
//   false -- a reference could not be verified (render the safe error).
// A series-linked Session in any status other than pending/inProgress is
// refused, as before; a standalone-only one renders its prescriptions only.
function planRunUiReadPreviewReferences(ownerUid, occurrence) {
  var anyEnabled = (occurrence.assignments || []).some(function (a) { return (a.rules || []).some(function (rl) { return rl.enabled; }); });
  // FIXED PERCENTAGE REFERENCES: a Session with Estimated 1RM / 1RM sets reads them too.
  var usesFixedRefs = typeof fxRefsUsedByAssignments === 'function' && fxRefsUsedByAssignments(occurrence.assignments).length > 0;
  if (!anyEnabled && !usesFixedRefs) return Promise.resolve(null);
  var linked = (occurrence.assignments || []).some(function (a) {
    return (a.rules || []).some(function (rl) { return rl.enabled && typeof planRunRuleEntrySeriesId === 'function' && planRunRuleEntrySeriesId(rl) !== null; });
  });
  if (occurrence.status !== 'pending' && occurrence.status !== 'inProgress') return Promise.resolve(linked ? false : null);
  if (typeof planRunLoggerResolveAssignment !== 'function') return Promise.resolve(false);
  var p;
  try {
    p = Promise.resolve(fsPlanRunPersistence.fsPlanRunReadReferencesForOccurrence({ ownerUid: ownerUid, planRunId: occurrence.planRunId, occurrence: occurrence }));
  } catch (err) {
    return Promise.resolve(false);
  }
  return p.then(function (r) {
    if (r && r.outcome === 'noReferences') return null;
    return (r && r.outcome === 'verified') ? { seriesValuesByRuleId: r.seriesValuesByRuleId || null, ruleValuesByRuleId: r.ruleValuesByRuleId || null, fixedRefs: r.fixedRefs || null } : false;
  }, function () { return false; });
}

// The exercise the logger opens an assignment with: the series'
// activeExerciseId when the assignment's enabled Rule is linked to a verified
// series (via the logger's own planRunLoggerSeriesValueForAssignment), else
// the assignment's own prescribed exercise.
function planRunUiPreviewEffectiveExerciseId(a, seriesValuesByRuleId) {
  if (!seriesValuesByRuleId) return a.exerciseId;
  var sv = planRunLoggerSeriesValueForAssignment(a, seriesValuesByRuleId);
  return (sv && typeof sv.value.activeExerciseId === 'string' && sv.value.activeExerciseId) ? sv.value.activeExerciseId : a.exerciseId;
}

function planRunUiRenderSessionPreviewError() {
  planRunUiLastPreviewRunOccurrence = null;
  var container = document.getElementById('page-run-session-preview');
  if (!container) return;
  container.innerHTML = '<div class="page-title-zone"><div class="page-title-zone-title">Session Preview</div></div>'
    + '<div style="padding:16px;color:#b00">This Session can’t be shown safely right now.</div>'
    + '<div style="padding:0 16px"><button class="btn-secondary" data-planrun-action="back">Back</button></div>';
}

function planRunUiRenderSessionPreviewContent(run, occurrence, refs) {
  var seriesValuesByRuleId = refs ? refs.seriesValuesByRuleId : null;
  planRunUiLastPreviewRunOccurrence = { run: run, occurrence: occurrence, refs: refs || null };
  var container = document.getElementById('page-run-session-preview');
  if (!container) return;
  var occInProgress = occurrence.status === 'inProgress';
  // SAFETY CORRECTION (this round) -- see this file's own header: the
  // "Open Logger" control is the real, only entry point that opens a NEW
  // `currentWorkout` for a Run-linked Session (planRunLoggerLaunch). Never
  // rendered as a working control while a DIFFERENT file's End attempt for
  // this SAME Run is pending/uncertain -- planRunLoggerLaunch itself
  // enforces this independently too; this is the rendered-control half of
  // that same guard.
  var blockedByEnd = occInProgress && typeof planRunEndBlocksNewWorkoutForRun === 'function' && planRunEndBlocksNewWorkoutForRun(run.planRunId);
  // FAILURE RECOMMENDATIONS: a series waiting for the lifter's decision
  // holds this Session until it is made.
  planRunUiDeferReconcile(run, occurrence, seriesValuesByRuleId);
  var frPendingAll = seriesValuesByRuleId ? Object.keys(seriesValuesByRuleId).map(function (k) { return seriesValuesByRuleId[k]; }).filter(function (v) { return v.pendingDecisionIds && v.pendingDecisionIds.length; }) : [];
  // DEFERRED APPROVAL (follow-up 1): proposals deferred ("Not now") for
  // THIS Session no longer hold it; the rest still do.
  var frDeferredSeries = frPendingAll.filter(function (v) { return planRunUiDecisionsDeferred(run.planRunId, occurrence.occurrenceId, v); });
  var frPendingSeries = frPendingAll.filter(function (v) { return frDeferredSeries.indexOf(v) === -1; });
  // REVISION 4: a not-started Session of this active Run can be started from
  // here once nothing is waiting (Start Workout = start + open the logger).
  var occStartable = occurrence.status === 'pending' && run.status === 'active' &&
    (run.remainingOccurrenceIds || []).indexOf(occurrence.occurrenceId) !== -1 &&
    !(typeof planRunEndBlocksNewWorkoutForRun === 'function' && planRunEndBlocksNewWorkoutForRun(run.planRunId));
  var canOpenLogger = (occInProgress || occStartable) && !blockedByEnd && !frPendingSeries.length;
  var html = '<div class="page-title-zone"><div class="page-title-zone-title">' + escapeHtml(planRunUiFormatOccurrenceName(occurrence.nameSnapshot, 'Session Preview')) + '</div></div>';
  // One action row directly below the session title, above the exercise
  // list, so both are visible on first load: Start Workout (when available)
  // on the left, Back on the right. Written in that same order so keyboard
  // focus order matches what is seen. Same data-planrun-action values as
  // before, so Start Workout (formerly "Open Logger") and Back do exactly
  // what they did.
  html += '<div class="rsp-actions" data-testid="planrun-preview-actions">';
  if (canOpenLogger) {
    html += '<button type="button" class="btn rsp-open" data-testid="planrun-open-logger-btn" data-planrun-action="open-logger">Start Workout</button>';
  }
  html += '<button type="button" class="btn rsp-back" data-testid="planrun-preview-back-btn" data-planrun-action="back">Back</button>';
  html += '</div>';
  if (frPendingSeries.length) {
    var frPd = (frPendingSeries[0].pendingDecisions || [])[0];
    var frGateHtml;
    var frOutdated = !!(frPd && typeof planRunRefEditDecisionOutdated === 'function' && planRunRefEditDecisionOutdated({ status: 'pending', valueAtEvaluation: frPd.valueAtEvaluation }, frPendingSeries[0]));
    if (frOutdated) {
      // RELEASE C (spec 5.3): worked out from a value that has since changed.
      frGateHtml = '<p data-testid="planrun-decision-gate-outdated">A ' + (frPd.kind === 'success' ? 'proposed increase' : 'recommendation') + ' for “' + escapeHtml(frPendingSeries[0].seriesName) + '” is <b>Outdated</b>: it was worked out from ' +
        escapeHtml(planRunFailureFormatValue(frPd.valueAtEvaluation)) + ', and the value is now ' + escapeHtml(planRunFailureFormatValue(frPendingSeries[0].currentValue)) + '. Review it to dismiss it before starting this Session.</p>';
    } else if (frPd && frPd.kind === 'success') {
      var frNoun = frPd.valueAtEvaluation.kind === 'trainingMax' ? 'Training Max' : 'Working Load';
      // What this Session's sets would actually get either way -- resolved
      // exactly as the logger fills them (planRunLoggerRunSets).
      var frNext = null;
      (occurrence.assignments || []).forEach(function (a) {
        var sv0 = (!frNext && typeof planRunLoggerSeriesValueForAssignment === 'function') ? planRunLoggerSeriesValueForAssignment(a, seriesValuesByRuleId) : null;
        if (sv0 && sv0.value === frPendingSeries[0]) {
          frNext = { name: occurrence.nameSnapshot, orderedSets: sv0.value.scheduleOverride ? sv0.value.scheduleOverride.orderedSets : a.orderedSets, retried: !!sv0.value.scheduleOverride,
            exerciseId: (typeof sv0.value.activeExerciseId === 'string') ? sv0.value.activeExerciseId : a.exerciseId, rule: sv0.rule, v: sv0.value };
        }
      });
      frGateHtml = '<p>You passed the last Session of “' + escapeHtml(frPendingSeries[0].seriesName) + '”. Approve or decline the proposed increase before starting this Session.</p>' +
        '<p data-testid="planrun-decision-gate-values">' + frNoun + ': ' + escapeHtml(planRunFailureFormatValue(frPd.proposedValue)) + ' if you approve, ' + escapeHtml(planRunFailureFormatValue(frPd.valueAtEvaluation)) + ' if you decline.</p>' +
        (typeof planRunFailureUiValueConsequencesHtml === 'function' ? planRunFailureUiValueConsequencesHtml(frNext, frPd.valueAtEvaluation.kind, frPd.proposedValue.amount, frPendingSeries[0].currentValue.amount) : '');
    } else {
      frGateHtml = '<p>Decide what to do after your last miss in “' + escapeHtml(frPendingSeries[0].seriesName) + '” before starting this Session.</p>';
    }
    // DEFERRED APPROVAL (follow-up 1): a proposed increase (not Outdated) is
    // decided right here -- Approve, Decline, or Not now (start on the
    // current value; the proposal stays waiting). Anything else keeps the
    // existing "Review decision" gate.
    // FINAL-SESSION INCREASE (revision 2): the Run's last Session has no later
    // Session to defer to -- Approve or Decline only.
    var frLastOfRun = (run.remainingOccurrenceIds || []).length === 1 && run.remainingOccurrenceIds[0] === occurrence.occurrenceId;
    var frDeferrable = !!(frPd && frPd.kind === 'success' && !frOutdated && planRunUiSeriesDeferrable(frPendingSeries[0]));
    if (frDeferrable) {
      var frNounD = frPd.valueAtEvaluation.kind === 'trainingMax' ? 'Training Max' : 'Working Load';
      frGateHtml = frGateHtml.replace('Approve or decline the proposed increase before starting this Session.', 'A proposed increase is waiting for your approval.') +
        (planRunUiDecisionFromCorrectedWorkout(frPd) ? '<p class="fr-muted" data-testid="planrun-decision-gate-v1">It was worked out from version 1 (the original record) of that workout. Edits made in HISTORY don’t change it.</p>' : '');
      html += '<div class="fr-preview-gate" data-testid="planrun-decision-gate" data-deferrable="1">' + frGateHtml +
        '<div class="fr-actions">' +
          '<button type="button" class="btn fr-primary" data-testid="planrun-decision-approve-btn" data-planrun-action="decision-approve" data-decision-id="' + escapeHtml(frPd.decisionId) + '">Approve increase</button>' +
          '<button type="button" class="btn fr-secondary" data-testid="planrun-decision-decline-btn" data-planrun-action="decision-decline" data-decision-id="' + escapeHtml(frPd.decisionId) + '">Decline</button>' +
          (frLastOfRun ? '' : '<button type="button" class="btn fr-secondary" data-testid="planrun-decision-defer-btn" data-planrun-action="decision-defer">Not now</button>') +
        '</div>' +
        (frLastOfRun
          ? '<p class="fr-muted" data-testid="planrun-decision-last-note">This is the last Session of the Program Run, so the increase is decided now.</p></div>'
          : '<p class="fr-muted" data-testid="planrun-decision-defer-note">Not now: start this Session with your current ' + frNounD + ' (' + escapeHtml(planRunFailureFormatValue(frPendingSeries[0].currentValue)) + '). The proposal stays waiting and is shown again before the next Session of this series.</p></div>');
    } else {
      html += '<div class="fr-preview-gate" data-testid="planrun-decision-gate">' + frGateHtml +
        '<button type="button" class="btn fr-card-btn" data-testid="planrun-review-decision-btn" data-planrun-action="failure-decisions">Review decision</button></div>';
    }
  }
  if (frDeferredSeries.length && !frPendingSeries.length) {
    html += '<div class="rsp-note" data-testid="planrun-decision-deferred-note">' + frDeferredSeries.map(function (v) {
      return 'Proposed increase for “' + escapeHtml(v.seriesName) + '” deferred: this Session uses your current ' + (v.valueKind === 'trainingMax' ? 'Training Max' : 'Working Load') + ' (' + escapeHtml(planRunFailureFormatValue(v.currentValue)) + '). You’ll be asked again before the next Session of this series.';
    }).join('<br>') + '</div>';
  }
  if (blockedByEnd) {
    html += '<div data-testid="planrun-open-logger-blocked" style="padding:0 16px 8px;color:var(--text2);font-size:13px">This Program Run is being ended — the logger is unavailable until that finishes.</div>';
  } else {
    // TRAIN SESSION PREVIEW LAYOUT: the "Open the logger to record this
    // Session." line is removed; the read-only note is unchanged.
    if (!canOpenLogger) html += '<div style="padding:0 16px 8px;color:var(--text2);font-size:13px">Read-only preview — no changes are saved from this screen.</div>';
  }
  if (canOpenLogger && planRunUiStartingLoadEntries && planRunUiStartingLoadEntries.key === planRunUiStartingLoadKey(run, occurrence)) {
    var sle = planRunUiStartingLoadEntriesFor(run, occurrence);
    if (planRunUiStartingLoadStaleIds(sle).length) html += '<div class="rsp-note rsp-start-load-error" data-testid="planrun-starting-load-unit-changed">Your weight unit is now ' + escapeHtml(planRunUiAppUnit()) + '. Some starting loads below were typed in another unit, so they can\u2019t be used and the workout won\u2019t start with them. They are kept as you typed them: retype them in ' + escapeHtml(planRunUiAppUnit()) + ', clear them, or switch your unit back.</div>';
  }
  html += '<div class="rsp-list" data-testid="planrun-preview-list">';
  var anyStartingLoadField = false;
  (occurrence.assignments || []).forEach(function (a, aIndex) {
    var effectiveExerciseId = planRunUiPreviewEffectiveExerciseId(a, seriesValuesByRuleId);
    var exName = (typeof planCanonicalGetExerciseName === 'function') ? planCanonicalGetExerciseName(effectiveExerciseId) : effectiveExerciseId;
    html += '<div class="rsp-ex" data-testid="planrun-preview-exercise" data-exercise-id="' + escapeHtml(effectiveExerciseId) + '"><div class="rsp-ex-name">' + escapeHtml(exName) + '</div>';
    // FAILURE RECOMMENDATIONS: show what the logger will actually open.
    var frSv = seriesValuesByRuleId && typeof planRunLoggerSeriesValueForAssignment === 'function' ? planRunLoggerSeriesValueForAssignment(a, seriesValuesByRuleId) : null;
    var frSets = (frSv && frSv.value.scheduleOverride) ? frSv.value.scheduleOverride.orderedSets : a.orderedSets;
    if (frSv && frSv.value.scheduleOverride) html += '<div class="rsp-note" data-testid="planrun-preview-shifted" data-evaluation-type="' + escapeHtml(frSv.value.scheduleOverride.evaluation.evaluationType) + '" data-gateway-index="' + escapeHtml(String(frSv.value.scheduleOverride.evaluation.gatewaySetIndex)) + '">Moved here by your decision after a miss (originally planned for another Session) — ' + escapeHtml(planRunFailureEvaluationText(frSv.value.scheduleOverride.evaluation)) + '.</div>';
    var frAdj = frSv ? (frSv.value.temporaryAdjustments || []).map(function (x) { return { a: x, t: 'this Session only' }; }).concat((frSv.value.loadAdjustments || []).map(function (x) { return { a: x, t: 'ongoing' }; })) : [];
    frAdj.forEach(function (x) {
      html += '<div class="rsp-note" data-testid="planrun-preview-reduction">Reduced ' + (x.a.target === 'trainingMax' ? 'Training Max' : 'working loads') + ' by ' + x.a.amount + (x.a.unit === '%' ? '%' : ' ' + x.a.unit) + ' (' + x.t + ').</div>';
    });
    // STARTING-LOAD RESOLUTION: each set shows its prescription and, when
    // the logger will fill a weight from a committed reference, that weight
    // -- resolved by the SAME function the logger uses
    // (planRunLoggerResolveAssignment), so the preview never promises a
    // load the logger will not fill.
    var rsv = (typeof planRunLoggerResolveAssignment === 'function') ? planRunLoggerResolveAssignment(a, refs || null) : null;
    var wlEligible = !!(rsv && rsv.ref && rsv.ref.rule.adjustmentType === 'addLoad');
    var unitLabel = (typeof planRunLoggerAppWeightUnit === 'function') ? planRunLoggerAppWeightUnit() : '';
    if (canOpenLogger && rsv && rsv.startingLoadTargets && rsv.startingLoadTargets.indices.length) {
      var sameBefore = 0, sameTotal = 0;
      (occurrence.assignments || []).forEach(function (b2, bi) { var e2 = planRunUiPreviewEffectiveExerciseId(b2, seriesValuesByRuleId); if (e2 === effectiveExerciseId) { sameTotal++; if (bi < aIndex) sameBefore++; } });
      html += planRunUiStartingLoadFieldHtml(a, exName, sameTotal > 1 ? planRunUiOrdinal(sameBefore + 1) : '', rsv.startingLoadTargets, planRunUiStartingLoadEntriesFor(run, occurrence), unitLabel);
      anyStartingLoadField = true;
    }
    (frSets || []).forEach(function (s, si) {
      var summary = (typeof planFormatSetSummary === 'function') ? planFormatSetSummary(s.prescribed, false, wlEligible) : '';
      var ls = rsv && rsv.sets[si];
      var filled = !!(ls && ls.autoFilled && ls.weight !== '');
      html += '<div class="rsp-set" data-testid="planrun-preview-set" data-weight="' + escapeHtml(ls ? String(ls.weight) : '') + '">' + escapeHtml(summary) +
        (filled ? ' <span class="rsp-load" data-testid="planrun-preview-load">· ' + escapeHtml(String(ls.weight)) + ' ' + escapeHtml(unitLabel) + '</span>' : '') + '</div>';
    });
    if (rsv && rsv.fixedRefNotes && rsv.fixedRefNotes.length && typeof fxBlankNoteText === 'function') html += '<div class="rsp-note" data-testid="planrun-preview-fixedref-note">' + escapeHtml(fxBlankNoteText(rsv.fixedRefNotes)) + '</div>';
    if (rsv && rsv.unitMismatch) html += '<div class="rsp-note" data-testid="planrun-preview-unit-mismatch">' + escapeHtml((rsv.ref.value.valueKind === 'trainingMax' ? 'Training Max' : 'Working Load') + ' is recorded in ' + rsv.ref.value.currentValue.unit + ' (' + rsv.ref.value.currentValue.amount + ' ' + rsv.ref.value.currentValue.unit + '), not your current unit (' + unitLabel + '), so it is not filled in.') + '</div>';
    html += '</div>';
  });
  html += '</div>';
  if (anyStartingLoadField) {
    var clrHidden = !planRunUiStartingLoadsHaveValues(planRunUiStartingLoadEntriesFor(run, occurrence));
    html += '<div class="rsp-start-load-clear-row"><button type="button" class="rsp-start-load-clear" data-testid="planrun-starting-load-clear" data-planrun-action="clear-starting-loads"' + (clrHidden ? ' hidden' : '') + '>Clear starting loads</button></div>';
  }

  container.innerHTML = html;
}

// =============================================================================
// RELEASE B -- "Choose your Working Load" (spec 3.1-3.3), Settings "Pending
// saves" (spec 9.4 / 9.6) and the legacy Run note (spec 6).
//
// The choice is OPTIONAL: it appears after a first workout whose sets used
// different weights (Strict / Volume), and later from the Program's TRAIN
// card while it is still available. "Leave unset" writes nothing; skipping
// never blocks training (the next workout simply sets it, as before). Each
// choice is ONE separate request (never combined with a Finish), sent
// through the attempt layer: stored first, then sent; a refusal, timeout or
// missing receipt is "Unconfirmed", never "Not saved".
// =============================================================================
var planRunChoiceUi = { phase: 'idle', planRunId: null, items: [], index: 0, attempt: null, message: null, epoch: 0, afterDecisions: false, finishOpByWorkout: {}, countByRun: {}, countEpochByRun: {} };
function planRunChoiceUiContainer() { return document.getElementById('page-run-wl-choice'); }
function planRunChoiceUiKnownOccurrenceIds(planRunId) {
  return (typeof planRunFailureUiKnownOccurrenceIds === 'function') ? planRunFailureUiKnownOccurrenceIds(planRunId) : [];
}
function planRunChoiceUiAvailable() {
  return typeof fsPlanRunPersistence !== 'undefined' && !!fsPlanRunPersistence.fsPlanRunListWorkingLoadChoices && typeof planRunAttemptsApi === 'function';
}
// The standalone Rule's choice needs W's Finish operation id. CORRECTION
// ROUND: the listing now recovers it from W's committed Finish receipt on the
// server, so every device can offer it; this Finish or the device's attempt
// store are used only as a fallback (an entry with none is not offered).
function planRunChoiceUiFillFinishOps(items) {
  var api = planRunAttemptsApi(); var uidNow = planRunUiCurrentUid();
  var need = items.filter(function (it) { return !it.finishOperationId && !planRunChoiceUi.finishOpByWorkout[it.workoutId]; });
  if (!need.length || !api) return Promise.resolve(items);
  return api.storeFor(uidNow).then(function (st) { return st.all(); }).then(function (all) {
    all.forEach(function (r) { if (r.type === 'runFinish' && r.phase === 'committed' && r.pkg && r.pkg.workoutId) planRunChoiceUi.finishOpByWorkout[r.pkg.workoutId] = r.operationId; });
    return items;
  }, function () { return items; });
}
function planRunChoiceUiList(planRunId, extraOccurrenceIds) {
  var uidNow = planRunUiCurrentUid();
  var occ = planRunChoiceUiKnownOccurrenceIds(planRunId).concat(extraOccurrenceIds || []);
  return Promise.resolve(fsPlanRunPersistence.fsPlanRunListWorkingLoadChoices({ ownerUid: uidNow, planRunId: planRunId, occurrenceIds: occ })).then(function (r) {
    if (!r || r.outcome !== 'verified') return null;
    return planRunChoiceUiFillFinishOps(r.choices).then(function (items) {
      return items.map(function (it) { return Object.assign({}, it, { finishOperationId: it.finishOperationId || planRunChoiceUi.finishOpByWorkout[it.workoutId] || null }); })
        .filter(function (it) { return !!it.finishOperationId; });
    });
  });
}
// Called by the logger right after a Finish is confirmed (screen visible).
// Returns true when the choice screen was opened.
function planRunChoiceUiAfterFinish(pkg, result) {
  if (!planRunChoiceUiAvailable()) return Promise.resolve(false);
  planRunChoiceUi.finishOpByWorkout[pkg.workoutId] = pkg.operationId;
  var hasDecisions = !!(result && Array.isArray(result.progressionDecisions) && result.progressionDecisions.length);
  return planRunChoiceUiList(pkg.planRunId, [pkg.occurrenceId]).then(function (items) {
    items = (items || []).filter(function (it) { return it.workoutId === pkg.workoutId; });
    if (!items.length) return false;
    planRunChoiceUi.returnPage = null;
    planRunChoiceUiOpen(pkg.planRunId, items, hasDecisions);
    return true;
  }, function () { return false; });
}
function planRunChoiceUiOpenForRun(planRunId) {
  if (!planRunChoiceUiAvailable()) return;
  planRunChoiceUi.returnPage = null;
  var epoch = ++planRunChoiceUi.epoch;
  planRunChoiceUi.phase = 'loading'; planRunChoiceUi.planRunId = planRunId; planRunChoiceUi.items = []; planRunChoiceUi.message = null;
  planRunChoiceUiWire(); showPage('page-run-wl-choice'); planRunChoiceUiRender();
  planRunChoiceUiList(planRunId, []).then(function (items) {
    if (epoch !== planRunChoiceUi.epoch) return;
    if (!items) { planRunChoiceUi.phase = 'error'; planRunChoiceUiRender(); return; }
    planRunChoiceUi.items = items; planRunChoiceUi.index = 0; planRunChoiceUi.phase = items.length ? 'choose' : 'none'; planRunChoiceUiRender();
  }, function () { if (epoch === planRunChoiceUi.epoch) { planRunChoiceUi.phase = 'error'; planRunChoiceUiRender(); } });
}
function planRunChoiceUiOpen(planRunId, items, afterDecisions) {
  ++planRunChoiceUi.epoch;
  Object.assign(planRunChoiceUi, { phase: 'choose', planRunId: planRunId, items: items, index: 0, attempt: null, message: null, afterDecisions: !!afterDecisions });
  planRunChoiceUiWire(); showPage('page-run-wl-choice'); planRunChoiceUiRender();
}
function planRunChoiceUiWire() {
  var el = planRunChoiceUiContainer();
  if (!el || el.__wlcWired) return;
  el.addEventListener('click', planRunChoiceUiHandleClick);
  el.__wlcWired = true;
}
function planRunChoiceUiHandleClick(event) {
  var btn = event.target.closest ? event.target.closest('[data-wlc-action]') : null;
  if (!btn || btn.disabled) return;
  var a = btn.getAttribute('data-wlc-action');
  if (a === 'choose') planRunChoiceUiChoose(Number(btn.getAttribute('data-wlc-index')));
  else if (a === 'skip' || a === 'next') planRunChoiceUiNext();
  else if (a === 'check') planRunChoiceUiAttemptAction('checkStatus');
  else if (a === 'retry') planRunChoiceUiAttemptAction('retry');
  else if (a === 'stop') planRunChoiceUiAttemptAction('stop');
  else if (a === 'decide') { if (typeof planRunFailureUiOpenForRun === 'function') planRunFailureUiOpenForRun(planRunChoiceUi.planRunId); }
  else if (a === 'back') { planRunChoiceUi.phase = 'idle'; planRunChoiceUiReturn(); }
}
function planRunChoiceUiNext() {
  var st = planRunChoiceUi;
  st.attempt = null; st.message = null;
  if (st.index + 1 < st.items.length) { st.index++; st.phase = 'choose'; planRunChoiceUiRender(); return; }
  st.phase = 'idle';
  if (st.afterDecisions && typeof planRunFailureUiOpenForRun === 'function') { planRunChoiceUi.returnPage = null; planRunFailureUiOpenForRun(st.planRunId); return; }
  planRunChoiceUiReturn();
}
function planRunChoiceUiChoose(i) {
  var st = planRunChoiceUi, it = st.items[st.index];
  if (!it || st.phase !== 'choose' || !it.choices[i]) return;
  var api = planRunAttemptsApi();
  if (!api) { st.phase = 'blocked'; planRunChoiceUiRender(); return; }
  var epoch = st.epoch;
  st.phase = 'saving'; st.chosen = it.choices[i]; planRunChoiceUiRender();
  api.prepareChoice({ planRunId: st.planRunId, stateKind: it.stateKind, stateId: it.stateId, ruleOrSeriesId: it.ruleOrSeriesId, workoutId: it.workoutId,
    finishOperationId: it.finishOperationId, chosen: it.choices[i] }).then(function (a) {
    if (typeof planRunAttemptsRefreshHold === 'function') planRunAttemptsRefreshHold();
    return api.send(a);
  }, function (err) {
    if (err && err.code === 'unresolvedAttemptExists' && err.attempt) return err.attempt;   // an earlier choice for this Working Load is still unresolved: show it
    return { phase: 'blocked', reason: 'storeUnavailable' };
  }).then(function (r) { if (epoch === planRunChoiceUi.epoch) planRunChoiceUiShowOutcome(r); });
}
function planRunChoiceUiAttemptAction(kind) {
  var st = planRunChoiceUi, api = planRunAttemptsApi();
  if (!st.attempt || !api) return;
  var epoch = st.epoch, a = st.attempt;
  st.phase = 'saving'; planRunChoiceUiRender();
  Promise.resolve(kind === 'checkStatus' ? api.checkStatus(a) : kind === 'stop' ? api.stop(a) : api.retry(a)).then(function (r) {
    if (epoch === planRunChoiceUi.epoch) planRunChoiceUiShowOutcome(r && r.phase === 'blocked' ? Object.assign({}, a, { phase: a.phase, storeBlocked: true }) : r, kind);
  }, function () { if (epoch === planRunChoiceUi.epoch) planRunChoiceUiShowOutcome(Object.assign({}, a, { storeBlocked: true }), kind); });
}
function planRunChoiceUiShowOutcome(r, kind) {
  var st = planRunChoiceUi;
  if (typeof planRunAttemptsRefreshHold === 'function') planRunAttemptsRefreshHold();
  if (!r || (r.phase === 'blocked' && !r.pkg)) { st.phase = 'blocked'; planRunChoiceUiRender(); return; }
  st.attempt = r.pkg ? r : st.attempt;
  st.lastAction = kind || 'send';
  if (r.phase === 'committed') {
    st.phase = 'saved';
    st.newDecision = !!r.progressionDecision;
    if (st.newDecision) st.afterDecisions = true;
    if (typeof planRunFailureUi !== 'undefined' && planRunFailureUi.countEpochByRun) delete planRunFailureUi.countEpochByRun[st.planRunId];
    delete planRunChoiceUi.countEpochByRun[st.planRunId];
  } else if (r.phase === 'notCommitted') st.phase = 'notSaved';
  else if (r.phase === 'integrityConflict') st.phase = 'needsReview';
  else st.phase = 'unconfirmed';
  st.storeBlocked = !!r.storeBlocked || !!r.storeError;
  planRunChoiceUiRender();
}
function planRunChoiceUiNotSavedText(reason) {
  if (reason === 'userStopped') return 'you stopped this save.';
  if (reason === 'conflict' || reason === 'changedSinceOpened') return 'it changed elsewhere.';
  return 'it is no longer available (for example, the Working Load was set or a later workout used it).';
}
function planRunChoiceUiRender() {
  var el = planRunChoiceUiContainer();
  if (!el) return;
  var st = planRunChoiceUi, esc = escapeHtml;
  var h = '<div class="page-title-zone"><div class="page-title-zone-title" data-testid="wlc-title">Choose your Working Load</div></div><div class="fr-wrap" data-testid="wlc-screen" data-phase="' + esc(st.phase) + '">';
  var actions = function (inner) { return '<div class="fr-actions">' + inner + '</div>'; };
  var backBtn = '<button type="button" class="btn fr-secondary" data-testid="wlc-back" data-wlc-action="back">' + (st.returnPage === 'page-history' ? 'Back to HISTORY' : 'Back to TRAIN') + '</button>';
  if (st.phase === 'loading') { el.innerHTML = h + '<p class="fr-muted">Loading…</p></div>'; return; }
  if (st.phase === 'error') { el.innerHTML = h + '<p class="fr-problem" role="alert">This can’t be shown safely right now. Nothing was changed.</p>' + actions(backBtn) + '</div>'; return; }
  if (st.phase === 'none') { el.innerHTML = h + '<p data-testid="wlc-none">No Working Load is waiting to be chosen for this Program.</p>' + actions(backBtn) + '</div>'; return; }
  if (st.phase === 'blocked') { el.innerHTML = h + '<p class="fr-problem" role="alert" data-testid="wlc-blocked">This choice can’t be saved safely on this device right now, so nothing was sent.</p>' + actions('<button type="button" class="btn fr-secondary" data-testid="wlc-skip" data-wlc-action="skip">Leave unset</button>') + '</div>'; return; }
  var it = st.items[st.index];
  if (!it) { el.innerHTML = h + actions(backBtn) + '</div>'; return; }
  var exName = (typeof planCanonicalGetExerciseName === 'function') ? planCanonicalGetExerciseName(it.exerciseId) : it.exerciseId;
  var weights = it.choices.map(function (c) { return planRunFailureFormatValue(c); });
  h += '<div class="fr-card"><div class="fr-ex" data-testid="wlc-exercise">' + esc(exName) + '</div>' + (it.seriesName ? '<div class="fr-sub">' + esc(it.seriesName) + '</div>' : '') +
    '<p class="fr-muted" data-testid="wlc-why">Your sets used different weights (' + esc(weights.join(', ')) + '), so your Working Load wasn’t set. Choose the weight to use as your Working Load, or leave it unset — your next workout will set it from your logged weight.</p>' +
    (it.stateKind === 'rule' ? '<p class="fr-muted" data-testid="wlc-standalone-note">This exercise’s progression belongs to this one Session, so the chosen value is only recorded; no later Session uses it.</p>' : '') +
    '</div>';
  if (st.phase === 'choose') {
    h += actions(it.choices.map(function (c, i) {
      return '<button type="button" class="btn fr-primary" data-testid="wlc-choice" data-wlc-action="choose" data-wlc-index="' + i + '">' + esc(planRunFailureFormatValue(c)) + '</button>';
    }).join('') + '<button type="button" class="btn fr-secondary" data-testid="wlc-skip" data-wlc-action="skip">Leave unset</button>');
  } else if (st.phase === 'saving') {
    h += '<p class="fr-muted" data-testid="wlc-saving" role="status">Saving…</p>';
  } else if (st.phase === 'saved') {
    h += '<p class="fr-ok" data-testid="wlc-saved" role="status">Saved. Your Working Load is ' + esc(planRunFailureFormatValue(st.attempt.pkg.chosen)) + '.</p>';
    if (st.newDecision) h += '<p class="fr-muted" data-testid="wlc-decision-note">A progression decision based on this Working Load is waiting.</p>';
    h += actions(st.newDecision ? '<button type="button" class="btn fr-primary" data-testid="wlc-decide" data-wlc-action="decide">Review decision</button>' : '<button type="button" class="btn fr-primary" data-testid="wlc-next" data-wlc-action="next">Continue</button>');
  } else if (st.phase === 'notSaved') {
    h += '<p class="fr-problem" data-testid="wlc-not-saved" role="alert">Not saved — ' + esc(planRunChoiceUiNotSavedText(st.attempt && st.attempt.reason)) + '</p>' +
      actions('<button type="button" class="btn fr-secondary" data-testid="wlc-next" data-wlc-action="next">Continue</button>');
  } else if (st.phase === 'needsReview') {
    h += '<p class="fr-problem" data-testid="wlc-needs-review" role="alert">Couldn’t be confirmed — needs review. Something unexpected is stored for this save, so it is kept as it is. It is listed in Settings → Pending saves.</p>' +
      actions('<button type="button" class="btn fr-secondary" data-testid="wlc-next" data-wlc-action="next">Continue</button>');
  } else if (st.phase === 'unconfirmed') {
    h += '<p class="fr-problem" data-testid="wlc-unconfirmed" role="alert">Unconfirmed — we couldn’t confirm whether your choice (' + esc(planRunFailureFormatValue(st.attempt.pkg.chosen)) + ') was saved. Nothing is shown as saved until we know.' +
      (st.lastAction === 'stop' ? ' Stop wasn’t confirmed yet — you can try again.' : '') + (st.storeBlocked ? ' This device couldn’t update its save record.' : '') + '</p>' +
      '<p class="fr-muted" data-testid="wlc-stop-help">Stop this save: if the earlier save already reached the server, it stays saved. Otherwise it is cancelled for good.</p>' +
      actions('<button type="button" class="btn fr-primary" data-testid="wlc-check" data-wlc-action="check">Check Status</button>' +
        '<button type="button" class="btn fr-secondary" data-testid="wlc-retry" data-wlc-action="retry">Retry</button>' +
        '<button type="button" class="btn fr-secondary" data-testid="wlc-stop" data-wlc-action="stop">Stop this save</button>' +
        '<button type="button" class="btn fr-secondary" data-testid="wlc-later" data-wlc-action="back">Decide later (kept in Settings → Pending saves)</button>');
  }
  el.innerHTML = h + '</div>';
}
// TRAIN card: a Working Load still waiting to be chosen (looked up at most
// once per Run per TRAIN refresh, like the decision count).
function planRunChoiceUiEnsureCount(planRunId, epoch) {
  if (!planRunChoiceUiAvailable() || !planRunId || planRunChoiceUi.countEpochByRun[planRunId] === epoch) return;
  planRunChoiceUi.countEpochByRun[planRunId] = epoch;
  var uidNow = planRunUiCurrentUid();
  if (!uidNow) return;
  planRunChoiceUiList(planRunId, []).then(function (items) {
    if (!items || planRunUiCurrentUid() !== uidNow) return;
    if ((planRunChoiceUi.countByRun[planRunId] || 0) !== items.length) {
      planRunChoiceUi.countByRun[planRunId] = items.length;
      if (typeof planRunUiRenderSection === 'function') planRunUiRenderSection();
    }
  }, function () {});
}
function planRunChoiceUiPendingCount(planRunId) { return planRunChoiceUi.countByRun[planRunId] || 0; }
// CORRECTION ROUND (finding 4) -- the completed workout's WL control. Inside
// the workout's HISTORY "Program details", while that workout's initial
// Working Load choice is still eligible, a "WL: Not set" control is shown for
// each such Working Load. Pressing it re-checks eligibility on the server and
// opens the same optional "Choose your Working Load" screen; the choice's own
// transaction checks it again when saving. Returning goes back to the same
// workout in HISTORY. This changes the ENTRY POINT only: no reference editing
// (Release C) and no workout editing. Editing a recorded weight never changes
// a Working Load.
// HISTORY WL request currently in flight (at most one). See planRunChoiceUiHistoryLive.
var planRunChoiceUiHistoryReq = null, planRunChoiceUiHistorySeq = 0;
// The two places a completed workout's card shows "WL: Not set": HISTORY and
// TRAIN's Recent Workouts. Each request remembers which one it came from.
var PLAN_RUN_WL_ORIGINS = {
  history: { page: 'page-history', cardPrefix: 'hist-expanded-' },
  recent:  { page: 'page-home',    cardPrefix: 'recent-expanded-' }
};
function planRunChoiceUiOriginOf(containerEl) {
  var id = (containerEl && containerEl.id) || '';
  if (id.indexOf(PLAN_RUN_WL_ORIGINS.recent.cardPrefix) === 0) return PLAN_RUN_WL_ORIGINS.recent;
  if (id.indexOf(PLAN_RUN_WL_ORIGINS.history.cardPrefix) === 0) return PLAN_RUN_WL_ORIGINS.history;
  return null;
}
function planRunChoiceUiHistoryBegin(wid, btn, origin) {
  planRunChoiceUiHistoryReq = { seq: ++planRunChoiceUiHistorySeq, wid: wid, btn: btn, origin: origin, ownerUid: planRunUiCurrentUid(), accountGen: planRunUiAccountGen, epoch: planRunChoiceUi.epoch };
  return planRunChoiceUiHistoryReq;
}
// Checked immediately before a result may change any screen or state.
function planRunChoiceUiHistoryLive(req) {
  if (!req || planRunChoiceUiHistoryReq !== req) return false;
  if (req.ownerUid == null || req.ownerUid !== planRunUiCurrentUid() || req.accountGen !== planRunUiAccountGen || req.epoch !== planRunChoiceUi.epoch) return false;
  if (typeof currentWorkout !== 'undefined' && currentWorkout) return false;   // another workout is open
  if (!req.origin) return false;
  var pg = document.getElementById(req.origin.page);
  if (!pg || !pg.classList.contains('active')) return false;                 // left the page it came from
  if (!req.btn || !req.btn.isConnected) return false;                          // card re-rendered / another opened
  var card = document.getElementById(req.origin.cardPrefix + req.wid);
  if (!card || card.style.display === 'none' || !card.contains(req.btn)) return false;
  return true;
}
function planRunChoiceUiHistoryFill(wid, containerEl) {
  if (!planRunChoiceUiAvailable() || !containerEl) return;
  var origin = planRunChoiceUiOriginOf(containerEl);
  if (!origin) return;
  var w = ((typeof appDb !== 'undefined' && (appDb.workoutRecords || appDb.workouts)) || []).filter(function (x) { return x.id === wid; })[0];
  var box = containerEl.querySelector('[data-hist-prog]');
  if (!w || !w.planRunId || !w.planOccurrenceId || !box) return;
  var uidNow = planRunUiCurrentUid(), tries = 0;
  // The Program details body is filled asynchronously; add the control once it is.
  (function waitLoaded() {
    if (!box.isConnected || planRunUiCurrentUid() !== uidNow) return;
    if (box.getAttribute('data-loaded') !== '1' && tries++ < 100) { setTimeout(waitLoaded, 150); return; }
    planRunChoiceUiList(w.planRunId, [w.planOccurrenceId]).then(function (items) {
      items = (items || []).filter(function (it) { return it.workoutId === wid; });
      var body = box.querySelector('[data-hist-prog-body]') || box;
      if (!items.length || !box.isConnected || planRunUiCurrentUid() !== uidNow || box.querySelector('[data-testid="history-wl"]')) return;
      var wrap = document.createElement('div');
      wrap.setAttribute('data-testid', 'history-wl'); wrap.className = 'hist-wl';
      wrap.innerHTML = items.map(function (it, i) {
        var exName = (typeof planCanonicalGetExerciseName === 'function') ? planCanonicalGetExerciseName(it.exerciseId) : it.exerciseId;
        return '<div class="hist-wl-row" data-testid="history-wl-row"><span class="hist-wl-ex">' + escapeHtml(exName) + (it.seriesName ? ' (' + escapeHtml(it.seriesName) + ')' : '') + '</span>' +
          '<button type="button" class="hist-wl-btn" data-testid="history-wl-choice-btn" data-wl-index="' + i + '" aria-label="Working Load for ' + escapeHtml(exName) + ': not set. Choose it from this workout">WL: Not set</button></div>';
      }).join('') + '<div class="fr-muted hist-wl-help">Your sets used different weights, so the Working Load wasn’t set. Optional: tap WL to choose it from the weights you logged.</div>';
      wrap.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var btn = ev.target.closest ? ev.target.closest('[data-testid="history-wl-choice-btn"]') : null;
        if (!btn || btn.disabled) return;
        var it0 = items[Number(btn.getAttribute('data-wl-index'))];
        btn.disabled = true;
        // Re-check eligibility now (the server's current state), then open.
        // The request is bound to its owner, account generation, choice epoch
        // and this exact button; a newer request, an account change, leaving
        // the page it came from (HISTORY or TRAIN) or opening another workout
        // makes it stale, and a stale result (success or failure) changes nothing.
        var req = planRunChoiceUiHistoryBegin(wid, btn, origin);
        planRunChoiceUiList(w.planRunId, [w.planOccurrenceId]).then(function (fresh) {
          if (!planRunChoiceUiHistoryLive(req)) return;
          planRunChoiceUiHistoryReq = null;
          var still = (fresh || []).filter(function (x) { return x.workoutId === wid && x.stateId === it0.stateId; });
          if (!still.length) {
            btn.closest('.hist-wl-row').innerHTML = '<span class="fr-muted" data-testid="history-wl-gone">This Working Load can no longer be chosen from this workout (it was set, or a later workout used it).</span>';
            return;
          }
          planRunChoiceUi.returnPage = origin.page; planRunChoiceUi.returnWorkoutId = wid;
          planRunChoiceUiOpen(w.planRunId, still, false);
        }, function () { if (!planRunChoiceUiHistoryLive(req)) return; planRunChoiceUiHistoryReq = null; btn.disabled = false; });
      });
      body.appendChild(wrap);
    }, function () {});
  })();
}
function planRunChoiceUiReturn() {
  var to = planRunChoiceUi.returnPage, wid = planRunChoiceUi.returnWorkoutId;
  planRunChoiceUi.returnPage = null; planRunChoiceUi.returnWorkoutId = null;
  var fromRecent = to === 'page-home' && !!wid;
  if (fromRecent) showPage('page-home');
  else if (to !== 'page-history' || typeof showHistoryPage !== 'function') { showPage('page-home'); return; }
  else showHistoryPage();
  // Back to the SAME workout on the page it came from: its card opened,
  // Program details open, scrolled into view. (TRAIN shows only recent
  // workouts; if it is no longer listed, TRAIN is simply shown.)
  var prefix = fromRecent ? 'recent-expanded-' : 'hist-expanded-', page = fromRecent ? 'page-home' : 'page-history';
  var tries = 0;
  (function reopen() {
    if (!document.querySelector('#' + page + '.active')) return;   // the user moved on
    var card = document.getElementById(prefix + wid);
    if (!card) {
      if (tries++ < 40) { if (!fromRecent && tries % 5 === 0 && typeof showMoreHistory === 'function') showMoreHistory(); setTimeout(reopen, 150); }
      return;
    }
    if (card.style.display === 'none') {
      if (fromRecent && typeof toggleRecentCard === 'function') toggleRecentCard(wid);
      else if (!fromRecent && typeof toggleHistoryCard === 'function') toggleHistoryCard(wid);
    }
    var tog = card.querySelector('[data-testid="hist-prog-toggle"]');
    if (tog && tog.getAttribute('aria-expanded') !== 'true' && typeof histProgToggle === 'function') histProgToggle(tog);
    var host = card.closest('.recent-card') || card;
    if (host.scrollIntoView) host.scrollIntoView({ block: 'start' });
  })();
}
function planRunChoiceUiResetForAuthChange() {
  planRunChoiceUi.epoch++;
  planRunChoiceUiHistoryReq = null;
  Object.assign(planRunChoiceUi, { phase: 'idle', planRunId: null, items: [], index: 0, attempt: null, message: null, afterDecisions: false, finishOpByWorkout: {}, countByRun: {}, countEpochByRun: {} });
  var el = planRunChoiceUiContainer(); if (el) el.innerHTML = '';
}

// ---- LEGACY RUNS (spec 6): a Run started before progression approvals ----
function planRunUiIsLegacyOccurrence(occ) {
  var legacy = false;
  ((occ && occ.assignments) || []).forEach(function (a) { (a.rules || []).forEach(function (rl) { if (rl.enabled && rl.successRequiresApproval !== true) legacy = true; }); });
  return legacy;
}

// ---- SETTINGS -> PENDING SAVES (spec 9.4, 9.6) ----------------------------
// Lists this account's unresolved saves on this device with Check Status,
// Retry and Stop this save; counts other accounts' unresolved saves; and
// says whether this device is ready for an app rollback.
var planRunPendingSaves = { busy: false, message: null, items: [], loaded: false, epoch: 0 };
function planRunPendingSavesRender() {
  var el = document.getElementById('settings-pending-saves');
  if (!el) return;
  var api = (typeof planRunAttemptsApi === 'function') ? planRunAttemptsApi() : null;
  var uidNow = planRunUiCurrentUid();
  var readiness = (typeof planRunAttemptsLastReadiness === 'function') ? planRunAttemptsLastReadiness() : null;
  var st = planRunPendingSaves, esc = escapeHtml;
  var label = function (t) { return t === 'runFinish' ? 'Workout save' : t === 'runProgressionChooseWorkingLoad' ? 'Working Load choice' : 'Working Load / Training Max change'; };
  var phaseText = function (p) { return p === 'integrityConflict' ? 'Couldn’t be confirmed — needs review' : (p === 'prepared' || p === 'sending') ? 'Sending or unconfirmed' : 'Unconfirmed'; };
  var h = '<label>Pending saves</label>';
  if (!api || !uidNow) { el.innerHTML = h + '<div class="settings-pending-muted" data-testid="pending-saves-unavailable">Pending saves can’t be checked on this device.</div>'; return; }
  if (!st.items.length) h += '<div class="settings-pending-muted" data-testid="pending-saves-empty">' + (st.loaded ? 'No unresolved saves for this account.' : 'Checking…') + '</div>';
  st.items.forEach(function (a, i) {
    var what = a.type === 'runProgressionChooseWorkingLoad' && a.pkg && a.pkg.chosen ? ' (' + planRunFailureFormatValue(a.pkg.chosen) + ')' : '';
    h += '<div class="settings-pending-item" data-testid="pending-save" data-operation-id="' + esc(a.operationId) + '" data-phase="' + esc(a.phase) + '">' +
      '<div>' + esc(label(a.type) + what) + ' — <span data-testid="pending-save-phase">' + esc(phaseText(a.phase)) + '</span></div>';
    // CORRECTION ROUND: a workout save is recoverable here even when no
    // workout or draft is open -- Check Status reads the server evidence for
    // its retained package, Retry re-sends that same package (same id), and
    // Stop fences it. Only while that very workout is open on this screen
    // are its controls left to the workout itself.
    var finishOpen = a.type === 'runFinish' && typeof currentWorkout !== 'undefined' && currentWorkout && a.pkg && currentWorkout.id === a.pkg.workoutId;
    if (a.type === 'runFinish' && a.pkg && a.pkg.workout) h += '<div class="settings-pending-muted">' + esc((a.pkg.workout.name || 'Workout') + (a.pkg.workout.date ? ' · ' + new Date(a.pkg.workout.date).toLocaleDateString() : '')) + '</div>';
    if (finishOpen) h += '<div class="settings-pending-muted" data-testid="pending-save-finish-open">This workout is open: use the buttons under Finish.</div>';
    else if (a.phase !== 'integrityConflict') h += '<div class="settings-pending-actions">' +
      '<button type="button" class="btn btn-secondary btn-sm" data-testid="pending-save-check" data-ps-action="check" data-ps-index="' + i + '"' + (st.busy ? ' disabled' : '') + '>Check Status</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-testid="pending-save-retry" data-ps-action="retry" data-ps-index="' + i + '"' + (st.busy ? ' disabled' : '') + '>Retry</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-testid="pending-save-stop" data-ps-action="stop" data-ps-index="' + i + '"' + (st.busy ? ' disabled' : '') + '>Stop this save</button></div>';
    h += '</div>';
  });
  if (st.items.some(function (a) { return a.phase !== 'integrityConflict'; })) h += '<div class="settings-pending-muted">Stop this save: if the earlier save already reached the server, it stays saved. Otherwise it is cancelled for good' + (st.items.some(function (a) { return a.type === 'runFinish'; }) ? ' (for a workout save, that workout is then not saved; if it is still open or waiting to be resumed, you can save it again from there)' : '') + '.</div>';
  if (st.message) h += '<div class="settings-pending-muted" data-testid="pending-saves-message">' + esc(st.message) + '</div>';
  // Spec 9.6 draft gate: a workout whose save was stopped and that is still
  // open or kept to be resumed must be saved again or cancelled first.
  var blocking = (readiness && readiness.blocking) || [];
  var drafts = blocking.filter(function (b) { return b.phase === 'fencedDraft'; });
  var myDrafts = drafts.filter(function (b) { return b.owner === uidNow; });
  myDrafts.forEach(function (b) {
    var nm = esc(b.name || 'Workout');
    var cwOpen = typeof currentWorkout !== 'undefined' && currentWorkout && !currentWorkout._isEdit && currentWorkout.id === b.workoutId;
    h += '<div class="settings-pending-item" data-testid="pending-save-stopped-workout" data-workout-id="' + esc(b.workoutId) + '">';
    if (cwOpen) h += '<div>' + nm + ' — its save was stopped and it hasn’t been saved yet.</div><div class="settings-pending-muted">To get ready: go to the workout and tap Save workout again, or cancel the workout.</div>' +
      '<div class="settings-pending-actions"><button type="button" class="btn btn-secondary btn-sm" data-testid="pending-save-go-workout" data-ps-action="goWorkout">Go to workout</button></div>';
    else if (b.unreadable) h += '<div>' + nm + ' — its save was stopped. The kept workout on this device can’t be checked right now.</div><div class="settings-pending-muted">Open the kept workout (resume it, then Finish it, or discard it).</div>' +
      '<div class="settings-pending-actions"><button type="button" class="btn btn-secondary btn-sm" data-testid="pending-save-show-draft" data-ps-action="showDraft">Show kept workout</button></div>';
    else h += '<div>' + nm + ' — its save was stopped and the workout is waiting to be resumed.</div><div class="settings-pending-muted">To get ready: resume it and save it again, or discard it.</div>' +
      '<div class="settings-pending-actions"><button type="button" class="btn btn-secondary btn-sm" data-testid="pending-save-show-draft" data-ps-action="showDraft">Show kept workout</button></div>';
    h += '</div>';
  });
  var others = blocking.filter(function (b) { return b.owner !== uidNow; }).length;
  if (others) h += '<div class="settings-pending-muted" data-testid="pending-saves-other-accounts">Other accounts on this device have ' + others + ' unresolved save' + (others === 1 ? '' : 's') + ' or stopped workout' + (others === 1 ? '' : 's') + '. Sign in as that account to resolve ' + (others === 1 ? 'it' : 'them') + '.</div>';
  var ready = !!(readiness && readiness.ready);
  var why = [];
  if (!ready) {
    if (readiness && readiness.error) why.push('save records can’t be checked');
    if (blocking.some(function (b) { return b.phase !== 'fencedDraft'; })) why.push('unresolved saves remain');
    if (drafts.some(function (b) { return !b.unreadable; })) why.push('a workout with a stopped save must be saved again or cancelled');
    if (drafts.some(function (b) { return b.unreadable; })) why.push('a kept workout can’t be checked right now');
  }
  h += '<div class="settings-pending-muted" data-testid="pending-saves-rollback" data-ready="' + (ready ? 'yes' : 'no') + '">' + (ready ? 'This device is ready to roll back to an older app version.' : 'This device is not ready to roll back to an older app version' + (why.length ? ' (' + why.join('; ') + ')' : '') + '.') + '</div>';
  el.innerHTML = h;
  if (!el.__psWired) { el.addEventListener('click', planRunPendingSavesClick); el.__psWired = true; }
}
function planRunPendingSavesLoad() {
  var api = (typeof planRunAttemptsApi === 'function') ? planRunAttemptsApi() : null;
  var uidNow = planRunUiCurrentUid();
  var epoch = ++planRunPendingSaves.epoch;
  planRunPendingSaves.loaded = false; planRunPendingSaves.items = []; planRunPendingSaves.message = null;
  planRunPendingSavesRender();
  if (!api || !uidNow) return;
  Promise.all([api.unresolved(), planRunAttemptsRefreshHold(true)]).then(function (r) {
    if (epoch !== planRunPendingSaves.epoch || planRunUiCurrentUid() !== uidNow) return;
    planRunPendingSaves.items = r[0]; planRunPendingSaves.loaded = true; planRunPendingSavesRender();
  }, function () {
    if (epoch !== planRunPendingSaves.epoch) return;
    planRunPendingSaves.loaded = true; planRunPendingSaves.message = 'Save records can’t be read on this device.'; planRunPendingSavesRender();
  });
}
function planRunPendingSavesClick(event) {
  var btn = event.target.closest ? event.target.closest('[data-ps-action]') : null;
  if (!btn || btn.disabled) return;
  var act = btn.getAttribute('data-ps-action');
  if (act === 'goWorkout') {
    if (typeof currentWorkout !== 'undefined' && currentWorkout && !currentWorkout._isEdit) { closeModal('modal-settings'); showPage('page-log'); }
    return;
  }
  if (act === 'showDraft') {
    var u = planRunUiCurrentUid();
    if (typeof currentWorkout !== 'undefined' && currentWorkout) { showToast('Finish or cancel the open workout first.', 'error'); return; }
    closeModal('modal-settings');
    if (u && typeof awDraftOfferRecovery === 'function') awDraftOfferRecovery(u);
    return;
  }
  var a = planRunPendingSaves.items[Number(btn.getAttribute('data-ps-index'))], api = planRunAttemptsApi();
  if (!a || !api || planRunPendingSaves.busy) return;
  var kind = btn.getAttribute('data-ps-action');
  planRunPendingSaves.busy = true; planRunPendingSavesRender();
  Promise.resolve(kind === 'check' ? api.checkStatus(a) : kind === 'stop' ? api.stop(a) : api.retry(a)).then(function (r) {
    planRunPendingSaves.busy = false;
    var p = r && r.phase;
    planRunPendingSaves.lastMessage = p === 'committed' ? 'Saved.' : p === 'notCommitted' ? 'Not saved — ' + planRunChoiceUiNotSavedText(r.reason) : p === 'integrityConflict' ? 'Couldn’t be confirmed — needs review.' : 'Still unconfirmed.';
    if (p === 'committed') { delete planRunChoiceUi.countEpochByRun[a.pkg.planRunId]; if (typeof planRunFailureUi !== 'undefined') delete planRunFailureUi.countEpochByRun[a.pkg.planRunId]; }
    var msg = planRunPendingSaves.lastMessage;
    planRunPendingSavesLoad(); planRunPendingSaves.message = msg; planRunPendingSavesRender();
  }, function () { planRunPendingSaves.busy = false; planRunPendingSaves.message = 'Still unconfirmed.'; planRunPendingSavesRender(); });
}
