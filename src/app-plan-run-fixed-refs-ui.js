'use strict';
// =============================================================================
// FIXED PERCENTAGE REFERENCES -- screens.
//  1. fxChooserOpen: "Choose from HISTORY" for one exercise and reference type.
//     Lists every matching saved result (newest first), not only the best or
//     latest. Estimated 1RM: each set with an E1RM (the app's own formula).
//     1RM: recorded singles, each offered with an explicit "Use as 1RM".
//     A result in another weight unit is shown but can't be chosen (never
//     converted). Choosing changes nothing in HISTORY.
//  2. The Run's "Fixed references" screen (Run menu): each reference's value
//     and source, and an explicit Change (HISTORY or typed), saved with an
//     expected-version check. A change applies to Sessions not yet started;
//     a started Session keeps the value it started with.
// Used by app-plan-run-start-ui.js (Start rows) and app-plan-run-ui.js (menu).
//
// REVISION 1 (Codex review):
//  - Saving: every attempt whose reply was not confirmed is remembered
//    (operation id + exactly what it sent). Save again with the same input is
//    a retry of that attempt. Save with a different input sends a NEW attempt
//    that also lists the earlier unconfirmed ones; if one of them in fact
//    committed, nothing new is written and the screen says which value was
//    saved and that the newer value is not saved yet (Save again saves it as
//    a new change). "Saved" is shown only with the value the database
//    returned for this change.
//  - Also opens from the open workout's ••• menu (same device). It never
//    touches the open workout: that Session keeps its prescription and its
//    draft; Back returns to it.
// =============================================================================

function fxEsc(s) { return typeof escapeHtml === 'function' ? escapeHtml(String(s)) : String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
function fxUnitLabel(u) { return u === 'kg' ? 'kg' : 'lbs'; }
function fxAppUnit() { return (typeof appDb !== 'undefined' && appDb && appDb.unit === 'kg') ? 'kg' : 'lb'; }
function fxDateText(ms) { var d = new Date(ms); return isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }
function fxExerciseName(id) { return (typeof planCanonicalGetExerciseName === 'function') ? planCanonicalGetExerciseName(id) : (((typeof getExercise === 'function' && getExercise(id)) || {}).name || id); }

function fxCloseOverlay() { var o = document.getElementById('fx-overlay'); if (o) o.remove(); }
function fxOverlay(title, bodyHtml, onClick) {
  fxCloseOverlay();
  var el = document.createElement('div');
  el.id = 'fx-overlay';
  el.setAttribute('data-testid', 'fx-overlay');
  el.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.8);z-index:310;display:flex;align-items:center;justify-content:center;padding:16px';
  el.innerHTML = '<div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:18px;width:100%;max-width:460px;max-height:85vh;overflow:auto">' +
    '<h3 style="font-family:var(--font-display);font-size:18px;font-weight:800;text-transform:uppercase;margin-bottom:8px">' + fxEsc(title) + '</h3>' + bodyHtml + '</div>';
  el.addEventListener('click', function (ev) { var t = ev.target.closest ? ev.target.closest('[data-fx-act]') : null; if (t && !t.disabled) onClick(t.getAttribute('data-fx-act'), t, el); });
  document.body.appendChild(el);
  return el;
}

