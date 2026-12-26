// =============================================================================
// firebase-plan-run.js -- IRON LOG Canonical Program-Run Lifecycle, Round 8
// specification (canonical-program-run-lifecycle-specification-round8.md).
// FIRESTORE-FACING TRANSACTION LAYER.
//
// STATUS / NON-AUTHORIZATION NOTICE: this correction round is submitted for
// INDEPENDENT REVIEW ONLY and does not itself authorize, and has not been
// used for, any new deployment, Firestore-rule publication, capability
// activation, migration, or real-data change.
//
// ROUND 5 CORRECTION: the paragraph that used to be here claimed this file
// "is NOT referenced by index.html and carries no browser-reachable path of
// any kind today," that every real exercise of it happens only "through
// Node (`require`) or a Node `vm` sandbox," and that `CANONICAL_PLAN_RUN_
// CAPABILITY_ENABLED` below "is hardcoded `false`." All three claims were
// stale/wrong, independently re-verified this round:
//   - index.html DOES load this file directly (`<script src="firebase-
//     plan-run.js">`), in both the baseline and this candidate.
//   - CANONICAL_PLAN_RUN_CAPABILITY_ENABLED below is hardcoded `true`, not
//     `false`.
//   - This is not a newly discovered production incident: the capability
//     was deliberately reactivated during Stage 6 and has remained enabled
//     through the subsequent controlled production tests and the
//     supplemental-set deployment. That is an independently confirmed
//     baseline fact for this round. This round does not change it, does
//     not turn it off, and does not deploy anything.
// `CANONICAL_PLAN_RUN_CAPABILITY_ENABLED` is never read, referenced, or
// overridden by anything outside this file's own dispatch gate -- there is
// no mutable switch, query parameter, or global setter anywhere; its one
// and only value is the hardcoded `true` set once below.
//
// STYLE CONVENTION: this file mirrors firebase-plan-progression.js's own
// IIFE-with-`root`-attachment shape (a private dependency-injected factory,
// a guarded Node `module.exports`/`__test` seam, `root.<name>` for every
// external pure function it calls) because it plays the exact same
// architectural role that file does: owner-scoped Firestore transactions
// built on top of already-accepted pure model/canonical functions. It
// expects the pure functions from plan-run-model.js (loaded first) and from
// app-plan.js (loaded before that) to already be reachable as bare globals
// on `root` -- exactly the same expectation firebase-plan-progression.js
// already has of app-plan.js's own `planBuildCanonicalEncoding`/
// `planSha256Hex`/etc (see that file's own header comment). See the
// implementation report for the exact required load order in every context
// this delivery exercises (Node `require`, combined `vm` realm).
// =============================================================================
(function (root) {
  'use strict';

  // Per task instructions §2/§6 (original slice): "Any new Run-specific
  // capability must default to disabled, with isolated test-only access
  // absent from real browser loads." This is the ONE such capability this
  // slice introduced, defaulting to disabled when first built. ROUND 5
  // CORRECTION: the sentence that used to follow here claimed the flag "is
  // never switched true anywhere in this file, in any real code path" --
  // stale/wrong. The flag below IS hardcoded `true`: it was deliberately
  // switched on during Stage 6 and has remained enabled since, through the
  // controlled production tests and the supplemental-set deployment. That
  // is an independently confirmed baseline fact for this round, not a new
  // finding, and this round preserves it as `true` -- it does not turn it
  // off.
  var CANONICAL_PLAN_RUN_CAPABILITY_ENABLED = true;

  function M(name) {
    var f = root[name];
    if (typeof f === 'undefined') {
      throw new Error('firebase-plan-run.js: required dependency "' + name + '" is not available on the shared realm -- see this file\'s own header for the required load order.');
    }
    return f;
  }

  // ---- Typed errors at this feature's own persistence boundary. Mirrors
  // firebase.js's own five-member CanonicalPlanCommit*Error family
  // (firebase.js:455-536) in SHAPE and in the classification switch's own
  // branching (`classifyTransactionFailure`, firebase.js:526-535) -- but as
  // an independent copy, not a shared import, because that function and
  // those classes are private to firebase.js's own IIFE and are not part of
  // its exported seven-key production surface or its guarded __test object
  // (see the implementation report's file-change inventory: this is a
  // reuse-of-PATTERN, not reuse-of-CODE, for the same reason
  // COMMIT_SAFETY_CAPS's own comment already gives -- classic <script> tags
  // sharing one global scope have no import mechanism, and this feature's
  // typed errors are semantically about RUN operations, not Template
  // commits, so a parallel, purpose-named family is clearer than reusing
  // Template-commit-named classes for an unrelated feature even if doing so
  // were mechanically possible).
  function makeErrorClass(name, defaultMessage, code) {
    function E(message, cause) {
      var base = Error.call(this, message || defaultMessage);
      this.message = base.message; this.stack = base.stack; this.name = name; this.code = code;
      this.sdkCode = (cause && cause.code) || null; this.cause = cause || null;
    }
    E.prototype = Object.create(Error.prototype);
    E.prototype.constructor = E;
    return E;
  }
  var CanonicalPlanRunWriterDisabledError = makeErrorClass('CanonicalPlanRunWriterDisabledError', 'Canonical Program-Run persistence is disabled.', 'CANONICAL_PLAN_RUN_DISABLED');
  var CanonicalPlanRunAuthorizationError = makeErrorClass('CanonicalPlanRunAuthorizationError', 'Firestore rejected the Run transaction due to an authorization failure.', 'CANONICAL_PLAN_RUN_AUTHORIZATION');
  var CanonicalPlanRunUnavailableError = makeErrorClass('CanonicalPlanRunUnavailableError', 'The Run transaction did not complete because the persistence backend was unavailable.', 'CANONICAL_PLAN_RUN_UNAVAILABLE');
  var CanonicalPlanRunPersistenceError = makeErrorClass('CanonicalPlanRunPersistenceError', 'The Run transaction failed with an unexpected persistence error.', 'CANONICAL_PLAN_RUN_PERSISTENCE_FAILURE');
  var CanonicalPlanRunIntegrityError = makeErrorClass('CanonicalPlanRunIntegrityError', 'Canonical Program-Run adapter/package integrity failure.', 'CANONICAL_PLAN_RUN_INTEGRITY');

  // Bucket (a)/(b) taxonomy -- invariant 25, mirrored from
  // classifyTransactionFailure (firebase.js:526-535) branch-for-branch.
  function classifyRunTransactionFailure(err) {
    if (err instanceof CanonicalPlanRunWriterDisabledError || err instanceof CanonicalPlanRunIntegrityError ||
      err instanceof CanonicalPlanRunAuthorizationError || err instanceof CanonicalPlanRunUnavailableError ||
      err instanceof CanonicalPlanRunPersistenceError) return err;
    var code = err && err.code;
    if (code === 'permission-denied' || code === 'unauthenticated') return new CanonicalPlanRunAuthorizationError('Firestore rejected the Run transaction due to an authorization failure.', err);
    if (code === 'unavailable' || code === 'deadline-exceeded' || code === 'aborted' || code === 'resource-exhausted' || code === 'cancelled') return new CanonicalPlanRunUnavailableError('The Run transaction did not complete due to an availability or retry failure.', err);
    return new CanonicalPlanRunPersistenceError('The Run transaction failed with an unexpected SDK error.', err);
  }

  function createRunPersistence(deps, enabled) {
    function disabledGate() { if (!enabled) throw new CanonicalPlanRunWriterDisabledError(); }

    // JUDGMENT CALL (flagged in the report): the completed workout document
    // this slice's Finish operation writes is persisted at the EXISTING
    // `users/{ownerUid}/workouts/{workoutId}` path -- the SAME collection
    // legacy Tier A/B history already uses (`COL_WORKOUTS`, firebase.js:36)
    // -- never a new, seventh collection (the task's own instructions
    // forbid introducing one). This is directly supported by invariant 15
    // (which forbids calling the fire-and-forget `fsSaveWorkout`/`fsSet`
    // FUNCTIONS and forbids the `programs` collection specifically, but
    // never forbids this feature's own properly-awaited transactional write
    // to the `workouts` collection itself) and by invariant 8 ("a completed
    // workout remains in workout history independently of the Run's later
    // status"). What is NOT settled by Round 8 is the workout document's
    // own FULL field shape beyond the canonical-context stamps §8 names --
    // the real, rich logger-display shape (`planSetToLoggerSet`,
    // app-plan.js:391-410: loadType/percent/effortType/rir/etc) is a
    // UI/logger concern this narrowly scoped persistence slice does not
    // build (the task's own scope section explicitly excludes logger
    // integration). This slice therefore defines and validates its OWN
    // minimal performed-workout shape (plan-run-model.js's
    // PLAN_RUN_WORKOUT_KEYS) as the smallest shape sufficient to satisfy
    // the canonical-context contract and the completion-eligibility/
    // progression-evaluation contracts this slice DOES implement, and
    // writes exactly that shape (nothing more) to the shared collection. A
    // future logger-integration slice must ensure whatever richer object it
    // eventually builds is a superset that still satisfies this same
    // contract; Round 8 does not specify that superset, so this
    // implementation does not invent one.
    function workoutPath(ownerUid, workoutId) { return 'users/' + ownerUid + '/workouts/' + workoutId; }
    function colPath(ownerUid, kind, id) { return 'users/' + ownerUid + '/' + M('PLAN_RUN_COLLECTIONS')[kind] + '/' + id; }

    // ROUND 4 CORRECTION (Finish package-hash / Timestamp defect, reported
    // unresolved at the end of the prior round -- see that round's report,
    // Finding 2): `packageHash` below hashes the ENTIRE input package via
    // app-plan.js's `planBuildCanonicalEncoding`, which is unmodified and
    // deliberately left that way -- its documented contract (app-plan.js
    // ~line 1399) only ever supports null/boolean/finite-number/string/
    // array/plain-object values, and correctly rejects any class instance,
    // Firestore Timestamp included. `pkg.workout.createdAt` is the one
    // field in this feature's surface that legitimately needs to carry a
    // REAL Firestore Timestamp -- `fsPlanRunFinish` writes `pkg.workout` to
    // Firestore VERBATIM (`tx.set(workoutPath(...), pkg.workout)`, below),
    // so a real, native Timestamp field in the persisted document requires
    // the caller to supply one here -- while that same value also has to
    // survive `packageHash`.
    //
    // This function is a disposable, hash-only normalization: it builds a
    // NEW object tree for hashing and never mutates its input in any way.
    // `pkg` itself -- and specifically `pkg.workout`, still carrying its
    // real Timestamp -- is untouched and is exactly what later reaches
    // `tx.set`. It changes nothing about what gets persisted.
    //
    // It does not touch the canonical encoder's own contract (app-plan.js
    // is unchanged this round -- confirmed by hash in this round's report).
    // Instead it walks the SAME two shapes the encoder already accepts
    // today (plain object, array) exactly the way the encoder itself
    // would, and intercepts ONLY a value that is NOT a plain object but IS
    // genuinely Timestamp-shaped -- decided by `planRunIsTimestamp`, the
    // SAME duck-typed validity check plan-run-model.js already uses
    // everywhere else a timestamp field is validated in this feature
    // (`pkg.workout.createdAt` itself, progressionState's own createdAt/
    // updatedAt/lastEvaluatedAt) -- never a newly invented check. A
    // genuinely Timestamp-shaped value (whether a real Timestamp instance
    // or an already-accepted plain {seconds,nanoseconds} object -- both
    // satisfy `planRunIsTimestamp` today, and this feature's own
    // fake-Firestore test suite already relies on the plain-object form
    // being equivalent) is replaced with the SMALLEST deterministic
    // representation that still preserves its value exactly: a fresh plain
    // object carrying only its own `seconds`/`nanoseconds` integers,
    // copied verbatim -- no rounding, no truncation to milliseconds, no
    // timezone conversion, nothing invented.
    //
    // Anything else -- a value that is neither a plain object nor
    // genuinely Timestamp-shaped (a `Date`, a `Map`, a malformed
    // pseudo-Timestamp with a non-integer or out-of-range field) -- is left
    // completely alone and reaches the unmodified encoder exactly as it
    // would today, which still, correctly, rejects it with the same
    // `PlanCanonicalEncodingError` as before. Nothing here guesses, rounds,
    // or coerces an invalid value into looking valid; an invalid
    // timestamp-like value is rejected, not repaired.
    //
    // This applies to every one of packageHash's five call sites (Start's
    // receipt-guard check, Finish's shared read+classify decision input,
    // Finish's own commit receipt, and End's shared read+classify decision
    // input, reused by both a genuine End and Check-End-Status) -- not
    // just Finish -- because it is the one shared `packageHash` helper all
    // of them already call. This is a no-op for Start and End: neither of
    // their own package shapes contains a Timestamp-shaped value today (a
    // Start package's occurrences carry no timestamp fields; an End
    // package is exactly `{operationId, ownerUid, planRunId}`), so nothing
    // in their existing hashes changes -- see this round's own tests for a
    // direct before/after confirmation.
    function planRunNormalizeForPackageHash(value) {
      if (value === null || typeof value !== 'object') return value;
      if (Array.isArray(value)) return value.map(planRunNormalizeForPackageHash);
      if (M('planIsPlainObject')(value)) {
        var out = {};
        var keys = Object.keys(value);
        for (var i = 0; i < keys.length; i++) { out[keys[i]] = planRunNormalizeForPackageHash(value[keys[i]]); }
        return out;
      }
      if (M('planRunIsTimestamp')(value)) {
        return { seconds: value.seconds, nanoseconds: value.nanoseconds };
      }
      return value;
    }
    function packageHash(pkg) {
      var sha = root.planSha256Hex, enc = root.planBuildCanonicalEncoding;
      if (typeof sha !== 'function' || typeof enc !== 'function') throw new CanonicalPlanRunIntegrityError('planSha256Hex/planBuildCanonicalEncoding are not available to hash the prepared package.');
      return sha(enc(planRunNormalizeForPackageHash(pkg)));
    }

    // FOUNDATION SLICE ADDITION (canonical-program-run-ui-logger-integration-
    // specification-round8.md §3A.10.6, both findings). Compares two WORKOUT
    // DOCUMENTS directly -- not an operation package -- for byte-identical
    // canonical content, after normalizing each side's own Timestamp-typed
    // fields via the model-layer, schema-aware
    // `planRunNormalizeForCanonicalHash` (plan-run-model.js §3A.10.1-5).
    // This is a DIFFERENT question, and a DIFFERENT function, from the
    // `packageHash` normalization directly above: packageHash hashes an
    // entire Start/Finish/End package (including operationId) to answer "is
    // this the same operation attempt"; this function has no operationId to
    // fold in and answers "is this the same document" -- used by the new
    // Finish collision check (finishReadAndClassify below) and by the new
    // fsPlanRunSaveHistoryOnly's own collision step. Deliberately reuses
    // this file's own already-accepted, already-reviewed `packageHash`
    // dependency-resolution pattern (`root.planSha256Hex`/
    // `root.planBuildCanonicalEncoding`, the identical `typeof` guard) --
    // this introduces no new resolution mechanism.
    //
    // Declared here, inside createRunPersistence's own closure, alongside
    // packageHash/workoutPath/colPath -- deliberately NOT exported, NOT
    // public, and NEVER resolved via M(...): its two real call sites
    // (finishReadAndClassify's own collision comparison, and
    // fsPlanRunSaveHistoryOnly's own step 8, both below) are themselves
    // declared inside this SAME closure, so an ordinary, direct,
    // same-scope function reference is correct and sufficient on its own.
    // M(...) exists specifically to reach a DIFFERENT file's own
    // module.exports (plan-run-model.js's) across the classic-<script>
    // load-order boundary -- it would simply never find a name that is
    // never registered on that file's own exports object, since this
    // function is not one of them.
    function planRunNormalizedWorkoutHashesEqual(workoutA, workoutB) {
      var sha = root.planSha256Hex, enc = root.planBuildCanonicalEncoding;
      if (typeof sha !== 'function' || typeof enc !== 'function') {
        throw new CanonicalPlanRunIntegrityError('planSha256Hex/planBuildCanonicalEncoding are not available to compare the two workout documents.');
      }
      var norm = M('planRunNormalizeForCanonicalHash');
      var TimestampErr = M('PlanRunTimestampNormalizationError');
      var normA, normB;
      try {
        normA = norm(workoutA, null);
        normB = norm(workoutB, null);
      } catch (e) {
        if (e instanceof TimestampErr) throw new CanonicalPlanRunIntegrityError('unsupportedTimestampShape', e);
        throw e;
      }
      return sha(enc(normA)) === sha(enc(normB));
    }

    function classifyDocFlags(raw, validFn, identityFn, identityArgs) {
      if (!raw || !raw.exists) return { exists: false, valid: false, identityOk: false, outcome: null };
      var v = validFn(raw.data);
      var idOk = v && identityFn.apply(null, [raw.data].concat(identityArgs));
      return { exists: true, valid: !!v, identityOk: !!idOk, outcome: raw.data ? raw.data.outcome : null };
    }

    // =========================================================================
    // START (spec §6, §13's Start table)
    // =========================================================================
    async function fsPlanRunPreflightStart(pkg, startContext) { return M('planRunPreflightStart')(pkg, startContext); }

    // R1 (PLAN-SAVE spec revision 4, 5.4): `startContext` (optional for older
    // callers; the Start screen always passes it) binds Start to the validated
    // template revision. It is read inside THIS transaction, so the check and
    // the Run's creation are one atomic step. Nothing in it is written.
    async function fsPlanRunStart(pkg, startContext) {
      disabledGate();
      if (startContext !== undefined && !M('planRunStartContextValid')(startContext)) return { outcome: 'invalidInput', reason: 'malformedStartContext' };
      // ROUND 2 CORRECTION (section 3): validate the input's own SHAPE
      // before touching any property of it -- a null/undefined/primitive/
      // array `pkg` must classify as invalidInput, never surface as an
      // uncaught TypeError from `pkg.ownerUid`.
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var preflight = M('planRunPreflightStart')(pkg, startContext);
      if (!preflight.ok) return { outcome: 'invalidInput', reason: 'preflightRejected', reasons: preflight.reasons };
      var slotId = M('planRunBuildActiveSlotId')(pkg.ownerUid, pkg.planTemplateId);
      if (!slotId) return { outcome: 'invalidInput', reason: 'malformedSlotIdentity' };
      var runPath = colPath(pkg.ownerUid, 'runs', pkg.planRunId);
      var slotPath = colPath(pkg.ownerUid, 'activeSlot', slotId);
      var receiptPath = colPath(pkg.ownerUid, 'operations', pkg.operationId);
      try {
        return await deps.transaction(async function (tx) {
          // ROUND 2 CORRECTION (section 2): read + validate the operation
          // receipt BEFORE anything else -- closes the "operation-ID reuse
          // across different Runs" gap (this code previously wrote the
          // receipt unconditionally at the end, with no read of any
          // pre-existing document at that path first, which could silently
          // overwrite a different Run's immutable receipt). This is checked
          // on every code path that can reach this transaction -- there is
          // no separate, bypassable "front door".
          var receiptSnap = await tx.get(receiptPath);
          var receiptValid = receiptSnap.exists && M('planRunOperationDocValid')(receiptSnap.data);
          var receiptIdentityOk = receiptValid && M('planRunOperationIdentityOk')(receiptSnap.data, pkg.ownerUid, pkg.operationId, 'runStart');
          var actualHash = packageHash(pkg);
          var receiptGuard = M('planRunClassifyOperationReceiptGuard')({
            receiptExists: receiptSnap.exists, receiptValid: receiptValid, receiptIdentityOk: receiptIdentityOk,
            receiptResultRefsPlanRunId: receiptIdentityOk ? receiptSnap.data.resultRefs.planRunId : null,
            requestedPlanRunId: pkg.planRunId, haveFullPackage: true, actualPackageHash: actualHash,
            receiptPreparedPackageHash: receiptValid ? receiptSnap.data.preparedPackageHash : null
          });
          if (receiptGuard.result === 'integrityConflict') return { outcome: 'integrityConflict', reason: receiptGuard.reason };

          var runSnap = await tx.get(runPath);
          var runExists = runSnap.exists;
          // ROUND 5 CORRECTION (amendment Rounds 2+3): a Run document whose
          // declared activeSlotId is not the correct hash of its own
          // ownerUid+planTemplateId is treated exactly like any other
          // shape-invalid Run document -- folded into the SAME `runValid`
          // flag that already gates every downstream historical-
          // classification branch below, never a new/separate outcome.
          var runValid = runExists && M('planRunDocValid')(runSnap.data) && M('planRunActiveSlotIdOk')(runSnap.data);
          var runIdentityOk = runValid && runSnap.data.ownerUid === pkg.ownerUid && runSnap.data.planRunId === pkg.planRunId &&
            runSnap.data.planTemplateId === pkg.planTemplateId && runSnap.data.headRevisionId === pkg.headRevisionId;
          var historical = M('planRunClassifyStartRequest')({ runExists: runExists, runValid: runValid, runIdentityOk: runIdentityOk });
          if (receiptGuard.result === 'recognizedMatchingPackage' && historical.outcome !== 'alreadyCommitted') {
            // The receipt genuinely claims this exact operation already
            // committed this exact package, but the Run document itself
            // disagrees (missing or foreign) -- a contradiction between two
            // independent pieces of persisted evidence, never silently
            // resolved in either direction.
            return { outcome: 'integrityConflict', reason: 'receiptCommittedButRunMissingOrForeign' };
          }
          if (historical.outcome === 'alreadyCommitted') return { outcome: 'alreadyCommitted', packageHashVerified: receiptGuard.result === 'recognizedMatchingPackage', resultRefs: { planRunId: pkg.planRunId } };
          if (historical.outcome === 'integrityConflict') return { outcome: 'integrityConflict', reason: historical.reason };

          var slotSnap = await tx.get(slotPath);
          var slotExists = slotSnap.exists;
          var slotValid = slotExists && M('planRunSlotDocValid')(slotSnap.data) && M('planRunSlotIdentityOk')(slotSnap.data, pkg.ownerUid, pkg.planTemplateId);
          var slotActivePlanRunId = slotValid ? slotSnap.data.activePlanRunId : null;
          var pointedRun = null;
          if (slotValid && slotActivePlanRunId !== null) {
            var pointedSnap = await tx.get(colPath(pkg.ownerUid, 'runs', slotActivePlanRunId));
            // ROUND 5 CORRECTION (amendment Rounds 2+3): same fold-in as the
            // Run-being-started check above, applied to the Run a slot's
            // existing claim points at.
            var pointedValid = pointedSnap.exists && M('planRunDocValid')(pointedSnap.data) && M('planRunActiveSlotIdOk')(pointedSnap.data);
            var pointedIdentityOk = pointedValid && pointedSnap.data.ownerUid === pkg.ownerUid && pointedSnap.data.planTemplateId === pkg.planTemplateId;
            pointedRun = { exists: pointedSnap.exists, valid: pointedValid, identityOk: pointedIdentityOk, status: pointedValid ? pointedSnap.data.status : null };
          }
          var claim = M('planRunSlotClaimDecision')({ slotExists: slotExists, slotValid: slotValid, slotActivePlanRunId: slotActivePlanRunId, pointedRun: pointedRun });
          if (claim.result === 'alreadyRunning') return { outcome: 'alreadyRunning', runId: claim.runId };
          if (claim.result === 'integrityConflict') return { outcome: 'integrityConflict', reason: claim.reason };

          // TEMPLATE DELETION: a permanently deleted Template starts nothing
          // (checked before the head, which no longer exists).
          var deletionSnap = await tx.get('users/' + pkg.ownerUid + '/planTemplateDeletions/' + pkg.planTemplateId);
          if (deletionSnap.exists) return { outcome: 'templateDeleted' };

          // R1: program-head freshness, inside the Start transaction (reads before writes).
          if (startContext !== undefined) {
            var headSnap = await tx.get('users/' + pkg.ownerUid + '/planTemplates/' + pkg.planTemplateId);
            var head = headSnap.exists ? headSnap.data : null;
            if (!head || typeof head.headSequence !== 'number') return { outcome: 'integrityConflict', reason: 'programHeadMissingOrMalformed' };
            if (head.headSequence < startContext.headSequence) return { outcome: 'integrityConflict', reason: 'programHeadMovedBackwards' };
            if (startContext.mode === 'current') {
              if (head.headRevisionId !== pkg.headRevisionId || head.headSequence !== startContext.headSequence ||
                head.headOperationId !== startContext.headOperationId || head.headGatewayId !== startContext.headGatewayId) {
                return { outcome: 'programChangedOnAnotherDevice', latestHeadSequence: head.headSequence };
              }
            } else {
              // pinned: the opened version's immutable records must still exist and match what was validated.
              var trSnap = await tx.get('users/' + pkg.ownerUid + '/planTemplateRevisions/' + pkg.headRevisionId);
              var gwSnap = await tx.get('users/' + pkg.ownerUid + '/planCommitGateways/' + startContext.headGatewayId);
              var trD = trSnap.exists ? trSnap.data : null, gwD = gwSnap.exists ? gwSnap.data : null;
              if (!trD || !gwD || trD.manifestHash !== pkg.graphHash || trD.manifestId !== pkg.manifestId || trD.gatewayId !== startContext.headGatewayId ||
                trD.createdByOperationId !== startContext.headOperationId || gwD.manifestHash !== pkg.graphHash || gwD.templateRevisionId !== pkg.headRevisionId) {
                return { outcome: 'integrityConflict', reason: 'pinnedRevisionUnavailable' };
              }
            }
          }

          // TEMPLATE ARCHIVAL: an archived Template starts no new Run, whether
          // the screen opened the current version or a pinned one. Read in
          // THIS transaction, so an Archive that commits first is always seen
          // (the transaction re-runs). Checked only for a genuinely new Start:
          // a retry of a Start that already committed is reported above.
          var archiveSnap = await tx.get('users/' + pkg.ownerUid + '/planTemplateArchiveHeads/' + pkg.planTemplateId);
          if (archiveSnap.exists && archiveSnap.data && archiveSnap.data.archived === true) {
            return { outcome: 'templateArchived', archiveStateNumber: archiveSnap.data.stateNumber };
          }

          // Legal, genuinely new Start. Build every write BEFORE issuing any
          // of them (no partial-write risk on a later, hypothetical check).
          var now = deps.timestamp();
          var orderedOccIds = pkg.occurrences.slice().sort(function (x, y) {
            return (x.microcycleOrdinal - y.microcycleOrdinal) || (x.sessionOrdinal - y.sessionOrdinal);
          }).map(function (o) { return o.occurrenceId; });
          var occWrites = pkg.occurrences.map(function (o) {
            return {
              path: colPath(pkg.ownerUid, 'occurrences', o.occurrenceId),
              data: {
                ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, occurrenceId: o.occurrenceId,
                planTemplateId: pkg.planTemplateId, headRevisionId: pkg.headRevisionId, manifestId: pkg.manifestId,
                planMicrocycleId: o.planMicrocycleId, planSessionId: o.planSessionId,
                microcycleOrdinal: o.microcycleOrdinal, sessionOrdinal: o.sessionOrdinal,
                nameSnapshot: o.nameSnapshot, assignments: o.assignments,
                status: 'pending', workoutId: null, completedAt: null, updatedAt: now
              }
            };
          });
          // OPTIONAL PROGRESSION STARTING VALUES spec Round 2 SS2, versioning
          // corrected Round 4 SS3.2/SS4: every progression-state document
          // Start creates from here on is schema-version-2 -- the unedited
          // v1 shape/validators/rules remain fully available for whatever
          // (if anything) still needs to read an existing v1 document, but
          // Start itself never constructs one, per Round 4 SS3.4's own
          // disclosed application-layer discipline. `isCurrentValueUnresolved`
          // mirrors `v.amount === null` exactly (enforced by
          // `planRunProgressionStateDocValidV2` before this is ever
          // persisted); `lastEstablishOperationId` starts `null` on every
          // document and is set exactly once, only by the explicit
          // training-max establishment operation (below).
          // SUCCESS APPROVAL: a state document whose Rule(s) were snapshotted
          // with successRequiresApproval carries the same marker, so the
          // database Rules can refuse an automatic increase on it.
          var approvalRuleIds = {};
          // Each enabled Rule's own frozen prescription (sets + evaluation),
          // keyed by occurrence and Rule, for the decision schedule model.
          var frozenByOccRule = {};
          pkg.occurrences.forEach(function (o) { (o.assignments || []).forEach(function (a) { (a.rules || []).forEach(function (rl) {
            if (rl.successRequiresApproval === true) approvalRuleIds[rl.planRuleId] = true;
            if (rl.enabled) frozenByOccRule[o.occurrenceId + '|' + rl.planRuleId] = { orderedSets: M('planRunDeepClone')(a.orderedSets), evaluation: M('planRunFailureEvaluationFromRule')(rl, a) };
          }); }); });
          var ruleOccurrence = {};
          pkg.occurrences.forEach(function (o) { (o.assignments || []).forEach(function (a) { (a.rules || []).forEach(function (rl) { ruleOccurrence[rl.planRuleId] = o.occurrenceId; }); }); });
          var stateWrites = pkg.progressionInitialValues.map(function (v) {
            var stateId = M('planRunBuildRuleStateId')(pkg.planRunId, v.planRuleId);
            var sData = {
                ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, planTemplateId: pkg.planTemplateId, headRevisionId: pkg.headRevisionId,
                planAssignmentId: v.planAssignmentId, planRuleId: v.planRuleId, ruleRevisionId: v.ruleRevisionId, exerciseId: v.exerciseId,
                currentValue: { kind: v.kind, amount: v.amount, unit: v.unit }, status: 'active', needsManualReviewReason: null,
                initializationSource: v.initializationSource, lastProcessedWorkoutId: null, lastEvaluatedAt: null,
                schemaVersion: 2, createdAt: now, updatedAt: now,
                lastEstablishOperationId: null, isCurrentValueUnresolved: v.amount === null
            };
            if (approvalRuleIds[v.planRuleId]) {
              sData.successRequiresApproval = true;
              sData.prescription = frozenByOccRule[ruleOccurrence[v.planRuleId] + '|' + v.planRuleId];
            }
            return { path: colPath(pkg.ownerUid, 'progressionState', stateId), data: sData };
          });
          // ROUND 5 CORRECTION (amendment Rounds 2+3): activeSlotId is
          // populated at genuine Start from the SAME `slotId` variable
          // already computed near the top of this function (before the
          // transaction even opened) -- no new computation is introduced.
          // PROGRESSION SERIES FOUNDATION: one series-state document per
          // author-defined series in this package, holding the series' single
          // starting value and its immutable membership snapshot. Series-linked
          // Rules get no per-Rule state document (planRunValidateStartPackage
          // already excluded them from progressionInitialValues), so there is
          // never a second, competing value for the same Rule. createdAt/
          // updatedAt use the server timestamp so the amended Rules can
          // require they were created in this very request.
          var seriesServerTs = deps.serverTimestamp ? deps.serverTimestamp() : now;
          var occOrderIndex = {};
          orderedOccIds.forEach(function (id, idx) { occOrderIndex[id] = idx; });
          var seriesWrites = (Array.isArray(pkg.progressionSeries) ? pkg.progressionSeries : []).map(function (e) {
            var memberAssignmentIds = {}, memberRuleIds = {}, memberRuleRevisionIds = {};
            e.members.forEach(function (m) {
              memberAssignmentIds[m.occurrenceId] = m.planAssignmentId;
              memberRuleIds[m.occurrenceId] = m.planRuleId;
              memberRuleRevisionIds[m.occurrenceId] = m.ruleRevisionId;
            });
            var memberOccurrenceIds = e.members.map(function (m) { return m.occurrenceId; }).sort(function (x, y) { return occOrderIndex[x] - occOrderIndex[y]; });
            var needsApproval = e.members.some(function (m) { return approvalRuleIds[m.planRuleId]; });
            var build = function (ts) {
              var sd = {
                recordType: 'planProgramRunSeriesState', schemaVersion: 1, ownerUid: pkg.ownerUid, planRunId: pkg.planRunId,
                planTemplateId: pkg.planTemplateId, headRevisionId: pkg.headRevisionId, manifestId: pkg.manifestId,
                seriesId: e.seriesId, seriesName: e.seriesName, exerciseId: e.exerciseId, valueKind: e.valueKind,
                memberAssignmentIds: memberAssignmentIds, memberRuleIds: memberRuleIds, memberRuleRevisionIds: memberRuleRevisionIds,
                memberOccurrenceIds: memberOccurrenceIds,
                currentValue: { kind: e.valueKind, amount: e.amount, unit: e.unit }, isCurrentValueUnresolved: e.amount === null,
                initializationSource: e.initializationSource, status: 'active', needsManualReviewReason: null,
                appliedOccurrenceIds: [], lastProcessedOccurrenceId: null, lastProcessedWorkoutId: null, lastOperationId: null,
                lastEvaluatedAt: null, createdAt: ts, updatedAt: ts
              };
              if (needsApproval) {
                sd.successRequiresApproval = true;
                // Every member Session's own prescription, frozen, and the
                // schedule: whose prescription each member runs (itself).
                sd.memberPrescriptions = {};
                e.members.forEach(function (m) { sd.memberPrescriptions[m.occurrenceId] = frozenByOccRule[m.occurrenceId + '|' + m.planRuleId]; });
                sd.scheduleRefs = memberOccurrenceIds.slice();
              }
              return sd;
            };
            return { path: colPath(pkg.ownerUid, 'seriesState', M('planRunBuildSeriesStateId')(pkg.planRunId, e.seriesId)), data: build(seriesServerTs), byteData: build(now) };
          });
          // FIXED PERCENTAGE REFERENCES: one document per (exercise, type) the
          // Run's Sessions use, holding the confirmed value and its source.
          // createdAt/updatedAt are the server time so the Rules can bind
          // them to this very request (the Run's creation).
          var fxServerTs = deps.serverTimestamp ? deps.serverTimestamp() : now;
          var fixedRefWrites = [];
          for (var fxi = 0; Array.isArray(pkg.fixedReferences) && fxi < pkg.fixedReferences.length; fxi++) {
            var fxe = pkg.fixedReferences[fxi];
            var fxId = M('fxBuildReferenceId')(pkg.planRunId, fxe.exerciseId, fxe.referenceKind);
            if (!fxId) return { outcome: 'invalidInput', reason: 'fixedReferenceIdUnavailable' };
            var fxBuild = function (ts) {
              return {
                recordType: 'planProgramRunFixedReference', schemaVersion: 1, ownerUid: pkg.ownerUid, planRunId: pkg.planRunId,
                referenceId: fxId, exerciseId: fxe.exerciseId, referenceKind: fxe.referenceKind, version: 1,
                currentValue: { amount: fxe.amount, unit: fxe.unit }, source: M('planRunDeepClone')(fxe.source),
                lastOperationId: pkg.operationId, createdAt: ts, updatedAt: ts
              };
            };
            fixedRefWrites.push({ path: colPath(pkg.ownerUid, 'fixedReference', fxId), data: fxBuild(fxServerTs), byteData: fxBuild(now) });
          }
          // REVISION 1: for each Session that uses fixed references, exactly
          // which ones (ids ascending). Starting that Session must stamp
          // exactly these; a Session with a requirement can't start unstamped.
          // REVISION 2: "needs" = every reference the Session could need,
          // including sets Repeat Prescription can move into it; the limit
          // applies to what can occur together (fxSessionReferencePlan).
          var fxReqWrites = [];
          if (fixedRefWrites.length) {
            var fxRefIdSet = {};
            fixedRefWrites.forEach(function (w) { fxRefIdSet[w.path.split('/').pop()] = true; });
            var fxPlanByOcc = {};
            M('fxSessionReferencePlan')(pkg.occurrences).forEach(function (pe) { fxPlanByOcc[pe.occurrenceId] = pe; });
            for (var fro = 0; fro < occWrites.length; fro++) {
              var froOcc = occWrites[fro].data;
              var froPlan = fxPlanByOcc[froOcc.occurrenceId];
              if (!froPlan) return { outcome: 'invalidInput', reason: 'fixedReferenceIdUnavailable' };
              if (froPlan.maxTogether > M('PLAN_FIXED_REF_MAX_PER_SESSION') || froPlan.possible.length > M('PLAN_FIXED_REF_MAX_REQUIREMENT')) return { outcome: 'invalidInput', reason: 'tooManyFixedReferencesInOneSession' };
              var froReq = M('fxRefIdsForPairs')(pkg.planRunId, froPlan.possible);
              if (!froReq) return { outcome: 'invalidInput', reason: 'fixedReferenceIdUnavailable' };
              if (!froReq.length) continue;
              var froIds = froReq.map(function (r) { return r.referenceId; });
              if (froIds.some(function (id) { return !fxRefIdSet[id]; })) return { outcome: 'invalidInput', reason: 'fixedReferencesDoNotMatchSessions' };
              var froBuild = (function (occId, ids) { return function (ts) {
                return { recordType: 'planProgramRunSessionReferenceRequirement', schemaVersion: 1, ownerUid: pkg.ownerUid, planRunId: pkg.planRunId,
                  occurrenceId: occId, referenceIds: ids.slice(), createdAt: ts };
              }; })(froOcc.occurrenceId, froIds);
              fxReqWrites.push({ path: colPath(pkg.ownerUid, 'sessionReferenceRequirement', froOcc.occurrenceId), data: froBuild(fxServerTs), byteData: froBuild(now) });
            }
          }
          var runData = {
            recordType: 'planProgramRun', schemaVersion: 1, ownerUid: pkg.ownerUid, planRunId: pkg.planRunId,
            planTemplateId: pkg.planTemplateId, headRevisionId: pkg.headRevisionId, manifestId: pkg.manifestId, graphHash: pkg.graphHash,
            nameSnapshot: pkg.nameSnapshot, status: 'active', totalOccurrenceCount: orderedOccIds.length,
            remainingOccurrenceIds: orderedOccIds, nextOccurrenceId: orderedOccIds.length ? orderedOccIds[0] : null,
            startedAt: now, completedAt: null, endedAt: null, updatedAt: now, activeSlotId: slotId
          };
          var resultRefs = { planRunId: pkg.planRunId };
          var receiptData = { ownerUid: pkg.ownerUid, operationId: pkg.operationId, operationType: 'runStart', preparedPackageHash: actualHash, outcome: 'committed', resultRefs: resultRefs, createdAt: now };

          // ROUND 2 CORRECTION (section 1): a final, freshly-computed check
          // right before any write is issued, derived from the ACTUAL write
          // arrays built above (never from a caller-supplied count) --
          // defense-in-depth against any future code path that might build
          // more writes than the request-time preflight anticipated. The
          // request-time preflight above already bounds this for any
          // well-formed request; this recheck is what makes the cap
          // impossible to bypass through a code path that skips preflight.
          var actualWriteCount = 1 /* run */ + occWrites.length + stateWrites.length + seriesWrites.length + fixedRefWrites.length + fxReqWrites.length + 1 /* slot */ + 1 /* receipt */;
          if (actualWriteCount > M('PLAN_RUN_SAFETY_CAPS').maxStartTransactionWrites) {
            return { outcome: 'budgetExceeded', reasons: ['tooManyWrites'] };
          }

          // ROUND 3 CORRECTION (finding 3): the real, non-bypassable
          // final-document-size + aggregate-transaction-byte check, run
          // against the ACTUAL staged write set -- including the slot
          // document's own real FINAL content (a merge of its existing data
          // with the patch, when this is an update; the fresh document
          // itself, when this is a create), never just the request-time
          // package the (unchanged) preflight above already checked. This
          // closes the specific gap this feature had for
          // `maxRunDocumentBytes` (declared since Round 1, never actually
          // enforced anywhere until this line).
          var finalSlotData = slotExists
            ? Object.assign({}, slotSnap.data, { activePlanRunId: pkg.planRunId, updatedAt: now })
            : { ownerUid: pkg.ownerUid, planTemplateId: pkg.planTemplateId, activeSlotId: slotId, activePlanRunId: pkg.planRunId, updatedAt: now };
          var stagedByteWrites = [{ path: runPath, kind: 'run', data: runData }]
            .concat(occWrites.map(function (w) { return { path: w.path, kind: 'occurrence', data: w.data }; }))
            .concat(stateWrites.map(function (w) { return { path: w.path, kind: 'progressionState', data: w.data }; }))
            .concat(seriesWrites.map(function (w) { return { path: w.path, kind: 'seriesState', data: w.byteData }; }))
            .concat(fixedRefWrites.map(function (w) { return { path: w.path, kind: 'fixedReference', data: w.byteData }; }))
            .concat(fxReqWrites.map(function (w) { return { path: w.path, kind: 'sessionReferenceRequirement', data: w.byteData }; }))
            .concat([{ path: slotPath, kind: 'activeSlot', data: finalSlotData }, { path: receiptPath, kind: 'operation', data: receiptData }]);
          var byteBudget = M('planRunCheckStagedTransactionBytes')(stagedByteWrites);
          if (!byteBudget.ok) return { outcome: 'budgetExceeded', reasons: byteBudget.reasons };

          tx.set(runPath, runData);
          occWrites.forEach(function (w) { tx.set(w.path, w.data); });
          stateWrites.forEach(function (w) { tx.set(w.path, w.data); });
          seriesWrites.forEach(function (w) { tx.set(w.path, w.data); });
          fixedRefWrites.forEach(function (w) { tx.set(w.path, w.data); });
          fxReqWrites.forEach(function (w) { tx.set(w.path, w.data); });
          if (slotExists) tx.update(slotPath, { activePlanRunId: pkg.planRunId, updatedAt: now });
          else tx.set(slotPath, { ownerUid: pkg.ownerUid, planTemplateId: pkg.planTemplateId, activeSlotId: slotId, activePlanRunId: pkg.planRunId, updatedAt: now });
          tx.set(receiptPath, receiptData);

          return { outcome: 'committed', resultRefs: resultRefs };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    async function fsPlanRunCheckStartStatus(input) {
      disabledGate();
      // ROUND 2 CORRECTION (section 3): validate shape + the minimal
      // identity-only input contract BEFORE any property access or I/O.
      if (!M('planRunIsPlainObject')(input)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var inputCheck = M('planRunValidateCheckStartStatusInput')(input);
      if (!inputCheck.ok) return { outcome: 'invalidInput', reason: inputCheck.reason };
      if (input.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      try {
        return await deps.transaction(async function (tx) {
          var runSnap = await tx.get(colPath(input.ownerUid, 'runs', input.planRunId));
          // ROUND 5 CORRECTION (amendment Rounds 2+3): mirrors fsPlanRunStart's
          // own identical fold-in above -- a wrong-arithmetic activeSlotId is
          // just another way for this document to be invalid.
          var runExists = runSnap.exists, runValid = runExists && M('planRunDocValid')(runSnap.data) && M('planRunActiveSlotIdOk')(runSnap.data);
          // ROUND 2 CORRECTION (section 3): a found Run must also match the
          // REQUESTED Template identity -- the prior round recognized any
          // Run at this planRunId as "committed" regardless of whether it
          // was actually started against the Template the caller is asking
          // about, which could wrongly confirm an unrelated Run that
          // happens to reuse the same planRunId value under a different
          // Template.
          var runIdentityOk = runValid && runSnap.data.ownerUid === input.ownerUid && runSnap.data.planRunId === input.planRunId &&
            runSnap.data.planTemplateId === input.planTemplateId;
          if (runExists && runValid && runIdentityOk) return { outcome: 'committed', resultRefs: { planRunId: input.planRunId } };
          if (runExists) return { outcome: 'integrityConflict', reason: 'startRunDocumentMalformedOrForeign' };
          var slotId = M('planRunBuildActiveSlotId')(input.ownerUid, input.planTemplateId);
          var slotSnap = await tx.get(colPath(input.ownerUid, 'activeSlot', slotId));
          if (!slotSnap.exists) return { outcome: 'confirmedAbsent' };
          var slotValid = M('planRunSlotDocValid')(slotSnap.data) && M('planRunSlotIdentityOk')(slotSnap.data, input.ownerUid, input.planTemplateId);
          if (!slotValid) return { outcome: 'integrityConflict', reason: 'slotMalformed' };
          if (slotSnap.data.activePlanRunId === null) return { outcome: 'confirmedAbsent' };
          if (slotSnap.data.activePlanRunId === input.planRunId) return { outcome: 'integrityConflict', reason: 'slotNamesMissingRun' };
          var otherSnap = await tx.get(colPath(input.ownerUid, 'runs', slotSnap.data.activePlanRunId));
          // ROUND 5 CORRECTION (amendment Rounds 2+3): same fold-in, applied
          // to the Run the slot's existing claim points at.
          var otherValid = otherSnap.exists && M('planRunDocValid')(otherSnap.data) && M('planRunActiveSlotIdOk')(otherSnap.data) && otherSnap.data.ownerUid === input.ownerUid && otherSnap.data.planTemplateId === input.planTemplateId;
          if (otherValid && otherSnap.data.status === 'active') return { outcome: 'competingOperation', winningRunId: slotSnap.data.activePlanRunId };
          return { outcome: 'integrityConflict', reason: 'slotPointsToInvalidOrTerminalRun' };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // MARK OCCURRENCE IN PROGRESS -- new this slice. Named by the
    // ui-logger-integration-specification family (round1 §2.6, round8 §7) but
    // that family is SPECIFICATION ONLY, never accepted, and never
    // implemented it -- confirmed absent from this file and from
    // plan-run-model.js before any of this slice's own code was written.
    // Follows the same read-validate-classify-transact discipline as
    // Start/Finish/End above, including full document/identity verification
    // and active-slot corroboration before any write. See
    // planRunClassifyMarkInProgressRequest (plan-run-model.js) for the full
    // decision table and rationale.
    //
    // SLICE 2 CORRECTION (independent-review, this round): the
    // occurrence-to-Run cross-check below originally compared only
    // planRunId. It now calls the same `planRunOccurrenceRunBindingOk`
    // helper the existing read path (fsPlanRunReadForDisplay above) already
    // uses, which also checks ownerUid, planTemplateId, headRevisionId, and
    // manifestId. This is a widening of what gets rejected, not a
    // loosening: a request that used to pass on planRunId agreement alone
    // can now be caught as crossDocumentBindingMismatch/occurrenceRunMismatch
    // (zero writes) if any of those other fields disagree. The check is
    // still performed at the same point in the sequence -- after both
    // documents' own shape/self-identity are confirmed, before the slot is
    // ever read or any write is made.
    // =========================================================================
    async function fsPlanRunMarkOccurrenceInProgress(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var inputCheck = M('planRunValidateMarkInProgressInput')(pkg);
      if (!inputCheck.ok) return { outcome: 'invalidInput', reason: inputCheck.reason };
      var runPath = colPath(pkg.ownerUid, 'runs', pkg.planRunId);
      var occPath = colPath(pkg.ownerUid, 'occurrences', pkg.occurrenceId);
      try {
        return await deps.transaction(async function (tx) {
          var runSnap = await tx.get(runPath);
          var occSnap = await tx.get(occPath);
          var runExists = runSnap.exists, occExists = occSnap.exists;
          var runValid = runExists && M('planRunDocValid')(runSnap.data) && M('planRunActiveSlotIdOk')(runSnap.data);
          var occValid = occExists && M('planRunOccurrenceDocValid')(occSnap.data);
          var runIdentityOk = runValid && runSnap.data.ownerUid === pkg.ownerUid && runSnap.data.planRunId === pkg.planRunId &&
            runSnap.data.planTemplateId === pkg.planTemplateId && runSnap.data.headRevisionId === pkg.headRevisionId;
          var occIdentityOk = occValid && M('planRunOccurrenceIdentityOk')(occSnap.data, pkg.ownerUid, pkg.planRunId, pkg.occurrenceId);
          // SLICE 2 CORRECTION (independent-review): this used to compare only
          // planRunId between the two documents. That is too narrow -- it let
          // an occurrence and a Run agree on planRunId alone while disagreeing
          // on planTemplateId/headRevisionId/manifestId/ownerUid and still be
          // treated as bound to each other. The existing read path
          // (fsPlanRunReadForDisplay above) already established the correct,
          // full cross-document check via the shared `planRunOccurrenceRunBindingOk`
          // helper (plan-run-model.js) -- reused here, unchanged, rather than
          // re-deriving a narrower ad hoc comparison. `occValid && runValid &&`
          // is kept as a defensive prefix even though the helper re-validates
          // shape internally, to make the short-circuit explicit at this call
          // site and match this function's own established style.
          var occurrenceRunMatch = occValid && runValid && M('planRunOccurrenceRunBindingOk')(occSnap.data, runSnap.data);

          // The slot is only ever read once every cheaper, already-available
          // check has passed -- mirrors this file's own established "read
          // only what a still-live decision needs" discipline (e.g.
          // fsPlanRunStart's own slot read, only reached after its receipt/
          // run checks). A request that already fails an earlier check never
          // pays for the extra read, and never reaches the shared classifier
          // with slot fields it cannot actually vouch for.
          var slotSnap = null, slotValid = false, slotIdentityOk = false, slotActivePlanRunId = null;
          var reachedSlotCheck = runExists && occExists && runValid && occValid && runIdentityOk && occIdentityOk && occurrenceRunMatch &&
            runSnap.data.status === 'active' && runSnap.data.remainingOccurrenceIds.indexOf(pkg.occurrenceId) !== -1;
          if (reachedSlotCheck) {
            var slotId = M('planRunBuildActiveSlotId')(pkg.ownerUid, runSnap.data.planTemplateId);
            slotSnap = await tx.get(colPath(pkg.ownerUid, 'activeSlot', slotId));
            slotValid = slotSnap.exists && M('planRunSlotDocValid')(slotSnap.data);
            slotIdentityOk = slotValid && M('planRunSlotIdentityOk')(slotSnap.data, pkg.ownerUid, runSnap.data.planTemplateId);
            slotActivePlanRunId = slotIdentityOk ? slotSnap.data.activePlanRunId : null;
          }

          var decision = M('planRunClassifyMarkInProgressRequest')({
            runExists: runExists, occExists: occExists, runValid: runValid, occValid: occValid,
            runIdentityOk: runIdentityOk, occIdentityOk: occIdentityOk, occurrenceRunMatch: occurrenceRunMatch,
            runStatus: runValid ? runSnap.data.status : null,
            occurrenceInRemaining: (runValid && occValid) ? runSnap.data.remainingOccurrenceIds.indexOf(pkg.occurrenceId) !== -1 : false,
            occurrenceStatus: occValid ? occSnap.data.status : null,
            slotExists: slotSnap ? slotSnap.exists : false, slotValid: slotValid, slotIdentityOk: slotIdentityOk,
            slotActivePlanRunId: slotActivePlanRunId, thisRunId: pkg.planRunId
          });

          if (decision.outcome === 'alreadyInProgress') return { outcome: 'alreadyInProgress' };
          if (decision.outcome !== 'eligible') return decision; // zero-write: requiredDocumentMissing/documentMalformed/crossDocumentBindingMismatch/integrityConflict

          // ROUND 13 IMPLEMENTATION ADDITION (program-run-authoritative-end-
          // recovery-specification-round12.md SS7, carried from Round 1) --
          // the projected-state coordination check: a Mark-In-Progress
          // transition is denied while a valid, pending End coordination
          // document blocks it, exactly mirroring the rules-layer
          // planRunOccurrenceMarkInProgressCoordinationOk. Read only once
          // every cheaper check has already passed (the existing "eligible"
          // classification above) -- one additional tx.get(), never on a
          // request that was already going to be refused for another
          // reason. Preserves the existing idempotent alreadyInProgress
          // behavior above, unaffected: that branch returns before this
          // check is ever reached.
          var coordSnap = await tx.get(colPath(pkg.ownerUid, 'endCoordination', pkg.planRunId));
          if (coordSnap.exists && coordSnap.data.phase === 'pending') {
            return { outcome: 'integrityConflict', reason: 'pendingEndCoordinationBlocksMarkInProgress' };
          }

          // REVISION 4 (decisions before start): a Session whose Progression
          // series still has an undecided MISS decision can't be started --
          // that decision (e.g. Repeat Prescription) may change what this
          // Session runs, so it is made first (the preview's gate asks for
          // it). A waiting proposed INCREASE doesn't change the prescription
          // and doesn't block (its approved "Not now" stays possible). The
          // series documents read here are reused for the stamp below.
          var r4SeriesDocs = {};
          var r4Asg = occSnap.data.assignments;
          for (var r4a = 0; r4a < r4Asg.length; r4a++) {
            for (var r4r = 0; r4r < r4Asg[r4a].rules.length; r4r++) {
              var r4Rl = r4Asg[r4a].rules[r4r];
              var r4Sid = r4Rl.enabled ? M('planRunRuleEntrySeriesId')(r4Rl) : null;
              if (r4Sid === null || r4SeriesDocs[r4Sid] !== undefined) continue;
              var r4Ss = await tx.get(colPath(pkg.ownerUid, 'seriesState', M('planRunBuildSeriesStateId')(pkg.planRunId, r4Sid)));
              r4SeriesDocs[r4Sid] = r4Ss.exists ? r4Ss.data : null;
              if (r4Ss.exists && Array.isArray(r4Ss.data.progressionDecisions) &&
                  r4Ss.data.progressionDecisions.some(function (d) { return d && d.status === 'pending' && d.kind === 'failure'; })) {
                return { outcome: 'decisionPending', reason: r4Sid };
              }
            }
          }

          // FIXED PERCENTAGE REFERENCES (REVISION 1): stamp the values this
          // Session starts with, read in THIS transaction (so a concurrent
          // reference change is serialised against it). The Session's
          // requirement (recorded at Start) names exactly which references;
          // the stamp holds exactly those, in that order -- the Rules check the
          // same. A Session with no requirement (a Run started by an older
          // build) stamps nothing and its Estimated 1RM / 1RM sets stay blank.
          var fxReqPath = colPath(pkg.ownerUid, 'sessionReferenceRequirement', pkg.occurrenceId);
          var fxReqSnap = await tx.get(fxReqPath);
          var fxEntries = [];
          if (fxReqSnap.exists) {
            var fxReq = fxReqSnap.data;
            if (!M('fxRequirementDocValid')(fxReq) || fxReq.ownerUid !== pkg.ownerUid || fxReq.planRunId !== pkg.planRunId || fxReq.occurrenceId !== pkg.occurrenceId) {
              return { outcome: 'integrityConflict', reason: 'sessionReferenceRequirementMalformed' };
            }
            // REVISION 2: what this Session will actually run -- its own sets,
            // or sets moved in by Repeat Prescription (read from its series
            // documents in this transaction).
            var fxSeriesDocs = {}, fxSidSeen = {};
            var fxOccAsg = occSnap.data.assignments;
            for (var fsa = 0; fsa < fxOccAsg.length; fsa++) {
              for (var fsr = 0; fsr < fxOccAsg[fsa].rules.length; fsr++) {
                var fxRl = fxOccAsg[fsa].rules[fsr];
                var fxSid = fxRl.enabled ? M('planRunRuleEntrySeriesId')(fxRl) : null;
                if (fxSid === null || fxSidSeen[fxSid]) continue;
                fxSidSeen[fxSid] = true;
                var fxSsData = r4SeriesDocs[fxSid];   // REVISION 4: read once above
                if (!fxSsData) return { outcome: 'integrityConflict', reason: 'seriesStateMissing' };
                if (!M('planRunSeriesStateDocValid')(fxSsData) || !M('planRunSeriesStateIdentityOk')(fxSsData, pkg.ownerUid, pkg.planRunId, fxSid)) return { outcome: 'integrityConflict', reason: 'seriesStateMalformed' };
                fxSeriesDocs[fxSid] = fxSsData;
              }
            }
            var fxEffPairs = M('fxRefsUsedByAssignments')(M('fxEffectiveAssignments')(occSnap.data, fxSeriesDocs));
            var fxOwnPairs = M('fxRefsUsedByAssignments')(fxOccAsg);
            var fxEffIds = M('fxRefIdsForPairs')(pkg.planRunId, fxEffPairs);
            var fxOwnIds = M('fxRefIdsForPairs')(pkg.planRunId, fxOwnPairs);
            if (!fxEffIds || !fxOwnIds || fxEffIds.concat(fxOwnIds).some(function (r) { return fxReq.referenceIds.indexOf(r.referenceId) === -1; })) {
              return { outcome: 'integrityConflict', reason: 'sessionReferenceRequirementMismatch' };
            }
            if (fxEffIds.length > M('PLAN_FIXED_REF_MAX_PER_SESSION')) return { outcome: 'integrityConflict', reason: 'tooManyFixedReferencesInOneSession' };
            // A requirement of 1..6: stamp all of it (Revision 1). Of 7..12:
            // stamp exactly what this Session starts with.
            var fxStampIds = fxReq.referenceIds.length <= M('PLAN_FIXED_REF_MAX_PER_SESSION') ? fxReq.referenceIds.slice() : fxEffIds.map(function (r) { return r.referenceId; });
            var fxPairById = {};
            M('fxRefsUsedByAssignments')(fxOccAsg).concat(fxEffPairs).forEach(function (pr) { var id = M('fxBuildReferenceId')(pkg.planRunId, pr.exerciseId, pr.kind); if (id) fxPairById[id] = pr; });
            for (var fu = 0; fu < fxStampIds.length; fu++) {
              var fxRid = fxStampIds[fu];
              var fxSnap = await tx.get(colPath(pkg.ownerUid, 'fixedReference', fxRid));
              if (!fxSnap.exists) return { outcome: 'integrityConflict', reason: 'fixedReferenceMissing' };
              var fxPr = fxPairById[fxRid] || { exerciseId: fxSnap.data.exerciseId, kind: fxSnap.data.referenceKind };
              if (!M('fxRefDocValid')(fxSnap.data) || !M('fxRefDocIdentityOk')(fxSnap.data, pkg.ownerUid, pkg.planRunId, fxPr.exerciseId, fxPr.kind, fxRid)) {
                return { outcome: 'integrityConflict', reason: 'fixedReferenceMalformed' };
              }
              fxEntries.push({ referenceId: fxRid, exerciseId: fxPr.exerciseId, referenceKind: fxPr.kind, version: fxSnap.data.version,
                amount: fxSnap.data.currentValue.amount, unit: fxSnap.data.currentValue.unit });
            }
          }
          var stampPath = colPath(pkg.ownerUid, 'sessionReferenceStamp', pkg.occurrenceId);
          if (fxReqSnap.exists) {
            var oldStamp = await tx.get(stampPath);
            if (oldStamp.exists) return { outcome: 'integrityConflict', reason: 'staleSessionReferenceStamp' };
          }
          var now = deps.timestamp();
          tx.update(occPath, { status: 'inProgress', updatedAt: now });
          // REVISION 2: a Session with a requirement always gets its stamp
          // (possibly with no entries, when its requirement lists 7..12 and
          // the sets it starts with use none); the Rules require it.
          if (fxReqSnap.exists) {
            tx.set(stampPath, {
              recordType: 'planProgramRunSessionReferenceStamp', schemaVersion: 1, ownerUid: pkg.ownerUid, planRunId: pkg.planRunId,
              occurrenceId: pkg.occurrenceId, entries: fxEntries, createdAt: deps.serverTimestamp ? deps.serverTimestamp() : now
            });
          }
          return { outcome: 'committed', fixedReferencesStamped: fxEntries.length };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // ROUND 13 IMPLEMENTATION ADDITION -- ABANDON OCCURRENCE (program-run-
    // authoritative-end-recovery-specification-round12.md SS6.5b, fully
    // specified since Round 3). The minimum-viable recovery for the Open-
    // Logger-race correction (SS6.5a): reverts one occurrence from
    // 'inProgress' back to 'pending' so a blocked Complete End can be
    // retried, scoped to unblocking one specific, named, currently-pending
    // End attempt -- never a general-purpose "revert any session" tool.
    // Read-validate-classify-transact, in this exact order, zero write on
    // any failure. Named `fsPlanRunAbandonOccurrence` -- fixed by this
    // specification since Round 3, unlike Begin's/Cancel's own names.
    // =========================================================================
    async function fsPlanRunAbandonOccurrence(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var v = M('planRunValidateAbandonOccurrencePackage')(pkg);
      if (!v.ok) return { outcome: 'invalidInput', reason: v.reason };
      var coordPath = colPath(pkg.ownerUid, 'endCoordination', pkg.planRunId);
      var runPath = colPath(pkg.ownerUid, 'runs', pkg.planRunId);
      var occPath = colPath(pkg.ownerUid, 'occurrences', pkg.occurrenceId);
      try {
        return await deps.transaction(async function (tx) {
          // Step 1 (SS6.5b(1)): coordination read, narrowest-safe-scope
          // binding -- refused, zero-write, unless a pending End
          // coordination record for THIS Run names THIS exact operationId.
          var coordSnap = await tx.get(coordPath);
          if (!coordSnap.exists || coordSnap.data.phase !== 'pending' || coordSnap.data.currentOperationId !== pkg.operationId) {
            return { outcome: 'integrityConflict', reason: 'noPendingCoordinationForOperation' };
          }

          // Step 2 (SS6.5b(2)): Run read -- mirrors Begin's own check.
          var runSnap = await tx.get(runPath);
          if (!runSnap.exists) return { outcome: 'requiredDocumentMissing', reason: 'runMissing' };
          if (!M('planRunDocValid')(runSnap.data) || !M('planRunActiveSlotIdOk')(runSnap.data)) return { outcome: 'documentMalformed', reason: 'runMalformed' };
          var runDoc = runSnap.data;
          if (!M('planRunDocIdentityOk')(runDoc, pkg.ownerUid, pkg.planRunId)) return { outcome: 'crossDocumentBindingMismatch', reason: 'runIdentity' };
          if (runDoc.status !== 'active') return { outcome: 'integrityConflict', reason: 'runNotActive' };

          // Step 3 (SS6.5b(3)): occurrence read and binding -- identity is
          // checked BEFORE status is ever inspected, so a wrong-Run or
          // foreign occurrence is rejected on identity grounds alone.
          var occSnap = await tx.get(occPath);
          if (!occSnap.exists) return { outcome: 'requiredDocumentMissing', reason: 'occurrenceMissing' };
          if (!M('planRunOccurrenceDocValid')(occSnap.data)) return { outcome: 'documentMalformed', reason: 'occurrenceMalformed' };
          if (!M('planRunOccurrenceIdentityOk')(occSnap.data, pkg.ownerUid, pkg.planRunId, pkg.occurrenceId)) return { outcome: 'crossDocumentBindingMismatch', reason: 'occurrenceIdentity' };
          if (!M('planRunOccurrenceRunBindingOk')(occSnap.data, runDoc)) return { outcome: 'crossDocumentBindingMismatch', reason: 'occurrenceRunBindingMismatch' };

          // Step 4 (SS6.5b(4)): remaining-work check.
          if (runDoc.remainingOccurrenceIds.indexOf(pkg.occurrenceId) === -1) return { outcome: 'integrityConflict', reason: 'occurrenceNotInRemainingWork' };

          // Step 5 (SS6.5b(5)): status classification -- every real value.
          var status = occSnap.data.status;
          if (status === 'pending') return { outcome: 'alreadyPending' };
          if (status === 'completed' || status === 'skipped') return { outcome: 'integrityConflict', reason: 'occurrenceAlreadyTerminal' };
          if (status !== 'inProgress') return { outcome: 'integrityConflict', reason: 'unrecognizedOccurrenceStatus' };

          // FIXED PERCENTAGE REFERENCES: a Session returned to "not started"
          // no longer keeps the values it started with; started again, it is
          // stamped afresh with the then-current values.
          var abStampPath = colPath(pkg.ownerUid, 'sessionReferenceStamp', pkg.occurrenceId);
          var abStamp = await tx.get(abStampPath);
          var now = deps.timestamp();
          tx.update(occPath, { status: 'pending', updatedAt: now });
          if (abStamp.exists) tx.delete(abStampPath);
          return { outcome: 'committed' };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // FINISH (spec §10, §13's Finish table) -- the read+classify phase
    // (steps 1-8) is shared, byte-for-byte, between a genuine Finish attempt
    // and a read-only Check Status, per §13's own "Retry and Check Status
    // follow the identical ordering" requirement.
    // =========================================================================
    // ROUND 2 CORRECTION: `haveFullPackage` (default true) distinguishes a
    // genuine Finish/Retry call (which always carries the full original
    // `pkg.workout`, so its actual content can be independently hashed and
    // compared against a receipt's retained preparedPackageHash) from a
    // lighter, identity-only Check-Status call (section 3: `pkg` there is
    // only {operationId, ownerUid, planRunId, occurrenceId, workoutId} --
    // this function never touches pkg.workout for anything BUT the hash
    // comparison, so it works unchanged either way, it simply skips that one
    // comparison and marks the result accordingly).
    async function finishReadAndClassify(tx, pkg, haveFullPackage) {
      if (haveFullPackage === undefined) haveFullPackage = true;
      var receiptPath = colPath(pkg.ownerUid, 'operations', pkg.operationId);
      var runPath = colPath(pkg.ownerUid, 'runs', pkg.planRunId);
      var occPath = colPath(pkg.ownerUid, 'occurrences', pkg.occurrenceId);
      var receiptSnap = await tx.get(receiptPath);
      var runSnap = await tx.get(runPath);
      var occSnap = await tx.get(occPath);

      if (!runSnap.exists || !occSnap.exists) {
        return { terminal: { outcome: 'requiredDocumentMissing', reason: !runSnap.exists ? 'runMissing' : 'occurrenceMissing' } };
      }
      // ROUND 5 CORRECTION (amendment Rounds 2+3): a Run document with a
      // mathematically-wrong activeSlotId is folded into the SAME
      // 'runMalformed' documentMalformed outcome this shared helper (used by
      // both fsPlanRunFinish and fsPlanRunCheckFinishStatus) already returns
      // for any other shape failure -- no new outcome/reason code.
      if (!M('planRunDocValid')(runSnap.data) || !M('planRunActiveSlotIdOk')(runSnap.data)) return { terminal: { outcome: 'documentMalformed', reason: 'runMalformed' } };
      if (!M('planRunOccurrenceDocValid')(occSnap.data)) return { terminal: { outcome: 'documentMalformed', reason: 'occurrenceMalformed' } };
      var runDoc = runSnap.data, occurrenceDoc = occSnap.data;
      if (runDoc.ownerUid !== pkg.ownerUid || runDoc.planRunId !== pkg.planRunId) return { terminal: { outcome: 'crossDocumentBindingMismatch', reason: 'runIdentity' } };
      if (!M('planRunOccurrenceIdentityOk')(occurrenceDoc, pkg.ownerUid, pkg.planRunId, pkg.occurrenceId)) return { terminal: { outcome: 'crossDocumentBindingMismatch', reason: 'occurrenceIdentity' } };
      // FOUNDATION SLICE RETROFIT (spec §3A.6.8) -- the shared cross-document
      // binding check (plan-run-model.js, first introduced for
      // fsPlanRunReadForDisplay) closes a real gap here: the prior inline
      // check below only ever compared planRunId, never
      // planTemplateId/headRevisionId/manifestId -- a corrupted or
      // substituted occurrence agreeing on planRunId alone could otherwise
      // pass. Reason literal renamed occurrenceRunMismatch ->
      // occurrenceRunBindingMismatch to match this shared helper's own
      // convention (mirrors the identical rename in
      // fsPlanRunMarkOccurrenceInProgress's own step 9.5 retrofit below).
      if (!M('planRunOccurrenceRunBindingOk')(occurrenceDoc, runDoc)) return { terminal: { outcome: 'crossDocumentBindingMismatch', reason: 'occurrenceRunBindingMismatch' } };

      var receiptFlag = null;
      if (receiptSnap.exists) {
        if (!M('planRunOperationDocValid')(receiptSnap.data)) return { terminal: { outcome: 'documentMalformed', reason: 'receiptMalformed' } };
        if (!M('planRunOperationIdentityOk')(receiptSnap.data, pkg.ownerUid, pkg.operationId, 'runFinish')) return { terminal: { outcome: 'crossDocumentBindingMismatch', reason: 'receiptIdentity' } };
        receiptFlag = {
          resultRefsWorkoutId: receiptSnap.data.resultRefs.workoutId,
          resultRefsOccurrenceId: receiptSnap.data.resultRefs.occurrenceId,
          resultRefsPlanRunId: receiptSnap.data.resultRefs.planRunId,
          preparedPackageHash: receiptSnap.data.preparedPackageHash,
          appliedRuleIds: receiptSnap.data.resultRefs.appliedRuleIds, needsManualReviewRuleIds: receiptSnap.data.resultRefs.needsManualReviewRuleIds,
          // OPTIONAL PROGRESSION STARTING VALUES spec Round 2 SS8.2: the two
          // new buckets, read out alongside the original two so branch (a)'s
          // receipt reconciliation (plan-run-model.js) can compare all four.
          establishedRuleIds: receiptSnap.data.resultRefs.establishedRuleIds, stillUnresolvedRuleIds: receiptSnap.data.resultRefs.stillUnresolvedRuleIds,
          // PARTIAL-WORKOUT CORRECTION ROUND 4 (finding 3) -- the fifth
          // bucket, read out identically to the other four so branch (a)'s
          // receipt reconciliation can compare all five (plan-run-model.js's
          // own planRunClassifyFinishOccurrence/reconstructResultRefs,
          // widened alongside this). Without this, a Retry for a Rule whose
          // ORIGINAL commit genuinely recorded notAttemptedRuleIds would
          // compare the stored receipt's notAttemptedRuleIds as always-empty
          // against the correctly-reconstructed actual bucket, and never
          // match -- a real, caught defect, not a hypothetical.
          notAttemptedRuleIds: receiptSnap.data.resultRefs.notAttemptedRuleIds,
          // RECOMMENDED REPLACEMENTS: optional; absent on every other receipt.
          replacedRuleIds: receiptSnap.data.resultRefs.replacedRuleIds || []
        };
      }

      // Step 4.
      var enabledRules = [];
      occurrenceDoc.assignments.forEach(function (a) { a.rules.forEach(function (r) { if (r.enabled) enabledRules.push({ ruleEntry: r, assignment: a }); }); });
      var expectedIds = enabledRules.map(function (x) { return x.ruleEntry.planRuleId; });

      // ROUND 2 CORRECTION (section 1): the enabled-Rule count used for the
      // budget check below is derived from the REAL, just-read, validated
      // occurrence document -- never from a caller-supplied count -- and is
      // checked BEFORE the per-Rule read loop that follows is ever issued,
      // so a corrupted/oversized occurrence document cannot cause unbounded
      // further reads (this budget check applies identically to a genuine
      // Finish attempt and to a Check-Status call, since both share this
      // exact code path -- there is no separate, bypassable "front door").
      var workoutBytesForBudget = haveFullPackage ? M('planRunEstimateDocBytes')(pkg.workout) : undefined;
      var budgetCheck = M('planRunCheckFinishBudget')(expectedIds.length, workoutBytesForBudget);
      if (!budgetCheck.ok) return { terminal: { outcome: 'budgetExceeded', reasons: budgetCheck.reasons } };

      // PROGRESSION SERIES FOUNDATION: a Rule whose Session entry carries a
      // series link is backed by that series' single Run-scoped state
      // document (planProgramRunSeriesState) instead of a per-Rule state. A
      // series has at most one member per Session, so this is still exactly
      // one state read per enabled Rule. The compatibility build never runs
      // carry-forward under different semantics: it refuses, writing nothing.
      var seriesIdByRuleId = {}, seriesPathByRuleId = {};
      for (var si0 = 0; si0 < enabledRules.length; si0++) {
        var sidLinked = M('planRunRuleEntrySeriesId')(enabledRules[si0].ruleEntry);
        if (sidLinked === null) continue;
        if (!M('planProgressionSeriesFeatureEnabled')()) {
          return { terminal: { outcome: 'invalidInput', reason: 'progressionSeriesRequiresFeatureBuild' } };
        }
        seriesIdByRuleId[enabledRules[si0].ruleEntry.planRuleId] = sidLinked;
        seriesPathByRuleId[enabledRules[si0].ruleEntry.planRuleId] = colPath(pkg.ownerUid, 'seriesState', M('planRunBuildSeriesStateId')(pkg.planRunId, sidLinked));
      }

      var stateRaw = {}, requestedRecRaw = {};
      for (var i = 0; i < expectedIds.length; i++) {
        var rid = expectedIds[i];
        var statePathForRead = Object.prototype.hasOwnProperty.call(seriesPathByRuleId, rid)
          ? seriesPathByRuleId[rid]
          : colPath(pkg.ownerUid, 'progressionState', M('planRunBuildRuleStateId')(pkg.planRunId, rid));
        var sSnap = await tx.get(statePathForRead);
        var rSnap = await tx.get(colPath(pkg.ownerUid, 'applications', M('planRunBuildApplicationId')(pkg.planRunId, rid, pkg.workoutId)));
        stateRaw[rid] = sSnap; requestedRecRaw[rid] = rSnap;
      }

      // Step 5.
      var matchingWorkoutRaw = null, differingWorkoutRaw = null, winningWorkoutId = null, winningRecRaw = null;
      if (occurrenceDoc.workoutId !== null && occurrenceDoc.workoutId === pkg.workoutId) {
        matchingWorkoutRaw = await tx.get(workoutPath(pkg.ownerUid, pkg.workoutId));
      } else if (occurrenceDoc.workoutId !== null) {
        winningWorkoutId = occurrenceDoc.workoutId;
        differingWorkoutRaw = await tx.get(workoutPath(pkg.ownerUid, winningWorkoutId));
        winningRecRaw = {};
        for (var j = 0; j < expectedIds.length; j++) {
          winningRecRaw[expectedIds[j]] = await tx.get(colPath(pkg.ownerUid, 'applications', M('planRunBuildApplicationId')(pkg.planRunId, expectedIds[j], winningWorkoutId)));
        }
      }

      // Step 6.
      var occurrenceInRemaining = runDoc.remainingOccurrenceIds.indexOf(pkg.occurrenceId) !== -1;
      var wouldBeLast = occurrenceInRemaining && runDoc.remainingOccurrenceIds.length === 1;
      // FOUNDATION SLICE ADDITION (spec §3A.6.9, generalized Rounds 6-8) --
      // slot-state corroboration for a Retry/Check-Status call reached
      // AFTER the occurrence has already been finished, in either
      // direction: the Run has gone terminal (needsTerminalSlotCorroboration)
      // or the Run is still active and this occurrence already completed
      // (needsActiveSlotCorroboration). Exhaustively proven mutually
      // exclusive with `wouldBeLast` and with each other (both require
      // disjoint values of occurrenceDoc.status/runDoc.status), so at most
      // one slot read fires per call regardless of which trigger applies.
      var needsTerminalSlotCorroboration = runDoc.status === 'complete';
      var needsActiveSlotCorroboration = occurrenceDoc.status === 'completed' && runDoc.status === 'active';
      var slotSnap = null, slotPath = null;
      if (wouldBeLast || needsTerminalSlotCorroboration || needsActiveSlotCorroboration) {
        slotPath = colPath(pkg.ownerUid, 'activeSlot', M('planRunBuildActiveSlotId')(pkg.ownerUid, runDoc.planTemplateId));
        slotSnap = await tx.get(slotPath);
      }

      // FOUNDATION SLICE ADDITION (spec §3A.6.10.3) -- Finish collision
      // protection's own precisely-scoped read: fires ONLY when the
      // occurrence is still genuinely unfinished and remains in the Run's
      // own remainingOccurrenceIds -- the only case branch (h) can be
      // reached from, and the only case this read's own result could ever
      // affect. Mutually exclusive with every slot-read trigger above
      // (this one requires occurrenceDoc.status in {pending, inProgress};
      // every slot trigger requires occurrenceDoc.status === 'completed'
      // or is gated on the Run's own terminal status), so this transaction
      // issues at most one of {slot read, collision read} per call, never
      // both.
      var occurrenceUnfinishedInRemaining = (occurrenceDoc.status === 'pending' || occurrenceDoc.status === 'inProgress') &&
        occurrenceDoc.workoutId === null && occurrenceInRemaining;
      var requestedWorkoutRaw = null;
      if (occurrenceUnfinishedInRemaining) {
        requestedWorkoutRaw = await tx.get(workoutPath(pkg.ownerUid, pkg.workoutId));
      }

      // Step 7. OPTIONAL PROGRESSION STARTING VALUES spec Round 4 SS3.2:
      // this structural-boundary check must now accept EITHER a legal v1 or
      // a legal v2 progression-state document for a given expected Rule
      // (the unedited v1 validator is never widened -- a version-dispatching
      // helper is used here instead, so a v1 Rule from a possibly-live
      // pre-this-feature Run and a v2 Rule from a Run started under this
      // feature can coexist on the same occurrence without either being
      // rejected).
      var stateFlags = {}, requestedFlags = {}, winningFlags = {};
      // Round 2 SS8.2/SS7 mechanics, implemented this round: a Rule whose
      // CURRENT state is schema-version-2 and still unresolved is "still
      // unresolved" evidence for Finish's own receipt-reconciliation (no
      // application record is ever written for it -- see the per-Rule loop
      // below) -- see plan-run-model.js's planRunClassifyFinishOccurrence
      // for the full reasoning on why "currently still unresolved" is sound,
      // sufficient evidence on its own.
      var perRuleStillUnresolved = {};
      expectedIds.forEach(function (rid) {
        if (Object.prototype.hasOwnProperty.call(seriesIdByRuleId, rid)) {
          stateFlags[rid] = classifyDocFlags(stateRaw[rid], M('planRunSeriesStateDocValid'), M('planRunSeriesStateIdentityOk'), [pkg.ownerUid, pkg.planRunId, seriesIdByRuleId[rid]]);
        } else {
          stateFlags[rid] = classifyDocFlags(stateRaw[rid], M('planRunProgressionStateDocValidAnyVersion'), M('planRunStateIdentityOk'), [pkg.ownerUid, pkg.planRunId, rid]);
        }
        requestedFlags[rid] = classifyDocFlags(requestedRecRaw[rid], M('planRunApplicationDocValid'), M('planRunApplicationIdentityOk'), [pkg.ownerUid, pkg.planRunId, rid, pkg.workoutId]);
        if (winningRecRaw) winningFlags[rid] = classifyDocFlags(winningRecRaw[rid], M('planRunApplicationDocValid'), M('planRunApplicationIdentityOk'), [pkg.ownerUid, pkg.planRunId, rid, winningWorkoutId]);
        var sd = stateRaw[rid] && stateRaw[rid].exists ? stateRaw[rid].data : null;
        // RECOMMENDED REPLACEMENTS: a Run-level replacement gives an
        // unresolved series a fresh value, so "still unresolved now" is no
        // longer the only evidence -- the replacement entry recorded at this
        // occurrence keeps the value the original segment ended this Finish
        // with (finalValue); amount null there means this Rule was still
        // unresolved (no record written) when the replacement was applied.
        var sRepl = (sd && Object.prototype.hasOwnProperty.call(seriesIdByRuleId, rid) && Array.isArray(sd.replacementHistory))
          ? M('planRunSeriesReplacementForOccurrence')(sd, pkg.occurrenceId, pkg.workoutId) : null;
        perRuleStillUnresolved[rid] = Object.prototype.hasOwnProperty.call(seriesIdByRuleId, rid)
          ? !!(sd && sd.currentValue && (sd.currentValue.amount === null || (sRepl && sRepl.finalValue && sRepl.finalValue.amount === null)))
          : !!(sd && sd.schemaVersion === 2 && sd.currentValue && sd.currentValue.amount === null);
      });
      var boundaryOk = M('planRunFinishStructuralBoundaryOk')({
        expectedRuleIds: expectedIds, stateDocs: stateFlags, requestedRecordDocs: requestedFlags,
        winningWorkoutId: winningWorkoutId, winningRecordDocs: winningRecRaw ? winningFlags : null
      });
      if (!boundaryOk) return { terminal: { outcome: 'integrityConflict', reason: 'perRuleStructuralBoundary' } };

      // RECOMMENDED REPLACEMENTS: for each series-linked Rule (all states are
      // now known valid), the exercise the series used for THIS Session --
      // the replacement in effect before this Session finished. Assignments
      // whose series was replaced get an entry in activeByAssignmentId (used
      // by the workout context check); replacements actually recorded at
      // this occurrence+workout are the evidence for receipt reconciliation.
      var activeByAssignmentId = {}, activeByRuleId = {}, actualReplacedRuleIds = [];
      enabledRules.forEach(function (er) {
        var rid2 = er.ruleEntry.planRuleId;
        if (!Object.prototype.hasOwnProperty.call(seriesIdByRuleId, rid2)) return;
        var sdoc = stateRaw[rid2].data;
        var act = M('planRunSeriesActiveExerciseForOccurrence')(sdoc, pkg.occurrenceId);
        activeByRuleId[rid2] = act;
        if (act !== er.assignment.exerciseId) activeByAssignmentId[er.assignment.planAssignmentId] = act;
        if (M('planRunSeriesReplacementForOccurrence')(sdoc, pkg.occurrenceId, pkg.workoutId)) actualReplacedRuleIds.push(rid2);
      });

      // Step 8. FOUNDATION SLICE CORRECTION (spec §3A.6.7) -- a document
      // sitting at the requested/winning workout path is only genuine
      // Finish-time evidence when it is a genuine, completed canonical
      // workout: the added `completionState === 'sessionCompleted'`
      // conjunct closes the gap where a structurally-valid `historyOnly`
      // document at that exact path would otherwise pass `contextMatches`
      // exactly as readily as a real committed workout.
      var matchingWorkoutFlag = matchingWorkoutRaw ? { exists: matchingWorkoutRaw.exists, contextMatches: matchingWorkoutRaw.exists && matchingWorkoutRaw.data.completionState === 'sessionCompleted' && M('planRunWorkoutContextMatchesOccurrence')(matchingWorkoutRaw.data, occurrenceDoc, activeByAssignmentId) } : null;
      var differingWorkoutFlag = differingWorkoutRaw ? { exists: differingWorkoutRaw.exists, contextMatches: differingWorkoutRaw.exists && differingWorkoutRaw.data.completionState === 'sessionCompleted' && M('planRunWorkoutContextMatchesOccurrence')(differingWorkoutRaw.data, occurrenceDoc, activeByAssignmentId) } : null;

      // FOUNDATION SLICE ADDITION (spec §3A.6.9) -- terminal (Run complete)
      // and non-final/active (Run still active, occurrence already
      // completed) slot-state corroboration, via the one shared
      // planRunClassifySlotState classifier. Each *Ok flag defaults true
      // when its own precondition does not apply, so passing both into the
      // pure decision function below is safe even when neither trigger
      // fired this call (the ordinary case for a genuine first Finish).
      var terminalSlotFlag = null;
      if (needsTerminalSlotCorroboration) {
        var slotValidNowT = slotSnap.exists && M('planRunSlotDocValid')(slotSnap.data);
        var slotIdentityOkNowT = slotValidNowT && M('planRunSlotIdentityOk')(slotSnap.data, pkg.ownerUid, runDoc.planTemplateId);
        terminalSlotFlag = M('planRunClassifySlotState')({
          slotExists: slotSnap.exists, slotValid: slotValidNowT, slotIdentityOk: slotIdentityOkNowT,
          slotActivePlanRunId: slotIdentityOkNowT ? slotSnap.data.activePlanRunId : undefined,
          thisRunId: pkg.planRunId, expectation: 'released'
        });
      }
      var terminalSlotOk = !needsTerminalSlotCorroboration || !!(terminalSlotFlag && terminalSlotFlag.result === 'confirmed');
      var activeSlotFlag = null;
      if (needsActiveSlotCorroboration) {
        var slotValidNowA = slotSnap.exists && M('planRunSlotDocValid')(slotSnap.data);
        var slotIdentityOkNowA = slotValidNowA && M('planRunSlotIdentityOk')(slotSnap.data, pkg.ownerUid, runDoc.planTemplateId);
        activeSlotFlag = M('planRunClassifySlotState')({
          slotExists: slotSnap.exists, slotValid: slotValidNowA, slotIdentityOk: slotIdentityOkNowA,
          slotActivePlanRunId: slotIdentityOkNowA ? slotSnap.data.activePlanRunId : undefined,
          thisRunId: pkg.planRunId, expectation: 'active'
        });
      }
      var activeSlotOk = !needsActiveSlotCorroboration || !!(activeSlotFlag && activeSlotFlag.result === 'confirmed');

      // FOUNDATION SLICE ADDITION (spec §3A.6.10.2/§3A.6.10.4, Round 8
      // Findings 1+2) -- Finish collision classification via the shared
      // discriminator, direct (never M(...)) call to
      // planRunNormalizedWorkoutHashesEqual for the one case (a genuine
      // sessionCompleted collision) where byte content actually decides
      // the outcome. `haveFullPackage` guards the comparison: a
      // Check-Finish-Status caller never carries `pkg.workout` at all, so
      // it can never legitimately claim the colliding document is
      // byte-identical to a package it does not hold -- it is
      // conservatively classified `differingCompleted` instead.
      var requestedWorkoutCollision = null;
      if (requestedWorkoutRaw) {
        if (!requestedWorkoutRaw.exists) {
          requestedWorkoutCollision = { exists: false };
        } else {
          var disc = M('planRunClassifyWorkoutDiscriminator')(requestedWorkoutRaw.data);
          if (disc.category === 'legacy' || disc.category === 'malformed') {
            requestedWorkoutCollision = { exists: true, category: disc.category };
          } else if (disc.category === 'historyOnly') {
            requestedWorkoutCollision = { exists: true, category: 'historyOnly' };
          } else { // disc.category === 'sessionCompleted'
            var identical = haveFullPackage && planRunNormalizedWorkoutHashesEqual(requestedWorkoutRaw.data, pkg.workout); // direct call -- Finding 1, §3A.10.6
            requestedWorkoutCollision = { exists: true, category: identical ? 'identicalButUncorroborated' : 'differingCompleted' };
          }
        }
      }

      var decision = M('planRunClassifyFinishOccurrence')({
        requestedWorkoutId: pkg.workoutId, occurrenceId: pkg.occurrenceId, planRunId: pkg.planRunId,
        occurrenceStatus: occurrenceDoc.status, occurrenceWorkoutId: occurrenceDoc.workoutId, occurrenceInRemaining: occurrenceInRemaining,
        runStatus: runDoc.status, runEndedAtSet: runDoc.endedAt !== null, expectedRuleIds: expectedIds, receipt: receiptFlag,
        matchingWorkout: matchingWorkoutFlag, differingWorkout: differingWorkoutFlag,
        perRuleAtRequested: requestedFlags, perRuleAtOccurrenceWorkoutId: winningRecRaw ? winningFlags : {},
        haveFullPackage: haveFullPackage, actualPackageHash: haveFullPackage ? packageHash(pkg) : null,
        terminalSlotOk: terminalSlotOk, terminalSlotReason: terminalSlotFlag ? terminalSlotFlag.reason : null,
        activeSlotOk: activeSlotOk, activeSlotReason: activeSlotFlag ? activeSlotFlag.reason : null,
        requestedWorkoutCollision: requestedWorkoutCollision,
        perRuleStillUnresolved: perRuleStillUnresolved,
        actualReplacedRuleIds: actualReplacedRuleIds
      });

      return {
        decision: decision, runDoc: runDoc, occurrenceDoc: occurrenceDoc, enabledRules: enabledRules, expectedIds: expectedIds,
        stateRaw: stateRaw, requestedRecRaw: requestedRecRaw, runPath: runPath, occPath: occPath, receiptPath: receiptPath,
        slotSnap: slotSnap, slotPath: slotPath, wouldBeLast: wouldBeLast,
        seriesIdByRuleId: seriesIdByRuleId, seriesPathByRuleId: seriesPathByRuleId,
        activeByAssignmentId: activeByAssignmentId, activeByRuleId: activeByRuleId
      };
    }

    function mapFinishDecisionToPublicOutcome(decision) {
      if (decision.outcome === 'alreadyCommitted') return { outcome: 'alreadyCommitted', packageHashVerified: !!decision.packageHashVerified, resultRefs: decision.resultRefs };
      if (decision.outcome === 'occurrenceSkipped') return { outcome: 'occurrenceSkipped' };
      if (decision.outcome === 'competingOperationCorroborated') return { outcome: 'competingOperationCorroborated', winningWorkoutId: decision.winningWorkoutId };
      if (decision.outcome === 'confirmedAbsent') return { outcome: 'confirmedAbsent' };
      return { outcome: 'integrityConflict', reason: decision.reason, branch: decision.branch };
    }

    async function fsPlanRunPreflightFinish(pkg, expectedRuleCount) { return M('planRunPreflightFinish')(pkg, expectedRuleCount); }

    async function fsPlanRunFinish(pkg) {
      disabledGate();
      // ROUND 2 CORRECTION (section 3): shape guard before any property
      // access.
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var v = M('planRunValidateFinishPackage')(pkg);
      if (!v.ok) return { outcome: 'invalidInput', reason: v.reason };
      // ROUND 2 CORRECTION (section 1): the one budget check derivable from
      // the request alone (the workout document's own real byte size) runs
      // BEFORE any transaction is opened -- the enabled-Rule-count-dependent
      // half of the budget cannot be known yet (it depends on the real,
      // persisted occurrence document) and is checked inside
      // finishReadAndClassify, immediately after that document is read and
      // validated, before any further read is issued.
      var preflightBytesCheck = M('planRunCheckFinishBudget')(0, M('planRunEstimateDocBytes')(pkg.workout));
      if (preflightBytesCheck.reasons.indexOf('workoutDocumentTooLarge') !== -1) {
        return { outcome: 'invalidInput', reason: 'workoutDocumentTooLarge' };
      }
      try {
        return await deps.transaction(async function (tx) {
          var r = await finishReadAndClassify(tx, pkg, true);
          if (r.terminal) return r.terminal;
          if (r.decision.outcome !== 'confirmedAbsent') return mapFinishDecisionToPublicOutcome(r.decision);

          var runDoc = r.runDoc, occurrenceDoc = r.occurrenceDoc;
          // Step 9.
          if (runDoc.status !== 'active') return { outcome: 'integrityConflict', reason: 'terminalRunWithUnfinishedOccurrence' };
          // FAILURE RECOMMENDATIONS: an accepted Repeat Prescription may have
          // moved a different prescription into this Session for one series.
          // Every check and the evaluation below use that EFFECTIVE copy; the
          // stored Session snapshot itself is never changed.
          var frSeriesDocs = {};
          Object.keys(r.seriesIdByRuleId).forEach(function (rid0) { frSeriesDocs[r.seriesIdByRuleId[rid0]] = r.stateRaw[rid0].data; });
          var effectiveOccurrenceDoc = M('planRunFailureEffectiveOccurrence')(occurrenceDoc, frSeriesDocs);
          var frEffAsgById = {};
          effectiveOccurrenceDoc.assignments.forEach(function (a0) { frEffAsgById[a0.planAssignmentId] = a0; });
          // The effective rule entry carries the retried prescription's own
          // evaluation (type, gateway index, increase, recommendation); its
          // identity (Rule, revision, series) is the destination's.
          r.enabledRules = r.enabledRules.map(function (er) {
            var effA = frEffAsgById[er.assignment.planAssignmentId];
            var effR = (effA.rules || []).filter(function (x) { return x.planRuleId === er.ruleEntry.planRuleId; })[0] || er.ruleEntry;
            return { ruleEntry: effR, assignment: effA };
          });
          var frEnabled = M('planRunFailureFeatureEnabled')();
          // A Session started by the build that asks for decisions can't be
          // finished by a build that can't record them (e.g. after a
          // rollback): refused before any write, instead of silently
          // applying increases automatically.
          if (!frEnabled && r.enabledRules.some(function (er) { return er.ruleEntry.successRequiresApproval === true || Object.prototype.hasOwnProperty.call(er.ruleEntry, 'failureRecommendation'); })) {
            return { outcome: 'invalidInput', reason: 'progressionDecisionsRequireFeatureBuild' };
          }
          var frNewDecisions = [];
          // RECOMMENDED REPLACEMENTS: a Run-level replacement is applied only
          // by the feature build, only to a series-linked Rule of THIS
          // Session, only to a different exercise than the one the series
          // uses now, and only when the workout really carries that
          // exercise for that Assignment. Anything else is refused here,
          // before any write.
          var replByRuleId = {};
          if (Object.prototype.hasOwnProperty.call(pkg, 'runReplacements')) {
            if (!M('planRecommendedReplacementsFeatureEnabled')()) return { outcome: 'invalidInput', reason: 'runReplacementRequiresFeatureBuild' };
            for (var rpi = 0; rpi < pkg.runReplacements.length; rpi++) {
              var rp = pkg.runReplacements[rpi];
              if (!Object.prototype.hasOwnProperty.call(r.seriesIdByRuleId, rp.planRuleId)) return { outcome: 'invalidInput', reason: 'runReplacementNotSeriesMember' };
              var rpAsg = r.enabledRules.filter(function (er) { return er.ruleEntry.planRuleId === rp.planRuleId; })[0].assignment;
              if (rp.toExerciseId === r.activeByRuleId[rp.planRuleId]) return { outcome: 'invalidInput', reason: 'runReplacementSameExercise' };
              var rpRow = pkg.workout.exercises.some(function (ex) { return ex.origin === 'substituted' && ex.planAssignmentId === rpAsg.planAssignmentId && ex.exerciseId === rp.toExerciseId; });
              if (!rpRow) return { outcome: 'invalidInput', reason: 'runReplacementRowMissing' };
              replByRuleId[rp.planRuleId] = rp;
            }
          }
          // Step 10.
          if (!M('planRunWorkoutContextMatchesOccurrence')(pkg.workout, effectiveOccurrenceDoc, r.activeByAssignmentId)) return { outcome: 'integrityConflict', reason: 'workoutContextMismatch' };
          // FOUNDATION SLICE ADDITION -- the amended shape's own
          // completionState discriminator now makes it structurally
          // possible for a caller to pass a `historyOnly`-flagged workout
          // (legitimate input to fsPlanRunSaveHistoryOnly, below) through
          // Finish instead. Rejected here, via the same integrity-failure
          // path used for a context mismatch immediately above -- without
          // this check, a `historyOnly` document would otherwise pass
          // every other Finish validation and illegitimately advance a
          // Run's own occurrence/progression state.
          if (pkg.workout.completionState !== 'sessionCompleted') return { outcome: 'integrityConflict', reason: 'workoutNotSessionCompleted' };

          // Step 11 -- pure computation only; nothing is written to `tx` yet.
          var now = deps.timestamp();
          var appliedIds = [], reviewedIds = [], establishedIds = [], stillUnresolvedIds = [], notAttemptedIds = [], stagedStateWrites = [], stagedRecordWrites = [];
          var replacedIds = [];
          // PROGRESSION SERIES FOUNDATION: series updates staged by this Finish.
          var stagedSeriesWrites = [];
          var seriesServerTs = deps.serverTimestamp ? deps.serverTimestamp() : now;
          for (var k = 0; k < r.enabledRules.length; k++) {
            var ruleEntry = r.enabledRules[k].ruleEntry, assignment = r.enabledRules[k].assignment;
            var rid = ruleEntry.planRuleId;
            var stateData = r.stateRaw[rid].data;
            if (Object.prototype.hasOwnProperty.call(r.seriesIdByRuleId, rid)) {
              // ---- Series-linked Rule. Same evaluator, same five outcome
              // buckets, same per-Rule application record as a per-Rule state;
              // only the value stream it reads and updates is the series'.
              var sDoc = stateData;
              if (sDoc.appliedOccurrenceIds.indexOf(pkg.occurrenceId) !== -1) {
                // The series already recorded this Session while the Session
                // itself is still unfinished -- never apply twice.
                return { outcome: 'integrityConflict', reason: 'seriesAlreadyAppliedForOccurrence' };
              }
              var sReview = null;
              if (!M('planRunSeriesMemberMatches')(sDoc, occurrenceDoc, assignment, ruleEntry)) {
                sReview = 'assignmentIdentityMismatch';
              } else if (sDoc.memberRuleRevisionIds[occurrenceDoc.occurrenceId] !== ruleEntry.ruleRevisionId) {
                sReview = 'ruleChangedSinceState';
              } else if (sDoc.valueKind !== M('planRunValueKindForAdjustment')(ruleEntry.adjustmentType) || sDoc.currentValue.kind !== sDoc.valueKind) {
                sReview = 'adjustmentTypeChanged';
              }
              var sUnresolved = !sReview && sDoc.currentValue.amount === null;
              var sDecision = null, sEstAmount = null, sEstUnit = null;
              // FIRST-WORKOUT EVALUATION (spec 3.3 section 2): in an Approval Run an
              // unset Working Load is EVALUATED like any other; the basis (section 2.1)
              // becomes the value only when it is unambiguous. A Run replacement keeps
              // its existing behaviour.
              var sApprovalUnset = sUnresolved && frEnabled && ruleEntry.successRequiresApproval === true
                && sDoc.valueKind === 'workingLoad' && !Object.prototype.hasOwnProperty.call(replByRuleId, rid);
              var sBasis = null;
              if (sApprovalUnset) {
                // The governing (effective) prescription -- the one the evaluator uses.
                var uGov = M('planRunGoverningRuleAndAssignment')(effectiveOccurrenceDoc, assignment.planAssignmentId, rid) || { ruleEntry: ruleEntry, assignment: assignment };
                sBasis = M('planRunWorkingLoadBasis')(uGov.ruleEntry, uGov.assignment, pkg.workout, { evaluatedExerciseId: r.activeByRuleId[rid],
                  tracking: M('planRunExerciseTrackingOf')(deps.exerciseTracking, r.activeByRuleId[rid] || assignment.exerciseId) }).basis;
                var uTriple = M('planRunBuildProgressionTriple')(ruleEntry, assignment, effectiveOccurrenceDoc, pkg.workout, pkg.workoutId, r.activeByRuleId[rid], true);
                var uValidation = M('planValidateProgressionEvaluationInput')(uTriple.rule, uTriple.evidence, uTriple.basis);
                if (!uValidation.ok) { sReview = 'notEvaluable'; }
                else {
                  var uEval = M('planEvaluateCanonicalProgression')(uTriple.rule, sBasis || { kind: 'workingLoad', amount: 0, unit: M('planRunWorkoutRecordedUnit')(pkg.workout) || 'lb' }, uTriple.evidence, uTriple.basis);
                  if (uEval.decision === 'notEvaluable') sReview = 'notEvaluable'; else sDecision = uEval;
                }
              }
              if (!sReview && !sUnresolved) {
                var sTriple = M('planRunBuildProgressionTriple')(ruleEntry, assignment, effectiveOccurrenceDoc, pkg.workout, pkg.workoutId, r.activeByRuleId[rid], true);
                var sValidation = M('planValidateProgressionEvaluationInput')(sTriple.rule, sTriple.evidence, sTriple.basis);
                if (!sValidation.ok) { sReview = 'notEvaluable'; }
                else {
                  var sEval = M('planEvaluateCanonicalProgression')(sTriple.rule, sDoc.currentValue, sTriple.evidence, sTriple.basis);
                  if (sEval.decision === 'notEvaluable') sReview = 'notEvaluable'; else sDecision = sEval;
                }
              } else if (!sReview && sUnresolved && sDoc.valueKind === 'workingLoad') {
                var sSel = M('planRunSelectQualifyingWorkingLoadWeight')(pkg.workout, assignment);
                if (sSel.qualifies) {
                  sEstAmount = sSel.amount;
                  // STAGE 4a: the workout's recorded unit when it has one (see the
                  // per-Rule path below); otherwise the account unit, as before.
                  sEstUnit = (pkg.workout && (pkg.workout.unit === 'lb' || pkg.workout.unit === 'kg')) ? pkg.workout.unit
                    : (deps.resolveDefaultWeightUnit ? deps.resolveDefaultWeightUnit() : 'lb');
                }
              }
              var sRecPath = colPath(pkg.ownerUid, 'applications', M('planRunBuildApplicationId')(pkg.planRunId, rid, pkg.workoutId));
              // Bookkeeping every member Finish records, binding this update
              // to this exact occurrence, workout and operation (receipt).
              var sPatch = {
                appliedOccurrenceIds: sDoc.appliedOccurrenceIds.concat([pkg.occurrenceId]),
                lastProcessedOccurrenceId: pkg.occurrenceId, lastProcessedWorkoutId: pkg.workoutId,
                lastOperationId: pkg.operationId, lastEvaluatedAt: now
              };
              // The established basis (first-workout evaluation), whatever the outcome.
              var sBasisPatch = function () {
                if (!sApprovalUnset || !sBasis) return;
                sPatch.currentValue = sBasis; sPatch.isCurrentValueUnresolved = false; sPatch.initializationSource = 'establishedFromLoggedPerformance';
              };
              if (sReview) {
                sPatch.status = 'needsManualReview'; sPatch.needsManualReviewReason = sReview;
                sBasisPatch();
                stagedRecordWrites.push({ path: sRecPath, data: { ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, planRuleId: rid, workoutId: pkg.workoutId, outcome: 'reviewed', decision: null, reviewReason: sReview, recordedAt: now } });
                reviewedIds.push(rid);
              } else if ((!sUnresolved || sApprovalUnset) && sDecision.decision === 'notAttempted') {
                sBasisPatch();
                // Neutral: value AND review status unchanged.
                stagedRecordWrites.push({ path: sRecPath, data: { ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, planRuleId: rid, workoutId: pkg.workoutId, outcome: 'notAttempted', decision: null, reviewReason: null, recordedAt: now } });
                notAttemptedIds.push(rid);
              } else if (!sUnresolved || sApprovalUnset) {
                // SUCCESS APPROVAL: a pass in a Run that asks for approval
                // records the evaluation but leaves the approved value as
                // it is; the increase becomes a pending proposal below.
                var sNeedsApproval = frEnabled && ruleEntry.successRequiresApproval === true && sDecision.decision === 'passed';
                if (sApprovalUnset) sBasisPatch();
                else if (!sNeedsApproval) sPatch.currentValue = sDecision.nextValue;
                sPatch.status = 'active'; sPatch.needsManualReviewReason = null;
                stagedRecordWrites.push({ path: sRecPath, data: { ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, planRuleId: rid, workoutId: pkg.workoutId, outcome: 'applied', decision: sDecision.decision, reviewReason: null, recordedAt: now } });
                appliedIds.push(rid);
              } else if (sEstAmount !== null) {
                sPatch.currentValue = { kind: 'workingLoad', amount: sEstAmount, unit: sEstUnit };
                sPatch.isCurrentValueUnresolved = false; sPatch.initializationSource = 'establishedFromLoggedPerformance';
                sPatch.status = 'active'; sPatch.needsManualReviewReason = null;
                stagedRecordWrites.push({ path: sRecPath, data: { ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, planRuleId: rid, workoutId: pkg.workoutId, outcome: 'established', decision: null, reviewReason: null, recordedAt: now } });
                establishedIds.push(rid);
              } else {
                stillUnresolvedIds.push(rid);
              }
              // RECOMMENDED REPLACEMENTS: apply the person's confirmed
              // Run-level replacement in this SAME update. The original
              // segment's outcome above is recorded first (finalValue); then
              // the series switches to the new exercise at the fresh value
              // the person typed. Never applied over a review case.
              if (Object.prototype.hasOwnProperty.call(replByRuleId, rid)) {
                if (sReview) return { outcome: 'invalidInput', reason: 'runReplacementBlockedByReview' };
                var rpE = replByRuleId[rid];
                var priorHist = Array.isArray(sDoc.replacementHistory) ? sDoc.replacementHistory : [];
                var startingValue = { kind: sDoc.valueKind, amount: rpE.amount, unit: rpE.unit };
                sPatch.replacementHistory = priorHist.concat([{
                  sequence: priorHist.length + 1, occurrenceId: pkg.occurrenceId, workoutId: pkg.workoutId, operationId: pkg.operationId,
                  planRuleId: rid, fromExerciseId: r.activeByRuleId[rid], toExerciseId: rpE.toExerciseId,
                  previousValue: sDoc.currentValue,
                  finalValue: Object.prototype.hasOwnProperty.call(sPatch, 'currentValue') ? sPatch.currentValue : sDoc.currentValue,
                  startingValue: startingValue
                }]);
                sPatch.activeExerciseId = rpE.toExerciseId;
                sPatch.currentValue = startingValue;
                sPatch.isCurrentValueUnresolved = false;
                sPatch.initializationSource = M('PLAN_RUN_SERIES_REPLACEMENT_SOURCE');
                sPatch.status = 'active'; sPatch.needsManualReviewReason = null;
                replacedIds.push(rid);
              }
              // FAILURE RECOMMENDATIONS (series):
              //  - this member Session ran, so any temporary adjustment is
              //    used up now (whatever the evaluation outcome);
              //  - a decision still undecided is closed as superseded (a
              //    later member already ran without it);
              //  - an evaluated miss with a frozen recommendation records a
              //    new PENDING decision for the lifter.
              var frDecisions = Array.isArray(sDoc.progressionDecisions) ? sDoc.progressionDecisions.map(function (d) { return Object.assign({}, d); }) : null;
              // Decision times live in a map so they can carry the server's
              // own time (marked here; set to the server time at write).
              var frTimes = sDoc.decisionTimes ? Object.assign({}, sDoc.decisionTimes) : null;
              var frServerMarks = [];
              var frTouched = false;
              if (Array.isArray(sDoc.temporaryAdjustments) && sDoc.temporaryAdjustments.length) {
                var usedIds = sDoc.temporaryAdjustments.map(function (a) { return a.decisionId; });
                sPatch.temporaryAdjustments = [];
                (frDecisions || []).forEach(function (d) {
                  if (usedIds.indexOf(d.decisionId) !== -1 && d.effects) { d.effects = Object.assign({}, d.effects, { consumedByOccurrenceId: pkg.occurrenceId, consumedByWorkoutId: pkg.workoutId }); frTouched = true; }
                });
              }
              // DEFERRED APPROVAL (follow-up 1, revision 1). A Session started
              // with its proposed INCREASE deferred ("Not now") ran on the
              // approved, unchanged value:
              //  - it PASSES (or is not evaluated): the waiting proposal is
              //    kept exactly as it is and no second decision is added, so
              //    the same proposal is offered before the next Session;
              //  - it MISSES: the miss supersedes the waiting increase (kept
              //    in history as 'superseded') and the normal miss
              //    recommendation is recorded as the new pending decision.
              // A waiting MISS decision is closed as superseded, as before.
              // (The Rules allow both: a Finish may leave the newest entry
              // unchanged and add nothing, or supersede it and add one.)
              var frPendingIncreaseOnly = (frDecisions || []).some(function (d) { return d.status === 'pending' && d.kind === 'success'; }) &&
                (frDecisions || []).every(function (d) { return d.status !== 'pending' || d.kind === 'success'; });
              // A decision is recorded only for the exercise the series kept:
              // when this same Finish switches the series to a replacement
              // exercise, its fresh starting value stands and no proposal
              // or recommendation is attached to the old exercise's result.
              var frKind = null;
              // The value a new decision is based on: the approved value or -- for a
              // first-workout evaluation -- the basis just established.
              var sDecisionBase = sApprovalUnset ? sBasis : sDoc.currentValue;
              if (frEnabled && !sReview && (!sUnresolved || (sApprovalUnset && sBasis)) && sDecision && !Object.prototype.hasOwnProperty.call(replByRuleId, rid)) {
                if (sDecision.decision === 'failed' && Object.prototype.hasOwnProperty.call(ruleEntry, 'failureRecommendation')) frKind = 'failure';
                else if (sDecision.decision === 'passed' && ruleEntry.successRequiresApproval === true && sDecision.nextValue.amount !== sDecisionBase.amount) frKind = 'success';
              }
              if (frKind && !sDoc.memberPrescriptions) frKind = null;
              var frKeepPendingSuccess = frPendingIncreaseOnly && frKind !== 'failure';
              (frDecisions || []).forEach(function (d) {
                if (d.status !== 'pending') return;
                if (frKeepPendingSuccess) return;
                var byMiss = d.kind === 'success' && frKind === 'failure';
                d.status = 'superseded';
                d.effects = { kind: 'none', note: byMiss ? 'A later Session of this series was missed before this was decided, so the increase was not applied; the miss decision replaces it.' : (d.kind === 'success' ? 'A later Session of this series was finished before this was decided, so the increase was not applied.' : 'A later Session of this series was finished before this was decided, so it no longer applies.') };
                frTimes[d.decisionId] = { recordedAt: frTimes[d.decisionId].recordedAt, decidedAt: now };
                frServerMarks.push({ id: d.decisionId, field: 'decidedAt' });
                frTouched = true;
              });
              if (frKeepPendingSuccess) frKind = null;   // the waiting proposal stands (see above)
              if (frKind) {
                var frList = frDecisions || [];
                var frEff = M('planRunFailureEffectivePrescription')(sDoc, occurrenceDoc, r.seriesIdByRuleId[rid]);
                var frEntry = M('planRunFailureBuildPendingEntry')({
                  kind: frKind,
                  sequence: frList.length + 1, occurrenceId: pkg.occurrenceId, workoutId: pkg.workoutId, finishOperationId: pkg.operationId,
                  occurrenceIndex: sDoc.memberOccurrenceIds.indexOf(pkg.occurrenceId),
                  planRuleId: rid, planAssignmentId: assignment.planAssignmentId,
                  sourceOccurrenceId: frEff.sourceOccurrenceId, orderedSets: frEff.orderedSets, evaluation: frEff.evaluation,
                  value: sDecisionBase,
                  adjustmentsInEffect: (sDoc.temporaryAdjustments || []).concat(sDoc.loadAdjustments || []),
                  recommendation: frKind === 'failure' ? frEff.evaluation.failureRecommendation : null,
                  // The increase the governing (possibly retried) prescription
                  // earns -- it travels with its sets.
                  increase: frKind === 'success' ? M('planRunFailureEvaluationIncrease')(frEff.evaluation, sDoc.valueKind) : null,
                  proposedValue: frKind === 'success' ? sDecision.nextValue : null,
                  remainingOccurrenceIds: M('planRunFailureLaterMembers')(sDoc, pkg.occurrenceId),
                  now: now
                });
                frDecisions = frList.concat([frEntry]);
                frTimes = Object.assign(frTimes || {}, {});
                frTimes[frEntry.decisionId] = { recordedAt: now, decidedAt: null };
                frServerMarks.push({ id: frEntry.decisionId, field: 'recordedAt' });
                frTouched = true;
                frNewDecisions.push({ stateKind: 'series', key: r.seriesIdByRuleId[rid], planRuleId: rid, decisionId: frEntry.decisionId, kind: frKind });
              }
              if (frTouched) { sPatch.progressionDecisions = frDecisions; sPatch.decisionTimes = frTimes; }
              stagedSeriesWrites.push({ path: r.seriesPathByRuleId[rid], ruleId: rid, patch: sPatch, serverMarks: frServerMarks });
              continue;
            }
            var reviewReason = null;
            if (stateData.planAssignmentId !== assignment.planAssignmentId || stateData.planTemplateId !== occurrenceDoc.planTemplateId || stateData.exerciseId !== assignment.exerciseId) {
              reviewReason = 'assignmentIdentityMismatch';
            } else if (stateData.ruleRevisionId !== ruleEntry.ruleRevisionId) {
              reviewReason = 'ruleChangedSinceState';
            } else if (stateData.currentValue.kind !== (ruleEntry.adjustmentType === 'addLoad' ? 'workingLoad' : 'trainingMax')) {
              reviewReason = 'adjustmentTypeChanged';
            }
            // OPTIONAL PROGRESSION STARTING VALUES spec Round 3 SS8 (the
            // explicit Finish validator-chain writeup), implemented this
            // round. The identity/revision/kind review checks above are
            // UNCHANGED and run first for every Rule regardless of schema
            // version or resolution state -- they are about whether the
            // stored state document still genuinely corresponds to the Rule
            // entry being evaluated right now, which matters identically for
            // a resolved or an unresolved value. Only once those pass does
            // this Rule's CURRENT resolution state decide what happens next:
            // resolved (either schema version) -> the existing evaluator
            // path, byte-for-byte unchanged; unresolved workingLoad -> an
            // establishment attempt against this Finish's own workout
            // evidence; unresolved trainingMax -> the evaluator is NEVER
            // called, unconditionally (spec SS8 item 3 -- this is the one
            // case the guard below exists specifically to prevent from ever
            // reaching `planEvaluateCanonicalProgression`, whose own body
            // does `currentValue.amount + amount` with no null-guard).
            var evaluatedDecision = null;
            var isUnresolved = !reviewReason && stateData.currentValue.amount === null;
            var establishedAmount = null, establishedUnit = null;
            // FIRST-WORKOUT EVALUATION (spec 3.3 section 2): in an Approval Run an
            // unset Working Load is evaluated; the unambiguous basis is established,
            // the evaluation recorded, and any configured recommendation offered as a
            // PENDING decision against that basis. Ambiguous or missing basis: the
            // value stays unset (R1 Branch U) and the evaluation is still recorded.
            var approvalUnset = isUnresolved && frEnabled && ruleEntry.successRequiresApproval === true && stateData.currentValue.kind === 'workingLoad';
            if (approvalUnset) {
              var aBasis = M('planRunWorkingLoadBasis')(ruleEntry, assignment, pkg.workout,
                { tracking: M('planRunExerciseTrackingOf')(deps.exerciseTracking, assignment.exerciseId) }).basis;
              var aTriple = M('planRunBuildProgressionTriple')(ruleEntry, assignment, effectiveOccurrenceDoc, pkg.workout, pkg.workoutId);
              var aValidation = M('planValidateProgressionEvaluationInput')(aTriple.rule, aTriple.evidence, aTriple.basis);
              var aDecision = null, aReview = null;
              if (!aValidation.ok) aReview = 'notEvaluable';
              else {
                aDecision = M('planEvaluateCanonicalProgression')(aTriple.rule, aBasis || { kind: 'workingLoad', amount: 0, unit: M('planRunWorkoutRecordedUnit')(pkg.workout) || 'lb' }, aTriple.evidence, aTriple.basis);
                if (aDecision.decision === 'notEvaluable') { aReview = 'notEvaluable'; aDecision = null; }
              }
              var aStatePath = colPath(pkg.ownerUid, 'progressionState', M('planRunBuildRuleStateId')(pkg.planRunId, rid));
              var aRecPath = colPath(pkg.ownerUid, 'applications', M('planRunBuildApplicationId')(pkg.planRunId, rid, pkg.workoutId));
              var aData = { status: aReview ? 'needsManualReview' : 'active', needsManualReviewReason: aReview, lastProcessedWorkoutId: pkg.workoutId, lastEvaluatedAt: now, updatedAt: now };
              if (aBasis) { aData.currentValue = aBasis; aData.isCurrentValueUnresolved = false; aData.initializationSource = 'establishedFromLoggedPerformance'; }
              var aOutcome = aReview ? 'reviewed' : (aDecision.decision === 'notAttempted' ? 'notAttempted' : 'applied');
              if (aOutcome === 'applied' && aBasis && stateData.prescription) {
                var aKind = null;
                if (aDecision.decision === 'failed' && Object.prototype.hasOwnProperty.call(ruleEntry, 'failureRecommendation')) aKind = 'failure';
                else if (aDecision.decision === 'passed' && aDecision.nextValue.amount !== aBasis.amount) aKind = 'success';
                if (aKind) {
                  var aPrior = Array.isArray(stateData.progressionDecisions) ? stateData.progressionDecisions : [];
                  var aEntry = M('planRunFailureBuildPendingEntry')({
                    kind: aKind, sequence: aPrior.length + 1, occurrenceId: pkg.occurrenceId, workoutId: pkg.workoutId, finishOperationId: pkg.operationId,
                    occurrenceIndex: null, planRuleId: rid, planAssignmentId: assignment.planAssignmentId,
                    sourceOccurrenceId: pkg.occurrenceId, orderedSets: stateData.prescription.orderedSets, evaluation: stateData.prescription.evaluation,
                    value: aBasis, adjustmentsInEffect: [],
                    recommendation: aKind === 'failure' ? ruleEntry.failureRecommendation : null,
                    increase: aKind === 'success' ? M('planRunFailureEvaluationIncrease')(stateData.prescription.evaluation, 'workingLoad') : null,
                    proposedValue: aKind === 'success' ? aDecision.nextValue : null,
                    remainingOccurrenceIds: [], now: now
                  });
                  var aTimes = Object.assign({}, stateData.decisionTimes || {});
                  aTimes[aEntry.decisionId] = { recordedAt: now, decidedAt: null };
                  aData.progressionDecisions = aPrior.concat([aEntry]); aData.decisionTimes = aTimes;
                  aData.__serverMarks = [{ id: aEntry.decisionId, field: 'recordedAt' }];
                  frNewDecisions.push({ stateKind: 'rule', key: rid, planRuleId: rid, decisionId: aEntry.decisionId, kind: aKind });
                }
              }
              stagedStateWrites.push({ path: aStatePath, ruleId: rid, data: aData });
              stagedRecordWrites.push({ path: aRecPath, data: { ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, planRuleId: rid, workoutId: pkg.workoutId, outcome: aOutcome,
                decision: aOutcome === 'applied' ? aDecision.decision : null, reviewReason: aReview, recordedAt: now } });
              (aOutcome === 'reviewed' ? reviewedIds : aOutcome === 'notAttempted' ? notAttemptedIds : appliedIds).push(rid);
              continue;
            }
            if (!reviewReason && !isUnresolved) {
              var triple = M('planRunBuildProgressionTriple')(ruleEntry, assignment, effectiveOccurrenceDoc, pkg.workout, pkg.workoutId);
              var validation = M('planValidateProgressionEvaluationInput')(triple.rule, triple.evidence, triple.basis);
              if (!validation.ok) { reviewReason = 'notEvaluable'; }
              else {
                var evaluated = M('planEvaluateCanonicalProgression')(triple.rule, stateData.currentValue, triple.evidence, triple.basis);
                if (evaluated.decision === 'notEvaluable') reviewReason = 'notEvaluable'; else evaluatedDecision = evaluated;
              }
            } else if (!reviewReason && isUnresolved && stateData.currentValue.kind === 'workingLoad') {
              // Spec Round 3 SS4.3: automatic establishment is attempted
              // against THIS Finish's own workout, for THIS Rule's own
              // assignment only -- never guessed when identity is ambiguous
              // (zero or two-or-more matching exercises[] entries both mean
              // "not qualifying", exactly alike, per
              // planRunSelectQualifyingWorkingLoadWeight).
              var sel = M('planRunSelectQualifyingWorkingLoadWeight')(pkg.workout, assignment);
              if (sel.qualifies) {
                establishedAmount = sel.amount;
                // JUDGMENT CALL (disclosed in the implementation report): a
                // Rule left fully blank at Start (spec's own paired-null
                // shape) has no stored unit of its own to establish FROM --
                // no "Run-wide governing unit" field exists anywhere in the
                // real, traced schema (confirmed by direct search across
                // plan-run-model.js's own field-key lists; the Run document
                // itself, PLAN_RUN_KEYS, carries no unit field at all). This
                // reuses the app's own PRE-EXISTING global weight-unit
                // preference (`appDb.unit`, already the real, accepted
                // default source for every other load-increment default in
                // this codebase -- app-core.js's own `appDb.unit === 'kg' ?
                // ... : ...` idiom, unedited, reused via `deps.resolveDefaultWeightUnit()`)
                // rather than inventing a new source or leaving the
                // established value unit-less.
                // STAGE 4a: a workout that RECORDED its unit (Draft 7 §3.4)
                // established its number in that unit -- the account
                // preference may have changed since, so it is not used then.
                establishedUnit = (pkg.workout && (pkg.workout.unit === 'lb' || pkg.workout.unit === 'kg')) ? pkg.workout.unit
                  : (deps.resolveDefaultWeightUnit ? deps.resolveDefaultWeightUnit() : 'lb');
              }
              // else: no qualifying evidence this Finish -- stays unresolved,
              // zero writes (spec Round 2 SS4.5).
            }
            // kind === 'trainingMax' && isUnresolved: nothing to compute --
            // falls through to the stillUnresolved bucket below, zero writes.

            var statePath = colPath(pkg.ownerUid, 'progressionState', M('planRunBuildRuleStateId')(pkg.planRunId, rid));
            var recPath = colPath(pkg.ownerUid, 'applications', M('planRunBuildApplicationId')(pkg.planRunId, rid, pkg.workoutId));
            if (reviewReason) {
              stagedStateWrites.push({ path: statePath, ruleId: rid, data: { status: 'needsManualReview', needsManualReviewReason: reviewReason, lastProcessedWorkoutId: pkg.workoutId, lastEvaluatedAt: now, updatedAt: now } });
              stagedRecordWrites.push({ path: recPath, data: { ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, planRuleId: rid, workoutId: pkg.workoutId, outcome: 'reviewed', decision: null, reviewReason: reviewReason, recordedAt: now } });
              reviewedIds.push(rid);
            } else if (!isUnresolved && evaluatedDecision.decision === 'notAttempted') {
              // PARTIAL-WORKOUT CORRECTION ROUND 4 (finding 3) -- a genuinely
              // neutral result (no attempt recorded for this Rule's basis
              // this Finish): the progressionState document itself writes
              // through the EXACT SAME "active, needsManualReviewReason
              // null, currentValue unchanged" shape the ordinary
              // resolved-and-evaluated write already uses (nextValue is
              // currentValue verbatim for 'notAttempted' -- see
              // planEvaluateCanonicalProgression) -- no new status value,
              // no rules change needed for this document. The DISTINCTION
              // from an ordinary applied/failed result is carried entirely
              // by the per-workout application record's own new
              // 'notAttempted' outcome (decision:null, reviewReason:null --
              // plan-run-model.js's planRunApplicationDocValid, widened by
              // this same correction) and by this receipt's own new
              // notAttemptedRuleIds bucket below -- never by
              // 'needsManualReview'/'failed', per the owner's explicit
              // instruction not to force this into an existing category
              // with a different meaning.
              stagedStateWrites.push({ path: statePath, ruleId: rid, data: { currentValue: evaluatedDecision.nextValue, status: 'active', needsManualReviewReason: null, lastProcessedWorkoutId: pkg.workoutId, lastEvaluatedAt: now, updatedAt: now } });
              stagedRecordWrites.push({ path: recPath, data: { ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, planRuleId: rid, workoutId: pkg.workoutId, outcome: 'notAttempted', decision: null, reviewReason: null, recordedAt: now } });
              notAttemptedIds.push(rid);
            } else if (!isUnresolved) {
              // FAILURE RECOMMENDATIONS (standalone Rule): an evaluated miss
              // with a frozen recommendation records a pending decision on
              // the Rule's own state. Its scope is this one Session, so the
              // decision screen explains there is no later Session for it.
              var frRuleData = null;
              var rKind = null;
              if (frEnabled && evaluatedDecision.decision === 'failed' && Object.prototype.hasOwnProperty.call(ruleEntry, 'failureRecommendation')) rKind = 'failure';
              else if (frEnabled && evaluatedDecision.decision === 'passed' && ruleEntry.successRequiresApproval === true && evaluatedDecision.nextValue.amount !== stateData.currentValue.amount) rKind = 'success';
              if (rKind && !stateData.prescription) rKind = null;
              if (rKind) {
                var frPrior = Array.isArray(stateData.progressionDecisions) ? stateData.progressionDecisions : [];
                var frRuleEntry = M('planRunFailureBuildPendingEntry')({
                  kind: rKind,
                  sequence: frPrior.length + 1, occurrenceId: pkg.occurrenceId, workoutId: pkg.workoutId, finishOperationId: pkg.operationId,
                  occurrenceIndex: null,
                  planRuleId: rid, planAssignmentId: assignment.planAssignmentId,
                  // The Rule's own prescription as frozen at Start.
                  sourceOccurrenceId: pkg.occurrenceId, orderedSets: stateData.prescription.orderedSets, evaluation: stateData.prescription.evaluation,
                  value: stateData.currentValue, adjustmentsInEffect: [],
                  recommendation: rKind === 'failure' ? ruleEntry.failureRecommendation : null,
                  increase: rKind === 'success' ? M('planRunFailureEvaluationIncrease')(stateData.prescription.evaluation, stateData.currentValue.kind) : null,
                  proposedValue: rKind === 'success' ? evaluatedDecision.nextValue : null,
                  remainingOccurrenceIds: [], now: now
                });
                var frRuleTimes = Object.assign({}, stateData.decisionTimes || {});
                frRuleTimes[frRuleEntry.decisionId] = { recordedAt: now, decidedAt: null };
                frRuleData = { progressionDecisions: frPrior.concat([frRuleEntry]), decisionTimes: frRuleTimes };
                frRuleData.__serverMarks = [{ id: frRuleEntry.decisionId, field: 'recordedAt' }];
                frNewDecisions.push({ stateKind: 'rule', key: rid, planRuleId: rid, decisionId: frRuleEntry.decisionId, kind: rKind });
              }
              // SUCCESS APPROVAL: the approved value stays until accepted.
              var rKeepValue = frEnabled && ruleEntry.successRequiresApproval === true && evaluatedDecision.decision === 'passed';
              stagedStateWrites.push({ path: statePath, ruleId: rid, data: Object.assign({ currentValue: rKeepValue ? stateData.currentValue : evaluatedDecision.nextValue, status: 'active', needsManualReviewReason: null, lastProcessedWorkoutId: pkg.workoutId, lastEvaluatedAt: now, updatedAt: now }, frRuleData || {}) });
              stagedRecordWrites.push({ path: recPath, data: { ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, planRuleId: rid, workoutId: pkg.workoutId, outcome: 'applied', decision: evaluatedDecision.decision, reviewReason: null, recordedAt: now } });
              appliedIds.push(rid);
            } else if (establishedAmount !== null) {
              // Spec Round 2 SS4.5: establishment and evaluation are
              // different operations -- the evaluator is never called for
              // this Rule in this same Finish; `initializationSource`
              // becomes 'establishedFromLoggedPerformance';
              // `isCurrentValueUnresolved` flips to false in the SAME write
              // that resolves `currentValue` (kept consistent, never a
              // separate write); `lastEstablishOperationId` is NOT touched
              // here (left at its existing `null` -- it is reserved
              // exclusively for the explicit training-max establishment
              // operation, below, and this Rule remains eligible for that
              // field's own one-shot semantics even after this automatic
              // establishment, consistent with it being a workingLoad-only
              // path that trainingMax's own field never needs to interact
              // with).
              stagedStateWrites.push({
                path: statePath, ruleId: rid, data: {
                  currentValue: { kind: 'workingLoad', amount: establishedAmount, unit: establishedUnit },
                  status: 'active', needsManualReviewReason: null, initializationSource: 'establishedFromLoggedPerformance',
                  isCurrentValueUnresolved: false, lastProcessedWorkoutId: pkg.workoutId, lastEvaluatedAt: now, updatedAt: now
                }
              });
              stagedRecordWrites.push({ path: recPath, data: { ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, planRuleId: rid, workoutId: pkg.workoutId, outcome: 'established', decision: null, reviewReason: null, recordedAt: now } });
              establishedIds.push(rid);
            } else {
              // Spec Round 2 SS4.5/SS7: no qualifying evidence (workingLoad)
              // or always (trainingMax) -- ZERO writes, nothing to record.
              // This Rule's progression-state document is left completely
              // untouched by this Finish.
              stillUnresolvedIds.push(rid);
            }
          }

          // Step 12.
          if (!M('planRunOccurrenceEligibleForCompletion')(effectiveOccurrenceDoc, pkg.workout)) return { outcome: 'notEligibleForCompletion' };

          // Step 13 -- resolve EVERY conditional (including the slot release
          // decision) before issuing a single tx.set/tx.update, so a
          // late-discovered conflict can never leave a partial write staged.
          var removal = M('planRunRemoveFromRemaining')(runDoc.remainingOccurrenceIds, pkg.occurrenceId);
          var runBecomesComplete = removal.remainingOccurrenceIds.length === 0;
          if (runBecomesComplete) {
            var slotValidNow = r.slotSnap && r.slotSnap.exists && M('planRunSlotDocValid')(r.slotSnap.data) && M('planRunSlotIdentityOk')(r.slotSnap.data, pkg.ownerUid, runDoc.planTemplateId);
            var slotDecision = M('planRunSlotReleaseDecision')({ slotExists: !!(r.slotSnap && r.slotSnap.exists), slotValid: slotValidNow, slotActivePlanRunId: slotValidNow ? r.slotSnap.data.activePlanRunId : undefined, thisRunId: pkg.planRunId });
            if (slotDecision.result !== 'release') return { outcome: 'integrityConflict', reason: 'slotReleaseFailedAtLastOccurrence' };
          }

          // ROUND 2 CORRECTION (section 1): a final, freshly-computed write
          // recheck, derived from the ACTUAL staged-write arrays (never a
          // caller-supplied count), immediately before any write is issued.
          var actualWriteCount = 2 /* workout set + occurrence update */ + stagedStateWrites.length + stagedSeriesWrites.length + stagedRecordWrites.length + 1 /* run update */ + (runBecomesComplete ? 1 : 0) /* slot release */ + 1 /* receipt */;
          if (actualWriteCount > M('PLAN_RUN_SAFETY_CAPS').maxFinishTransactionWrites) {
            return { outcome: 'budgetExceeded', reasons: ['tooManyWrites'] };
          }

          var finalOccurrenceData = Object.assign({}, occurrenceDoc, { status: 'completed', workoutId: pkg.workoutId, completedAt: now, updatedAt: now });
          var runUpdate = { remainingOccurrenceIds: removal.remainingOccurrenceIds, nextOccurrenceId: removal.nextOccurrenceId, updatedAt: now };
          if (runBecomesComplete) { runUpdate.status = 'complete'; runUpdate.completedAt = now; }
          var finalRunData = Object.assign({}, runDoc, runUpdate);
          // PARTIAL-WORKOUT CORRECTION ROUND 4 (finding 3) -- fifth bucket,
          // added by the exact same mechanism the four-bucket widening
          // above already used. Every expected Rule id still appears in
          // EXACTLY one of the now-five arrays (plan-run-model.js's own
          // planRunOperationResultRefsValid duplicate check, widened
          // alongside this).
          var resultRefs = { workoutId: pkg.workoutId, occurrenceId: pkg.occurrenceId, planRunId: pkg.planRunId, appliedRuleIds: appliedIds, needsManualReviewRuleIds: reviewedIds, establishedRuleIds: establishedIds, stillUnresolvedRuleIds: stillUnresolvedIds, notAttemptedRuleIds: notAttemptedIds };
          // RECOMMENDED REPLACEMENTS: only when one was applied, so every
          // other receipt keeps its exact existing shape.
          if (replacedIds.length) resultRefs.replacedRuleIds = replacedIds;
          var receiptData2 = { ownerUid: pkg.ownerUid, operationId: pkg.operationId, operationType: 'runFinish', preparedPackageHash: packageHash(pkg), outcome: 'committed', resultRefs: resultRefs, createdAt: now };
          // PROGRESSION SERIES FOUNDATION: when this Finish updates any series,
          // the receipt and each series update carry the SERVER timestamp, so
          // the amended Rules can require (receipt.createdAt == request.time ==
          // series.updatedAt) that they were written by this one request. A
          // Finish with no series member is byte-for-byte unchanged.
          var receiptWriteData = stagedSeriesWrites.length ? Object.assign({}, receiptData2, { createdAt: seriesServerTs }) : receiptData2;

          // ROUND 3 CORRECTION (finding 3): the real, non-bypassable
          // final-document-size + aggregate-transaction-byte check. Each
          // `tx.update` target's staged byte entry is the REAL, FULL,
          // POST-MERGE document it leaves in place (the already-read,
          // already-validated existing document merged with the exact patch
          // about to be applied -- an `Object.assign({}, existing, patch)`,
          // mirroring the fake/real Firestore `update()` semantics this
          // codebase's own harness already models) -- never the bare patch
          // alone. This is precisely what catches an existing occurrence or
          // Run document already at/near its cap that a small Finish patch
          // would otherwise push over without ever being checked (the gap
          // this round closes; see plan-run-model.js's Section 9B header for
          // the full explanation).
          var stagedByteWrites = [
            { path: workoutPath(pkg.ownerUid, pkg.workoutId), kind: 'workout', data: pkg.workout },
            { path: r.occPath, kind: 'occurrence', data: finalOccurrenceData }
          ].concat(stagedStateWrites.map(function (w) {
            // ROUND 6 IMPLEMENTATION NOTE: a stillUnresolved Rule now
            // produces ZERO entries in stagedStateWrites (spec Round 2
            // SS4.5/SS7 -- "nothing to record"), so stagedStateWrites can no
            // longer be safely zipped to r.expectedIds by array index (that
            // 1:1 correspondence only held when every enabled Rule always
            // produced exactly one state write, which was true in every
            // prior round but is no longer true here). Each push above now
            // carries its own `ruleId`, read directly here instead.
            return { path: w.path, kind: 'progressionState', data: frStripMarks(Object.assign({}, r.stateRaw[w.ruleId].data, w.data)) };
          })).concat(stagedSeriesWrites.map(function (w) {
            return { path: w.path, kind: 'seriesState', data: Object.assign({}, r.stateRaw[w.ruleId].data, w.patch, { updatedAt: now }) };
          })).concat(stagedRecordWrites.map(function (w) {
            return { path: w.path, kind: 'application', data: w.data };
          })).concat([{ path: r.runPath, kind: 'run', data: finalRunData }]);
          if (runBecomesComplete) {
            stagedByteWrites.push({ path: r.slotPath, kind: 'activeSlot', data: Object.assign({}, r.slotSnap.data, { activePlanRunId: null, updatedAt: now }) });
          }
          stagedByteWrites.push({ path: r.receiptPath, kind: 'operation', data: receiptData2 });
          var byteBudget = M('planRunCheckStagedTransactionBytes')(stagedByteWrites);
          if (!byteBudget.ok) return { outcome: 'budgetExceeded', reasons: byteBudget.reasons };

          tx.set(workoutPath(pkg.ownerUid, pkg.workoutId), pkg.workout);
          tx.update(r.occPath, { status: 'completed', workoutId: pkg.workoutId, completedAt: now, updatedAt: now });
          stagedStateWrites.forEach(function (w) { tx.update(w.path, frWithServerTimes(w.data, w.data.__serverMarks)); });
          stagedSeriesWrites.forEach(function (w) { tx.update(w.path, frWithServerTimes(Object.assign({}, w.patch, { updatedAt: seriesServerTs }), w.serverMarks)); });
          stagedRecordWrites.forEach(function (w) { tx.set(w.path, w.data); });
          tx.update(r.runPath, runUpdate);
          if (runBecomesComplete) tx.update(r.slotPath, { activePlanRunId: null, updatedAt: now });
          tx.set(r.receiptPath, receiptWriteData);
          return frNewDecisions.length ? { outcome: 'committed', resultRefs: resultRefs, progressionDecisions: frNewDecisions } : { outcome: 'committed', resultRefs: resultRefs };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // ROUND 2 CORRECTION (section 3): this is now genuinely an
    // IDENTITY-ONLY status check -- its own minimal input contract is
    // {operationId, ownerUid, planRunId, occurrenceId, workoutId}, never the
    // entire original Finish package (a caller reconciling after a reload
    // typically does not still have the full prepared workout in hand, and
    // must not be required to). A caller that happens to still be holding
    // the full package (e.g. a same-session Retry that calls this before
    // fsPlanRunFinish) is not penalized -- extra fields are simply not read
    // -- but this function itself never treats `pkg.workout` as available,
    // and passes haveFullPackage:false into the shared read/classify path so
    // its result is honestly marked packageHashVerified:false rather than
    // ever claiming to have verified byte-identical package content it does
    // not have.
    async function fsPlanRunCheckFinishStatus(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var inputCheck = M('planRunValidateCheckFinishStatusInput')(pkg);
      if (!inputCheck.ok) return { outcome: 'invalidInput', reason: inputCheck.reason };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      try {
        return await deps.transaction(async function (tx) {
          var r = await finishReadAndClassify(tx, pkg, false);
          if (r.terminal) return r.terminal;
          return mapFinishDecisionToPublicOutcome(r.decision);
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // FOUNDATION SLICE ADDITION -- fsPlanRunSaveHistoryOnly (spec §3A.7,
    // final Round 8 pseudocode). The "Save without completing Session"
    // action's own backing write -- persists a canonical workout document
    // WITHOUT advancing the occurrence/Run/progression state Finish
    // advances. Exactly 5 input keys (no operationId -- this function
    // writes no operation receipt, unlike Start/Finish/End). Uses only
    // deps.currentUid()/deps.transaction() -- no deps.setDoc.
    // Read/write budget: at most 3 reads (Run, occurrence, existing-
    // workout-at-path) + 1 write; every rejection/conflict path is 0
    // writes.
    // =========================================================================
    async function fsPlanRunSaveHistoryOnly(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (!M('planRunExactKeys')(pkg, ['ownerUid', 'planRunId', 'occurrenceId', 'workoutId', 'workout'])) return { outcome: 'invalidInput', reason: 'malformedPackageShape' };
      var idFields = ['ownerUid', 'planRunId', 'occurrenceId', 'workoutId'];
      if (idFields.some(function (k) { return !M('planRunIsId')(pkg[k]); })) return { outcome: 'invalidInput', reason: 'malformedPackageShape' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      // Step 0 -- zero-I/O shape/owner/self-consistency validation, before
      // any read is issued.
      if (!M('planRunWorkoutDocValid')(pkg.workout)) return { outcome: 'invalidInput', reason: 'malformedWorkoutShape' };
      if (pkg.workout.completionState !== 'historyOnly') return { outcome: 'invalidInput', reason: 'workoutNotHistoryOnly' };
      if (pkg.workout.id !== pkg.workoutId || pkg.workout.ownerUid !== pkg.ownerUid ||
          pkg.workout.planRunId !== pkg.planRunId || pkg.workout.planOccurrenceId !== pkg.occurrenceId) {
        return { outcome: 'invalidInput', reason: 'workoutIdentityDisagreesWithRequest' };
      }
      var preflightBytesCheck = M('planRunCheckFinishBudget')(0, M('planRunEstimateDocBytes')(pkg.workout));
      if (preflightBytesCheck.reasons.indexOf('workoutDocumentTooLarge') !== -1) {
        return { outcome: 'invalidInput', reason: 'workoutDocumentTooLarge' };
      }

      var runPath = colPath(pkg.ownerUid, 'runs', pkg.planRunId);
      var occPath = colPath(pkg.ownerUid, 'occurrences', pkg.occurrenceId);
      try {
        return await deps.transaction(async function (tx) {
          // Steps 1-2 -- read Run and occurrence together, mirroring
          // fsPlanRunFinish's own read-both-together style (not the
          // early-exit style the Round-4-era read-only display functions
          // use).
          var runSnap = await tx.get(runPath);
          var occSnap = await tx.get(occPath);

          // Step 3 -- validate Run.
          if (!runSnap.exists) return { outcome: 'notFound', reason: 'runAbsent' };
          if (!M('planRunDocValid')(runSnap.data) || !M('planRunActiveSlotIdOk')(runSnap.data)) return { outcome: 'notFound', reason: 'runMalformed' };
          var runDoc = runSnap.data;
          if (runDoc.ownerUid !== pkg.ownerUid || runDoc.planRunId !== pkg.planRunId) return { outcome: 'notFound', reason: 'runForeign' };
          if (runDoc.status !== 'active') return { outcome: 'notFound', reason: 'runNotActive' };

          // Step 4 -- validate occurrence.
          if (!occSnap.exists) return { outcome: 'notFound', reason: 'occurrenceAbsent' };
          if (!M('planRunOccurrenceDocValid')(occSnap.data)) return { outcome: 'notFound', reason: 'occurrenceMalformed' };
          var occurrenceDoc = occSnap.data;
          if (!M('planRunOccurrenceIdentityOk')(occurrenceDoc, pkg.ownerUid, pkg.planRunId, pkg.occurrenceId)) return { outcome: 'notFound', reason: 'occurrenceForeign' };

          // Step 5 (Round 6 correction) -- cross-document binding via the
          // SAME shared helper finishReadAndClassify/fsPlanRunMarkOccurrenceInProgress
          // already use, not a re-derived inline check.
          if (!M('planRunOccurrenceRunBindingOk')(occurrenceDoc, runDoc)) return { outcome: 'integrityConflict', reason: 'occurrenceRunBindingMismatch' };

          // Step 6 -- occurrence state eligibility.
          if (occurrenceDoc.status === 'completed' || occurrenceDoc.status === 'skipped') return { outcome: 'illegal', reason: 'occurrenceTerminal' };
          if (runDoc.remainingOccurrenceIds.indexOf(pkg.occurrenceId) === -1) return { outcome: 'integrityConflict', reason: 'unfinishedOccurrenceAbsentFromRemaining' };

          // Step 7 -- canonical-context match, reusing the existing,
          // unmodified planRunWorkoutContextMatchesOccurrence.
          if (!M('planRunWorkoutContextMatchesOccurrence')(pkg.workout, occurrenceDoc)) return { outcome: 'integrityConflict', reason: 'workoutContextMismatch' };

          // Step 8 (Round 8, Findings 1+2) -- collision/idempotency
          // decision, via the shared discriminator, read 3
          // (tx.get(workoutPath(...))).
          var workoutPathHere = workoutPath(pkg.ownerUid, pkg.workoutId);
          var existingSnap = await tx.get(workoutPathHere);
          if (existingSnap.exists) {
            var disc = M('planRunClassifyWorkoutDiscriminator')(existingSnap.data);
            if (disc.category === 'legacy') return { outcome: 'integrityConflict', reason: 'collidesWithLegacyWorkout' };
            if (disc.category === 'malformed') return { outcome: 'integrityConflict', reason: 'collidesWithMalformedWorkout' };
            if (disc.category === 'sessionCompleted') return { outcome: 'integrityConflict', reason: 'collidesWithCompletedWorkout' };
            // disc.category === 'historyOnly' -- the only remaining
            // possibility, per the shared discriminator's own exhaustive
            // four-way category value.
            if (planRunNormalizedWorkoutHashesEqual(pkg.workout, existingSnap.data)) { // direct call -- Finding 1, §3A.10.6
              return { outcome: 'alreadyCommitted' };
            }
            return { outcome: 'integrityConflict', reason: 'collidesWithDifferingHistoryOnlyAttempt' };
          }

          // ROUND 3-style real, non-bypassable final-document-size +
          // aggregate-transaction-byte check, mirroring fsPlanRunFinish's
          // own established discipline, before the one write is issued.
          var byteBudget = M('planRunCheckStagedTransactionBytes')([{ path: workoutPathHere, kind: 'workout', data: pkg.workout }]);
          if (!byteBudget.ok) return { outcome: 'budgetExceeded', reasons: byteBudget.reasons };

          // Step 9 -- genuine first attempt only.
          tx.set(workoutPathHere, pkg.workout);
          return { outcome: 'committed' };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // END (spec §12, §13's End table)
    // =========================================================================
    async function fsPlanRunPreflightEnd(pkg, remainingOccurrenceCount) { return M('planRunPreflightEnd')(pkg, remainingOccurrenceCount); }

    async function endReadAndClassify(tx, pkg) {
      var runPath = colPath(pkg.ownerUid, 'runs', pkg.planRunId);
      var receiptPath = colPath(pkg.ownerUid, 'operations', pkg.operationId);

      // ROUND 2 CORRECTION (section 2): read + validate the operation
      // receipt FIRST, before the Run document -- closes the same
      // operation-ID-reuse gap as Start (End also used to write its receipt
      // unconditionally, with no read of any pre-existing document at that
      // path first). End's own full package IS its minimal identity shape
      // ({operationId, ownerUid, planRunId} -- planRunValidateEndPackage's
      // own exact-key list), so haveFullPackage is always true here; there
      // is no "lighter" variant to distinguish for End.
      var receiptSnap = await tx.get(receiptPath);
      var receiptValid = receiptSnap.exists && M('planRunOperationDocValid')(receiptSnap.data);
      var receiptIdentityOk = receiptValid && M('planRunOperationIdentityOk')(receiptSnap.data, pkg.ownerUid, pkg.operationId, 'runEnd');
      var actualHash = packageHash(pkg);
      var receiptGuard = M('planRunClassifyOperationReceiptGuard')({
        receiptExists: receiptSnap.exists, receiptValid: receiptValid, receiptIdentityOk: receiptIdentityOk,
        receiptResultRefsPlanRunId: receiptIdentityOk ? receiptSnap.data.resultRefs.planRunId : null,
        requestedPlanRunId: pkg.planRunId, haveFullPackage: true, actualPackageHash: actualHash,
        receiptPreparedPackageHash: receiptValid ? receiptSnap.data.preparedPackageHash : null
      });
      if (receiptGuard.result === 'integrityConflict') return { terminal: { outcome: 'integrityConflict', reason: receiptGuard.reason } };

      var runSnap = await tx.get(runPath);
      if (!runSnap.exists) return { terminal: { outcome: 'requiredDocumentMissing', reason: 'runMissing' } };
      // ROUND 5 CORRECTION (amendment Rounds 2+3): same fold-in as
      // finishReadAndClassify -- this shared helper is used by both
      // fsPlanRunEnd and fsPlanRunCheckEndStatus.
      if (!M('planRunDocValid')(runSnap.data) || !M('planRunActiveSlotIdOk')(runSnap.data)) return { terminal: { outcome: 'documentMalformed', reason: 'runMalformed' } };
      var runDoc = runSnap.data;
      if (runDoc.ownerUid !== pkg.ownerUid || runDoc.planRunId !== pkg.planRunId) return { terminal: { outcome: 'crossDocumentBindingMismatch', reason: 'runIdentity' } };
      // ROUND 13 IMPLEMENTATION CORRECTION (program-run-authoritative-end-
      // recovery-specification-round12.md SS6.2/SS0) -- once Cancel exists,
      // a recognizedMatchingPackage receipt no longer proves the Run must
      // be 'ended': it may instead be a genuine CANCELLED receipt for this
      // exact End attempt, in which case the Run correctly remains
      // 'active' (Cancel never ends the Run). This must be branched on
      // BEFORE the existing committed-vs-Run-status contradiction check
      // below, which remains correct and unchanged for the committed case.
      if (receiptGuard.result === 'recognizedMatchingPackage' && receiptSnap.data.outcome === 'cancelled') {
        return { terminal: { outcome: 'alreadyCancelled', packageHashVerified: true } };
      }
      if (receiptGuard.result === 'recognizedMatchingPackage' && !(runDoc.status === 'ended' && runDoc.endedAt !== null)) {
        return { terminal: { outcome: 'integrityConflict', reason: 'receiptCommittedButRunContradicts' } };
      }
      if (runDoc.status === 'ended') {
        if (runDoc.endedAt === null) return { terminal: { outcome: 'integrityConflict', reason: 'endedWithoutEndedAt' } };
        // FOUNDATION SLICE ADDITION (spec §3A.6.11) -- End-status recovery
        // corroboration. The prior code returned `alreadyCommitted` here
        // purely on the Run's own already-terminal status, without ever
        // corroborating that the slot this Run's own End was supposed to
        // release was ACTUALLY released -- so a subsequent Retry/Check-
        // Status call after a genuine End never re-verified this, unlike
        // every other corroboration this specification performs. Reuses
        // the shared, generalized planRunClassifySlotState classifier
        // with expectation:'released' -- the identical semantics Finish's
        // own terminal-slot corroboration already applies.
        var slotIdE = M('planRunBuildActiveSlotId')(pkg.ownerUid, runDoc.planTemplateId);
        var slotPathE = colPath(pkg.ownerUid, 'activeSlot', slotIdE);
        var slotSnapE = await tx.get(slotPathE);
        var slotValidNowE = slotSnapE.exists && M('planRunSlotDocValid')(slotSnapE.data);
        var slotIdentityOkNowE = slotValidNowE && M('planRunSlotIdentityOk')(slotSnapE.data, pkg.ownerUid, runDoc.planTemplateId);
        var endSlotState = M('planRunClassifySlotState')({
          slotExists: slotSnapE.exists, slotValid: slotValidNowE, slotIdentityOk: slotIdentityOkNowE,
          slotActivePlanRunId: slotIdentityOkNowE ? slotSnapE.data.activePlanRunId : undefined,
          thisRunId: pkg.planRunId, expectation: 'released'
        });
        if (endSlotState.result !== 'confirmed') return { terminal: { outcome: 'integrityConflict', reason: endSlotState.reason } };
        return { terminal: { outcome: 'alreadyCommitted', packageHashVerified: receiptGuard.result === 'recognizedMatchingPackage' } };
      }
      if (runDoc.status === 'complete') return { terminal: { outcome: 'rejectedTerminalComplete' } };

      // ROUND 2 CORRECTION (section 1): the remaining-occurrence count used
      // for the budget check is the REAL, just-read Run document's own
      // remainingOccurrenceIds.length -- never a caller-supplied count --
      // and is checked here, before the slot read and before the per-
      // occurrence read loop that follows in fsPlanRunEnd, so an
      // oversized/corrupted Run cannot cause unbounded further reads. This
      // applies identically to a genuine End attempt and to a Check-Status
      // call, since both share this exact code path.
      var budgetCheck = M('planRunCheckEndBudget')(runDoc.remainingOccurrenceIds.length);
      if (!budgetCheck.ok) return { terminal: { outcome: 'budgetExceeded', reasons: budgetCheck.reasons } };

      var slotId = M('planRunBuildActiveSlotId')(pkg.ownerUid, runDoc.planTemplateId);
      var slotPath = colPath(pkg.ownerUid, 'activeSlot', slotId);
      var slotSnap = await tx.get(slotPath);
      var slotValid = slotSnap.exists && M('planRunSlotDocValid')(slotSnap.data) && M('planRunSlotIdentityOk')(slotSnap.data, pkg.ownerUid, runDoc.planTemplateId);
      var slotDecision = M('planRunSlotReleaseDecision')({ slotExists: slotSnap.exists, slotValid: slotValid, slotActivePlanRunId: slotValid ? slotSnap.data.activePlanRunId : undefined, thisRunId: pkg.planRunId });
      if (slotDecision.result !== 'release') return { terminal: { outcome: 'integrityConflict', reason: slotDecision.reason } };

      // ROUND 13 IMPLEMENTATION ADDITION (program-run-authoritative-end-
      // recovery-specification-round12.md SS6.2, carried from Round 1/2) --
      // the two-stage Begin/Complete coordination precondition. A genuine
      // Complete (or a Check-Status call reaching this exact non-terminal
      // point) may proceed only while a coordination document for this Run
      // exists, is still 'pending', and names THIS EXACT operationId as
      // current -- one additional tx.get(), reached only on this active,
      // not-yet-classified branch, exactly as the specification's own
      // application-level read formula counts it ("3 + N (existing) +
      // coordination(1)"). Zero-write, before the occurrence-read loop.
      var coordPath = colPath(pkg.ownerUid, 'endCoordination', pkg.planRunId);
      var coordSnap = await tx.get(coordPath);
      if (!coordSnap.exists || coordSnap.data.phase !== 'pending' || coordSnap.data.currentOperationId !== pkg.operationId) {
        return { terminal: { outcome: 'integrityConflict', reason: 'noPendingCoordinationForOperation' } };
      }
      return { runDoc: runDoc, runPath: runPath, slotPath: slotPath, slotData: slotSnap.data, receiptPath: receiptPath, actualHash: actualHash, coordPath: coordPath };
    }

    async function fsPlanRunEnd(pkg) {
      disabledGate();
      // ROUND 2 CORRECTION (section 3): shape guard before any property
      // access.
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var v = M('planRunValidateEndPackage')(pkg);
      if (!v.ok) return { outcome: 'invalidInput', reason: v.reason };
      try {
        return await deps.transaction(async function (tx) {
          var r = await endReadAndClassify(tx, pkg);
          if (r.terminal) return r.terminal;
          var runDoc = r.runDoc, remaining = runDoc.remainingOccurrenceIds;

          // Read + validate every remaining occurrence BEFORE any write.
          var occRefs = [];
          var occExistingData = {};
          for (var i = 0; i < remaining.length; i++) {
            var oPath = colPath(pkg.ownerUid, 'occurrences', remaining[i]);
            var oSnap = await tx.get(oPath);
            if (!oSnap.exists) return { outcome: 'requiredDocumentMissing', reason: 'occurrenceMissing' };
            if (!M('planRunOccurrenceDocValid')(oSnap.data)) return { outcome: 'documentMalformed', reason: 'occurrenceMalformed' };
            if (!M('planRunOccurrenceIdentityOk')(oSnap.data, pkg.ownerUid, pkg.planRunId, remaining[i])) return { outcome: 'crossDocumentBindingMismatch', reason: 'occurrenceIdentity' };
            if (oSnap.data.status !== 'pending' && oSnap.data.status !== 'inProgress') return { outcome: 'integrityConflict', reason: 'remainingOccurrenceAlreadyTerminal' };
            occRefs.push(oPath);
            occExistingData[oPath] = oSnap.data;
          }

          // ROUND 2 CORRECTION (section 1): final freshly-computed write
          // recheck from the ACTUAL occRefs array about to be written.
          var actualWriteCount = occRefs.length + 1 /* run */ + 1 /* slot */ + 1 /* receipt */;
          if (actualWriteCount > M('PLAN_RUN_SAFETY_CAPS').maxEndTransactionWrites) {
            return { outcome: 'budgetExceeded', reasons: ['tooManyWrites'] };
          }

          var now = deps.timestamp();
          var runUpdateData = { status: 'ended', endedAt: now, remainingOccurrenceIds: [], nextOccurrenceId: null, updatedAt: now };
          var resultRefs = { planRunId: pkg.planRunId, skippedOccurrenceIds: remaining };
          var receiptDataEnd = { ownerUid: pkg.ownerUid, operationId: pkg.operationId, operationType: 'runEnd', preparedPackageHash: r.actualHash, outcome: 'committed', resultRefs: resultRefs, createdAt: now };

          // ROUND 3 CORRECTION (finding 3): the real, non-bypassable
          // final-document-size + aggregate-transaction-byte check, run
          // against the ACTUAL staged write set -- every occurrence's real
          // FINAL document (its already-read existing data, merged with the
          // exact skip patch about to be applied -- never the bare patch
          // alone, so an occurrence document already at/near its cap from
          // an earlier Start is still caught here), the Run document's own
          // real final state, and the active-slot document's own real final
          // state.
          var stagedByteWrites = occRefs.map(function (p) {
            return { path: p, kind: 'occurrence', data: Object.assign({}, occExistingData[p], { status: 'skipped', workoutId: null, updatedAt: now }) };
          }).concat([
            { path: r.runPath, kind: 'run', data: Object.assign({}, runDoc, runUpdateData) },
            { path: r.slotPath, kind: 'activeSlot', data: Object.assign({}, r.slotData, { activePlanRunId: null, updatedAt: now }) },
            { path: r.receiptPath, kind: 'operation', data: receiptDataEnd }
          ]);
          var byteBudget = M('planRunCheckStagedTransactionBytes')(stagedByteWrites);
          if (!byteBudget.ok) return { outcome: 'budgetExceeded', reasons: byteBudget.reasons };

          occRefs.forEach(function (p) { tx.update(p, { status: 'skipped', workoutId: null, updatedAt: now }); });
          tx.update(r.runPath, runUpdateData);
          tx.update(r.slotPath, { activePlanRunId: null, updatedAt: now });
          tx.set(r.receiptPath, receiptDataEnd);
          // ROUND 13 IMPLEMENTATION ADDITION (spec SS6.2/SS6.3) -- resolve
          // the coordination document ATOMICALLY with the genuine commit,
          // by deletion (never left in a terminal "resting" phase). Reached
          // only here, on the genuine-commit branch -- coordination is
          // never touched on any rejection/historical path above.
          tx.delete(r.coordPath);
          return { outcome: 'committed', resultRefs: resultRefs };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    async function fsPlanRunCheckEndStatus(pkg) {
      disabledGate();
      // ROUND 2 CORRECTION (section 3): shape + minimal-input validation
      // before any property access or I/O.
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var inputCheck = M('planRunValidateCheckEndStatusInput')(pkg);
      if (!inputCheck.ok) return { outcome: 'invalidInput', reason: inputCheck.reason };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      try {
        return await deps.transaction(async function (tx) {
          var r = await endReadAndClassify(tx, pkg);
          if (r.terminal) return r.terminal;
          return { outcome: 'confirmedAbsent' };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // ROUND 13 IMPLEMENTATION ADDITION -- BEGIN END (program-run-
    // authoritative-end-recovery-specification-round12.md SS6.1, carried
    // from Round 1/2). A small, separate transaction, run BEFORE the real
    // End-commit, establishing the authoritative coordination document a
    // genuine Complete End (endReadAndClassify, above) now requires. Named
    // `fsPlanRunBeginEnd`, following this codebase's own `fsPlanRun<Verb>`
    // convention (Round 10's own §15.3 naming gap, resolved here; recorded
    // in the implementation report).
    // =========================================================================
    async function fsPlanRunBeginEnd(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var v = M('planRunValidateBeginEndPackage')(pkg);
      if (!v.ok) return { outcome: 'invalidInput', reason: v.reason };
      var runPath = colPath(pkg.ownerUid, 'runs', pkg.planRunId);
      var coordPath = colPath(pkg.ownerUid, 'endCoordination', pkg.planRunId);
      try {
        return await deps.transaction(async function (tx) {
          // Step 1 (spec SS6.1(1)): coordination read, cheapest-fail-first.
          // A DIFFERENT currentOperationId already pending is a competing
          // Begin -- refused, zero-write, before any Run/slot read.
          var coordSnap = await tx.get(coordPath);
          var isIdempotentRetry = coordSnap.exists && coordSnap.data.phase === 'pending' && coordSnap.data.currentOperationId === pkg.operationId;
          if (coordSnap.exists && coordSnap.data.phase === 'pending' && coordSnap.data.currentOperationId !== pkg.operationId) {
            return { outcome: 'competingOperationPending' };
          }

          // Step 2 (SS6.1(2)): Run binding.
          var runSnap = await tx.get(runPath);
          if (!runSnap.exists) return { outcome: 'requiredDocumentMissing', reason: 'runMissing' };
          if (!M('planRunDocValid')(runSnap.data) || !M('planRunActiveSlotIdOk')(runSnap.data)) return { outcome: 'documentMalformed', reason: 'runMalformed' };
          var runDoc = runSnap.data;
          if (!M('planRunDocIdentityOk')(runDoc, pkg.ownerUid, pkg.planRunId)) return { outcome: 'crossDocumentBindingMismatch', reason: 'runIdentity' };
          if (runDoc.status !== 'active') return { outcome: 'integrityConflict', reason: 'runNotActive' };

          // Step 3 (SS6.1(3)): slot binding -- proves this Run is the
          // legitimate current claimant, reusing the shared
          // planRunClassifySlotState classifier, expectation:'active'.
          var slotPath = colPath(pkg.ownerUid, 'activeSlot', runDoc.activeSlotId);
          var slotSnap = await tx.get(slotPath);
          var slotValid = slotSnap.exists && M('planRunSlotDocValid')(slotSnap.data);
          var slotIdentityOk = slotValid && M('planRunSlotIdentityOk')(slotSnap.data, pkg.ownerUid, runDoc.planTemplateId);
          var slotDecision = M('planRunClassifySlotState')({
            slotExists: slotSnap.exists, slotValid: slotValid, slotIdentityOk: slotIdentityOk,
            slotActivePlanRunId: slotIdentityOk ? slotSnap.data.activePlanRunId : undefined,
            thisRunId: pkg.planRunId, expectation: 'active'
          });
          if (slotDecision.result !== 'confirmed') return { outcome: 'integrityConflict', reason: slotDecision.reason };

          // Step 4 (SS6.1(4)): write, only if 1-3 all pass. An idempotent
          // retry (same operationId) re-validates Run/slot binding above
          // and, having passed, is a write-free no-op reporting the
          // existing pending state back to the caller.
          if (isIdempotentRetry) return { outcome: 'pending', beginAt: coordSnap.data.beginAt };
          var now = deps.timestamp();
          var coordData = { ownerUid: pkg.ownerUid, planRunId: pkg.planRunId, phase: 'pending', currentOperationId: pkg.operationId, beginAt: now, updatedAt: now };
          tx.set(coordPath, coordData);
          return { outcome: 'pending', beginAt: now };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // ROUND 13 IMPLEMENTATION ADDITION -- CANCEL END (spec SS6.5, finalized
    // SS6.2a/SS6.5). Receipt-first, reusing the existing, unchanged
    // planRunClassifyOperationReceiptGuard exactly as End's own
    // endReadAndClassify does -- the guard itself never inspects `outcome`
    // (confirmed directly from source, spec SS0); the outcome-aware
    // branching happens here, in the caller, immediately after a
    // recognizedMatchingPackage result, exactly mirroring the identical
    // correction just made to endReadAndClassify above. Named
    // `fsPlanRunCancelEnd` (Round 10's own §15.3 naming gap, resolved here).
    // =========================================================================
    async function fsPlanRunCancelEnd(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var v = M('planRunValidateCancelEndPackage')(pkg);
      if (!v.ok) return { outcome: 'invalidInput', reason: v.reason };
      var receiptPath = colPath(pkg.ownerUid, 'operations', pkg.operationId);
      var coordPath = colPath(pkg.ownerUid, 'endCoordination', pkg.planRunId);
      try {
        return await deps.transaction(async function (tx) {
          var receiptSnap = await tx.get(receiptPath);
          var receiptValid = receiptSnap.exists && M('planRunOperationDocValid')(receiptSnap.data);
          var receiptIdentityOk = receiptValid && M('planRunOperationIdentityOk')(receiptSnap.data, pkg.ownerUid, pkg.operationId, 'runEnd');
          var actualHash = packageHash(pkg);
          var receiptGuard = M('planRunClassifyOperationReceiptGuard')({
            receiptExists: receiptSnap.exists, receiptValid: receiptValid, receiptIdentityOk: receiptIdentityOk,
            receiptResultRefsPlanRunId: receiptIdentityOk ? receiptSnap.data.resultRefs.planRunId : null,
            requestedPlanRunId: pkg.planRunId, haveFullPackage: true, actualPackageHash: actualHash,
            receiptPreparedPackageHash: receiptValid ? receiptSnap.data.preparedPackageHash : null
          });
          if (receiptGuard.result === 'integrityConflict') return { outcome: 'integrityConflict', reason: receiptGuard.reason };
          if (receiptGuard.result === 'recognizedMatchingPackage') {
            // Case 1 (spec SS6.5): Cancel retried after Cancel itself
            // already committed -- idempotent no-op, zero further writes.
            if (receiptSnap.data.outcome === 'cancelled') return { outcome: 'alreadyCancelled', packageHashVerified: true };
            // Case 2: Cancel attempted/retried after End Complete already
            // committed at this operationId -- informs the caller, zero
            // writes, never claims cancellation.
            return { outcome: 'alreadyCommitted', packageHashVerified: true, resultRefs: receiptSnap.data.resultRefs };
          }
          // Case 4: a malformed/mismatched receipt is already refused above
          // via receiptGuard.result === 'integrityConflict'. Reaching here
          // means receiptGuard.result === 'absent' -- neither operation has
          // committed yet (recognizedIdentityOnly is unreachable for Cancel,
          // since haveFullPackage is always true, exactly like End).
          var coordSnap = await tx.get(coordPath);
          if (!coordSnap.exists || coordSnap.data.phase !== 'pending' || coordSnap.data.currentOperationId !== pkg.operationId) {
            // Case 3 variant: this operationId is not (or no longer) the
            // Run's own current pending End -- infers neither cancellation
            // nor commitment.
            return { outcome: 'notCurrentlyPending', reason: 'noPendingCoordinationForOperation' };
          }
          // Case 3: neither operation has committed, and this operationId
          // is genuinely the Run's own current pending End -- proceed.
          var now = deps.timestamp();
          var resultRefs = { planRunId: pkg.planRunId, skippedOccurrenceIds: [] };
          var receiptData = { ownerUid: pkg.ownerUid, operationId: pkg.operationId, operationType: 'runEnd', preparedPackageHash: actualHash, outcome: 'cancelled', resultRefs: resultRefs, createdAt: now };
          tx.set(receiptPath, receiptData);
          tx.delete(coordPath);
          return { outcome: 'cancelled', resultRefs: resultRefs };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // OPTIONAL PROGRESSION STARTING VALUES -- EXPLICIT TRAINING-MAX
    // ESTABLISHMENT (spec Round 2 SS5, corrected Round 3 SS5/Round 4 SS6,
    // this implementation round's Required Implementation item 5). A
    // separately-initiated operation -- NEVER inferred from logged
    // performance (that is workingLoad's own, entirely different, automatic
    // Finish-time path above) -- that resolves exactly one v2 trainingMax
    // Rule's unresolved starting value. Reuses
    // `planRunClassifyOperationReceiptGuard` exactly as End/Cancel do (spec
    // SS5.1's explicit instruction), with the receipt's "subject" keyed on
    // the COMBINED planRunId+planRuleId pair (a plain `<planRunId>::
    // <planRuleId>` string -- this operation's real subject is one Rule
    // within one Run, never the whole Run, so the generic guard's single
    // `receiptResultRefsPlanRunId`/`requestedPlanRunId` slot is reused with
    // that combined key rather than widening the guard itself). Does NOT
    // introduce any new "pending training max" collection -- the existing
    // `operations` receipt collection is the only coordination record this
    // operation ever writes, matching every other mutation in this file.
    //
    // Read order (max 3 of the 4 reads PLAN_RUN_SAFETY_CAPS budgets for this
    // operation): receipt (cheapest fail-first -- an idempotent retry or a
    // conflicting reuse is detected before either of the other two documents
    // is ever read) -> state document -> Run document (read last, since it
    // is only ever consulted for its own identity/status fields once the
    // state document has already been proven valid and genuinely
    // unresolved-or-matching).
    //
    // JUDGMENT CALL (disclosed in the implementation report): the controlling
    // specification's own outcome vocabulary for this operation
    // (`planRunClassifyTrainingMaxEstablishRequest`, in plan-run-model.js)
    // covers resolution-state/receipt logic only -- it does not itself
    // define a cross-document "does this state document still genuinely
    // belong to the Run/Template/manifest it claims" check, the same kind of
    // check Finish's own per-Rule loop performs inline (assignment/Template/
    // revision identity) rather than inside its own classify function. This
    // function follows that exact precedent: the binding check below runs
    // BEFORE `planRunClassifyTrainingMaxEstablishRequest` is ever called,
    // using the just-read Run document as ground truth for the state
    // document's `planTemplateId`/`headRevisionId` (never the caller-
    // supplied package, which carries no Template/manifest fields of its
    // own to begin with -- only `planAssignmentId`/`ruleRevisionId`/
    // `exerciseId`, checked against the state document directly).
    // =========================================================================
    async function fsPlanRunEstablishTrainingMax(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var v = M('planRunValidateTrainingMaxEstablishPackage')(pkg);
      if (!v.ok) return { outcome: 'invalidInput', reason: v.reason };

      var receiptPath = colPath(pkg.ownerUid, 'operations', pkg.operationId);
      var statePath = colPath(pkg.ownerUid, 'progressionState', M('planRunBuildRuleStateId')(pkg.planRunId, pkg.planRuleId));
      var runPath = colPath(pkg.ownerUid, 'runs', pkg.planRunId);
      var subjectKey = pkg.planRunId + '::' + pkg.planRuleId;

      try {
        return await deps.transaction(async function (tx) {
          // Read 1 of 3: the receipt, first, cheapest-fail-first.
          var receiptSnap = await tx.get(receiptPath);
          var receiptValid = receiptSnap.exists && M('planRunOperationDocValid')(receiptSnap.data);
          var receiptIdentityOk = receiptValid && M('planRunOperationIdentityOk')(receiptSnap.data, pkg.ownerUid, pkg.operationId, 'runProgressionEstablishTrainingMax');
          var actualHash = packageHash(pkg);
          var receiptGuard = M('planRunClassifyOperationReceiptGuard')({
            receiptExists: receiptSnap.exists, receiptValid: receiptValid, receiptIdentityOk: receiptIdentityOk,
            receiptResultRefsPlanRunId: receiptIdentityOk ? (receiptSnap.data.resultRefs.planRunId + '::' + receiptSnap.data.resultRefs.planRuleId) : null,
            requestedPlanRunId: subjectKey, haveFullPackage: true, actualPackageHash: actualHash,
            receiptPreparedPackageHash: receiptValid ? receiptSnap.data.preparedPackageHash : null
          });
          if (receiptGuard.result === 'integrityConflict') return { outcome: 'integrityConflict', reason: receiptGuard.reason };
          if (receiptGuard.result === 'recognizedMatchingPackage') {
            // Idempotent retry of this exact operation, already committed --
            // zero further writes, zero further reads.
            return { outcome: 'alreadyEstablished', resultRefs: receiptSnap.data.resultRefs };
          }
          // `recognizedIdentityOnly` is unreachable here (haveFullPackage is
          // always true for this mutation, exactly like End/Cancel above).
          // Reaching here means receiptGuard.result === 'absent'.

          // Read 2 of 3 (at most -- see below): the state document.
          //
          // CORRECTION (this implementation round, pre-delivery self-check):
          // the first-drafted version of this read validated the state
          // document with `planRunProgressionStateDocValidV2` alone, which
          // REJECTS a genuine, perfectly-legal v1 document outright (v1's
          // 17-key shape fails v2's own 19-key exact-keys check) -- meaning
          // a real v1 Rule would have been misreported as
          // `documentMalformed:stateMalformed` ("malformed") rather than the
          // specific, already-designed-for outcome
          // `rejected:legacySchemaNotEligible` that
          // `planRunClassifyTrainingMaxEstablishRequest`'s own
          // `stateSchemaVersion !== 2` branch exists to produce. Fixed by
          // validating shape with the version-dispatching
          // `planRunProgressionStateDocValidAnyVersion` instead (v1's and
          // v2's own field names agree on every field this function reads:
          // ownerUid/planRunId/planRuleId/planTemplateId/headRevisionId/
          // planAssignmentId/ruleRevisionId/exerciseId/currentValue/
          // schemaVersion all exist, identically named, in both shapes), and
          // checking `schemaVersion` immediately -- BEFORE the Run document
          // is ever read -- so a v1 Rule's ineligibility is reported
          // correctly, and cheaply (one read, not two), never conflated with
          // a real integrity failure.
          var stateSnap = await tx.get(statePath);
          if (!stateSnap.exists) return { outcome: 'requiredDocumentMissing', reason: 'stateMissing' };
          var stateValid = M('planRunProgressionStateDocValidAnyVersion')(stateSnap.data);
          var stateIdentityOk = stateValid && M('planRunStateIdentityOk')(stateSnap.data, pkg.ownerUid, pkg.planRunId, pkg.planRuleId);
          if (!stateValid || !stateIdentityOk) return { outcome: 'documentMalformed', reason: !stateValid ? 'stateMalformed' : 'stateForeign' };
          var stateData = stateSnap.data;
          if (stateData.schemaVersion !== 2) return { outcome: 'rejected', reason: 'legacySchemaNotEligible' };

          // Read 3 of 3: the Run document -- consulted both as the ground
          // truth for the state document's own Template/manifest binding
          // (below) and, further down, for the active-Run precondition.
          var runSnap = await tx.get(runPath);
          if (!runSnap.exists) return { outcome: 'requiredDocumentMissing', reason: 'runMissing' };
          if (!M('planRunDocValid')(runSnap.data) || !M('planRunActiveSlotIdOk')(runSnap.data) || !M('planRunDocIdentityOk')(runSnap.data, pkg.ownerUid, pkg.planRunId)) {
            return { outcome: 'documentMalformed', reason: 'runMalformed' };
          }
          var runDoc = runSnap.data;

          // Cross-document binding (Rule/Template/revision/manifest), run
          // BEFORE the classify function, mirroring Finish's own inline
          // identity-check layering (see this function's own header comment
          // above). ANY mismatch here means the state document no longer
          // genuinely corresponds either to the Run's current Template/
          // manifest identity, or to the specific Rule entry the caller
          // claims to be establishing -- never a case this operation
          // resolves by guessing; always a zero-write integrity refusal.
          if (stateData.planTemplateId !== runDoc.planTemplateId || stateData.headRevisionId !== runDoc.headRevisionId) {
            return { outcome: 'crossDocumentBindingMismatch', reason: 'templateOrManifestMismatch' };
          }
          if (stateData.planAssignmentId !== pkg.planAssignmentId || stateData.ruleRevisionId !== pkg.ruleRevisionId || stateData.exerciseId !== pkg.exerciseId) {
            return { outcome: 'crossDocumentBindingMismatch', reason: 'ruleIdentityMismatch' };
          }

          // ROUND 7/8 CORRECTION: `runDoc.status` here is always this
          // transaction's own freshly-read, authoritative value (never a
          // stale UI copy) -- the classify function below now accepts all
          // three canonical PLAN_RUN_STATUSES values ('active', 'complete',
          // 'ended') for a genuinely new attempt (plan-run-model.js's own
          // header/branch comment has the full rationale and trace, across
          // both rounds). Because every read above is inside this same
          // transaction, an active-to-ended OR active-to-complete transition
          // racing a Firestore retry of this same transaction is handled for
          // free: whichever attempt actually commits reads the Run
          // document's real status at that moment, and any of the three
          // legitimate values proceeds. `runDoc.status` was already required
          // to be one of `PLAN_RUN_STATUSES` by `planRunDocValid` above
          // (unchanged) before this call is ever reached, so the classifier's
          // own defensive fallthrough for an unrecognized value is dead code
          // on this real call path -- it exists only for this function's own
          // direct unit tests.
          var decision = M('planRunClassifyTrainingMaxEstablishRequest')({
            stateExists: true, stateValid: true, stateIdentityOk: true,
            stateSchemaVersion: stateData.schemaVersion, stateKindIsTrainingMax: stateData.currentValue.kind === 'trainingMax',
            stateStatus: stateData.status, stateCurrentlyUnresolved: stateData.currentValue.amount === null,
            resolvedAmount: stateData.currentValue.amount, resolvedUnit: stateData.currentValue.unit,
            requestedAmount: pkg.amount, requestedUnit: pkg.unit,
            receiptGuardResult: receiptGuard, runStatus: runDoc.status
          });
          if (decision.outcome !== 'proceed') return decision;

          // Write path -- exactly 2 writes (state + receipt), matching
          // PLAN_RUN_SAFETY_CAPS.maxTrainingMaxEstablishTransactionWrites.
          var now = deps.timestamp();
          var resultRefs = { planRunId: pkg.planRunId, planRuleId: pkg.planRuleId, amount: pkg.amount, unit: pkg.unit };
          var receiptData = { ownerUid: pkg.ownerUid, operationId: pkg.operationId, operationType: 'runProgressionEstablishTrainingMax', preparedPackageHash: actualHash, outcome: 'committed', resultRefs: resultRefs, createdAt: now };
          var stateWriteData = {
            currentValue: { kind: 'trainingMax', amount: pkg.amount, unit: pkg.unit },
            status: 'active', needsManualReviewReason: null, initializationSource: 'manual',
            isCurrentValueUnresolved: false, lastEstablishOperationId: pkg.operationId, updatedAt: now
          };

          var stagedByteWrites = [
            { path: statePath, kind: 'progressionState', data: Object.assign({}, stateData, stateWriteData) },
            { path: receiptPath, kind: 'operation', data: receiptData }
          ];
          var byteBudget = M('planRunCheckStagedTransactionBytes')(stagedByteWrites);
          if (!byteBudget.ok) return { outcome: 'budgetExceeded', reasons: byteBudget.reasons };

          tx.update(statePath, stateWriteData);
          tx.set(receiptPath, receiptData);
          return { outcome: 'committed', resultRefs: resultRefs };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // Read-only status check for the explicit training-max establishment
    // operation, mirroring `fsPlanRunCheckEndStatus`'s own minimal shape
    // exactly (spec Round 2 SS5.8): identity-only input, a single-transaction
    // receipt read, 'confirmedAbsent' when no committed receipt exists yet
    // for this operationId at all (never inferred as a failure -- the
    // operation may simply not have reached the server yet, exactly like
    // every other Check*Status function in this file).
    async function fsPlanRunCheckTrainingMaxEstablishStatus(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var inputCheck = M('planRunValidateCheckTrainingMaxEstablishStatusInput')(pkg);
      if (!inputCheck.ok) return { outcome: 'invalidInput', reason: inputCheck.reason };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var receiptPath = colPath(pkg.ownerUid, 'operations', pkg.operationId);
      try {
        return await deps.transaction(async function (tx) {
          var receiptSnap = await tx.get(receiptPath);
          var receiptValid = receiptSnap.exists && M('planRunOperationDocValid')(receiptSnap.data);
          var receiptIdentityOk = receiptValid && M('planRunOperationIdentityOk')(receiptSnap.data, pkg.ownerUid, pkg.operationId, 'runProgressionEstablishTrainingMax');
          if (!receiptSnap.exists) return { outcome: 'confirmedAbsent' };
          if (!receiptValid || !receiptIdentityOk) return { outcome: 'integrityConflict', reason: 'receiptMalformedOrForeign' };
          var subjectKey = pkg.planRunId + '::' + pkg.planRuleId;
          var receiptSubjectKey = receiptSnap.data.resultRefs.planRunId + '::' + receiptSnap.data.resultRefs.planRuleId;
          if (receiptSubjectKey !== subjectKey) return { outcome: 'confirmedAbsent' };
          return { outcome: 'committed', resultRefs: receiptSnap.data.resultRefs };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // SLICE 1 ADDITION -- LIST ACTIVE RUNS (spec Round 3 §3A.2, corrected
    // Round 4 §3A.2 Finding 8: `unavailable` -- and any other thrown,
    // retryable SDK failure -- is THROWN via classifyRunTransactionFailure,
    // never returned as a domain outcome literal; this function's returned
    // outcome vocabulary is exactly 'ok' / 'integrityConflict' /
    // 'invalidCursor' / 'invalidInput'). Read-only: no `deps.transaction`,
    // `deps.updateDoc`, or any write-capable dependency method is called
    // anywhere in this function. Gated by disabledGate() first, matching
    // every other exported function in this file (including this file's own
    // pure read-status checks), per this file's own established convention.
    //
    // NOT YET IMPLEMENTED / OUT OF SCOPE THIS SLICE (disclosed in the
    // implementation report): `fsPlanRunResolveActiveSlot`. Its own Round 2
    // §3A.3 "Purpose" names only two use cases (a Start-eligibility advisory
    // check, and a "Go to Active Run" affordance on the PLAN editor) -- both
    // Start-adjacent, and Start itself is a firm exclusion of this slice.
    // =========================================================================
    async function fsPlanRunListActiveRuns(ownerUid, opts) {
      disabledGate();
      // Shape/owner validation first, zero I/O on any failure -- matching
      // every existing function's own ordering discipline. No dedicated
      // `planRunValidateListActiveRunsInput` pure validator exists in, or is
      // specified by, the traced round text for this function (unlike, e.g.,
      // `planRunValidateCheckEndStatusInput` above) -- this inline check is
      // this slice's own judgment call, disclosed in the report, following
      // the same shape-then-ownerUid ordering every other function uses.
      if (!M('planRunIsId')(ownerUid)) return { outcome: 'invalidInput', reason: 'malformedOwnerUid' };
      if (ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var o = opts || {};
      if (!M('planRunIsPlainObject')(o)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var cursorInput = (o.cursor === undefined) ? null : o.cursor;
      if (cursorInput !== null && typeof cursorInput !== 'string') {
        return { outcome: 'invalidInput', reason: 'malformedInput' };
      }

      // §3A.2.4: page size 20 -- an operational default, not an enforced
      // completeness cap (no accepted invariant bounds the total number of
      // concurrently active Runs across different Templates).
      var PAGE_SIZE = 20;

      // §3A.2.6: cursor validation and owner binding happen BEFORE any
      // Firestore I/O -- a malformed, wrong-version, or foreign-owner cursor
      // never reaches a real query.
      if (cursorInput !== null && deps.decodeCursor(cursorInput, ownerUid).invalid) {
        return { outcome: 'invalidCursor' };
      }

      var page;
      try {
        // §3A.2.2 (Round 4, corrected): exactly ONE call to
        // deps.queryActiveRunsPage per invocation that reaches this point --
        // one Firestore query operation (internally fetching at most
        // PAGE_SIZE+1 = 21 documents to detect a further page without a
        // second round trip), never up to 21 separate reads.
        page = await deps.queryActiveRunsPage(ownerUid, { limit: PAGE_SIZE, cursor: cursorInput });
      } catch (err) {
        throw classifyRunTransactionFailure(err);
      }

      var docValid = M('planRunDocValid');
      var slotOk = M('planRunActiveSlotIdOk');
      var clone = M('planRunDeepClone');
      var runs = [];
      for (var i = 0; i < page.docs.length; i++) {
        var data = page.docs[i].data;
        // §3A.2.1: fail-closed per page -- ANY single malformed or foreign
        // document anywhere in the fetched page fails the ENTIRE page as an
        // integrity conflict. No partial `runs` array is ever returned as if
        // it were complete, and no already-passing document from this same
        // page is included alongside the conflict outcome.
        if (!docValid(data) || !slotOk(data) || data.ownerUid !== ownerUid) {
          return { outcome: 'integrityConflict', reason: 'malformedOrForeignActiveRun' };
        }
        // No explicit "projected fields" list is specified for this
        // function's `runs` array (unlike §3A.3.4's explicit discussion for
        // `fsPlanRunReadForDisplay`) -- this slice's judgment call, disclosed
        // in the report, is to return the full validated Run document
        // (deep-cloned, never a live driver reference) rather than inventing
        // an undocumented trimmed projection.
        runs.push(clone(data));
      }

      return {
        outcome: 'ok',
        runs: runs,
        hasMore: !!page.hasMore,
        nextCursor: page.hasMore ? page.lastCursor : null
      };
    }

    // =========================================================================
    // SLICE 1 ADDITION -- READ FOR DISPLAY (spec Round 3 §3A.3, full 9-step
    // algorithm and 11-literal outcome enumeration; step 7 corrected Round 6
    // §3A.3.2 to call the shared `planRunOccurrenceRunBindingOk` helper
    // instead of an inline four-field OR-check -- confirmed by Round 6's own
    // direct re-inspection to be a pure refactor with no behavior change at
    // this call site). Read-only: exactly 2 `deps.getDoc` reads on every
    // reachable path except an input-validation failure (0 reads); never
    // writes. Gated by disabledGate() first.
    // =========================================================================
    // =========================================================================
    // PROGRESSION SERIES FOUNDATION -- read the CURRENT series values a
    // Session's series-linked Rules resolve from. Read-only (zero writes).
    // Called every time a Session is opened in the logger, so it always sees
    // the latest successfully committed series value. `occurrence` is the
    // already-verified occurrence document (fsPlanRunReadForDisplay); every
    // series it links to is read fresh and must be a structurally valid,
    // identity-correct series state that names THIS Session's own
    // assignment/rule as its member -- otherwise the Session is refused
    // honestly (never guessed from earlier workouts).
    //   { outcome: 'verified', valuesByRuleId: { planRuleId: { seriesId,
    //       seriesName, valueKind, currentValue, status, needsManualReviewReason } } }
    //   { outcome: 'noSeries' }  -- this Session has no series-linked Rule
    //   { outcome: 'seriesStateMissing' | 'seriesStateMalformed' |
    //       'seriesMembershipMismatch' | 'invalidInput', reason? }
    // =========================================================================
    async function fsPlanRunReadSeriesForOccurrence(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var ownerUid = pkg.ownerUid, planRunId = pkg.planRunId, occ = pkg.occurrence;
      if (!M('planRunIsId')(ownerUid) || !M('planRunIsId')(planRunId)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      if (!M('planRunOccurrenceDocValid')(occ) || !M('planRunOccurrenceIdentityOk')(occ, ownerUid, planRunId, occ.occurrenceId)) {
        return { outcome: 'invalidInput', reason: 'occurrenceMalformed' };
      }
      var linked = [];
      occ.assignments.forEach(function (a) {
        a.rules.forEach(function (rl) {
          var sid = M('planRunRuleEntrySeriesId')(rl);
          if (sid !== null && rl.enabled) linked.push({ assignment: a, rule: rl, seriesId: sid });
        });
      });
      if (!linked.length) return { outcome: 'noSeries' };
      if (!M('planProgressionSeriesFeatureEnabled')()) return { outcome: 'invalidInput', reason: 'progressionSeriesRequiresFeatureBuild' };
      var valuesByRuleId = {};
      for (var i = 0; i < linked.length; i++) {
        var L = linked[i];
        var raw;
        try {
          raw = await deps.getDoc(colPath(ownerUid, 'seriesState', M('planRunBuildSeriesStateId')(planRunId, L.seriesId)));
        } catch (err) { throw classifyRunTransactionFailure(err); }
        if (!raw.exists) return { outcome: 'seriesStateMissing', reason: L.seriesId };
        if (!M('planRunSeriesStateDocValid')(raw.data) || !M('planRunSeriesStateIdentityOk')(raw.data, ownerUid, planRunId, L.seriesId)) {
          return { outcome: 'seriesStateMalformed', reason: L.seriesId };
        }
        if (!M('planRunSeriesMemberMatches')(raw.data, occ, L.assignment, L.rule) ||
            raw.data.valueKind !== M('planRunValueKindForAdjustment')(L.rule.adjustmentType)) {
          return { outcome: 'seriesMembershipMismatch', reason: L.seriesId };
        }
        valuesByRuleId[L.rule.planRuleId] = {
          seriesId: raw.data.seriesId, seriesName: raw.data.seriesName, valueKind: raw.data.valueKind,
          // RECOMMENDED REPLACEMENTS: the exercise this Session opens with for
          // the series (the Run's replacement, if one is durable), and whether
          // any LATER member Session is still unfinished (only then is
          // "Replace for this active Run" meaningful).
          activeExerciseId: M('planRunSeriesActiveExerciseId')(raw.data),
          hasFutureMember: raw.data.memberOccurrenceIds.some(function (o) { return o !== occ.occurrenceId && raw.data.appliedOccurrenceIds.indexOf(o) === -1; }),
          currentValue: { kind: raw.data.currentValue.kind, amount: raw.data.currentValue.amount, unit: raw.data.currentValue.unit },
          status: raw.data.status, needsManualReviewReason: raw.data.needsManualReviewReason,
          // FAILURE RECOMMENDATIONS (absent fields -> nothing changes):
          scheduleOverride: M('planRunDeepClone')(M('planRunFailureScheduleOverride')(raw.data, occ.occurrenceId)),
          temporaryAdjustments: M('planRunDeepClone')(raw.data.temporaryAdjustments || []),
          loadAdjustments: M('planRunDeepClone')(raw.data.loadAdjustments || []),
          pendingDecisionIds: (raw.data.progressionDecisions || []).filter(function (d) { return d.status === 'pending'; }).map(function (d) { return d.decisionId; }),
          // What each waiting decision is, so the held Session can explain
          // what it will use after accepting or declining.
          pendingDecisions: (raw.data.progressionDecisions || []).filter(function (d) { return d.status === 'pending'; }).map(function (d) {
            return { decisionId: d.decisionId, kind: d.kind, workoutId: d.workoutId, valueAtEvaluation: M('planRunDeepClone')(d.valueAtEvaluation), proposedValue: d.proposal ? M('planRunDeepClone')(d.proposal.proposedValue) : null };
          })
        };
      }
      return { outcome: 'verified', valuesByRuleId: valuesByRuleId };
    }

    // =========================================================================
    // STARTING-LOAD RESOLUTION -- every committed progression reference a
    // Session's enabled Rules resolve from: the series values (exactly as
    // fsPlanRunReadSeriesForOccurrence reads them, unchanged) PLUS each
    // standalone (not series-linked) Rule's own per-Run state document.
    // Read-only (zero writes). Each standalone state must be a valid
    // document of either schema version, for THIS owner/Run/Rule, naming
    // THIS Session's assignment and exercise, and holding the value kind the
    // Rule's adjustment uses -- otherwise the Session is refused honestly,
    // like a series (never guessed).
    //   { outcome: 'verified', seriesValuesByRuleId: {...} | null,
    //     ruleValuesByRuleId: { planRuleId: { stateKind: 'rule', valueKind,
    //       currentValue, status, needsManualReviewReason,
    //       temporaryAdjustments, loadAdjustments, pendingDecisionIds } } }
    //   { outcome: 'noReferences' }  -- no enabled Rule in this Session
    //   any series failure outcome, or
    //   { outcome: 'ruleStateMissing' | 'ruleStateMalformed' |
    //       'ruleStateMismatch' | 'invalidInput', reason? }
    // =========================================================================
    async function fsPlanRunReadReferencesForOccurrence(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var ownerUid = pkg.ownerUid, planRunId = pkg.planRunId, occ = pkg.occurrence;
      if (!M('planRunIsId')(ownerUid) || !M('planRunIsId')(planRunId)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      if (!M('planRunOccurrenceDocValid')(occ) || !M('planRunOccurrenceIdentityOk')(occ, ownerUid, planRunId, occ.occurrenceId)) {
        return { outcome: 'invalidInput', reason: 'occurrenceMalformed' };
      }
      var standalone = [], anyEnabled = false;
      occ.assignments.forEach(function (a) {
        a.rules.forEach(function (rl) {
          if (!rl.enabled) return;
          anyEnabled = true;
          if (M('planRunRuleEntrySeriesId')(rl) === null) standalone.push({ assignment: a, rule: rl });
        });
      });
      // FIXED PERCENTAGE REFERENCES: read alongside the progression values.
      var fxOn = typeof fxRefsUsedByAssignments === 'function';
      var fxOwnHere = fxOn ? M('fxRefsUsedByAssignments')(occ.assignments) : [];
      if (!anyEnabled && !fxOwnHere.length) return { outcome: 'noReferences' };
      var series = anyEnabled ? await fsPlanRunReadSeriesForOccurrence(pkg) : { outcome: 'noSeries' };
      if (series.outcome !== 'verified' && series.outcome !== 'noSeries') return series;
      // REVISION 2: the references this Session uses are those of the sets it
      // will RUN -- including sets Repeat Prescription moved into it (the
      // same choice the logger makes: the first enabled series Rule of an
      // assignment with a moved-in prescription).
      var fxUsedHere = fxOwnHere;
      if (fxOn && series.outcome === 'verified') {
        var vbr = series.valuesByRuleId;
        fxUsedHere = M('fxRefsUsedByAssignments')(occ.assignments.map(function (a) {
          for (var q = 0; q < a.rules.length; q++) {
            var v = a.rules[q].enabled ? vbr[a.rules[q].planRuleId] : null;
            if (v && v.scheduleOverride) return { exerciseId: a.exerciseId, orderedSets: v.scheduleOverride.orderedSets };
          }
          return a;
        }));
      }
      var fixedRefs = null;
      if (fxUsedHere.length) {
        fixedRefs = await fsPlanRunReadFixedRefsForOccurrence(ownerUid, planRunId, occ, fxUsedHere);
        if (fixedRefs.outcome !== 'verified') return fixedRefs;
      }
      if (!anyEnabled) return { outcome: 'verified', seriesValuesByRuleId: null, ruleValuesByRuleId: {}, fixedRefs: fixedRefs };
      var ruleValuesByRuleId = {};
      for (var i = 0; i < standalone.length; i++) {
        var S = standalone[i];
        var raw;
        try {
          raw = await deps.getDoc(colPath(ownerUid, 'progressionState', M('planRunBuildRuleStateId')(planRunId, S.rule.planRuleId)));
        } catch (err) { throw classifyRunTransactionFailure(err); }
        if (!raw.exists) return { outcome: 'ruleStateMissing', reason: S.rule.planRuleId };
        var d = raw.data;
        if (!M('planRunProgressionStateDocValidAnyVersion')(d) || !M('planRunStateIdentityOk')(d, ownerUid, planRunId, S.rule.planRuleId)) {
          return { outcome: 'ruleStateMalformed', reason: S.rule.planRuleId };
        }
        if (d.planAssignmentId !== S.assignment.planAssignmentId || d.exerciseId !== S.assignment.exerciseId ||
            d.currentValue.kind !== M('planRunValueKindForAdjustment')(S.rule.adjustmentType)) {
          return { outcome: 'ruleStateMismatch', reason: S.rule.planRuleId };
        }
        ruleValuesByRuleId[S.rule.planRuleId] = {
          stateKind: 'rule', valueKind: d.currentValue.kind,
          currentValue: { kind: d.currentValue.kind, amount: d.currentValue.amount, unit: d.currentValue.unit },
          status: d.status, needsManualReviewReason: d.needsManualReviewReason,
          temporaryAdjustments: M('planRunDeepClone')(d.temporaryAdjustments || []),
          loadAdjustments: M('planRunDeepClone')(d.loadAdjustments || []),
          pendingDecisionIds: (d.progressionDecisions || []).filter(function (x) { return x.status === 'pending'; }).map(function (x) { return x.decisionId; })
        };
      }
      return { outcome: 'verified', seriesValuesByRuleId: series.outcome === 'verified' ? series.valuesByRuleId : null, ruleValuesByRuleId: ruleValuesByRuleId, fixedRefs: fixedRefs };
    }

    // =========================================================================
    // FIXED PERCENTAGE REFERENCES -- reads and the explicit change.
    // =========================================================================
    // The values one Session resolves its Estimated 1RM / 1RM sets from:
    //  - a STARTED Session (inProgress): ONLY its start stamp. No stamp (it was
    //    started by an older build), or a stamp without this reference ->
    //    that reference is unavailable (blank), never the current value;
    //  - a not-started Session (pending): the current reference value.
    // A Run started before this feature has none of its references: they are
    // unavailable ('notRecorded') and the sets stay blank, exactly as before.
    //   { outcome: 'verified', byKey: {key: {amount, unit, version, from}}, unavailable: {key: reason} }
    //   { outcome: 'fixedReferenceMalformed' | 'sessionStampMalformed', reason }
    async function fsPlanRunReadFixedRefsForOccurrence(ownerUid, planRunId, occ, used) {
      var byKey = {}, unavailable = {};
      var stamp = null;
      try {
        if (occ.status === 'inProgress') {
          var st = await deps.getDoc(colPath(ownerUid, 'sessionReferenceStamp', occ.occurrenceId));
          if (st.exists) {
            if (!M('fxStampDocValid')(st.data) || st.data.ownerUid !== ownerUid || st.data.planRunId !== planRunId || st.data.occurrenceId !== occ.occurrenceId) {
              return { outcome: 'sessionStampMalformed', reason: occ.occurrenceId };
            }
            stamp = st.data;
          }
        }
        // REVISION 1: a not-started Session uses a reference only if its
        // requirement (recorded at Start) lists it.
        var reqIds = null;
        if (occ.status !== 'inProgress') {
          var rq = await deps.getDoc(colPath(ownerUid, 'sessionReferenceRequirement', occ.occurrenceId));
          if (rq.exists) {
            if (!M('fxRequirementDocValid')(rq.data) || rq.data.ownerUid !== ownerUid || rq.data.planRunId !== planRunId || rq.data.occurrenceId !== occ.occurrenceId) {
              return { outcome: 'sessionRequirementMalformed', reason: occ.occurrenceId };
            }
            reqIds = rq.data.referenceIds;
          }
        }
        for (var i = 0; i < used.length; i++) {
          var u = used[i], key = M('fxKey')(u.exerciseId, u.kind);
          var rid = M('fxBuildReferenceId')(planRunId, u.exerciseId, u.kind);
          if (!rid) { unavailable[key] = 'unreadable'; continue; }
          if (occ.status === 'inProgress') {
            var e = stamp ? stamp.entries.filter(function (x) { return x.referenceId === rid; })[0] : null;
            if (!e || e.exerciseId !== u.exerciseId || e.referenceKind !== u.kind) { unavailable[key] = stamp ? 'notInStamp' : 'startedWithoutStamp'; continue; }
            byKey[key] = { amount: e.amount, unit: e.unit, version: e.version, from: 'stamp' };
            continue;
          }
          if (!reqIds || reqIds.indexOf(rid) === -1) { unavailable[key] = 'notRecorded'; continue; }
          var d = await deps.getDoc(colPath(ownerUid, 'fixedReference', rid));
          if (!d.exists) { unavailable[key] = 'notRecorded'; continue; }
          if (!M('fxRefDocValid')(d.data) || !M('fxRefDocIdentityOk')(d.data, ownerUid, planRunId, u.exerciseId, u.kind, rid)) return { outcome: 'fixedReferenceMalformed', reason: key };
          byKey[key] = { amount: d.data.currentValue.amount, unit: d.data.currentValue.unit, version: d.data.version, from: 'current' };
        }
      } catch (err) { throw classifyRunTransactionFailure(err); }
      return { outcome: 'verified', byKey: byKey, unavailable: unavailable };
    }

    // Every fixed reference of one Run (the Run's "Fixed references" screen).
    //   { outcome: 'verified', references: [doc...] } | { outcome: 'invalidInput'|'documentMalformed', reason }
    async function fsPlanRunListFixedReferences(input) {
      disabledGate();
      if (!M('planRunIsPlainObject')(input) || !M('planRunIsId')(input.ownerUid) || !M('planRunIsId')(input.planRunId)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (input.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var docs;
      try { docs = await deps.queryFixedReferencesForRun(input.ownerUid, input.planRunId); }
      catch (err) { throw classifyRunTransactionFailure(err); }
      var out = [];
      for (var i = 0; i < docs.length; i++) {
        var d = docs[i];
        var rid = d && M('fxBuildReferenceId')(input.planRunId, d.exerciseId, d.referenceKind);
        if (!M('fxRefDocValid')(d) || !M('fxRefDocIdentityOk')(d, input.ownerUid, input.planRunId, d.exerciseId, d.referenceKind, rid)) return { outcome: 'documentMalformed', reason: 'fixedReferenceMalformed' };
        out.push(M('planRunDeepClone')(d));
      }
      return { outcome: 'verified', references: out };
    }

    // The explicit change. Expected-version check: a change made from another
    // device since this screen read the value is never overwritten. Retrying
    // the same operationId after a lost reply is recognised ('alreadyApplied')
    // only when the stored value is exactly what that attempt sent.
    // REVISION 1: `priorOperationIds` lists this editor's earlier attempts
    // whose replies were never confirmed. If the stored reference was last
    // written by one of them, that earlier attempt DID commit: the result is
    // 'earlierAttemptApplied' with the stored value, and nothing is written --
    // the newer input is not saved by this call (the screen says so and
    // offers to save it as a new change). Every success carries the stored
    // value (`current`), so the screen never reports a value it didn't read back.
    // Writes ONLY the reference document -- never a workout, Session,
    // decision, progression state or stamp.
    //   input: { operationId, priorOperationIds, ownerUid, planRunId, exerciseId, referenceKind, expectedVersion, amount, unit, source }
    //   -> committed {current} | alreadyApplied {current} | earlierAttemptApplied {current, appliedOperationId} |
    //      changedElsewhere {current} | operationReused | runNotActive | invalidInput | requiredDocumentMissing | documentMalformed
    async function fsPlanRunChangeFixedReference(input) {
      disabledGate();
      if (!M('planRunIsPlainObject')(input)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var keys = ['operationId', 'priorOperationIds', 'ownerUid', 'planRunId', 'exerciseId', 'referenceKind', 'expectedVersion', 'amount', 'unit', 'source'];
      if (Object.keys(input).length !== keys.length || keys.some(function (k) { return !Object.prototype.hasOwnProperty.call(input, k); })) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (!M('planRunIsId')(input.operationId) || !M('planRunIsId')(input.ownerUid) || !M('planRunIsId')(input.planRunId)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (input.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (!Array.isArray(input.priorOperationIds) || input.priorOperationIds.length > M('PLAN_FIXED_REF_MAX_PRIOR_ATTEMPTS') ||
          input.priorOperationIds.some(function (x) { return !M('planRunIsId')(x) || x === input.operationId; })) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (!M('fxStartEntryValid')({ exerciseId: input.exerciseId, referenceKind: input.referenceKind, amount: input.amount, unit: input.unit, source: input.source })) return { outcome: 'invalidInput', reason: 'malformedValue' };
      var rid = M('fxBuildReferenceId')(input.planRunId, input.exerciseId, input.referenceKind);
      if (!rid) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var refPath = colPath(input.ownerUid, 'fixedReference', rid), runPath = colPath(input.ownerUid, 'runs', input.planRunId);
      try {
        return await deps.transaction(async function (tx) {
          var runSnap = await tx.get(runPath);
          var refSnap = await tx.get(refPath);
          if (!runSnap.exists) return { outcome: 'requiredDocumentMissing', reason: 'runMissing' };
          if (!M('planRunDocValid')(runSnap.data) || !M('planRunDocIdentityOk')(runSnap.data, input.ownerUid, input.planRunId)) return { outcome: 'documentMalformed', reason: 'runMalformed' };
          if (!refSnap.exists) return { outcome: 'requiredDocumentMissing', reason: 'fixedReferenceMissing' };
          var d = refSnap.data;
          if (!M('fxRefDocValid')(d) || !M('fxRefDocIdentityOk')(d, input.ownerUid, input.planRunId, input.exerciseId, input.referenceKind, rid)) return { outcome: 'documentMalformed', reason: 'fixedReferenceMalformed' };
          var cur = { version: d.version, amount: d.currentValue.amount, unit: d.currentValue.unit, source: M('planRunDeepClone')(d.source), lastOperationId: d.lastOperationId };
          if (d.lastOperationId === input.operationId) {
            // This very attempt committed earlier (its reply was lost) --
            // recognised only if what is stored is exactly what it sent.
            if (d.currentValue.amount === input.amount && d.currentValue.unit === input.unit && M('fxCanon')(d.source) === M('fxCanon')(input.source)) return { outcome: 'alreadyApplied', current: cur };
            return { outcome: 'operationReused', current: cur };
          }
          if (input.priorOperationIds.indexOf(d.lastOperationId) !== -1) return { outcome: 'earlierAttemptApplied', current: cur, appliedOperationId: d.lastOperationId };
          if (runSnap.data.status !== 'active') return { outcome: 'runNotActive' };
          if (d.version !== input.expectedVersion) return { outcome: 'changedElsewhere', current: cur };
          var ts = deps.serverTimestamp ? deps.serverTimestamp() : deps.timestamp();
          var next = { version: d.version + 1, currentValue: { amount: input.amount, unit: input.unit }, source: M('planRunDeepClone')(input.source), lastOperationId: input.operationId, updatedAt: ts };
          tx.update(refPath, next);
          return { outcome: 'committed', current: { version: next.version, amount: input.amount, unit: input.unit, source: M('planRunDeepClone')(input.source), lastOperationId: input.operationId } };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // FAILURE RECOMMENDATIONS -- decision reads and the decision write.
    // =========================================================================
    // Decision times are written with the server's own time (the database
    // Rules require it); validation above used the local `now` in its place.
    function frStripMarks(data) {
      if (!data || !Object.prototype.hasOwnProperty.call(data, '__serverMarks')) return data;
      var out = Object.assign({}, data); delete out.__serverMarks; return out;
    }
    function frWithServerTimes(data, marks) {
      var out = frStripMarks(data);
      if (!marks || !marks.length || !out.decisionTimes) return out;
      var ts = deps.serverTimestamp ? deps.serverTimestamp() : null;
      if (!ts) return out;
      var times = Object.assign({}, out.decisionTimes);
      marks.forEach(function (m) { times[m.id] = Object.assign({}, times[m.id]); times[m.id][m.field] = ts; });
      return Object.assign({}, out, { decisionTimes: times });
    }
    function frStatePath(ownerUid, planRunId, stateKind, key) {
      return stateKind === 'series'
        ? colPath(ownerUid, 'seriesState', M('planRunBuildSeriesStateId')(planRunId, key))
        : colPath(ownerUid, 'progressionState', M('planRunBuildRuleStateId')(planRunId, key));
    }
    function frStateValid(stateKind, data, ownerUid, planRunId, key) {
      return stateKind === 'series'
        ? (M('planRunSeriesStateDocValid')(data) && M('planRunSeriesStateIdentityOk')(data, ownerUid, planRunId, key))
        : (M('planRunProgressionStateDocValidAnyVersion')(data) && M('planRunStateIdentityOk')(data, ownerUid, planRunId, key));
    }
    // Every decision recorded for a Run (pending first). The caller passes
    // the Run's known Session ids (its finished workouts + remaining list);
    // only plain document reads are used -- no new query or index.
    async function fsPlanRunListFailureDecisions(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg) || !M('planRunIsId')(pkg.ownerUid) || !M('planRunIsId')(pkg.planRunId) || !Array.isArray(pkg.occurrenceIds)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var ownerUid = pkg.ownerUid, planRunId = pkg.planRunId;
      try {
        var runRaw = await deps.getDoc(colPath(ownerUid, 'runs', planRunId));
        if (!runRaw.exists || !M('planRunDocValid')(runRaw.data) || runRaw.data.ownerUid !== ownerUid) return { outcome: 'runUnavailable' };
        var occIds = pkg.occurrenceIds.concat(runRaw.data.remainingOccurrenceIds).filter(function (o, i, arr) { return M('planRunIsId')(o) && arr.indexOf(o) === i; });
        var targets = {}, names = {}, occDocs = {};
        for (var i = 0; i < occIds.length; i++) {
          var oRaw = await deps.getDoc(colPath(ownerUid, 'occurrences', occIds[i]));
          if (!oRaw.exists || !M('planRunOccurrenceDocValid')(oRaw.data) || !M('planRunOccurrenceIdentityOk')(oRaw.data, ownerUid, planRunId, occIds[i])) continue;
          names[occIds[i]] = oRaw.data.nameSnapshot; occDocs[occIds[i]] = oRaw.data;
          oRaw.data.assignments.forEach(function (a) {
            a.rules.forEach(function (rl) {
              if (!rl.enabled || (!Object.prototype.hasOwnProperty.call(rl, 'failureRecommendation') && rl.successRequiresApproval !== true)) return;
              var sid = M('planRunRuleEntrySeriesId')(rl);
              var t = sid !== null ? { stateKind: 'series', key: sid } : { stateKind: 'rule', key: rl.planRuleId };
              targets[t.stateKind + ':' + t.key] = Object.assign(t, { exerciseId: a.exerciseId });
            });
          });
        }
        var out = [];
        var keys = Object.keys(targets);
        for (var k = 0; k < keys.length; k++) {
          var t = targets[keys[k]];
          var sRaw = await deps.getDoc(frStatePath(ownerUid, planRunId, t.stateKind, t.key));
          if (!sRaw.exists || !frStateValid(t.stateKind, sRaw.data, ownerUid, planRunId, t.key)) continue;
          (sRaw.data.progressionDecisions || []).forEach(function (d) {
            // The exercise is named only when verified against the state and
            // the deciding Session's prescription (else the screens show
            // "Exercise name unavailable").
            var exv = frDecisionExercise(t.stateKind, t.key, sRaw.data, occDocs[d.occurrenceId] || null);
            out.push({ stateKind: t.stateKind, key: t.key, exerciseId: exv.exerciseId, exerciseVerified: exv.verified, exerciseReason: exv.verified ? null : exv.reason, seriesName: t.stateKind === 'series' ? sRaw.data.seriesName : null, decision: M('planRunDeepClone')(d), occurrenceName: names[d.occurrenceId] || null });
          });
        }
        out.sort(function (a, b) { return (a.decision.status === 'pending' ? 0 : 1) - (b.decision.status === 'pending' ? 0 : 1); });
        return { outcome: 'verified', decisions: out, run: M('planRunDeepClone')(runRaw.data) };
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }
    // FINAL-SESSION INCREASE DISCOVERY (follow-up 1, revision 3). Every
    // increase still waiting on a COMPLETED Run of this account, found on the
    // server (never from this device's own memory or workout list):
    //   1. the account's completed Runs (status == 'complete'), paged by
    //      document id, 100 at a time;
    //   2. their series and rule states, 10 Runs per query (planRunId in [...]).
    // Only equality / 'in' filters on single fields plus the document id are
    // used, so Firestore's automatic single-field indexes serve every query
    // (no composite index, no rules change). Every query is read from the
    // server, not the device cache, so a result is only 'verified' when the
    // whole account was really checked; any failure throws (the caller keeps
    // the gate and offers Try again). pkg.planRunIds (optional) limits the
    // check to those Runs (each still read from the server).
    async function fsPlanRunListFinalSessionIncreases(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg) || !M('planRunIsId')(pkg.ownerUid)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.planRunIds !== undefined && (!Array.isArray(pkg.planRunIds) || !pkg.planRunIds.every(function (x) { return M('planRunIsId')(x); }))) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var ownerUid = pkg.ownerUid;
      try {
        var runs = {};
        var keepRun = function (d) {
          if (d && d.data && M('planRunDocValid')(d.data) && d.data.ownerUid === ownerUid && d.data.planRunId === d.id && d.data.status === 'complete') runs[d.id] = d.data;
        };
        if (pkg.planRunIds) {
          for (var r0 = 0; r0 < pkg.planRunIds.length; r0++) {
            var one = await deps.getDocFromServer(colPath(ownerUid, 'runs', pkg.planRunIds[r0]));
            if (one.exists) keepRun({ id: pkg.planRunIds[r0], data: one.data });
          }
        } else {
          var after = null;
          for (;;) {
            var page = await deps.queryCompletedRunsPage(ownerUid, { limit: 100, afterId: after });
            page.docs.forEach(keepRun);
            if (!page.hasMore) break;
            after = page.docs[page.docs.length - 1].id;
          }
        }
        var runIds = Object.keys(runs).sort();
        var items = [], statesChecked = 0;
        for (var c = 0; c < runIds.length; c += 10) {
          var chunk = runIds.slice(c, c + 10);
          for (var kk = 0; kk < 2; kk++) {
            var stateKind = kk === 0 ? 'series' : 'rule';
            var docs = await deps.queryRunStatesForRuns(ownerUid, stateKind === 'series' ? 'seriesState' : 'progressionState', chunk);
            for (var j = 0; j < docs.length; j++) {
              var data = docs[j].data;
              if (!data || chunk.indexOf(data.planRunId) === -1) continue;
              var key = stateKind === 'series' ? data.seriesId : data.planRuleId;
              if (!M('planRunIsId')(key) || !frStateValid(stateKind, data, ownerUid, data.planRunId, key)) continue;
              if (frStatePath(ownerUid, data.planRunId, stateKind, key) !== colPath(ownerUid, stateKind === 'series' ? 'seriesState' : 'progressionState', docs[j].id)) continue;
              statesChecked++;
              var pend = (data.progressionDecisions || []).filter(function (d) { return d && d.status === 'pending' && d.kind === 'success'; });
              for (var q = 0; q < pend.length; q++) {
                var occName = null, occDoc = null;
                var oRaw = await deps.getDocFromServer(colPath(ownerUid, 'occurrences', pend[q].occurrenceId));
                if (oRaw.exists && M('planRunOccurrenceDocValid')(oRaw.data) && M('planRunOccurrenceIdentityOk')(oRaw.data, ownerUid, data.planRunId, pend[q].occurrenceId)) { occDoc = oRaw.data; occName = oRaw.data.nameSnapshot; }
                var exv = frDecisionExercise(stateKind, key, data, occDoc);
                items.push({ planRunId: data.planRunId, runName: runs[data.planRunId].nameSnapshot || null, completedAt: runs[data.planRunId].completedAt || null, stateKind: stateKind, key: key, exerciseId: exv.exerciseId, exerciseVerified: exv.verified, exerciseReason: exv.verified ? null : exv.reason, seriesName: stateKind === 'series' ? data.seriesName : null, decision: M('planRunDeepClone')(pend[q]), occurrenceName: occName });
              }
            }
          }
        }
        // Oldest completed Run first.
        items.sort(function (a, b) { var ta = a.completedAt && a.completedAt.toMillis ? a.completedAt.toMillis() : 0, tb = b.completedAt && b.completedAt.toMillis ? b.completedAt.toMillis() : 0; return ta - tb || (a.planRunId < b.planRunId ? -1 : a.planRunId > b.planRunId ? 1 : 0); });
        items.forEach(function (it) { delete it.completedAt; });
        return { outcome: 'verified', items: items, runsChecked: runIds.length, statesChecked: statesChecked };
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }
    // THE EXERCISE OF ONE DECISION (final-session name fix). Established only
    // when the saved progression state and the prescription of the Session
    // that made the decision agree:
    //   series -> the Session's assignment whose rule belongs to the series;
    //   rule   -> the Session's assignment with the state's planAssignmentId
    //             carrying the (non-series) rule;
    // and that assignment's exerciseId equals the state's exerciseId.
    // Otherwise no exercise is named (never a guess):
    //   { verified: true, exerciseId } |
    //   { verified: false, exerciseId: null, reason: 'occurrenceUnavailable' | 'prescriptionMissing' | 'mismatch' }
    function frDecisionExercise(stateKind, key, state, occurrenceDoc) {
      if (!occurrenceDoc || !Array.isArray(occurrenceDoc.assignments)) return { verified: false, exerciseId: null, reason: 'occurrenceUnavailable' };
      var found = null;
      occurrenceDoc.assignments.forEach(function (a) {
        if (found || !a || !Array.isArray(a.rules)) return;
        if (stateKind === 'rule' && a.planAssignmentId !== state.planAssignmentId) return;
        var hit = a.rules.some(function (rl) {
          var sid = M('planRunRuleEntrySeriesId')(rl);
          return stateKind === 'series' ? sid === key : (sid === null && rl && rl.planRuleId === key);
        });
        if (hit) found = a;
      });
      if (!found || !M('planRunIsId')(found.exerciseId)) return { verified: false, exerciseId: null, reason: 'prescriptionMissing' };
      if (found.exerciseId !== state.exerciseId) return { verified: false, exerciseId: null, reason: 'mismatch' };
      return { verified: true, exerciseId: found.exerciseId };
    }
    // Shared by the context read and the decision write: loads everything
    // the planner needs for one decision.
    async function frLoadContext(get, pkg) {
      var runRaw = await get(colPath(pkg.ownerUid, 'runs', pkg.planRunId));
      if (!runRaw.exists || !M('planRunDocValid')(runRaw.data) || runRaw.data.ownerUid !== pkg.ownerUid) return { error: { outcome: 'runUnavailable' } };
      var path = frStatePath(pkg.ownerUid, pkg.planRunId, pkg.stateKind, pkg.key);
      var sRaw = await get(path);
      if (!sRaw.exists || !frStateValid(pkg.stateKind, sRaw.data, pkg.ownerUid, pkg.planRunId, pkg.key)) return { error: { outcome: 'stateUnavailable' } };
      var state = sRaw.data;
      var entry = (state.progressionDecisions || []).filter(function (d) { return d.decisionId === pkg.decisionId; })[0];
      if (!entry) return { error: { outcome: 'decisionMissing' } };
      var run = runRaw.data;
      var memberOccurrences = {}, successIncrease = null;
      var missedRaw = await get(colPath(pkg.ownerUid, 'occurrences', entry.occurrenceId));
      var missed = (missedRaw.exists && M('planRunOccurrenceDocValid')(missedRaw.data)) ? missedRaw.data : null;
      if (pkg.stateKind === 'series') {
        var later = M('planRunFailureLaterMembers')(state, entry.occurrenceId, run.remainingOccurrenceIds);
        for (var i = 0; i < later.length; i++) {
          var oRaw = await get(colPath(pkg.ownerUid, 'occurrences', later[i]));
          if (oRaw.exists && M('planRunOccurrenceDocValid')(oRaw.data) && M('planRunOccurrenceIdentityOk')(oRaw.data, pkg.ownerUid, pkg.planRunId, later[i])) memberOccurrences[later[i]] = oRaw.data;
        }
        if (later.length && memberOccurrences[later[0]]) {
          var nxt = M('planRunFailureSeriesAssignment')(memberOccurrences[later[0]], pkg.key);
          var nxtEff = M('planRunFailureEffectivePrescription')(state, memberOccurrences[later[0]], pkg.key);
          if (nxt && nxtEff) successIncrease = { amount: nxt.rule.adjustmentType === 'increaseTM' ? nxtEff.evaluation.tmIncrease : nxtEff.evaluation.loadIncrease };
        }
      }
      return {
        path: path, state: state, entry: entry, run: run, missed: missed,
        ctx: { isSeries: pkg.stateKind === 'series', state: state, entry: entry, seriesId: pkg.stateKind === 'series' ? pkg.key : null, remainingOccurrenceIds: run.remainingOccurrenceIds, memberOccurrences: memberOccurrences, successIncrease: successIncrease }
      };
    }
    // Compares what the lifter was shown with what the save would do, by
    // VALUE. Field order is ignored: Firestore does not keep map keys in a
    // stable order (a read inside a transaction can list the same fields in
    // a different order than a normal read), so comparing JSON text made
    // every approval look "changed" and nothing could be saved.
    function frCanonicalJson(v) {
      if (Array.isArray(v)) return '[' + v.map(function (x) { return x === undefined ? 'null' : frCanonicalJson(x); }).join(',') + ']';
      if (v && typeof v === 'object') {
        return '{' + Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort().map(function (k) {
          return JSON.stringify(k) + ':' + frCanonicalJson(v[k]);
        }).join(',') + '}';
      }
      return JSON.stringify(v);
    }
    function frSameEffects(a, b) { return frCanonicalJson(a) === frCanonicalJson(b); }
    function frPkgOk(pkg) {
      return M('planRunIsPlainObject')(pkg) && M('planRunIsId')(pkg.ownerUid) && M('planRunIsId')(pkg.planRunId) &&
        (pkg.stateKind === 'series' || pkg.stateKind === 'rule') && M('planRunIsId')(pkg.key) && M('planRunIsId')(pkg.decisionId);
    }
    async function fsPlanRunReadFailureDecisionContext(pkg) {
      disabledGate();
      if (!frPkgOk(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      try {
        var c = await frLoadContext(deps.getDoc, pkg);
        if (c.error) return c.error;
        var exOcc = (c.missed && M('planRunOccurrenceIdentityOk')(c.missed, pkg.ownerUid, pkg.planRunId, c.entry.occurrenceId)) ? c.missed : null;
        return { outcome: 'verified', ctx: M('planRunDeepClone')(c.ctx), missed: M('planRunDeepClone')(c.missed), exercise: frDecisionExercise(pkg.stateKind, pkg.key, c.state, exOcc) };
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }
    // Applies the lifter's response ONCE. Retrying with the same operationId
    // after an interrupted save is safe (returns committed, alreadyApplied);
    // any other attempt on a decided entry returns alreadyDecided.
    // expectedEffects: what the lifter was shown -- if the Run changed in
    // between, nothing is written (changedSincePreview).
    async function fsPlanRunDecideFailure(pkg) {
      disabledGate();
      if (!frPkgOk(pkg) || !M('planRunIsId')(pkg.operationId) || !(M('planRunFailureResponseValid')(pkg.response) || M('planRunSuccessResponseValid')(pkg.response))) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      if (!M('planRunFailureFeatureEnabled')()) return { outcome: 'invalidInput', reason: 'failureRecommendationsRequireFeatureBuild' };
      try {
        return await deps.transaction(async function (tx) {
          var c = await frLoadContext(function (path) { return tx.get(path); }, pkg);
          if (c.error) return c.error;
          if (c.entry.status !== 'pending') {
            if (c.entry.decidedOperationId === pkg.operationId) return { outcome: 'committed', alreadyApplied: true, decision: M('planRunDeepClone')(c.entry) };
            return { outcome: 'alreadyDecided', decision: M('planRunDeepClone')(c.entry) };
          }
          if (!M('planRunDecisionResponseValid')(c.entry.kind, pkg.response)) return { outcome: 'invalidInput', reason: 'responseDoesNotMatchDecision' };
          var plan = M('planRunDecisionPlanResponse')(c.ctx, pkg.response);
          if (!plan.ok) return { outcome: 'responseNotApplicable', reason: plan.reason, message: plan.message };
          if (pkg.expectedEffects !== undefined && !frSameEffects(pkg.expectedEffects, plan.effects)) {
            return { outcome: 'changedSincePreview' };
          }
          var now = deps.timestamp();
          var decided = Object.assign({}, c.entry, { status: plan.status, response: M('planRunDeepClone')(pkg.response), effects: plan.effects, decidedOperationId: pkg.operationId });
          var decisions = c.state.progressionDecisions.map(function (d) { return d.decisionId === pkg.decisionId ? decided : d; });
          var times = Object.assign({}, c.state.decisionTimes);
          times[pkg.decisionId] = { recordedAt: times[pkg.decisionId].recordedAt, decidedAt: now };
          var patch = Object.assign({}, plan.patch, { progressionDecisions: decisions, decisionTimes: times, updatedAt: now });
          // The database Rules require a decision write to carry the server's
          // own time -- both updatedAt and this decision's decidedAt equal
          // request.time; the checks below use the local `now` in their place.
          var sts = deps.serverTimestamp ? deps.serverTimestamp() : now;
          var wTimes = Object.assign({}, times); wTimes[pkg.decisionId] = { recordedAt: times[pkg.decisionId].recordedAt, decidedAt: sts };
          var writePatch = Object.assign({}, patch, { decisionTimes: wTimes, updatedAt: sts });
          var finalDoc = Object.assign({}, c.state, patch);
          var ok = pkg.stateKind === 'series' ? M('planRunSeriesStateDocValid')(finalDoc) : M('planRunProgressionStateDocValidAnyVersion')(finalDoc);
          if (!ok) return { outcome: 'integrityConflict', reason: 'resultingStateInvalid' };
          var byteBudget = M('planRunCheckStagedTransactionBytes')([{ path: c.path, kind: pkg.stateKind === 'series' ? 'seriesState' : 'progressionState', data: finalDoc }]);
          if (!byteBudget.ok) return { outcome: 'budgetExceeded', reasons: byteBudget.reasons };
          tx.update(c.path, writePatch);
          return { outcome: 'committed', alreadyApplied: false, decision: M('planRunDeepClone')(decided) };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // HISTORY: everything the persisted records say about how ONE finished
    // Run workout was governed, judged and decided. Read-only; plain document
    // reads (the workout's Session, its Rules' state documents, their
    // per-workout application records, and the Sessions named by them).
    async function fsPlanRunReadWorkoutProgressionHistory(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg) || !M('planRunIsId')(pkg.ownerUid) || !M('planRunIsId')(pkg.planRunId) || !M('planRunIsId')(pkg.occurrenceId) || !M('planRunIsId')(pkg.workoutId)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var ownerUid = pkg.ownerUid, planRunId = pkg.planRunId;
      try {
        var occRaw = await deps.getDoc(colPath(ownerUid, 'occurrences', pkg.occurrenceId));
        if (!occRaw.exists || !M('planRunOccurrenceDocValid')(occRaw.data) || !M('planRunOccurrenceIdentityOk')(occRaw.data, ownerUid, planRunId, pkg.occurrenceId)) return { outcome: 'occurrenceUnavailable' };
        var occ = occRaw.data;
        var names = {}; names[occ.occurrenceId] = occ.nameSnapshot;
        var nameOf = async function (occId) {
          if (Object.prototype.hasOwnProperty.call(names, occId)) return names[occId];
          var r0 = await deps.getDoc(colPath(ownerUid, 'occurrences', occId));
          names[occId] = (r0.exists && M('planRunOccurrenceDocValid')(r0.data)) ? r0.data.nameSnapshot : null;
          return names[occId];
        };
        var items = [];
        for (var ai = 0; ai < occ.assignments.length; ai++) {
          var a = occ.assignments[ai];
          for (var ri = 0; ri < a.rules.length; ri++) {
            var rl = a.rules[ri];
            if (!rl.enabled) continue;
            var sid = M('planRunRuleEntrySeriesId')(rl);
            var stateKind = sid !== null ? 'series' : 'rule';
            var key = sid !== null ? sid : rl.planRuleId;
            var sRaw = await deps.getDoc(frStatePath(ownerUid, planRunId, stateKind, key));
            var state = (sRaw.exists && frStateValid(stateKind, sRaw.data, ownerUid, planRunId, key)) ? sRaw.data : null;
            var appRaw = await deps.getDoc(colPath(ownerUid, 'applications', M('planRunBuildApplicationId')(planRunId, rl.planRuleId, pkg.workoutId)));
            var app = (appRaw.exists && M('planRunApplicationDocValid')(appRaw.data)) ? appRaw.data : null;
            var planned = { orderedSets: M('planRunDeepClone')(a.orderedSets), evaluation: M('planRunFailureEvaluationFromRule')(rl, a) };
            // A finished member's place in the schedule never changes again
            // (a retry only moves members after the missed one, all still
            // unfinished), so this is the prescription it actually ran.
            var ov = (state && stateKind === 'series') ? M('planRunFailureScheduleOverride')(state, occ.occurrenceId) : null;
            var governing = ov
              ? { retried: true, sourceOccurrenceId: ov.sourceOccurrenceId, sourceName: await nameOf(ov.sourceOccurrenceId), orderedSets: M('planRunDeepClone')(ov.orderedSets), evaluation: M('planRunDeepClone')(ov.evaluation), decisionId: null }
              : { retried: false, sourceOccurrenceId: occ.occurrenceId, sourceName: occ.nameSnapshot, orderedSets: planned.orderedSets, evaluation: planned.evaluation, decisionId: null };
            var all = (state && state.progressionDecisions) || [];
            var decisions = all.filter(function (d) { return d.workoutId === pkg.workoutId; }).map(function (d) { return M('planRunDeepClone')(d); });
            var ids = decisions.map(function (d) { return d.decisionId; });
            var used = all.filter(function (d) { return d.effects && d.effects.consumedByWorkoutId === pkg.workoutId; });
            var adjustmentsUsed = [];
            for (var ui = 0; ui < used.length; ui++) adjustmentsUsed.push({ decisionId: used[ui].decisionId, adjustment: M('planRunDeepClone')(used[ui].effects.adjustment), fromName: await nameOf(used[ui].occurrenceId) });
            var omitted = [];
            var om = (state && state.omittedPrescriptions) || [];
            for (var oi = 0; oi < om.length; oi++) {
              if (ids.indexOf(om[oi].decisionId) === -1) continue;
              omitted.push({ decisionId: om[oi].decisionId, sourceOccurrenceId: om[oi].sourceOccurrenceId, sourceName: await nameOf(om[oi].sourceOccurrenceId), orderedSets: M('planRunDeepClone')(state.memberPrescriptions[om[oi].sourceOccurrenceId].orderedSets), evaluation: M('planRunDeepClone')(state.memberPrescriptions[om[oi].sourceOccurrenceId].evaluation) });
            }
            var shiftedNames = {};
            for (var di = 0; di < decisions.length; di++) {
              var ef = decisions[di].effects;
              if (ef && ef.shiftedOccurrenceIds) for (var si2 = 0; si2 < ef.shiftedOccurrenceIds.length; si2++) shiftedNames[ef.shiftedOccurrenceIds[si2]] = await nameOf(ef.shiftedOccurrenceIds[si2]);
            }
            items.push({
              planRuleId: rl.planRuleId, exerciseId: a.exerciseId, planAssignmentId: a.planAssignmentId, stateKind: stateKind, key: key,
              seriesName: state && stateKind === 'series' ? state.seriesName : null,
              valueKind: rl.adjustmentType === 'increaseTM' ? 'trainingMax' : 'workingLoad',
              planned: planned, governing: governing,
              evaluation: app ? { outcome: app.outcome, decision: app.decision, reviewReason: app.reviewReason } : null,
              decisions: decisions, adjustmentsUsed: adjustmentsUsed, omitted: omitted, shiftedNames: shiftedNames,
              stateReadable: !!state
            });
          }
        }
        return { outcome: 'verified', occurrenceName: occ.nameSnapshot, items: items };
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // RUN WORKOUT CORRECTIONS (Phase 1) -- read-only. Everything a correction
    // of one finished Run workout needs from the Run, and nothing is written:
    //   - the Run's status (an ended Run is reported, never changed);
    //   - the occurrence's prescription, made EFFECTIVE exactly as Finish did
    //     (planRunFailureEffectiveOccurrence with the series documents -- a
    //     finished member's schedule never changes again), and the active
    //     exercise per Assignment exactly as Finish computed it
    //     (planRunSeriesActiveExerciseForOccurrence), so a revision is checked
    //     with the same planRunWorkoutContextMatchesOccurrence as the Finish;
    //   - per enabled Rule: the decisions recorded for THIS workout (pending
    //     ones gate Phase 1 corrections), the Finish outcome, and the session
    //     basis (the Working Load / Training Max the Session was based on)
    //     where the Run's records establish it -- otherwise 'notRecorded'.
    //   { outcome: 'verified', runStatus, occurrence, effectiveOccurrence,
    //     activeExerciseByAssignmentId, rules: [...] } | { outcome: 'occurrenceUnavailable' | 'runUnavailable' | 'invalidInput', reason? }
    // =========================================================================
    async function fsPlanRunReadCorrectionContext(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg) || !M('planRunIsId')(pkg.ownerUid) || !M('planRunIsId')(pkg.planRunId) || !M('planRunIsId')(pkg.occurrenceId) || !M('planRunIsId')(pkg.workoutId)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var ownerUid = pkg.ownerUid, planRunId = pkg.planRunId;
      try {
        var runRaw = await deps.getDoc(colPath(ownerUid, 'runs', planRunId));
        if (!runRaw.exists || !M('planRunDocValid')(runRaw.data) || runRaw.data.ownerUid !== ownerUid) return { outcome: 'runUnavailable' };
        var occRaw = await deps.getDoc(colPath(ownerUid, 'occurrences', pkg.occurrenceId));
        if (!occRaw.exists || !M('planRunOccurrenceDocValid')(occRaw.data) || !M('planRunOccurrenceIdentityOk')(occRaw.data, ownerUid, planRunId, pkg.occurrenceId)) return { outcome: 'occurrenceUnavailable' };
        // Kept as read (Timestamps intact) -- the same validators Finish uses run on them later.
        var occ = occRaw.data;
        var seriesDocs = {}, rules = [], activeByAssignmentId = {};
        for (var ai = 0; ai < occ.assignments.length; ai++) {
          var a = occ.assignments[ai];
          for (var ri = 0; ri < a.rules.length; ri++) {
            var rl = a.rules[ri];
            if (!rl.enabled) continue;
            var sid = M('planRunRuleEntrySeriesId')(rl);
            var stateKind = sid !== null ? 'series' : 'rule';
            var key = sid !== null ? sid : rl.planRuleId;
            var sRaw = await deps.getDoc(frStatePath(ownerUid, planRunId, stateKind, key));
            var state = (sRaw.exists && frStateValid(stateKind, sRaw.data, ownerUid, planRunId, key)) ? sRaw.data : null;
            if (state && stateKind === 'series') {
              seriesDocs[sid] = state;
              var act = M('planRunSeriesActiveExerciseForOccurrence')(state, pkg.occurrenceId);
              if (act !== a.exerciseId) activeByAssignmentId[a.planAssignmentId] = act;
            }
            var appRaw = await deps.getDoc(colPath(ownerUid, 'applications', M('planRunBuildApplicationId')(planRunId, rl.planRuleId, pkg.workoutId)));
            var app = (appRaw.exists && M('planRunApplicationDocValid')(appRaw.data)) ? appRaw.data : null;
            var mine = ((state && state.progressionDecisions) || []).filter(function (d) { return d && d.workoutId === pkg.workoutId && d.planRuleId === rl.planRuleId; });
            var valueKind = rl.adjustmentType === 'increaseTM' ? 'trainingMax' : 'workingLoad';
            // Session basis: only what the Run's records establish.
            var basis = null, basisSource = 'notRecorded';
            var withValue = mine.filter(function (d) { return d.valueAtEvaluation && typeof d.valueAtEvaluation.amount === 'number'; })[0];
            var repl = (state && stateKind === 'series') ? M('planRunSeriesReplacementForOccurrence')(state, pkg.occurrenceId, pkg.workoutId) : null;
            if (withValue) { basis = { amount: withValue.valueAtEvaluation.amount, unit: withValue.valueAtEvaluation.unit }; basisSource = 'runDecision'; }
            else if (repl && repl.previousValue && typeof repl.previousValue.amount === 'number') { basis = { amount: repl.previousValue.amount, unit: repl.previousValue.unit }; basisSource = 'runReplacement'; }
            else if (app && app.outcome === 'established') { basisSource = 'establishedByThisWorkout'; }
            rules.push({
              planRuleId: rl.planRuleId, planAssignmentId: a.planAssignmentId, exerciseId: a.exerciseId,
              stateKind: stateKind, key: key, seriesName: state && stateKind === 'series' ? state.seriesName : null,
              valueKind: valueKind, stateReadable: !!state,
              evaluationOutcome: app ? app.outcome : null,
              decisions: mine.map(function (d) { return { decisionId: d.decisionId, kind: d.kind, status: d.status, valueAtEvaluation: d.valueAtEvaluation ? M('planRunDeepClone')(d.valueAtEvaluation) : null }; }),
              pendingDecisionIds: mine.filter(function (d) { return d.status === 'pending'; }).map(function (d) { return d.decisionId; }),
              basis: basis, basisSource: basisSource
            });
          }
        }
        var effectiveOcc = M('planRunFailureEffectiveOccurrence')(occ, seriesDocs);
        return { outcome: 'verified', runStatus: runRaw.data.status, occurrence: occ, effectiveOccurrence: effectiveOcc, activeExerciseByAssignmentId: activeByAssignmentId, rules: rules };
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // RUN WORKOUT CORRECTIONS -- PHASE 2A: re-checking a WAITING decision.
    //
    // When a correction (a new workout revision) is saved, each decision that
    // is still PENDING for that workout is re-evaluated against the corrected
    // sets, with EXACTLY the inputs the original Finish used:
    //   - the prescription that governed the Session at Finish: the Session
    //     snapshot made effective with the series schedule (a finished
    //     member's schedule never changes again), CROSS-CHECKED against the
    //     copy frozen inside the decision itself (evaluatedPrescription) --
    //     any difference means the historical evidence can't be trusted and
    //     nothing is recalculated (never today's prescription);
    //   - the value the decision was judged against (valueAtEvaluation),
    //     the exercise the series used for that Session (replacements), and
    //     the same evaluator calls as Finish.
    // Outcomes (only while the Run is ACTIVE, only for the NEWEST pending
    // entry, only when no later Session of the series has been recorded):
    //   unchanged kind  -> nothing written (the decision stands);
    //   changed kind    -> the pending entry is kept, marked 'superseded'
    //                      with a note naming the version; a NEW pending
    //                      entry (id = fd_<workout>_<rule>_r<version>) is
    //                      added when the corrected evidence warrants one --
    //                      an increase still needs explicit approval;
    //   no proposal now -> supersede only.
    // Decided entries, ended/completed Runs (including a waiting final-
    // Session increase), the Run's values and every later Session are never
    // changed. Explicit Working Load / Training Max carry-forward is Phase 2B.
    // =========================================================================
    var CR_NOTE_PREFIX = 'Workout corrected (version ';
    function crDecisionIdFor(x, revisionNumber) { return 'fd_' + x.workoutId + '_' + x.planRuleId + '_r' + revisionNumber; }
    function crWorkoutPaths(ownerUid, workoutId, n) {
      return {
        workout: 'users/' + ownerUid + '/workouts/' + workoutId,
        head: 'users/' + ownerUid + '/workoutRevisionHeads/' + workoutId,
        revision: 'users/' + ownerUid + '/workoutRevisions/' + workoutId + '_r' + n,
        // WORKOUT DELETION: a deleted workout takes no new version.
        deletion: 'users/' + ownerUid + '/workoutDeletionHeads/' + workoutId
      };
    }
    var CR_IDENTITY_KEYS = ['planRunId', 'planOccurrenceId', 'planTemplateId', 'headRevisionId', 'planMicrocycleId', 'planSessionId', 'completionState'];
    function crIdentityMatches(rev, workoutData) {
      if (!rev || !workoutData || workoutData.recordKind !== 'canonicalWorkout' || workoutData.ownerUid !== rev.ownerUid) return false;
      if (workoutData.id !== undefined && workoutData.id !== rev.workoutId) return false;
      return CR_IDENTITY_KEYS.every(function (k) { return rev[k] === workoutData[k]; });
    }
    function crOutcomeText(o) {
      if (o.outcome === 'reviewed') return 'the corrected sets can’t be evaluated against this prescription';
      if (o.outcome === 'notAttempted') return 'the corrected sets show this prescription wasn’t attempted';
      return o.decision === 'passed' ? 'the corrected sets are a pass' : 'the corrected sets are a miss';
    }
    function crNote(n, x, o, newKind) {
      var what = x.kind === 'success' ? 'this proposed increase' : 'this recommendation';
      var tail = newKind === 'success' ? 'A proposed increase replaces it (it still needs your approval).'
        : newKind === 'failure' ? 'A new recommendation replaces it.'
        : 'No new decision was needed.';
      return CR_NOTE_PREFIX + n + '): ' + crOutcomeText(o) + ', so ' + what + ' no longer applies. ' + tail;
    }
    // Plans ONE Rule's pending decision for workout `rev.workoutId`. Pure: no
    // reads or writes. Returns { planRuleId, stateKind, key, decisionId,
    // result: 'none' | 'unchanged' | 'recalculated' | 'notRecalculated',
    // reason?, outcome?, newKind?, superseded?, added? , note? }.
    // The evidence check and re-evaluation of ONE decision entry `x` of this
    // workout against the corrected revision p.rev -- exactly Finish's
    // inputs (governing prescription, frozen copy, provenance, value at
    // evaluation). Shared by Phase 2A (a pending entry) and Phase 2B (a
    // decided entry). Returns { reason } when the evidence can't be trusted,
    // else { o, newKind, inc, value, ep, gov }.
    function crEvaluateEvidence(p, x) {
      var rid = p.rl.planRuleId, state = p.state, rev = p.rev;
      if (x.occurrenceId !== p.occ.occurrenceId || x.planAssignmentId !== p.asg.planAssignmentId) return { reason: 'evidenceInconsistent' };
      // The governing prescription, exactly as at Finish, and its frozen copy.
      var gov = M('planRunGoverningRuleAndAssignment')(p.effectiveOcc, p.asg.planAssignmentId, rid);
      var ep = x.evaluatedPrescription;
      if (!gov || !ep || !Array.isArray(ep.orderedSets) || !ep.evaluation) return { reason: 'evidenceMissing' };
      var govEv = M('planRunFailureEvaluationFromRule')(gov.ruleEntry, gov.assignment);
      var evKeys = ['evaluationType', 'gatewaySetIndex', 'loadIncrease', 'tmIncrease', 'failureRecommendation'];
      var evSame = evKeys.every(function (k) { return frCanonicalJson(govEv[k] === undefined ? null : govEv[k]) === frCanonicalJson(ep.evaluation[k] === undefined ? null : ep.evaluation[k]); });
      if (!evSame || frCanonicalJson(gov.assignment.orderedSets) !== frCanonicalJson(ep.orderedSets)) return { reason: 'evidenceInconsistent' };
      // Provenance (revision 1): the WHOLE frozen copy -- source Session,
      // source Rule, Rule revision and Assignment as well as the values --
      // must be exactly what its authoritative source gives.
      if (!crProvenanceOk(p, ep)) return { reason: 'evidenceInconsistent' };
      if (p.stateKind === 'series') {
        if (!M('planRunSeriesMemberMatches')(state, p.occ, gov.assignment, gov.ruleEntry) || state.memberRuleRevisionIds[p.occ.occurrenceId] !== gov.ruleEntry.ruleRevisionId) return { reason: 'evidenceInconsistent' };
        if (ep.sourceOccurrenceId !== M('planRunFailureScheduleRef')(state, p.occ.occurrenceId)) return { reason: 'evidenceInconsistent' };
      } else if (state.planAssignmentId !== gov.assignment.planAssignmentId || state.exerciseId !== gov.assignment.exerciseId || state.ruleRevisionId !== gov.ruleEntry.ruleRevisionId) {
        return { reason: 'evidenceInconsistent' };
      }
      var value = x.valueAtEvaluation;
      if (!value || typeof value.amount !== 'number') return { reason: 'evidenceMissing' };
      // Same evaluator calls as Finish (series: the active exercise for that
      // Session and swapped-out sets as unperformed; standalone: as before).
      var triple = p.stateKind === 'series'
        ? M('planRunBuildProgressionTriple')(gov.ruleEntry, gov.assignment, p.effectiveOcc, rev, rev.workoutId, p.activeExerciseId, true)
        : M('planRunBuildProgressionTriple')(gov.ruleEntry, gov.assignment, p.effectiveOcc, rev, rev.workoutId);
      var o;
      var validation = M('planValidateProgressionEvaluationInput')(triple.rule, triple.evidence, triple.basis);
      if (!validation.ok) o = { outcome: 'reviewed', decision: null, reviewReason: 'notEvaluable' };
      else {
        var ev = M('planEvaluateCanonicalProgression')(triple.rule, value, triple.evidence, triple.basis);
        if (ev.decision === 'notEvaluable') o = { outcome: 'reviewed', decision: null, reviewReason: 'notEvaluable' };
        else if (ev.decision === 'notAttempted') o = { outcome: 'notAttempted', decision: null, reviewReason: null };
        else o = { outcome: 'applied', decision: ev.decision, reviewReason: null };
      }
      var newKind = null, inc = null;
      if (o.decision === 'failed' && Object.prototype.hasOwnProperty.call(gov.ruleEntry, 'failureRecommendation') && ep.evaluation.failureRecommendation) newKind = 'failure';
      else if (o.decision === 'passed' && gov.ruleEntry.successRequiresApproval === true) {
        inc = M('planRunFailureEvaluationIncrease')(ep.evaluation, value.kind);
        if (typeof inc === 'number' && Number.isFinite(inc) && inc !== 0) newKind = 'success';
      }
      return { o: o, newKind: newKind, inc: inc, value: value, ep: ep, gov: gov };
    }
    function crPlanRule(p) {
      var rid = p.rl.planRuleId, state = p.state, rev = p.rev;
      var out = { planRuleId: rid, stateKind: p.stateKind, key: p.key, planAssignmentId: p.asg.planAssignmentId, exerciseId: p.asg.exerciseId, decisionId: null, result: 'none' };
      if (!state) return Object.assign(out, { result: 'notRecalculated', reason: 'stateUnavailable' });
      var list = Array.isArray(state.progressionDecisions) ? state.progressionDecisions : [];
      var x = list.length ? list[list.length - 1] : null;
      var mine = list.filter(function (d) { return d.workoutId === rev.workoutId && d.planRuleId === rid; });
      if (!x || x.status !== 'pending' || x.workoutId !== rev.workoutId || x.planRuleId !== rid) {
        // Nothing waiting for this workout: decided (or superseded) entries
        // are preserved as they are.
        return Object.assign(out, { result: 'none', decided: mine.some(function (d) { return d.status !== 'pending'; }) });
      }
      out.decisionId = x.decisionId; out.kind = x.kind;
      if (p.runDoc.status !== 'active') return Object.assign(out, { result: 'notRecalculated', reason: 'runNotActive' });
      if (state.successRequiresApproval !== true) return Object.assign(out, { result: 'notRecalculated', reason: 'noApprovalMarker' });
      var later = p.stateKind === 'series' ? state.lastProcessedOccurrenceId !== x.occurrenceId : state.lastProcessedWorkoutId !== rev.workoutId;
      if (later) return Object.assign(out, { result: 'notRecalculated', reason: 'laterSessionRecorded' });
      var evx = crEvaluateEvidence(p, x);
      if (evx.reason) return Object.assign(out, { result: 'notRecalculated', reason: evx.reason });
      var o = evx.o, newKind = evx.newKind, inc = evx.inc, value = evx.value, ep = evx.ep;
      out.outcome = o;
      out.newKind = newKind;
      if (newKind === x.kind) return Object.assign(out, { result: 'unchanged' });
      var n = rev.revisionNumber;
      var note = crNote(n, x, o, newKind);
      var superseded = Object.assign({}, x, { status: 'superseded', effects: { kind: 'none', note: note } });
      var added = null;
      if (newKind) {
        var id = crDecisionIdFor(x, n);
        if (!M('planRunIsId')(id)) return Object.assign(out, { result: 'notRecalculated', reason: 'idTooLong' });
        if (list.length + 1 > M('PLAN_RUN_FAILURE_MAX_DECISIONS')) return Object.assign(out, { result: 'notRecalculated', reason: 'decisionLimit' });
        if (list.some(function (d) { return d.decisionId === id; })) return Object.assign(out, { result: 'notRecalculated', reason: 'evidenceInconsistent' });
        added = M('planRunDeepClone')(x);
        added.decisionId = id; added.sequence = x.sequence + 1; added.kind = newKind;
        added.recommendation = newKind === 'failure' ? M('planRunDeepClone')(ep.evaluation.failureRecommendation) : null;
        added.proposal = newKind === 'success'
          ? { increase: { amount: inc, unit: value.unit }, proposedValue: { kind: value.kind, amount: Math.round((value.amount + inc) * 1000000) / 1000000, unit: value.unit } }
          : null;
        added.status = 'pending'; added.response = null; added.effects = null; added.decidedOperationId = null;
      }
      return Object.assign(out, { result: 'recalculated', superseded: superseded, added: added, note: note });
    }
    // PROVENANCE of a frozen prescription `ep` (Phase 2A revision 1). The
    // authoritative source is the Session snapshot whose prescription was
    // run, and the identity the Run froze at Start:
    //  - series: the source member is the one the schedule names
    //    (scheduleRefs; itself, or an earlier member for a shifted / retried
    //    Session). Its Rule, Rule revision and Assignment must match the
    //    member identity frozen in the series record (memberRuleIds /
    //    memberRuleRevisionIds / memberAssignmentIds at that member); its
    //    snapshot (read for a shifted Session) must give the prescription
    //    frozen in memberPrescriptions; and Finish's effective prescription
    //    for this Session must be that same one.
    //  - standalone Rule: the Rule and Assignment of this Session's
    //    snapshot, which must also equal the Rule record's own frozen
    //    prescription.
    // The frozen copy must equal the expected prescription as a whole
    // (canonical JSON: every identity field and every value), so a changed,
    // missing or borrowed identity field is never accepted.
    function crProvenanceOk(p, ep) {
      var C = frCanonicalJson, state = p.state, occId = p.occ.occurrenceId, ref, own;
      if (p.stateKind === 'series') {
        var sid = p.key;
        var members = Array.isArray(state.memberOccurrenceIds) ? state.memberOccurrenceIds : [];
        ref = M('planRunFailureScheduleRef')(state, occId);
        if (members.indexOf(occId) === -1 || members.indexOf(ref) === -1) return false;
        var srcOcc = ref === occId ? p.occ : (p.srcOccs && p.srcOccs[ref]);
        if (!srcOcc) return false;
        own = M('planRunFailureSeriesAssignment')(srcOcc, sid);
        if (!own) return false;
        // Revision 2: the source Session's COMPLETE series membership -- its
        // own Assignment and Rule against the series record: member
        // Assignment / Rule ids, the series' ORIGINAL planned exercise (a Run
        // replacement changes only activeExerciseId, so the performed
        // exercise is still evaluated as before), Run, owner, Program
        // Template, head revision, manifest and series id.
        if (!M('planRunSeriesMemberMatches')(state, srcOcc, own.assignment, own.rule)) return false;
        if (own.rule.planRuleId !== (state.memberRuleIds || {})[ref] || own.rule.ruleRevisionId !== (state.memberRuleRevisionIds || {})[ref] || own.assignment.planAssignmentId !== (state.memberAssignmentIds || {})[ref]) return false;
      } else {
        ref = occId; own = { assignment: p.asg, rule: p.rl };
      }
      var expected = { sourceOccurrenceId: ref, orderedSets: own.assignment.orderedSets, evaluation: M('planRunFailureEvaluationFromRule')(own.rule, own.assignment) };
      var ev = ep.evaluation;
      if (ep.sourceOccurrenceId !== ref || ev.sourcePlanRuleId !== own.rule.planRuleId || ev.sourceRuleRevisionId !== own.rule.ruleRevisionId || ev.sourcePlanAssignmentId !== own.assignment.planAssignmentId) return false;
      if (C(ep) !== C(expected)) return false;
      if (p.stateKind === 'series') {
        var mp = state.memberPrescriptions && state.memberPrescriptions[ref];
        if (!mp || C(mp) !== C({ orderedSets: expected.orderedSets, evaluation: expected.evaluation })) return false;
        var eff = M('planRunFailureEffectivePrescription')(state, p.occ, p.key);
        if (!eff || C({ sourceOccurrenceId: eff.sourceOccurrenceId, orderedSets: eff.orderedSets, evaluation: eff.evaluation }) !== C(expected)) return false;
      } else if (!state.prescription || C(state.prescription) !== C({ orderedSets: expected.orderedSets, evaluation: expected.evaluation })) {
        return false;
      }
      return true;
    }
    // Reads everything for the plan through `get` (a transaction or plain
    // reads) and plans every enabled Rule of the workout's Session.
    async function crPlanAll(get, ownerUid, rev) {
      var runRaw = await get(colPath(ownerUid, 'runs', rev.planRunId));
      if (!runRaw.exists || !M('planRunDocValid')(runRaw.data) || runRaw.data.ownerUid !== ownerUid) return { error: 'runUnavailable' };
      var occRaw = await get(colPath(ownerUid, 'occurrences', rev.planOccurrenceId));
      if (!occRaw.exists || !M('planRunOccurrenceDocValid')(occRaw.data) || !M('planRunOccurrenceIdentityOk')(occRaw.data, ownerUid, rev.planRunId, rev.planOccurrenceId)) return { error: 'occurrenceUnavailable' };
      var occ = occRaw.data;
      if (occ.workoutId !== rev.workoutId) return { error: 'occurrenceUnavailable' };
      var items = [], seriesDocs = {};
      for (var ai = 0; ai < occ.assignments.length; ai++) {
        var a = occ.assignments[ai];
        for (var ri = 0; ri < a.rules.length; ri++) {
          var rl = a.rules[ri];
          if (!rl.enabled) continue;
          var sid = M('planRunRuleEntrySeriesId')(rl);
          var stateKind = sid !== null ? 'series' : 'rule', key = sid !== null ? sid : rl.planRuleId;
          var path = frStatePath(ownerUid, rev.planRunId, stateKind, key);
          var sRaw = await get(path);
          var state = (sRaw.exists && frStateValid(stateKind, sRaw.data, ownerUid, rev.planRunId, key)) ? sRaw.data : null;
          if (state && stateKind === 'series') seriesDocs[sid] = state;
          items.push({ rl: rl, asg: a, stateKind: stateKind, key: key, path: path, state: state });
        }
      }
      var effectiveOcc = M('planRunFailureEffectiveOccurrence')(occ, seriesDocs);
      // A shifted / retried Session runs an earlier member's prescription:
      // read that source Session's snapshot so its provenance can be checked.
      var srcOccs = {};
      for (var si2 = 0; si2 < items.length; si2++) {
        var st2 = items[si2].state;
        if (!st2 || items[si2].stateKind !== 'series') continue;
        var ref2 = M('planRunFailureScheduleRef')(st2, occ.occurrenceId);
        if (ref2 === occ.occurrenceId || srcOccs[ref2] !== undefined || !M('planRunIsId')(ref2)) continue;
        var srcRaw = await get(colPath(ownerUid, 'occurrences', ref2));
        srcOccs[ref2] = (srcRaw.exists && M('planRunOccurrenceDocValid')(srcRaw.data) && M('planRunOccurrenceIdentityOk')(srcRaw.data, ownerUid, rev.planRunId, ref2)) ? srcRaw.data : null;
      }
      var plans = items.map(function (it) {
        var act = it.state && it.stateKind === 'series' ? M('planRunSeriesActiveExerciseForOccurrence')(it.state, occ.occurrenceId) : undefined;
        var pl = crPlanRule({ rl: it.rl, asg: it.asg, stateKind: it.stateKind, key: it.key, state: it.state, rev: rev, runDoc: runRaw.data, occ: occ, effectiveOcc: effectiveOcc, activeExerciseId: act, srcOccs: srcOccs });
        pl.path = it.path; pl.state = it.state;
        if (act && M('planRunIsId')(act)) pl.exerciseId = act;   // the exercise actually performed (a Run replacement)
        return pl;
      });
      return { runStatus: runRaw.data.status, plans: plans };
    }
    function crPublicPlan(pl) {
      var o = { planRuleId: pl.planRuleId, stateKind: pl.stateKind, key: pl.key, planAssignmentId: pl.planAssignmentId, exerciseId: pl.exerciseId, result: pl.result, decisionId: pl.decisionId, kind: pl.kind || null };
      if (pl.reason) o.reason = pl.reason;
      if (pl.outcome) o.outcome = M('planRunDeepClone')(pl.outcome);
      if (pl.newKind !== undefined) o.newKind = pl.newKind;
      if (pl.added) o.addedDecisionId = pl.added.decisionId;
      if (pl.added && pl.added.proposal) o.proposal = M('planRunDeepClone')(pl.added.proposal);
      if (pl.result === 'recalculated' && pl.superseded.proposal) o.supersededProposal = M('planRunDeepClone')(pl.superseded.proposal);
      if (pl.note) o.note = pl.note;
      return o;
    }
    function crRevisionPkgOk(pkg) {
      var r = pkg && pkg.revision;
      return M('planRunIsPlainObject')(pkg) && M('planRunIsId')(pkg.ownerUid) && M('planRunIsPlainObject')(r) && r.ownerUid === pkg.ownerUid
        && M('planRunIsId')(r.workoutId) && M('planRunIsId')(r.planRunId) && M('planRunIsId')(r.planOccurrenceId) && M('planRunIsId')(r.operationId)
        && typeof r.revisionNumber === 'number' && r.revisionNumber >= 2 && Math.floor(r.revisionNumber) === r.revisionNumber && r.supersedesRevision === r.revisionNumber - 1
        && Array.isArray(r.exercises) && r.exercises.length > 0;
    }
    // PREFLIGHT LIMIT (revision 1): the most decision records one correction
    // may change. A correction is ONE atomic save: above the limit it is
    // refused whole, before anything is written -- never split, never with a
    // waiting decision skipped. Default: the most enabled Rules a Session can
    // have (PLAN_RUN_SAFETY_CAPS.maxEnabledRulesPerOccurrence = 40), so
    // normal use cannot reach it; the database rules (S3D r1) were verified
    // to accept 60 in one request. The global PLAN_RUN_CR_MAX_DECISION_RECORDS
    // (workout-corrections.js) sets it; tests lower it.
    function crMaxDecisionRecords() {
      var g = root.PLAN_RUN_CR_MAX_DECISION_RECORDS;
      if (typeof g === 'number' && Number.isInteger(g) && g >= 1) return g;
      return M('PLAN_RUN_SAFETY_CAPS').maxEnabledRulesPerOccurrence;
    }
    function crTooMany(plans) {
      var count = plans.filter(function (pl) { return pl.result === 'recalculated'; }).length, limit = crMaxDecisionRecords();
      return count > limit ? { outcome: 'tooManyDecisionChanges', count: count, limit: limit } : null;
    }
    // Read-only preview: what saving this revision would do to waiting
    // decisions right now (the save re-plans inside its transaction).
    async function fsPlanRunPlanWorkoutCorrection(pkg) {
      disabledGate();
      if (!crRevisionPkgOk(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      try {
        var c = await crPlanAll(deps.getDoc, pkg.ownerUid, pkg.revision);
        if (c.error) return { outcome: c.error };
        var tm = crTooMany(c.plans);
        if (tm) return Object.assign(tm, { runStatus: c.runStatus, plans: c.plans.map(crPublicPlan) });
        return { outcome: 'verified', runStatus: c.runStatus, plans: c.plans.map(crPublicPlan) };
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }
    // The correction save: ONE transaction writes the revision, the head and
    // any decision changes, or nothing. Retrying with the same operationId
    // after a lost reply is recognised ('alreadySaved') and writes nothing.
    async function fsPlanRunCommitWorkoutCorrection(pkg) {
      disabledGate();
      if (!crRevisionPkgOk(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'refused', reason: 'accountChanged' };
      var rev = pkg.revision, ownerUid = pkg.ownerUid;
      var P = crWorkoutPaths(ownerUid, rev.workoutId, rev.revisionNumber);
      try {
        return await deps.transaction(async function (tx) {
          var get = function (path) { return tx.get(path); };
          var rSnap = await get(P.revision);
          if (rSnap.exists) {
            if (rSnap.data && rSnap.data.operationId === rev.operationId) return { outcome: 'alreadySaved', revisionNumber: rev.revisionNumber };
            var h0 = await get(P.head);
            return { outcome: 'versionAdvanced', currentRevision: h0.exists ? h0.data.currentRevision : rev.revisionNumber };
          }
          var hSnap = await get(P.head);
          var cur = hSnap.exists ? hSnap.data.currentRevision : 1;
          if (cur !== rev.supersedesRevision) return { outcome: 'versionAdvanced', currentRevision: cur };
          var dSnap = await get(P.deletion);
          if (dSnap.exists && dSnap.data && dSnap.data.deleted === true) return { outcome: 'workoutDeleted' };
          var wSnap = await get(P.workout);
          if (!wSnap.exists || !crIdentityMatches(rev, wSnap.data)) return { outcome: 'refused', reason: 'originalMismatch' };
          // Decisions: re-planned here, on what this transaction read.
          var c = (rev.completionState === 'sessionCompleted' && M('planRunFailureFeatureEnabled')()) ? await crPlanAll(get, ownerUid, rev) : { plans: [], runStatus: null };
          var plans = c.error ? [] : c.plans;
          // Above the limit: refused whole, before any write is staged.
          var tooMany = crTooMany(plans);
          if (tooMany) return tooMany;
          var now = deps.timestamp();
          var sts = deps.serverTimestamp ? deps.serverTimestamp() : now;
          var stateWrites = [];
          for (var i = 0; i < plans.length; i++) {
            var pl = plans[i];
            if (pl.result !== 'recalculated') continue;
            var st = pl.state, list = st.progressionDecisions, n = list.length;
            var decisions = list.slice(0, n - 1).concat([pl.superseded]).concat(pl.added ? [pl.added] : []);
            var times = Object.assign({}, st.decisionTimes);
            times[pl.superseded.decisionId] = { recordedAt: times[pl.superseded.decisionId].recordedAt, decidedAt: now };
            if (pl.added) times[pl.added.decisionId] = { recordedAt: now, decidedAt: null };
            var finalDoc = Object.assign({}, st, { progressionDecisions: decisions, decisionTimes: times, updatedAt: now });
            var ok = pl.stateKind === 'series' ? M('planRunSeriesStateDocValid')(finalDoc) : M('planRunProgressionStateDocValidAnyVersion')(finalDoc);
            if (!ok) return { outcome: 'integrityConflict', reason: 'resultingStateInvalid', planRuleId: pl.planRuleId };
            var wTimes = Object.assign({}, times);
            wTimes[pl.superseded.decisionId] = { recordedAt: times[pl.superseded.decisionId].recordedAt, decidedAt: sts };
            if (pl.added) wTimes[pl.added.decisionId] = { recordedAt: sts, decidedAt: null };
            stateWrites.push({ path: pl.path, kind: pl.stateKind === 'series' ? 'seriesState' : 'progressionState', finalDoc: finalDoc, patch: { progressionDecisions: decisions, decisionTimes: wTimes, updatedAt: sts } });
          }
          if (stateWrites.length) {
            var bb = M('planRunCheckStagedTransactionBytes')(stateWrites.map(function (w) { return { path: w.path, kind: w.kind, data: w.finalDoc }; }));
            if (!bb.ok) return { outcome: 'budgetExceeded', reasons: bb.reasons };
          }
          tx.set(P.revision, Object.assign({}, rev, { createdAt: sts }));
          tx.set(P.head, { ownerUid: ownerUid, workoutId: rev.workoutId, currentRevision: rev.revisionNumber, changeCount: rev.revisionNumber - 1, lastOperationId: rev.operationId, updatedAt: sts });
          stateWrites.forEach(function (w) { tx.update(w.path, w.patch); });
          return { outcome: 'saved', revisionNumber: rev.revisionNumber, runStatus: c.runStatus, decisionsError: c.error || null, plans: plans.map(crPublicPlan) };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // =========================================================================
    // RUN WORKOUT CORRECTIONS -- PHASE 2B: carrying a corrected value forward.
    //
    // After a correction, a Progression SERIES whose Working Load / Training
    // Max this workout informed may deserve a different approved value for
    // its future Sessions. Nothing changes automatically: this offers ONE
    // explicit decision per (correction version, series reference):
    //   carriedForward -- a reference edit (the published edit package,
    //                     receipt and head, unchanged) PLUS, in the SAME
    //                     transaction, a correction link record;
    //   kept           -- a correction link record only (nothing else changes).
    // The link record (planProgramRunCorrectionLinks/{workoutId}_r{n}_{kind}_
    // {stateId}) is create-only and deterministically addressed, so a
    // decision can be recorded once per correction version and reference;
    // retries reuse the attempt's operation id (published model).
    //
    // What the offer is based on (never the per-set values alone):
    //   basis     the Session's Working Load / Training Max: what the Run's
    //             records established for it (or what the last decided
    //             correction aligned the Run to), vs. the value the latest
    //             correction records for the Session;
    //   evidence  each DECIDED decision of this workout (approved, declined,
    //             chosen) re-evaluated on the corrected sets with Finish's
    //             own inputs (crEvaluateEvidence): when the corrected outcome
    //             differs, the value effect it would have had vs. the effect
    //             the decision actually had (an approved increase, a
    //             carried-forward reduction).
    // suggested = current approved value + basis change + evidence changes;
    // the lifter may enter another value. Only Sessions not yet started
    // (occurrence status 'pending') are affected; started, finished and
    // skipped Sessions are listed as unchanged.
    // =========================================================================
    var CV_COLLECTION = 'planProgramRunCorrectionLinks';
    function cvLinkPath(ownerUid, linkId) { return 'users/' + ownerUid + '/' + CV_COLLECTION + '/' + linkId; }
    function cvLinkId(workoutId, n, stateKind, stateId) { return workoutId + '_r' + n + '_' + stateKind + '_' + stateId; }
    function cvR6(n) { return Math.round(n * 1000000) / 1000000; }
    function cvSame(a, b) { return !!a && !!b && typeof a.amount === 'number' && typeof b.amount === 'number' && a.unit === b.unit && cvR6(a.amount) === cvR6(b.amount); }
    function cvAmountUnit(v) { return v && typeof v.amount === 'number' && (v.unit === 'lb' || v.unit === 'kg') ? { amount: v.amount, unit: v.unit } : null; }
    var CV_LINK_KEYS = ['ownerUid', 'linkId', 'kind', 'workoutId', 'revisionNumber', 'planRunId', 'stateKind', 'stateId', 'ruleOrSeriesId', 'valueKind', 'previousValue', 'newValue', 'suggestedValue', 'operationId', 'reasons', 'aligned', 'createdAt'];
    var CV_REASONS = ['basisChanged', 'basisUnknown', 'evidenceChanged', 'lifterValue'];
    function cvValueOk(v, kind) { return M('planRunIsPlainObject')(v) && M('planRunExactKeys')(v, ['amount', 'kind', 'unit']) && v.kind === kind && M('planRunReferenceValueOk')(v, kind); }
    function cvBasisOk(b) { return b === null || (M('planRunIsPlainObject')(b) && M('planRunExactKeys')(b, ['amount', 'unit']) && typeof b.amount === 'number' && Number.isFinite(b.amount) && b.amount > 0 && (b.unit === 'lb' || b.unit === 'kg')); }
    function cvAlignedOk(a) {
      if (!M('planRunIsPlainObject')(a) || !M('planRunExactKeys')(a, ['basis', 'evidence'])) return false;
      if (!cvBasisOk(a.basis) || !M('planRunIsPlainObject')(a.evidence)) return false;
      var ks = Object.keys(a.evidence);
      return ks.length <= 40 && ks.every(function (k) { return M('planRunIsId')(k) && (a.evidence[k] === 'passed' || a.evidence[k] === 'failed'); });
    }
    // The link fields the app supplies (no createdAt / operationId / kind).
    function cvSpecOk(sp) {
      return M('planRunIsPlainObject')(sp) && M('planRunIsId')(sp.ownerUid) && M('planRunIsId')(sp.workoutId) && Number.isInteger(sp.revisionNumber) && sp.revisionNumber >= 2
        && M('planRunIsId')(sp.planRunId) && sp.stateKind === 'series' && M('planRunIsId')(sp.stateId) && M('planRunIsId')(sp.ruleOrSeriesId)
        && (sp.valueKind === 'workingLoad' || sp.valueKind === 'trainingMax') && cvValueOk(sp.previousValue, sp.valueKind)
        && (sp.suggestedValue === null || cvValueOk(sp.suggestedValue, sp.valueKind))
        && Array.isArray(sp.reasons) && sp.reasons.length >= 1 && sp.reasons.length <= 4 && sp.reasons.every(function (r) { return CV_REASONS.indexOf(r) !== -1; })
        && cvAlignedOk(sp.aligned) && cvAlignedOk(sp.keptAligned)
        && Array.isArray(sp.expectedFuture) && sp.expectedFuture.length <= 200 && sp.expectedFuture.every(function (x) { return Array.isArray(x) && x.length === 2 && M('planRunIsId')(x[0]) && typeof x[1] === 'string'; })
        && M('planRunIsId')(cvLinkId(sp.workoutId, sp.revisionNumber, sp.stateKind, sp.stateId));
    }
    function cvBuildLink(sp, kind, newValue, operationId, ts) {
      return { ownerUid: sp.ownerUid, linkId: cvLinkId(sp.workoutId, sp.revisionNumber, sp.stateKind, sp.stateId), kind: kind,
        workoutId: sp.workoutId, revisionNumber: sp.revisionNumber, planRunId: sp.planRunId, stateKind: sp.stateKind, stateId: sp.stateId,
        ruleOrSeriesId: sp.ruleOrSeriesId, valueKind: sp.valueKind, previousValue: M('planRunDeepClone')(sp.previousValue),
        newValue: newValue ? M('planRunDeepClone')(newValue) : null, suggestedValue: sp.suggestedValue ? M('planRunDeepClone')(sp.suggestedValue) : null,
        operationId: operationId || null, reasons: sp.reasons.slice(), aligned: M('planRunDeepClone')(kind === 'kept' ? sp.keptAligned : sp.aligned), createdAt: ts };
    }
    function cvLinkDocValid(d) {
      d = M('planRunPlainData')(d);
      return M('planRunIsPlainObject')(d) && M('planRunExactKeys')(d, CV_LINK_KEYS) && (d.kind === 'carriedForward' || d.kind === 'kept')
        && d.linkId === cvLinkId(d.workoutId, d.revisionNumber, d.stateKind, d.stateId) && cvAlignedOk(d.aligned)
        && cvValueOk(d.previousValue, d.valueKind) && (d.kind === 'kept' ? d.newValue === null && d.operationId === null : cvValueOk(d.newValue, d.valueKind) && M('planRunIsId')(d.operationId));
    }
    function cvPublicLink(d) {
      d = M('planRunPlainData')(d);
      return { linkId: d.linkId, kind: d.kind, revisionNumber: d.revisionNumber, stateKind: d.stateKind, stateId: d.stateId, ruleOrSeriesId: d.ruleOrSeriesId, valueKind: d.valueKind,
        previousValue: d.previousValue, newValue: d.newValue, suggestedValue: d.suggestedValue, operationId: d.operationId, reasons: d.reasons, aligned: d.aligned,
        createdAt: d.createdAt && typeof d.createdAt.seconds === 'number' ? d.createdAt.seconds * 1000 + Math.floor((d.createdAt.nanoseconds || 0) / 1e6) : null };
    }

    // One series reference of the corrected workout: its decided links and,
    // when applicable, the current offer. p: as for crEvaluateEvidence plus
    // { stateId, head (reference head), links: {n: doc}, n, revDoc, v1, app,
    //   memberOccs: {occId: doc|null} }.
    function cvPlanItem(p) {
      var state = p.state, rid = p.rl.planRuleId, n = p.n;
      var out = { planRuleId: rid, stateKind: p.stateKind, ruleOrSeriesId: p.key, stateId: p.stateId, planAssignmentId: p.asg.planAssignmentId,
        exerciseId: p.activeExerciseId || p.asg.exerciseId, plannedExerciseId: p.asg.exerciseId, seriesName: state && state.seriesName || null,
        valueKind: p.rl.adjustmentType === 'increaseTM' ? 'trainingMax' : 'workingLoad', adjustmentType: p.rl.adjustmentType, revisionNumber: n, links: [], status: null, reason: null, offer: null };
      Object.keys(p.links).map(Number).sort(function (a, b) { return a - b; }).forEach(function (k) { out.links.push(cvPublicLink(p.links[k])); });
      if (p.links[n]) { out.status = 'decided'; return out; }
      var na = function (r) { out.status = 'notOffered'; out.reason = r; return out; };
      if (!state) return na('stateUnavailable');
      if (p.stateKind !== 'series') return na('noLaterSession');
      if (p.runDoc.status !== 'active') return na('runNotActive');
      if (state.successRequiresApproval !== true) return na('automaticRun');
      var cur = state.currentValue;
      if (state.isCurrentValueUnresolved === true || !cur || typeof cur.amount !== 'number') return na('valueNotSet');
      if (state.status !== 'active') return na('runNotActive');
      // REVISION 1: the corrected Session's own snapshot Assignment and Rule
      // must be a complete member of this series (planned exercise -- a Run
      // replacement changes only activeExerciseId --, Run, owner, Program
      // Template, head revision, manifest, series, member Assignment / Rule
      // ids) and its Rule revision the one the series froze, BEFORE any offer
      // is calculated (basis-only offers included).
      if (!M('planRunSeriesMemberMatches')(state, p.occ, p.asg, p.rl) || (state.memberRuleRevisionIds || {})[p.occ.occurrenceId] !== p.rl.ruleRevisionId) return na('evidenceInconsistent');
      // What the Run is aligned to: the latest decided link before n, else the
      // Run's own records for this Session.
      var prior = null;
      for (var k = n - 1; k >= 2; k--) if (p.links[k]) { prior = M('planRunPlainData')(p.links[k]); break; }
      var mine = (state.progressionDecisions || []).filter(function (d) { return d.workoutId === p.rev.workoutId && d.planRuleId === rid; });
      var unit = M('planRunWorkoutRecordedUnit')(p.v1);
      var tracking = M('planRunExerciseTrackingOf')(deps.exerciseTracking, p.activeExerciseId || p.asg.exerciseId);
      var gov = M('planRunGoverningRuleAndAssignment')(p.effectiveOcc, p.asg.planAssignmentId, rid);
      var established = p.app && p.app.outcome === 'established';
      var estOpts = { evaluatedExerciseId: p.activeExerciseId, tracking: tracking };
      var original = null, originalSource = 'notRecorded';
      var withValue = mine.filter(function (d) { return d.valueAtEvaluation && typeof d.valueAtEvaluation.amount === 'number'; })[0];
      var repl = M('planRunSeriesReplacementForOccurrence')(state, p.occ.occurrenceId, p.rev.workoutId);
      if (withValue) { original = cvAmountUnit(withValue.valueAtEvaluation); originalSource = 'runDecision'; }
      else if (repl && repl.previousValue && typeof repl.previousValue.amount === 'number') { original = cvAmountUnit(repl.previousValue); originalSource = 'runReplacement'; }
      else if (established && gov && unit && out.valueKind === 'workingLoad') {
        var b0 = M('planRunWorkingLoadBasis')(gov.ruleEntry, gov.assignment, p.v1, estOpts);
        if (b0.basis) { original = cvAmountUnit(b0.basis); originalSource = 'establishedByThisWorkout'; }
      }
      var oldBasis = prior ? prior.aligned.basis : original;
      var oldSource = prior ? 'earlierCorrection' : originalSource;
      var row = (p.revDoc.sessionBasis || []).filter(function (b) { return b && b.planRuleId === rid; })[0];
      // REVISION 1: only a session value the correction RECORDS counts. With
      // no recorded session value there is no basis change -- corrected set
      // weights and per-set values are never turned into one (also for a
      // first-workout-established Working Load). Changed pass/miss evidence
      // is assessed separately below.
      var newBasis = row && row.sessionValue ? cvAmountUnit(row.sessionValue) : null, newSource = newBasis ? 'thisCorrection' : 'notRecorded';
      var basis = { old: oldBasis, oldSource: oldSource, new: newBasis, newSource: newSource, changed: false, delta: null };
      if (newBasis && !cvSame(oldBasis, newBasis)) {
        basis.changed = true;
        if (oldBasis && oldBasis.unit === newBasis.unit && newBasis.unit === cur.unit) basis.delta = cvR6(newBasis.amount - oldBasis.amount);
      }
      // Evidence: every DECIDED decision of this workout, re-evaluated.
      var alignedEv = prior ? prior.aligned.evidence : {};
      var evidence = [], evidenceDelta = 0, evidenceKnown = true, nextAlignedEv = {};
      mine.forEach(function (x) {
        if (['accepted', 'declined', 'chosen'].indexOf(x.status) === -1) return;
        var origCls = x.kind === 'success' ? 'passed' : 'failed';
        var e = { decisionId: x.decisionId, kind: x.kind, status: x.status, originalClass: origCls, alignedClass: alignedEv[x.decisionId] || origCls, correctedClass: null, delta: 0, reason: null, applied: null, increase: null };
        var ex = crEvaluateEvidence(p, x);
        if (ex.reason) { e.reason = ex.reason; nextAlignedEv[x.decisionId] = e.alignedClass; evidence.push(e); return; }
        e.correctedClass = ex.o.outcome === 'applied' && (ex.o.decision === 'passed' || ex.o.decision === 'failed') ? ex.o.decision : null;
        if (!e.correctedClass) { e.reason = 'notEvaluable'; nextAlignedEv[x.decisionId] = e.alignedClass; evidence.push(e); return; }
        nextAlignedEv[x.decisionId] = e.correctedClass;
        var eff = x.effects && x.effects.kind === 'valueChange' && x.effects.previousValue && x.effects.newValue ? x.effects : null;
        var applied = eff ? (eff.newValue.unit === cur.unit && eff.previousValue.unit === cur.unit ? cvR6(eff.newValue.amount - eff.previousValue.amount) : null) : 0;
        var inc = M('planRunFailureEvaluationIncrease')(ex.ep.evaluation, cur.kind);
        var incOk = typeof inc === 'number' && Number.isFinite(inc) && (ex.value.unit === cur.unit);
        e.applied = applied; e.increase = incOk ? inc : null;
        var E = function (cls) {
          if (cls === origCls) return 0;
          if (applied === null) return null;
          if (cls === 'passed') return incOk && ex.gov.ruleEntry.successRequiresApproval === true ? cvR6(inc - applied) : null;
          return cvR6(0 - applied);
        };
        var a = E(e.alignedClass), c = E(e.correctedClass);
        e.delta = (a === null || c === null) ? null : cvR6(c - a);
        if (e.correctedClass !== e.alignedClass) { if (e.delta === null) evidenceKnown = false; else evidenceDelta = cvR6(evidenceDelta + e.delta); }
        evidence.push(e);
      });
      // An outcome change with no effect on the value (e.g. a declined increase
      // whose corrected sets now miss) doesn't call for a new value.
      var evidenceChanged = evidence.some(function (e) { return e.correctedClass && e.correctedClass !== e.alignedClass && e.delta !== 0; });
      if (!basis.changed && !evidenceChanged) { out.status = 'noChange'; out.basis = basis; out.evidence = evidence; return out; }
      if ((state.progressionDecisions || []).some(function (d) { return d.status === 'pending'; })) return na('pendingDecision');
      // Future Sessions of the series after this one.
      var members = state.memberOccurrenceIds || [], idx = members.indexOf(p.occ.occurrenceId);
      if (idx === -1) return na('stateUnavailable');
      // REVISION 1: a temporary (next-Session-only) adjustment is used by the
      // next Session to FINISH. If a later Session is already started, it will
      // use it, so no not-yet-started Session's preview includes it.
      var anyStarted = members.slice(idx + 1).some(function (o) { return p.memberOccs[o] && p.memberOccs[o].status === 'inProgress'; });
      var affected = [], unchanged = [], expectedFuture = [], first = !anyStarted;
      members.slice(idx + 1).forEach(function (o) {
        var od = p.memberOccs[o];
        var st = od ? od.status : 'unreadable';
        expectedFuture.push([o, st]);
        if (!od) { unchanged.push({ occurrenceId: o, name: null, status: 'unreadable' }); return; }
        if (st !== 'pending') { unchanged.push({ occurrenceId: o, name: od.nameSnapshot || null, status: st }); return; }
        var pres = M('planRunFailureEffectivePrescription')(state, od, p.key);
        affected.push({ occurrenceId: o, name: od.nameSnapshot || null, exerciseId: M('planRunSeriesActiveExerciseForOccurrence')(state, o) || state.exerciseId,
          orderedSets: M('planRunDeepClone')((pres && pres.orderedSets) || []), temporaryAdjustments: first ? M('planRunDeepClone')(state.temporaryAdjustments || []) : [], loadAdjustments: M('planRunDeepClone')(state.loadAdjustments || []) });
        first = false;
      });
      if (expectedFuture.some(function (x) { return x[1] === 'unreadable'; })) return na('stateUnavailable');
      if (!affected.length) return na('noFutureSession');
      var total = basis.delta === null && basis.changed ? null : cvR6((basis.delta || 0) + evidenceDelta);
      if (!evidenceKnown) total = null;
      var suggested = null;
      if (total !== null && total !== 0) {
        var amt = cvR6(cur.amount + total);
        var sv = { amount: amt, kind: cur.kind, unit: cur.unit };
        if (M('planRunReferenceValueOk')(sv, cur.kind)) suggested = sv;
      }
      var reasons = [];
      if (basis.changed) reasons.push(basis.delta === null ? 'basisUnknown' : 'basisChanged');
      if (evidenceChanged) reasons.push('evidenceChanged');
      out.status = 'offered';
      out.offer = {
        current: { amount: cur.amount, kind: cur.kind, unit: cur.unit }, suggested: suggested, totalDelta: total, basis: basis, evidence: evidence,
        affected: affected, unchanged: unchanged,
        spec: { ownerUid: p.ownerUid, workoutId: p.rev.workoutId, revisionNumber: n, planRunId: p.rev.planRunId, stateKind: 'series', stateId: p.stateId, ruleOrSeriesId: p.key,
          valueKind: cur.kind, previousValue: { amount: cur.amount, kind: cur.kind, unit: cur.unit }, suggestedValue: suggested, reasons: reasons,
          // What the Run is aligned to after this decision: carried -> the
          // corrected basis and outcomes; kept -> unchanged (as before).
          aligned: { basis: newBasis || oldBasis || null, evidence: nextAlignedEv },
          keptAligned: { basis: oldBasis || null, evidence: (function () { var o = {}; evidence.forEach(function (e) { o[e.decisionId] = e.alignedClass; }); return o; })() },
          expectedFuture: expectedFuture },
        expectedBefore: M('planRunExpectedBefore')('series', M('planRunPlainData')(state), p.head ? M('planRunPlainData')(p.head) : null)
      };
      return out;
    }

    // Reads everything for the offers of the LATEST version of a corrected
    // Run workout. get(path) -> { exists, data }.
    async function cvPlanAll(get, ownerUid, workoutId) {
      var W = await get('users/' + ownerUid + '/workouts/' + workoutId);
      if (!W.exists || !W.data || W.data.recordKind !== 'canonicalWorkout' || W.data.ownerUid !== ownerUid) return { error: 'workoutUnavailable' };
      var v1 = W.data;
      var H = await get('users/' + ownerUid + '/workoutRevisionHeads/' + workoutId);
      if (!H.exists) return { error: 'notCorrected' };
      var n = H.data.currentRevision;
      if (!Number.isInteger(n) || n < 2) return { error: 'notCorrected' };
      var R = await get('users/' + ownerUid + '/workoutRevisions/' + workoutId + '_r' + n);
      if (!R.exists || !R.data || R.data.revisionNumber !== n || R.data.workoutId !== workoutId || R.data.planRunId !== v1.planRunId || R.data.planOccurrenceId !== v1.planOccurrenceId || !Array.isArray(R.data.sessionBasis)) return { error: 'revisionUnavailable' };
      var rev = Object.assign({}, R.data, { workoutId: workoutId });
      var runRaw = await get(colPath(ownerUid, 'runs', v1.planRunId));
      if (!runRaw.exists || !M('planRunDocValid')(runRaw.data) || runRaw.data.ownerUid !== ownerUid) return { error: 'runUnavailable' };
      var occRaw = await get(colPath(ownerUid, 'occurrences', v1.planOccurrenceId));
      if (!occRaw.exists || !M('planRunOccurrenceDocValid')(occRaw.data) || !M('planRunOccurrenceIdentityOk')(occRaw.data, ownerUid, v1.planRunId, v1.planOccurrenceId) || occRaw.data.workoutId !== workoutId) return { error: 'occurrenceUnavailable' };
      var occ = occRaw.data, items = [], seriesDocs = {};
      for (var ai = 0; ai < occ.assignments.length; ai++) {
        var a = occ.assignments[ai];
        for (var ri = 0; ri < a.rules.length; ri++) {
          var rl = a.rules[ri];
          if (!rl.enabled) continue;
          var sid = M('planRunRuleEntrySeriesId')(rl);
          var stateKind = sid !== null ? 'series' : 'rule', key = sid !== null ? sid : rl.planRuleId;
          var path = frStatePath(ownerUid, v1.planRunId, stateKind, key);
          var sRaw = await get(path);
          var state = (sRaw.exists && frStateValid(stateKind, sRaw.data, ownerUid, v1.planRunId, key)) ? sRaw.data : null;
          if (state && stateKind === 'series') seriesDocs[sid] = state;
          items.push({ rl: rl, asg: a, stateKind: stateKind, key: key, stateId: path.split('/').pop(), state: state });
        }
      }
      var effectiveOcc = M('planRunFailureEffectiveOccurrence')(occ, seriesDocs);
      var occCache = {};
      var occOf = async function (o) {
        if (occCache[o] !== undefined) return occCache[o];
        var r = await get(colPath(ownerUid, 'occurrences', o));
        occCache[o] = (r.exists && M('planRunOccurrenceDocValid')(r.data) && M('planRunOccurrenceIdentityOk')(r.data, ownerUid, v1.planRunId, o)) ? r.data : null;
        return occCache[o];
      };
      var srcOccs = {};
      for (var i = 0; i < items.length; i++) {
        var st = items[i].state;
        if (!st || items[i].stateKind !== 'series') continue;
        var ref = M('planRunFailureScheduleRef')(st, occ.occurrenceId);
        if (ref !== occ.occurrenceId && M('planRunIsId')(ref)) srcOccs[ref] = await occOf(ref);
      }
      var out = [];
      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        var act = it.state && it.stateKind === 'series' ? M('planRunSeriesActiveExerciseForOccurrence')(it.state, occ.occurrenceId) : undefined;
        var links = {};
        if (it.state && it.stateKind === 'series') {
          for (var k = 2; k <= n; k++) {
            var L = await get(cvLinkPath(ownerUid, cvLinkId(workoutId, k, 'series', it.stateId)));
            if (L.exists && cvLinkDocValid(L.data) && L.data.ownerUid === ownerUid && L.data.planRunId === v1.planRunId) links[k] = L.data;
          }
        }
        var head = null, memberOccs = {}, app = null;
        if (it.state && it.stateKind === 'series' && !links[n]) {
          var hr = await get(headPath(ownerUid, 'series', it.stateId));
          head = hr.exists ? hr.data : null;
          var mem = it.state.memberOccurrenceIds || [], mi = mem.indexOf(occ.occurrenceId);
          if (mi !== -1) for (var m = mi + 1; m < mem.length; m++) memberOccs[mem[m]] = await occOf(mem[m]);
          var ar = await get(colPath(ownerUid, 'applications', M('planRunBuildApplicationId')(v1.planRunId, it.rl.planRuleId, workoutId)));
          app = (ar.exists && M('planRunApplicationDocValid')(ar.data)) ? ar.data : null;
        }
        out.push(cvPlanItem({ ownerUid: ownerUid, rl: it.rl, asg: it.asg, stateKind: it.stateKind, key: it.key, stateId: it.stateId, state: it.state, rev: rev, revDoc: R.data, v1: v1, n: n,
          runDoc: runRaw.data, occ: occ, effectiveOcc: effectiveOcc, activeExerciseId: act, srcOccs: srcOccs, links: links, head: head, memberOccs: memberOccs, app: app }));
      }
      return { revisionNumber: n, runStatus: runRaw.data.status, items: out };
    }
    function cvInputOk(input) { return M('planRunIsPlainObject')(input) && M('planRunIsId')(input.ownerUid) && M('planRunIsId')(input.workoutId); }

    // Read-only: the decided links and current offers for a corrected workout.
    // Plain reads (like fsPlanRunReadCorrectionContext): what is shown is a
    // preview; carry and keep re-check everything in their own transaction.
    // { outcome: 'verified', revisionNumber, runStatus, items } | { outcome: <error> }
    async function fsPlanRunPlanCorrectionValues(input) {
      disabledGate();
      if (!cvInputOk(input)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (input.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      try {
        var c = await cvPlanAll(async function (p) { var sn = await deps.getDoc(p); return { exists: !!sn.exists, data: sn.exists ? sn.data : null }; }, input.ownerUid, input.workoutId);
        if (c.error) return { outcome: c.error };
        return { outcome: 'verified', revisionNumber: c.revisionNumber, runStatus: c.runStatus, items: M('planRunPlainData')(c.items) };
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // The re-checks shared by carry and keep, inside a transaction: the
    // correction version is still the workout's latest, the link isn't
    // there yet, the value is still the one the offer was built on, and
    // the future Sessions haven't changed (a Session started, finished or
    // skipped since the offer was shown).
    async function cvRecheck(tx, sp, state) {
      var h = await tx.get('users/' + sp.ownerUid + '/workoutRevisionHeads/' + sp.workoutId);
      if (!h.exists || h.data.currentRevision !== sp.revisionNumber) return { fence: 'conflict', reason: 'newerCorrection' };
      var r = await tx.get('users/' + sp.ownerUid + '/workoutRevisions/' + sp.workoutId + '_r' + sp.revisionNumber);
      if (!r.exists || r.data.planRunId !== sp.planRunId) return { fence: 'notEligible', reason: 'revisionUnavailable' };
      var l = await tx.get(cvLinkPath(sp.ownerUid, cvLinkId(sp.workoutId, sp.revisionNumber, sp.stateKind, sp.stateId)));
      if (l.exists) return { fence: 'conflict', reason: 'alreadyDecided' };
      if (!state || !cvSame(state.currentValue, sp.previousValue) || state.currentValue.kind !== sp.valueKind) return { fence: 'conflict', reason: 'valueChanged' };
      for (var i = 0; i < sp.expectedFuture.length; i++) {
        var o = await tx.get(colPath(sp.ownerUid, 'occurrences', sp.expectedFuture[i][0]));
        if (!o.exists || o.data.status !== sp.expectedFuture[i][1]) return { fence: 'conflict', reason: 'sessionsChanged' };
      }
      if ((state.progressionDecisions || []).some(function (d) { return d.status === 'pending'; })) return { fence: 'conflict', reason: 'pendingDecision' };
      return null;
    }
    // Carry forward: the published reference edit + the link, one transaction.
    // Called by the attempt controller with the attempt's immutable request.
    async function fsPlanRunCarryCorrectionValue(pkg, spec) {
      if (!cvSpecOk(spec) || !M('planRunIsPlainObject')(pkg) || spec.ownerUid !== pkg.ownerUid || spec.planRunId !== pkg.planRunId || spec.stateKind !== pkg.stateKind
        || spec.stateId !== pkg.stateId || spec.ruleOrSeriesId !== pkg.ruleOrSeriesId || !cvValueOk(pkg.newValue, spec.valueKind) || cvSame(pkg.newValue, spec.previousValue)) return { outcome: 'invalidInput', reason: 'malformedLink' };
      var reasons = spec.reasons.slice();
      if (!spec.suggestedValue || !cvSame(pkg.newValue, spec.suggestedValue)) { if (reasons.indexOf('lifterValue') === -1) reasons.push('lifterValue'); }
      var sp = Object.assign({}, spec, { reasons: reasons });
      return editReferenceTx(pkg, {
        check: function (tx, ctx) { return cvRecheck(tx, sp, ctx.state); },
        write: function (tx, ctx, refs) { tx.set(cvLinkPath(sp.ownerUid, cvLinkId(sp.workoutId, sp.revisionNumber, sp.stateKind, sp.stateId)), cvBuildLink(sp, 'carriedForward', pkg.newValue, pkg.operationId, serverTs())); }
      });
    }
    // Keep the current value: the link only. Idempotent for the same decision.
    async function fsPlanRunKeepCorrectionValue(spec) {
      disabledGate();
      if (!cvSpecOk(spec)) return { outcome: 'invalidInput', reason: 'malformedLink' };
      if (spec.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      try {
        return await deps.transaction(async function (tx) {
          var lp = cvLinkPath(spec.ownerUid, cvLinkId(spec.workoutId, spec.revisionNumber, spec.stateKind, spec.stateId));
          var l = await tx.get(lp);
          if (l.exists) return cvLinkDocValid(l.data) && l.data.kind === 'kept' && cvSame(l.data.previousValue, spec.previousValue) ? { outcome: 'alreadySaved', link: cvPublicLink(l.data) } : { outcome: 'alreadyDecided', link: cvLinkDocValid(l.data) ? cvPublicLink(l.data) : null };
          var run = await tx.get(colPath(spec.ownerUid, 'runs', spec.planRunId));
          var s = await tx.get(refStatePath(spec.ownerUid, spec.stateKind, spec.stateId));
          if (!run.exists || run.data.status !== 'active' || !s.exists || s.data.planRunId !== spec.planRunId || M('planRunReferenceIdOf')(spec.stateKind, s.data) !== spec.ruleOrSeriesId) return { outcome: 'notEligible', reason: 'runNotActive' };
          var why = await cvRecheck(tx, spec, M('planRunPlainData')(s.data));
          if (why) return { outcome: why.fence === 'conflict' ? 'conflict' : 'notEligible', reason: why.reason };
          var doc = cvBuildLink(spec, 'kept', null, null, serverTs());
          tx.set(lp, doc);
          return { outcome: 'saved' };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }
    // Repair: a carry-forward attempt confirmed committed (receipt) whose link
    // is missing -- possible only if an older build retried the attempt
    // without its link. Creates the link from the receipt (the rules check it
    // against the receipt). Never changes the Run.
    async function fsPlanRunEnsureCorrectionLink(pkg, spec) {
      disabledGate();
      if (!cvSpecOk(spec) || !M('planRunIsPlainObject')(pkg) || !M('planRunIsId')(pkg.operationId) || spec.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'malformedLink' };
      var attempt = attemptOf(M('PLAN_RUN_NEW_OPERATION_TYPES').edit, pkg);
      try {
        return await deps.transaction(async function (tx) {
          var lp = cvLinkPath(spec.ownerUid, cvLinkId(spec.workoutId, spec.revisionNumber, spec.stateKind, spec.stateId));
          var l = await tx.get(lp);
          if (l.exists) return { outcome: cvLinkDocValid(l.data) && l.data.operationId === pkg.operationId ? 'present' : 'otherDecision' };
          var op = await tx.get(colPath(spec.ownerUid, 'operations', pkg.operationId));
          var c = op.exists ? M('planRunClassifyAttemptEvidence')(op.data, attempt) : null;
          if (!c || c.outcome !== 'committed') return { outcome: 'notCommitted' };
          var reasons = spec.reasons.slice();
          if (!spec.suggestedValue || !cvSame(pkg.newValue, spec.suggestedValue)) { if (reasons.indexOf('lifterValue') === -1) reasons.push('lifterValue'); }
          tx.set(lp, cvBuildLink(Object.assign({}, spec, { reasons: reasons }), 'carriedForward', pkg.newValue, pkg.operationId, serverTs()));
          return { outcome: 'repaired' };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    async function fsPlanRunReadForDisplay(pkg) {
      disabledGate();
      // Step 1: validate input shape, mode, and ownerUid -- zero I/O on any
      // failure.
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var ownerUid = pkg.ownerUid, planRunId = pkg.planRunId, occurrenceId = pkg.occurrenceId, mode = pkg.mode;
      if (mode !== 'launch' && mode !== 'display') return { outcome: 'invalidInput', reason: 'invalidMode' };
      if (!M('planRunIsId')(ownerUid) || !M('planRunIsId')(planRunId) || !M('planRunIsId')(occurrenceId)) {
        return { outcome: 'invalidInput', reason: 'malformedInput' };
      }
      if (ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };

      // Step 2: read the Run (read 1 of 2).
      var runRaw;
      try {
        runRaw = await deps.getDoc(colPath(ownerUid, 'runs', planRunId));
      } catch (err) { throw classifyRunTransactionFailure(err); }
      // Step 3.
      if (!runRaw.exists) return { outcome: 'runAbsent' };
      var run = runRaw.data;
      if (!M('planRunDocValid')(run) || !M('planRunActiveSlotIdOk')(run)) return { outcome: 'runMalformed' };
      if (run.ownerUid !== ownerUid || run.planRunId !== planRunId) return { outcome: 'runSelfIdentityMismatch' };
      // Step 4 (launch mode only).
      if (mode === 'launch' && run.status !== 'active') return { outcome: 'runNotActive' };

      // Step 5: only now, after the Run is fully validated, read the
      // occurrence (read 2 of 2).
      var occRaw;
      try {
        occRaw = await deps.getDoc(colPath(ownerUid, 'occurrences', occurrenceId));
      } catch (err) { throw classifyRunTransactionFailure(err); }
      // Step 6.
      if (!occRaw.exists) return { outcome: 'occurrenceAbsent' };
      var occurrence = occRaw.data;
      if (!M('planRunOccurrenceDocValid')(occurrence)) return { outcome: 'occurrenceMalformed' };
      if (occurrence.ownerUid !== ownerUid || occurrence.occurrenceId !== occurrenceId) {
        return { outcome: 'occurrenceSelfIdentityMismatch' };
      }
      // Step 7 (corrected Round 6 §3A.3.2): shared cross-document binding
      // helper, in place of the original inline four-field OR-check.
      if (!M('planRunOccurrenceRunBindingOk')(occurrence, run)) return { outcome: 'occurrenceRunBindingMismatch' };
      // Step 8 (launch mode only).
      if (mode === 'launch') {
        var notEligible = (occurrence.status === 'completed' || occurrence.status === 'skipped') ||
          run.remainingOccurrenceIds.indexOf(occurrenceId) === -1;
        if (notEligible) return { outcome: 'occurrenceNotEligible' };
      }

      // Step 9: §3A.3.4 -- identity fields the caller already supplied are
      // RETAINED (not stripped) in the returned run/occurrence objects; both
      // are deep-cloned, never a live driver reference.
      return {
        outcome: 'verified',
        run: M('planRunDeepClone')(run),
        occurrence: M('planRunDeepClone')(occurrence)
      };
    }

    // =========================================================================
    // OPTIONAL PROGRESSION STARTING VALUES -- NEEDS-ATTENTION DISCOVERY
    // (Round 6 controlling contract, this implementation round's Required
    // Implementation item 6). Direct structural mirror of
    // `fsPlanRunListActiveRuns` immediately above: same owner-scope
    // validation, same single-query-per-call discipline, same fail-closed-
    // per-page integrity behavior, same deep-cloned return shape -- the
    // README-level precedent the Round 6 spec itself names for this
    // function. Read-only; never writes.
    //
    // Query (exact, per the Round 6 controlling contract): `schemaVersion ==
    // 2`, `currentValue.kind == 'trainingMax'`, `isCurrentValueUnresolved ==
    // true`, `orderBy('createdAt','asc')`, then
    // `orderBy(FieldPath.documentId(),'asc')` as the unique tiebreaker
    // (never `planRuleId`, which repeats across different Runs for the same
    // Rule). Cursor shape `{createdAtTimestamp, documentId}`, versioned/
    // owner-bound via `planRunEncodeUnresolvedTrainingMaxCursor`/
    // `planRunDecodeUnresolvedTrainingMaxCursor` (plan-run-model.js),
    // validated BEFORE any Firestore I/O, exactly mirroring
    // `fsPlanRunListActiveRuns`'s own cursor-first-validation discipline.
    //
    // Pagination/refresh contract (Required Implementation item 7): this
    // function itself has no notion of "page one" vs. a later page beyond
    // whatever cursor the caller passes -- "always start from page one on
    // open/reopen", "no cursor survives close/reopen", and "an explicit
    // refresh action" are all caller-side (UI) state-management behaviors,
    // not something this read-only query function enforces on its own
    // (mirroring `fsPlanRunListActiveRuns`, which is equally agnostic to
    // when its own caller chooses to start over). DISCLOSED IN THE
    // IMPLEMENTATION REPORT: the rendered-browser UI screen that actually
    // calls this function, applies that open/reopen/refresh contract, and
    // renders the returned entries was NOT built this round -- this round
    // delivers the complete, independently testable persistence-layer
    // function only; wiring it into a real needs-attention screen is an
    // unresolved activation prerequisite, not a silently-skipped
    // requirement.
    // =========================================================================
    async function fsPlanRunListUnresolvedTrainingMaxStates(ownerUid, opts) {
      disabledGate();
      if (!M('planRunIsId')(ownerUid)) return { outcome: 'invalidInput', reason: 'malformedOwnerUid' };
      if (ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var o = opts || {};
      if (!M('planRunIsPlainObject')(o)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var cursorInput = (o.cursor === undefined) ? null : o.cursor;
      if (cursorInput !== null && typeof cursorInput !== 'string') {
        return { outcome: 'invalidInput', reason: 'malformedInput' };
      }

      var PAGE_SIZE = 20;

      if (cursorInput !== null && deps.decodeUnresolvedTrainingMaxCursor(cursorInput, ownerUid).invalid) {
        return { outcome: 'invalidCursor' };
      }

      var page;
      try {
        // Exactly ONE call to deps.queryUnresolvedTrainingMaxPage per
        // invocation that reaches this point, mirroring
        // deps.queryActiveRunsPage's own single-query discipline.
        page = await deps.queryUnresolvedTrainingMaxPage(ownerUid, { limit: PAGE_SIZE, cursor: cursorInput });
      } catch (err) {
        throw classifyRunTransactionFailure(err);
      }

      var stateDocValidV2 = M('planRunProgressionStateDocValidV2');
      var clone = M('planRunDeepClone');
      var entries = [];
      for (var i = 0; i < page.docs.length; i++) {
        var data = page.docs[i].data;
        var documentId = page.docs[i].id;
        // Narrowed integrity contract (Round 6 controlling §6, carried
        // unchanged from the specification): validate ONLY the documents
        // this query actually returned. A malformed returned document fails
        // the entire page as an integrity conflict, exactly like
        // fsPlanRunListActiveRuns -- but this function never claims to have
        // discovered a contradiction among documents the query's own
        // filters would have excluded (e.g. a v1 document, or a resolved
        // v2 document) -- those are simply never fetched, and their
        // non-appearance here is never reported as a finding.
        if (!stateDocValidV2(data) || data.ownerUid !== ownerUid || data.currentValue.kind !== 'trainingMax' || data.isCurrentValueUnresolved !== true) {
          return { outcome: 'integrityConflict', reason: 'malformedOrForeignUnresolvedTrainingMaxState' };
        }
        entries.push({ documentId: documentId, state: clone(data) });
      }

      return {
        outcome: 'ok',
        entries: entries,
        hasMore: !!page.hasMore,
        nextCursor: page.hasMore ? page.lastCursor : null
      };
    }

    // =========================================================================
    // FIRST-WORKOUT EVALUATION: WORKING LOAD CHOICE, REFERENCE EDITS, ATTEMPT
    // STATUS AND FENCES (spec revision 3.3 sections 3.2, 4.1-4.4, 5.2, 9.4;
    // protocol proof revision 3, verified). No interface uses these yet.
    //
    // Outcomes:
    //   committed          this send wrote the receipt (and its changes)
    //   alreadyCommitted   a receipt for this attempt was already there
    //   notEligible / conflict
    //                      this send wrote a FENCE (same commit) -- the attempt
    //                      can never commit; the caller confirms it by Check Status
    //   alreadyFenced      a fence for this attempt was already there
    //   integrityConflict  any other document at the operation id
    //   invalidInput       nothing was sent
    // A thrown error (refusal, timeout, lost acknowledgement) proves NOTHING:
    // the caller records the attempt as Unconfirmed (spec 9.4, I9).
    // =========================================================================
    function headPath(ownerUid, stateKind, stateId) { return 'users/' + ownerUid + '/planProgramRunReferenceHeads/' + M('planRunHeadId')(stateKind, stateId); }
    function refStatePath(ownerUid, stateKind, stateId) { return colPath(ownerUid, stateKind === 'rule' ? 'progressionState' : 'seriesState', stateId); }
    // A Timestamp for a value the Rules compare with a stored Timestamp.
    function exactTimestamp(parts) { return deps.makeTimestamp ? deps.makeTimestamp(parts.seconds, parts.nanoseconds) : { seconds: parts.seconds, nanoseconds: parts.nanoseconds }; }
    function serverTs() { return deps.serverTimestamp ? deps.serverTimestamp() : deps.timestamp(); }
    function attemptOf(type, pkg) { return { ownerUid: pkg.ownerUid, operationId: pkg.operationId, type: type, hash: packageHash(pkg), pkg: pkg }; }
    function existingOutcome(doc, attempt) {
      var c = M('planRunClassifyAttemptEvidence')(doc, attempt);
      if (c.outcome === 'committed') return { outcome: 'alreadyCommitted', reason: c.reason };
      if (c.outcome === 'notCommitted') return { outcome: 'alreadyFenced', reason: c.reason };
      return { outcome: 'integrityConflict', reason: c.reason };
    }
    function writeFence(tx, attempt, reason) {
      var T = M('PLAN_RUN_NEW_OPERATION_TYPES');
      void T;
      tx.set(colPath(attempt.ownerUid, 'operations', attempt.operationId),
        M('planRunBuildFence')(attempt.ownerUid, attempt.operationId, attempt.hash, attempt.pkg.planRunId, attempt.type, reason, serverTs()));
    }
    function plainSnap(snap) { return snap.exists ? M('planRunPlainData')(snap.data) : null; }

    // Read a reference for the TM / WL controls (spec 5.2): the state, its head
    // and the expectedBefore an edit package carries.
    async function fsPlanRunReadReferenceForEdit(input) {
      disabledGate();
      if (!M('planRunIsPlainObject')(input) || !M('planRunIsId')(input.ownerUid) || !M('planRunIsId')(input.stateId) || (input.stateKind !== 'rule' && input.stateKind !== 'series')) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (input.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      try {
        return await deps.transaction(async function (tx) {
          var s = plainSnap(await tx.get(refStatePath(input.ownerUid, input.stateKind, input.stateId)));
          var h = plainSnap(await tx.get(headPath(input.ownerUid, input.stateKind, input.stateId)));
          if (!s) return { outcome: 'notFound' };
          return { outcome: 'ok', state: s, head: h, expectedBefore: M('planRunExpectedBefore')(input.stateKind, s, h) };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // Choose your Working Load (spec 3.2).
    async function fsPlanRunChooseWorkingLoad(pkg) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var v = M('planRunValidateChooseWorkingLoadPackage')(pkg);
      if (!v.ok) return { outcome: 'invalidInput', reason: v.reason };
      var attempt = attemptOf(M('PLAN_RUN_NEW_OPERATION_TYPES').choice, pkg);
      try {
        return await deps.transaction(async function (tx) {
          var opSnap = await tx.get(colPath(pkg.ownerUid, 'operations', pkg.operationId));
          if (opSnap.exists) return existingOutcome(opSnap.data, attempt);
          var run = plainSnap(await tx.get(colPath(pkg.ownerUid, 'runs', pkg.planRunId)));
          var sPath = refStatePath(pkg.ownerUid, pkg.stateKind, pkg.stateId);
          var s = plainSnap(await tx.get(sPath));
          var hPath = headPath(pkg.ownerUid, pkg.stateKind, pkg.stateId);
          var h = plainSnap(await tx.get(hPath));
          var ruleId = s ? (pkg.stateKind === 'rule' ? s.planRuleId : (s.memberRuleIds || {})[s.lastProcessedOccurrenceId]) : null;
          var record = s && M('planRunIsId')(ruleId) ? plainSnap(await tx.get(colPath(pkg.ownerUid, 'applications', M('planRunBuildApplicationId')(pkg.planRunId, ruleId, pkg.workoutId)))) : null;
          var workout = plainSnap(await tx.get(workoutPath(pkg.ownerUid, pkg.workoutId)));
          var occ = workout && M('planRunIsId')(workout.planOccurrenceId) ? plainSnap(await tx.get(colPath(pkg.ownerUid, 'occurrences', workout.planOccurrenceId))) : null;
          var gov = null;
          if (occ && s) {
            var effOcc = pkg.stateKind === 'series' ? M('planRunFailureEffectiveOccurrence')(occ, (function () { var o = {}; o[s.seriesId] = s; return o; })()) : occ;
            var asg = (occ.assignments || []).filter(function (a) { return (a.rules || []).some(function (rl) { return rl.planRuleId === ruleId; }); })[0];
            gov = asg ? M('planRunGoverningRuleAndAssignment')(effOcc, asg.planAssignmentId, ruleId) : null;
          }
          var evaluatedExerciseId = s ? (pkg.stateKind === 'series' ? M('planRunSeriesActiveExerciseForOccurrence')(s, s.lastProcessedOccurrenceId) : (gov && gov.assignment ? gov.assignment.exerciseId : s.exerciseId)) : null;
          var elig = M('planRunChoiceEligibility')({ run: run, state: s, stateKind: pkg.stateKind, head: h, record: record, workout: workout,
            ruleEntry: gov && gov.ruleEntry, assignment: gov && gov.assignment, pkg: pkg,
            tracking: M('planRunExerciseTrackingOf')(deps.exerciseTracking, evaluatedExerciseId) });
          if (!elig.ok) {
            // The app's own transaction fences the attempt in the same commit,
            // so the rejection becomes definitive once a server read confirms it.
            writeFence(tx, attempt, 'notEligible');
            return { outcome: 'notEligible', reason: elig.reason };
          }
          var now = deps.timestamp();
          var patch = { currentValue: pkg.chosen, isCurrentValueUnresolved: false, initializationSource: 'establishedFromLoggedPerformance', updatedAt: serverTs() };
          // At most one pending decision (spec 3.2), from W's recorded evaluation,
          // based on the chosen value.
          var kind = null;
          if (record.outcome === 'applied' && record.decision === 'failed' && Object.prototype.hasOwnProperty.call(gov.ruleEntry, 'failureRecommendation')) kind = 'failure';
          var isSeries = pkg.stateKind === 'series';
          var eff = isSeries ? M('planRunFailureEffectivePrescription')(s, occ, s.seriesId) : { sourceOccurrenceId: occ.occurrenceId, orderedSets: (s.prescription || {}).orderedSets, evaluation: (s.prescription || {}).evaluation };
          var inc = eff.evaluation ? M('planRunFailureEvaluationIncrease')(eff.evaluation, 'workingLoad') : 0;
          if (record.outcome === 'applied' && record.decision === 'passed' && inc) kind = 'success';
          if (kind && (!eff.evaluation || !eff.orderedSets)) kind = null;
          var newDecision = null;
          if (kind) {
            var prior = Array.isArray(s.progressionDecisions) ? s.progressionDecisions : [];
            var entry = M('planRunFailureBuildPendingEntry')({
              kind: kind, sequence: prior.length + 1,
              occurrenceId: isSeries ? s.lastProcessedOccurrenceId : occ.occurrenceId,
              workoutId: pkg.workoutId,
              finishOperationId: isSeries ? s.lastOperationId : pkg.finishOperationId,
              occurrenceIndex: isSeries ? s.memberOccurrenceIds.indexOf(s.lastProcessedOccurrenceId) : null,
              planRuleId: ruleId, planAssignmentId: gov.assignment.planAssignmentId,
              sourceOccurrenceId: eff.sourceOccurrenceId, orderedSets: eff.orderedSets, evaluation: eff.evaluation,
              value: pkg.chosen,
              adjustmentsInEffect: (s.temporaryAdjustments || []).concat(s.loadAdjustments || []),
              recommendation: kind === 'failure' ? eff.evaluation.failureRecommendation : null,
              increase: kind === 'success' ? inc : null,
              proposedValue: kind === 'success' ? { kind: 'workingLoad', amount: Math.round((pkg.chosen.amount + inc) * 1e6) / 1e6, unit: pkg.chosen.unit } : null,
              remainingOccurrenceIds: isSeries ? M('planRunFailureLaterMembers')(s, s.lastProcessedOccurrenceId) : [],
              now: now
            });
            var times = Object.assign({}, s.decisionTimes || {});
            times[entry.decisionId] = { recordedAt: serverTs(), decidedAt: null };
            patch.progressionDecisions = prior.concat([entry]);
            patch.decisionTimes = times;
            newDecision = { stateKind: pkg.stateKind, decisionId: entry.decisionId, kind: kind };
          }
          var count = (h ? h.changeCount : 0) + 1;
          var refs = M('planRunChoiceResultRefs')(pkg, count);
          tx.update(sPath, patch);
          tx.set(colPath(pkg.ownerUid, 'operations', pkg.operationId), M('planRunBuildNewOperationReceipt')(pkg.ownerUid, pkg.operationId, attempt.type, attempt.hash, refs, serverTs()));
          tx.set(hPath, M('planRunBuildHead')(pkg.ownerUid, pkg.planRunId, pkg.stateKind, pkg.stateId, count, pkg.operationId, attempt.type, serverTs()));
          return newDecision ? { outcome: 'committed', resultRefs: refs, progressionDecision: newDecision } : { outcome: 'committed', resultRefs: refs };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    // Set / edit the Training Max or Working Load (spec 5.2).
    async function fsPlanRunEditReference(pkg) { return editReferenceTx(pkg, null); }
    // The edit transaction. PHASE 2B: `hook` (optional) adds the checks and
    // the one extra write of a correction carry-forward INSIDE the same
    // transaction: hook.check(tx, ctx) runs after the published checks and
    // returns null or { fence: 'conflict' | 'notEligible', reason }; a fence
    // is written exactly as for the published refusals. hook.write(tx, ctx,
    // refs) adds its document after the published writes. Without a hook
    // this is the published edit, unchanged.
    async function editReferenceTx(pkg, hook) {
      disabledGate();
      if (!M('planRunIsPlainObject')(pkg)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var v = M('planRunValidateReferenceEditPackage')(pkg);
      if (!v.ok) return { outcome: 'invalidInput', reason: v.reason };
      var attempt = attemptOf(M('PLAN_RUN_NEW_OPERATION_TYPES').edit, pkg);
      try {
        return await deps.transaction(async function (tx) {
          var opSnap = await tx.get(colPath(pkg.ownerUid, 'operations', pkg.operationId));
          if (opSnap.exists) return existingOutcome(opSnap.data, attempt);
          var run = plainSnap(await tx.get(colPath(pkg.ownerUid, 'runs', pkg.planRunId)));
          var sPath = refStatePath(pkg.ownerUid, pkg.stateKind, pkg.stateId);
          var s = plainSnap(await tx.get(sPath));
          var hPath = headPath(pkg.ownerUid, pkg.stateKind, pkg.stateId);
          var h = plainSnap(await tx.get(hPath));
          if (!run || run.status !== 'active' || !s || s.status !== 'active' || s.successRequiresApproval !== true
            || s.planRunId !== pkg.planRunId || M('planRunReferenceIdOf')(pkg.stateKind, s) !== pkg.ruleOrSeriesId) {
            writeFence(tx, attempt, 'notEligible');
            return { outcome: 'notEligible', reason: !run || run.status !== 'active' ? 'runNotActive' : 'notEligible' };
          }
          if (!M('planRunExpectedBeforeMatches')(pkg.stateKind, s, h, pkg.expectedBefore)) {
            writeFence(tx, attempt, 'conflict');
            return { outcome: 'conflict', reason: 'changedSinceOpened', current: s.currentValue };
          }
          var ctx = { run: run, state: s, head: h, statePath: sPath };
          if (hook) {
            var refusal = await hook.check(tx, ctx);
            if (refusal) {
              writeFence(tx, attempt, refusal.fence);
              return { outcome: refusal.fence === 'conflict' ? 'conflict' : 'notEligible', reason: refusal.reason, current: s.currentValue };
            }
          }
          var count = (h ? h.changeCount : 0) + 1;
          var refs = M('planRunEditResultRefs')(pkg, count);
          refs.expectedUpdatedAt = exactTimestamp(refs.expectedUpdatedAt);
          tx.update(sPath, { currentValue: pkg.newValue, isCurrentValueUnresolved: false,
            initializationSource: s.isCurrentValueUnresolved === true ? 'manual' : s.initializationSource, updatedAt: serverTs() });
          tx.set(colPath(pkg.ownerUid, 'operations', pkg.operationId), M('planRunBuildNewOperationReceipt')(pkg.ownerUid, pkg.operationId, attempt.type, attempt.hash, refs, serverTs()));
          tx.set(hPath, M('planRunBuildHead')(pkg.ownerUid, pkg.planRunId, pkg.stateKind, pkg.stateId, count, pkg.operationId, attempt.type, serverTs()));
          if (hook) hook.write(tx, ctx, M('planRunEditResultRefs')(pkg, count));
          return { outcome: 'committed', resultRefs: M('planRunEditResultRefs')(pkg, count) };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    function attemptInputOk(input) {
      var T = M('PLAN_RUN_NEW_OPERATION_TYPES');
      return M('planRunIsPlainObject')(input) && M('planRunIsPlainObject')(input.pkg)
        && [T.choice, T.edit, T.finish].indexOf(input.type) !== -1
        && M('planRunIsId')(input.pkg.ownerUid) && M('planRunIsId')(input.pkg.operationId) && M('planRunIsId')(input.pkg.planRunId);
    }

    // Check Status for any attempt (spec 9.4): a server read of the operation
    // id, classified by exact evidence validation against the attempt's own
    // prepared package. A Finish receipt is then reconciled in full by the
    // existing fsPlanRunCheckFinishStatus. Returns
    //   { outcome: 'committed' | 'notCommitted' | 'integrityConflict' | 'unconfirmed', reason }.
    async function fsPlanRunCheckAttemptStatus(input) {
      disabledGate();
      if (!attemptInputOk(input)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var pkg = input.pkg;
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var attempt = attemptOf(input.type, pkg);
      var doc;
      try {
        // A transaction's reads go to the server (never the local cache).
        doc = await deps.transaction(async function (tx) { var sn = await tx.get(colPath(pkg.ownerUid, 'operations', pkg.operationId)); return sn.exists ? sn.data : null; });
      } catch (err) { return { outcome: 'unconfirmed', reason: 'unreadable', error: (err && err.code) || String(err) }; }
      if (doc === null) return { outcome: 'unconfirmed', reason: 'noReceiptYet' };
      var c = M('planRunClassifyAttemptEvidence')(doc, attempt);
      if (c.outcome !== 'committed' || input.type !== M('PLAN_RUN_NEW_OPERATION_TYPES').finish) return c;
      var fin;
      try { fin = await fsPlanRunCheckFinishStatus(pkg); } catch (err) { return { outcome: 'unconfirmed', reason: 'unreadable', error: (err && err.code) || String(err) }; }
      // The receipt's package hash was already matched exactly above
      // (planRunClassifyAttemptEvidence); the existing status reconciliation
      // re-reads the Finish by identity (it does not re-hash) and must agree.
      var sortedRefs = function (r) { var o = M('planRunPlainData')(r || {}); Object.keys(o).forEach(function (k) { if (Array.isArray(o[k])) o[k] = o[k].slice().sort(); }); return M('planRunCanonicalJson')(o); };
      if (fin.outcome === 'alreadyCommitted' && sortedRefs(fin.resultRefs) === sortedRefs(doc.resultRefs)) return { outcome: 'committed', reason: 'receiptReconciled' };
      return { outcome: 'integrityConflict', reason: 'finishReceiptNotReconciled', detail: fin.outcome + (fin.reason ? ':' + fin.reason : '') };
    }

    // Stop this save (spec 9.4): fence the operation id so the attempt can
    // never commit. Idempotent: an existing document is classified instead.
    async function fsPlanRunFenceAttempt(input) {
      disabledGate();
      if (!attemptInputOk(input) || M('PLAN_RUN_FENCE_REASONS').indexOf(input.reason) === -1) return { outcome: 'invalidInput', reason: 'malformedInput' };
      var pkg = input.pkg;
      if (pkg.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var attempt = attemptOf(input.type, pkg);
      try {
        return await deps.transaction(async function (tx) {
          var opSnap = await tx.get(colPath(pkg.ownerUid, 'operations', pkg.operationId));
          if (opSnap.exists) return existingOutcome(opSnap.data, attempt);
          writeFence(tx, attempt, input.reason);
          return { outcome: 'fenced', reason: input.reason };
        });
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }
    function fsPlanRunAttemptPackageHash(pkg) { return packageHash(pkg); }

    // RELEASE B -- which Working Loads of a Run can be chosen after a workout
    // (spec 3.1), for the screens. Display only: the choice itself re-checks
    // everything in its own transaction (fsPlanRunChooseWorkingLoad).
    // input: { ownerUid, planRunId, occurrenceIds } (the Run's known Sessions)
    // Returns { outcome: 'verified', choices: [{ stateKind, stateId, ruleOrSeriesId,
    //   exerciseId, seriesName, workoutId, occurrenceId, finishOperationId (series:
    //   the state's lastOperationId; standalone: W's single committed Finish
    //   receipt, or null), choices: [{kind, amount, unit}] }] }.
    async function fsPlanRunListWorkingLoadChoices(input) {
      disabledGate();
      if (!M('planRunIsPlainObject')(input) || !M('planRunIsId')(input.ownerUid) || !M('planRunIsId')(input.planRunId) || !Array.isArray(input.occurrenceIds)) return { outcome: 'invalidInput', reason: 'malformedInput' };
      if (input.ownerUid !== deps.currentUid()) return { outcome: 'invalidInput', reason: 'ownerMismatch' };
      var ownerUid = input.ownerUid, planRunId = input.planRunId;
      try {
        var runRaw = await deps.getDoc(colPath(ownerUid, 'runs', planRunId));
        if (!runRaw.exists || !M('planRunDocValid')(runRaw.data) || runRaw.data.ownerUid !== ownerUid) return { outcome: 'runUnavailable' };
        var run = runRaw.data;
        var occIds = input.occurrenceIds.concat(run.remainingOccurrenceIds).filter(function (o, i, arr) { return M('planRunIsId')(o) && arr.indexOf(o) === i; });
        var targets = {}, occCache = {};
        for (var i = 0; i < occIds.length; i++) {
          var oRaw = await deps.getDoc(colPath(ownerUid, 'occurrences', occIds[i]));
          if (!oRaw.exists || !M('planRunOccurrenceDocValid')(oRaw.data) || !M('planRunOccurrenceIdentityOk')(oRaw.data, ownerUid, planRunId, occIds[i])) continue;
          occCache[occIds[i]] = oRaw.data;
          oRaw.data.assignments.forEach(function (a) {
            a.rules.forEach(function (rl) {
              if (!rl.enabled || rl.successRequiresApproval !== true || rl.adjustmentType !== 'addLoad') return;
              var sid = M('planRunRuleEntrySeriesId')(rl);
              var t = sid !== null ? { stateKind: 'series', key: sid, ruleOrSeriesId: sid } : { stateKind: 'rule', key: rl.planRuleId, ruleOrSeriesId: rl.planRuleId };
              targets[t.stateKind + ':' + t.key] = t;
            });
          });
        }
        var out = [];
        var keys = Object.keys(targets);
        for (var k = 0; k < keys.length; k++) {
          var t = targets[keys[k]];
          var sPath = frStatePath(ownerUid, planRunId, t.stateKind, t.key);
          var sRaw = await deps.getDoc(sPath);
          if (!sRaw.exists || !frStateValid(t.stateKind, sRaw.data, ownerUid, planRunId, t.key)) continue;
          var s = M('planRunPlainData')(sRaw.data);
          if (s.isCurrentValueUnresolved !== true || s.successRequiresApproval !== true || !s.currentValue || s.currentValue.kind !== 'workingLoad' || !M('planRunIsId')(s.lastProcessedWorkoutId)) continue;
          var stateId = sPath.split('/').pop();
          var W = s.lastProcessedWorkoutId;
          var hRaw = await deps.getDoc(headPath(ownerUid, t.stateKind, stateId));
          var wRaw = await deps.getDoc(workoutPath(ownerUid, W));
          var workout = wRaw.exists ? M('planRunPlainData')(wRaw.data) : null;
          var occId = workout && M('planRunIsId')(workout.planOccurrenceId) ? workout.planOccurrenceId : null;
          var occ = occId ? occCache[occId] : null;
          if (occId && !occ) { var o2 = await deps.getDoc(colPath(ownerUid, 'occurrences', occId)); occ = o2.exists ? o2.data : null; }
          var ruleId = t.stateKind === 'rule' ? s.planRuleId : (s.memberRuleIds || {})[s.lastProcessedOccurrenceId];
          var recRaw = M('planRunIsId')(ruleId) ? await deps.getDoc(colPath(ownerUid, 'applications', M('planRunBuildApplicationId')(planRunId, ruleId, W))) : { exists: false };
          var gov = null;
          if (occ) {
            var effOcc = t.stateKind === 'series' ? M('planRunFailureEffectiveOccurrence')(occ, (function () { var o = {}; o[s.seriesId] = s; return o; })()) : occ;
            var asg = (occ.assignments || []).filter(function (a) { return (a.rules || []).some(function (rl) { return rl.planRuleId === ruleId; }); })[0];
            gov = asg ? M('planRunGoverningRuleAndAssignment')(effOcc, asg.planAssignmentId, ruleId) : null;
          }
          var evaluatedExerciseId = t.stateKind === 'series' ? M('planRunSeriesActiveExerciseForOccurrence')(s, s.lastProcessedOccurrenceId) : (gov && gov.assignment ? gov.assignment.exerciseId : s.exerciseId);
          // CORRECTION ROUND: a standalone Rule's choice names W's Finish. Its id
          // comes from the committed Finish receipt for W on the server (the
          // only one for W, matching this owner, Run and Session) -- so any
          // device can offer it, not only the one that finished the workout.
          var finishOpId = t.stateKind === 'series' && M('planRunIsId')(s.lastOperationId) ? s.lastOperationId : null;
          if (t.stateKind === 'rule' && typeof deps.queryFinishReceiptsForWorkout === 'function') {
            var recs = (await deps.queryFinishReceiptsForWorkout(ownerUid, W)).filter(function (d) {
              var x = d.data || {};
              return x.outcome === 'committed' && d.id === x.operationId && M('planRunOperationIdentityOk')(x, ownerUid, d.id, 'runFinish') &&
                M('planRunIsPlainObject')(x.resultRefs) && x.resultRefs.workoutId === W && x.resultRefs.planRunId === planRunId && x.resultRefs.occurrenceId === occId;
            });
            if (recs.length === 1) finishOpId = recs[0].id;
          }
          var offer = M('planRunChoiceOffer')({ run: run, state: s, stateKind: t.stateKind, head: hRaw.exists ? M('planRunPlainData')(hRaw.data) : null,
            record: recRaw.exists ? M('planRunPlainData')(recRaw.data) : null, workout: workout, ruleEntry: gov && gov.ruleEntry, assignment: gov && gov.assignment,
            tracking: M('planRunExerciseTrackingOf')(deps.exerciseTracking, evaluatedExerciseId),
            pkg: { planRunId: planRunId, ruleOrSeriesId: t.ruleOrSeriesId, workoutId: W, expectedHeadChangeCount: 0 } });
          if (!offer.ok) continue;
          out.push({ stateKind: t.stateKind, stateId: stateId, ruleOrSeriesId: t.ruleOrSeriesId, exerciseId: evaluatedExerciseId, seriesName: t.stateKind === 'series' ? s.seriesName : null,
            workoutId: W, occurrenceId: occId, finishOperationId: finishOpId,
            evaluation: recRaw.exists ? { outcome: recRaw.data.outcome, decision: recRaw.data.decision || null } : null, choices: offer.choices });
        }
        return { outcome: 'verified', choices: out };
      } catch (err) { throw classifyRunTransactionFailure(err); }
    }

    return Object.freeze({
      // FIRST-WORKOUT EVALUATION (spec revision 3.3): choice, edits, attempt
      // status and fences. No interface uses these yet.
      fsPlanRunReadReferenceForEdit: fsPlanRunReadReferenceForEdit,
      fsPlanRunChooseWorkingLoad: fsPlanRunChooseWorkingLoad,
      fsPlanRunEditReference: fsPlanRunEditReference,
      fsPlanRunCheckAttemptStatus: fsPlanRunCheckAttemptStatus,
      fsPlanRunFenceAttempt: fsPlanRunFenceAttempt,
      fsPlanRunAttemptPackageHash: fsPlanRunAttemptPackageHash,
      fsPlanRunListWorkingLoadChoices: fsPlanRunListWorkingLoadChoices,
      fsPlanRunPreflightStart: fsPlanRunPreflightStart, fsPlanRunStart: fsPlanRunStart, fsPlanRunCheckStartStatus: fsPlanRunCheckStartStatus,
      fsPlanRunPreflightFinish: fsPlanRunPreflightFinish, fsPlanRunFinish: fsPlanRunFinish, fsPlanRunCheckFinishStatus: fsPlanRunCheckFinishStatus,
      fsPlanRunPreflightEnd: fsPlanRunPreflightEnd, fsPlanRunEnd: fsPlanRunEnd, fsPlanRunCheckEndStatus: fsPlanRunCheckEndStatus,
      // ROUND 13 IMPLEMENTATION additions -- authoritative End recovery:
      // Begin/Cancel coordination, and Abandon-Occurrence.
      fsPlanRunBeginEnd: fsPlanRunBeginEnd,
      fsPlanRunCancelEnd: fsPlanRunCancelEnd,
      fsPlanRunAbandonOccurrence: fsPlanRunAbandonOccurrence,
      // SLICE 1 additions -- read-only active-Run discovery/display.
      fsPlanRunListActiveRuns: fsPlanRunListActiveRuns,
      fsPlanRunReadForDisplay: fsPlanRunReadForDisplay,
      // SLICE 2 addition -- occurrence pending -> inProgress transition.
      fsPlanRunMarkOccurrenceInProgress: fsPlanRunMarkOccurrenceInProgress,
      // FOUNDATION SLICE addition (spec §3A.7) -- Save-without-completing.
      fsPlanRunSaveHistoryOnly: fsPlanRunSaveHistoryOnly,
      // OPTIONAL PROGRESSION STARTING VALUES -- Round 6 implementation
      // additions: explicit training-max establishment, its status check,
      // and owner-scoped needs-attention discovery.
      fsPlanRunEstablishTrainingMax: fsPlanRunEstablishTrainingMax,
      fsPlanRunCheckTrainingMaxEstablishStatus: fsPlanRunCheckTrainingMaxEstablishStatus,
      fsPlanRunListUnresolvedTrainingMaxStates: fsPlanRunListUnresolvedTrainingMaxStates,
      fsPlanRunReadSeriesForOccurrence: fsPlanRunReadSeriesForOccurrence,
      fsPlanRunReadReferencesForOccurrence: fsPlanRunReadReferencesForOccurrence,
      fsPlanRunListFixedReferences: fsPlanRunListFixedReferences, fsPlanRunChangeFixedReference: fsPlanRunChangeFixedReference,
      fsPlanRunListFailureDecisions: fsPlanRunListFailureDecisions,
      fsPlanRunListFinalSessionIncreases: fsPlanRunListFinalSessionIncreases,
      fsPlanRunReadFailureDecisionContext: fsPlanRunReadFailureDecisionContext,
      fsPlanRunDecideFailure: fsPlanRunDecideFailure,
      fsPlanRunReadWorkoutProgressionHistory: fsPlanRunReadWorkoutProgressionHistory,
      fsPlanRunReadCorrectionContext: fsPlanRunReadCorrectionContext,
      fsPlanRunPlanWorkoutCorrection: fsPlanRunPlanWorkoutCorrection,
      fsPlanRunCommitWorkoutCorrection: fsPlanRunCommitWorkoutCorrection,
      fsPlanRunPlanCorrectionValues: fsPlanRunPlanCorrectionValues,
      fsPlanRunCarryCorrectionValue: fsPlanRunCarryCorrectionValue,
      fsPlanRunKeepCorrectionValue: fsPlanRunKeepCorrectionValue,
      fsPlanRunEnsureCorrectionLink: fsPlanRunEnsureCorrectionLink,
      CanonicalPlanRunWriterDisabledError: CanonicalPlanRunWriterDisabledError,
      CanonicalPlanRunAuthorizationError: CanonicalPlanRunAuthorizationError,
      CanonicalPlanRunUnavailableError: CanonicalPlanRunUnavailableError,
      CanonicalPlanRunPersistenceError: CanonicalPlanRunPersistenceError,
      CanonicalPlanRunIntegrityError: CanonicalPlanRunIntegrityError
    });
  }

  function productionDeps() {
    var db = root.firebase && root.firebase.firestore ? root.firebase.firestore() : null;
    function ref(path) {
      var parts = path.split('/'), r = db.collection(parts[0]).doc(parts[1]);
      for (var i = 2; i < parts.length; i += 2) r = r.collection(parts[i]).doc(parts[i + 1]);
      return r;
    }
    return {
      currentUid: function () { return (typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || null; },
      timestamp: function () { return root.firebase.firestore.Timestamp.now(); },
      // FIRST-WORKOUT EVALUATION: an exact Timestamp (expectedUpdatedAt).
      makeTimestamp: function (seconds, nanoseconds) { return new root.firebase.firestore.Timestamp(seconds, nanoseconds); },
      // FIRST-WORKOUT EVALUATION (spec 2.1 item 4): the evaluated exercise's
      // tracking, from the same exercise library the logger uses to decide
      // whether the weight column is added weight (getExercise). A library
      // entry with no tracking field is Weight + Reps (statsLoadKind).
      // Unknown exercise -> null (no basis is inferred).
      exerciseTracking: function (exerciseId) {
        var ex = typeof root.getExercise === 'function' ? root.getExercise(exerciseId) : null;
        return ex ? (ex.tracking || 'weight_reps') : null;
      },
      // PROGRESSION SERIES FOUNDATION: used only for series-state writes and
      // the receipt of a Finish that updates a series (see fsPlanRunStart/
      // fsPlanRunFinish), so the amended Rules can bind them to one request.
      serverTimestamp: function () { return root.firebase.firestore.FieldValue.serverTimestamp(); },
      transaction: function (fn) {
        return db.runTransaction(function (t) {
          return fn({
            get: async function (path) { var s = await t.get(ref(path)); return { exists: s.exists, data: s.exists ? s.data() : null }; },
            set: function (path, data) { t.set(ref(path), data); },
            update: function (path, data) { t.update(ref(path), data); },
            // ROUND 13 IMPLEMENTATION ADDITION -- coordination-document
            // resolution (Complete End, Cancel) is a delete, never an
            // update (spec SS6.3): the real Firestore transaction's own
            // native delete() is exposed here for the first time this
            // file's own transaction wrapper has ever needed it.
            delete: function (path) { t.delete(ref(path)); }
          });
        });
      },
      // SLICE 1 ADDITIONS -- spec Round 3 §3A.1.1/§3A.1.3, cursor redesign
      // Round 4 §3A.1.5. Standalone (non-transactional) read/query
      // capability, used only by the two new read-only functions above;
      // no existing function's own dependency usage changes.
      //
      // §3A.1.1: identical shape to the existing transactional `get`'s own
      // return value, reusing the same `ref(path)` helper this file already
      // defines, just calling the document's own non-transactional `.get()`.
      getDoc: async function (path) {
        var s = await ref(path).get();
        return { exists: s.exists, data: s.exists ? s.data() : null };
      },
      // FIXED PERCENTAGE REFERENCES: one Run's references (owner-scoped query).
      queryFixedReferencesForRun: async function (ownerUid, planRunId) {
        var snap = await db.collection('users').doc(ownerUid).collection(M('PLAN_RUN_COLLECTIONS').fixedReference).where('planRunId', '==', planRunId).get();
        return snap.docs.map(function (d) { return d.data(); });
      },
      // §3A.1.3, cursor handling redesigned §3A.1.5 (Round 4, Finding 5):
      // deterministic (startedAt asc, planRunId asc) order; `.limit(limit+1)`
      // fetched internally, as ONE query operation, solely to compute
      // `hasMore` without a second round trip. `opts.cursor` reaching this
      // method has already been validated (non-invalid) by
      // `fsPlanRunListActiveRuns` itself before this is ever called -- an
      // invalid cursor here is an internal contract violation, not a normal
      // outcome, so it is a thrown persistence error rather than a silent
      // first-page fallback (which would misrepresent the requested page).
      queryActiveRunsPage: async function (ownerUid, opts) {
        var limit = opts.limit;
        var col = db.collection('users').doc(ownerUid).collection(M('PLAN_RUN_COLLECTIONS').runs);
        var q = col.where('status', '==', 'active').orderBy('startedAt', 'asc').orderBy('planRunId', 'asc');
        if (opts.cursor) {
          var decoded = M('planRunDecodePageCursor')(opts.cursor, ownerUid);
          if (decoded.invalid) {
            throw new CanonicalPlanRunPersistenceError('queryActiveRunsPage received an already-invalid cursor; the caller must validate via decodeCursor before calling this method.');
          }
          var startAfterTs = new root.firebase.firestore.Timestamp(decoded.startedAtSeconds, decoded.startedAtNanoseconds);
          q = q.startAfter(startAfterTs, decoded.planRunId);
        }
        var snap = await q.limit(limit + 1).get();
        var allDocs = snap.docs.map(function (d) { return { id: d.id, data: d.data() }; });
        var hasMore = allDocs.length > limit;
        var pageDocs = allDocs.slice(0, limit);
        var lastCursor = null;
        if (hasMore && pageDocs.length > 0) {
          var last = pageDocs[pageDocs.length - 1].data;
          lastCursor = M('planRunEncodePageCursor')({ ownerUid: ownerUid, startedAtTimestamp: last.startedAt, planRunId: last.planRunId });
        }
        return { docs: pageDocs, hasMore: hasMore, lastCursor: lastCursor };
      },
      // §3A.1.4, redesigned §3A.1.5 -- pure (no I/O), thin wrappers around
      // the plan-run-model.js-owned encode/decode functions, kept there per
      // this file's own established convention that pure decision/encoding
      // logic lives in the model file, never in this Firestore-facing layer.
      encodeCursor: function (fields) { return M('planRunEncodePageCursor')(fields); },
      decodeCursor: function (cursor, ownerUid) { return M('planRunDecodePageCursor')(cursor, ownerUid); },

      // OPTIONAL PROGRESSION STARTING VALUES -- JUDGMENT CALL (disclosed in
      // the implementation report): no "Run-wide governing unit" field
      // exists anywhere in the real, traced schema (confirmed by direct
      // search across every field-key list this file and plan-run-model.js
      // define; the Run document itself carries no unit field at all). This
      // reuses the app's own PRE-EXISTING global weight-unit preference,
      // `appDb.unit` -- already the real, accepted default source for every
      // other load-increment default in this codebase (app-core.js's own
      // `appDb.unit === 'kg' ? ... : ...` idiom, unedited) -- rather than
      // inventing a new source or leaving an automatically-established
      // workingLoad value unit-less.
      resolveDefaultWeightUnit: function () {
        return (root.appDb && root.appDb.unit === 'kg') ? 'kg' : 'lb';
      },

      // OPTIONAL PROGRESSION STARTING VALUES -- needs-attention discovery
      // (Round 6 controlling §6). Direct structural mirror of
      // `queryActiveRunsPage` immediately above, over the `progressionState`
      // collection instead of `runs`, using the exact Round 6 composite
      // index (`schemaVersion` asc, `currentValue.kind` asc,
      // `isCurrentValueUnresolved` asc, `createdAt` asc) plus the document-
      // ID tiebreaker this query's own `orderBy` clause adds on top of that
      // index (Firestore automatically appends `__name__` to satisfy a
      // trailing `orderBy(FieldPath.documentId())`, per the Round 6 spec's
      // own §9 "do NOT add an explicit __name__ ... unless real emulator
      // output proves the declaration invalid" instruction -- unverified in
      // this sandbox, disclosed below and in the implementation report).
      queryUnresolvedTrainingMaxPage: async function (ownerUid, opts) {
        var limit = opts.limit;
        var col = db.collection('users').doc(ownerUid).collection(M('PLAN_RUN_COLLECTIONS').progressionState);
        var q = col.where('schemaVersion', '==', 2).where('currentValue.kind', '==', 'trainingMax').where('isCurrentValueUnresolved', '==', true)
          .orderBy('createdAt', 'asc').orderBy(root.firebase.firestore.FieldPath.documentId(), 'asc');
        if (opts.cursor) {
          var decoded = M('planRunDecodeUnresolvedTrainingMaxCursor')(opts.cursor, ownerUid);
          if (decoded.invalid) {
            throw new CanonicalPlanRunPersistenceError('queryUnresolvedTrainingMaxPage received an already-invalid cursor; the caller must validate via decodeUnresolvedTrainingMaxCursor before calling this method.');
          }
          var startAfterTs = new root.firebase.firestore.Timestamp(decoded.createdAtSeconds, decoded.createdAtNanoseconds);
          q = q.startAfter(startAfterTs, decoded.documentId);
        }
        var snap = await q.limit(limit + 1).get();
        var allDocs = snap.docs.map(function (d) { return { id: d.id, data: d.data() }; });
        var hasMore = allDocs.length > limit;
        var pageDocs = allDocs.slice(0, limit);
        var lastCursor = null;
        if (hasMore && pageDocs.length > 0) {
          var last = pageDocs[pageDocs.length - 1];
          lastCursor = M('planRunEncodeUnresolvedTrainingMaxCursor')({ ownerUid: ownerUid, createdAtTimestamp: last.data.createdAt, documentId: last.id });
        }
        return { docs: pageDocs, hasMore: hasMore, lastCursor: lastCursor };
      },
      // FINAL-SESSION INCREASE DISCOVERY (follow-up 1, revision 3): server-only
      // reads (never the device cache), so "nothing found" means the account
      // was really checked. Equality / 'in' filters on one field plus the
      // document id: served by Firestore's automatic single-field indexes.
      getDocFromServer: async function (path) {
        var s = await ref(path).get({ source: 'server' });
        return { exists: s.exists, data: s.exists ? s.data() : null };
      },
      queryCompletedRunsPage: async function (ownerUid, opts) {
        var docId = root.firebase.firestore.FieldPath.documentId();
        var q = db.collection('users').doc(ownerUid).collection(M('PLAN_RUN_COLLECTIONS').runs).where('status', '==', 'complete');
        if (opts.afterId) q = q.where(docId, '>', opts.afterId);
        var snap = await q.orderBy(docId).limit(opts.limit + 1).get({ source: 'server' });
        var all = snap.docs.map(function (d) { return { id: d.id, data: d.data() }; });
        return { docs: all.slice(0, opts.limit), hasMore: all.length > opts.limit };
      },
      queryRunStatesForRuns: async function (ownerUid, kind, planRunIds) {
        var snap = await db.collection('users').doc(ownerUid).collection(M('PLAN_RUN_COLLECTIONS')[kind]).where('planRunId', 'in', planRunIds).get({ source: 'server' });
        return snap.docs.map(function (d) { return { id: d.id, data: d.data() }; });
      },
      // CORRECTION ROUND (Release B): the committed Finish receipt(s) that name
      // a workout -- existing server evidence, read-only (one equality query on
      // the receipt's own resultRefs.workoutId; at most 5 documents).
      queryFinishReceiptsForWorkout: async function (ownerUid, workoutId) {
        var col = db.collection('users').doc(ownerUid).collection(M('PLAN_RUN_COLLECTIONS').operations);
        var snap = await col.where('resultRefs.workoutId', '==', workoutId).limit(5).get();
        return snap.docs.map(function (d) { return { id: d.id, data: d.data() }; });
      },
      encodeUnresolvedTrainingMaxCursor: function (fields) { return M('planRunEncodeUnresolvedTrainingMaxCursor')(fields); },
      decodeUnresolvedTrainingMaxCursor: function (cursor, ownerUid) { return M('planRunDecodeUnresolvedTrainingMaxCursor')(cursor, ownerUid); }
    };
  }

  var surface = createRunPersistence(productionDeps(), CANONICAL_PLAN_RUN_CAPABILITY_ENABLED);
  root.fsPlanRunPersistence = surface;
  // SLICE 1 ADDITION -- expose the capability flag itself on the shared
  // realm, read-only in effect (nothing outside this file ever assigns to
  // it), so app-plan-run-ui.js can gate its own rendering without needing
  // any write-capable access to this module's internals. ROUND 5
  // CORRECTION: this previously called the flag "(hardcoded-false)" --
  // stale/wrong, corrected above; the flag is hardcoded `true`.
  root.CANONICAL_PLAN_RUN_CAPABILITY_ENABLED = CANONICAL_PLAN_RUN_CAPABILITY_ENABLED;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      CANONICAL_PLAN_RUN_CAPABILITY_ENABLED: CANONICAL_PLAN_RUN_CAPABILITY_ENABLED,
      createRunPersistence: createRunPersistence,
      classifyRunTransactionFailure: classifyRunTransactionFailure,
      CanonicalPlanRunWriterDisabledError: CanonicalPlanRunWriterDisabledError,
      CanonicalPlanRunAuthorizationError: CanonicalPlanRunAuthorizationError,
      CanonicalPlanRunUnavailableError: CanonicalPlanRunUnavailableError,
      CanonicalPlanRunPersistenceError: CanonicalPlanRunPersistenceError,
      CanonicalPlanRunIntegrityError: CanonicalPlanRunIntegrityError
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
