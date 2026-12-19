'use strict';
// =============================================================================
// RUN WORKOUT CORRECTIONS -- PHASE 2B: carrying a corrected value forward.
//
// After a correction of a finished Program Run workout, a Progression series
// whose Working Load / Training Max that workout informed may deserve a
// different approved value for its FUTURE Sessions. This file only OFFERS
// that, with an impact preview; nothing changes until the lifter taps
// "Carry forward" (or records "Keep") for that correction version:
//   - Carry forward: the published reference edit, sent through the shared
//     attempt controller (prepare -> send / Check Status / Retry / Stop), with
//     the correction link as the attempt's immutable request, so the edit and
//     its link are written in ONE transaction (fsPlanRunCarryCorrectionValue).
//   - Keep: the link only (fsPlanRunKeepCorrectionValue).
//   - Cancel: nothing is written; the offer stays available from the
//     workout's Correction details.
// Logged weights, finished Sessions, decisions and Sessions already started
// are never changed. The server re-checks everything when the decision is
// saved and refuses (nothing changed) if the offer no longer applies.
// =============================================================================

var wcvState = { workoutId: null, plan: null, req: 0, view: null, attempt: null, busy: false };

function wcvUid() { return (typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || null; }
function wcvEsc(t) { return (typeof escapeHtml === 'function') ? escapeHtml(String(t == null ? '' : t)) : String(t); }
function wcvP() { return (typeof fsPlanRunPersistence !== 'undefined' && fsPlanRunPersistence && typeof fsPlanRunPersistence.fsPlanRunPlanCorrectionValues === 'function') ? fsPlanRunPersistence : null; }
function wcvAvailable() { return !!wcvP() && (typeof wcPhase2Available !== 'function' || wcPhase2Available()); }
function wcvNoun(k) { return k === 'trainingMax' ? 'Training Max' : 'Working Load'; }
function wcvFmt(v) { if (!v || typeof v.amount !== 'number') return 'not recorded'; return (Math.round(v.amount * 1000) / 1000) + ' ' + v.unit; }
function wcvSigned(n, unit) { var r = Math.round(n * 1000) / 1000; return (r > 0 ? '+' : r < 0 ? '−' : '±') + Math.abs(r) + ' ' + unit; }
function wcvExName(id) { return (typeof wcExName === 'function') ? wcExName(id) : id; }
function wcvOccName(n) { return (typeof planRunUiFormatOccurrenceName === 'function') ? planRunUiFormatOccurrenceName(n, 'Session') : (typeof n === 'string' && n ? n : 'Session'); }
function wcvTitle(it) { return wcvExName(it.exerciseId) + (it.seriesName ? ' · ' + it.seriesName : ''); }

var WCV_REASON_TEXT = {
  newerCorrection: 'A newer correction of this workout was saved since this was shown. Review the value from that version instead.',
  alreadyDecided: 'A decision for this correction was already recorded (perhaps on another device).',
  valueChanged: 'The approved value changed since this was shown.',
  changedSinceOpened: 'The approved value or its decisions changed since this was shown.',
  sessionsChanged: 'A later Session of this series was started, finished or skipped since this was shown.',
  pendingDecision: 'A Program decision is waiting for this series. Decide it first; then you can review the value here (Correction details).',
  runNotActive: 'This Program Run has ended or is complete, so its values can’t change.',
  notEligible: 'This Program Run can’t take this change now.',
  automaticRun: 'This Run changes its values automatically, so a correction can’t adjust them here.',
  noFutureSession: 'No later Session of this series is left to use a new value.',
  noLaterSession: 'This Progression isn’t part of a series, so no later Session uses its value.',
  valueNotSet: 'The Run hasn’t set this value yet.',
  stateUnavailable: 'The Run’s records for this series couldn’t be read.',
  revisionUnavailable: 'This correction couldn’t be read.',
  evidenceInconsistent: 'This workout’s Session record doesn’t match the series it belongs to, so no value can be offered from it.'
};
function wcvReasonText(r) { return WCV_REASON_TEXT[r] || 'This offer no longer applies.'; }

// ---- reading ---------------------------------------------------------------------
async function wcvLoad(workoutId) {
  var P = wcvP(), uid = wcvUid();
  if (!P || !uid) return { outcome: 'unavailable' };
  try { return await P.fsPlanRunPlanCorrectionValues({ ownerUid: uid, workoutId: workoutId }); }
  catch (e) { return { outcome: 'unreadable', code: e && (e.sdkCode || e.code) }; }
}
function wcvOffered(plan) { return plan && plan.outcome === 'verified' ? plan.items.filter(function (it) { return it.status === 'offered'; }) : []; }

// ---- after a correction is saved -------------------------------------------------
// Shown once the save's own dialog (if any) is closed. Only offers; never saves.
function wcvAfterSave(workoutId) {
  if (!wcvAvailable()) return;
  var req = ++wcvState.req;
  wcvLoad(workoutId).then(function (plan) {
    if (req !== wcvState.req || wcvOffered(plan).length === 0) return;
    var show = function () {
      if (req !== wcvState.req) return;
      if (document.getElementById('wc-overlay') || (typeof currentWorkout !== 'undefined' && currentWorkout)) { setTimeout(show, 300); return; }
      wcvOpen(workoutId, plan, 'list');
    };
    show();
  });
}

// ---- overlay -----------------------------------------------------------------------
function wcvClose() { var o = document.getElementById('wcv-overlay'); if (o && o.parentNode) o.remove(); wcvState.view = null; }
function wcvShell(title, html, buttons) {
  var old = document.getElementById('wcv-overlay'); if (old && old.parentNode) old.remove();
  var el = document.createElement('div');
  el.id = 'wcv-overlay'; el.setAttribute('data-testid', 'wcv-overlay');
  el.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.8);z-index:310;display:flex;align-items:center;justify-content:center;padding:20px';
  el.innerHTML = '<div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:22px;width:100%;max-width:440px;max-height:88vh;overflow:auto">' +
    '<h3 style="font-family:var(--font-display);font-size:20px;font-weight:800;text-transform:uppercase;margin-bottom:8px">' + wcvEsc(title) + '</h3>' +
    '<div style="font-size:14px;color:var(--text2);line-height:1.5">' + html + '</div>' +
    '<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:16px">' + buttons.map(function (b, i) { return '<button class="btn ' + (b.cls || 'btn-secondary') + '" style="flex:1 1 130px;white-space:normal" data-wcv-i="' + i + '" data-testid="' + (b.testid || '') + '"' + (b.disabled ? ' disabled' : '') + '>' + wcvEsc(b.label) + '</button>'; }).join('') + '</div></div>';
  el.addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('[data-wcv-i]') : null;
    if (!t || t.disabled) return;
    var b = buttons[+t.getAttribute('data-wcv-i')];
    if (b && b.action) b.action();
  });
  document.body.appendChild(el);
  return el;
}
function wcvOpen(workoutId, plan, mode, stateId) {
  wcvState.workoutId = workoutId; wcvState.plan = plan;
  if (mode === 'review') return wcvRenderReview(stateId);
  var offers = wcvOffered(plan);
  if (!offers.length) { wcvClose(); return; }
  var cards = offers.map(function (it) {
    var o = it.offer;
    return '<div class="wcv-card" data-testid="wcv-card">' +
      '<div class="wcv-card-title">' + wcvEsc(wcvTitle(it)) + '</div>' +
      '<div>Approved ' + wcvNoun(it.valueKind) + ': <b>' + wcvEsc(wcvFmt(o.current)) + '</b>' + (o.suggested ? ' → suggested <b>' + wcvEsc(wcvFmt(o.suggested)) + '</b>' : ' (no value can be suggested; you can enter one)') + '</div>' +
      '<button class="btn btn-secondary btn-sm" style="margin-top:6px" data-testid="wcv-review-btn" onclick="wcvRenderReview(\'' + it.stateId + '\')">Review</button></div>';
  }).join('');
  wcvState.view = { mode: 'list' };
  wcvShell('Program value after correction', '<p>Version ' + plan.revisionNumber + ' of this workout may change what your Program Run should use from now on. Nothing changes unless you choose it.</p>' + cards,
    [{ label: 'Later', cls: 'btn-ghost', testid: 'wcv-later-btn', action: wcvClose }]);
}