// ---- 1. Choose from HISTORY ------------------------------------------------------------
function fxChooserOpen(exerciseId, kind, destUnit, onChoose) {
  var choices = fxHistoryChoices(exerciseId, kind, destUnit);
  var label = PLAN_FIXED_REF_LABELS[kind];
  var body = '<div style="font-size:13px;color:var(--text2);margin-bottom:8px">' + fxEsc(fxExerciseName(exerciseId)) + ' — ' + fxEsc(label) + '. ' +
    (kind === 'e1rm' ? 'Every logged set with an Estimated 1RM, newest first. Choose any one.' : 'Every recorded single, newest first. A single becomes your 1RM only if you choose “Use as 1RM”.') +
    ' Nothing in HISTORY is changed.</div>';
  if (!choices.length) body += '<div data-testid="fx-choice-empty" style="padding:8px 0">No matching results in HISTORY. You can enter a value instead.</div>';
  choices.forEach(function (c, i) {
    var s = c.source;
    var line = fxDateText(s.workoutDate) + ' · ' + s.weight + ' ' + fxUnitLabel(s.unit) + ' × ' + s.reps +
      (kind === 'e1rm' ? ' · Estimated 1RM ' + s.value + ' ' + fxUnitLabel(s.unit) + ' (' + s.formula + ')' : '');
    body += '<div data-testid="fx-choice" data-fx-i="' + i + '" style="display:flex;gap:8px;align-items:center;justify-content:space-between;padding:8px 0;border-top:1px solid var(--border)">' +
      '<div style="font-size:14px">' + fxEsc(line) + (c.usable ? '' : '<div data-testid="fx-choice-reason" style="font-size:12px;color:#b00">' + fxEsc(fxReasonText(c.reason)) + '</div>') + '</div>' +
      '<button class="btn btn-secondary" style="white-space:nowrap" data-testid="' + (kind === 'e1rm' ? 'fx-use-e1rm' : 'fx-use-as-1rm') + '" data-fx-act="use:' + i + '" ' + (c.usable ? '' : 'disabled') + '>' + (kind === 'e1rm' ? 'Use this' : 'Use as 1RM') + '</button></div>';
  });
  body += '<div style="margin-top:12px"><button class="btn btn-secondary" data-testid="fx-choice-cancel" data-fx-act="cancel" style="width:100%">Cancel</button></div>';
  fxOverlay('Choose from HISTORY', body, function (act) {
    if (act === 'cancel') { fxCloseOverlay(); return; }
    if (act.indexOf('use:') === 0) {
      var c = choices[+act.slice(4)];
      if (!c || !c.usable) return;
      fxCloseOverlay();
      onChoose(JSON.parse(JSON.stringify(c.source)));
    }
  });
}