// The resulting loads of one future Session at a value, with the logger's own
// starting-load resolution. Only in the app's weight unit; null otherwise.
function wcvLoads(it, sess, value) {
  if (typeof planRunLoggerRunSets !== 'function' || !value || (typeof planRunLoggerAppWeightUnit === 'function' && value.unit !== planRunLoggerAppWeightUnit())) return null;
  var v = { valueKind: it.valueKind, currentValue: { amount: value.amount, unit: value.unit, kind: it.valueKind }, temporaryAdjustments: sess.temporaryAdjustments || [], loadAdjustments: sess.loadAdjustments || [] };
  try { return planRunLoggerRunSets(sess.orderedSets, sess.exerciseId, { adjustmentType: it.adjustmentType, enabled: true }, v).map(function (x) { return x.weight; }); }
  catch (e) { return null; }
}
function wcvWhyLines(it) {
  var o = it.offer, noun = wcvNoun(it.valueKind), lines = [];
  var b = o.basis, src = { runDecision: 'the value its Program decision used', runReplacement: 'the value before its exercise replacement', establishedByThisWorkout: 'the starting value this workout established', earlierCorrection: 'the value an earlier correction aligned the Run to', notRecorded: 'not recorded' };
  if (b.changed) {
    if (b.delta !== null) lines.push('This Session’s ' + noun + ' was ' + wcvFmt(b.old) + ' (' + (src[b.oldSource] || b.oldSource) + '); version ' + it.revisionNumber + ' records ' + wcvFmt(b.new) + ' (' + wcvSigned(b.delta, b.new.unit) + ').');
    else lines.push('Version ' + it.revisionNumber + ' records this Session’s ' + noun + ' as ' + wcvFmt(b.new) + ', but the Run’s records don’t show a comparable earlier value' + (b.old ? ' (' + wcvFmt(b.old) + ')' : '') + ', so no value is suggested from it.');
  }
  (o.evidence || []).forEach(function (e) {
    if (!e.correctedClass || e.correctedClass === e.alignedClass) { if (e.reason && e.reason !== 'notEvaluable') lines.push('A decision of this workout couldn’t be re-checked (its records don’t match), so it isn’t used.'); return; }
    var what = e.kind === 'success' ? 'increase was ' + (e.status === 'accepted' ? 'approved' : 'declined') : 'miss recommendation was ' + (e.status === 'declined' ? 'declined' : 'answered');
    var now = e.correctedClass === 'passed' ? 'the corrected sets pass' : 'the corrected sets don’t pass';
    lines.push('The original ' + what + ' on version 1’s sets; ' + now + (e.delta !== null ? ' (' + wcvSigned(e.delta, o.current.unit) + ').' : ', but its effect on the value can’t be worked out, so no value is suggested from it.'));
  });
  return lines;
}
function wcvItem(stateId) { var p = wcvState.plan; return p && p.outcome === 'verified' ? p.items.filter(function (x) { return x.stateId === stateId; })[0] : null; }
function wcvRenderReview(stateId, message) {
  var it = wcvItem(stateId);
  if (!it || it.status !== 'offered') { wcvClose(); return; }
  var o = it.offer, noun = wcvNoun(it.valueKind), unit = o.current.unit;
  var ed = wcvState.view && wcvState.view.mode === 'review' && wcvState.view.stateId === stateId ? wcvState.view : { mode: 'review', stateId: stateId, input: o.suggested ? String(o.suggested.amount) : String(o.current.amount) };
  wcvState.view = ed;
  var amount = Number(String(ed.input).trim());
  var target = String(ed.input).trim() !== '' && amount > 0 ? { amount: amount, unit: unit } : null;
  var rows = o.affected.map(function (sess) {
    var before = wcvLoads(it, sess, o.current), after = target ? wcvLoads(it, sess, target) : null;
    var setLines = (sess.orderedSets || []).map(function (os, k) {
      var reps = os.prescribed && os.prescribed.reps ? ' × ' + os.prescribed.reps : '';
      if (!before) return null;
      var b0 = before[k] || '—', a0 = after ? (after[k] || '—') : '—';
      return '<li>Set ' + (k + 1) + ': ' + wcvEsc(b0 + reps) + (b0 === a0 ? ' (unchanged)' : ' → <b>' + wcvEsc(a0 + reps) + '</b>') + ' ' + wcvEsc(b0 === '—' ? '' : unit) + '</li>';
    }).filter(Boolean).join('');
    return '<div class="wcv-sess" data-testid="wcv-affected"><b>' + wcvEsc(wcvOccName(sess.name)) + '</b> · ' + wcvEsc(wcvExName(sess.exerciseId)) +
      (setLines ? '<ul>' + setLines + '</ul>' : '<div class="wc-muted">Loads aren’t shown here (the value isn’t in this device’s weight unit).</div>') + '</div>';
  }).join('');
  var stText = { inProgress: 'started — keeps the loads it already has', completed: 'finished — never changed', skipped: 'skipped', unreadable: 'couldn’t be read' };
  var unchanged = o.unchanged.length ? '<div class="wcv-h">Not changed</div><ul data-testid="wcv-unchanged">' + o.unchanged.map(function (u) { return '<li>' + wcvEsc(wcvOccName(u.name)) + ' — ' + wcvEsc(stText[u.status] || u.status) + '</li>'; }).join('') + '</ul>' : '';
  var a = wcvState.attempt && wcvState.attempt.stateId === stateId ? wcvState.attempt : null;
  var html = '<div data-testid="wcv-review">' +
    '<div class="wcv-card-title">' + wcvEsc(wcvTitle(it)) + '</div>' +
    '<div class="wc-muted">Prompted by: correction version ' + it.revisionNumber + ' of this workout.</div>' +
    '<ul class="wc-effects" data-testid="wcv-why">' + wcvWhyLines(it).map(function (l) { return '<li>' + wcvEsc(l) + '</li>'; }).join('') + '</ul>' +
    '<div>Approved ' + noun + ' now: <b data-testid="wcv-current">' + wcvEsc(wcvFmt(o.current)) + '</b></div>' +
    '<div>' + (o.suggested ? 'Suggested: <b data-testid="wcv-suggested">' + wcvEsc(wcvFmt(o.suggested)) + '</b>' : '<span data-testid="wcv-no-suggestion">No value can be suggested from the records. You can enter one, or keep the current value.</span>') + '</div>' +
    '<label class="wcv-h" for="wcv-input">Carry forward this ' + noun + '</label>' +
    '<div class="wc-basis-amount-row"><input type="number" step="any" min="0" inputmode="decimal" id="wcv-input" class="wc-basis-amount" data-testid="wcv-input" value="' + wcvEsc(ed.input) + '" oninput="wcvInput(this.value)"' + (a || wcvState.busy ? ' disabled' : '') + '><span style="align-self:center">' + wcvEsc(unit) + '</span></div>' +
    '<div class="wcv-h">Future Sessions that would use it</div>' + rows + unchanged +
    '<div class="wc-muted" style="margin-top:8px">Logged weights and finished Sessions never change. Any later increase you earn is added to the new value as usual.</div>' +
    (message ? '<div class="wcv-msg" data-testid="wcv-message">' + wcvEsc(message) + '</div>' : '') +
    '</div>';
  var same = !target || (Math.round(target.amount * 1e6) === Math.round(o.current.amount * 1e6));
  var buttons;
  if (a) {
    buttons = [{ label: 'Check status', cls: 'btn-primary', testid: 'wcv-check-btn', action: function () { wcvAttemptAction('check'); } },
      { label: 'Retry', cls: 'btn-secondary', testid: 'wcv-retry-btn', action: function () { wcvAttemptAction('retry'); } },
      { label: 'Stop this save', cls: 'btn-ghost', testid: 'wcv-stop-btn', action: function () { wcvAttemptAction('stop'); } }];
  } else {
    buttons = [{ label: target ? 'Carry forward ' + wcvFmt(target) : 'Carry forward', cls: 'btn-primary', testid: 'wcv-carry-btn', disabled: same || wcvState.busy, action: function () { wcvCarry(stateId); } },
      { label: 'Keep ' + wcvFmt(o.current), cls: 'btn-secondary', testid: 'wcv-keep-btn', disabled: wcvState.busy, action: function () { wcvKeep(stateId); } },
      { label: 'Cancel', cls: 'btn-ghost', testid: 'wcv-cancel-btn', disabled: wcvState.busy, action: wcvClose }];
  }
  wcvShell('Review ' + noun, html, buttons);
}
function wcvInput(v) {
  if (!wcvState.view || wcvState.view.mode !== 'review') return;
  wcvState.view.input = String(v);
  var id = wcvState.view.stateId;
  wcvRenderReview(id);
  var i = document.getElementById('wcv-input'); if (i) { i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (e) { /* number inputs */ } }
}