// ---- 2. The Run's "Fixed references" screen ---------------------------------------------
var fxRunScreen = null; // { planRunId, ownerUid, refs, epoch, returnTo, editing: {key, amount, source, problem, attempts, expectedVersion, saving}, message }
var fxRunEpoch = 0;
function fxPage() { return document.getElementById('page-run-fixed-refs'); }
function fxOpenForRun(planRunId, opts) {
  opts = opts || {};
  var uid = (typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || null;
  var run = (typeof planRunUiState !== 'undefined' && planRunUiState.runs || []).filter(function (r) { return r.planRunId === planRunId; })[0];
  // From the open workout the TRAIN list may not be loaded (e.g. after a
  // reload): the Run's name comes from the workout; whether the Run is still
  // active is checked by the save itself.
  if (!run && opts.runInfo) run = opts.runInfo;
  if (!uid || !run) return;
  var epoch = ++fxRunEpoch;
  fxRunScreen = { planRunId: planRunId, ownerUid: uid, run: run, refs: null, epoch: epoch, editing: null, message: null, phase: 'loading',
    returnTo: opts.returnTo || null, workoutId: opts.workoutId || null };
  if (typeof showPage === 'function') showPage('page-run-fixed-refs');
  fxRenderRun();
  fxLoadRun(epoch);
}
function fxLoadRun(epoch) {
  var S = fxRunScreen;
  var p;
  try { p = Promise.resolve(fsPlanRunPersistence.fsPlanRunListFixedReferences({ ownerUid: S.ownerUid, planRunId: S.planRunId })); }
  catch (e) { p = Promise.reject(e); }
  p.then(function (r) {
    if (!fxRunScreen || fxRunScreen.epoch !== epoch) return;
    if (!r || r.outcome !== 'verified') { fxRunScreen.phase = 'error'; fxRenderRun(); return; }
    fxRunScreen.refs = r.references.slice().sort(function (a, b) { var x = fxExerciseName(a.exerciseId) + a.referenceKind, y = fxExerciseName(b.exerciseId) + b.referenceKind; return x < y ? -1 : x > y ? 1 : 0; });
    fxRunScreen.phase = 'ready';
    fxRenderRun();
  }, function () {
    if (!fxRunScreen || fxRunScreen.epoch !== epoch) return;
    fxRunScreen.phase = 'error'; fxRenderRun();
  });
}
function fxRefKey(d) { return d.exerciseId + '|' + d.referenceKind; }
function fxRenderRun() {
  var el = fxPage(); var S = fxRunScreen;
  if (!el || !S) return;
  if (!el.__fxWired) {
    el.addEventListener('click', fxRunClick);
    el.addEventListener('input', function (ev) { var t = ev.target; if (t && t.matches && t.matches('[data-fx-edit-amount]')) fxEditAmount(t.value); });
    el.__fxWired = true;
  }
  var h = '<div class="page-title-zone"><div class="page-title-zone-title">Fixed references</div></div><div style="padding:0 16px 16px">';
  h += '<div style="color:var(--text2);font-size:13px;margin-bottom:8px">' + fxEsc(fxRunName(S.run)) + '. Each value stays the same until you change it. A change applies to Sessions you haven’t started; a Session already started keeps the value it started with.</div>';
  if (S.returnTo === 'page-log') h += '<div data-testid="fx-run-from-workout" style="font-size:13px;margin-bottom:8px;padding:8px;border-radius:6px;background:var(--surface2,#f4f4f4)">The Session you’re logging keeps the values it started with — its loads and anything you’ve entered stay as they are. A change here is for Sessions you haven’t started.</div>';
  if (S.message) h += '<div data-testid="fx-run-message" data-kind="' + fxEsc(S.message.kind) + '" style="padding:8px;border-radius:6px;margin-bottom:8px;background:' + (S.message.kind === 'ok' ? '#e8f5e9;color:#1b5e20' : '#fff3e0;color:#8a4b00') + '">' + fxEsc(S.message.text) + '</div>';
  if (S.phase === 'loading') h += '<div data-testid="fx-run-loading" style="color:var(--text2)">Loading…</div>';
  else if (S.phase === 'error') h += '<div data-testid="fx-run-error" style="color:#b00">These references couldn’t be read right now. Nothing was changed.</div>';
  else if (!S.refs.length) h += '<div data-testid="fx-run-none" style="color:var(--text2)">This Program Run has no fixed references (it has no Estimated 1RM or 1RM loads).</div>';
  else S.refs.forEach(function (d) {
    var key = fxRefKey(d), ed = S.editing && S.editing.key === key ? S.editing : null;
    h += '<div data-testid="fx-run-ref" data-fx-key="' + fxEsc(key) + '" data-version="' + d.version + '" style="padding:10px;border:1px solid var(--border,#ddd);border-radius:8px;margin-bottom:8px">' +
      '<div><strong>' + fxEsc(fxExerciseName(d.exerciseId)) + '</strong> — ' + fxEsc(PLAN_FIXED_REF_LABELS[d.referenceKind]) + '</div>' +
      '<div data-testid="fx-run-value" style="font-size:18px;font-weight:700">' + fxEsc(d.currentValue.amount) + ' ' + fxUnitLabel(d.currentValue.unit) + '</div>' +
      '<div data-testid="fx-run-source" style="font-size:13px;color:var(--text2)">' + fxEsc(fxSourceText(d.source)) + '</div>';
    if (!ed) {
      h += '<div class="pl-actions"><button class="btn btn-secondary" data-testid="fx-run-change-btn" data-fx-run="change" data-fx-key="' + fxEsc(key) + '" ' + (S.editing || (S.run.status && S.run.status !== 'active') ? 'disabled' : '') + '>Change</button></div>';
    } else {
      h += '<div data-testid="fx-edit" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border)">' +
        '<label class="pl-field"><span>New ' + fxEsc(PLAN_FIXED_REF_LABELS[d.referenceKind]) + ' (' + fxUnitLabel(fxAppUnit()) + ')</span><input type="number" inputmode="decimal" step="any" data-testid="fx-edit-amount" data-fx-edit-amount value="' + fxEsc(ed.amount) + '" ' + (ed.saving ? 'disabled' : '') + '></label>' +
        '<div data-testid="fx-edit-source" style="font-size:13px;color:var(--text2)">' + fxEsc(ed.source ? fxSourceText(ed.source) : 'Enter a value or choose from HISTORY') + '</div>' +
        (ed.problem ? '<div data-testid="fx-edit-problem" style="font-size:13px;color:#b00">' + fxEsc(fxReasonText(ed.problem)) + '</div>' : '') +
        '<div class="pl-actions" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">' +
        '<button class="btn btn-secondary" data-testid="fx-edit-history-btn" data-fx-run="history" ' + (ed.saving ? 'disabled' : '') + '>Choose from HISTORY</button>' +
        '<button class="btn btn-primary" data-testid="fx-edit-save-btn" data-fx-run="save" ' + (ed.saving || !fxEditReady(ed) ? 'disabled' : '') + '>' + (ed.saving ? 'Saving…' : 'Save') + '</button>' +
        '<button class="btn btn-secondary" data-testid="fx-edit-cancel-btn" data-fx-run="cancel" ' + (ed.saving ? 'disabled' : '') + '>Cancel</button></div></div>';
    }
    h += '</div>';
  });
  h += '<div class="pl-actions"><button class="btn btn-secondary" data-testid="fx-run-back-btn" data-fx-run="back">' + (S.returnTo === 'page-log' ? 'Back to workout' : 'Back') + '</button></div></div>';
  el.innerHTML = h;
}
function fxEditReady(ed) { return !!ed.source && ed.amount !== '' && isFinite(Number(ed.amount)) && Number(ed.amount) > 0 && Number(ed.amount) <= PLAN_FIXED_REF_MAX_AMOUNT && !ed.problem; }
function fxEditAmount(raw) {
  var ed = fxRunScreen && fxRunScreen.editing; if (!ed || ed.saving) return;
  ed.amount = String(raw).trim();
  ed.source = (ed.amount !== '' && isFinite(Number(ed.amount)) && Number(ed.amount) > 0) ? { type: 'manual' } : null;
  ed.problem = null;
  // An edit never reuses an earlier attempt's id (fxSave decides retry vs new).
  var el = fxPage();
  var src = el && el.querySelector('[data-testid="fx-edit-source"]'); if (src) src.textContent = ed.source ? fxSourceText(ed.source) : 'Enter a value or choose from HISTORY';
  var pr = el && el.querySelector('[data-testid="fx-edit-problem"]'); if (pr) pr.remove();
  var sv = el && el.querySelector('[data-testid="fx-edit-save-btn"]'); if (sv) sv.disabled = !fxEditReady(ed);
}
function fxRunClick(ev) {
  var t = ev.target.closest ? ev.target.closest('[data-fx-run]') : null;
  if (!t || t.disabled) return;
  var S = fxRunScreen; if (!S) return;
  var act = t.getAttribute('data-fx-run');
  if (act === 'back') {
    var back = S.returnTo;
    fxRunScreen = null; fxRunEpoch++;
    // From the open workout: return to it untouched (no refill, no re-read).
    if (back === 'page-log' && typeof currentWorkout !== 'undefined' && currentWorkout) { if (typeof showPage === 'function') showPage('page-log'); return; }
    if (typeof showPage === 'function') showPage('page-home'); if (typeof renderHome === 'function') renderHome(); return;
  }
  if (act === 'change') {
    var key = t.getAttribute('data-fx-key');
    var d = S.refs.filter(function (x) { return fxRefKey(x) === key; })[0]; if (!d) return;
    S.message = null;
    S.editing = { key: key, ref: d, amount: '', source: null, problem: null, attempts: [], expectedVersion: d.version, saving: false };
    fxRenderRun(); return;
  }
  var ed = S.editing; if (!ed) return;
  if (act === 'cancel') { S.editing = null; fxRenderRun(); return; }
  if (act === 'history') {
    var epoch = S.epoch;
    fxChooserOpen(ed.ref.exerciseId, ed.ref.referenceKind, fxAppUnit(), function (src) {
      if (!fxRunScreen || fxRunScreen.epoch !== epoch || fxRunScreen.editing !== ed) return;
      var chk = fxVerifyHistorySource(src, fxAppUnit(), ed.ref.referenceKind);
      if (!chk.ok) { ed.problem = chk.reason; fxRenderRun(); return; }
      ed.amount = String(chk.value); ed.source = src; ed.problem = null;
      fxRenderRun();
    });
    return;
  }
  if (act === 'save') fxSave();
}
function fxRunName(run) {
  var n = run && run.nameSnapshot;
  if (typeof n === 'string') return n;
  if (n && typeof n === 'object') return n.templateName || n.name || n.sessionName || '';
  return '';
}
function fxNewOperationId() { return (typeof uid === 'function') ? uid() : ('fx' + Date.now() + Math.random().toString(36).slice(2)); }
function fxValueText(v) { return v.amount + ' ' + fxUnitLabel(v.unit); }
function fxSave() {
  var S = fxRunScreen, ed = S && S.editing;
  if (!ed || ed.saving || !fxEditReady(ed)) return;
  if (ed.source.type !== 'manual') {
    var chk = fxVerifyHistorySource(ed.source, fxAppUnit(), ed.ref.referenceKind);
    if (!chk.ok || chk.value !== Number(ed.amount)) { ed.problem = chk.ok ? 'sourceChanged' : chk.reason; ed.source = null; fxRenderRun(); return; }
  }
  var want = { amount: Number(ed.amount), unit: fxAppUnit(), source: JSON.parse(JSON.stringify(ed.source)) };
  // Retry vs new change. The last unconfirmed attempt is retried (same id)
  // only if the input is exactly what it sent, against the same version.
  // Otherwise a new attempt is made, listing every earlier unconfirmed one.
  var last = ed.attempts.length ? ed.attempts[ed.attempts.length - 1] : null;
  var attempt;
  if (last && fxSameInput(last, want) && last.expectedVersion === ed.expectedVersion) attempt = last;
  else {
    attempt = { operationId: fxNewOperationId(), expectedVersion: ed.expectedVersion, amount: want.amount, unit: want.unit, source: want.source };
    ed.attempts.push(attempt);
    if (ed.attempts.length > PLAN_FIXED_REF_MAX_PRIOR_ATTEMPTS + 1) ed.attempts.splice(0, ed.attempts.length - PLAN_FIXED_REF_MAX_PRIOR_ATTEMPTS - 1);
  }
  var prior = ed.attempts.filter(function (a) { return a !== attempt; }).map(function (a) { return a.operationId; });
  ed.saving = true; fxRenderRun();
  var epoch = S.epoch;
  var input = { operationId: attempt.operationId, priorOperationIds: prior, ownerUid: S.ownerUid, planRunId: S.planRunId, exerciseId: ed.ref.exerciseId,
    referenceKind: ed.ref.referenceKind, expectedVersion: attempt.expectedVersion, amount: attempt.amount, unit: attempt.unit, source: JSON.parse(JSON.stringify(attempt.source)) };
  var p;
  try { p = Promise.resolve(fsPlanRunPersistence.fsPlanRunChangeFixedReference(input)); } catch (e) { p = Promise.reject(e); }
  p.then(function (r) {
    if (!fxRunScreen || fxRunScreen.epoch !== epoch || fxRunScreen.editing !== ed) return;
    ed.saving = false;
    var o = r && r.outcome;
    var fromWorkout = fxRunScreen.returnTo === 'page-log';
    var keepsText = fromWorkout ? 'The Session you’re logging keeps the values it started with.' : 'A Session already started keeps the value it started with.';
    if ((o === 'committed' || o === 'alreadyApplied') && r.current) {
      // Shown from the value the database returned for THIS change.
      fxRunScreen.editing = null;
      fxRunScreen.message = { kind: 'ok', text: 'Saved: ' + fxValueText(r.current) + '. Sessions you haven’t started will use it. ' + keepsText + ' Workouts and HISTORY are unchanged.' };
      fxLoadRun(epoch);
    } else if (o === 'earlierAttemptApplied' && r.current) {
      // An earlier attempt whose reply was lost did commit. The newer input
      // was NOT saved by this call; keep it on screen to save as a new change.
      var applied = ed.attempts.filter(function (a) { return a.operationId === r.appliedOperationId; })[0];
      ed.attempts = [];
      ed.expectedVersion = r.current.version;
      fxRunScreen.refs = (fxRunScreen.refs || []).map(function (d) {
        return fxRefKey(d) === ed.key ? Object.assign({}, d, { version: r.current.version, currentValue: { amount: r.current.amount, unit: r.current.unit }, source: r.current.source }) : d;
      });
      ed.ref = fxRunScreen.refs.filter(function (d) { return fxRefKey(d) === ed.key; })[0] || ed.ref;
      fxRunScreen.message = { kind: 'warn', text: 'Your earlier change' + (applied ? ' to ' + fxValueText(applied) : '') + ' was saved — its confirmation was lost. The stored value is ' + fxValueText(r.current) + '. Your new value, ' + fxValueText(want) + ', is not saved yet: tap Save to save it as a new change.' };
    } else if (o === 'changedElsewhere' && r.current) {
      fxRunScreen.editing = null;
      fxRunScreen.message = { kind: 'warn', text: 'This value was changed on another device (now ' + fxValueText(r.current) + '). Yours wasn’t saved. Review it and change it again if needed.' };
      fxLoadRun(epoch);
    } else if (o === 'runNotActive') {
      fxRunScreen.editing = null;
      fxRunScreen.message = { kind: 'warn', text: 'This Program Run has ended, so its references can’t change. Nothing was saved.' };
    } else {
      fxRunScreen.editing = null;
      fxRunScreen.message = { kind: 'warn', text: 'This change couldn’t be saved. Nothing was changed by it. The values shown are read again.' };
      fxLoadRun(epoch);
    }
    fxRenderRun();
  }, function () {
    if (!fxRunScreen || fxRunScreen.epoch !== epoch || fxRunScreen.editing !== ed) return;
    ed.saving = false;
    fxRunScreen.message = { kind: 'warn', text: 'Not confirmed: ' + fxValueText(attempt) + ' may or may not have been saved. Check your connection and tap Save again — it won’t be saved twice. If you change the value first, the app checks this attempt before saving the new one.' };
    fxRenderRun();
  });
}

// ---- 3. From the open workout (same device) --------------------------------------------
function fxOpenFromWorkoutAvailable() {
  return typeof currentWorkout !== 'undefined' && !!currentWorkout && !!currentWorkout.canonicalRun && !currentWorkout._isEdit;
}
function fxOpenFromWorkout() {
  if (!fxOpenFromWorkoutAvailable()) return;
  var cr = currentWorkout.canonicalRun;
  fxOpenForRun(cr.planRunId, { returnTo: 'page-log', workoutId: currentWorkout.id, runInfo: { planRunId: cr.planRunId, nameSnapshot: currentWorkout.name || '', status: null } });
}