// ---- deciding --------------------------------------------------------------------
// After any decision (or refusal) the plan is read again, so what is shown
// always comes from the server.
function wcvAfterDecision(stateId, message, done) {
  var wid = wcvState.workoutId;
  wcvLoad(wid).then(function (plan) {
    wcvState.plan = plan;
    var it = wcvItem(stateId);
    if (done) { wcvClose(); if (typeof showToast === 'function') showToast(message, 'success'); return; }
    if (it && it.status === 'offered') wcvRenderReview(stateId, message);
    else wcvShell('Not saved', '<p data-testid="wcv-message">' + wcvEsc(message) + '</p>' + (it && it.status === 'notOffered' ? '<p>' + wcvEsc(wcvReasonText(it.reason)) + '</p>' : '') + '<p>Nothing was changed.</p>',
      [{ label: 'OK', cls: 'btn-primary', testid: 'wcv-ok-btn', action: wcvClose }]);
  });
}
function wcvKeep(stateId) {
  var it = wcvItem(stateId), P = wcvP();
  if (!it || !P || wcvState.busy) return;
  wcvState.busy = true; wcvRenderReview(stateId);
  Promise.resolve().then(function () { return P.fsPlanRunKeepCorrectionValue(it.offer.spec); }).then(function (r) {
    wcvState.busy = false;
    if (r.outcome === 'saved' || r.outcome === 'alreadySaved') return wcvAfterDecision(stateId, 'Kept: your approved ' + wcvNoun(it.valueKind) + ' stays ' + wcvFmt(it.offer.current) + ' (recorded with correction version ' + it.revisionNumber + ').', true);
    wcvAfterDecision(stateId, 'Not saved: ' + wcvReasonText(r.reason || r.outcome), false);
  }, function () {
    wcvState.busy = false;
    wcvAfterDecision(stateId, 'That didn’t complete (no connection?). Nothing is known to have changed; try again.', false);
  });
}
function wcvCarry(stateId) {
  var it = wcvItem(stateId), api = (typeof planRunAttemptsApi === 'function') ? planRunAttemptsApi() : null;
  if (!it || wcvState.busy || !wcvState.view) return;
  var amount = Number(String(wcvState.view.input).trim());
  var newValue = { amount: amount, kind: it.valueKind, unit: it.offer.current.unit };
  if (typeof planRunReferenceValueOk !== 'function' || !planRunReferenceValueOk(newValue, it.valueKind)) { wcvRenderReview(stateId, 'Enter a number greater than 0 (up to 100000).'); return; }
  if (!api) { wcvRenderReview(stateId, 'Changes can’t be saved on this device (its storage isn’t available). Nothing was changed.'); return; }
  wcvState.busy = true; wcvRenderReview(stateId);
  var spec = it.offer.spec;
  Promise.resolve().then(function () {
    return api.prepareEdit({ planRunId: spec.planRunId, stateKind: spec.stateKind, stateId: spec.stateId, ruleOrSeriesId: spec.ruleOrSeriesId, newValue: newValue, expectedBefore: it.offer.expectedBefore },
      { workoutId: spec.workoutId, correctionRevision: spec.revisionNumber }, { correctionLink: spec });
  }).then(function (prepared) {
    if (prepared && prepared.unchanged) { wcvState.busy = false; wcvRenderReview(stateId, 'That is the current value; nothing to carry forward.'); return null; }
    if (typeof planRunAttemptsRefreshHold === 'function') planRunAttemptsRefreshHold();
    wcvState.attempt = { stateId: stateId, a: prepared };
    return api.send(prepared).then(function (res) { return wcvOnResult(it, res); });
  }).catch(function (e) {
    wcvState.busy = false;
    if (e && e.code === 'unresolvedAttemptExists' && e.attempt) { wcvState.attempt = { stateId: stateId, a: e.attempt }; wcvRenderReview(stateId, 'An earlier change to this value is still unconfirmed. Check its status first.'); return; }
    wcvRenderReview(stateId, 'This change couldn’t be prepared on this device, so nothing was sent. Nothing was changed.');
  }).then(function () { if (typeof planRunAttemptsRefreshHold === 'function') planRunAttemptsRefreshHold(); });
}
function wcvAttemptAction(kind) {
  var x = wcvState.attempt, api = (typeof planRunAttemptsApi === 'function') ? planRunAttemptsApi() : null;
  if (!x || !api || wcvState.busy) return;
  var it = wcvItem(x.stateId);
  wcvState.busy = true;
  var p = kind === 'check' ? api.checkStatus(x.a) : kind === 'retry' ? api.retry(x.a) : api.stop(x.a);
  Promise.resolve(p).then(function (res) { return wcvOnResult(it || { stateId: x.stateId, valueKind: x.a.pkg.newValue.kind, revisionNumber: x.a.request && x.a.request.correctionLink.revisionNumber }, res); }, function () {
    wcvState.busy = false; wcvRenderReview(x.stateId, 'That didn’t complete. Nothing is known yet; try again.');
  }).then(function () { if (typeof planRunAttemptsRefreshHold === 'function') planRunAttemptsRefreshHold(); });
}
// One attempt result (the shared outcome model): only a confirmed commit says
// "saved"; only a confirmed fence says "not saved"; anything else stays
// unconfirmed with Check status / Retry / Stop.
function wcvOnResult(it, a) {
  wcvState.busy = false;
  if (!a) return;
  var stateId = it.stateId;
  if (a.operationId) wcvState.attempt = { stateId: stateId, a: a };
  if (a.phase === 'committed') {
    wcvState.attempt = null;
    var P = wcvP(), spec = a.request && a.request.correctionLink;
    // A committed carry-forward always has its link (same transaction); make
    // sure of it (a no-op unless an older build retried this attempt).
    var ensure = P && spec ? P.fsPlanRunEnsureCorrectionLink(a.pkg, spec).catch(function () { return null; }) : Promise.resolve(null);
    return ensure.then(function () {
      wcvAfterDecision(stateId, 'Saved: your approved ' + wcvNoun(a.pkg.newValue.kind) + ' is now ' + wcvFmt(a.pkg.newValue) + ' (carried forward from correction version ' + (spec ? spec.revisionNumber : '') + '). Future Sessions not yet started use it.', true);
    });
  }
  if (a.phase === 'notCommitted') {
    wcvState.attempt = null;
    var why = a.reason === 'userStopped' ? 'Stopped. ' : '';
    return wcvAfterDecision(stateId, why + 'Not saved: ' + wcvReasonText(a.detail || a.reason), false);
  }
  if (a.phase === 'integrityConflict') {
    wcvRenderReview(stateId, 'This change couldn’t be confirmed because its saved record doesn’t match, so it needs review (Settings → Pending saves). Nothing is changed automatically.');
    return;
  }
  if (a.phase === 'blocked') { wcvState.attempt = null; wcvRenderReview(stateId, 'This device’s storage isn’t available, so nothing was sent.'); return; }
  wcvRenderReview(stateId, 'Not confirmed yet: the save may or may not have reached the server. Check its status, or retry (the same change; it can’t apply twice).');
}

// ---- Correction details (HISTORY) ------------------------------------------------
function wcvDetailsHtml(wid) {
  return wcvAvailable() ? '<div class="wc-version" id="wcv-details" data-testid="wcv-details" data-wid="' + wcvEsc(wid) + '"><div class="wc-version-title">Program values</div><div class="wc-muted">Loading…</div></div>' : '';
}
function wcvFillDetails(wid) {
  if (!wcvAvailable()) return;
  wcvLoad(wid).then(function (plan) {
    var el = document.getElementById('wcv-details');
    if (!el || el.getAttribute('data-wid') !== wid) return;
    if (!plan || plan.outcome !== 'verified') { el.innerHTML = '<div class="wc-version-title">Program values</div><div class="wc-muted">The Program Run’s records couldn’t be read here.</div>'; return; }
    wcvState.workoutId = wid; wcvState.plan = plan;
    var lines = [];
    plan.items.forEach(function (it) {
      var noun = wcvNoun(it.valueKind);
      it.links.forEach(function (l) {
        lines.push('<li data-testid="wcv-link">Version ' + l.revisionNumber + ' · ' + wcvEsc(wcvTitle(it)) + ': ' + (l.kind === 'carriedForward'
          ? 'approved ' + noun + ' carried forward ' + wcvEsc(wcvFmt(l.previousValue)) + ' → ' + wcvEsc(wcvFmt(l.newValue)) + (l.suggestedValue && Math.round(l.suggestedValue.amount * 1e6) !== Math.round(l.newValue.amount * 1e6) ? ' (suggested ' + wcvEsc(wcvFmt(l.suggestedValue)) + ')' : '')
          : 'kept the approved ' + noun + ' at ' + wcvEsc(wcvFmt(l.previousValue))) + (l.createdAt ? ' — ' + wcvEsc(typeof wcFmtDate === 'function' ? wcFmtDate(l.createdAt) : '') : '') + '</li>');
      });
      if (it.status === 'offered') lines.push('<li data-testid="wcv-open-offer">Version ' + it.revisionNumber + ' · ' + wcvEsc(wcvTitle(it)) + ': a new approved ' + noun + ' can be reviewed. <button class="btn btn-secondary btn-sm" data-testid="wcv-details-review-btn" onclick="wcvRenderReview(\'' + it.stateId + '\')">Review</button></li>');
      else if (it.status === 'notOffered' && ['pendingDecision', 'runNotActive', 'automaticRun', 'noFutureSession', 'stateUnavailable', 'evidenceInconsistent'].indexOf(it.reason) !== -1 && it.stateKind === 'series')
        lines.push('<li data-testid="wcv-not-offered">' + wcvEsc(wcvTitle(it)) + ': ' + wcvEsc(wcvReasonText(it.reason)) + '</li>');
    });
    el.innerHTML = '<div class="wc-version-title">Program values</div>' + (lines.length ? '<ul style="margin:4px 0 0 18px">' + lines.join('') + '</ul>' : '<div class="wc-muted" data-testid="wcv-none">No Program value was changed by a correction.</div>');
  });
}
