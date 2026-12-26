// =============================================================================
// plan-run-model.js -- IRON LOG Canonical Program-Run Lifecycle, Round 8
// specification. PURE MODEL LAYER (zero I/O).
//
// STATUS: this file implements a narrowly scoped, NOT-YET-ACTIVATED
// persistence slice, submitted for independent review. It is never loaded by
// index.html and carries no browser-reachable capability of any kind -- see
// firebase-plan-run.js's header for the full non-authorization notice, which
// applies equally to this file.
//
// NAMING/STYLE CONVENTION (see the implementation report for the full
// justification): this codebase's existing pure canonical-model logic lives
// as plain top-level functions directly inside app-plan.js (no wrapper
// object, no IIFE) -- e.g. planEvaluateCanonicalProgression,
// planValidateProgressionEvaluationInput, planSha256Hex,
// planBuildCanonicalEncoding, all plain globals when loaded as a classic
// <script>. This file follows that SAME convention (plain top-level
// functions, a guarded `module.exports` block at the bottom, exactly
// matching app-plan.js's own export-guard shape) rather than the
// IIFE-with-`root`-attachment shape firebase-plan-progression.js uses --
// because this file, like app-plan.js's own pure functions, has no Firestore
// dependency of any kind and is deliberately kept parallel in style to the
// pure model it extends. The Firestore-FACING half of this slice
// (firebase-plan-run.js) instead follows firebase-plan-progression.js's own
// IIFE/`root`-attachment convention, because it plays the exact same role
// (owner-scoped Firestore transactions, dependency-injected) that file does.
//
// This file has NO dependency on Firestore, `firebase`, `window`, or any
// mutable global state. Every function here is a pure function of its
// arguments (the few that need the real app-plan.js hashing primitives
// accept them as an explicit, optional dependency-injection parameter, or
// fall back to the bare global identifier when this file is loaded after
// app-plan.js in the same realm -- mirroring firebase-plan-progression.js's
// own `typeof auth !== 'undefined'` idiom for exactly the same load-order
// reason: classic <script> tags cannot `require()`/`import` one another).
// =============================================================================
'use strict';

// ---- Collection names (spec Part 5). Verified not to collide with any name
// in the existing registry (see the implementation report's collision check).
var PLAN_RUN_COLLECTIONS = Object.freeze({
  runs: 'planProgramRuns',
  occurrences: 'planProgramRunOccurrences',
  progressionState: 'planProgramRunProgressionState',
  applications: 'planProgramRunApplications',
  activeSlot: 'planProgramRunActiveSlot',
  operations: 'planProgramRunOperations',
  // ROUND 13 IMPLEMENTATION ADDITION -- the authoritative End-recovery
  // coordination document collection (program-run-authoritative-end-
  // recovery-specification-round12.md SS6.4/SS8, carried from Round 1). One
  // document per Run, deterministically addressed by planRunId, deleted the
  // instant its End attempt resolves (committed or cancelled) -- see
  // firebase-plan-run.js's Begin/Cancel/Complete-End changes.
  endCoordination: 'planProgramRunEndCoordination',
  // PROGRESSION SERIES FOUNDATION -- one Run-scoped, carry-forward value
  // stream per author-defined Progression series (see "PROGRESSION SERIES
  // FOUNDATION" sections below).
  seriesState: 'planProgramRunSeriesState',
  // FIXED PERCENTAGE REFERENCES (plan-run-fixed-refs.js): one Run-scoped
  // Estimated 1RM / 1RM value per exercise and reference type, and the
  // values a Session started with (written by Mark-In-Progress).
  fixedReference: 'planProgramRunFixedReferences',
  sessionReferenceStamp: 'planProgramRunSessionReferenceStamps',
  // REVISION 1: which fixed references each Session needs, recorded at Start.
  sessionReferenceRequirement: 'planProgramRunSessionReferenceRequirements'
});

// ---- Shared small vocabularies, mirrored byte-for-byte from the accepted
// firebase-plan-progression.js precedent (never a second, independently
// re-typed copy of the same four strings -- see the report).
var PLAN_RUN_REVIEW_REASONS = Object.freeze(['assignmentIdentityMismatch', 'ruleChangedSinceState', 'adjustmentTypeChanged', 'notEvaluable']);
var PLAN_RUN_VALUE_KINDS = Object.freeze(['workingLoad', 'trainingMax']);
var PLAN_RUN_VALUE_UNITS = Object.freeze(['lb', 'kg']);
var PLAN_RUN_STATUSES = Object.freeze(['active', 'complete', 'ended']);
var PLAN_RUN_OCCURRENCE_STATUSES = Object.freeze(['pending', 'inProgress', 'completed', 'skipped']);
var PLAN_RUN_OPERATION_TYPES = Object.freeze(['runStart', 'runFinish', 'runEnd', 'runProgressionEstablishTrainingMax']);
// Optional-progression-values spec Round 2 SS8.1: one shared logical list,
// still independently duplicated at its real call sites (this file's own
// planRunProgressionStateDocValidV2/planRunValidateStartPackage below;
// firebase-plan-progression.js's Template-scoped validateManualInput is
// UNCHANGED and never needs the two new members, since Template-level state
// is never unresolved) -- collapsing that duplication is an unrelated
// maintainability improvement, out of scope here, matching every prior
// specification round's own explicit decision not to attempt it.
var PLAN_RUN_VALUE_INITIALIZATION_SOURCES = Object.freeze(['manual', 'confirmedFromSuggestion', 'deferred', 'establishedFromLoggedPerformance']);

// =============================================================================
// PROGRESSION SERIES FOUNDATION -- build switch.
//
// The compatibility build and the feature build are the SAME source files
// except for this one value:
//   - compatibility build: false. Every new optional field/record the feature
//     build writes (PLAN rule `progressionSeriesId`/`progressionSeriesName`,
//     Session rule-entry `progressionSeriesId`, the Start package's
//     `progressionSeries`, and `planProgramRunSeriesState` documents) is READ
//     and validated, but no code path creates, exposes, or writes one, and a
//     series-linked Program/Run/Session is refused honestly rather than run
//     under different (non-carry-forward) semantics.
//   - feature build: true. Series authoring, Start snapshotting,
//     carry-forward at Finish, and series-value resolution at Session launch.
// Read at call time (never captured at load), so app-plan.js,
// app-plan-run-start-ui.js, app-plan-run-logger-ui.js and
// firebase-plan-run.js all see the same value.
// =============================================================================
var PLAN_PROGRESSION_SERIES_FEATURE_ENABLED = true;
function planProgressionSeriesFeatureEnabled() {
  return (typeof PLAN_PROGRESSION_SERIES_FEATURE_ENABLED !== 'undefined') && PLAN_PROGRESSION_SERIES_FEATURE_ENABLED === true;
}

// =============================================================================
// RECOMMENDED REPLACEMENTS -- build switch (the ONLY difference between the
// compatibility build and the feature build of this round).
//   - BOTH builds read, validate, snapshot and preserve every new field:
//     the PLAN rule's `recommendedReplacements`, a Session rule entry's
//     `recommendedExerciseIds`, a series state's `activeExerciseId` /
//     `replacementHistory`, a Finish receipt's `replacedRuleIds`, and the
//     workout row origin 'runReplacement'. Both builds open and finish a
//     Session whose series was already replaced.
//   - compatibility build (false): no Recommended Replacements editor in PLAN
//     (read-only count instead), no recommended-first list and no "Replace
//     for this active Run" choice in TRAIN, and Finish refuses (writes
//     nothing) any package that carries a Run-level replacement.
//   - feature build (true): all of the above enabled.
// =============================================================================
var PLAN_RECOMMENDED_REPLACEMENTS_FEATURE_ENABLED = true;
function planRecommendedReplacementsFeatureEnabled() {
  return (typeof PLAN_RECOMMENDED_REPLACEMENTS_FEATURE_ENABLED !== 'undefined') && PLAN_RECOMMENDED_REPLACEMENTS_FEATURE_ENABLED === true;
}

// One `planProgramRunSeriesState` document per (Run, series). Membership is
// stored as three FLAT maps keyed by occurrenceId -- `memberAssignmentIds`,
// `memberRuleIds`, `memberRuleRevisionIds` (each occurrenceId -> one id
// string) -- rather than one map of nested member records. CORRECTION
// (independent review finding 1): Firestore Rules cannot loop, so they cannot
// check the shape of every nested record; with flat string maps they can
// check every key and value in a fixed number of steps (see the Rules'
// planRunSeriesMembersValid). The information is identical. A series has at
// most one member per Session and, like every identity field, its
// membership is immutable after Start. `memberOccurrenceIds`
// is the same membership in Run order. `appliedOccurrenceIds` grows by
// exactly one occurrence per successful Finish of a member Session -- never
// twice for the same Session.
var PLAN_RUN_SERIES_STATE_KEYS = Object.freeze([
  'recordType', 'schemaVersion', 'ownerUid', 'planRunId', 'planTemplateId', 'headRevisionId', 'manifestId',
  'seriesId', 'seriesName', 'exerciseId', 'valueKind', 'memberAssignmentIds', 'memberRuleIds', 'memberRuleRevisionIds', 'memberOccurrenceIds',
  'currentValue', 'isCurrentValueUnresolved', 'initializationSource', 'status', 'needsManualReviewReason',
  'appliedOccurrenceIds', 'lastProcessedOccurrenceId', 'lastProcessedWorkoutId', 'lastOperationId',
  'lastEvaluatedAt', 'createdAt', 'updatedAt'
]);
var PLAN_RUN_SERIES_MEMBER_MAP_KEYS = Object.freeze(['memberAssignmentIds', 'memberRuleIds', 'memberRuleRevisionIds']);
var PLAN_RUN_SERIES_START_ENTRY_KEYS = Object.freeze(['seriesId', 'seriesName', 'exerciseId', 'valueKind', 'members', 'amount', 'unit', 'initializationSource']);
var PLAN_RUN_SERIES_START_MEMBER_KEYS = Object.freeze(['occurrenceId', 'planAssignmentId', 'planRuleId', 'ruleRevisionId']);
var PLAN_RUN_SERIES_NAME_MAX_LENGTH = 120;
// GENUINE PLATFORM LIMIT, not a product choice: Firestore Security Rules
// allow at most 20 get()/exists()/getAfter() calls per transaction. The
// amended Rules check each series-state update against the Finish receipt
// created in the same request with exactly one getAfter() call, and no other
// Finish write uses any. One Finish can therefore update at most 20 series --
// i.e. one Session may contain at most 20 series-linked Progression rules.
// Series per Run, and Sessions per series, are not limited by this. Measured
// on the Firestore Emulator (correction round): full Finish requests with
// every N from 1 to 20 series members were accepted, so no lower cap is
// needed.
var PLAN_RUN_MAX_SERIES_MEMBERS_PER_OCCURRENCE = 20;

// ---- Field-key lists (exact-key validation -- spec Part 5, field-by-field).
// ROUND 5 CORRECTION (amendment Rounds 2+3, "activeSlotId" field addition) --
// 18th field, appended at the end so historical field-order expectations
// elsewhere (documentation, ordering-sensitive diffs) are minimally
// disturbed; exact-key validation below is order-independent regardless.
var PLAN_RUN_KEYS = Object.freeze([
  'recordType', 'schemaVersion', 'ownerUid', 'planRunId', 'planTemplateId',
  'headRevisionId', 'manifestId', 'graphHash', 'nameSnapshot', 'status',
  'totalOccurrenceCount', 'remainingOccurrenceIds', 'nextOccurrenceId',
  'startedAt', 'completedAt', 'endedAt', 'updatedAt', 'activeSlotId'
]);
var PLAN_RUN_OCCURRENCE_KEYS = Object.freeze([
  'ownerUid', 'planRunId', 'occurrenceId', 'planTemplateId', 'headRevisionId',
  'manifestId', 'planMicrocycleId', 'planSessionId', 'microcycleOrdinal',
  'sessionOrdinal', 'nameSnapshot', 'assignments', 'status', 'workoutId',
  'completedAt', 'updatedAt'
]);
var PLAN_RUN_STATE_KEYS = Object.freeze([
  'ownerUid', 'planRunId', 'planTemplateId', 'headRevisionId', 'planAssignmentId',
  'planRuleId', 'ruleRevisionId', 'exerciseId', 'currentValue', 'status',
  'needsManualReviewReason', 'initializationSource', 'lastProcessedWorkoutId',
  'lastEvaluatedAt', 'schemaVersion', 'createdAt', 'updatedAt'
]);
// -----------------------------------------------------------------------------
// OPTIONAL PROGRESSION STARTING VALUES -- canonical-program-run-optional-
// progression-values-specification, Round 6 (controlling; supersedes Rounds
// 1-5 wherever they differ). IMPLEMENTATION ROUND, submitted for independent
// review only -- see firebase-plan-run.js's header for the full
// non-authorization notice, which applies equally here.
// ROUND 5 CORRECTION: this line previously said CANONICAL_PLAN_RUN_
// CAPABILITY_ENABLED (firebase-plan-run.js) "remains hardcoded `false`;
// nothing added by this feature is reachable from any real browser load
// path." That was stale/wrong. The real, current value is hardcoded
// `true` -- deliberately reactivated during Stage 6 and still enabled
// through the supplemental-set deployment, an independently confirmed
// baseline fact for this round, not a new finding -- and this feature IS
// reachable from the real browser load path today.
//
// `PLAN_RUN_STATE_KEYS`/`planRunProgressionStateDocValid` immediately above
// are the ORIGINAL, schema-version-1 shape and validator -- ZERO EDITS, per
// Round 4 SS3.1/SS3.2's explicit correction: a document that may already be
// live from the brief production-enabled window (Round 4 SS0) must remain
// readable/writable forever under exactly its original contract. A new,
// independent, SECOND shape (`PLAN_RUN_STATE_KEYS_V2`,
// `planRunProgressionStateDocValidV2`, directly below) is what every
// genuinely new document created by this feature uses instead -- never a
// widened version of the original key list.
// -----------------------------------------------------------------------------
var PLAN_RUN_STATE_KEYS_V2 = Object.freeze([
  'ownerUid', 'planRunId', 'planTemplateId', 'headRevisionId', 'planAssignmentId',
  'planRuleId', 'ruleRevisionId', 'exerciseId', 'currentValue', 'status',
  'needsManualReviewReason', 'initializationSource', 'lastProcessedWorkoutId',
  'lastEvaluatedAt', 'schemaVersion', 'createdAt', 'updatedAt',
  'lastEstablishOperationId', 'isCurrentValueUnresolved'
]);
var PLAN_RUN_VALUE_KEYS = Object.freeze(['amount', 'kind', 'unit']);
var PLAN_RUN_APPLICATION_KEYS = Object.freeze(['ownerUid', 'planRunId', 'planRuleId', 'workoutId', 'outcome', 'decision', 'reviewReason', 'recordedAt']);
var PLAN_RUN_SLOT_KEYS = Object.freeze(['ownerUid', 'planTemplateId', 'activeSlotId', 'activePlanRunId', 'updatedAt']);
var PLAN_RUN_OPERATION_KEYS = Object.freeze(['ownerUid', 'operationId', 'operationType', 'preparedPackageHash', 'outcome', 'resultRefs', 'createdAt']);
var PLAN_RUN_RULE_ENTRY_KEYS = Object.freeze(['planRuleId', 'ruleRevisionId', 'adjustmentType', 'evaluationType', 'failBehavior', 'gatewaySetIndex', 'loadIncrease', 'tmIncrease', 'enabled']);
var PLAN_RUN_PRESCRIBED_KEYS = Object.freeze([
  'loadType', 'weight', 'percent', 'addedWeight', 'repsType', 'reps', 'minReps', 'maxReps',
  'effortType', 'rir', 'minRir', 'maxRir', 'timeType', 'seconds', 'minSeconds', 'maxSeconds', 'notes'
]);
var PLAN_RUN_PROGRESSION_PRESCRIBED_KEYS = Object.freeze(['maxReps', 'maxSeconds', 'minReps', 'minSeconds', 'reps', 'repsType', 'seconds', 'timeType']);
var PLAN_RUN_ORDERED_SET_KEYS = Object.freeze(['planSetId', 'prescribed']);
var PLAN_RUN_ASSIGNMENT_KEYS = Object.freeze(['planAssignmentId', 'planPrescriptionId', 'exerciseId', 'rules', 'orderedSets']);
// CANONICAL WORKOUT-SHAPE AMENDMENT (canonical-program-run-ui-logger-
// integration-specification-round8.md §3A.6, unchanged in substance since
// Round 4 §3A.6.2's own exhaustive, source-grounded trace of every real
// History/stats/export function reading appDb.workouts). Retires the prior,
// narrower 10-field shape this slice originally defined for itself -- the
// prior shape could satisfy this slice's own completion-eligibility/
// progression-evaluation contracts, but could not carry what the real,
// existing History UI/stats/export code actually reads, nor the
// recordKind/completionState discriminator §3A.9's History-immutability
// protections depend on. `PLAN_RUN_PERFORMED_KEYS`/`planRunWorkoutPerformedValid`
// (the prior shape's own nested {completed,reps,seconds,weight} sub-object)
// are retired along with it -- see the amended PLAN_RUN_WORKOUT_SET_KEYS
// below, which flattens those same four fields (renaming `seconds` to
// `time`, matching legacy/History's own field name exactly) directly onto
// the Set record instead of nesting them under a `performed` key.
var PLAN_RUN_WORKOUT_KEYS = Object.freeze([
  'id', 'ownerUid', 'planRunId', 'planOccurrenceId', 'planTemplateId', 'headRevisionId',
  'planMicrocycleId', 'planSessionId', 'recordKind', 'completionState', 'name', 'date',
  'duration', 'bodyweight', 'exercises', 'createdAt'
]);
// WORKOUT-FLEXIBILITY CORRECTION (restores Change Exercise / Delete
// Exercise / delete-a-prescribed-Set for a canonical Program Run Session --
// see the correction report for the full root-cause trace). One new field,
// `origin`, is added to the exercise-row shape -- CURRENT (six keys) below.
// A row's `origin` is exactly one of three honest labels:
//   'prescribed'  -- the row still represents exactly what was planned.
//     Unchanged in every respect from before this correction:
//     planAssignmentId/planPrescriptionId/exerciseId must all agree with
//     the occurrence's own real Assignment.
//   'substituted' -- the person swapped in a different exercise. The row
//     KEEPS the ORIGINAL Assignment's planAssignmentId/planPrescriptionId
//     (provenance -- what was actually prescribed is never erased, only
//     ever read via the occurrence's own permanent snapshot), but its own
//     exerciseId is the REPLACEMENT exercise, which previously made Finish
//     correctly -- but too strictly -- reject the whole workout (see
//     planRunWorkoutContextMatchesOccurrence below).
//   'added' -- an exercise the person added beyond the prescription. Carries
//     NO Assignment binding at all (planAssignmentId/planPrescriptionId are
//     both null, never fabricated), exactly mirroring how a Set the person
//     adds beyond prescription already carries isSupplemental:true/
//     planSetId:null.
// A row's own Sets are UNCHANGED by this correction -- a 'substituted' row's
// Sets still resolve against the SAME Assignment's own real orderedSets
// (see planRunWorkoutContextMatchesOccurrence), and an 'added' row's Sets
// must all be supplemental (isSupplemental:true, planSetId:null), exactly
// like any other added Set.
// LEGACY (five keys, no `origin`) -- every exercise row this application has
// ever been able to write before this correction. Read back and validated
// exactly as before: origin is implied 'prescribed' -- the exact value that
// reproduces every existing document's own real meaning unchanged.
var PLAN_RUN_WORKOUT_EXERCISE_KEYS = Object.freeze(['exerciseId', 'planAssignmentId', 'planPrescriptionId', 'origin', 'sets', 'perfVideos']);
var PLAN_RUN_WORKOUT_EXERCISE_KEYS_LEGACY = Object.freeze(['exerciseId', 'planAssignmentId', 'planPrescriptionId', 'sets', 'perfVideos']);
// RECOMMENDED REPLACEMENTS: a fourth label, 'runReplacement' -- the row
// performs its Assignment with the exercise the Run's Progression series was
// durably replaced with (an earlier, confirmed "Replace for this active
// Run"). Bound to the Assignment like 'prescribed'; its exerciseId must be the
// series' active exercise for this Session (checked at Finish against the
// series state, never trusted from the row).
var PLAN_RUN_WORKOUT_EXERCISE_ORIGINS = Object.freeze(['prescribed', 'substituted', 'added', 'runReplacement']);
// True for a CURRENT-shape row explicitly stamped origin:'prescribed', and
// for any LEGACY-shape row (no `origin` field at all -- every legacy row is,
// and remains, a prescribed row, exactly like planRunWorkoutSetIsSupplemental's
// own legacy-defaulting convention immediately below it in this file).
function planRunWorkoutExerciseIsPrescribedOrigin(ex) {
  return ex.origin === 'prescribed' || ex.origin === undefined;
}
// SUPPLEMENTAL-SET CORRECTION (Stage 7 production finding -- Program Run
// Sessions could not log any Set beyond their prescription at all). One new
// field, `isSupplemental`, is added to the Set shape -- CURRENT (nine keys)
// below. A prescribed Set is unchanged in every respect: isSupplemental is
// `false` and planSetId is still a real, verified id resolving to the
// occurrence's own prescription, exactly as before this correction. A
// SUPPLEMENTAL Set (one the person adds beyond the prescription) carries
// isSupplemental:true and planSetId:null -- never a fabricated id, never a
// reused prescribed id -- it has no prescribed identity by design, which is
// exactly what lets planRunOccurrenceEligibleForCompletion/
// planRunBuildProgressionTriple (both unchanged by this correction) continue
// to only ever see performed evidence keyed by a REAL prescribed planSetId:
// a supplemental Set's own planSetId:null is never a key either of those
// functions looks up, so it is structurally invisible to completion and
// progression, not merely policy-excluded. See planRunSelectQualifyingWorkingLoadWeight
// below for the one function that is NOT naturally scoped this way and was
// therefore explicitly narrowed by this correction (owner-directed decision,
// not inferred -- see the correction report).
// LEGACY (eight keys, no `isSupplemental`) -- every Set this application has
// ever been able to write before this correction. Read back and validated
// exactly as before: isSupplemental is implied false, planSetId still must
// be a real id. This branch exists so that an already-saved, pre-correction
// workout document (including any produced during Stage 6's own production
// testing) continues to validate and is never misclassified as malformed
// merely because this new field did not exist when it was written.
var PLAN_RUN_WORKOUT_SET_KEYS = Object.freeze(['planSetId', 'weight', 'reps', 'time', 'rpe', 'completed', 'isPR', 'isNew1RM', 'isSupplemental']);
var PLAN_RUN_WORKOUT_SET_KEYS_LEGACY = Object.freeze(['planSetId', 'weight', 'reps', 'time', 'rpe', 'completed', 'isPR', 'isNew1RM']);

// STAGE 4a (reader compatibility, Draft 7 §3.3-3.4, §6.2, §12.1): workouts
// written by Stage 4b and later may carry these OPTIONAL recorded fields.
// This release only ACCEPTS and PRESERVES them -- it never creates them:
//   workout:      unit        'lb' | 'kg'        (the logger's unit at start)
//   exercise row: rowId       12 letters/digits  (stable row identity)
//                 implements  1 | 2              (only when known)
//                 basis       'total' | 'perImplement'
//   set:          setId       12 letters/digits  (stable set identity)
// Absent means "not recorded" (every workout written before 4b). A present
// field must be well formed; anything else is still rejected exactly as
// before.
var PLAN_RUN_RECORDED_WORKOUT_KEYS = Object.freeze(['unit']);
var PLAN_RUN_RECORDED_ROW_KEYS = Object.freeze(['rowId', 'implements', 'basis']);
var PLAN_RUN_RECORDED_SET_KEYS = Object.freeze(['setId']);
function planRunRecordedIdOk(v) { return typeof v === 'string' && /^[A-Za-z0-9]{12}$/.test(v); }
function planRunRecordedFieldOk(key, v) {
  switch (key) {
    case 'unit': return v === 'lb' || v === 'kg';
    case 'rowId': case 'setId': return planRunRecordedIdOk(v);
    case 'implements': return v === 1 || v === 2;
    case 'basis': return v === 'total' || v === 'perImplement';
    default: return false;
  }
}
// Exact keys, plus any of `optional` -- each present optional key well formed.
function planRunExactKeysWithRecorded(v, keys, optional) {
  if (!planRunIsPlainObject(v)) return false;
  var base = {};
  Object.keys(v).forEach(function (k) { if (optional.indexOf(k) === -1) base[k] = true; });
  if (Object.keys(base).sort().join('\n') !== keys.slice().sort().join('\n')) return false;
  for (var i = 0; i < optional.length; i++) {
    if (Object.prototype.hasOwnProperty.call(v, optional[i]) && !planRunRecordedFieldOk(optional[i], v[optional[i]])) return false;
  }
  return true;
}
// Copies the well-formed recorded fields of `from` onto `to` (preserving them
// through a rebuild). Returns false if `from` carries a malformed one.
function planRunCopyRecordedFields(from, to, optional) {
  for (var i = 0; i < optional.length; i++) {
    var k = optional[i];
    if (!from || !Object.prototype.hasOwnProperty.call(from, k) || from[k] === undefined) continue;
    if (!planRunRecordedFieldOk(k, from[k])) return false;
    to[k] = from[k];
  }
  return true;
}

// =============================================================================
// SECTION 1 -- generic small predicates (mirrored, not re-derived, from the
// accepted firebase-plan-progression.js/app-plan.js precedent: same bounded
// non-empty path-safe identifier rule, same {seconds,nanoseconds} timestamp
// shape, same exact-own-keys check).
// =============================================================================
function planRunIsPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function planRunExactKeys(v, keys) {
  return planRunIsPlainObject(v) && Object.keys(v).sort().join('\n') === keys.slice().sort().join('\n');
}
function planRunIsId(v) {
  if (typeof v !== 'string' || v.length === 0 || v.length > 200) return false;
  if (v !== v.trim()) return false;
  if (/[\/\\\x00]/.test(v)) return false;
  if (v === '.' || v === '..') return false;
  if (v.indexOf('?') !== -1 || v.indexOf('#') !== -1) return false;
  var lv = v.toLowerCase();
  if (lv.indexOf('%2f') !== -1 || lv.indexOf('%5c') !== -1) return false;
  return true;
}
function planRunIsTimestamp(v) {
  return !!v && typeof v === 'object' && Number.isInteger(v.seconds) && Number.isInteger(v.nanoseconds) && v.nanoseconds >= 0 && v.nanoseconds < 1e9;
}
function planRunIsNullableId(v) { return v === null || planRunIsId(v); }
function planRunIsNullableTimestamp(v) { return v === null || planRunIsTimestamp(v); }
function planRunIsFiniteOrNull(v) { return v === null || (typeof v === 'number' && Number.isFinite(v)); }
// ROUND 3 CORRECTION (finding 2) -- a REQUIRED-measurement variant of the
// FiniteOrNull predicate above (mirrors app-plan.js's own
// planProgressionFiniteOrNull idiom minus the null-is-legal branch, never a
// newly invented numeric-validity rule): a value must be an actual `number`
// AND pass Number.isFinite -- this alone is what already correctly rejects
// undefined, null, strings, booleans, NaN, and +/-Infinity, since `typeof`
// narrows to the single legal primitive type before Number.isFinite is ever
// consulted. Used wherever a measurement is REQUIRED to be present (not
// merely "present or legitimately absent" the way FiniteOrNull's own null
// branch models an unprescribed/not-yet-recorded field elsewhere in this
// file).
function planRunIsFiniteNumber(v) { return typeof v === 'number' && Number.isFinite(v); }
function planRunIsBoolean(v) { return typeof v === 'boolean'; }
function planRunIsInteger(v) { return typeof v === 'number' && Number.isInteger(v); }
function planRunIsNonEmptyString(v) { return typeof v === 'string' && v.length > 0; }
function planRunDeepClone(v) { return v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)); }
function planRunArrayHasDuplicates(arr) {
  var seen = {};
  for (var i = 0; i < arr.length; i++) {
    if (Object.prototype.hasOwnProperty.call(seen, arr[i])) return true;
    seen[arr[i]] = true;
  }
  return false;
}

// ---- Portable UTF-8 byte estimator (private to this file, independently
// declared for the exact same classic-<script>-load-order reason
// firebase.js's own copy documents at firebase.js:538-560: this file cannot
// `require()`/`import` that one, and cross-checking an untrusted package's
// own claimed byte count against a second, independent measurement is
// stronger than trusting a single count). Mirrors the same codePointAt-based
// semantics: a genuine surrogate pair is counted once as its combined 4-byte
// astral code point; an isolated surrogate is counted as its own 3-byte unit
// (matching how a real UTF-8 encoder treats it), never mis-paired with an
// unrelated following character.
function planRunUtf8ByteLength(str) {
  var bytes = 0;
  for (var i = 0; i < str.length; i++) {
    var code = str.codePointAt(i);
    if (code > 0xFFFF) { bytes += 4; i += 1; }
    else if (code > 0x7FF) bytes += 3;
    else if (code > 0x7F) bytes += 2;
    else bytes += 1;
  }
  return bytes;
}
function planRunEstimateDocBytes(data) {
  try { return planRunUtf8ByteLength(JSON.stringify(data)); } catch (e) { return Infinity; }
}

// =============================================================================
// SECTION 2 -- deterministic ID builders (spec §5.2/§5.3/§5.4/§5.5). Each
// reuses the exact, already-accepted `planSha256Hex(planBuildCanonicalEncoding(...))`
// pair every manifest-chunk ID and the existing `applicationId(ruleId,
// workoutId)` precedent (firebase-plan-progression.js:66-70) already use --
// never a bespoke hash or a bare string-concatenation ID. `hashDeps` is an
// optional {sha256Hex, buildCanonicalEncoding} pair; when omitted, the bare
// globals of the same name are used (present after app-plan.js has loaded in
// the same realm -- true for every real and test load order this slice
// requires, per this file's own header note).
function planRunResolveHashDeps(hashDeps) {
  var sha = (hashDeps && hashDeps.sha256Hex) || (typeof planSha256Hex !== 'undefined' ? planSha256Hex : null);
  var enc = (hashDeps && hashDeps.buildCanonicalEncoding) || (typeof planBuildCanonicalEncoding !== 'undefined' ? planBuildCanonicalEncoding : null);
  if (typeof sha !== 'function' || typeof enc !== 'function') return null;
  return { sha256Hex: sha, buildCanonicalEncoding: enc };
}
function planRunBuildOccurrenceId(planRunId, planMicrocycleId, planSessionId, hashDeps) {
  var deps = planRunResolveHashDeps(hashDeps);
  if (!deps || !planRunIsId(planRunId) || !planRunIsId(planMicrocycleId) || !planRunIsId(planSessionId)) return null;
  return deps.sha256Hex(deps.buildCanonicalEncoding({ planRunId: planRunId, planMicrocycleId: planMicrocycleId, planSessionId: planSessionId }));
}
function planRunBuildRuleStateId(planRunId, planRuleId, hashDeps) {
  var deps = planRunResolveHashDeps(hashDeps);
  if (!deps || !planRunIsId(planRunId) || !planRunIsId(planRuleId)) return null;
  return deps.sha256Hex(deps.buildCanonicalEncoding({ planRunId: planRunId, planRuleId: planRuleId }));
}
// PROGRESSION SERIES FOUNDATION: deterministic series-state id. The encoded
// key name (`progressionSeriesId`) differs from every other id builder's, so
// it can never collide with a per-Rule state id.
function planRunBuildSeriesStateId(planRunId, seriesId, hashDeps) {
  var deps = planRunResolveHashDeps(hashDeps);
  if (!deps || !planRunIsId(planRunId) || !planRunIsId(seriesId)) return null;
  return deps.sha256Hex(deps.buildCanonicalEncoding({ planRunId: planRunId, progressionSeriesId: seriesId }));
}
function planRunBuildApplicationId(planRunId, planRuleId, workoutId, hashDeps) {
  var deps = planRunResolveHashDeps(hashDeps);
  if (!deps || !planRunIsId(planRunId) || !planRunIsId(planRuleId) || !planRunIsId(workoutId)) return null;
  return deps.sha256Hex(deps.buildCanonicalEncoding({ planRunId: planRunId, planRuleId: planRuleId, workoutId: workoutId }));
}
function planRunBuildActiveSlotId(ownerUid, planTemplateId, hashDeps) {
  var deps = planRunResolveHashDeps(hashDeps);
  if (!deps || !planRunIsId(ownerUid) || !planRunIsId(planTemplateId)) return null;
  return deps.sha256Hex(deps.buildCanonicalEncoding({ ownerUid: ownerUid, planTemplateId: planTemplateId }));
}

// =============================================================================
// SECTION 3 -- document validators (spec §5, field-by-field; step 3/§13's
// "schema and self-identity" checks). Each `*Valid` function checks ONLY a
// document's own internal shape (never what it was expected to be at a given
// path -- see the separate `*IdentityOk` functions in Section 4 for that,
// mirroring the accepted `stateValid`/`statePathIdentityOk` split in
// firebase-plan-progression.js).
// =============================================================================
// OPTIONAL PROGRESSION STARTING VALUES spec Round 2 SS2 (preserved unchanged
// through Round 6): widened to accept TWO legal shapes -- fully resolved
// (real finite amount, real unit) or fully unresolved/paired-null (amount
// and unit both null). This widening is purely PERMISSIVE (it accepts a
// shape the prior version rejected; it never rejects a shape the prior
// version accepted), so it is safe to apply to the one shared function even
// though `planRunProgressionStateDocValid`/`PLAN_RUN_STATE_KEYS` (the
// schema-version-1 validator/shape) themselves are never edited -- Round 4
// SS3.3 proves no schema-version-1 document can ever actually be
// paired-null (the only path that ever created one, the pre-this-feature
// Start contract, required a real number), so this widening changes zero
// real behavior for any existing/legacy document and is exercised only by
// the new schema-version-2 validator below.
function planRunCurrentValueValid(v) {
  if (!planRunExactKeys(v, PLAN_RUN_VALUE_KEYS)) return false;
  if (!PLAN_RUN_VALUE_KINDS.includes(v.kind)) return false;
  var bothNull = v.amount === null && v.unit === null;
  var bothReal = typeof v.amount === 'number' && Number.isFinite(v.amount) && PLAN_RUN_VALUE_UNITS.includes(v.unit);
  return bothNull || bothReal;
}

function planRunPrescribedValid(v) {
  if (!planRunExactKeys(v, PLAN_RUN_PRESCRIBED_KEYS)) return false;
  if (typeof v.repsType !== 'string' || typeof v.timeType !== 'string') return false;
  if (typeof v.loadType !== 'string' || typeof v.effortType !== 'string') return false;
  if (v.notes !== null && typeof v.notes !== 'string') return false;
  var numericFields = ['weight', 'percent', 'addedWeight', 'reps', 'minReps', 'maxReps', 'rir', 'minRir', 'maxRir', 'seconds', 'minSeconds', 'maxSeconds'];
  for (var i = 0; i < numericFields.length; i++) if (!planRunIsFiniteOrNull(v[numericFields[i]])) return false;
  return true;
}

// PROGRESSION SERIES FOUNDATION: a Session rule entry may additionally carry
// one optional `progressionSeriesId`, snapshotted from PLAN at Start. Absent on
// every pre-existing Session (unchanged shape, unchanged validation).
var PLAN_RUN_RULE_ENTRY_KEYS_WITH_SERIES = Object.freeze(PLAN_RUN_RULE_ENTRY_KEYS.concat(['progressionSeriesId']));
// =============================================================================
// FAILURE RECOMMENDATIONS -- Workout Logger support (Run side).
//
// PLAN stores the program writer's recommendation for ONE evaluated miss.
// Start freezes it into the Run's rule entry (`failureRecommendation`).
// Finish turns an evaluated miss ('failed') into a PENDING decision recorded
// on the state document that governs the Rule (the series state for a
// series-linked Rule; the Rule's own progression state otherwise). The
// lifter then approves, declines or chooses another response; that write
// (fsPlanRunDecideFailure) applies it exactly once.
//
// New OPTIONAL fields (absent on every pre-existing document; every
// existing reader is unaffected):
//   series state:     progressionDecisions, decisionTimes, memberPrescriptions,
//                     scheduleRefs, omittedPrescriptions, temporaryAdjustments,
//                     loadAdjustments, successRequiresApproval
//   progression state: progressionDecisions, decisionTimes, prescription,
//                     successRequiresApproval
//
// SCHEDULE MODEL (rules-verifiable): Start freezes every member Session's own
// prescription (sets + evaluation) in memberPrescriptions, and scheduleRefs
// (aligned with memberOccurrenceIds) names, for each member, whose
// prescription it runs -- initially itself. Repeat Prescription is then one
// list operation (insert the missed member's reference after it, drop the
// last), which the database Rules can check exactly without a loop.
// DECISION TIMES: recordedAt / decidedAt live in decisionTimes (a map), not in
// the list entries, because only map values can carry the server's own time.
// =============================================================================
var PLAN_RUN_FAILURE_ACTIONS = Object.freeze(['none', 'continue', 'repeatPrescription', 'reduceWorkingLoadFixed', 'reduceWorkingLoadPercent', 'reduceTrainingMaxFixed', 'reduceTrainingMaxPercent']);
var PLAN_RUN_FAILURE_DURATIONS = Object.freeze(['nextSession', 'carryForward']);
var PLAN_RUN_FAILURE_DECISION_STATUSES = Object.freeze(['pending', 'accepted', 'declined', 'chosen', 'superseded']);
var PLAN_RUN_FAILURE_EFFECT_KINDS = Object.freeze(['none', 'noRemainingOccurrence', 'scheduleShift', 'valueChange', 'temporaryAdjustment', 'loadAdjustment']);
var PLAN_RUN_SERIES_FAILURE_KEYS = Object.freeze(['progressionDecisions', 'decisionTimes', 'memberPrescriptions', 'scheduleRefs', 'omittedPrescriptions', 'temporaryAdjustments', 'loadAdjustments', 'successRequiresApproval', 'prescription']);
var PLAN_RUN_RULE_STATE_FAILURE_KEYS = Object.freeze(['progressionDecisions', 'decisionTimes', 'prescription', 'successRequiresApproval']);
var PLAN_RUN_SERIES_ONLY_FAILURE_KEYS = Object.freeze(['progressionDecisions', 'decisionTimes', 'memberPrescriptions', 'scheduleRefs', 'omittedPrescriptions', 'temporaryAdjustments', 'loadAdjustments', 'successRequiresApproval']);
var PLAN_RUN_FAILURE_MAX_DECISIONS = 400;
function planRunFailureIsReduction(a) { return typeof a === 'string' && a.indexOf('reduce') === 0; }
function planRunFailureIsPercent(a) { return a === 'reduceWorkingLoadPercent' || a === 'reduceTrainingMaxPercent'; }
function planRunFailureAmountOk(n, percent) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return false;
  if (Math.round(n * 100) / 100 !== n) return false;            // two decimals, exactly (PLAN rule)
  return percent ? n < 100 : n <= 1000;
}
// Same shape PLAN saves (app-plan.js planNormalizeFailureRecommendation).
function planRunFailureRecommendationValid(fr) {
  if (!planRunIsPlainObject(fr) || PLAN_RUN_FAILURE_ACTIONS.indexOf(fr.action) === -1) return false;
  if (!planRunFailureIsReduction(fr.action)) return planRunExactKeys(fr, ['action']);
  if (!planRunExactKeys(fr, ['action', 'amount', 'unit', 'duration'])) return false;
  var pct = planRunFailureIsPercent(fr.action);
  if (!planRunFailureAmountOk(fr.amount, pct)) return false;
  if (pct ? fr.unit !== '%' : (fr.unit !== 'lb' && fr.unit !== 'kg')) return false;
  return PLAN_RUN_FAILURE_DURATIONS.indexOf(fr.duration) !== -1;
}
// The lifter's response: the same shape, or 'decline'.
// The lifter's response to a FAILURE decision: the recommendation shape, or
// 'declined'.
function planRunFailureResponseValid(r) {
  if (!planRunIsPlainObject(r) || ['accepted', 'declined', 'chosen'].indexOf(r.choice) === -1) return false;
  var rest = {}; Object.keys(r).forEach(function (k) { if (k !== 'choice') rest[k] = r[k]; });
  if (r.choice === 'declined') return Object.keys(rest).length === 0;
  return planRunFailureRecommendationValid(rest);
}
// SUCCESS APPROVAL: the response to a proposed increase is simply accept or
// decline -- nothing else can be chosen.
function planRunSuccessResponseValid(r) {
  return planRunIsPlainObject(r) && Object.keys(r).length === 1 && (r.choice === 'accepted' || r.choice === 'declined');
}
function planRunDecisionResponseValid(kind, r) {
  return kind === 'success' ? planRunSuccessResponseValid(r) : planRunFailureResponseValid(r);
}
function planRunFailureOrderedSetsValid(list) {
  return Array.isArray(list) && list.length > 0 && list.length <= PLAN_RUN_SAFETY_CAPS.maxOrderedSetsPerAssignment && list.every(planRunOrderedSetValid);
}
// REPEAT PRESCRIPTION COHERENCE: the evaluation information that travels
// WITH a prescription when it is retried in another Session. It is the
// source Rule's own way of judging (and responding to) those exact sets, so
// a retry is judged as the program writer intended -- never by the
// destination Session's gateway index or evaluation type. Identity
// (planRuleId, revision, adjustment type, series) stays with the running
// series; see plan-run-failure-model.js planRunFailureEvaluationFromRule.
var PLAN_RUN_FAILURE_EVALUATION_KEYS = Object.freeze(['sourcePlanRuleId', 'sourceRuleRevisionId', 'sourcePlanAssignmentId', 'evaluationType', 'gatewaySetIndex', 'loadIncrease', 'tmIncrease']);
function planRunFailureEvaluationValid(ev, orderedSets) {
  if (!planRunIsPlainObject(ev)) return false;
  var hasFr = Object.prototype.hasOwnProperty.call(ev, 'failureRecommendation');
  if (!planRunExactKeys(ev, PLAN_RUN_FAILURE_EVALUATION_KEYS.concat(hasFr ? ['failureRecommendation'] : []))) return false;
  if (!planRunIsId(ev.sourcePlanRuleId) || !planRunIsId(ev.sourceRuleRevisionId) || !planRunIsId(ev.sourcePlanAssignmentId)) return false;
  if (['strict', 'volume', 'gateway'].indexOf(ev.evaluationType) === -1) return false;
  if (!planRunIsInteger(ev.gatewaySetIndex) || ev.gatewaySetIndex < 0) return false;
  // The gateway Set must exist in THESE sets (the coherence the finding
  // asked for: a two-Set prescription can never carry a Set-3 gateway).
  if (ev.evaluationType === 'gateway' && Array.isArray(orderedSets) && ev.gatewaySetIndex >= orderedSets.length) return false;
  if (typeof ev.loadIncrease !== 'number' || !Number.isFinite(ev.loadIncrease)) return false;
  if (typeof ev.tmIncrease !== 'number' || !Number.isFinite(ev.tmIncrease)) return false;
  if (hasFr && !planRunFailureRecommendationValid(ev.failureRecommendation)) return false;
  return true;
}
function planRunFailureCarriedPrescriptionValid(o, extraKeys) {
  return planRunExactKeys(o, ['sourceOccurrenceId', 'orderedSets', 'evaluation'].concat(extraKeys || [])) &&
    planRunIsId(o.sourceOccurrenceId) && planRunFailureOrderedSetsValid(o.orderedSets) && planRunFailureEvaluationValid(o.evaluation, o.orderedSets);
}
function planRunFailureAdjustmentValid(a) {
  if (!planRunExactKeys(a, ['decisionId', 'target', 'mode', 'amount', 'unit'])) return false;
  if (!planRunIsId(a.decisionId) || ['workingLoad', 'trainingMax'].indexOf(a.target) === -1 || ['fixed', 'percent'].indexOf(a.mode) === -1) return false;
  if (!planRunFailureAmountOk(a.amount, a.mode === 'percent')) return false;
  return a.mode === 'percent' ? a.unit === '%' : (a.unit === 'lb' || a.unit === 'kg');
}
function planRunFailureEffectsValid(e) {
  if (e === null) return true;
  if (!planRunIsPlainObject(e) || PLAN_RUN_FAILURE_EFFECT_KINDS.indexOf(e.kind) === -1) return false;
  var allowed = ['kind', 'previousValue', 'newValue', 'adjustment', 'shiftedOccurrenceIds', 'omittedSourceOccurrenceId', 'consumedByOccurrenceId', 'consumedByWorkoutId', 'note'];
  if (!Object.keys(e).every(function (k) { return allowed.indexOf(k) !== -1; })) return false;
  if (e.previousValue !== undefined && !planRunCurrentValueValid(e.previousValue)) return false;
  if (e.newValue !== undefined && !planRunCurrentValueValid(e.newValue)) return false;
  if (e.adjustment !== undefined && !planRunFailureAdjustmentValid(e.adjustment)) return false;
  if (e.shiftedOccurrenceIds !== undefined && !(Array.isArray(e.shiftedOccurrenceIds) && e.shiftedOccurrenceIds.every(planRunIsId))) return false;
  if (e.omittedSourceOccurrenceId !== undefined && !planRunIsId(e.omittedSourceOccurrenceId)) return false;
  if (e.consumedByOccurrenceId !== undefined && !planRunIsId(e.consumedByOccurrenceId)) return false;
  if (e.consumedByWorkoutId !== undefined && !planRunIsId(e.consumedByWorkoutId)) return false;
  if (e.note !== undefined && !(typeof e.note === 'string' && e.note.length <= 500)) return false;
  return true;
}
// One decision entry. kind 'failure': an evaluated miss with the program's
// recommendation. kind 'success': an evaluated pass with the PROPOSED
// increase, which changes nothing until the lifter approves it.
var PLAN_RUN_DECISION_KINDS = Object.freeze(['failure', 'success']);
var PLAN_RUN_FAILURE_DECISION_KEYS = Object.freeze([
  'decisionId', 'sequence', 'kind', 'occurrenceId', 'workoutId', 'finishOperationId', 'planRuleId', 'planAssignmentId',
  'evaluatedPrescription', 'valueAtEvaluation', 'adjustmentsInEffect', 'recommendation', 'proposal', 'remainingOccurrenceIds',
  'status', 'response', 'effects', 'decidedOperationId', 'occurrenceIndex'
]);
function planRunSuccessProposalValid(p, valueAtEvaluation) {
  if (!planRunExactKeys(p, ['increase', 'proposedValue'])) return false;
  if (!planRunExactKeys(p.increase, ['amount', 'unit']) || typeof p.increase.amount !== 'number' || !Number.isFinite(p.increase.amount) || p.increase.amount === 0) return false;
  if (p.increase.unit !== valueAtEvaluation.unit) return false;
  if (!planRunCurrentValueValid(p.proposedValue) || p.proposedValue.kind !== valueAtEvaluation.kind || p.proposedValue.unit !== valueAtEvaluation.unit) return false;
  if (typeof valueAtEvaluation.amount !== 'number') return false;
  return p.proposedValue.amount === Math.round((valueAtEvaluation.amount + p.increase.amount) * 1000000) / 1000000;
}
function planRunFailureDecisionValid(d) {
  if (!planRunExactKeys(d, PLAN_RUN_FAILURE_DECISION_KEYS)) return false;
  var ids = ['decisionId', 'occurrenceId', 'workoutId', 'finishOperationId', 'planRuleId', 'planAssignmentId'];
  for (var i = 0; i < ids.length; i++) if (!planRunIsId(d[ids[i]])) return false;
  if (!planRunIsInteger(d.sequence) || d.sequence < 1) return false;
  if (PLAN_RUN_DECISION_KINDS.indexOf(d.kind) === -1) return false;
  if (!planRunFailureCarriedPrescriptionValid(d.evaluatedPrescription)) return false;
  if (!planRunCurrentValueValid(d.valueAtEvaluation)) return false;
  if (!Array.isArray(d.adjustmentsInEffect) || !d.adjustmentsInEffect.every(planRunFailureAdjustmentValid)) return false;
  if (d.kind === 'failure') {
    if (!planRunFailureRecommendationValid(d.recommendation) || d.proposal !== null) return false;
  } else {
    if (d.recommendation !== null || !planRunSuccessProposalValid(d.proposal, d.valueAtEvaluation)) return false;
    if (d.status === 'chosen') return false;
  }
  if (!Array.isArray(d.remainingOccurrenceIds) || !d.remainingOccurrenceIds.every(planRunIsId)) return false;
  if (PLAN_RUN_FAILURE_DECISION_STATUSES.indexOf(d.status) === -1) return false;
  // Series entries name the missed member's position (null for a standalone Rule).
  if (!(d.occurrenceIndex === null || (planRunIsInteger(d.occurrenceIndex) && d.occurrenceIndex >= 0))) return false;
  if (d.status === 'pending') {
    if (d.response !== null || d.effects !== null || d.decidedOperationId !== null) return false;
  } else if (d.status === 'superseded') {
    if (d.response !== null || !planRunFailureEffectsValid(d.effects) || d.decidedOperationId !== null) return false;
  } else {
    if (!planRunDecisionResponseValid(d.kind, d.response) || d.response.choice !== d.status) return false;
    if (!planRunFailureEffectsValid(d.effects) || d.effects === null) return false;
    if (!planRunIsId(d.decidedOperationId)) return false;
  }
  return true;
}
// One frozen prescription (a member Session's own sets + evaluation).
function planRunFailurePrescriptionValid(p) {
  return planRunExactKeys(p, ['orderedSets', 'evaluation']) && planRunFailureOrderedSetsValid(p.orderedSets) && planRunFailureEvaluationValid(p.evaluation, p.orderedSets);
}
function planRunFailureMemberPrescriptionsValid(m) {
  return planRunIsPlainObject(m) && Object.keys(m).length > 0 && Object.keys(m).every(function (occId) { return planRunIsId(occId) && planRunFailurePrescriptionValid(m[occId]); });
}
function planRunFailureOmittedValid(list) {
  return Array.isArray(list) && list.every(function (o) {
    return planRunExactKeys(o, ['decisionId', 'sourceOccurrenceId']) && planRunIsId(o.decisionId) && planRunIsId(o.sourceOccurrenceId);
  });
}
// decisionTimes: { decisionId: { recordedAt, decidedAt } } -- server times.
function planRunFailureDecisionTimesValid(times, decisions) {
  if (!planRunIsPlainObject(times)) return false;
  var ids = (decisions || []).map(function (d) { return d.decisionId; });
  if (Object.keys(times).length !== ids.length) return false;
  return (decisions || []).every(function (d) {
    var t = times[d.decisionId];
    if (!planRunExactKeys(t, ['recordedAt', 'decidedAt']) || !planRunIsTimestamp(t.recordedAt)) return false;
    return d.status === 'pending' ? t.decidedAt === null : planRunIsTimestamp(t.decidedAt);
  });
}
// Validates any of the new optional fields present on a state document and
// returns { ok, rest } where `rest` is the document WITHOUT them (so each
// existing exact-keys validator checks the original shape, unchanged).
function planRunFailureSplitStateFields(v, allowedKeys) {
  if (!planRunIsPlainObject(v)) return { ok: true, rest: v };
  var present = Object.keys(v).filter(function (k) { return PLAN_RUN_SERIES_FAILURE_KEYS.indexOf(k) !== -1; });
  if (!present.length) return { ok: true, rest: v };
  if (!present.every(function (k) { return allowedKeys.indexOf(k) !== -1; })) return { ok: false };
  if (present.indexOf('progressionDecisions') !== -1) {
    var fd = v.progressionDecisions;
    if (!Array.isArray(fd) || fd.length > PLAN_RUN_FAILURE_MAX_DECISIONS || !fd.every(planRunFailureDecisionValid)) return { ok: false };
    if (planRunArrayHasDuplicates(fd.map(function (d) { return d.decisionId; }))) return { ok: false };
    for (var q = 0; q < fd.length; q++) if (fd[q].sequence !== q + 1) return { ok: false };
    // At most ONE decision is ever waiting, and it is the newest: Finish only
    // appends, and the next Session of a series is held (or supersedes it)
    // until it is decided. This is also what lets the Firestore Rules check a
    // decision write by comparing only the last list entry.
    for (var q2 = 0; q2 < fd.length - 1; q2++) if (fd[q2].status === 'pending') return { ok: false };
  }
  // SUCCESS APPROVAL marker (written once at Start; never changes).
  if (present.indexOf('successRequiresApproval') !== -1 && v.successRequiresApproval !== true) return { ok: false };
  // Decisions and their server times always travel together.
  if ((present.indexOf('progressionDecisions') !== -1) !== (present.indexOf('decisionTimes') !== -1)) return { ok: false };
  if (present.indexOf('decisionTimes') !== -1 && !planRunFailureDecisionTimesValid(v.decisionTimes, v.progressionDecisions)) return { ok: false };
  if (present.indexOf('memberPrescriptions') !== -1 && !planRunFailureMemberPrescriptionsValid(v.memberPrescriptions)) return { ok: false };
  if (present.indexOf('prescription') !== -1 && !planRunFailurePrescriptionValid(v.prescription)) return { ok: false };
  if (present.indexOf('scheduleRefs') !== -1 && !(Array.isArray(v.scheduleRefs) && v.scheduleRefs.every(planRunIsId))) return { ok: false };
  if (present.indexOf('omittedPrescriptions') !== -1 && !planRunFailureOmittedValid(v.omittedPrescriptions)) return { ok: false };
  if (present.indexOf('temporaryAdjustments') !== -1 && !(Array.isArray(v.temporaryAdjustments) && v.temporaryAdjustments.every(planRunFailureAdjustmentValid))) return { ok: false };
  if (present.indexOf('loadAdjustments') !== -1 && !(Array.isArray(v.loadAdjustments) && v.loadAdjustments.every(planRunFailureAdjustmentValid))) return { ok: false };
  var rest = {};
  Object.keys(v).forEach(function (k) { if (present.indexOf(k) === -1) rest[k] = v[k]; });
  return { ok: true, rest: rest };
}

function planRunRuleEntrySeriesId(v) {
  return (planRunIsPlainObject(v) && Object.prototype.hasOwnProperty.call(v, 'progressionSeriesId')) ? v.progressionSeriesId : null;
}
// RECOMMENDED REPLACEMENTS: a Session rule entry may also carry one optional
// `recommendedExerciseIds` -- the Run's own frozen copy of the PLAN rule's
// resolved recommendation snapshot (never re-resolved after Start). Non-empty,
// valid ids, no duplicates. Absent on every pre-existing Session.
function planRunRuleEntryRecommendedIds(v) {
  return (planRunIsPlainObject(v) && Object.prototype.hasOwnProperty.call(v, 'recommendedExerciseIds')) ? v.recommendedExerciseIds : null;
}
function planRunRecommendedIdListValid(ids) {
  return Array.isArray(ids) && ids.length > 0 && ids.every(planRunIsId) && !planRunArrayHasDuplicates(ids);
}
function planRunRuleEntryValid(v) {
  if (!planRunIsPlainObject(v)) return false;
  var hasSeries = Object.prototype.hasOwnProperty.call(v, 'progressionSeriesId');
  var hasRec = Object.prototype.hasOwnProperty.call(v, 'recommendedExerciseIds');
  var hasFr = Object.prototype.hasOwnProperty.call(v, 'failureRecommendation');
  var hasSa = Object.prototype.hasOwnProperty.call(v, 'successRequiresApproval');
  var keys = PLAN_RUN_RULE_ENTRY_KEYS.concat(hasSeries ? ['progressionSeriesId'] : []).concat(hasRec ? ['recommendedExerciseIds'] : []).concat(hasFr ? ['failureRecommendation'] : []).concat(hasSa ? ['successRequiresApproval'] : []);
  if (!planRunExactKeys(v, keys)) return false;
  // SUCCESS APPROVAL: Start marks every enabled Rule of a Run started by the
  // build that asks for approval. Absent -> the Run predates the feature and
  // keeps automatic success increases (documented compatibility behavior).
  if (hasSa && (v.successRequiresApproval !== true || v.enabled !== true)) return false;
  // FAILURE RECOMMENDATIONS: the Run's frozen copy of the PLAN rule's saved
  // recommendation (Start snapshots it only in the build that can act on
  // it). Absent on every pre-existing Session -> legacy behavior.
  if (hasFr) {
    if (!planRunFailureRecommendationValid(v.failureRecommendation)) return false;
    if (v.enabled !== true) return false;
  }
  if (hasSeries) {
    if (!planRunIsId(v.progressionSeriesId)) return false;
    // PLAN only ever emits a series link on an enabled Rule.
    if (v.enabled !== true) return false;
  }
  if (hasRec) {
    if (!planRunRecommendedIdListValid(v.recommendedExerciseIds)) return false;
    if (v.enabled !== true) return false;
  }
  if (!planRunIsId(v.planRuleId) || !planRunIsId(v.ruleRevisionId)) return false;
  if (!['addLoad', 'increaseTM'].includes(v.adjustmentType)) return false;
  if (!['strict', 'volume', 'gateway'].includes(v.evaluationType)) return false;
  if (v.failBehavior !== 'repeat') return false;
  if (!planRunIsInteger(v.gatewaySetIndex) || v.gatewaySetIndex < 0) return false;
  if (typeof v.loadIncrease !== 'number' || !Number.isFinite(v.loadIncrease)) return false;
  if (typeof v.tmIncrease !== 'number' || !Number.isFinite(v.tmIncrease)) return false;
  if (!planRunIsBoolean(v.enabled)) return false;
  return true;
}

function planRunOrderedSetValid(v) {
  if (!planRunExactKeys(v, PLAN_RUN_ORDERED_SET_KEYS)) return false;
  if (!planRunIsId(v.planSetId)) return false;
  return planRunPrescribedValid(v.prescribed);
}

// Spec §10 step 3's "nested structure" check: every entry has the required
// fields, `enabled` is a boolean, no duplicate `planRuleId` -- checked
// independently of, and BEFORE, anything derives the expected Rule set from
// this array (invariant 27). Duplicate-`planRuleId` is checked across the
// WHOLE occurrence (every assignment's `rules[]` combined), not per
// assignment alone: a `planRuleId` is a globally stable canonical Rule
// identity within one Template (spec §3.2), so the same id legitimately
// naming two different Rule slots on one occurrence is never a real,
// supported case -- an implementation judgment call, flagged in the report,
// since the specification itself does not spell out the scope of "within
// the array" precisely enough to settle per-assignment vs. whole-occurrence
// on its own text alone.
function planRunAssignmentsRulesStructureValid(assignments) {
  if (!Array.isArray(assignments)) return false;
  var allRuleIds = [];
  for (var i = 0; i < assignments.length; i++) {
    var a = assignments[i];
    if (!planRunExactKeys(a, PLAN_RUN_ASSIGNMENT_KEYS)) return false;
    if (!planRunIsId(a.planAssignmentId) || !planRunIsId(a.planPrescriptionId) || !planRunIsId(a.exerciseId)) return false;
    if (!Array.isArray(a.rules) || !Array.isArray(a.orderedSets) || a.orderedSets.length === 0) return false;
    for (var r = 0; r < a.rules.length; r++) {
      if (!planRunRuleEntryValid(a.rules[r])) return false;
      allRuleIds.push(a.rules[r].planRuleId);
    }
    var seenSets = {};
    for (var s = 0; s < a.orderedSets.length; s++) {
      if (!planRunOrderedSetValid(a.orderedSets[s])) return false;
      if (Object.prototype.hasOwnProperty.call(seenSets, a.orderedSets[s].planSetId)) return false;
      seenSets[a.orderedSets[s].planSetId] = true;
    }
  }
  if (planRunArrayHasDuplicates(allRuleIds)) return false;
  return true;
}

// Full occurrence-document schema check (spec §5.2), INCLUDING the nested
// assignments/rules structure above -- used wherever a document's complete
// self-validity (not just its top-level shape) must be confirmed before any
// field of it is trusted (invariant 27). A caller that specifically needs to
// prove "the nested-structure check runs, and zero further reads are issued,
// even when only the nested array is broken" (§14 item 1's own required
// test) should call planRunAssignmentsRulesStructureValid directly on an
// otherwise-valid document, exactly as this function itself does internally.
function planRunOccurrenceDocValid(v) {
  if (!planRunExactKeys(v, PLAN_RUN_OCCURRENCE_KEYS)) return false;
  if (!planRunIsId(v.ownerUid) || !planRunIsId(v.planRunId) || !planRunIsId(v.occurrenceId)) return false;
  if (!planRunIsId(v.planTemplateId) || !planRunIsId(v.headRevisionId) || !planRunIsId(v.manifestId)) return false;
  if (!planRunIsId(v.planMicrocycleId) || !planRunIsId(v.planSessionId)) return false;
  if (!planRunIsInteger(v.microcycleOrdinal) || v.microcycleOrdinal < 0) return false;
  if (!planRunIsInteger(v.sessionOrdinal) || v.sessionOrdinal < 0) return false;
  if (!planRunIsPlainObject(v.nameSnapshot)) return false;
  if (!planRunAssignmentsRulesStructureValid(v.assignments) || v.assignments.length === 0) return false;
  if (!PLAN_RUN_OCCURRENCE_STATUSES.includes(v.status)) return false;
  if (!planRunIsNullableId(v.workoutId)) return false;
  if (!planRunIsNullableTimestamp(v.completedAt)) return false;
  if (!planRunIsTimestamp(v.updatedAt)) return false;
  return true;
}

function planRunDocValid(v) {
  if (!planRunExactKeys(v, PLAN_RUN_KEYS)) return false;
  if (v.recordType !== 'planProgramRun' || v.schemaVersion !== 1) return false;
  if (!planRunIsId(v.ownerUid) || !planRunIsId(v.planRunId) || !planRunIsId(v.planTemplateId)) return false;
  if (!planRunIsId(v.headRevisionId) || !planRunIsId(v.manifestId) || !planRunIsId(v.graphHash)) return false;
  // ROUND 5 CORRECTION (amendment Rounds 2+3) -- activeSlotId is required and
  // must be a legal id; its ARITHMETIC correctness (is it actually the right
  // hash of this Run's own ownerUid+planTemplateId) is a separate, deeper
  // check performed by planRunActiveSlotIdOk (Section 4-adjacent below),
  // mirroring the existing shape-vs-identity split already used throughout
  // this file (*DocValid checks shape only; *IdentityOk/*Ok checks the deeper
  // cross-value property). Shape-only here matches how every other id field
  // in this same function is checked.
  if (!planRunIsId(v.activeSlotId)) return false;
  if (typeof v.nameSnapshot !== 'string') return false;
  if (!PLAN_RUN_STATUSES.includes(v.status)) return false;
  if (!planRunIsInteger(v.totalOccurrenceCount) || v.totalOccurrenceCount < 1) return false;
  if (!Array.isArray(v.remainingOccurrenceIds) || !v.remainingOccurrenceIds.every(planRunIsId)) return false;
  if (planRunArrayHasDuplicates(v.remainingOccurrenceIds)) return false;
  if (v.remainingOccurrenceIds.length > v.totalOccurrenceCount) return false;
  if (v.nextOccurrenceId !== null && !planRunIsId(v.nextOccurrenceId)) return false;
  if (v.nextOccurrenceId !== (v.remainingOccurrenceIds.length ? v.remainingOccurrenceIds[0] : null)) return false;
  if (!planRunIsTimestamp(v.startedAt)) return false;
  if (!planRunIsNullableTimestamp(v.completedAt) || !planRunIsNullableTimestamp(v.endedAt)) return false;
  if (!planRunIsTimestamp(v.updatedAt)) return false;
  // Legal-status/field agreement (spec §5.1's transition table).
  if (v.status === 'active' && (v.completedAt !== null || v.endedAt !== null)) return false;
  if (v.status === 'complete' && (v.completedAt === null || v.endedAt !== null)) return false;
  if (v.status === 'ended' && (v.endedAt === null)) return false;
  if (v.status !== 'active' && v.remainingOccurrenceIds.length !== 0) return false;
  return true;
}

// A standalone Rule's decisions are judged against its own frozen
// prescription and never name a series position.
function planRunFailureRuleStateExtrasOk(v) {
  if (!planRunIsPlainObject(v) || !Object.prototype.hasOwnProperty.call(v, 'progressionDecisions')) return true;
  return Object.prototype.hasOwnProperty.call(v, 'prescription') && v.progressionDecisions.every(function (d) { return d.occurrenceIndex === null; });
}
function planRunProgressionStateDocValid(v) {
  var fsplit = planRunFailureSplitStateFields(v, PLAN_RUN_RULE_STATE_FAILURE_KEYS);
  if (!fsplit.ok || !planRunFailureRuleStateExtrasOk(v)) return false;
  v = fsplit.rest;
  if (!planRunExactKeys(v, PLAN_RUN_STATE_KEYS)) return false;
  if (!planRunIsId(v.ownerUid) || !planRunIsId(v.planRunId) || !planRunIsId(v.planTemplateId)) return false;
  if (!planRunIsId(v.headRevisionId) || !planRunIsId(v.planAssignmentId) || !planRunIsId(v.planRuleId)) return false;
  if (!planRunIsId(v.ruleRevisionId) || !planRunIsId(v.exerciseId)) return false;
  if (!planRunCurrentValueValid(v.currentValue)) return false;
  if (!['active', 'needsManualReview'].includes(v.status)) return false;
  if (v.status === 'active' && v.needsManualReviewReason !== null) return false;
  if (v.status === 'needsManualReview' && !PLAN_RUN_REVIEW_REASONS.includes(v.needsManualReviewReason)) return false;
  if (!['manual', 'confirmedFromSuggestion'].includes(v.initializationSource)) return false;
  if (!planRunIsNullableId(v.lastProcessedWorkoutId)) return false;
  if (!planRunIsNullableTimestamp(v.lastEvaluatedAt)) return false;
  if (v.schemaVersion !== 1) return false;
  if (!planRunIsTimestamp(v.createdAt) || !planRunIsTimestamp(v.updatedAt)) return false;
  return true;
}

// OPTIONAL PROGRESSION STARTING VALUES spec Round 4 SS3.2 (unchanged through
// Round 6): the schema-version-2 sibling of `planRunProgressionStateDocValid`
// immediately above -- a wholly independent validator over the independent
// 19-key `PLAN_RUN_STATE_KEYS_V2` shape, never a widened copy of the
// 17-key v1 validator. Reuses the now-paired-null-aware
// `planRunCurrentValueValid` for the `currentValue` sub-check (the one
// function genuinely shared between the two schema versions), and
// additionally requires the new `isCurrentValueUnresolved` boolean to never
// silently drift from the value it mirrors -- `isCurrentValueUnresolved ===
// (currentValue.amount === null)` -- checked here so no v2 writer can ever
// persist a document where the two disagree, independent of whatever the
// rules layer separately enforces (plan-run-model.js's own validator is the
// pure-function authority this feature's Firestore-facing code calls before
// any write; the rules layer is a second, independent enforcement surface,
// never the only one).
function planRunProgressionStateDocValidV2(v) {
  var fsplit = planRunFailureSplitStateFields(v, PLAN_RUN_RULE_STATE_FAILURE_KEYS);
  if (!fsplit.ok || !planRunFailureRuleStateExtrasOk(v)) return false;
  v = fsplit.rest;
  if (!planRunExactKeys(v, PLAN_RUN_STATE_KEYS_V2)) return false;
  if (!planRunIsId(v.ownerUid) || !planRunIsId(v.planRunId) || !planRunIsId(v.planTemplateId)) return false;
  if (!planRunIsId(v.headRevisionId) || !planRunIsId(v.planAssignmentId) || !planRunIsId(v.planRuleId)) return false;
  if (!planRunIsId(v.ruleRevisionId) || !planRunIsId(v.exerciseId)) return false;
  if (!planRunCurrentValueValid(v.currentValue)) return false;
  if (!['active', 'needsManualReview'].includes(v.status)) return false;
  if (v.status === 'active' && v.needsManualReviewReason !== null) return false;
  if (v.status === 'needsManualReview' && !PLAN_RUN_REVIEW_REASONS.includes(v.needsManualReviewReason)) return false;
  if (!PLAN_RUN_VALUE_INITIALIZATION_SOURCES.includes(v.initializationSource)) return false;
  if (!planRunIsNullableId(v.lastProcessedWorkoutId)) return false;
  if (!planRunIsNullableTimestamp(v.lastEvaluatedAt)) return false;
  if (v.schemaVersion !== 2) return false;
  if (!planRunIsTimestamp(v.createdAt) || !planRunIsTimestamp(v.updatedAt)) return false;
  if (!planRunIsNullableId(v.lastEstablishOperationId)) return false;
  if (typeof v.isCurrentValueUnresolved !== 'boolean') return false;
  if (v.isCurrentValueUnresolved !== (v.currentValue.amount === null)) return false;
  return true;
}

// Version-dispatching shape check: a document is a legal
// `planProgramRunProgressionState` document if it satisfies EITHER the
// unedited v1 validator or the new v2 validator above -- never a third,
// merged shape. Used wherever existing code (Finish's own structural-
// boundary check, firebase-plan-run.js) previously called the v1 validator
// alone and must now accept either version's documents, since a single
// occurrence's enabled Rules can legitimately be a mix of pre-existing v1
// Rules and newly-created v2 Rules (a live Run from the production-enabled
// window that began at Stage 6 and has continued since -- ROUND 5
// CORRECTION: the words "could in principle still be active when this
// feature is ever turned on" previously implied the feature was not yet
// on; it has been on since Stage 6, so such a Run is not merely possible
// in principle, it is the ordinary real case).
function planRunProgressionStateDocValidAnyVersion(v) {
  return planRunProgressionStateDocValid(v) || planRunProgressionStateDocValidV2(v);
}

// =============================================================================
// PROGRESSION SERIES FOUNDATION -- series-state document validator (shape and
// internal consistency only; see planRunSeriesStateIdentityOk for path/
// identity, and planRunSeriesMemberMatches for Session binding).
// =============================================================================
function planRunValueKindForAdjustment(adjustmentType) {
  return adjustmentType === 'addLoad' ? 'workingLoad' : (adjustmentType === 'increaseTM' ? 'trainingMax' : null);
}
// RECOMMENDED REPLACEMENTS: a series state that has been replaced for its
// Run carries two more keys, always together -- `activeExerciseId` (the
// exercise the series' current and future members now use) and
// `replacementHistory` (append-only, one entry per durable replacement). The
// original `exerciseId` never changes: it stays the PLAN/Session identity.
var PLAN_RUN_SERIES_STATE_KEYS_REPLACED = Object.freeze(PLAN_RUN_SERIES_STATE_KEYS.concat(['activeExerciseId', 'replacementHistory']));
var PLAN_RUN_SERIES_REPLACEMENT_ENTRY_KEYS = Object.freeze(['sequence', 'occurrenceId', 'workoutId', 'operationId', 'planRuleId', 'fromExerciseId', 'toExerciseId', 'previousValue', 'finalValue', 'startingValue']);
var PLAN_RUN_SERIES_REPLACEMENT_SOURCE = 'runReplacement';
function planRunSeriesResolvedValueValid(v, kind) {
  return planRunIsPlainObject(v) && planRunExactKeys(v, ['amount', 'kind', 'unit']) && v.kind === kind &&
    typeof v.amount === 'number' && Number.isFinite(v.amount) && PLAN_RUN_VALUE_UNITS.includes(v.unit);
}
function planRunSeriesReplacementHistory(v) {
  return (planRunIsPlainObject(v) && Array.isArray(v.replacementHistory)) ? v.replacementHistory : [];
}
// The exercise a series' members currently use (after any durable replacement).
function planRunSeriesActiveExerciseId(v) {
  return (planRunIsPlainObject(v) && typeof v.activeExerciseId === 'string') ? v.activeExerciseId : (v ? v.exerciseId : null);
}
// The exercise the series used FOR one member Session: the replacement in
// effect before that Session finished. A replacement recorded at Session X
// takes effect for Sessions finished after X (X itself was evaluated with the
// exercise in effect before it). For a member not yet finished, that is the
// current active exercise.
function planRunSeriesActiveExerciseForOccurrence(doc, occurrenceId) {
  var hist = planRunSeriesReplacementHistory(doc);
  var applied = Array.isArray(doc.appliedOccurrenceIds) ? doc.appliedOccurrenceIds : [];
  var pos = applied.indexOf(occurrenceId);
  if (pos === -1) return planRunSeriesActiveExerciseId(doc);
  var ex = doc.exerciseId;
  for (var i = 0; i < hist.length; i++) {
    var hp = applied.indexOf(hist[i].occurrenceId);
    if (hp !== -1 && hp < pos) ex = hist[i].toExerciseId;
  }
  return ex;
}
function planRunSeriesReplacementForOccurrence(doc, occurrenceId, workoutId) {
  var hist = planRunSeriesReplacementHistory(doc);
  for (var i = 0; i < hist.length; i++) {
    if (hist[i].occurrenceId === occurrenceId && (workoutId === undefined || hist[i].workoutId === workoutId)) return hist[i];
  }
  return null;
}
function planRunSeriesReplacementHistoryValid(v) {
  var hist = v.replacementHistory;
  if (!Array.isArray(hist) || hist.length === 0) return false;
  var applied = v.appliedOccurrenceIds, seenOcc = {}, prevPos = -1, ex = v.exerciseId;
  for (var i = 0; i < hist.length; i++) {
    var e = hist[i];
    if (!planRunIsPlainObject(e) || !planRunExactKeys(e, PLAN_RUN_SERIES_REPLACEMENT_ENTRY_KEYS)) return false;
    if (e.sequence !== i + 1) return false;
    var ids = ['occurrenceId', 'workoutId', 'operationId', 'planRuleId', 'fromExerciseId', 'toExerciseId'];
    for (var k = 0; k < ids.length; k++) if (!planRunIsId(e[ids[k]])) return false;
    if (seenOcc[e.occurrenceId]) return false;
    seenOcc[e.occurrenceId] = true;
    var pos = applied.indexOf(e.occurrenceId);
    if (pos === -1 || pos <= prevPos) return false;          // recorded at a finished member Session, in Finish order
    prevPos = pos;
    if (v.memberRuleIds[e.occurrenceId] !== e.planRuleId) return false;
    if (e.fromExerciseId !== ex || e.toExerciseId === e.fromExerciseId) return false;
    ex = e.toExerciseId;
    if (!planRunCurrentValueValid(e.previousValue) || e.previousValue.kind !== v.valueKind) return false;
    if (!planRunCurrentValueValid(e.finalValue) || e.finalValue.kind !== v.valueKind) return false;
    if (!planRunSeriesResolvedValueValid(e.startingValue, v.valueKind)) return false;
  }
  return v.activeExerciseId === ex;
}

function planRunSeriesStateDocValid(v) {
  var fsplit = planRunFailureSplitStateFields(v, PLAN_RUN_SERIES_ONLY_FAILURE_KEYS);
  if (!fsplit.ok) return false;
  if (fsplit.rest !== v) {
    var original = v;
    v = fsplit.rest;
    // Overrides and decisions may only name this series' own member Sessions.
    var members = Array.isArray(v.memberOccurrenceIds) ? v.memberOccurrenceIds : [];
    // Feature series carry the whole schedule model together.
    var hasMp = Object.prototype.hasOwnProperty.call(original, 'memberPrescriptions');
    if (hasMp !== Object.prototype.hasOwnProperty.call(original, 'scheduleRefs')) return false;
    if (hasMp) {
      var mpKeys = Object.keys(original.memberPrescriptions);
      if (mpKeys.length !== members.length || !members.every(function (o) { return mpKeys.indexOf(o) !== -1; })) return false;
      if (original.scheduleRefs.length !== members.length || !original.scheduleRefs.every(function (o) { return members.indexOf(o) !== -1; })) return false;
    }
    if ((original.progressionDecisions || original.omittedPrescriptions) && !hasMp) return false;
    if (original.omittedPrescriptions && !original.omittedPrescriptions.every(function (o) { return members.indexOf(o.sourceOccurrenceId) !== -1; })) return false;
    if (original.progressionDecisions && !original.progressionDecisions.every(function (d) { return d.occurrenceIndex !== null && members[d.occurrenceIndex] === d.occurrenceId; })) return false;

  }
  var isReplaced = planRunIsPlainObject(v) && Object.prototype.hasOwnProperty.call(v, 'replacementHistory');
  if (!planRunExactKeys(v, isReplaced ? PLAN_RUN_SERIES_STATE_KEYS_REPLACED : PLAN_RUN_SERIES_STATE_KEYS)) return false;
  if (isReplaced && !planRunIsId(v.activeExerciseId)) return false;
  if (v.recordType !== 'planProgramRunSeriesState' || v.schemaVersion !== 1) return false;
  var ids = ['ownerUid', 'planRunId', 'planTemplateId', 'headRevisionId', 'manifestId', 'seriesId', 'exerciseId'];
  for (var i = 0; i < ids.length; i++) if (!planRunIsId(v[ids[i]])) return false;
  if (typeof v.seriesName !== 'string' || v.seriesName.length === 0 || v.seriesName.length > PLAN_RUN_SERIES_NAME_MAX_LENGTH) return false;
  if (!PLAN_RUN_VALUE_KINDS.includes(v.valueKind)) return false;
  // Membership: memberOccurrenceIds (Run order, no duplicates, valid ids) and
  // three flat maps whose key sets each equal exactly that list and whose
  // values are valid ids, with no Rule id used twice. Same guarantees as the
  // Rules' planRunSeriesMembersValid.
  if (!Array.isArray(v.memberOccurrenceIds)) return false;
  var occCount = v.memberOccurrenceIds.length;
  if (occCount === 0 || occCount > PLAN_RUN_SAFETY_CAPS.maxOccurrencesPerRun) return false;
  if (!v.memberOccurrenceIds.every(planRunIsId) || planRunArrayHasDuplicates(v.memberOccurrenceIds)) return false;
  for (var mk = 0; mk < PLAN_RUN_SERIES_MEMBER_MAP_KEYS.length; mk++) {
    var mm = v[PLAN_RUN_SERIES_MEMBER_MAP_KEYS[mk]];
    if (!planRunIsPlainObject(mm) || Object.keys(mm).length !== occCount) return false;
    for (var oi = 0; oi < occCount; oi++) {
      var oid = v.memberOccurrenceIds[oi];
      if (!Object.prototype.hasOwnProperty.call(mm, oid) || !planRunIsId(mm[oid])) return false;
    }
  }
  var memberRuleIdList = v.memberOccurrenceIds.map(function (o) { return v.memberRuleIds[o]; });
  if (planRunArrayHasDuplicates(memberRuleIdList)) return false;
  if (!planRunCurrentValueValid(v.currentValue) || v.currentValue.kind !== v.valueKind) return false;
  if (typeof v.isCurrentValueUnresolved !== 'boolean' || v.isCurrentValueUnresolved !== (v.currentValue.amount === null)) return false;
  if (isReplaced ? v.initializationSource !== PLAN_RUN_SERIES_REPLACEMENT_SOURCE : !PLAN_RUN_VALUE_INITIALIZATION_SOURCES.includes(v.initializationSource)) return false;
  if (v.isCurrentValueUnresolved && v.initializationSource !== 'deferred') return false;
  if (v.initializationSource === 'deferred' && !v.isCurrentValueUnresolved) return false;
  if ((v.initializationSource === 'deferred' || v.initializationSource === 'establishedFromLoggedPerformance') && v.valueKind !== 'workingLoad') return false;
  if (!['active', 'needsManualReview'].includes(v.status)) return false;
  if (v.status === 'active' && v.needsManualReviewReason !== null) return false;
  if (v.status === 'needsManualReview' && !PLAN_RUN_REVIEW_REASONS.includes(v.needsManualReviewReason)) return false;
  if (!Array.isArray(v.appliedOccurrenceIds) || planRunArrayHasDuplicates(v.appliedOccurrenceIds)) return false;
  if (!v.appliedOccurrenceIds.every(function (o) { return Object.prototype.hasOwnProperty.call(v.memberRuleIds, o); })) return false;
  if (v.appliedOccurrenceIds.length === 0) {
    if (v.lastProcessedOccurrenceId !== null || v.lastProcessedWorkoutId !== null || v.lastOperationId !== null || v.lastEvaluatedAt !== null) return false;
  } else {
    if (v.lastProcessedOccurrenceId !== v.appliedOccurrenceIds[v.appliedOccurrenceIds.length - 1]) return false;
    if (!planRunIsId(v.lastProcessedWorkoutId) || !planRunIsId(v.lastOperationId) || !planRunIsTimestamp(v.lastEvaluatedAt)) return false;
  }
  if (!planRunIsTimestamp(v.createdAt) || !planRunIsTimestamp(v.updatedAt)) return false;
  if (isReplaced && !planRunSeriesReplacementHistoryValid(v)) return false;
  return true;
}
function planRunSeriesStateIdentityOk(doc, ownerUid, planRunId, seriesId) {
  return !!doc && doc.ownerUid === ownerUid && doc.planRunId === planRunId && doc.seriesId === seriesId;
}
// True when this series state really names this Session's own assignment and
// rule as its member for this occurrence, for the same exercise, PLAN
// revision and value kind. Used identically at Session launch and at Finish.
function planRunSeriesMemberMatches(seriesDoc, occurrenceDoc, assignment, ruleEntry) {
  if (!seriesDoc || !occurrenceDoc || !assignment || !ruleEntry) return false;
  var occId = occurrenceDoc.occurrenceId;
  var isMember = Object.prototype.hasOwnProperty.call(seriesDoc.memberRuleIds, occId);
  return isMember &&
    seriesDoc.memberAssignmentIds[occId] === assignment.planAssignmentId &&
    seriesDoc.memberRuleIds[occId] === ruleEntry.planRuleId &&
    seriesDoc.exerciseId === assignment.exerciseId &&
    seriesDoc.planTemplateId === occurrenceDoc.planTemplateId &&
    seriesDoc.headRevisionId === occurrenceDoc.headRevisionId &&
    seriesDoc.manifestId === occurrenceDoc.manifestId &&
    seriesDoc.planRunId === occurrenceDoc.planRunId &&
    seriesDoc.ownerUid === occurrenceDoc.ownerUid &&
    planRunRuleEntrySeriesId(ruleEntry) === seriesDoc.seriesId;
}

// OPTIONAL PROGRESSION STARTING VALUES spec Round 2 SS8.2/SS8.3 (unchanged
// through Round 6): one new `outcome` member, `'established'`, for a
// schema-version-2 workingLoad Rule that was unresolved at the start of a
// Finish and became resolved during it (firebase-plan-run.js's per-Rule
// loop). Carries no `decision` (it was never evaluated pass/fail -- it
// received its first baseline value) and no `reviewReason` (it is not a
// review case), mirroring the existing 'reviewed' branch's own "the field
// that doesn't apply here is null" shape. There is deliberately NO third
// outcome member for "still unresolved" -- per spec SS7's table, a Rule
// that remains unresolved after a Finish has NOTHING recorded here at all
// (no document is written), so no enum member is needed for it.
function planRunApplicationDocValid(v) {
  if (!planRunExactKeys(v, PLAN_RUN_APPLICATION_KEYS)) return false;
  if (!planRunIsId(v.ownerUid) || !planRunIsId(v.planRunId) || !planRunIsId(v.planRuleId) || !planRunIsId(v.workoutId)) return false;
  // PARTIAL-WORKOUT CORRECTION ROUND 4 (finding 3) -- 'notAttempted' is a
  // new, fifth sibling outcome, added by the exact same mechanism this file
  // already used to add 'established' (see that branch's own comment): no
  // `decision` (an unattempted prescribed Set was never evaluated pass/fail
  // -- that is the whole point of this outcome) and no `reviewReason` (this
  // is explicitly NOT a review/attention case -- the owner's own
  // instruction: an intentionally-partial workout must never read as
  // "needs manual review"). Deliberately NOT added to PLAN_RUN_REVIEW_REASONS
  // -- that list is reserved for genuine 'reviewed'-outcome reasons only.
  if (!['applied', 'reviewed', 'established', 'notAttempted'].includes(v.outcome)) return false;
  if (v.outcome === 'applied') {
    if (!['passed', 'failed'].includes(v.decision)) return false;
    if (v.reviewReason !== null) return false;
  } else if (v.outcome === 'reviewed') {
    if (v.decision !== null) return false;
    if (!PLAN_RUN_REVIEW_REASONS.includes(v.reviewReason)) return false;
  } else {
    // 'established' or 'notAttempted' -- both carry neither a decision nor
    // a review reason.
    if (v.decision !== null || v.reviewReason !== null) return false;
  }
  if (!planRunIsTimestamp(v.recordedAt)) return false;
  return true;
}

function planRunSlotDocValid(v) {
  if (!planRunExactKeys(v, PLAN_RUN_SLOT_KEYS)) return false;
  if (!planRunIsId(v.ownerUid) || !planRunIsId(v.planTemplateId) || !planRunIsId(v.activeSlotId)) return false;
  if (!planRunIsNullableId(v.activePlanRunId)) return false;
  if (!planRunIsTimestamp(v.updatedAt)) return false;
  return true;
}

function planRunOperationResultRefsValid(operationType, refs) {
  if (!planRunIsPlainObject(refs)) return false;
  if (operationType === 'runStart') {
    return planRunExactKeys(refs, ['planRunId']) && planRunIsId(refs.planRunId);
  }
  if (operationType === 'runFinish') {
    // OPTIONAL PROGRESSION STARTING VALUES spec Round 2 SS8.2 (unchanged
    // through Round 6): widened from the original two-bucket shape to the
    // four-bucket partition -- appliedRuleIds/needsManualReviewRuleIds
    // (unchanged meaning) plus establishedRuleIds/stillUnresolvedRuleIds
    // (new). Every expected Rule id appears in EXACTLY one of the four
    // arrays; no Rule id appears in more than one (checked below via one
    // combined duplicate check across all four, generalizing the prior
    // two-array check).
    //
    // ROUND 10 CORRECTION (emulator-correction finding 2) -- this is a
    // READ-CLASSIFICATION function only. It is called exclusively at the
    // five receiptSnap.exists/receiptValid call sites in
    // firebase-plan-run.js (lines 293, 719, 1320, 1593, 1695, 1839 at the
    // time of this correction) to decide whether an ALREADY-STORED receipt
    // document is well-formed -- never to gate a new write. The one and
    // only authoritative gate for what a NEW runFinish receipt may contain
    // is the Firestore rules file's own planRunOperationResultRefsValid
    // (unchanged by this correction, still requiring exactly the current
    // seven-key shape for every create). Widening THIS function's read-side
    // tolerance therefore cannot be used to smuggle an ambiguous or
    // legacy-shaped document through the real write path -- the rules
    // still reject that at the server, unconditionally, regardless of what
    // this function now also accepts for classifying an existing document.
    //
    // Two EXPLICIT, mutually exclusive branches (per the correction's own
    // "prefer separate validators or explicit legacy/current branches"
    // guidance), not one widened/blended check -- so a document must match
    // one contract or the other EXACTLY, never some mixture of the two:
    //
    //   CURRENT (seven keys) -- every receipt this application has ever
    //   been able to WRITE since the four-bucket partition was introduced.
    //
    //   LEGACY (five keys) -- the original two-bucket shape this
    //   application wrote before the four-bucket partition existed.
    //   ROUND 5 CORRECTION: this comment previously claimed "no deployment
    //   of any rules version that could accept this shape has ever
    //   occurred," citing CANONICAL_PLAN_RUN_CAPABILITY_ENABLED as
    //   "hardcoded false throughout this engagement" and program-run-
    //   deployment-and-rollback-procedure-PROPOSED.md as recording "no
    //   rules deployment has ever been executed." Those claims were
    //   stale/wrong: the capability has been hardcoded `true` and enabled
    //   since Stage 6, and rules deployments have since occurred as part
    //   of the staged rollout (confirmed baseline facts for this round,
    //   not new findings). Whether any currently-stored receipt actually
    //   uses this five-key legacy shape is a question about real stored
    //   data this round does not inspect. This branch exists so that a
    //   genuine legacy receipt from before this widening, if one is ever
    //   read back, is not misclassified as corrupted (receiptMalformed)
    //   merely because the two newer buckets did not exist when it was
    //   written.
    // PARTIAL-WORKOUT CORRECTION ROUND 4 (finding 3) -- widened AGAIN, by
    // the exact same mechanism as the Round 2 four-bucket widening
    // documented just above: the five-bucket partition adds
    // notAttemptedRuleIds (a Rule whose evaluation this Finish genuinely
    // recorded no attempt for -- see planEvaluateCanonicalProgression's own
    // 'notAttempted' decision and firebase-plan-run.js's dispatch of it).
    // The prior four-bucket shape becomes a second READ-tolerated legacy
    // tier. ROUND 5 CORRECTION: the parenthetical that used to follow here
    // gave the wrong reason for why no real stored receipt in this
    // five-bucket (notAttemptedRuleIds-carrying) shape exists yet -- it
    // said this capability "remains behind CANONICAL_PLAN_RUN_CAPABILITY_
    // ENABLED=false and no rules deployment has ever been executed," which
    // is stale/wrong on both counts (the capability is hardcoded `true`
    // and has been enabled since Stage 6; rules deployments have occurred
    // since). The actual, correct reason this five-bucket shape has no
    // real stored receipt yet is narrower and still true: THIS field
    // (notAttemptedRuleIds, the Round 4 widening) has never itself been
    // included in any rules version that was actually deployed -- that is
    // a fact about this one still-undeployed candidate change, not about
    // whether the Program Run capability as a whole is enabled. The
    // two-bucket shape remains the oldest tolerated tier, unchanged.
    var finishCurrentKeys = ['workoutId', 'occurrenceId', 'planRunId', 'appliedRuleIds', 'needsManualReviewRuleIds', 'establishedRuleIds', 'stillUnresolvedRuleIds', 'notAttemptedRuleIds'];
    // RECOMMENDED REPLACEMENTS: a current-shape receipt may also carry
    // `replacedRuleIds` (non-empty; a Finish that applied a Run-level
    // replacement). It is not a sixth outcome bucket: every id in it must
    // also be in exactly one of the five buckets above.
    if (Object.prototype.hasOwnProperty.call(refs, 'replacedRuleIds')) {
      if (!planRunExactKeys(refs, finishCurrentKeys.concat(['replacedRuleIds']))) return false;
      var rr = refs.replacedRuleIds;
      if (!Array.isArray(rr) || rr.length === 0 || !rr.every(planRunIsId) || planRunArrayHasDuplicates(rr)) return false;
      var restRefs = {};
      finishCurrentKeys.forEach(function (k) { restRefs[k] = refs[k]; });
      if (!planRunOperationResultRefsValid('runFinish', restRefs)) return false;
      var inBucket = {};
      ['appliedRuleIds', 'needsManualReviewRuleIds', 'establishedRuleIds', 'stillUnresolvedRuleIds', 'notAttemptedRuleIds'].forEach(function (b) { refs[b].forEach(function (id) { inBucket[id] = b; }); });
      return rr.every(function (id) { return Object.prototype.hasOwnProperty.call(inBucket, id) && inBucket[id] !== 'needsManualReviewRuleIds'; });
    }
    var finishLegacyKeys = ['workoutId', 'occurrenceId', 'planRunId', 'appliedRuleIds', 'needsManualReviewRuleIds', 'establishedRuleIds', 'stillUnresolvedRuleIds'];
    var finishOldestLegacyKeys = ['workoutId', 'occurrenceId', 'planRunId', 'appliedRuleIds', 'needsManualReviewRuleIds'];
    var isCurrentShape = planRunExactKeys(refs, finishCurrentKeys);
    var isLegacyShape = !isCurrentShape && planRunExactKeys(refs, finishLegacyKeys);
    var isOldestLegacyShape = !isCurrentShape && !isLegacyShape && planRunExactKeys(refs, finishOldestLegacyKeys);
    if (!isCurrentShape && !isLegacyShape && !isOldestLegacyShape) return false;
    if (!planRunIsId(refs.workoutId) || !planRunIsId(refs.occurrenceId) || !planRunIsId(refs.planRunId)) return false;
    var finishBuckets = isCurrentShape
      ? ['appliedRuleIds', 'needsManualReviewRuleIds', 'establishedRuleIds', 'stillUnresolvedRuleIds', 'notAttemptedRuleIds']
      : isLegacyShape
        ? ['appliedRuleIds', 'needsManualReviewRuleIds', 'establishedRuleIds', 'stillUnresolvedRuleIds']
        : ['appliedRuleIds', 'needsManualReviewRuleIds'];
    var allFinishIds = [];
    for (var fb = 0; fb < finishBuckets.length; fb++) {
      var arr = refs[finishBuckets[fb]];
      if (!Array.isArray(arr) || !arr.every(planRunIsId)) return false;
      allFinishIds = allFinishIds.concat(arr);
    }
    if (planRunArrayHasDuplicates(allFinishIds)) return false;
    return true;
  }
  if (operationType === 'runEnd') {
    return planRunExactKeys(refs, ['planRunId', 'skippedOccurrenceIds']) && planRunIsId(refs.planRunId) &&
      Array.isArray(refs.skippedOccurrenceIds) && refs.skippedOccurrenceIds.every(planRunIsId);
  }
  // OPTIONAL PROGRESSION STARTING VALUES spec Round 2 SS5.10/SS5.4 (unchanged
  // through Round 6): the explicit training-max establishment operation's
  // own, narrower resultRefs shape -- a single-subject receipt (one Rule,
  // one value), unrelated to Finish's per-occurrence fan-out shape above.
  if (operationType === 'runProgressionEstablishTrainingMax') {
    if (!planRunExactKeys(refs, ['planRunId', 'planRuleId', 'amount', 'unit'])) return false;
    if (!planRunIsId(refs.planRunId) || !planRunIsId(refs.planRuleId)) return false;
    if (typeof refs.amount !== 'number' || !Number.isFinite(refs.amount)) return false;
    if (!PLAN_RUN_VALUE_UNITS.includes(refs.unit)) return false;
    return true;
  }
  return false;
}

// ROUND 13 IMPLEMENTATION ADDITION (program-run-authoritative-end-recovery-
// specification-round12.md SS6.2a) -- the operation-type/outcome
// compatibility invariant: 'runStart'/'runFinish' receipts are legal only
// with outcome 'committed'; 'runEnd' receipts may legally be 'committed' OR
// 'cancelled' (Cancel's own receipt, SS6.5) -- the one operation type that
// ever will be, since only End has a Cancel action defined anywhere in this
// specification. Any other/unknown operationType is already refused
// upstream by PLAN_RUN_OPERATION_TYPES.includes(...) before this is reached.
function planRunOperationOutcomeOk(operationType, outcome) {
  if (operationType === 'runEnd') return outcome === 'committed' || outcome === 'cancelled';
  return outcome === 'committed';
}

// ROUND 13 IMPLEMENTATION ADDITION (SS6.2a) -- the additional evidence
// distinguishing a legitimate cancelled receipt from an invalid one,
// expressed through the existing schema rather than a new field: a
// 'runEnd' receipt with outcome 'cancelled' must have an EMPTY
// resultRefs.skippedOccurrenceIds (Cancel never skips an occurrence). A
// 'committed' receipt (of any operationType) is unaffected -- its
// resultRefs are validated exactly as today by the unchanged
// planRunOperationResultRefsValid. Layered ON TOP OF that function, not
// inside it, per the specification's own explicit "no change to
// planRunOperationResultRefsValid" instruction.
function planRunOperationCancelledShapeOk(outcome, resultRefs) {
  if (outcome !== 'cancelled') return true;
  return planRunIsPlainObject(resultRefs) && Array.isArray(resultRefs.skippedOccurrenceIds) && resultRefs.skippedOccurrenceIds.length === 0;
}

function planRunOperationDocValid(v) {
  if (!planRunExactKeys(v, PLAN_RUN_OPERATION_KEYS)) return false;
  if (!planRunIsId(v.ownerUid) || !planRunIsId(v.operationId)) return false;
  if (!PLAN_RUN_OPERATION_TYPES.includes(v.operationType)) return false;
  if (!planRunIsId(v.preparedPackageHash)) return false;
  // ROUND 13 IMPLEMENTATION CORRECTION (SS6.2a) -- replaces the prior
  // hardcoded `if (v.outcome !== 'committed') return false;` with the two
  // outcome-aware helpers above. This is the ONLY clause in this function
  // touched by this round; every other clause, and
  // planRunOperationResultRefsValid itself, is unchanged.
  if (!planRunOperationOutcomeOk(v.operationType, v.outcome)) return false;
  if (!planRunOperationResultRefsValid(v.operationType, v.resultRefs)) return false;
  if (!planRunOperationCancelledShapeOk(v.outcome, v.resultRefs)) return false;
  if (!planRunIsTimestamp(v.createdAt)) return false;
  return true;
}

// =============================================================================
// SECTION 4 -- self-identity ("does this document at this path claim to be
// the document this exact request is about") checks. Mirrors the accepted
// `statePathIdentityOk`/`applicationRecordIdentityOk` precedent
// (firebase-plan-progression.js:78-90) directly.
// =============================================================================
function planRunOccurrenceIdentityOk(doc, ownerUid, planRunId, occurrenceId) {
  return doc.ownerUid === ownerUid && doc.planRunId === planRunId && doc.occurrenceId === occurrenceId;
}
function planRunDocIdentityOk(doc, ownerUid, planRunId) {
  return doc.ownerUid === ownerUid && doc.planRunId === planRunId;
}
function planRunStateIdentityOk(doc, ownerUid, planRunId, planRuleId) {
  return doc.ownerUid === ownerUid && doc.planRunId === planRunId && doc.planRuleId === planRuleId;
}
function planRunApplicationIdentityOk(doc, ownerUid, planRunId, planRuleId, workoutId) {
  return doc.ownerUid === ownerUid && doc.planRunId === planRunId && doc.planRuleId === planRuleId && doc.workoutId === workoutId;
}
function planRunSlotIdentityOk(doc, ownerUid, planTemplateId) {
  return doc.ownerUid === ownerUid && doc.planTemplateId === planTemplateId;
}
function planRunOperationIdentityOk(doc, ownerUid, operationId, operationType) {
  return doc.ownerUid === ownerUid && doc.operationId === operationId && doc.operationType === operationType;
}
// ROUND 5 CORRECTION (amendment Rounds 2+3) -- a Run document's own internal
// arithmetic check: is its declared `activeSlotId` actually the correct hash
// of THIS Run's own ownerUid+planTemplateId (the same deterministic builder
// every genuine Start already uses, per Section 2 above)? This mirrors the
// existing *IdentityOk pattern (a deeper cross-value property, not mere
// shape) but is named `*Ok` rather than `*IdentityOk` because it checks a
// document's own internal self-consistency, not its match against an
// externally supplied expectation -- matching the "self-identity" framing
// used elsewhere in this file's section comments. It says nothing about, and
// must never be made to check, the SEPARATE slot document's current
// claim state (see amendment Round 3, Section 1.5): a completed/ended Run's
// activeSlotId remains correct forever even after its slot is legitimately
// reassigned to a later Run.
function planRunActiveSlotIdOk(doc, hashDeps) {
  return doc.activeSlotId === planRunBuildActiveSlotId(doc.ownerUid, doc.planTemplateId, hashDeps);
}

// -----------------------------------------------------------------------------
// SLICE 1 ADDITION (active-Run discovery / read-only TRAIN navigation,
// `canonical-program-run-ui-logger-integration-specification-round8.md`,
// carrying forward the occurrence-to-Run binding design specified in full at
// Round 6 §3A.6.8.1 -- reproduced here exactly, not reinterpreted, since this
// is the first round in which the function is actually implemented rather
// than only proposed). A Run document and an occurrence document, each
// independently valid and each independently matching the caller's own
// supplied identity, can still disagree with EACH OTHER (e.g. a corrupted or
// substituted occurrence whose own `planTemplateId` doesn't match the Run it
// claims to belong to). This is the shared, reusable cross-document check for
// that condition, used by `fsPlanRunReadForDisplay` (this slice) exactly as
// specified.
//
// Unlike the `*IdentityOk` family above (which compares a document against
// CALLER-SUPPLIED scalar values), this compares two DOCUMENTS directly
// against each other, and defensively re-validates each document's own shape
// first -- so it is safe to call from a context that has not already done
// that validation itself. `manifestId` is checked here and only here: the
// workout document (Section 5 below) carries no `manifestId` field at all,
// so occurrence-to-Run `manifestId` agreement can only ever be verified at
// this exact boundary. Microcycle/Session identity is not re-checked here,
// deliberately: the Run document carries no per-occurrence Microcycle/Session
// field to cross-check against (that agreement is already fully covered by
// `planRunOccurrenceDocValid`'s own shape check on the occurrence's own
// fields).
function planRunOccurrenceRunBindingOk(occurrenceDoc, runDoc) {
  if (!planRunOccurrenceDocValid(occurrenceDoc) || !planRunDocValid(runDoc)) return false;
  return occurrenceDoc.ownerUid === runDoc.ownerUid &&
    occurrenceDoc.planRunId === runDoc.planRunId &&
    occurrenceDoc.planTemplateId === runDoc.planTemplateId &&
    occurrenceDoc.headRevisionId === runDoc.headRevisionId &&
    occurrenceDoc.manifestId === runDoc.manifestId;
}

// FOUNDATION SLICE ADDITION (canonical-program-run-ui-logger-integration-
// specification-round8.md §3A.6.9, generalized across Rounds 6/7/8 into one
// shared classifier). Answers, for a slot document already read alongside a
// Run document, whether the slot's own current claim state corroborates
// what a caller EXPECTS given that Run's own status -- 'active' (the Run
// should still actively hold the claim) or 'released' (the Run has gone
// terminal and should no longer hold it). Shape/identity failures
// (missing/malformed/foreign) are identical regardless of which
// expectation is being checked, since an uninformative slot document
// corroborates neither. The one place the two expectations genuinely
// diverge: under `expectation:'released'`, a slot now claimed by a
// DIFFERENT Run is `confirmed` (a legitimate later reclaim); under
// `expectation:'active'`, the identical slot state is never legitimate for
// a Run that is still supposed to hold the claim, so it is a genuine
// conflict instead. Used by Finish's own terminal (§3A.6.9.2) and
// non-final/active (§3A.6.9.3) corroboration, and by End's own recovery
// corroboration (§3A.6.11), each supplying its own already-validated
// slotSnap/runDoc-derived flags.
// p: { slotExists, slotValid, slotIdentityOk, slotActivePlanRunId, thisRunId, expectation: 'active' | 'released' }
function planRunClassifySlotState(p) {
  if (!p.slotExists) return { result: 'integrityConflict', reason: 'slotMissing' };
  if (!p.slotValid) return { result: 'integrityConflict', reason: 'slotMalformed' };
  if (!p.slotIdentityOk) return { result: 'integrityConflict', reason: 'slotForeign' };
  if (p.expectation === 'active') {
    if (p.slotActivePlanRunId === p.thisRunId) return { result: 'confirmed' };
    if (p.slotActivePlanRunId === null) return { result: 'integrityConflict', reason: 'slotReleasedWhileRunActive' };
    return { result: 'integrityConflict', reason: 'slotClaimedByAnotherRunWhileActive' };
  }
  // expectation === 'released'
  if (p.slotActivePlanRunId === p.thisRunId) return { result: 'integrityConflict', reason: 'slotNotReleased' };
  return { result: 'confirmed' };
}

// -----------------------------------------------------------------------------
// SLICE 1 ADDITION -- active-Run listing pagination cursor (spec Round 4
// §3A.1.5, reproduced exactly: a real Firestore `Timestamp`'s own two integer
// components, encoded directly, never round-tripped through a
// millisecond-precision ISO string). Pure encode/decode with no I/O of any
// kind; `deps.encodeCursor`/`deps.decodeCursor` (firebase-plan-run.js) are
// thin wrappers around these two functions, kept here because the file's own
// established convention (Sections 1-9 above) is that every PURE decision or
// encoding function lives in this model file, never in the Firestore-facing
// dependency layer.
// -----------------------------------------------------------------------------
var PLAN_RUN_PAGE_CURSOR_VERSION = 2;
var PLAN_RUN_PAGE_CURSOR_KEYS = Object.freeze(['v', 'ownerUid', 'startedAtSeconds', 'startedAtNanoseconds', 'planRunId']);

// -----------------------------------------------------------------------------
// SLICE 1 CORRECTION (independent-review Finding 1): the cursor's own
// base64/UTF-8 codec must not depend on Node's `Buffer`, which is undefined
// in the real browser realm this file is actually loaded into (index.html
// provides no polyfill, and none is added here). Below is a small,
// dependency-free UTF-8 <-> byte-array codec and a standard (RFC 4648,
// '+/' alphabet, '=' padding -- the SAME alphabet `Buffer.toString('base64')`
// already used) byte-array <-> base64-string codec, both pure JS with no
// reference to `Buffer`, `btoa`/`atob`, or `TextEncoder`/`TextDecoder` --
// so the exact same code path runs unchanged in a real browser, in a Node
// `require()`, and in a Node `vm` sandbox, and produces byte-for-byte
// identical cursor strings to the prior `Buffer`-based implementation for
// the same input (confirmed by a dedicated cross-check test) -- this is a
// pure implementation swap, not a cursor-format change. The cursor's own
// contract (v:2 payload shape, field names, owner binding, Timestamp
// seconds/nanoseconds precision, "never throws" decode discipline) is
// otherwise byte-for-byte unchanged from the design below.
// -----------------------------------------------------------------------------
function planRunUtf8EncodeToBytes(str) {
  var bytes = [];
  for (var i = 0; i < str.length; i++) {
    var codePoint = str.codePointAt(i);
    if (codePoint > 0xFFFF) i++; // this code unit was the high half of a surrogate pair; codePointAt already consumed both
    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xC0 | (codePoint >> 6), 0x80 | (codePoint & 0x3F));
    } else if (codePoint < 0x10000) {
      bytes.push(0xE0 | (codePoint >> 12), 0x80 | ((codePoint >> 6) & 0x3F), 0x80 | (codePoint & 0x3F));
    } else {
      bytes.push(0xF0 | (codePoint >> 18), 0x80 | ((codePoint >> 12) & 0x3F), 0x80 | ((codePoint >> 6) & 0x3F), 0x80 | (codePoint & 0x3F));
    }
  }
  return bytes;
}
// Throws on any structurally invalid UTF-8 byte sequence -- the caller
// (`planRunDecodePageCursor`) wraps this in the same try/catch that already
// covers JSON.parse, so a malformed sequence still becomes a clean
// {invalid:true}, never an uncaught throw reaching the caller.
function planRunUtf8DecodeFromBytes(bytes) {
  var out = '';
  var i = 0;
  while (i < bytes.length) {
    var b0 = bytes[i];
    if (b0 < 0x80) { out += String.fromCodePoint(b0); i += 1; continue; }
    var extra, min, cp;
    if ((b0 & 0xE0) === 0xC0) { extra = 1; min = 0x80; cp = b0 & 0x1F; }
    else if ((b0 & 0xF0) === 0xE0) { extra = 2; min = 0x800; cp = b0 & 0x0F; }
    else if ((b0 & 0xF8) === 0xF0) { extra = 3; min = 0x10000; cp = b0 & 0x07; }
    else { throw new Error('planRunUtf8DecodeFromBytes: invalid leading byte'); }
    if (i + extra >= bytes.length) throw new Error('planRunUtf8DecodeFromBytes: truncated sequence');
    for (var k = 1; k <= extra; k++) {
      var bk = bytes[i + k];
      if ((bk & 0xC0) !== 0x80) throw new Error('planRunUtf8DecodeFromBytes: invalid continuation byte');
      cp = (cp << 6) | (bk & 0x3F);
    }
    if (cp < min || cp > 0x10FFFF) throw new Error('planRunUtf8DecodeFromBytes: overlong or out-of-range sequence');
    out += String.fromCodePoint(cp);
    i += extra + 1;
  }
  return out;
}
var PLAN_RUN_BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function planRunBase64EncodeBytes(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i += 3) {
    var b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
    var haveB1 = b1 !== undefined, haveB2 = b2 !== undefined;
    var triple = (b0 << 16) | ((haveB1 ? b1 : 0) << 8) | (haveB2 ? b2 : 0);
    out += PLAN_RUN_BASE64_ALPHABET.charAt((triple >> 18) & 0x3F);
    out += PLAN_RUN_BASE64_ALPHABET.charAt((triple >> 12) & 0x3F);
    out += haveB1 ? PLAN_RUN_BASE64_ALPHABET.charAt((triple >> 6) & 0x3F) : '=';
    out += haveB2 ? PLAN_RUN_BASE64_ALPHABET.charAt(triple & 0x3F) : '=';
  }
  return out;
}
// Returns a byte array on a syntactically well-formed standard base64
// string (correct alphabet, length a multiple of 4, at most 2 '=' padding
// characters and only as the final characters), or `null` -- **never
// throws** -- on anything else, so the caller can treat a malformed cursor
// as clean, classified input rather than an exception.
function planRunBase64DecodeToBytes(str) {
  if (typeof str !== 'string' || str.length === 0 || str.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(str)) return null;
  var lookup = {};
  for (var i = 0; i < PLAN_RUN_BASE64_ALPHABET.length; i++) lookup[PLAN_RUN_BASE64_ALPHABET.charAt(i)] = i;
  var bytes = [];
  for (var j = 0; j < str.length; j += 4) {
    var c0 = str.charAt(j), c1 = str.charAt(j + 1), c2 = str.charAt(j + 2), c3 = str.charAt(j + 3);
    if (c0 === '=' || c1 === '=') return null; // padding can only ever be the 3rd/4th character of the FINAL quad
    var n0 = lookup[c0], n1 = lookup[c1];
    if (n0 === undefined || n1 === undefined) return null;
    var n2 = (c2 === '=') ? 0 : lookup[c2];
    var n3 = (c3 === '=') ? 0 : lookup[c3];
    if (n2 === undefined || n3 === undefined) return null;
    var triple = (n0 << 18) | (n1 << 12) | (n2 << 6) | n3;
    bytes.push((triple >> 16) & 0xFF);
    if (c2 !== '=') bytes.push((triple >> 8) & 0xFF);
    if (c3 !== '=') bytes.push(triple & 0xFF);
  }
  return bytes;
}

// `fields`: {ownerUid, startedAtTimestamp: {seconds, nanoseconds}, planRunId}
// -- `startedAtTimestamp` must be read directly off the Run document's own
// `startedAt` field (a real Firestore Timestamp, or the fake harness's own
// `{seconds, nanoseconds}` equivalent), never re-derived from a formatted
// string. Returns a base64-encoded JSON string; never throws (a caller
// passing a malformed `fields` object gets back a cursor that
// `planRunDecodePageCursor` will then correctly reject as `{invalid: true}`,
// rather than this function throwing synchronously).
function planRunEncodePageCursor(fields) {
  var f = fields || {};
  var t = f.startedAtTimestamp || {};
  var payload = {
    v: PLAN_RUN_PAGE_CURSOR_VERSION,
    ownerUid: f.ownerUid,
    startedAtSeconds: t.seconds,
    startedAtNanoseconds: t.nanoseconds,
    planRunId: f.planRunId
  };
  return planRunBase64EncodeBytes(planRunUtf8EncodeToBytes(JSON.stringify(payload)));
}

// Returns {startedAtSeconds, startedAtNanoseconds, planRunId} on a
// well-formed, version-2, owner-matching cursor, or {invalid: true} --
// **never throws** -- for any of: decode/parse failure; not a plain object;
// key set not EXACTLY PLAN_RUN_PAGE_CURSOR_KEYS; `v !== 2` (a `v:1` cursor,
// never issued by any deployed code since this capability has never been
// activated, is deterministically rejected rather than misparsed under an
// incompatible shape); `ownerUid` not a well-formed ID or not equal to the
// `ownerUid` argument (the authenticated caller's own uid -- this is a
// stale-cursor/account-switch guard, never a security boundary: the
// underlying query is always owner-scoped by its own `where` clause
// regardless of what a cursor claims, spec Round 4 §3A.1.5); `startedAtSeconds`
// not a non-negative integer; `startedAtNanoseconds` not an integer in
// [0, 999999999]; `planRunId` not a well-formed ID.
function planRunDecodePageCursor(cursor, ownerUid) {
  var payload;
  try {
    var bytes = planRunBase64DecodeToBytes(String(cursor));
    if (bytes === null) return { invalid: true };
    payload = JSON.parse(planRunUtf8DecodeFromBytes(bytes));
  } catch (e) {
    return { invalid: true };
  }
  if (!planRunExactKeys(payload, PLAN_RUN_PAGE_CURSOR_KEYS)) return { invalid: true };
  if (payload.v !== PLAN_RUN_PAGE_CURSOR_VERSION) return { invalid: true };
  if (!planRunIsId(payload.ownerUid) || payload.ownerUid !== ownerUid) return { invalid: true };
  if (!Number.isInteger(payload.startedAtSeconds) || payload.startedAtSeconds < 0) return { invalid: true };
  if (!Number.isInteger(payload.startedAtNanoseconds) || payload.startedAtNanoseconds < 0 || payload.startedAtNanoseconds > 999999999) return { invalid: true };
  if (!planRunIsId(payload.planRunId)) return { invalid: true };
  return { startedAtSeconds: payload.startedAtSeconds, startedAtNanoseconds: payload.startedAtNanoseconds, planRunId: payload.planRunId };
}

// -----------------------------------------------------------------------------
// OPTIONAL PROGRESSION STARTING VALUES spec Round 4 SS5.3, cursor shape
// corrected Round 5 SS1.2 (document ID replaces planRuleId as the tiebreak),
// Round 6 SS5/SS7.2 (best-effort/non-snapshot pagination contract; no
// mechanical change to the codec itself). A sibling of
// `planRunEncodePageCursor`/`planRunDecodePageCursor` immediately above --
// SAME dependency-free UTF-8/base64 codec, SAME versioned/owner-bound/
// pre-I/O-validated discipline -- but its OWN cursor shape
// ({createdAtSeconds, createdAtNanoseconds, documentId}), because this is a
// different query over the SAME collection with different order fields
// (`createdAt` then the document's own ID, per Round 5 SS1.2 -- never
// `planRuleId`, which Round 5 SS1.1 proved is not globally unique across a
// single owner's Runs). This is a genuinely separate codec, not the
// existing one reused for an unrelated shape.
// -----------------------------------------------------------------------------
var PLAN_RUN_UNRESOLVED_TM_CURSOR_VERSION = 1;
var PLAN_RUN_UNRESOLVED_TM_CURSOR_KEYS = Object.freeze(['v', 'ownerUid', 'createdAtSeconds', 'createdAtNanoseconds', 'documentId']);

// `fields`: {ownerUid, createdAtTimestamp: {seconds, nanoseconds}, documentId}
// -- `createdAtTimestamp` must be read directly off the progression-state
// document's own `createdAt` field. Never throws (mirrors
// `planRunEncodePageCursor`'s own contract).
function planRunEncodeUnresolvedTrainingMaxCursor(fields) {
  var f = fields || {};
  var t = f.createdAtTimestamp || {};
  var payload = {
    v: PLAN_RUN_UNRESOLVED_TM_CURSOR_VERSION,
    ownerUid: f.ownerUid,
    createdAtSeconds: t.seconds,
    createdAtNanoseconds: t.nanoseconds,
    documentId: f.documentId
  };
  return planRunBase64EncodeBytes(planRunUtf8EncodeToBytes(JSON.stringify(payload)));
}

// Returns {createdAtSeconds, createdAtNanoseconds, documentId} on a
// well-formed, version-1, owner-matching cursor, or {invalid: true} --
// **never throws** -- mirroring `planRunDecodePageCursor`'s own exhaustive
// rejection discipline (decode/parse failure; wrong key set; wrong version;
// foreign/malformed owner; out-of-range seconds/nanoseconds; malformed
// documentId -- a document's real Firestore ID is checked with the same
// `planRunIsId` grammar this file already applies to every other
// identifier, since a document ID is itself just a path-segment string).
function planRunDecodeUnresolvedTrainingMaxCursor(cursor, ownerUid) {
  var payload;
  try {
    var bytes = planRunBase64DecodeToBytes(String(cursor));
    if (bytes === null) return { invalid: true };
    payload = JSON.parse(planRunUtf8DecodeFromBytes(bytes));
  } catch (e) {
    return { invalid: true };
  }
  if (!planRunExactKeys(payload, PLAN_RUN_UNRESOLVED_TM_CURSOR_KEYS)) return { invalid: true };
  if (payload.v !== PLAN_RUN_UNRESOLVED_TM_CURSOR_VERSION) return { invalid: true };
  if (!planRunIsId(payload.ownerUid) || payload.ownerUid !== ownerUid) return { invalid: true };
  if (!Number.isInteger(payload.createdAtSeconds) || payload.createdAtSeconds < 0) return { invalid: true };
  if (!Number.isInteger(payload.createdAtNanoseconds) || payload.createdAtNanoseconds < 0 || payload.createdAtNanoseconds > 999999999) return { invalid: true };
  if (!planRunIsId(payload.documentId)) return { invalid: true };
  return { createdAtSeconds: payload.createdAtSeconds, createdAtNanoseconds: payload.createdAtNanoseconds, documentId: payload.documentId };
}

// =============================================================================
// SECTION 5 -- the minimal workout-persistence shape this slice defines
// (see PLAN_RUN_WORKOUT_KEYS above), the completion-eligibility check (spec
// §9 decision 2), and the progression-evidence adapter that projects an
// occurrence's own stored snapshot plus a workout's performed values into
// the exact `evidence`/`basis` shapes the real, UNMODIFIED
// planEvaluateCanonicalProgression/planValidateProgressionEvaluationInput
// already require (app-plan.js:13237-13275) -- reused, never re-implemented.
// =============================================================================
// Amended per-Set validator: the prior nested `performed` sub-object is
// retired (see PLAN_RUN_WORKOUT_SET_KEYS above) -- these same four fields
// (`weight`/`reps`/`time`/`completed`, `time` renamed from the prior
// shape's own `seconds`) are now checked directly on the flat Set record,
// alongside two new required fields (`rpe`, `isPR`, `isNew1RM` -- three,
// not two; named individually below) the real History/stats code also
// reads. `planRunWorkoutPerformedValid` itself is retired along with the
// shape it validated.
function planRunWorkoutSetValid(st) {
  var isCurrentShape = planRunExactKeysWithRecorded(st, PLAN_RUN_WORKOUT_SET_KEYS, PLAN_RUN_RECORDED_SET_KEYS);
  var isLegacyShape = !isCurrentShape && planRunExactKeysWithRecorded(st, PLAN_RUN_WORKOUT_SET_KEYS_LEGACY, PLAN_RUN_RECORDED_SET_KEYS);
  if (!isCurrentShape && !isLegacyShape) return false;
  if (isCurrentShape) {
    if (typeof st.isSupplemental !== 'boolean') return false;
    if (st.isSupplemental) { if (st.planSetId !== null) return false; }
    else { if (!planRunIsId(st.planSetId)) return false; }
  } else {
    // Legacy shape: isSupplemental did not exist, so it is implied false --
    // every legacy Set is a prescribed Set, exactly as it always was.
    if (!planRunIsId(st.planSetId)) return false;
  }
  if (!planRunIsFiniteOrNull(st.weight) || !planRunIsFiniteOrNull(st.reps) || !planRunIsFiniteOrNull(st.time) || !planRunIsFiniteOrNull(st.rpe)) return false;
  if (typeof st.completed !== 'boolean' || typeof st.isPR !== 'boolean' || typeof st.isNew1RM !== 'boolean') return false;
  return true;
}
// True only for a CURRENT-shape Set explicitly stamped isSupplemental:true.
// A legacy-shape Set (no such field at all) always returns false here --
// every legacy Set is, and remains, a prescribed Set. Callers rely on this
// to decide whether a Set's planSetId carries real prescribed identity.
function planRunWorkoutSetIsSupplemental(st) { return st.isSupplemental === true; }
function planRunWorkoutDocValid(v) {
  if (!planRunExactKeysWithRecorded(v, PLAN_RUN_WORKOUT_KEYS, PLAN_RUN_RECORDED_WORKOUT_KEYS)) return false;
  if (!planRunIsId(v.id) || !planRunIsId(v.ownerUid)) return false;
  if (!planRunIsId(v.planRunId) || !planRunIsId(v.planOccurrenceId) || !planRunIsId(v.planTemplateId)) return false;
  if (!planRunIsId(v.headRevisionId) || !planRunIsId(v.planMicrocycleId) || !planRunIsId(v.planSessionId)) return false;
  if (v.recordKind !== 'canonicalWorkout') return false;
  if (v.completionState !== 'sessionCompleted' && v.completionState !== 'historyOnly') return false;
  if (!planRunIsNonEmptyString(v.name)) return false;
  if (!planRunIsFiniteNumber(v.date)) return false;
  if (!planRunIsFiniteOrNull(v.duration) || !planRunIsFiniteOrNull(v.bodyweight)) return false;
  if (!Array.isArray(v.exercises) || v.exercises.length === 0) return false;
  for (var i = 0; i < v.exercises.length; i++) {
    var ex = v.exercises[i];
    // WORKOUT-FLEXIBILITY CORRECTION: a row is either CURRENT shape (six
    // keys, carries its own explicit `origin`) or LEGACY shape (five keys,
    // no `origin` at all -- every legacy row is, and remains, 'prescribed').
    // See PLAN_RUN_WORKOUT_EXERCISE_KEYS's own comment above for the full
    // rationale; mirrors planRunWorkoutSetValid's identical dual-shape
    // convention immediately above in this file.
    var exIsCurrentShape = planRunExactKeysWithRecorded(ex, PLAN_RUN_WORKOUT_EXERCISE_KEYS, PLAN_RUN_RECORDED_ROW_KEYS);
    var exIsLegacyShape = !exIsCurrentShape && planRunExactKeysWithRecorded(ex, PLAN_RUN_WORKOUT_EXERCISE_KEYS_LEGACY, PLAN_RUN_RECORDED_ROW_KEYS);
    if (!exIsCurrentShape && !exIsLegacyShape) return false;
    if (exIsCurrentShape) {
      if (PLAN_RUN_WORKOUT_EXERCISE_ORIGINS.indexOf(ex.origin) === -1) return false;
      if (ex.origin === 'added') {
        // An added row carries no Assignment binding at all -- never a
        // fabricated or reused one. Both identity fields must be exactly
        // null, never merely falsy.
        if (ex.planAssignmentId !== null || ex.planPrescriptionId !== null) return false;
      } else {
        // 'prescribed' or 'substituted' -- both still bind to a real
        // Assignment; only `exerciseId` may legitimately differ from what
        // was originally prescribed, and only for 'substituted' (checked by
        // planRunWorkoutContextMatchesOccurrence, which has the occurrence
        // snapshot this function does not).
        if (!planRunIsId(ex.planAssignmentId) || !planRunIsId(ex.planPrescriptionId)) return false;
      }
      if (!planRunIsId(ex.exerciseId)) return false;
    } else {
      // Legacy shape: origin did not exist, so it is implied 'prescribed' --
      // every legacy row is a real, bound Assignment, exactly as it always
      // was.
      if (!planRunIsId(ex.exerciseId) || !planRunIsId(ex.planAssignmentId) || !planRunIsId(ex.planPrescriptionId)) return false;
    }
    if (!Array.isArray(ex.sets) || ex.sets.length === 0) return false;
    // FOUNDATION CORRECTION (perfVideos empty-array acceptance): `perfVideos`
    // must still be PRESENT (planRunExactKeys, above) and must still be a
    // real array, but is no longer required to be non-empty. This matches
    // both the field's own original stated intent ("a workout with no
    // videos for an exercise carries an empty array, never an omitted
    // key") and the real, current logger's own default for every exercise
    // (`perfVideos: []`, app-core.js) -- a video is added only if the
    // person explicitly pastes one into the existing Add Videos modal,
    // which most real sessions never do for most exercises. The prior
    // `|| ex.perfVideos.length === 0` conjunct made every ordinary,
    // video-free real workout unconditionally fail this validator --
    // confirmed a genuine defect, not a design choice, since no accepted
    // spec round ever stated videos are required to Finish a Session. Every
    // element actually present in the array is still validated exactly as
    // before -- this loop's own per-element check is unchanged.
    if (!Array.isArray(ex.perfVideos)) return false;
    for (var pv = 0; pv < ex.perfVideos.length; pv++) {
      if (!planRunIsNonEmptyString(ex.perfVideos[pv])) return false;
    }
    var seenSetIds = {};
    for (var s = 0; s < ex.sets.length; s++) {
      var st = ex.sets[s];
      if (!planRunWorkoutSetValid(st)) return false;
      // SUPPLEMENTAL-SET CORRECTION: uniqueness is only meaningful for a
      // real prescribed planSetId. Every supplemental Set carries planSetId:
      // null by design (never a fabricated or reused id), so any number of
      // supplemental Sets may coexist on one exercise without tripping this
      // check -- it is not disabled, merely scoped to the identity it was
      // always protecting.
      if (!planRunWorkoutSetIsSupplemental(st)) {
        if (Object.prototype.hasOwnProperty.call(seenSetIds, st.planSetId)) return false;
        seenSetIds[st.planSetId] = true;
      }
    }
  }
  if (!planRunIsTimestamp(v.createdAt)) return false;
  return true;
}

// Shared existing-workout discriminator (spec §3A.6.10.2, Round 8 Findings
// 1+2 together). Answers, for a document that already exists at a
// candidate workout path, one of exactly four categories -- BEFORE either
// caller (Finish's collision check, fsPlanRunSaveHistoryOnly's own step 8)
// decides anything else. `recordKind`-presence is checked FIRST, on the
// raw document, before the full shape validator ever runs: a genuine
// legacy/imported workout (the real app-core.js write path, confirmed
// this round to carry NO `recordKind` at all, and nine fields the amended
// canonical shape does not have) would otherwise ALWAYS fail the strict
// exact-key `planRunWorkoutDocValid` check and be misclassified `malformed`
// instead of `legacy` -- exactly the ordering defect this function exists
// to prevent from ever being reintroduced inline at either call site.
// Once `recordKind` is confirmed present, the FULL validator (not a
// narrower "does recordKind equal the literal" check) decides malformed
// vs. genuine canonical -- so a forged discriminator on otherwise-legacy-
// shaped data, a wrong-typed value, or any other shape defect is uniformly
// `malformed`, never `legacy`. Safe to call unconditionally on
// `existingSnap.data` for an existing snapshot: the Firestore SDK
// guarantees `.data()` is a plain object whenever the snapshot exists.
function planRunClassifyWorkoutDiscriminator(v) {
  if (!Object.prototype.hasOwnProperty.call(v, 'recordKind')) return { category: 'legacy' };
  if (!planRunWorkoutDocValid(v)) return { category: 'malformed' };
  return { category: v.completionState === 'sessionCompleted' ? 'sessionCompleted' : 'historyOnly' };
}

// Canonical-context match (spec §8's "Workout creation contract"): the
// workout's own stamped identity must agree EXACTLY with the occurrence's
// own snapshot identity -- never a soft/partial match (spec §10 step 10).
// RECOMMENDED REPLACEMENTS: `activeExerciseByAssignmentId` (optional) maps an
// Assignment whose series was durably replaced for this Run to the exercise
// the series used for THIS Session. For such an Assignment the effective
// exercise is that one: a 'runReplacement' row must use it, a 'substituted'
// row must differ from it, and a 'prescribed' row is not allowed (it would
// mislabel the original exercise as the Run's current one). Without the map
// (or for any other Assignment) the rules are exactly as before, and a
// 'runReplacement' row is rejected.
function planRunWorkoutContextMatchesOccurrence(workoutDoc, occurrenceDoc, activeExerciseByAssignmentId) {
  if (!planRunWorkoutDocValid(workoutDoc) || !planRunOccurrenceDocValid(occurrenceDoc)) return false;
  var activeMap = planRunIsPlainObject(activeExerciseByAssignmentId) ? activeExerciseByAssignmentId : {};
  if (workoutDoc.ownerUid !== occurrenceDoc.ownerUid) return false;
  if (workoutDoc.planRunId !== occurrenceDoc.planRunId) return false;
  if (workoutDoc.planOccurrenceId !== occurrenceDoc.occurrenceId) return false;
  if (workoutDoc.planTemplateId !== occurrenceDoc.planTemplateId) return false;
  if (workoutDoc.headRevisionId !== occurrenceDoc.headRevisionId) return false;
  if (workoutDoc.planMicrocycleId !== occurrenceDoc.planMicrocycleId) return false;
  if (workoutDoc.planSessionId !== occurrenceDoc.planSessionId) return false;
  // Every exercise the workout stamps must resolve to a real Assignment on
  // this occurrence's own snapshot, with matching prescriptionId -- and,
  // per the WORKOUT-FLEXIBILITY CORRECTION below, an exerciseId that
  // agrees with the Assignment's own prescribed exercise UNLESS the row is
  // honestly labeled 'substituted' (and genuinely differs -- a row cannot
  // mislabel an unchanged exercise as a "substitution" to game this check).
  // An 'added' row carries no Assignment at all and is handled separately,
  // before ever reaching byAssignmentId.
  var byAssignmentId = {};
  occurrenceDoc.assignments.forEach(function (a) { byAssignmentId[a.planAssignmentId] = a; });
  // WORKOUT-FLEXIBILITY CORRECTION -- cross-row duplicate-claim guard. More
  // than one row may now legitimately share the SAME planAssignmentId (the
  // split-at-substitution case: the original row keeps its own already-
  // performed Sets, a new 'substituted' row carries the still-unperformed
  // remainder of the SAME Assignment's Sets) -- so Set-identity uniqueness
  // can no longer be checked per-row alone (planRunWorkoutDocValid's own
  // seenSetIds check is deliberately scoped per-row only, for exactly this
  // reason). This accumulator is scoped to the WHOLE document, catching a
  // real prescribed planSetId claimed by two different rows, under the
  // same Assignment or (defensively) any other -- a genuine double-claim,
  // never a legitimate split.
  var claimedSetIds = {};
  for (var i = 0; i < workoutDoc.exercises.length; i++) {
    var ex = workoutDoc.exercises[i];
    if (ex.origin === 'added') {
      // No Assignment to resolve against, and none required -- an added
      // row's own Sets are already required (planRunWorkoutDocValid, via
      // planRunWorkoutSetValid) to be exclusively supplemental, which is
      // never a claim on any prescribed slot.
      continue;
    }
    var a = byAssignmentId[ex.planAssignmentId];
    if (!a || a.planPrescriptionId !== ex.planPrescriptionId) return false;
    var replacedEx = Object.prototype.hasOwnProperty.call(activeMap, a.planAssignmentId) ? activeMap[a.planAssignmentId] : null;
    if (replacedEx !== null) {
      if (ex.origin === 'runReplacement') { if (ex.exerciseId !== replacedEx) return false; }
      else if (ex.origin === 'substituted') { if (ex.exerciseId === replacedEx) return false; }
      else return false;
    } else if (ex.origin === 'runReplacement') {
      return false;
    } else if (planRunWorkoutExerciseIsPrescribedOrigin(ex)) {
      if (a.exerciseId !== ex.exerciseId) return false;
    } else {
      // 'substituted' -- must genuinely differ from what was prescribed;
      // an unchanged exerciseId mislabeled 'substituted' is rejected, not
      // silently accepted as a no-op substitution.
      if (a.exerciseId === ex.exerciseId) return false;
    }
    var bySetId = {};
    a.orderedSets.forEach(function (os) { bySetId[os.planSetId] = os; });
    for (var s = 0; s < ex.sets.length; s++) {
      // SUPPLEMENTAL-SET CORRECTION: a supplemental Set has no prescribed
      // identity by design (planSetId:null) -- it still had to belong to a
      // real, matched Assignment (the prescriptionId check just above,
      // unchanged), but there is no prescribed Set for it to resolve to,
      // and none is required. Every non-supplemental Set must still
      // resolve exactly as before this correction.
      if (planRunWorkoutSetIsSupplemental(ex.sets[s])) continue;
      if (!bySetId[ex.sets[s].planSetId]) return false;
      if (Object.prototype.hasOwnProperty.call(claimedSetIds, ex.sets[s].planSetId)) return false;
      claimedSetIds[ex.sets[s].planSetId] = true;
    }
  }
  return true;
}

// Spec §9 decision 2: occurrence completion requires at least one prescribed
// Set anywhere in the occurrence's assignments[].orderedSets[] to have valid
// performed evidence on the matching workout.
//
// ROUND 2 CORRECTION (judgment call 2 -- owner-directed, see the round2
// correction report for the owner's exact quoted contract): a Set may
// legitimately prescribe BOTH reps and time. This is not corruption and is
// not resolved by picking one field via priority. Completion evidence for
// one Set requires: performed.completed === true, AND (no reps prescribed
// OR a valid performed.reps is recorded), AND (no time prescribed OR a
// valid performed.seconds is recorded); when BOTH are prescribed, BOTH
// measurements are required. Achieving the numeric TARGET is explicitly not
// required -- only that a valid measurement was recorded ("recording valid
// performance is distinct from achieving the targets" -- the owner's own
// words). "Prescribed" means the set's own prescribed.repsType/
// prescribed.timeType is non-blank ('' means not prescribed; 'fixed'/
// 'range' mean prescribed -- the same blank/non-blank convention app-plan.js
// uses throughout for these two fields, confirmed by grep against the real
// source rather than assumed).
//
// ROUND 3 CORRECTION (finding 1 -- removes the active, unapproved weight
// fallback the round2 report itself already flagged as contradicting the
// owner's own instruction not to invent one; see
// program-run-persistence-slice-round3-correction-report.md for the full
// history). The owner's contract above settles reps-prescribed,
// time-prescribed, and both-prescribed. It does NOT settle a Set that
// prescribes NEITHER reps NOR time -- the round2 report's own words:
// "the neither-reps-nor-time case ... remains genuinely undefined by the
// accepted spec text and is NOT resolved by this contract ... do NOT invent
// a weight-based fallback for it." Round 2's implementation nonetheless
// LEFT the prior round's own weight-tracked fallback (`performed.weight !==
// null`) ACTIVE for this exact case -- an unapproved behavior still silently
// granting completion credit, not a merely-documented gap. This correction
// makes the neither-prescribed case explicitly UNSUPPORTED for completion
// credit: it returns `false` (no credit) unconditionally, never consulting
// `performed.weight` at all. This is a TEMPORARY FAIL-CLOSED BOUNDARY, not a
// declaration that a weight-only Set is invalid, corrupt, or unusual --
// `planRunOccurrenceEligibleForCompletion` (below) simply does not count
// such a Set as qualifying, exactly the same as any other not-yet-qualifying
// Set; a single weight-only Set on an occurrence never fails validation and
// never prevents a DIFFERENT, qualifying Set elsewhere on the same
// occurrence from making it eligible. The neither-prescribed case's
// eventual real behavior (weight-tracked? a distinct third prescription
// type? never eligible by design?) remains a genuinely open product
// decision -- named again here, in plan-run-traceability.md, and in the
// round3 correction report, not resolved by this or any prior round.
//
// ROUND 3 CORRECTION (finding 2 -- the helper now enforces measurement
// validity itself, rather than trusting a bare `!== null` check that let
// `undefined` silently pass as "not null"). A REQUIRED measurement
// (performed.reps when reps is prescribed; performed.seconds when time is
// prescribed) must satisfy `planRunIsFiniteNumber` -- present, a genuine
// `number`, and `Number.isFinite` -- rejecting undefined, null, strings,
// booleans, NaN, and +/-Infinity uniformly, reusing the exact same
// finite-number domain rule this codebase's own prescribed-field validation
// (`planRunPrescribedValid`, via `planRunIsFiniteOrNull`) and app-plan.js's
// accepted `planProgressionFiniteOrNull` precedent already establish for
// numeric measurement fields -- never a newly invented numeric-validity or
// target-achievement rule (achieving the prescribed target amount is still
// explicitly not required; only that a VALID measurement was recorded).
// `prescribed`/`performed` are also now defensively shape-checked (plain
// object) before any property of either is read, so a malformed/missing
// input of either kind returns `false` (no completion credit) rather than
// throwing -- this helper is exercised directly by tests with deliberately
// malformed inputs (see plan-run-model.test.js), and is also reachable, via
// `planRunOccurrenceEligibleForCompletion`, from the real Finish boundary
// (`fsPlanRunFinish`, firebase-plan-run.js step 12) on a workout the shape
// validators upstream (`planRunWorkoutDocValid`/`planRunOccurrenceDocValid`)
// have already confirmed schema-valid before this helper ever runs -- so in
// production use, prescribed/performed are already known-shaped by the time
// this function sees them, and this function's own defensive guard is a
// second, independent line of defense (never the only one), consistent with
// this codebase's existing "defense in depth, never single point of trust"
// idiom.
function planRunSetHasValidCompletionEvidence(prescribed, performed) {
  if (!planRunIsPlainObject(prescribed)) return false;
  if (!planRunIsPlainObject(performed)) return false;
  if (performed.completed !== true) return false;
  var repsPrescribed = !!prescribed.repsType;
  var timePrescribed = !!prescribed.timeType;
  if (!repsPrescribed && !timePrescribed) {
    // Still-open gap (see the header comment above): NEITHER prescribed is
    // not addressed by the owner's accepted contract. Fail-closed -- no
    // completion credit -- rather than inventing a resolution. This is NOT
    // a corruption signal; callers must never treat this return value as
    // meaning the Set or the surrounding workout is malformed.
    return false;
  }
  if (repsPrescribed && !planRunIsFiniteNumber(performed.reps)) return false;
  if (timePrescribed && !planRunIsFiniteNumber(performed.seconds)) return false;
  return true;
}
// PARTIAL-WORKOUT CORRECTION ROUND 5 (controlling finding -- a correction to
// Round 4's own predicate, found by independent review, not by this
// engagement's own testing): Round 4's version of this function (see git
// history / the Round 4 diff) deliberately checked ONLY whether a Set
// carries real weight/reps/time -- "independent of whether the Set is also
// marked `completed`", by Round 4's own explicit design comment. That was
// wrong. A real canonical Program Run logger row is PREFILLED with its own
// prescribed target (a fixed-weight prescription initializes the row's own
// `weight`; a fixed-reps prescription initializes `reps`; a percent-of-TM/
// percent-of-1RM/working-load prescription resolves to a real numeric
// `weight` the moment the occurrence is launched, before the person has
// touched anything) -- completely independently of whether the person has
// ever checked that row's own checkbox. Round 4's predicate therefore
// returned `true` for `{reps:'8', completed:false}` and for
// `{weight:'135', completed:false}` -- an untouched, unchecked, merely
// PREFILLED prescribed row -- while correctly returning `false` only for a
// row with no prefilled target at all. Every History/stats/search/export/PR
// consumer calls this function ALONE (never ANDing it with a separate
// `completed` check -- that was only ever done at one, single call site,
// this function's own supplemental-Set eligibility branch below), so a
// genuinely untouched, unperformed prescribed row with a real prescribed
// target was counted as performed work everywhere else. Reproduced and
// confirmed directly against the Round 4 delivered code before this fix.
//
// FIX: `completed === true` is now THIS function's own, single, explicit
// first gate -- not a separately-remembered second check callers must
// independently remember to AND in. "Was this marked done" and "does it
// carry real data" are no longer two independently-required facts spread
// across caller and callee; they are now both checked in exactly one place.
// The eligibility branch below no longer needs its own separate
// `completed === true` conjunct (kept anyway, harmless and explicit, since
// removing it changes nothing now that this function enforces it first).
//
// Everything else about the ORIGINAL Round 4 numeric-evidence rule is
// UNCHANGED, and remains the exact weight-then-reps-then-time truthy-OR
// chain this codebase's own History/export rendering already applied in
// four places before Round 4 (getWorkoutHighlights, formatSetStr,
// buildRecentExpandedHtml's row renderer, openExHistoryModal's row
// renderer): a real weight strictly greater than zero, OR a real reps
// count, OR a real time/duration count. A zero or null weight is never, by
// itself, "blank" -- a genuine, COMPLETED bodyweight Set with real reps or
// real time still counts; a `completed:false` row is now excluded
// regardless of what numeric values happen to be prefilled on it. `+value`
// still tolerates a numeric STRING (real accumulated workout history may
// predate this correction and may still store numbers as strings), and
// `Number.isFinite` still rejects NaN/+-Infinity uniformly. Used directly
// by every History/stats/search/export/PR/E1RM consumer of
// `exercises[].sets[]` (app-core.js, app-data.js), and by this function's
// own supplemental-Set eligibility branch below (plan-run-model.js), and
// nowhere else -- one function, one definition, every consumer.
function planRunSetHasRecordedPerformance(set) {
  if (!planRunIsPlainObject(set)) return false;
  if (set.completed !== true) return false;
  if (set.weight && Number.isFinite(+set.weight) && +set.weight > 0) return true;
  if (set.reps && Number.isFinite(+set.reps)) return true;
  if (set.time && Number.isFinite(+set.time)) return true;
  return false;
}
function planRunOccurrenceEligibleForCompletion(occurrenceDoc, workoutDoc) {
  if (!planRunOccurrenceDocValid(occurrenceDoc) || !planRunWorkoutDocValid(workoutDoc)) return false;
  var performedBySetId = {};
  workoutDoc.exercises.forEach(function (ex) {
    // Amended-shape adapter (spec §3A.6.4): the prior nested `performed`
    // sub-object is retired -- projects the flat, amended Set fields into
    // the exact {completed, reps, seconds} shape planRunSetHasValidCompletionEvidence
    // has always required, unchanged. `time` (the amended shape's own
    // field name) is read here as `seconds`, matching that function's own
    // parameter name -- a pure field rename, not a semantic change.
    ex.sets.forEach(function (s) { performedBySetId[s.planSetId] = { completed: s.completed, reps: s.reps, seconds: s.time }; });
  });
  for (var i = 0; i < occurrenceDoc.assignments.length; i++) {
    var a = occurrenceDoc.assignments[i];
    for (var s2 = 0; s2 < a.orderedSets.length; s2++) {
      var os = a.orderedSets[s2];
      if (planRunSetHasValidCompletionEvidence(os.prescribed, performedBySetId[os.planSetId])) return true;
    }
  }
  // PARTIAL-WORKOUT CORRECTION (production finding: Finish Workout wrongly
  // blocked with "insufficient... evidence" even though the person
  // genuinely did real work in this occurrence): a Set the person added
  // beyond the prescription (isSupplemental:true) never counts as
  // PRESCRIBED evidence above, and this does not change that -- it still
  // never matches any real planSetId, so it can never satisfy the loop
  // above, and it still never reaches planRunBuildProgressionTriple/the
  // progression evaluator (those stay planSetId-keyed only, unchanged) --
  // a supplemental Set still never influences progression or deferred
  // working-weight/training-max establishment, exactly as the owner
  // decided in the supplemental-set correction. But THIS function's own
  // job is only to decide whether there is ANYTHING in this occurrence
  // worth letting Finish save -- not whether a PRESCRIBED Set specifically
  // was completed. A genuinely completed supplemental Set is real, honest
  // evidence that the person did something real here; without this, a
  // person who logs their actual work exclusively through added Sets
  // (for instance because every prescribed Set in this occurrence was
  // still an untouched blank placeholder they never happened to fill in
  // themselves) is wrongly told there is not enough evidence to save work
  // that genuinely exists. Requires completed:true on the Set itself -- a
  // supplemental Set carries no prescription of its own to validate
  // reps/time against, so the person's own explicit "done" mark is the
  // only, and sufficient, signal available here.
  //
  // ROUND 4 CORRECTION (finding 2) -- "the only, and sufficient, signal"
  // above was wrong: `completed:true` alone, with no requirement that the
  // Set actually carry any recorded weight/reps/time, let a checked-but-
  // entirely-blank added row qualify an otherwise-empty workout -- real,
  // reproduced evidence, not a hypothetical. completed:true is still
  // REQUIRED; it is no longer SUFFICIENT on its own --
  // planRunSetHasRecordedPerformance (above) must also find genuine
  // recorded weight, reps, or time on the Set. A legitimate zero-weight/
  // bodyweight added Set (real reps or real time, weight legitimately 0 or
  // null) still qualifies, unchanged; a checked-but-blank added Set no
  // longer does.
  //
  // ROUND 5 NOTE: `planRunSetHasRecordedPerformance` itself now ALSO
  // enforces `completed === true` as its own first gate (the Round 5
  // controlling-finding fix, above) -- so the explicit
  // `sets2[s3].completed === true &&` conjunct immediately below is, as of
  // this round, logically redundant with what the predicate it is ANDed
  // with already checks. It is kept here anyway, unchanged and explicit,
  // for two reasons: (1) it costs nothing (`true && X` is exactly `X`), and
  // (2) it keeps this call site self-documenting on its own -- a reader
  // does not have to go verify the predicate's own internals to know this
  // branch requires an explicit "done" mark, which remains true and
  // remains the right thing to say here.
  for (var e2 = 0; e2 < workoutDoc.exercises.length; e2++) {
    var sets2 = workoutDoc.exercises[e2].sets;
    for (var s3 = 0; s3 < sets2.length; s3++) {
      if (sets2[s3].isSupplemental === true && sets2[s3].completed === true && planRunSetHasRecordedPerformance(sets2[s3])) return true;
    }
  }
  return false;
}

// Projects one enabled Rule + its owning Assignment's occurrence snapshot,
// plus the winning workout's performed sets for that same Assignment, into
// the exact {rule, basis, evidence} triple planValidateProgressionEvaluationInput/
// planEvaluateCanonicalProgression already require. Returns null (never
// throws) if the workout does not carry a matching, complete set of
// performed values for every one of the Assignment's own prescribed sets --
// the caller (firebase-plan-run.js step 11) treats that as the
// `notEvaluable` semantic-review reason, exactly as the real evaluator's own
// contract already specifies (basis validation failing IS one of its own
// named review triggers, not a distinct corruption mode -- see the report).
// RECOMMENDED REPLACEMENTS: `evaluatedExerciseId` (optional) is the exercise
// the Rule's series used for this Session. When it differs from the
// Assignment's own (snapshot) exercise, the series was replaced for this Run:
// ONLY 'runReplacement' rows for exactly that exercise are evidence, and the
// basis/evidence name that exercise. Otherwise unchanged.
// `substitutedAsUnperformed` (optional, series-linked Rules only): a
// prescribed Set of this Assignment that the workout carries ONLY on a
// 'substituted' row (it was moved to the swapped-in exercise) is evidence
// that the series' own exercise did NOT perform it -- recorded as
// {completed:false, reps:null, seconds:null} -- instead of a missing Set. So
// a swap that left the series' exercise untouched is the neutral
// 'notAttempted' outcome (never "needs review"), and work done before a swap
// is judged on its own. Rules without a series keep the existing behavior.
function planRunBuildProgressionTriple(ruleEntry, assignment, occurrenceDoc, workoutDoc, workoutId, evaluatedExerciseId, substitutedAsUnperformed) {
  var replaced = typeof evaluatedExerciseId === 'string' && evaluatedExerciseId !== assignment.exerciseId;
  var evalExerciseId = replaced ? evaluatedExerciseId : assignment.exerciseId;
  var basis = {
    ownerUid: occurrenceDoc.ownerUid,
    planTemplateId: occurrenceDoc.planTemplateId,
    headRevisionId: occurrenceDoc.headRevisionId,
    planSessionId: occurrenceDoc.planSessionId,
    planAssignmentId: assignment.planAssignmentId,
    planRuleId: ruleEntry.planRuleId,
    ruleRevisionId: ruleEntry.ruleRevisionId,
    exerciseId: evalExerciseId,
    planPrescriptionId: assignment.planPrescriptionId,
    adjustmentType: ruleEntry.adjustmentType,
    orderedSets: assignment.orderedSets.map(function (os) {
      var narrowed = {};
      PLAN_RUN_PROGRESSION_PRESCRIBED_KEYS.forEach(function (k) { narrowed[k] = os.prescribed[k]; });
      return { planSetId: os.planSetId, prescribed: narrowed };
    })
  };
  var rule = {
    adjustmentType: ruleEntry.adjustmentType, enabled: ruleEntry.enabled, evaluationType: ruleEntry.evaluationType,
    failBehavior: ruleEntry.failBehavior, gatewaySetIndex: ruleEntry.gatewaySetIndex, loadIncrease: ruleEntry.loadIncrease,
    planRuleId: ruleEntry.planRuleId, ruleRevisionId: ruleEntry.ruleRevisionId, tmIncrease: ruleEntry.tmIncrease
  };
  var performedBySetId = {};
  (workoutDoc.exercises || []).forEach(function (ex) {
    // WORKOUT-FLEXIBILITY CORRECTION: matching on planAssignmentId alone is
    // no longer sufficient -- a 'substituted' row now legitimately shares
    // its planAssignmentId with the original prescribed row (provenance),
    // but its performed Sets must NEVER automatically feed progression
    // evidence for the Rule governing this Assignment's ORIGINAL exercise
    // (the owner's explicit requirement: a swap never auto-counts). Only a
    // row that genuinely IS the originally-prescribed exercise for this
    // Assignment (origin:'prescribed', or a legacy row with no `origin` at
    // all, which is the exact same thing under the pre-correction default)
    // ever contributes evidence here. This is a no-op for every row that
    // existed before this correction, since every such row already had
    // exerciseId === assignment.exerciseId unconditionally.
    var isEvidenceRow = replaced
      ? (ex.origin === 'runReplacement' && ex.exerciseId === evalExerciseId)
      : planRunWorkoutExerciseIsPrescribedOrigin(ex);
    if (ex.planAssignmentId === assignment.planAssignmentId && isEvidenceRow) {
      // Amended-shape adapter (spec §3A.6.4) -- see the identical comment
      // in planRunOccurrenceEligibleForCompletion above.
      ex.sets.forEach(function (s) { performedBySetId[s.planSetId] = { completed: s.completed, reps: s.reps, seconds: s.time }; });
    }
  });
  // Deliberately skips (never fabricates) a set the workout carries no
  // performed evidence for -- the resulting `setPairs` may legitimately be
  // SHORTER than `basis.orderedSets`, which is exactly what the real,
  // unmodified planValidateProgressionEvaluationInput's own
  // `missingCommittedSet` check (app-plan.js:13260) is built to catch and
  // classify as a validation failure -- the caller (firebase-plan-run.js
  // step 11) maps ANY such failure to the `notEvaluable` semantic-review
  // reason, per spec §8's "reuses planValidateProgressionEvaluationInput's
  // existing rejection reasons ... unchanged."
  if (substitutedAsUnperformed === true) {
    (workoutDoc.exercises || []).forEach(function (ex) {
      if (ex.planAssignmentId !== assignment.planAssignmentId || ex.origin !== 'substituted') return;
      ex.sets.forEach(function (st) {
        if (st.isSupplemental === true || typeof st.planSetId !== 'string') return;
        if (!Object.prototype.hasOwnProperty.call(performedBySetId, st.planSetId)) performedBySetId[st.planSetId] = { completed: false, reps: null, seconds: null };
      });
    });
  }
  var setPairs = [];
  for (var i = 0; i < basis.orderedSets.length; i++) {
    var performed = performedBySetId[basis.orderedSets[i].planSetId];
    if (!performed) continue;
    setPairs.push({ planSetId: basis.orderedSets[i].planSetId, prescribed: basis.orderedSets[i].prescribed, performed: { completed: performed.completed, reps: performed.reps, seconds: performed.seconds } });
  }
  var evidence = {
    exerciseId: evalExerciseId, headRevisionId: occurrenceDoc.headRevisionId, ownerUid: occurrenceDoc.ownerUid,
    planAssignmentId: assignment.planAssignmentId, planRuleId: ruleEntry.planRuleId, planSessionId: occurrenceDoc.planSessionId,
    planTemplateId: occurrenceDoc.planTemplateId, setPairs: setPairs, workoutId: workoutId
  };
  return { rule: rule, basis: basis, evidence: evidence };
}

// -----------------------------------------------------------------------------
// FOUNDATION SLICE ADDITION -- deterministic Timestamp hash normalization
// (spec §3A.10, Rounds 6-8, unchanged in substance since Round 6 §3A.10.1-
// §3A.10.5). The contradiction this resolves: app-plan.js's own
// planBuildCanonicalEncoding accepts only plain objects/null (a live
// Firebase SDK Timestamp instance satisfies neither, so encoding one
// directly throws), but every real, persisted document in this domain uses
// exactly such live instances for its own timestamp fields -- and
// converting those fields to plain objects BEFORE persistence would store
// Firestore maps instead of genuine Firestore timestamps, breaking every
// downstream consumer relying on real timestamp semantics. The resolution:
// a disposable, hash-only preprocessing copy that normalizes ONLY the
// fields this domain's own schemas declare as timestamp-typed, built fresh
// for hashing and immediately discarded -- the persisted document itself
// (`pkg.workout`, or any Run/occurrence document) is never touched.
// -----------------------------------------------------------------------------

// Exact, hand-maintained list of the field NAMES this domain's own document
// schemas (Sections 1-2 above) declare as timestamp-typed. Mirrors
// PLAN_RUN_*_KEYS's own convention -- explicit and enumerated, never
// inferred from a value's shape. Adding a new timestamp-typed field
// anywhere in this file's schemas requires adding its name here.
var PLAN_RUN_CANONICAL_TIMESTAMP_FIELD_NAMES = Object.freeze([
  'createdAt', 'updatedAt', 'startedAt', 'completedAt', 'endedAt',
  'recordedAt', 'lastEvaluatedAt'
]);

function PlanRunTimestampNormalizationError(reason) {
  this.name = 'PlanRunTimestampNormalizationError';
  this.reason = reason;
  this.message = 'Canonical hash normalization rejected an unsupported value: ' + reason;
}
PlanRunTimestampNormalizationError.prototype = Object.create(Error.prototype);

// Reuses the existing, UNCHANGED duck-typed planRunIsTimestamp check --
// accepts a real Firebase SDK Timestamp instance (browser or emulator) or
// the test harness's own accepted stand-in, identically to how every
// existing *DocValid validator already accepts either. Called ONLY on a
// value already known, by its POSITION (a field name in
// PLAN_RUN_CANONICAL_TIMESTAMP_FIELD_NAMES above), to be a timestamp
// candidate -- never on an arbitrary value based on its shape alone. This
// positional gating is exactly what prevents an ordinary object that
// happens to carry fields literally named seconds/nanoseconds, at any
// OTHER position, from ever being treated as a timestamp: shape is never
// consulted for this decision, only position (field name) is.
function planRunNormalizeTimestampForHash(v) {
  if (!planRunIsTimestamp(v)) throw new PlanRunTimestampNormalizationError('unsupportedTimestampShape');
  return { __planRunTimestamp: true, seconds: v.seconds, nanoseconds: v.nanoseconds };
}

// Recursively walks `value`, returning a NEW value -- the input is never
// mutated (every branch returns a fresh object/array via {}/.map, or
// returns a scalar as-is without ever assigning back into the input).
// Every field named in PLAN_RUN_CANONICAL_TIMESTAMP_FIELD_NAMES, at any
// depth, is replaced by its tagged normalized representation via
// planRunNormalizeTimestampForHash above; every other field/element is
// copied through unchanged in kind -- this function adds, removes, and
// reorders no key of its own, preserving the exact-key semantics
// planBuildCanonicalEncoding itself is about to enforce. The tagged output
// `{__planRunTimestamp:true, seconds:N, nanoseconds:N}` uses integer
// seconds/nanoseconds, never a single millisecond number, to preserve
// nanosecond precision (Timestamp.toMillis() would lose it).
function planRunNormalizeForCanonicalHash(value, fieldNameInParent) {
  if (fieldNameInParent !== null && PLAN_RUN_CANONICAL_TIMESTAMP_FIELD_NAMES.indexOf(fieldNameInParent) !== -1) {
    return planRunNormalizeTimestampForHash(value);
  }
  if (Array.isArray(value)) {
    return value.map(function (item) { return planRunNormalizeForCanonicalHash(item, null); });
  }
  if (planRunIsPlainObject(value)) {
    var out = {};
    Object.keys(value).forEach(function (k) { out[k] = planRunNormalizeForCanonicalHash(value[k], k); });
    return out;
  }
  return value;
}

// =============================================================================
// SECTION 6 -- Finish's step 7 (per-Rule structural boundary) and step 8
// (ten-branch historical-commit/occurrence-state classification), spec §10,
// invariant 24, invariant 26, §13's Finish outcome table. Both are PURE
// decision functions over already-computed booleans/flags -- the caller
// (firebase-plan-run.js) is responsible for actually reading documents and
// running the Section 3/4 validators/identity-checks to produce those flags;
// keeping the decision itself free of any Firestore/document shape makes it
// exhaustively unit-testable (tier 1) independently of any I/O harness.
// =============================================================================

// Step 7. Returns true only if every expected Rule's progression-state
// document exists/valid/self-identified, and every per-workout record that
// DOES exist at a key this transaction actually reads (requested workoutId
// always; the occurrence's own differing workoutId only in the differing
// case) is itself valid/self-identified. Never inspects occurrence/Run
// status -- this check is unconditional, exactly as spec step 7 requires.
function planRunFinishStructuralBoundaryOk(p) {
  for (var i = 0; i < p.expectedRuleIds.length; i++) {
    var rid = p.expectedRuleIds[i];
    var st = p.stateDocs && p.stateDocs[rid];
    if (!st || !st.exists || !st.valid || !st.identityOk) return false;
    var rec = p.requestedRecordDocs && p.requestedRecordDocs[rid];
    if (rec && rec.exists && (!rec.valid || !rec.identityOk)) return false;
    if (p.winningWorkoutId !== null && p.winningWorkoutId !== undefined) {
      var wrec = p.winningRecordDocs ? p.winningRecordDocs[rid] : null;
      if (wrec && wrec.exists && (!wrec.valid || !wrec.identityOk)) return false;
    }
  }
  return true;
}

// Step 8. See the file header and the implementation report's traceability
// table for the full branch-by-branch mapping back to spec §10/§13/invariant
// 24. `p` shape:
//   requestedWorkoutId, occurrenceId, planRunId, occurrenceStatus,
//   occurrenceWorkoutId, occurrenceInRemaining, runStatus, runEndedAtSet,
//   expectedRuleIds,
//   receipt: null | { resultRefsWorkoutId, appliedRuleIds, needsManualReviewRuleIds }
//     (null means either genuinely absent OR present-but-failed-step-3 --
//     the latter already terminated the transaction before step 8, per
//     invariant 27, so by construction this function is never called with a
//     receipt that failed its own step-3 validation),
//   matchingWorkout: null | { exists, contextMatches },
//   differingWorkout: null | { exists, contextMatches },
//   perRuleAtRequested: { [ruleId]: null | { exists, valid, identityOk, outcome } },
//   perRuleAtOccurrenceWorkoutId: { [ruleId]: null | { exists, valid, identityOk, outcome } },
//   terminalSlotOk, terminalSlotReason, activeSlotOk, activeSlotReason
//     (FOUNDATION SLICE ADDITION, spec §3A.6.9 -- each *Ok flag is true
//     whenever its own precondition does not apply to this call, so a
//     genuine first Finish is never affected; each is computed by the
//     caller via the shared planRunClassifySlotState classifier),
//   requestedWorkoutCollision: null | { exists: false } | { exists: true, category }
//     (FOUNDATION SLICE ADDITION, spec §3A.6.10 -- only ever non-null when
//     branch (h) is the branch that will actually be reached; category is
//     one of 'malformed'|'legacy'|'historyOnly'|'differingCompleted'|
//     'identicalButUncorroborated', via the shared workout discriminator)
function planRunClassifyFinishOccurrence(p) {
  var expected = p.expectedRuleIds;
  // OPTIONAL PROGRESSION STARTING VALUES spec Round 2 SS8.2/SS7, mechanics
  // completed this implementation round (not fully specified by any prior
  // specification round -- disclosed in the implementation report as a
  // genuine design completion, not a reinterpretation of anything already
  // decided): a schema-version-2 Rule that remains unresolved after a
  // Finish gets ZERO application record (spec SS7's table: "nothing to
  // record"), so it can never satisfy the ORIGINAL per-Rule record check
  // below. `p.perRuleStillUnresolved` (supplied by the caller,
  // firebase-plan-run.js, from the SAME already-read/validated progression-
  // state documents used everywhere else in this reconciliation) is `true`
  // for a Rule id whose CURRENT, already-validated state is schema-version-2
  // and still unresolved (`currentValue.amount === null`). Because the v2
  // update rules enforce a one-way unresolved -> resolved transition with no
  // reverse path (Round 4 SS3.4), a Rule that is STILL unresolved right now
  // was necessarily unresolved at every earlier point too -- so "currently
  // still unresolved" is sound, sufficient evidence that this Finish (and
  // every Finish before it) legitimately produced no write for it, without
  // needing a per-attempt record to prove it. A Rule id with neither a valid
  // record NOR a confirmed-still-unresolved state is a genuine integrity gap,
  // exactly as before this addition.
  function perRuleStillUnresolved(key) {
    return !!(p.perRuleStillUnresolved && p.perRuleStillUnresolved[key]);
  }
  // CORRECTION (this implementation round, pre-delivery self-check): the
  // first-drafted version of this function was a single, widened
  // `perRuleFullyValid` reused by EVERY call site below -- but those call
  // sites ask two genuinely different questions, and conflating them
  // produced a real false-positive integrity conflict on the very first
  // Finish attempt for any Rule that happens to be unresolved:
  //   - branches (a)/(b)/(c) below ask "is the OCCURRENCE, which is already
  //     completed (occurrenceStatus === 'completed'), fully and consistently
  //     accounted for" -- reached only after SOME Finish has already run,
  //     so "no record, but currently/necessarily-always unresolved" is
  //     exactly the right, sound evidence of a legitimate stillUnresolved
  //     outcome (the widened reasoning in the block comment above).
  //   - branch (h) below asks a DIFFERENT question: "has this Rule's record
  //     already been written for this occurrence, while the occurrence is
  //     NOT YET completed" -- a reachability/corruption sanity check on a
  //     genuinely fresh, never-yet-finished occurrence. On a Rule's very
  //     FIRST Finish attempt ever, "no record" and "currently unresolved"
  //     are BOTH trivially true -- not because anything was already
  //     accounted for, but because nothing has happened yet. Reusing the
  //     widened check here made branch (h) read that as "already
  //     accounted for" and incorrectly refuse the first-ever attempt with
  //     `ruleRecordExistsForUnfinishedOccurrence`.
  // Fixed by keeping the ORIGINAL, strict, unwidened record check
  // (`perRuleHasValidRecordStrict`) for branch (h)'s own reachability use
  // -- its question ("does a record already exist") is correctly answered
  // by record-existence alone, exactly as before this round -- and using
  // the widened version (`perRuleFullyValid`/`everyExpectedHasValidRecord`)
  // ONLY where the question genuinely is "is this Rule fully and
  // consistently accounted for" (branches a/b/c, all gated on
  // occurrenceStatus === 'completed').
  function perRuleHasValidRecordStrict(map, key) {
    var r = map && map[key];
    return !!(r && r.exists && r.valid && r.identityOk);
  }
  function perRuleFullyValid(map, key) {
    if (perRuleHasValidRecordStrict(map, key)) return true;
    var r = map && map[key];
    // A record genuinely absent (never written) is the expected, legitimate
    // shape for a still-unresolved Rule -- never when a record exists but
    // failed shape/identity validation, which remains a hard failure.
    return (!r || !r.exists) && perRuleStillUnresolved(key);
  }
  function everyExpectedHasValidRecord(map) {
    for (var i = 0; i < expected.length; i++) if (!perRuleFullyValid(map, expected[i])) return false;
    return true;
  }
  // Returns one of 'applied' | 'reviewed' | 'established' | 'notAttempted' |
  // 'stillUnresolved' for an expected Rule id already confirmed
  // accounted-for by `perRuleFullyValid` above -- never called otherwise.
  //
  // PARTIAL-WORKOUT CORRECTION ROUND 4 (finding 3) -- 'notAttempted' added
  // as its own explicit, named bucket. Before this fix, an application
  // record's genuine outcome:'notAttempted' fell through this function's
  // own `return 'stillUnresolved'` default (the only prior fallback,
  // written when only four outcomes existed) -- silently MISCLASSIFYING a
  // genuinely-recorded neutral result as "no record was ever written for
  // this Rule" on every Retry/Check-Status reconciliation path that calls
  // reconstructResultRefs (branches (a) and (b) below). This is a real,
  // reproduced defect (caught by this round's own new transaction-level
  // Retry idempotency test, not a hypothetical): the ORIGINAL commit (step
  // 11 of fsPlanRunFinish, in firebase-plan-run.js) already reports
  // notAttemptedRuleIds correctly, but every reconciled Retry/Check-Status
  // call afterward silently relabeled that same Rule as stillUnresolved
  // instead. Fixed by checking for a genuinely-existing record explicitly
  // (any of the five named outcomes) before ever falling back to the
  // "no record exists at all" default.
  function ruleOutcomeBucket(map, key) {
    var r = map && map[key];
    if (r && r.exists) return r.outcome; // 'applied' | 'reviewed' | 'established' | 'notAttempted'
    return 'stillUnresolved';
  }
  function reconstructResultRefs(map, workoutId) {
    var applied = [], reviewed = [], established = [], notAttempted = [], stillUnresolved = [];
    expected.forEach(function (rid) {
      var bucket = ruleOutcomeBucket(map, rid);
      if (bucket === 'applied') applied.push(rid);
      else if (bucket === 'reviewed') reviewed.push(rid);
      else if (bucket === 'established') established.push(rid);
      else if (bucket === 'notAttempted') notAttempted.push(rid);
      else stillUnresolved.push(rid);
    });
    return {
      workoutId: workoutId, occurrenceId: p.occurrenceId, planRunId: p.planRunId,
      appliedRuleIds: applied, needsManualReviewRuleIds: reviewed,
      establishedRuleIds: established, notAttemptedRuleIds: notAttempted, stillUnresolvedRuleIds: stillUnresolved
    };
  }
  // FOUNDATION SLICE ADDITION (spec §3A.6.9.2/§3A.6.9.3) -- the slot
  // conjunct on branches (a)/(b)/(c) below. `terminalSlotOk`/`activeSlotOk`
  // each default true when their own precondition does not apply, so this
  // never affects a genuine first Finish. Substitutes the branch's own
  // fallback reason for the slot-specific one ONLY when every OTHER
  // conjunct already passed and the slot check alone is what failed --
  // never when the branch was already going to fail for an unrelated
  // reason (a bad receipt, missing workout evidence, etc).
  var terminalSlotOk = p.terminalSlotOk !== false;
  var activeSlotOk = p.activeSlotOk !== false;
  function slotFailureReason(nonSlotOk, fallback) {
    if (!nonSlotOk) return fallback;
    if (!terminalSlotOk) return p.terminalSlotReason;
    if (!activeSlotOk) return p.activeSlotReason;
    return fallback;
  }

  // (a) Receipt-based fast path -- checked FIRST and EXCLUSIVELY whenever a
  // valid receipt is present (spec step 8(a) is reached before (b)/(c) can
  // ever apply; a receipt claiming commit is always resolved to either
  // alreadyCommitted or an integrity conflict, never falls through).
  //
  // ROUND 2 CORRECTION (section 2): the subject-identity check below now
  // compares ALL THREE of the receipt's claimed resultRefs identity fields
  // (workoutId, occurrenceId, planRunId) against the request -- not just
  // workoutId as the prior round did -- closing an operation-ID-reuse gap
  // (a receipt legitimately committed for a different occurrence/Run could
  // otherwise coincidentally share a workoutId value and be misread as this
  // request's own receipt). When the caller holds the FULL original
  // prepared package (p.haveFullPackage), the receipt's own retained
  // preparedPackageHash is independently compared against a hash computed
  // fresh from the caller's actual package content -- an altered retry
  // (same operationId, different package content) is rejected here, never
  // silently accepted on resultRefs agreement alone. A status-check caller
  // that does NOT hold the full package (p.haveFullPackage === false) skips
  // this hash comparison entirely and the returned outcome is marked
  // packageHashVerified:false -- it must never claim to have verified
  // byte-identical package content it never had.
  if (p.receipt) {
    if (p.receipt.resultRefsWorkoutId !== p.requestedWorkoutId ||
        p.receipt.resultRefsOccurrenceId !== p.occurrenceId ||
        p.receipt.resultRefsPlanRunId !== p.planRunId) {
      return { branch: 'a', outcome: 'integrityConflict', reason: 'receiptResultRefsSubjectMismatch' };
    }
    if (p.haveFullPackage && p.receipt.preparedPackageHash !== p.actualPackageHash) {
      return { branch: 'a', outcome: 'integrityConflict', reason: 'preparedPackageHashMismatch' };
    }
    var okANonSlot = p.occurrenceStatus === 'completed' && p.occurrenceWorkoutId === p.requestedWorkoutId &&
      !!(p.matchingWorkout && p.matchingWorkout.exists && p.matchingWorkout.contextMatches) &&
      !p.occurrenceInRemaining && everyExpectedHasValidRecord(p.perRuleAtRequested);
    var okA = okANonSlot && terminalSlotOk && activeSlotOk;
    if (okA) {
      // OPTIONAL PROGRESSION STARTING VALUES spec Round 2 SS8.2 (unchanged
      // through Round 6): the receipt-reconciliation comparison widens from
      // two buckets to all four -- 'established'/'stillUnresolved' are
      // reconciled exactly like 'applied'/'reviewed' always were, via the
      // same actual-vs-claimed sorted-array comparison, generalized rather
      // than duplicated.
      // PARTIAL-WORKOUT CORRECTION ROUND 4 (finding 3) -- widened from four
      // buckets to five, exactly like every prior widening of this same
      // comparison (two -> four, Round 2 SS8.2). notAttemptedRuleIds is
      // compared and round-tripped identically to the other four buckets.
      var actualRefs = reconstructResultRefs(p.perRuleAtRequested, p.requestedWorkoutId);
      var actualApplied = actualRefs.appliedRuleIds.slice().sort();
      var actualReviewed = actualRefs.needsManualReviewRuleIds.slice().sort();
      var actualEstablished = actualRefs.establishedRuleIds.slice().sort();
      var actualNotAttempted = actualRefs.notAttemptedRuleIds.slice().sort();
      var actualStillUnresolved = actualRefs.stillUnresolvedRuleIds.slice().sort();
      var claimedApplied = (p.receipt.appliedRuleIds || []).slice().sort();
      var claimedReviewed = (p.receipt.needsManualReviewRuleIds || []).slice().sort();
      var claimedEstablished = (p.receipt.establishedRuleIds || []).slice().sort();
      var claimedNotAttempted = (p.receipt.notAttemptedRuleIds || []).slice().sort();
      var claimedStillUnresolved = (p.receipt.stillUnresolvedRuleIds || []).slice().sort();
      // RECOMMENDED REPLACEMENTS: the receipt's replacedRuleIds must match
      // the replacements the series states actually recorded for this exact
      // occurrence and workout (p.actualReplacedRuleIds, from the caller's
      // own validated series reads) -- both directions.
      var actualReplaced = (p.actualReplacedRuleIds || []).slice().sort();
      var claimedReplaced = (p.receipt.replacedRuleIds || []).slice().sort();
      if (JSON.stringify(actualApplied) === JSON.stringify(claimedApplied) &&
          JSON.stringify(actualReviewed) === JSON.stringify(claimedReviewed) &&
          JSON.stringify(actualEstablished) === JSON.stringify(claimedEstablished) &&
          JSON.stringify(actualNotAttempted) === JSON.stringify(claimedNotAttempted) &&
          JSON.stringify(actualStillUnresolved) === JSON.stringify(claimedStillUnresolved) &&
          JSON.stringify(actualReplaced) === JSON.stringify(claimedReplaced)) {
        var committedRefs = {
          branch: 'a', outcome: 'alreadyCommitted', packageHashVerified: !!p.haveFullPackage,
          resultRefs: {
            workoutId: p.requestedWorkoutId, occurrenceId: p.occurrenceId, planRunId: p.planRunId,
            appliedRuleIds: claimedApplied, needsManualReviewRuleIds: claimedReviewed,
            establishedRuleIds: claimedEstablished, notAttemptedRuleIds: claimedNotAttempted, stillUnresolvedRuleIds: claimedStillUnresolved
          }
        };
        if (claimedReplaced.length) committedRefs.resultRefs.replacedRuleIds = claimedReplaced;
        return committedRefs;
      }
    }
    return { branch: 'a', outcome: 'integrityConflict', reason: slotFailureReason(okANonSlot, 'receiptEvidenceMismatch') };
  }

  // (b) No-receipt self-commit.
  if (p.occurrenceStatus === 'completed' && p.occurrenceWorkoutId === p.requestedWorkoutId) {
    var okBNonSlot = !!(p.matchingWorkout && p.matchingWorkout.exists && p.matchingWorkout.contextMatches) &&
      !p.occurrenceInRemaining && everyExpectedHasValidRecord(p.perRuleAtRequested);
    var okB = okBNonSlot && terminalSlotOk && activeSlotOk;
    if (okB) {
      var refsB = reconstructResultRefs(p.perRuleAtRequested, p.requestedWorkoutId);
      if (p.actualReplacedRuleIds && p.actualReplacedRuleIds.length) refsB.replacedRuleIds = p.actualReplacedRuleIds.slice().sort();
      return { branch: 'b', outcome: 'alreadyCommitted', resultRefs: refsB };
    }
    return { branch: 'b', outcome: 'integrityConflict', reason: slotFailureReason(okBNonSlot, 'selfCommitEvidenceMismatch') };
  }

  // (c) No-receipt competing commit -- corroborated or not.
  if (p.occurrenceStatus === 'completed' && p.occurrenceWorkoutId !== null && p.occurrenceWorkoutId !== p.requestedWorkoutId) {
    var okCNonSlot = !!(p.differingWorkout && p.differingWorkout.exists && p.differingWorkout.contextMatches) &&
      !p.occurrenceInRemaining && everyExpectedHasValidRecord(p.perRuleAtOccurrenceWorkoutId);
    var okC = okCNonSlot && terminalSlotOk && activeSlotOk;
    if (okC) return { branch: 'c', outcome: 'competingOperationCorroborated', winningWorkoutId: p.occurrenceWorkoutId };
    return { branch: 'c', outcome: 'integrityConflict', reason: slotFailureReason(okCNonSlot, 'competingEvidenceNotCorroborated') };
  }

  // (d) completed + null workoutId: never legal, unconditional conflict.
  if (p.occurrenceStatus === 'completed' && p.occurrenceWorkoutId === null) {
    return { branch: 'd', outcome: 'integrityConflict', reason: 'completedWithNullWorkoutId' };
  }

  // (e)/(f) skipped.
  if (p.occurrenceStatus === 'skipped') {
    if (p.occurrenceWorkoutId !== null) return { branch: 'f', outcome: 'integrityConflict', reason: 'skippedWithNonNullWorkoutId' };
    var okE = !p.occurrenceInRemaining && p.runStatus === 'ended' && p.runEndedAtSet === true;
    if (okE) return { branch: 'e', outcome: 'occurrenceSkipped' };
    return { branch: 'e', outcome: 'integrityConflict', reason: 'contradictorySkippedState' };
  }

  // (g)/(h)/(i) pending/inProgress.
  if (p.occurrenceStatus === 'pending' || p.occurrenceStatus === 'inProgress') {
    if (p.occurrenceWorkoutId !== null) return { branch: 'g', outcome: 'integrityConflict', reason: 'unfinishedWithNonNullWorkoutId' };
    if (p.occurrenceInRemaining) {
      var reachabilityOk = expected.every(function (rid) { return !perRuleHasValidRecordStrict(p.perRuleAtRequested, rid); });
      if (!reachabilityOk) return { branch: 'h', outcome: 'integrityConflict', reason: 'ruleRecordExistsForUnfinishedOccurrence' };
      // FOUNDATION SLICE ADDITION (spec §3A.6.10.4) -- Finish collision
      // protection. Reaching branch (h) at all means the occurrence, Run,
      // receipt, and progression state all independently say this
      // occurrence is still unfinished: a document already sitting at the
      // candidate workout path is therefore a genuine collision, even when
      // byte-identical to the requested workout (never a recognized
      // Retry -- a fully corroborated Retry is recognized entirely
      // separately, by branches (a)/(b)'s own occurrence/receipt/
      // progression-agreement logic, and never reaches branch (h) at all).
      var c = p.requestedWorkoutCollision;
      if (c && c.exists) {
        var reasons = { malformed: 'collidesWithMalformedWorkout', legacy: 'collidesWithLegacyWorkout',
          historyOnly: 'collidesWithHistoryOnlyWorkout', differingCompleted: 'collidesWithDifferingCompletedWorkout',
          identicalButUncorroborated: 'collidesWithUncorroboratedIdenticalWorkout' };
        return { branch: 'h', outcome: 'integrityConflict', reason: reasons[c.category] };
      }
      return { branch: 'h', outcome: 'confirmedAbsent' };
    }
    return { branch: 'i', outcome: 'integrityConflict', reason: 'unfinishedNullWorkoutIdAbsentFromRemaining' };
  }

  // (j) defensive: an occurrence.status outside the four legal literals
  // should already have been caught as documentMalformed at step 3 --
  // unreachable in practice, named only for defense-in-depth (invariant 26's
  // own `alreadyRecorded` category is named for the identical reason).
  return { branch: 'j', outcome: 'integrityConflict', reason: 'unrecognizedOccurrenceStatus' };
}

// =============================================================================
// SECTION 6B (ROUND 2 CORRECTION, section 2) -- a generic operation-receipt
// reuse guard, used identically by Start's and End's own "read the receipt
// before deciding to create it" step (Finish already has its own, richer
// receipt fast path as branch (a) of planRunClassifyFinishOccurrence above,
// now itself strengthened by this same round's full-subject-match +
// package-hash comparison -- see that function's own comment).
//
// This closes the "operation-ID reuse across different operations/Runs" gap
// named in the round2 task: Start/End previously wrote their own operation
// receipt unconditionally, with no read of any pre-existing document at
// that path first -- so a client that (by bug or malice) reused an
// operationId already bound to a DIFFERENT Run would silently overwrite
// that other Run's immutable receipt. This guard is read-only (pure
// decision over already-read flags); the caller in firebase-plan-run.js is
// responsible for actually reading the receipt document.
//
// p: {
//   receiptExists, receiptValid, receiptIdentityOk    -- from the existing
//     classifyDocFlags-style read (shape + ownerUid/operationId/operationType
//     agreement, via planRunOperationDocValid/planRunOperationIdentityOk),
//   receiptResultRefsPlanRunId  -- the planRunId the EXISTING receipt's own
//     resultRefs names (null if not applicable to this operationType),
//   requestedPlanRunId          -- the planRunId THIS request is about,
//   haveFullPackage             -- true for a genuine Start/End mutation
//     call (which always carries its own full, hashable package); false for
//     a lighter identity-only status check that cannot compute a hash,
//   actualPackageHash           -- packageHash(pkg), only meaningful when
//     haveFullPackage is true,
//   receiptPreparedPackageHash  -- the existing receipt's own retained hash
// }
// Returns one of:
//   { result: 'absent' }                     -- no pre-existing receipt; the
//     caller is free to proceed and create one.
//   { result: 'integrityConflict', reason }   -- a conflicting receipt
//     exists (malformed/foreign, OR bound to a genuinely different subject,
//     OR bound to this same subject but a different package) -- the caller
//     must write NOTHING.
//   { result: 'recognizedIdentityOnly' }      -- receipt is genuinely this
//     same operation/subject, but the caller could not verify the package
//     byte-for-byte (status-check-only call) -- recognized, not verified.
//   { result: 'recognizedMatchingPackage' }   -- receipt is genuinely this
//     same operation/subject AND (when checkable) the package content
//     independently hashes to the exact same value already retained.
function planRunClassifyOperationReceiptGuard(p) {
  if (!p.receiptExists) return { result: 'absent' };
  if (!p.receiptValid || !p.receiptIdentityOk) return { result: 'integrityConflict', reason: 'receiptMalformedOrForeign' };
  if (p.receiptResultRefsPlanRunId !== p.requestedPlanRunId) {
    return { result: 'integrityConflict', reason: 'operationIdReusedForDifferentSubject' };
  }
  if (!p.haveFullPackage) return { result: 'recognizedIdentityOnly' };
  if (p.actualPackageHash !== p.receiptPreparedPackageHash) {
    return { result: 'integrityConflict', reason: 'preparedPackageHashMismatch' };
  }
  return { result: 'recognizedMatchingPackage' };
}

// =============================================================================
// SECTION 6C (ROUND 2 CORRECTION, section 3) -- minimal, exact-required-field
// validators for the three read-only Check*Status inputs. Each checks ONLY
// that the identity fields the corresponding status check actually reads
// are present and individually well-formed IDs -- mirroring the same
// "minimal shape, identity fields only" spirit as the existing, accepted
// app-plan.js recovery-marker pattern (planCanonicalEditorReadValidRecoveryMarker),
// but intentionally NOT an exact-key check: a caller that still happens to
// be holding a larger object (e.g. a full Finish package reused for a
// status check after a reload) is not penalized for carrying extra fields
// this function never reads -- only missing/malformed REQUIRED fields are
// rejected. This is what makes "accept just the identity fields it actually
// needs" true without breaking a caller who legitimately still has more.
function planRunValidateCheckStartStatusInput(input) {
  if (!planRunIsPlainObject(input)) return { ok: false, reason: 'malformedInputShape' };
  if (!planRunIsId(input.ownerUid) || !planRunIsId(input.planRunId) || !planRunIsId(input.planTemplateId)) return { ok: false, reason: 'malformedInputShape' };
  return { ok: true };
}
function planRunValidateCheckFinishStatusInput(input) {
  if (!planRunIsPlainObject(input)) return { ok: false, reason: 'malformedInputShape' };
  var required = ['operationId', 'ownerUid', 'planRunId', 'occurrenceId', 'workoutId'];
  for (var i = 0; i < required.length; i++) if (!planRunIsId(input[required[i]])) return { ok: false, reason: 'malformedInputShape' };
  return { ok: true };
}
function planRunValidateCheckEndStatusInput(input) {
  if (!planRunIsPlainObject(input)) return { ok: false, reason: 'malformedInputShape' };
  if (!planRunIsId(input.operationId) || !planRunIsId(input.ownerUid) || !planRunIsId(input.planRunId)) return { ok: false, reason: 'malformedInputShape' };
  return { ok: true };
}

// =============================================================================
// SECTION 7 -- Start's and End's own (much simpler) historical-commit checks
// and the shared active-slot decision order (spec §5.5, applied identically
// by Start's claim and by Finish/End's release -- "One unified decision
// order, used identically everywhere the slot is read").
// =============================================================================
function planRunClassifyStartRequest(p) {
  if (p.runExists) {
    return (p.runValid && p.runIdentityOk) ? { outcome: 'alreadyCommitted' } : { outcome: 'integrityConflict', reason: 'startRunDocumentMalformedOrForeign' };
  }
  return { outcome: 'confirmedAbsent' };
}

// p: { slotExists, slotValid (shape+identity already confirmed), slotActivePlanRunId,
//      pointedRun: null | { exists, valid, identityOk, status } } -- pointedRun is only
//      read/supplied by the caller when slotActivePlanRunId is non-null.
function planRunSlotClaimDecision(p) {
  if (p.slotExists && !p.slotValid) return { result: 'integrityConflict', reason: 'slotMalformed' };
  if (!p.slotExists) return { result: 'claim' };
  if (p.slotActivePlanRunId === null) return { result: 'claim' };
  var pr = p.pointedRun;
  if (pr && pr.exists && pr.valid && pr.identityOk && pr.status === 'active') {
    return { result: 'alreadyRunning', runId: p.slotActivePlanRunId };
  }
  return { result: 'integrityConflict', reason: 'slotPointsToInvalidOrTerminalRun' };
}

// p: { slotExists, slotValid, slotActivePlanRunId, thisRunId }
function planRunSlotReleaseDecision(p) {
  if (!p.slotExists || !p.slotValid) return { result: 'integrityConflict', reason: 'slotMissingOrMalformed' };
  if (p.slotActivePlanRunId === p.thisRunId) return { result: 'release' };
  return { result: 'integrityConflict', reason: 'slotNamesAnotherRun' };
}

// End's historical-commit check (spec §12/§13's End outcome table).
// p: { runStatus, runEndedAtSet, slotDecisionResult ('release'|'integrityConflict', only
//      meaningful/consulted when runStatus==='active') }
function planRunClassifyEndRequest(p) {
  if (p.runStatus === 'ended') {
    return p.runEndedAtSet ? { outcome: 'alreadyCommitted' } : { outcome: 'integrityConflict', reason: 'endedWithoutEndedAt' };
  }
  if (p.runStatus === 'complete') {
    return { outcome: 'rejectedTerminalComplete' };
  }
  // runStatus === 'active' (the only remaining legal value once schema
  // validation has passed -- spec §12).
  if (p.slotDecisionResult === 'release') return { outcome: 'confirmedAbsent' };
  return { outcome: 'integrityConflict', reason: 'activeRunSlotMismatch' };
}

// -----------------------------------------------------------------------------
// SLICE 2 ADDITION -- Mark Occurrence In Progress. This transition is named
// by the ui-logger-integration-specification family (round1 §2.6, round8 §7)
// but that family is SPECIFICATION ONLY, never accepted, and never
// implemented it -- there is no existing `fsPlanRunMarkOccurrenceInProgress`
// or equivalent anywhere in this codebase prior to this slice (confirmed by
// direct search before writing any of this). This is new work, not a reuse
// of an existing contract, though it deliberately follows the identical
// read-validate-classify-transact discipline every other operation in this
// file already uses (Start/Finish/End), including full document/identity
// verification and active-slot corroboration before any write -- never a
// bare, unconditional status flip.
//
// Unlike Start/Finish/End, this operation has no operation-receipt document
// and no operationId -- it is a lightweight, idempotent status transition on
// a document that already exists (the occurrence), not a resource-creating
// operation that needs replay protection across a reused idempotency key.
// Idempotency here comes from the transition itself: calling this again on
// an occurrence already `inProgress` is a zero-write, honest no-op
// (`alreadyInProgress`), never a second write and never an error -- this is
// what makes "Resume" (opening an already-in-progress occurrence again)
// safe to call this function from, or to skip calling it entirely, with
// identical net effect.
//
// p: { runExists, occExists, runValid, occValid, runIdentityOk (doc's own
//      ownerUid+planRunId+planTemplateId+headRevisionId match the caller's
//      supplied values -- catches a stale-revision or wrong-Template
//      request), occIdentityOk (doc's own ownerUid+planRunId+occurrenceId
//      match), occurrenceRunMatch (the two documents agree with EACH OTHER,
//      not just each with the caller), runStatus, occurrenceInRemaining,
//      occurrenceStatus, slotExists, slotValid, slotIdentityOk,
//      slotActivePlanRunId, thisRunId }
//
// Slot corroboration is checked here for the same reason Start's own claim
// and Finish/End's own release are both checked against the SAME persisted
// slot document, never assumed from the write model alone: an occurrence
// belonging to a Run that is no longer the slot's own active claim (e.g. a
// prior End/Finish this caller's own screen has not yet learned about) must
// never be silently marked in progress.
function planRunClassifyMarkInProgressRequest(p) {
  if (!p.runExists || !p.occExists) {
    return { outcome: 'requiredDocumentMissing', reason: !p.runExists ? 'runMissing' : 'occurrenceMissing' };
  }
  if (!p.runValid) return { outcome: 'documentMalformed', reason: 'runMalformed' };
  if (!p.occValid) return { outcome: 'documentMalformed', reason: 'occurrenceMalformed' };
  if (!p.runIdentityOk) return { outcome: 'crossDocumentBindingMismatch', reason: 'runIdentity' };
  if (!p.occIdentityOk) return { outcome: 'crossDocumentBindingMismatch', reason: 'occurrenceIdentity' };
  if (!p.occurrenceRunMatch) return { outcome: 'crossDocumentBindingMismatch', reason: 'occurrenceRunMismatch' };
  if (p.runStatus !== 'active') return { outcome: 'integrityConflict', reason: 'runNotActive' };
  if (!p.occurrenceInRemaining) return { outcome: 'integrityConflict', reason: 'occurrenceNotInRemaining' };
  if (!p.slotExists || !p.slotValid) return { outcome: 'integrityConflict', reason: !p.slotExists ? 'slotMissing' : 'slotMalformed' };
  if (!p.slotIdentityOk) return { outcome: 'integrityConflict', reason: 'slotForeign' };
  if (p.slotActivePlanRunId !== p.thisRunId) return { outcome: 'integrityConflict', reason: 'slotMismatch' };
  if (p.occurrenceStatus === 'inProgress') return { outcome: 'alreadyInProgress' };
  if (p.occurrenceStatus !== 'pending') return { outcome: 'integrityConflict', reason: 'occurrenceNotPending' };
  return { outcome: 'eligible' };
}

// Minimal, exact-required-field input validator, mirroring the existing
// planRunValidateCheck*StatusInput family's own "identity fields only, not
// an exact-key check" spirit (Section 6C above): checks only the five
// identity fields fsPlanRunMarkOccurrenceInProgress actually reads before
// touching Firestore -- ownerUid, planRunId, planTemplateId, headRevisionId
// (the last two catch a stale-revision or wrong-Template request before any
// I/O), and occurrenceId.
function planRunValidateMarkInProgressInput(input) {
  if (!planRunIsPlainObject(input)) return { ok: false, reason: 'malformedInputShape' };
  var required = ['ownerUid', 'planRunId', 'planTemplateId', 'headRevisionId', 'occurrenceId'];
  for (var i = 0; i < required.length; i++) {
    if (!planRunIsId(input[required[i]])) return { ok: false, reason: 'malformedInputShape' };
  }
  return { ok: true };
}

// Pure remainingOccurrenceIds advancement (spec §5.1): removes exactly one
// ID by value (never by index), preserving relative order of the rest, and
// recomputes nextOccurrenceId. Returns null if occurrenceId is not actually
// present -- a precondition violation the caller must never let arise on a
// genuinely fresh, committing write.
function planRunRemoveFromRemaining(remaining, occurrenceId) {
  var idx = remaining.indexOf(occurrenceId);
  if (idx === -1) return null;
  var next = remaining.slice(0, idx).concat(remaining.slice(idx + 1));
  return { remainingOccurrenceIds: next, nextOccurrenceId: next.length ? next[0] : null };
}

// =============================================================================
// SECTION 8 -- prepared-package validators (Start/Finish/End) and safety-cap
// preflight (spec §6 step 8, §10's "Transaction size", §12, §13/§14 item 2,
// invariant 17). Numeric cap VALUES are declared in Section 9, immediately
// below, with the measurement method recorded in the implementation report
// (they are NOT guessed, and NOT copied from the unrelated Template-save
// COMMIT_SAFETY_CAPS precedent -- see firebase.js:427-433's own comment,
// which this specification's §13/§15 explicitly says is a STYLE precedent
// only, never a source of the actual numbers for this feature).
// =============================================================================
var PLAN_RUN_PROGRESSION_INITIAL_KEYS = Object.freeze(['planRuleId', 'planAssignmentId', 'ruleRevisionId', 'exerciseId', 'kind', 'amount', 'unit', 'initializationSource']);

var PLAN_RUN_START_PACKAGE_KEYS = Object.freeze(['operationId', 'ownerUid', 'planTemplateId', 'planRunId', 'headRevisionId', 'manifestId', 'graphHash', 'nameSnapshot', 'occurrences', 'progressionInitialValues']);
function planRunValidateStartPackage(pkg) {
  // PROGRESSION SERIES FOUNDATION: `progressionSeries` is an OPTIONAL
  // eleventh key, present only when at least one enabled Rule carries a
  // series link. A package without series keeps exactly its original
  // ten-key shape and validation.
  var hasSeriesKey = planRunIsPlainObject(pkg) && Object.prototype.hasOwnProperty.call(pkg, 'progressionSeries');
  // FIXED PERCENTAGE REFERENCES: `fixedReferences` is another OPTIONAL key,
  // present exactly when the Run's Sessions use an Estimated 1RM / 1RM load.
  var hasFixedRefKey = planRunIsPlainObject(pkg) && Object.prototype.hasOwnProperty.call(pkg, 'fixedReferences');
  var expectedPkgKeys = PLAN_RUN_START_PACKAGE_KEYS.concat(hasSeriesKey ? ['progressionSeries'] : []).concat(hasFixedRefKey ? ['fixedReferences'] : []);
  if (!planRunExactKeys(pkg, expectedPkgKeys)) return { ok: false, reason: 'malformedPackageShape' };
  var idFields = ['operationId', 'ownerUid', 'planTemplateId', 'planRunId', 'headRevisionId', 'manifestId', 'graphHash'];
  if (idFields.some(function (k) { return !planRunIsId(pkg[k]); })) return { ok: false, reason: 'malformedPackageShape' };
  if (typeof pkg.nameSnapshot !== 'string') return { ok: false, reason: 'malformedPackageShape' };
  if (!Array.isArray(pkg.occurrences) || pkg.occurrences.length === 0) return { ok: false, reason: 'noRunnableOccurrences' };
  var seenOccIds = {}, seenOrdinals = {}, allEnabledRuleIds = [];
  for (var i = 0; i < pkg.occurrences.length; i++) {
    var o = pkg.occurrences[i];
    if (!planRunExactKeys(o, ['occurrenceId', 'planMicrocycleId', 'planSessionId', 'microcycleOrdinal', 'sessionOrdinal', 'nameSnapshot', 'assignments'])) return { ok: false, reason: 'malformedOccurrenceShape' };
    if (!planRunIsId(o.occurrenceId) || !planRunIsId(o.planMicrocycleId) || !planRunIsId(o.planSessionId)) return { ok: false, reason: 'malformedOccurrenceShape' };
    if (!planRunIsInteger(o.microcycleOrdinal) || !planRunIsInteger(o.sessionOrdinal)) return { ok: false, reason: 'malformedOccurrenceShape' };
    if (!planRunIsPlainObject(o.nameSnapshot)) return { ok: false, reason: 'malformedOccurrenceShape' };
    if (!planRunAssignmentsRulesStructureValid(o.assignments) || o.assignments.length === 0) return { ok: false, reason: 'malformedOccurrenceShape' };
    if (Object.prototype.hasOwnProperty.call(seenOccIds, o.occurrenceId)) return { ok: false, reason: 'duplicateOccurrenceId' };
    seenOccIds[o.occurrenceId] = true;
    var ordKey = o.microcycleOrdinal + ':' + o.sessionOrdinal;
    if (Object.prototype.hasOwnProperty.call(seenOrdinals, ordKey)) return { ok: false, reason: 'duplicateOrdinalPair' };
    seenOrdinals[ordKey] = true;
    o.assignments.forEach(function (a) { a.rules.forEach(function (r) { if (r.enabled) allEnabledRuleIds.push(r.planRuleId); }); });
  }
  if (planRunArrayHasDuplicates(allEnabledRuleIds)) return { ok: false, reason: 'duplicateEnabledRuleAcrossOccurrences' };
  var seriesCheck = planRunValidateStartSeries(pkg, hasSeriesKey);
  if (!seriesCheck.ok) return seriesCheck;
  // FIXED PERCENTAGE REFERENCES: one confirmed value per (exercise, type) used.
  if (typeof fxValidateStartFixedReferences !== 'function') {
    if (hasFixedRefKey || pkg.occurrences.some(function (o) { return o.assignments.some(function (a) { return (a.orderedSets || []).some(function (os) { return os && os.prescribed && os.prescribed.loadType === 'percentE1RM'; }); }); })) return { ok: false, reason: 'fixedReferencesRequireFeatureBuild' };
  } else {
    var fxCheck = fxValidateStartFixedReferences(pkg, hasFixedRefKey);
    if (!fxCheck.ok) return fxCheck;
  }
  // Enabled Rules that belong to a series get their starting value once, per
  // series (pkg.progressionSeries); only the remaining Rules appear in
  // progressionInitialValues -- exactly as every Rule did before.
  allEnabledRuleIds = allEnabledRuleIds.filter(function (rid) { return !Object.prototype.hasOwnProperty.call(seriesCheck.seriesRuleIds, rid); });
  if (!Array.isArray(pkg.progressionInitialValues)) return { ok: false, reason: 'malformedProgressionInitialValues' };
  var providedRuleIds = {};
  for (var j = 0; j < pkg.progressionInitialValues.length; j++) {
    var v = pkg.progressionInitialValues[j];
    if (!planRunExactKeys(v, PLAN_RUN_PROGRESSION_INITIAL_KEYS)) return { ok: false, reason: 'malformedProgressionInitialValues' };
    if (!planRunIsId(v.planRuleId) || !planRunIsId(v.planAssignmentId) || !planRunIsId(v.ruleRevisionId) || !planRunIsId(v.exerciseId)) return { ok: false, reason: 'malformedProgressionInitialValues' };
    if (!PLAN_RUN_VALUE_KINDS.includes(v.kind)) return { ok: false, reason: 'malformedProgressionInitialValues' };
    // OPTIONAL PROGRESSION STARTING VALUES spec Round 2 SS1/SS2 (unchanged
    // through Round 6): every enabled Rule, of EITHER kind, may be left
    // blank at Start. The 1:1 count-match invariant immediately below is
    // UNCHANGED -- blank is a real, persisted, paired-null ENTRY, never an
    // omission the server has to guess about. No carve-out by `kind`: the
    // prior, Round-1-era restriction limiting this to `workingLoad` only
    // was explicitly overturned.
    var vBothNull = v.amount === null && v.unit === null;
    var vBothReal = typeof v.amount === 'number' && Number.isFinite(v.amount) && PLAN_RUN_VALUE_UNITS.includes(v.unit);
    if (!vBothNull && !vBothReal) return { ok: false, reason: 'malformedProgressionInitialValues' };
    // `initializationSource` for a paired-null entry must be the literal
    // 'deferred'; for a resolved entry it is 'manual'/'confirmedFromSuggestion'
    // as before -- never the other way around, so a blank entry can never be
    // mislabeled as if a value were actually supplied, and vice versa.
    var sourceOk = vBothNull ? v.initializationSource === 'deferred' : ['manual', 'confirmedFromSuggestion'].includes(v.initializationSource);
    if (!sourceOk) return { ok: false, reason: 'malformedProgressionInitialValues' };
    if (Object.prototype.hasOwnProperty.call(providedRuleIds, v.planRuleId)) return { ok: false, reason: 'duplicateProgressionInitialValue' };
    providedRuleIds[v.planRuleId] = true;
  }
  // Exactly one initial value per enabled Rule -- no fewer, no extras (spec
  // §6 step 5: "one progression-state record per enabled Rule").
  if (allEnabledRuleIds.length !== Object.keys(providedRuleIds).length) return { ok: false, reason: 'progressionInitialValuesDoNotMatchEnabledRules' };
  for (var k = 0; k < allEnabledRuleIds.length; k++) {
    if (!providedRuleIds[allEnabledRuleIds[k]]) return { ok: false, reason: 'progressionInitialValuesDoNotMatchEnabledRules' };
  }
  return { ok: true };
}

// PROGRESSION SERIES FOUNDATION -- Start-package series validation. Every
// enabled Session rule entry carrying `progressionSeriesId` must be a member
// of exactly the matching `progressionSeries` entry and vice versa; a series
// has at most one member per Session, one exercise identity, one value kind,
// and one starting value. Nothing is inferred: membership is exactly what the
// rule entries (snapshotted from PLAN) declare.
function planRunValidateStartSeries(pkg, hasSeriesKey) {
  var linkedByRuleId = {}; // planRuleId -> {occurrenceId, assignment, rule}
  var linkedCountByOcc = {};
  var anyLinked = false;
  for (var i = 0; i < pkg.occurrences.length; i++) {
    var o = pkg.occurrences[i];
    for (var a = 0; a < o.assignments.length; a++) {
      var asg = o.assignments[a];
      for (var r = 0; r < asg.rules.length; r++) {
        var rule = asg.rules[r];
        var sid = planRunRuleEntrySeriesId(rule);
        if (sid === null) continue;
        anyLinked = true;
        linkedByRuleId[rule.planRuleId] = { occurrenceId: o.occurrenceId, assignment: asg, rule: rule, seriesId: sid };
        linkedCountByOcc[o.occurrenceId] = (linkedCountByOcc[o.occurrenceId] || 0) + 1;
        if (linkedCountByOcc[o.occurrenceId] > PLAN_RUN_MAX_SERIES_MEMBERS_PER_OCCURRENCE) return { ok: false, reason: 'tooManySeriesMembersInOneSession' };
      }
    }
  }
  if (!anyLinked && !hasSeriesKey) return { ok: true, seriesRuleIds: {} };
  if (!planProgressionSeriesFeatureEnabled()) return { ok: false, reason: 'progressionSeriesRequiresFeatureBuild' };
  if (!anyLinked || !hasSeriesKey) return { ok: false, reason: 'progressionSeriesMembershipMismatch' };
  if (!Array.isArray(pkg.progressionSeries) || pkg.progressionSeries.length === 0) return { ok: false, reason: 'malformedProgressionSeries' };
  var seenSeries = {}, coveredRules = {};
  for (var s = 0; s < pkg.progressionSeries.length; s++) {
    var e = pkg.progressionSeries[s];
    if (!planRunExactKeys(e, PLAN_RUN_SERIES_START_ENTRY_KEYS)) return { ok: false, reason: 'malformedProgressionSeries' };
    if (!planRunIsId(e.seriesId) || !planRunIsId(e.exerciseId)) return { ok: false, reason: 'malformedProgressionSeries' };
    if (typeof e.seriesName !== 'string' || !e.seriesName || e.seriesName.length > PLAN_RUN_SERIES_NAME_MAX_LENGTH) return { ok: false, reason: 'malformedProgressionSeries' };
    if (!PLAN_RUN_VALUE_KINDS.includes(e.valueKind)) return { ok: false, reason: 'malformedProgressionSeries' };
    if (Object.prototype.hasOwnProperty.call(seenSeries, e.seriesId)) return { ok: false, reason: 'duplicateProgressionSeries' };
    seenSeries[e.seriesId] = true;
    var bothNull = e.amount === null && e.unit === null;
    var bothReal = typeof e.amount === 'number' && Number.isFinite(e.amount) && PLAN_RUN_VALUE_UNITS.includes(e.unit);
    if (!bothNull && !bothReal) return { ok: false, reason: 'malformedProgressionSeriesValue' };
    if (bothNull && !(e.initializationSource === 'deferred' && e.valueKind === 'workingLoad')) return { ok: false, reason: 'malformedProgressionSeriesValue' };
    if (bothReal && !['manual', 'confirmedFromSuggestion'].includes(e.initializationSource)) return { ok: false, reason: 'malformedProgressionSeriesValue' };
    if (!Array.isArray(e.members) || e.members.length === 0) return { ok: false, reason: 'malformedProgressionSeries' };
    var seenOcc = {};
    for (var m = 0; m < e.members.length; m++) {
      var mem = e.members[m];
      if (!planRunExactKeys(mem, PLAN_RUN_SERIES_START_MEMBER_KEYS)) return { ok: false, reason: 'malformedProgressionSeries' };
      var linked = Object.prototype.hasOwnProperty.call(linkedByRuleId, mem.planRuleId) ? linkedByRuleId[mem.planRuleId] : null;
      if (!linked || linked.seriesId !== e.seriesId || linked.occurrenceId !== mem.occurrenceId ||
          linked.assignment.planAssignmentId !== mem.planAssignmentId || linked.rule.ruleRevisionId !== mem.ruleRevisionId) {
        return { ok: false, reason: 'progressionSeriesMembershipMismatch' };
      }
      if (linked.assignment.exerciseId !== e.exerciseId) return { ok: false, reason: 'progressionSeriesExerciseMismatch' };
      if (planRunValueKindForAdjustment(linked.rule.adjustmentType) !== e.valueKind) return { ok: false, reason: 'progressionSeriesValueKindMismatch' };
      if (Object.prototype.hasOwnProperty.call(seenOcc, mem.occurrenceId)) return { ok: false, reason: 'progressionSeriesTwoMembersInOneSession' };
      seenOcc[mem.occurrenceId] = true;
      if (Object.prototype.hasOwnProperty.call(coveredRules, mem.planRuleId)) return { ok: false, reason: 'progressionSeriesMembershipMismatch' };
      coveredRules[mem.planRuleId] = true;
    }
  }
  var linkedIds = Object.keys(linkedByRuleId);
  for (var k = 0; k < linkedIds.length; k++) {
    if (!coveredRules[linkedIds[k]]) return { ok: false, reason: 'progressionSeriesMembershipMismatch' };
  }
  return { ok: true, seriesRuleIds: coveredRules };
}

// RECOMMENDED REPLACEMENTS: an optional seventh key, `runReplacements` -- the
// person's explicit, confirmed "Replace for this active Run" choices for this
// Session, applied ONLY if this Finish commits. Each entry names the series
// member Rule on this Session, the replacement exercise, and the fresh
// starting value the person typed (never copied or converted). Present only
// when non-empty, so every other Finish package (and its hash) is unchanged.
var PLAN_RUN_RUN_REPLACEMENT_KEYS = Object.freeze(['planRuleId', 'toExerciseId', 'amount', 'unit']);
function planRunRunReplacementsValid(list) {
  if (!Array.isArray(list) || list.length === 0) return false;
  var seen = {};
  for (var i = 0; i < list.length; i++) {
    var e = list[i];
    if (!planRunIsPlainObject(e) || !planRunExactKeys(e, PLAN_RUN_RUN_REPLACEMENT_KEYS)) return false;
    if (!planRunIsId(e.planRuleId) || !planRunIsId(e.toExerciseId)) return false;
    if (typeof e.amount !== 'number' || !Number.isFinite(e.amount) || e.amount < 0) return false;
    if (!PLAN_RUN_VALUE_UNITS.includes(e.unit)) return false;
    if (seen[e.planRuleId]) return false;
    seen[e.planRuleId] = true;
  }
  return true;
}
function planRunValidateFinishPackage(pkg) {
  var finishKeys = ['operationId', 'ownerUid', 'planRunId', 'occurrenceId', 'workoutId', 'workout'];
  var hasRepl = planRunIsPlainObject(pkg) && Object.prototype.hasOwnProperty.call(pkg, 'runReplacements');
  if (!planRunExactKeys(pkg, hasRepl ? finishKeys.concat(['runReplacements']) : finishKeys)) return { ok: false, reason: 'malformedPackageShape' };
  if (hasRepl && !planRunRunReplacementsValid(pkg.runReplacements)) return { ok: false, reason: 'malformedRunReplacements' };
  var idFields = ['operationId', 'ownerUid', 'planRunId', 'occurrenceId', 'workoutId'];
  if (idFields.some(function (k) { return !planRunIsId(pkg[k]); })) return { ok: false, reason: 'malformedPackageShape' };
  if (!planRunWorkoutDocValid(pkg.workout)) return { ok: false, reason: 'malformedWorkoutShape' };
  if (pkg.workout.id !== pkg.workoutId || pkg.workout.ownerUid !== pkg.ownerUid || pkg.workout.planRunId !== pkg.planRunId || pkg.workout.planOccurrenceId !== pkg.occurrenceId) {
    return { ok: false, reason: 'workoutIdentityDisagreesWithRequest' };
  }
  return { ok: true };
}

function planRunValidateEndPackage(pkg) {
  if (!planRunExactKeys(pkg, ['operationId', 'ownerUid', 'planRunId'])) return { ok: false, reason: 'malformedPackageShape' };
  if (!planRunIsId(pkg.operationId) || !planRunIsId(pkg.ownerUid) || !planRunIsId(pkg.planRunId)) return { ok: false, reason: 'malformedPackageShape' };
  return { ok: true };
}

// =============================================================================
// OPTIONAL PROGRESSION STARTING VALUES -- explicit training-max
// establishment (spec Round 2 SS5, corrected Round 3 SS5/Round 4 SS6).
// =============================================================================
// CORRECTION (this implementation round, pre-wiring self-check): every
// other package validator in this file (planRunValidateEndPackage,
// planRunValidateBeginEndPackage, planRunValidateCancelEndPackage) includes
// `ownerUid` as part of its own exact-key package shape, matching every
// fsPlanRun<Verb> caller's own `if (pkg.ownerUid !== deps.currentUid())`
// pattern -- which assumes `pkg.ownerUid` is itself a real, validated field
// of the package, not an extra key the exact-keys check would otherwise
// reject. The first-drafted version of this key list omitted `ownerUid`,
// which would have made every real call site's package shape fail this
// validator's own exact-keys check. Corrected here, before any firebase-
// plan-run.js wiring is written against it.
var PLAN_RUN_TRAINING_MAX_ESTABLISH_KEYS = Object.freeze(['operationId', 'ownerUid', 'planRunId', 'planRuleId', 'planAssignmentId', 'ruleRevisionId', 'exerciseId', 'kind', 'amount', 'unit']);

// `kind` must be the literal 'trainingMax' -- a package claiming to
// establish a workingLoad Rule through this operation is rejected here,
// before any precondition inside the transaction is ever reached (spec
// SS5.2: "This operation never touches a working-load Rule, by
// construction, not by convention").
function planRunValidateTrainingMaxEstablishPackage(pkg) {
  if (!planRunExactKeys(pkg, PLAN_RUN_TRAINING_MAX_ESTABLISH_KEYS)) return { ok: false, reason: 'malformedPackageShape' };
  var idFields = ['operationId', 'ownerUid', 'planRunId', 'planRuleId', 'planAssignmentId', 'ruleRevisionId', 'exerciseId'];
  for (var i = 0; i < idFields.length; i++) if (!planRunIsId(pkg[idFields[i]])) return { ok: false, reason: 'malformedPackageShape' };
  if (pkg.kind !== 'trainingMax') return { ok: false, reason: 'wrongKind' };
  if (typeof pkg.amount !== 'number' || !Number.isFinite(pkg.amount)) return { ok: false, reason: 'malformedAmount' };
  if (!PLAN_RUN_VALUE_UNITS.includes(pkg.unit)) return { ok: false, reason: 'malformedUnit' };
  return { ok: true };
}

// Minimal, exact-required-field input validator for the read-only status
// check, mirroring planRunValidateCheckEndStatusInput's own "identity fields
// only" spirit (Section 6C above) -- spec Round 2 SS5.8.
function planRunValidateCheckTrainingMaxEstablishStatusInput(input) {
  if (!planRunIsPlainObject(input)) return { ok: false, reason: 'malformedInputShape' };
  if (!planRunIsId(input.operationId) || !planRunIsId(input.ownerUid) || !planRunIsId(input.planRunId) || !planRunIsId(input.planRuleId)) {
    return { ok: false, reason: 'malformedInputShape' };
  }
  return { ok: true };
}

// Preconditions + retry classification, spec Round 2 SS5.5/SS5.7, corrected
// Round 3 SS5.5/SS5.7 (the Run-status/new-vs-retry split), Round 4 SS6.1
// (the schema-version-2-only precondition), and Round 7 (ended-Run
// correction, see the runStatus branch below) -- a new genuine attempt is
// permitted while the Run is 'active' OR 'ended'. A pure decision function over
// already-read flags, mirroring every other Classify* function's own shape
// in this file. The caller is responsible for the operationId/receipt
// corroboration step itself (via the EXISTING, reused
// `planRunClassifyOperationReceiptGuard` -- spec SS5.1's own explicit
// instruction to reuse Start/End's single-subject receipt pattern, not a
// new one -- passed in here as `receiptGuardResult`, with the subject
// comparison keyed on the COMBINED planRunId+planRuleId pair, since this
// operation's real subject is one Rule within one Run, not the whole Run).
// `p`:
//   { stateExists, stateValid, stateIdentityOk,
//     stateSchemaVersion, stateKindIsTrainingMax, stateStatus,
//     stateCurrentlyUnresolved, resolvedAmount, resolvedUnit,
//     requestedAmount, requestedUnit,
//     receiptGuardResult: result of planRunClassifyOperationReceiptGuard,
//     runStatus (only meaningful/read when the guard result is 'absent') }
function planRunClassifyTrainingMaxEstablishRequest(p) {
  if (!p.stateExists) return { outcome: 'requiredDocumentMissing', reason: 'stateMissing' };
  if (!p.stateValid || !p.stateIdentityOk) return { outcome: 'documentMalformed', reason: !p.stateValid ? 'stateMalformed' : 'stateForeign' };
  if (p.stateSchemaVersion !== 2) return { outcome: 'rejected', reason: 'legacySchemaNotEligible' };
  if (!p.stateKindIsTrainingMax) return { outcome: 'rejected', reason: 'wrongKind' };
  if (p.stateStatus === 'needsManualReview') return { outcome: 'rejected', reason: 'ruleNeedsManualReview' };

  var guard = p.receiptGuardResult;
  if (guard.result === 'integrityConflict') return { outcome: 'integrityConflict', reason: guard.reason };
  if (guard.result === 'recognizedMatchingPackage') return { outcome: 'alreadyEstablished', reason: null };
  if (guard.result === 'recognizedIdentityOnly') return { outcome: 'recognizedIdentityOnly', reason: null };
  // guard.result === 'absent' -- no receipt exists yet for this operationId.
  // Either a genuinely new attempt, or this exact state was already
  // resolved by a DIFFERENT operationId (spec Round 2 SS5.7's two new
  // rows).
  if (!p.stateCurrentlyUnresolved) {
    if (p.resolvedAmount === p.requestedAmount && p.resolvedUnit === p.requestedUnit) {
      return { outcome: 'alreadyEstablishedMatchingValue', reason: null };
    }
    return { outcome: 'rejected', reason: 'alreadyEstablishedDifferingValue' };
  }
  // Still unresolved, no receipt yet for this operationId -- a genuine new
  // attempt. This is the ONLY branch that ever consults runStatus.
  //
  // ROUND 7 CORRECTION (ended-Run training-max establishment): Round 3 SS5.5
  // originally locked initiation to an active Run only, producing an honest
  // but PERMANENT dead end for a Rule left unresolved on a Run that later
  // ends -- directly contradicting this feature's own accepted design.
  // Round 7 widened this branch to accept 'active' and 'ended'.
  //
  // ROUND 8 CORRECTION (naturally-completed-Run training-max establishment,
  // independent-review finding): Round 7's own two-status allow-list left
  // the identical defect shape intact for the ORDINARY completion path --
  // `PLAN_RUN_STATUSES` has three recognized values
  // (`['active', 'complete', 'ended']`), and Round 7 never named 'complete'
  // (the status Finish itself writes, firebase-plan-run.js, when the last
  // occurrence finishes naturally -- see `runBecomesComplete`), so a Rule
  // left unresolved on a Run that completes normally -- never ended early --
  // was still rejected forever with 'runNoLongerActive'. The accepted
  // product requirement (restated by this round's own controlling
  // instruction) is that an unresolved training max remains manually
  // resolvable regardless of which of the three canonical terminal/non-
  // terminal states the verified owning Run is actually in: active,
  // complete, or ended. This correction widens the SAME one branch a third
  // time to accept all three recognized PLAN_RUN_STATUSES values. Any value
  // OUTSIDE that recognized vocabulary still falls through to the identical
  // 'rejected'/'runNoLongerActive' outcome as before -- but that remaining
  // fallthrough is now PURELY DEFENSIVE: every real caller
  // (`fsPlanRunEstablishTrainingMax`, firebase-plan-run.js) already runs the
  // real Run document through `planRunDocValid` -- itself unchanged, still
  // requiring `PLAN_RUN_STATUSES.includes(v.status)` -- before this function
  // is ever invoked, and a malformed/unrecognized status is rejected there
  // instead, as `documentMalformed`/`runMalformed`, without this function
  // ever seeing it. Because this function's own allow-list now covers every
  // value `planRunDocValid` can ever let through, the
  // 'rejected'/'runNoLongerActive' outcome can no longer be produced by ANY
  // genuine new attempt through the real call path -- it exists here only as
  // a defensive fallthrough for a value outside the recognized vocabulary,
  // reachable only by calling this pure function directly (as this file's
  // own unit tests still do, deliberately, to prove the fallthrough itself
  // behaves safely).
  //
  // 'complete' is a genuinely TERMINAL status in the real lifecycle --
  // `planRunClassifyEndRequest` (this file, above) explicitly rejects ending
  // an already-complete Run with `rejectedTerminalComplete`, so no
  // complete->ended transition is invented or assumed anywhere by this
  // correction; the real code already forecloses it. Training-max
  // establishment itself never reads or writes the Run document at all (it
  // only ever READS the Run document's own `status` field, passed in as
  // `runStatus`, to decide eligibility) -- it cannot create, race, or
  // interact with that Finish-owned complete-transition write in any way.
  // No other branch in this function, no other function in this file, and
  // neither candidate Firestore-rules copy reads or depends on runStatus at
  // all (confirmed by direct trace both rounds, see the Round 7 and Round 8
  // correction reports) -- this one line, now naming all three canonical
  // statuses, remains the complete, narrowest possible fix.
  if (p.runStatus !== 'active' && p.runStatus !== 'complete' && p.runStatus !== 'ended') return { outcome: 'rejected', reason: 'runNoLongerActive' };
  return { outcome: 'proceed', reason: null };
}

// Pure working-load evidence selection, spec Round 3 SS4.1/SS4.3 (the
// deterministic rule replacing Round 1's fictional gateway-weight rule;
// Round 2 SS4.4's option B, maximum qualifying weight, locked Round 3 SS1).
// `workout` is an already-validated `planRunWorkoutDocValid` document;
// `assignment` is the enabled Rule's own occurrence-snapshot assignment
// object (`planAssignmentId` is the only field this function reads from
// it). Returns `{ qualifies: true, amount }` or `{ qualifies: false }` --
// never throws.
// SUPPLEMENTAL-SET CORRECTION (owner-directed decision, not inferred -- see
// the correction report): unlike planRunOccurrenceEligibleForCompletion and
// planRunBuildProgressionTriple (both of which are already, and remain,
// naturally scoped to prescribed planSetId lookups with zero change here),
// this function previously scanned EVERY completed, weighted Set in the
// matching exercise with no identity check at all -- harmless before this
// correction, since no other kind of Set could ever exist. A supplemental
// Set must never silently influence this automatically-established,
// permanent progression value, even if it happens to carry the heaviest
// completed weight that session -- so it is now explicitly excluded here,
// the one place this codebase's existing "never let un-prescribed evidence
// influence an automatic outcome" principle had not yet been applied,
// because the opportunity for it to matter did not exist until now.
//
// WORKOUT-FLEXIBILITY CORRECTION ROUND 3 (independent review Finding,
// Round 2 review): the original spec's "zero or two-or-more matching
// `exercises[]` entries both mean 'not qualifying', exactly alike" rule
// (spec SS4.3 step 2) was written before the origin/split lifecycle
// existed, when a workout could only ever contain AT MOST one exercise row
// per Assignment -- "two-or-more" could then only mean a genuinely
// malformed or ambiguous document, never a legitimate state. The
// workout-flexibility correction's own split-at-change mechanism now
// legitimately produces exactly this shape on an ordinary, honest
// lifecycle: perform part of prescribed A, substitute the remainder to B
// (truthful split: original A row keeps its performed sets, a new
// 'substituted' B row carries the remainder), then change the still-
// unperformed B row back to A before ever touching it -- which correctly
// restores it to `origin:'prescribed'` (see Finding 1's own fix, this same
// file via app-core.js) rather than leaving it mislabeled. The result is
// TWO truthful `origin:'prescribed'` rows for the same Assignment, one
// holding the already-completed work and one holding the still-unperformed
// remainder -- a state `planRunWorkoutContextMatchesOccurrence`'s own
// cross-row `claimedSetIds` guard already confirms is non-colliding and
// valid (it is the ordinary, expected shape of a truthful restoration, not
// a validation failure). Treating "more than one matching row" as
// automatically disqualifying, unchanged, silently suppressed automatic
// working-load establishment on this exact ordinary partial-work-then-
// restore lifecycle even though genuine completed prescribed evidence was
// right there in one of the two rows. This function now aggregates
// qualifying evidence across EVERY prescribed-origin row for this
// Assignment instead of requiring there be exactly one. This is evidence
// AGGREGATION only -- it never merges, renumbers, or rewrites the
// underlying rows themselves (those stay exactly as
// confirmChangeExercise/Finish-build produced them), and it adds no new
// provenance mechanism: cross-row duplicate real `planSetId` claims remain
// exactly as rejected as before, solely by
// planRunWorkoutContextMatchesOccurrence, which this function continues to
// assume has already run (it is only ever called on an already-validated
// `planRunWorkoutDocValid` document, unchanged). A 'substituted' row
// sharing this Assignment's planAssignmentId (provenance only) is excluded
// exactly as before -- a swap never auto-counts; only genuinely
// 'prescribed'-origin evidence is ever aggregated here. Zero matching rows
// still correctly yields "not qualifying" (there is no code path that
// produces qualifying weights with no prescribed-origin row to hold them).
function planRunSelectQualifyingWorkingLoadWeight(workout, assignment) {
  var matches = workout.exercises.filter(function (ex) { return ex.planAssignmentId === assignment.planAssignmentId && planRunWorkoutExerciseIsPrescribedOrigin(ex); });
  var qualifyingWeights = [];
  matches.forEach(function (ex) {
    ex.sets.forEach(function (st) {
      if (!planRunWorkoutSetIsSupplemental(st) && st.completed === true && typeof st.weight === 'number' && Number.isFinite(st.weight)) {
        qualifyingWeights.push(st.weight);
      }
    });
  });
  if (qualifyingWeights.length === 0) return { qualifies: false };
  return { qualifies: true, amount: Math.max.apply(null, qualifyingWeights) };
}

// ROUND 13 IMPLEMENTATION ADDITION -- Begin's own package
// (program-run-authoritative-end-recovery-specification-round12.md SS6.1,
// carried from Round 1/2). Identical minimal shape to End's own package --
// Begin's own precondition set never checks anything beyond these three
// identity fields (SS6.1's own explicit "what Begin does not re-validate,
// and why not"). Kept as its own named function, per this codebase's
// established one-validator-per-operation convention, even though the
// shape is byte-for-byte identical to planRunValidateEndPackage.
function planRunValidateBeginEndPackage(pkg) {
  if (!planRunExactKeys(pkg, ['ownerUid', 'planRunId', 'operationId'])) return { ok: false, reason: 'malformedPackageShape' };
  if (!planRunIsId(pkg.ownerUid) || !planRunIsId(pkg.planRunId) || !planRunIsId(pkg.operationId)) return { ok: false, reason: 'malformedPackageShape' };
  return { ok: true };
}

// ROUND 13 IMPLEMENTATION ADDITION -- Cancel's own package (spec SS6.5,
// named precisely in Round 2 SS6.5: "identical in shape to End's own
// minimal package"). Cancel's own `operationId` is never a fresh id it
// mints for itself -- it is the PENDING END's own operationId (SS6.5(1)) --
// so this validator checks only shape, exactly like End's own.
function planRunValidateCancelEndPackage(pkg) {
  if (!planRunExactKeys(pkg, ['operationId', 'ownerUid', 'planRunId'])) return { ok: false, reason: 'malformedPackageShape' };
  if (!planRunIsId(pkg.operationId) || !planRunIsId(pkg.ownerUid) || !planRunIsId(pkg.planRunId)) return { ok: false, reason: 'malformedPackageShape' };
  return { ok: true };
}

// ROUND 13 IMPLEMENTATION ADDITION -- Abandon-Occurrence's own package
// (spec SS6.5b, fully specified since Round 3). `operationId` here is NOT
// a fresh id Abandon generates for itself -- it is the currently-pending
// End's own operationId, required so this action is scoped to "unblocking
// one specific, named, currently-pending End attempt" (the narrowest safe
// scope), never a general-purpose "revert any session" tool.
function planRunValidateAbandonOccurrencePackage(pkg) {
  if (!planRunExactKeys(pkg, ['ownerUid', 'planRunId', 'occurrenceId', 'operationId'])) return { ok: false, reason: 'malformedPackageShape' };
  if (!planRunIsId(pkg.ownerUid) || !planRunIsId(pkg.planRunId) || !planRunIsId(pkg.occurrenceId) || !planRunIsId(pkg.operationId)) return { ok: false, reason: 'malformedPackageShape' };
  return { ok: true };
}

// =============================================================================
// SECTION 9 -- the declared, safety-margined caps (spec §13/§14 item 2,
// invariant 17) and the pure, zero-Firestore-write preflight checks built on
// them (spec §6 step 8, §10, §12). SEE THE IMPLEMENTATION REPORT for the
// exact measurement method and real measured numbers this round's
// measurement pass produced -- these are not asserted, and not copied from
// the unrelated Template-save COMMIT_SAFETY_CAPS precedent (firebase.js's
// own comment at line 419-426 is explicit that its style, not its numbers,
// is what carries over).
// =============================================================================
var PLAN_RUN_SAFETY_CAPS = Object.freeze({
  maxOccurrencesPerRun: 400,
  maxAssignmentsPerOccurrence: 40,
  maxOrderedSetsPerAssignment: 40,
  maxEnabledRulesPerOccurrence: 40,
  // PROGRESSION SERIES FOUNDATION -- see PLAN_RUN_MAX_SERIES_MEMBERS_PER_OCCURRENCE.
  maxSeriesMembersPerOccurrence: PLAN_RUN_MAX_SERIES_MEMBERS_PER_OCCURRENCE,
  // maxStartTransactionWrites: Cloud Firestore hard-caps every transaction
  // (like every batch write) at 500 total document writes -- a platform
  // ceiling, not a tunable choice. The measurement pass's own formula
  // (writes = 3 + N + N*R) confirmed the worst still-useful case
  // (N=400 occurrences, R=0 enabled Rules each) needs exactly 403 writes,
  // leaving headroom for up to ~97 total enabled Rules spread across the
  // whole Run before this cap, not Firestore's own hard limit, is what
  // rejects a package. The previous value here (900) exceeded Firestore's
  // real limit, which would have let preflight approve a package Firestore
  // itself would then refuse at commit time -- a false negative this
  // correction closes.
  maxStartTransactionWrites: 500,
  // ROUND 2 CORRECTION (section 1): this was declared as `3` and never
  // actually enforced anywhere (planRunPreflightStart checked writes/bytes
  // only). Round 2 also adds one further FIXED read to Start's own
  // transaction (the operation-receipt read, section 2's reuse guard) --
  // Start's real worst-case read count is now
  // receipt(1) + Run(1) + slot(1) + conditional pointedRun(1) = 4, which is
  // what this is corrected to, and what planRunPreflightStart now actually
  // checks (below).
  // R1 (PLAN-SAVE spec revision 4, 5.4): Start also reads the program head
  // inside its transaction (+1), and when the person deliberately starts the
  // version they have open after another device saved, the pinned template
  // revision and its gateway (+2): 4 + 1 + 2 = 7 in the worst case.
  maxStartTransactionReads: 7,
  maxFinishTransactionWrites: 90,
  maxFinishTransactionReads: 130,
  maxEndTransactionWrites: 420,
  // ROUND 2 CORRECTION (section 1): the prior round declared this as `2`
  // (fixed Run+slot reads only) and never actually enforced it anywhere --
  // planRunPreflightEnd checked writes only, not reads. End's real read
  // count is `3 + remainingOccurrenceCount` (receipt + Run + slot + one
  // read per still-unfinished occurrence -- the receipt read is itself
  // this same round's own section-2 addition to End's transaction, see
  // endReadAndClassify's comment in firebase-plan-run.js; an EARLIER pass
  // of this correction mistakenly left this formula at its pre-receipt-read
  // value of `2 + remaining`, which this fix corrects). Confirmed by
  // plan-run-safety-budget-measurement.js's own literal output, e.g.
  // "remaining=50: reads=53/53". At the declared maxOccurrencesPerRun cap
  // (400), End's worst-case read count is 3+400=403 -- this is what the cap
  // is corrected to, and planRunPreflightEnd/planRunCheckEndBudget (below)
  // now actually check it.
  maxEndTransactionReads: 403,
  maxEstimatedRequestBytes: 6 * 1024 * 1024,
  maxOccurrenceDocumentBytes: 768 * 1024,
  maxRunDocumentBytes: 256 * 1024,
  maxWorkoutDocumentBytes: 256 * 1024,
  // ROUND 3 CORRECTION (finding 3) -- two further per-collection final-
  // document caps this round adds real enforcement for (see Section 9B
  // below). Every field in `planProgramRunProgressionState` (§5.3) and
  // `planProgramRunApplications` (§5.4) is a fixed-cardinality
  // id/enum/number/timestamp with no free-text field at all, so a genuine
  // document in either collection is bounded to at most a few hundred
  // bytes by construction -- these caps are deliberately generous relative
  // to that real worst case (a wide safety margin, not a tight fit),
  // consistent with this file's existing caps' own stated margin philosophy.
  // `maxGenericDocumentBytes` is the same generous backstop applied to the
  // remaining, structurally small collections this round's aggregate check
  // also covers (`planProgramRunActiveSlot`, `planProgramRunOperations`) --
  // an operation receipt's `resultRefs.appliedRuleIds`/
  // `needsManualReviewRuleIds` arrays are the only even moderately variable
  // field here (up to `maxEnabledRulesPerOccurrence` id strings each, at
  // most 200 bytes per id per `planRunIsId`), comfortably inside this cap.
  maxProgressionStateDocumentBytes: 16 * 1024,
  maxGenericDocumentBytes: 64 * 1024,
  // PROGRESSION SERIES FOUNDATION: a series-state document holds its full
  // membership (at most one member per Session, at most 400 Sessions per
  // Run). With the app's own ids this is ~450 bytes per member (~180 KiB at
  // 400 members; measured by the emulator suite's 400-member case), so
  // 256 KiB -- the same cap as a Run document, far under Firestore's 1 MiB
  // document limit -- never limits a valid Run.
  // RECOMMENDED REPLACEMENTS: a durable Run-level replacement appends one
  // history entry (~0.5 KB) per replacement, at most one per member Session.
  // Measured (probes/measure-series-history-size.js): a 400-member series
  // replaced at EVERY Session is ~394 KB (~473 KB with the 1.2 margin), so the
  // cap is raised to 768 KiB (the Session-document cap) -- still under
  // Firestore's 1 MiB -- so it never limits how often a series is replaced.
  maxSeriesStateDocumentBytes: 768 * 1024,
  // OPTIONAL PROGRESSION STARTING VALUES spec Round 2 SS5.9 (unchanged
  // through Round 6): the explicit training-max establishment operation's
  // own budget -- up to 3 reads (progressionState, this operation's own
  // receipt, the Run document -- the last one only for a genuine new
  // attempt, spec Round 3 SS5.3), exactly 2 writes (progressionState
  // update, receipt create -- no third write, since Round 4 SS6.2 removed
  // the pending-discovery-collection delete this operation would otherwise
  // have needed). Both caps carry headroom above actual usage, matching
  // this file's own established margin philosophy for every other
  // operation's caps.
  maxTrainingMaxEstablishTransactionReads: 4,
  maxTrainingMaxEstablishTransactionWrites: 2
});

// R1: the Start freshness context. Kept in memory with the pending Start; it is
// NEVER persisted on the Run (the published Run rule allows only its fixed
// field list) and is not part of the package hash.
//   mode 'current': the program head must still be the validated version.
//   mode 'pinned':  the person chose to start the version they have open.
var PLAN_RUN_START_CONTEXT_KEYS = Object.freeze(['headGatewayId', 'headOperationId', 'headSequence', 'mode']);
function planRunStartContextValid(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
  var k = Object.keys(c).sort();
  if (k.join(',') !== PLAN_RUN_START_CONTEXT_KEYS.join(',')) return false;
  return (c.mode === 'current' || c.mode === 'pinned') && typeof c.headOperationId === 'string' && !!c.headOperationId &&
    typeof c.headGatewayId === 'string' && !!c.headGatewayId && Number.isInteger(c.headSequence) && c.headSequence >= 1;
}
function planRunStartFreshnessReadCount(c) { return !c ? 0 : (c.mode === 'pinned' ? 3 : 1); }

function planRunPreflightStart(pkg, startContext) {
  var reasons = [];
  var v = planRunValidateStartPackage(pkg);
  if (!v.ok) return { ok: false, reasons: [v.reason] };
  var occCount = pkg.occurrences.length;
  if (occCount > PLAN_RUN_SAFETY_CAPS.maxOccurrencesPerRun) reasons.push('tooManyOccurrences');
  var maxAssignmentsSeen = 0, maxSetsSeen = 0, enabledRuleCount = 0;
  var occurrenceBytesTotal = 0;
  pkg.occurrences.forEach(function (o) {
    maxAssignmentsSeen = Math.max(maxAssignmentsSeen, o.assignments.length);
    o.assignments.forEach(function (a) {
      maxSetsSeen = Math.max(maxSetsSeen, a.orderedSets.length);
      enabledRuleCount += a.rules.filter(function (r) { return r.enabled; }).length;
    });
    var b = planRunEstimateDocBytes(o);
    occurrenceBytesTotal += b;
    if (b > PLAN_RUN_SAFETY_CAPS.maxOccurrenceDocumentBytes) reasons.push('occurrenceDocumentTooLarge');
  });
  if (maxAssignmentsSeen > PLAN_RUN_SAFETY_CAPS.maxAssignmentsPerOccurrence) reasons.push('tooManyAssignmentsInOneOccurrence');
  if (maxSetsSeen > PLAN_RUN_SAFETY_CAPS.maxOrderedSetsPerAssignment) reasons.push('tooManySetsInOneAssignment');
  if (enabledRuleCount > PLAN_RUN_SAFETY_CAPS.maxEnabledRulesPerOccurrence * occCount) reasons.push('tooManyEnabledRules');
  // PROGRESSION SERIES FOUNDATION: a series-linked Rule gets no per-Rule
  // progression-state document; each series gets exactly one series-state
  // document instead.
  var seriesList = Array.isArray(pkg.progressionSeries) ? pkg.progressionSeries : [];
  var seriesMemberCount = seriesList.reduce(function (n, e) { return n + e.members.length; }, 0);
  var estimatedWrites = 3 + occCount + (enabledRuleCount - seriesMemberCount) + seriesList.length + (Array.isArray(pkg.fixedReferences) ? pkg.fixedReferences.length : 0) + ((Array.isArray(pkg.fixedReferences) && typeof fxRefsUsedByAssignments === 'function') ? pkg.occurrences.filter(function (o) { return fxRefsUsedByAssignments(o.assignments).length > 0; }).length : 0); // fixed references + one requirement per Session using them; Run + slot(claim) + receipt, one per occurrence, one per non-series enabled Rule, one per series
  if (estimatedWrites > PLAN_RUN_SAFETY_CAPS.maxStartTransactionWrites) reasons.push('tooManyWrites');
  var estimatedBytes = occurrenceBytesTotal + planRunEstimateDocBytes({ pkg: pkg });
  if (estimatedBytes > PLAN_RUN_SAFETY_CAPS.maxEstimatedRequestBytes) reasons.push('estimatedRequestTooLarge');
  // ROUND 2 CORRECTION (section 1): Start's own read count is a small FIXED
  // number (receipt + Run + slot + conditional pointedRun), never dependent
  // on package size -- this check is always trivially satisfied by
  // construction today, but is included anyway so a future change to
  // Start's own read pattern cannot silently exceed the declared cap
  // unnoticed.
  var estimatedReads = 4 + planRunStartFreshnessReadCount(startContext);
  if (startContext !== undefined && !planRunStartContextValid(startContext)) reasons.push('malformedStartContext');
  if (estimatedReads > PLAN_RUN_SAFETY_CAPS.maxStartTransactionReads) reasons.push('tooManyReads');
  return { ok: reasons.length === 0, reasons: reasons, estimatedReads: estimatedReads, estimatedWrites: estimatedWrites, estimatedBytes: estimatedBytes, enabledRuleCount: enabledRuleCount };
}

// ROUND 2 CORRECTION (section 1): the pure read/write-count math is now
// factored out of planRunPreflightFinish/planRunPreflightEnd into these two
// standalone estimator/checker pairs, so the SAME formulas can be re-run
// inside the real transaction (firebase-plan-run.js) against the ACTUAL,
// freshly-read enabled-Rule count / remaining-occurrence count -- never a
// caller-supplied count taken on faith. planRunPreflightFinish/End
// (below) are kept as the pre-existing, request-time ADVISORY entry points
// (their own `expectedRuleCount`/`remainingOccurrenceCount` parameters
// remain exactly what they were: a caller's own best-effort, non-binding
// estimate, useful for a client to short-circuit before even building a
// request) -- they are no longer the only place this math is enforced.
function planRunEstimateFinishBudget(enabledRuleCount) {
  // See planRunPreflightFinish's own comment for what each term counts.
  var estimatedReads = 3 + (2 * enabledRuleCount) + 1 + enabledRuleCount + 1;
  var estimatedWrites = 4 + 1 + (2 * enabledRuleCount);
  return { estimatedReads: estimatedReads, estimatedWrites: estimatedWrites };
}
function planRunCheckFinishBudget(enabledRuleCount, workoutBytes) {
  var reasons = [];
  if (typeof workoutBytes === 'number' && workoutBytes > PLAN_RUN_SAFETY_CAPS.maxWorkoutDocumentBytes) reasons.push('workoutDocumentTooLarge');
  if (enabledRuleCount > PLAN_RUN_SAFETY_CAPS.maxEnabledRulesPerOccurrence) reasons.push('tooManyEnabledRules');
  var budget = planRunEstimateFinishBudget(enabledRuleCount);
  if (budget.estimatedReads > PLAN_RUN_SAFETY_CAPS.maxFinishTransactionReads) reasons.push('tooManyReads');
  if (budget.estimatedWrites > PLAN_RUN_SAFETY_CAPS.maxFinishTransactionWrites) reasons.push('tooManyWrites');
  return { ok: reasons.length === 0, reasons: reasons, estimatedReads: budget.estimatedReads, estimatedWrites: budget.estimatedWrites };
}
function planRunEstimateEndBudget(remainingOccurrenceCount) {
  // ROUND 2 CORRECTION (section 1): estimatedReads corrected from
  // `2 + remainingOccurrenceCount` to `3 + remainingOccurrenceCount` --
  // receipt + Run + slot (all three fixed, unconditional reads in
  // endReadAndClassify) + one read per still-unfinished occurrence. See
  // PLAN_RUN_SAFETY_CAPS.maxEndTransactionReads's own comment for the full
  // history of this fix.
  return { estimatedReads: 3 + remainingOccurrenceCount, estimatedWrites: 3 + remainingOccurrenceCount };
}
function planRunCheckEndBudget(remainingOccurrenceCount) {
  var reasons = [];
  if (remainingOccurrenceCount > PLAN_RUN_SAFETY_CAPS.maxOccurrencesPerRun) reasons.push('tooManyRemainingOccurrences');
  var budget = planRunEstimateEndBudget(remainingOccurrenceCount);
  if (budget.estimatedReads > PLAN_RUN_SAFETY_CAPS.maxEndTransactionReads) reasons.push('tooManyReads');
  if (budget.estimatedWrites > PLAN_RUN_SAFETY_CAPS.maxEndTransactionWrites) reasons.push('tooManyWrites');
  return { ok: reasons.length === 0, reasons: reasons, estimatedReads: budget.estimatedReads, estimatedWrites: budget.estimatedWrites };
}

// expectedRuleCount is known to the client before Finish is even attempted
// (it is the same occurrence document the logger opened against). This
// remains an ADVISORY, request-time check only -- see this section's own
// header comment; the real, non-bypassable enforcement against the
// ACTUAL, freshly-read enabled-Rule count now lives in
// firebase-plan-run.js's finishReadAndClassify, via planRunCheckFinishBudget
// above.
function planRunPreflightFinish(pkg, expectedRuleCount) {
  var v = planRunValidateFinishPackage(pkg);
  if (!v.ok) return { ok: false, reasons: [v.reason] };
  var workoutBytes = planRunEstimateDocBytes(pkg.workout);
  var check = planRunCheckFinishBudget(expectedRuleCount, workoutBytes);
  return { ok: check.ok, reasons: check.reasons, estimatedReads: check.estimatedReads, estimatedWrites: check.estimatedWrites, estimatedBytes: workoutBytes };
}

// remainingOccurrenceCount is likewise an ADVISORY, request-time estimate
// only -- the real enforcement against the Run document's OWN, freshly-read
// remainingOccurrenceIds.length now lives in firebase-plan-run.js's
// endReadAndClassify, via planRunCheckEndBudget above.
function planRunPreflightEnd(pkg, remainingOccurrenceCount) {
  var v = planRunValidateEndPackage(pkg);
  if (!v.ok) return { ok: false, reasons: [v.reason] };
  var check = planRunCheckEndBudget(remainingOccurrenceCount);
  return { ok: check.ok, reasons: check.reasons, estimatedReads: check.estimatedReads, estimatedWrites: check.estimatedWrites };
}

// =============================================================================
// SECTION 9B (ROUND 3 CORRECTION, finding 3) -- a realistic, documented
// Firestore-value-size estimator, and the ACTUAL-staged-write-set
// enforcement (final document size, per collection, plus aggregate
// transaction byte estimate) this round adds. See
// plan-run-safety-budget-measurement.js and the round3 correction report
// for the measured worked examples this section's own numbers are checked
// against.
//
// WHAT WAS MISSING BEFORE THIS ROUND (confirmed by inspection, not assumed):
// `PLAN_RUN_SAFETY_CAPS.maxRunDocumentBytes` was declared but NEVER READ
// anywhere in this file or firebase-plan-run.js -- a genuinely unenforced
// cap. `maxOccurrenceDocumentBytes` was checked only against the CALLER'S
// OWN REQUEST-TIME occurrence package at Start's advisory preflight
// (`planRunPreflightStart`) -- never against the REAL, already-persisted
// occurrence document Finish/End actually PATCH (`tx.update`), so an
// existing large document already at/near its cap, receiving even a
// one-field patch, was never rechecked at its real, final, post-merge size
// before that patch was committed. `maxWorkoutDocumentBytes` was the one
// genuinely enforced final-document check (the workout is always a fresh
// `tx.set`, so its request-time byte count already equals its final size)
// -- left unchanged here. No aggregate byte estimate of the ACTUAL staged
// write set (as opposed to the caller's own request payload) existed at
// all for Finish or End; Start had a REQUEST-time aggregate estimate only
// (`estimatedRequestTooLarge`), never rechecked against the real,
// freshly-built write set immediately before commit the way this round's
// write-COUNT recheck (`actualWriteCount`, Round 2) already does.
//
// ESTIMATOR METHODOLOGY, STATED HONESTLY. Two independent byte estimates
// are combined, never just one:
//   (1) `planRunEstimateDocBytes` (unchanged, Section 1 above) -- the raw
//       UTF-8 byte length of `JSON.stringify(data)`. This OVER-counts a
//       Firestore Timestamp field (this codebase's own in-memory
//       `{seconds,nanoseconds}` shape serializes to roughly 35 JSON bytes,
//       versus Firestore's own real internal Timestamp encoding, which is
//       far smaller) and OVER-counts booleans (`true`/`false` as 4-5 JSON
//       bytes vs. Firestore's documented 1-byte boolean cost) and null (4
//       JSON bytes vs. Firestore's documented 1-byte cost) -- safe
//       over-estimates. It UNDER-counts a small numeric field (e.g. the
//       literal digits of `5` is 1 JSON byte, versus Firestore's documented
//       fixed 8-byte numeric-value cost) and does not add Firestore's own
//       documented fixed per-document/per-map/per-field-name overhead at
//       all -- unsafe under-estimates for a document with many numeric
//       fields (exactly this slice's own `prescribed`/`performed` shapes,
//       which are numeric-field-heavy).
//   (2) `planRunEstimateFirestoreDocBytes` (new below) -- implements
//       Google's own publicly documented Cloud Firestore storage-size
//       accounting rules: a fixed per-type byte cost for null (1), boolean
//       (1), number/integer/float (8), and Timestamp (8); UTF-8 length + 1
//       for a string value; a further UTF-8-length-of-field-name + 1
//       overhead for every named field; +16 bytes for every map/document
//       nesting level; and a flat +32-byte fixed base overhead per
//       document. This is a documented STORAGE-size formula, not a
//       separately-published wire/transaction-size formula (Google does not
//       publish the latter) -- so it is itself only a well-reasoned PROXY
//       for real transaction/commit-request size, not a certified exact
//       figure, and this file makes no claim otherwise anywhere.
// Because the two methods diverge in different, uncorrelated directions
// for different field shapes (numbers vs. timestamps vs. strings vs.
// booleans), this file's own established idiom -- "cross-checking an
// untrusted package's own claimed byte count against a second, independent
// measurement is stronger than trusting a single count" (see
// `planRunUtf8ByteLength`'s own header comment, Section 1) -- is applied
// again here: `planRunEstimateFinalDocBytes` takes the LARGER of the two
// independently-computed numbers, then applies a further explicit
// `PLAN_RUN_SIZE_MARGIN_FACTOR` (20%) of headroom on top, so neither a
// transcription mistake in the second method's hand-copied per-type
// constants nor either method's own known blind spots can silently produce
// a false "under cap" result. This is a CONSERVATIVE ESTIMATE WITH A STATED
// SAFETY MARGIN -- never asserted as an exact Firestore wire-size
// measurement.
//
// PROVIDER LIMITS RELIED ON (stated honestly, per the task's own
// instruction to verify or flag uncertainty rather than assert blindly):
// Cloud Firestore's published maximum document size is 1 MiB (1,048,576
// bytes) and its published maximum writes per transaction/batch is 500 --
// both well-established, high-confidence figures independently corroborated
// by this codebase's own pre-existing `firebase.js` COMMIT_SAFETY_CAPS
// comment (`firebase.js:419-433`) and by `PLAN_RUN_SAFETY_CAPS.
// maxStartTransactionWrites`'s own comment above, neither of which this
// round disputes or changes. An approximate "~10 MiB total per transaction"
// aggregate-request-size figure is also commonly cited for Cloud Firestore,
// and this round's own `maxEstimatedRequestBytes` application cap (6 MiB,
// unchanged since Round 1) was already deliberately set well below it as a
// safety margin -- but this file does NOT independently re-verify that
// specific ~10 MiB figure against a live, current Firestore document in
// this session (no network fetch of Google's own current documentation was
// performed for this correction), so it is presented here as a
// commonly-cited, plausible figure this file's own 6 MiB application cap
// stays safely under, not as an independently re-confirmed certainty --
// see the round3 correction report for this same caveat stated to the
// reviewer directly, rather than silently assumed.
// =============================================================================
var PLAN_RUN_SIZE_MARGIN_FACTOR = 1.2; // +20% conservative headroom -- see header above.
// A conservative, DECLARED (never independently verified against a real
// Firestore wire capture in this sandboxed session -- no live/emulator
// Firestore access exists here, per this delivery's own environment
// constraint) fixed allowance for what one write actually costs beyond its
// own document payload inside a real commit/transaction request: the target
// document's full resource path (encoded again in the request), plus
// protobuf message-framing/field-tag overhead for the write's own envelope.
// Chosen to be generous rather than tight, exactly like this section's other
// margin choices -- if this number is wrong, the intended failure direction
// is "rejects a transaction Firestore would have accepted" (safe), never
// the reverse.
var PLAN_RUN_WRITE_PATH_OVERHEAD_BYTES = 96;

// Firestore's own documented per-value storage-size cost (see this
// section's header comment for the full citation/caveat). Recurses through
// arrays (sum of element costs, no per-element name overhead -- array
// elements are not separately named) and maps/documents (a flat +16 bytes,
// plus every own key's UTF-8-name-length + 1 overhead, plus that key's own
// value cost).
function planRunEstimateFirestoreValueBytes(v) {
  if (v === null || v === undefined) return 1;
  if (typeof v === 'boolean') return 1;
  if (typeof v === 'number') return 8;
  if (typeof v === 'string') return planRunUtf8ByteLength(v) + 1;
  if (planRunIsTimestamp(v)) return 8;
  if (Array.isArray(v)) {
    var sum = 0;
    for (var i = 0; i < v.length; i++) sum += planRunEstimateFirestoreValueBytes(v[i]);
    return sum;
  }
  if (planRunIsPlainObject(v)) {
    var total = 16; // map/nesting overhead
    Object.keys(v).forEach(function (k) { total += planRunUtf8ByteLength(k) + 1 + planRunEstimateFirestoreValueBytes(v[k]); });
    return total;
  }
  // Defensive: a value type this model never legitimately produces (a
  // function, a Symbol, `undefined` inside an array, etc.) is estimated at
  // a deliberately large, unmissable size rather than silently returning 0
  // -- an estimator must never silently under-count an input it does not
  // recognize.
  return 4096;
}
function planRunEstimateFirestoreDocBytes(data) {
  try {
    if (!planRunIsPlainObject(data)) return planRunEstimateFirestoreValueBytes(data);
    var total = 32; // fixed per-document base overhead (Firestore's own documented storage-size formula)
    Object.keys(data).forEach(function (k) { total += planRunUtf8ByteLength(k) + 1 + planRunEstimateFirestoreValueBytes(data[k]); });
    return total;
  } catch (e) { return Infinity; }
}
// The single entry point every final-document-size decision in this round
// uses -- never `planRunEstimateDocBytes` alone for a NEW cap decision this
// round adds (see this section's header for why either method alone is
// insufficient).
function planRunEstimateFinalDocBytes(data) {
  var a = planRunEstimateDocBytes(data);
  var b = planRunEstimateFirestoreDocBytes(data);
  return Math.ceil(Math.max(a, b) * PLAN_RUN_SIZE_MARGIN_FACTOR);
}
// Maps a staged write's declared `kind` to the per-collection final-document
// cap that applies to it (Section 9's PLAN_RUN_SAFETY_CAPS, extended above).
function planRunFinalDocumentByteCapFor(kind) {
  if (kind === 'run') return PLAN_RUN_SAFETY_CAPS.maxRunDocumentBytes;
  if (kind === 'occurrence') return PLAN_RUN_SAFETY_CAPS.maxOccurrenceDocumentBytes;
  if (kind === 'workout') return PLAN_RUN_SAFETY_CAPS.maxWorkoutDocumentBytes;
  if (kind === 'progressionState') return PLAN_RUN_SAFETY_CAPS.maxProgressionStateDocumentBytes;
  if (kind === 'seriesState') return PLAN_RUN_SAFETY_CAPS.maxSeriesStateDocumentBytes;
  return PLAN_RUN_SAFETY_CAPS.maxGenericDocumentBytes;
}
// The real, non-bypassable check every one of Start/Finish/End now runs
// against its OWN actual staged write set, built from real data (freshly
// read existing documents merged with the real patch about to be applied,
// or the real freshly-built document for a fresh `tx.set`) -- immediately
// before the first `tx.set`/`tx.update` call, exactly mirroring where
// Round 2's own `actualWriteCount` recheck already runs, so a rejection
// here leaves zero writes issued.
//
// `writes`: an array of `{ path, kind, data }`, where `data` is the REAL,
// COMPLETE, FINAL document this write leaves in place at `path` --
// for a fresh `tx.set`, the document being set; for a `tx.update` PATCH to
// an existing document, the caller's own already-merged
// `Object.assign({}, existingDoc, patch)` result, NEVER the bare patch
// object alone (that is precisely the "small patch hides an oversized
// final document" gap this round closes -- see the header comment above).
function planRunCheckStagedTransactionBytes(writes) {
  var reasons = [];
  var perWrite = [];
  var aggregateBytes = 0;
  for (var i = 0; i < writes.length; i++) {
    var w = writes[i];
    var finalBytes = planRunEstimateFinalDocBytes(w.data);
    var cap = planRunFinalDocumentByteCapFor(w.kind);
    perWrite.push({ path: w.path, kind: w.kind, bytes: finalBytes, cap: cap });
    if (finalBytes > cap) reasons.push('finalDocumentTooLarge:' + w.kind);
    aggregateBytes += finalBytes + planRunUtf8ByteLength(w.path) + PLAN_RUN_WRITE_PATH_OVERHEAD_BYTES;
  }
  if (aggregateBytes > PLAN_RUN_SAFETY_CAPS.maxEstimatedRequestBytes) reasons.push('aggregateTransactionTooLarge');
  return { ok: reasons.length === 0, reasons: reasons, aggregateBytes: aggregateBytes, perWrite: perWrite };
}

// -----------------------------------------------------------------------------
// Guarded Node export block -- exactly matching app-plan.js's own bottom-of-
// file `if (typeof module !== 'undefined' ...)` shape (this file has no
// browser load path at all yet, so this guard is a no-op in every real
// context, but is kept anyway for consistency with the codebase's own
// established convention and in case this file is ever loaded as a plain
// classic <script>, where these become ordinary globals instead).
// -----------------------------------------------------------------------------
// =============================================================================
// FIRST-WORKOUT EVALUATION, WORKING LOAD CHOICE AND REFERENCE EDITS
// (specification revision 3.3, sections 2, 3, 5.2, 9.4). Pure functions.
// =============================================================================

// The workout's recorded weight unit, or null when it has none.
function planRunWorkoutRecordedUnit(workout) {
  return workout && (workout.unit === 'lb' || workout.unit === 'kg') ? workout.unit : null;
}
function planRunIsApprovalRuleEntry(ruleEntry) { return !!ruleEntry && ruleEntry.successRequiresApproval === true; }
function planRunPrescribedHasWrittenWeight(p) { return !!p && p.weight !== null && p.weight !== undefined && p.weight !== ''; }
function planRunUsableWeight(w) { return typeof w === 'number' && Number.isFinite(w) && w > 0; }

// Section 2.1. The basis an UNSET Working Load is established from at Finish,
// in an Approval Run. Never evaluates; never substitutes another set.
//   ruleEntry, assignment: the governing (effective) rule entry and assignment
//   workout: the finished workout document
//   opts.evaluatedExerciseId: a series' active exercise (after a replacement)
//   opts.tracking: the evaluated exercise's tracking ('weight_reps',
//     'bodyweight_reps', ...), from the exercise library at Finish (spec 2.1
//     item 4). 'bodyweight_reps' -> no basis, whatever the prescription.
//     null (the exercise can't be found) -> no basis ('trackingUnknown'):
//     never infer a reference without knowing what the weight column means.
//     undefined (not supplied) is treated like null.
//   opts.bodyweightTracked: true -> same as tracking 'bodyweight_reps' (kept)
// Returns { basis: {kind,amount,unit}, source } or { basis: null, reason[, choices] }.
function planRunWorkingLoadBasis(ruleEntry, assignment, workout, opts) {
  var o = opts || {};
  var unit = planRunWorkoutRecordedUnit(workout);
  if (!unit) return { basis: null, reason: 'noRecordedUnit' };
  if (o.bodyweightTracked === true || o.tracking === 'bodyweight_reps') return { basis: null, reason: 'bodyweightTracked' };
  if (typeof o.tracking !== 'string' || !o.tracking) return { basis: null, reason: 'trackingUnknown' };
  var replaced = typeof o.evaluatedExerciseId === 'string' && o.evaluatedExerciseId !== assignment.exerciseId;
  var exId = replaced ? o.evaluatedExerciseId : assignment.exerciseId;
  // The assignment's own evidence row(s) -- the same selection as planRunBuildProgressionTriple.
  var performed = {};
  ((workout && workout.exercises) || []).forEach(function (ex) {
    if (ex.planAssignmentId !== assignment.planAssignmentId || ex.exerciseId !== exId) return;
    var evidenceRow = replaced ? ex.origin === 'runReplacement' : planRunWorkoutExerciseIsPrescribedOrigin(ex);
    if (!evidenceRow) return;
    (ex.sets || []).forEach(function (st) {
      if (!planRunWorkoutSetIsSupplemental(st) && typeof st.planSetId === 'string' && !Object.prototype.hasOwnProperty.call(performed, st.planSetId)) performed[st.planSetId] = st;
    });
  });
  var sets = assignment.orderedSets || [];
  var value = function (amount) { return { kind: 'workingLoad', amount: amount, unit: unit }; };
  if (ruleEntry.evaluationType === 'gateway') {
    var g = sets[ruleEntry.gatewaySetIndex];
    if (!g) return { basis: null, reason: 'gatewayNotUsable' };
    if (g.prescribed && g.prescribed.loadType === 'bodyweight') return { basis: null, reason: 'bodyweightLoad' };
    var gs = performed[g.planSetId];
    if (gs && gs.completed === true && planRunUsableWeight(gs.weight)) return { basis: value(gs.weight), source: 'gatewaySet', planSetId: g.planSetId };
    return { basis: null, reason: 'gatewayNotUsable' };
  }
  var wl = [], blank = [];
  sets.forEach(function (x) {
    var p = x.prescribed || {};
    if (!p.loadType) blank.push(x);
    else if (p.loadType === 'fixed' && !planRunPrescribedHasWrittenWeight(p)) wl.push(x);
  });
  var weights = (wl.length ? wl : blank).map(function (x) { return performed[x.planSetId]; })
    .filter(function (st) { return st && st.completed === true && planRunUsableWeight(st.weight); })
    .map(function (st) { return st.weight; });
  if (!weights.length) return { basis: null, reason: 'noEligibleLoad' };
  var distinct = weights.filter(function (w, i) { return weights.indexOf(w) === i; }).sort(function (a, b) { return a - b; });
  if (distinct.length === 1) return { basis: value(distinct[0]), source: 'uniformSets' };
  return { basis: null, reason: 'ambiguous', choices: distinct.map(value) };
}

// The evaluated exercise's tracking, from a lookup the caller supplies
// (production: the app's exercise library, getExercise). A library entry with
// no tracking field is Weight + Reps, as everywhere else in the app
// (statsLoadKind). Unknown exercise -> null.
function planRunExerciseTrackingOf(lookup, exerciseId) {
  if (typeof lookup !== 'function' || typeof exerciseId !== 'string') return null;
  var t;
  try { t = lookup(exerciseId); } catch (e) { return null; }
  if (t === undefined || t === null) return null;
  return typeof t === 'string' && t ? t : null;
}

// The governing assignment and rule entry for a Rule in an (effective)
// occurrence document -- the same objects the Finish evaluates with.
function planRunGoverningRuleAndAssignment(occurrenceDoc, planAssignmentId, planRuleId) {
  var as = (occurrenceDoc && occurrenceDoc.assignments) || [];
  for (var i = 0; i < as.length; i++) {
    if (as[i].planAssignmentId !== planAssignmentId) continue;
    var rs = as[i].rules || [];
    for (var j = 0; j < rs.length; j++) if (rs[j].planRuleId === planRuleId) return { assignment: as[i], ruleEntry: rs[j] };
  }
  return null;
}

// ---- Packages (immutable once prepared) -----------------------------------
var PLAN_RUN_CHOOSE_WL_KEYS = Object.freeze(['operationId', 'ownerUid', 'planRunId', 'stateKind', 'stateId', 'ruleOrSeriesId', 'workoutId', 'finishOperationId', 'chosen', 'expectedHeadChangeCount']);
var PLAN_RUN_REFERENCE_EDIT_KEYS = Object.freeze(['operationId', 'ownerUid', 'planRunId', 'stateKind', 'stateId', 'ruleOrSeriesId', 'newValue', 'expectedBefore']);
var PLAN_RUN_EXPECTED_BEFORE_KEYS = Object.freeze(['currentValue', 'isCurrentValueUnresolved', 'initializationSource', 'status', 'updatedAt', 'decisionsDigest', 'adjustmentsDigest', 'lastProcessedWorkoutId', 'headChangeCount']);
var PLAN_RUN_NEW_OPERATION_TYPES = Object.freeze({ choice: 'runProgressionChooseWorkingLoad', edit: 'runProgressionReferenceEdit', fence: 'runAttemptFenced', finish: 'runFinish' });
var PLAN_RUN_FENCE_REASONS = Object.freeze(['userStopped', 'notEligible', 'conflict']);

function planRunReferenceValueOk(v, kind) {
  return planRunExactKeys(v, ['amount', 'kind', 'unit']) && v.kind === kind && planRunUsableWeight(v.amount) && v.amount <= 100000 && (v.unit === 'lb' || v.unit === 'kg');
}
function planRunValidateChooseWorkingLoadPackage(pkg) {
  if (!planRunExactKeys(pkg, PLAN_RUN_CHOOSE_WL_KEYS)) return { ok: false, reason: 'malformedPackageShape' };
  if (['operationId', 'ownerUid', 'planRunId', 'stateId', 'ruleOrSeriesId', 'workoutId', 'finishOperationId'].some(function (k) { return !planRunIsId(pkg[k]); })) return { ok: false, reason: 'malformedPackageShape' };
  if (pkg.stateKind !== 'rule' && pkg.stateKind !== 'series') return { ok: false, reason: 'malformedPackageShape' };
  if (!planRunReferenceValueOk(pkg.chosen, 'workingLoad')) return { ok: false, reason: 'malformedValue' };
  if (pkg.expectedHeadChangeCount !== 0) return { ok: false, reason: 'malformedPackageShape' };
  return { ok: true };
}
function planRunValidateReferenceEditPackage(pkg) {
  if (!planRunExactKeys(pkg, PLAN_RUN_REFERENCE_EDIT_KEYS)) return { ok: false, reason: 'malformedPackageShape' };
  if (['operationId', 'ownerUid', 'planRunId', 'stateId', 'ruleOrSeriesId'].some(function (k) { return !planRunIsId(pkg[k]); })) return { ok: false, reason: 'malformedPackageShape' };
  if (pkg.stateKind !== 'rule' && pkg.stateKind !== 'series') return { ok: false, reason: 'malformedPackageShape' };
  var e = pkg.expectedBefore;
  if (!planRunExactKeys(e, PLAN_RUN_EXPECTED_BEFORE_KEYS.concat(pkg.stateKind === 'series' ? ['lastOperationId'] : []))) return { ok: false, reason: 'malformedExpectedBefore' };
  if (!planRunIsPlainObject(e.currentValue) || (e.currentValue.kind !== 'workingLoad' && e.currentValue.kind !== 'trainingMax')) return { ok: false, reason: 'malformedExpectedBefore' };
  if (!planRunReferenceValueOk(pkg.newValue, e.currentValue.kind)) return { ok: false, reason: 'malformedValue' };
  if (!Number.isInteger(e.headChangeCount) || e.headChangeCount < 0) return { ok: false, reason: 'malformedExpectedBefore' };
  if (!planRunIsPlainObject(e.updatedAt) || !Number.isInteger(e.updatedAt.seconds) || !Number.isInteger(e.updatedAt.nanoseconds)) return { ok: false, reason: 'malformedExpectedBefore' };
  if (planRunCanonicalJson(pkg.newValue) === planRunCanonicalJson(e.currentValue)) return { ok: false, reason: 'unchanged' };
  return { ok: true };
}

// ---- Expected-before (section 5.2) ----------------------------------------
function planRunCanonicalJson(v) {
  if (Array.isArray(v)) return '[' + v.map(planRunCanonicalJson).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + planRunCanonicalJson(v[k]); }).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
// Plain data copy: Firestore Timestamps (anything with toMillis) become
// {seconds, nanoseconds}; everything else is copied as is.
function planRunPlainData(v) {
  if (Array.isArray(v)) return v.map(planRunPlainData);
  if (v && typeof v === 'object') {
    if (typeof v.toMillis === 'function' && typeof v.seconds === 'number') return { seconds: v.seconds, nanoseconds: v.nanoseconds };
    var o = {}; Object.keys(v).forEach(function (k) { o[k] = planRunPlainData(v[k]); }); return o;
  }
  return v;
}
// SHA-256 (hex) of the canonical JSON, with the app's own hash function.
function planRunDigest(v) {
  var deps = planRunResolveHashDeps();
  var c = planRunCanonicalJson(planRunPlainData(v));
  return deps && deps.sha256Hex ? deps.sha256Hex(c) : c;
}
// Full-precision timestamp as {seconds, nanoseconds} (Firestore Timestamp or a plain copy).
function planRunTimestampParts(ts) {
  if (!ts || typeof ts !== 'object') return null;
  if (typeof ts.seconds === 'number' && typeof ts.nanoseconds === 'number') return { seconds: ts.seconds, nanoseconds: ts.nanoseconds };
  return null;
}
function planRunExpectedBefore(stateKind, state, head) {
  var decisions = (state.progressionDecisions || []).map(function (d) { return [d.decisionId, d.status]; });
  var adjustments = { temporary: state.temporaryAdjustments || [], load: state.loadAdjustments || [] };
  var e = {
    currentValue: { kind: state.currentValue.kind, amount: state.currentValue.amount, unit: state.currentValue.unit },
    isCurrentValueUnresolved: state.isCurrentValueUnresolved === true,
    initializationSource: state.initializationSource,
    status: state.status,
    updatedAt: planRunTimestampParts(state.updatedAt),
    decisionsDigest: planRunDigest(decisions),
    adjustmentsDigest: planRunDigest(adjustments),
    lastProcessedWorkoutId: state.lastProcessedWorkoutId === undefined ? null : state.lastProcessedWorkoutId,
    headChangeCount: head ? head.changeCount : 0
  };
  if (stateKind === 'series') e.lastOperationId = state.lastOperationId === undefined ? null : state.lastOperationId;
  return e;
}
function planRunExpectedBeforeMatches(stateKind, state, head, expected) {
  return planRunCanonicalJson(planRunExpectedBefore(stateKind, state, head)) === planRunCanonicalJson(expected);
}
function planRunReferenceIdOf(stateKind, state) { return stateKind === 'rule' ? state.planRuleId : state.seriesId; }
function planRunHeadId(stateKind, stateId) { return stateKind + '_' + stateId; }

// ---- Choice eligibility (section 3.1), recomputing the basis from W -----
// ctx: { run, state, stateKind, head, record, workout, ruleEntry, assignment, pkg }
function planRunChoiceEligibility(ctx) {
  var s = ctx.state, p = ctx.pkg;
  if (!ctx.run || (ctx.run.status !== 'active' && ctx.run.status !== 'complete')) return { ok: false, reason: 'runEnded' };
  if (!s || s.successRequiresApproval !== true || s.currentValue.kind !== 'workingLoad' || planRunReferenceIdOf(ctx.stateKind, s) !== p.ruleOrSeriesId || s.planRunId !== p.planRunId) return { ok: false, reason: 'notEligible' };
  if (s.isCurrentValueUnresolved !== true) return { ok: false, reason: 'referenceAlreadySet' };
  if (s.lastProcessedWorkoutId !== p.workoutId) return { ok: false, reason: 'laterWorkoutUsedReference' };
  if ((ctx.head ? ctx.head.changeCount : 0) !== p.expectedHeadChangeCount) return { ok: false, reason: 'headChanged' };
  if (!ctx.record || ['applied', 'notAttempted', 'reviewed'].indexOf(ctx.record.outcome) === -1) return { ok: false, reason: 'noApplicationRecord' };
  if (!ctx.workout || !ctx.ruleEntry || !ctx.assignment) return { ok: false, reason: 'workoutMissing' };
  var b = planRunWorkingLoadBasis(ctx.ruleEntry, ctx.assignment, ctx.workout, { evaluatedExerciseId: ctx.stateKind === 'series' ? planRunSeriesActiveExerciseForOccurrence(s, s.lastProcessedOccurrenceId) : undefined, tracking: ctx.tracking });
  if (b.reason !== 'ambiguous') return { ok: false, reason: 'notAmbiguous' };
  var chosen = planRunCanonicalJson(p.chosen);
  if (!b.choices.some(function (c) { return planRunCanonicalJson(c) === chosen; })) return { ok: false, reason: 'notAChoice' };
  return { ok: true, choices: b.choices };
}

// RELEASE B: whether a choice is offered, and its weights (spec 3.1), for the
// screens -- the same checks as planRunChoiceEligibility, before anything is
// chosen. ctx as planRunChoiceEligibility; ctx.pkg has no `chosen`.
function planRunChoiceOffer(ctx) {
  var probe = Object.assign({}, ctx, { pkg: Object.assign({}, ctx.pkg, { chosen: null }) });
  var e = planRunChoiceEligibility(probe);
  if (e.ok || e.reason !== 'notAChoice') return { ok: false, reason: e.ok ? 'unexpected' : e.reason };
  var s = ctx.state;
  var b = planRunWorkingLoadBasis(ctx.ruleEntry, ctx.assignment, ctx.workout, { evaluatedExerciseId: ctx.stateKind === 'series' ? planRunSeriesActiveExerciseForOccurrence(s, s.lastProcessedOccurrenceId) : undefined, tracking: ctx.tracking });
  return { ok: true, choices: b.choices };
}

// ---- Documents (receipts, heads, fences) ---------------------------------
// `serverTs` is whatever the persistence layer uses for the request time.
function planRunBuildNewOperationReceipt(ownerUid, operationId, operationType, hash, resultRefs, serverTs) {
  return { ownerUid: ownerUid, operationId: operationId, operationType: operationType, preparedPackageHash: hash, outcome: 'committed', resultRefs: resultRefs, createdAt: serverTs };
}
function planRunBuildFence(ownerUid, operationId, hash, planRunId, fencedOperationType, reason, serverTs) {
  return { ownerUid: ownerUid, operationId: operationId, operationType: PLAN_RUN_NEW_OPERATION_TYPES.fence, preparedPackageHash: hash, outcome: 'fenced',
    resultRefs: { planRunId: planRunId, fencedOperationType: fencedOperationType, fenceReason: reason }, createdAt: serverTs };
}
function planRunBuildHead(ownerUid, planRunId, stateKind, stateId, changeCount, operationId, operationType, serverTs) {
  return { ownerUid: ownerUid, planRunId: planRunId, stateKind: stateKind, stateId: stateId, changeCount: changeCount, lastOperationId: operationId, lastOperationType: operationType, updatedAt: serverTs };
}
function planRunChoiceResultRefs(pkg, headChangeCount) {
  return { planRunId: pkg.planRunId, stateKind: pkg.stateKind, stateId: pkg.stateId, ruleOrSeriesId: pkg.ruleOrSeriesId, previousValue: null, newValue: pkg.chosen, headChangeCount: headChangeCount, workoutId: pkg.workoutId };
}
function planRunEditResultRefs(pkg, headChangeCount) {
  var e = pkg.expectedBefore;
  return { planRunId: pkg.planRunId, stateKind: pkg.stateKind, stateId: pkg.stateId, ruleOrSeriesId: pkg.ruleOrSeriesId,
    previousValue: e.isCurrentValueUnresolved ? null : e.currentValue, newValue: pkg.newValue, headChangeCount: headChangeCount, expectedUpdatedAt: e.updatedAt };
}

// ---- Exact evidence validation (section 9.4) -----------------------------
// attempt = { ownerUid, operationId, type, hash, pkg }. For a Finish only the
// receipt's identity and structure are checked here; the full reconciliation of
// its groups is fsPlanRunCheckFinishStatus.
// Returns null (no document) or { outcome: 'committed' | 'notCommitted' | 'integrityConflict', reason }.
function planRunClassifyAttemptEvidence(doc, attempt) {
  if (doc === null || doc === undefined) return null;
  doc = planRunPlainData(doc);
  var bad = function (reason) { return { outcome: 'integrityConflict', reason: reason }; };
  var T = PLAN_RUN_NEW_OPERATION_TYPES;
  if (!planRunExactKeys(doc, ['createdAt', 'operationId', 'operationType', 'outcome', 'ownerUid', 'preparedPackageHash', 'resultRefs'])) return bad('receiptShape');
  if (doc.ownerUid !== attempt.ownerUid) return bad('owner');
  if (doc.operationId !== attempt.operationId) return bad('operationId');
  if (!planRunTimestampParts(doc.createdAt)) return bad('createdAt');
  if (typeof doc.preparedPackageHash !== 'string' || doc.preparedPackageHash !== attempt.hash) return bad('packageHash');
  var r = doc.resultRefs, p = attempt.pkg;
  if (!planRunIsPlainObject(r)) return bad('resultRefs');
  if (doc.operationType === T.fence) {
    if (doc.outcome !== 'fenced') return bad('fenceOutcome');
    if (!planRunExactKeys(r, ['fenceReason', 'fencedOperationType', 'planRunId'])) return bad('fenceRefsShape');
    if (r.fencedOperationType !== attempt.type) return bad('fenceType');
    if (PLAN_RUN_FENCE_REASONS.indexOf(r.fenceReason) === -1) return bad('fenceReason');
    if (r.planRunId !== p.planRunId) return bad('fenceRun');
    return { outcome: 'notCommitted', reason: r.fenceReason };
  }
  if (doc.operationType !== attempt.type) return bad('operationType');
  if (doc.outcome !== 'committed') return bad('outcome');
  if (attempt.type === T.finish) {
    var lists = ['appliedRuleIds', 'needsManualReviewRuleIds', 'establishedRuleIds', 'stillUnresolvedRuleIds', 'notAttemptedRuleIds'];
    var keys = ['workoutId', 'occurrenceId', 'planRunId'].concat(lists);
    var hasRepl = Object.prototype.hasOwnProperty.call(r, 'replacedRuleIds');
    if (!planRunExactKeys(r, hasRepl ? keys.concat(['replacedRuleIds']) : keys)) return bad('finishRefsShape');
    if (r.workoutId !== p.workoutId || r.occurrenceId !== p.occurrenceId || r.planRunId !== p.planRunId) return bad('finishRefsIdentity');
    var seen = {};
    for (var i = 0; i < lists.length; i++) {
      if (!Array.isArray(r[lists[i]]) || !r[lists[i]].every(planRunIsId)) return bad('finishRefs.' + lists[i]);
      for (var j = 0; j < r[lists[i]].length; j++) { if (seen[r[lists[i]][j]]) return bad('finishRefsNotAPartition'); seen[r[lists[i]][j]] = true; }
    }
    return { outcome: 'committed', reason: 'receipt' };
  }
  var want = attempt.type === T.choice ? planRunChoiceResultRefs(p, p.expectedHeadChangeCount + 1)
    : attempt.type === T.edit ? planRunEditResultRefs(p, p.expectedBefore.headChangeCount + 1) : null;
  if (!want) return bad('unknownType');
  if (!planRunExactKeys(r, Object.keys(want))) return bad('refsShape');
  var ks = Object.keys(want);
  for (var k = 0; k < ks.length; k++) if (planRunCanonicalJson(r[ks[k]]) !== planRunCanonicalJson(want[ks[k]])) return bad('refs.' + ks[k]);
  return { outcome: 'committed', reason: 'receipt' };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    PLAN_RUN_COLLECTIONS: PLAN_RUN_COLLECTIONS,
    PLAN_RUN_REVIEW_REASONS: PLAN_RUN_REVIEW_REASONS,
    PLAN_RUN_VALUE_KINDS: PLAN_RUN_VALUE_KINDS,
    PLAN_RUN_VALUE_UNITS: PLAN_RUN_VALUE_UNITS,
    PLAN_RUN_STATUSES: PLAN_RUN_STATUSES,
    PLAN_RUN_OCCURRENCE_STATUSES: PLAN_RUN_OCCURRENCE_STATUSES,
    PLAN_RUN_OPERATION_TYPES: PLAN_RUN_OPERATION_TYPES,
    PLAN_RUN_SAFETY_CAPS: PLAN_RUN_SAFETY_CAPS,
    planRunIsPlainObject: planRunIsPlainObject,
    planRunExactKeys: planRunExactKeys,
    planRunIsId: planRunIsId,
    planRunIsTimestamp: planRunIsTimestamp,
    planRunIsNullableId: planRunIsNullableId,
    planRunIsNullableTimestamp: planRunIsNullableTimestamp,
    planRunIsFiniteOrNull: planRunIsFiniteOrNull,
    planRunIsFiniteNumber: planRunIsFiniteNumber,
    planRunDeepClone: planRunDeepClone,
    planRunArrayHasDuplicates: planRunArrayHasDuplicates,
    planRunUtf8ByteLength: planRunUtf8ByteLength,
    planRunEstimateDocBytes: planRunEstimateDocBytes,
    planRunBuildOccurrenceId: planRunBuildOccurrenceId,
    planRunBuildRuleStateId: planRunBuildRuleStateId,
    planRunBuildApplicationId: planRunBuildApplicationId,
    planRunBuildActiveSlotId: planRunBuildActiveSlotId,
    planRunCurrentValueValid: planRunCurrentValueValid,
    planRunPrescribedValid: planRunPrescribedValid,
    planRunRuleEntryValid: planRunRuleEntryValid,
    planRunOrderedSetValid: planRunOrderedSetValid,
    planRunAssignmentsRulesStructureValid: planRunAssignmentsRulesStructureValid,
    planRunOccurrenceDocValid: planRunOccurrenceDocValid,
    planRunDocValid: planRunDocValid,
    planRunProgressionStateDocValid: planRunProgressionStateDocValid,
    planRunApplicationDocValid: planRunApplicationDocValid,
    planRunSlotDocValid: planRunSlotDocValid,
    planRunOperationResultRefsValid: planRunOperationResultRefsValid,
    planRunOperationDocValid: planRunOperationDocValid,
    // ROUND 13 IMPLEMENTATION additions (program-run-authoritative-end-
    // recovery-specification-round12.md SS6.2a) -- operation-type/outcome
    // compatibility invariant, and the cancelled-shape evidence.
    planRunOperationOutcomeOk: planRunOperationOutcomeOk,
    planRunOperationCancelledShapeOk: planRunOperationCancelledShapeOk,
    planRunOccurrenceIdentityOk: planRunOccurrenceIdentityOk,
    planRunDocIdentityOk: planRunDocIdentityOk,
    planRunStateIdentityOk: planRunStateIdentityOk,
    planRunApplicationIdentityOk: planRunApplicationIdentityOk,
    planRunSlotIdentityOk: planRunSlotIdentityOk,
    planRunOperationIdentityOk: planRunOperationIdentityOk,
    planRunActiveSlotIdOk: planRunActiveSlotIdOk,
    // CANONICAL WORKOUT-SHAPE AMENDMENT -- planRunWorkoutPerformedValid is
    // retired along with the nested `performed` shape it validated;
    // planRunWorkoutSetValid is its amended, flat-shape replacement.
    planRunWorkoutSetValid: planRunWorkoutSetValid,
    // SUPPLEMENTAL-SET CORRECTION addition.
    planRunWorkoutSetIsSupplemental: planRunWorkoutSetIsSupplemental,
    planRunWorkoutDocValid: planRunWorkoutDocValid,
    planRunClassifyWorkoutDiscriminator: planRunClassifyWorkoutDiscriminator,
    planRunRecordedFieldOk: planRunRecordedFieldOk,
    planRunCopyRecordedFields: planRunCopyRecordedFields,
    PLAN_RUN_RECORDED_WORKOUT_KEYS: PLAN_RUN_RECORDED_WORKOUT_KEYS,
    PLAN_RUN_RECORDED_ROW_KEYS: PLAN_RUN_RECORDED_ROW_KEYS,
    PLAN_RUN_RECORDED_SET_KEYS: PLAN_RUN_RECORDED_SET_KEYS,
    planRunWorkoutContextMatchesOccurrence: planRunWorkoutContextMatchesOccurrence,
    planRunSetHasValidCompletionEvidence: planRunSetHasValidCompletionEvidence,
    planRunSetHasRecordedPerformance: planRunSetHasRecordedPerformance,
    planRunOccurrenceEligibleForCompletion: planRunOccurrenceEligibleForCompletion,
    planRunBuildProgressionTriple: planRunBuildProgressionTriple,
    planRunFinishStructuralBoundaryOk: planRunFinishStructuralBoundaryOk,
    planRunClassifyFinishOccurrence: planRunClassifyFinishOccurrence,
    planRunClassifyStartRequest: planRunClassifyStartRequest,
    planRunSlotClaimDecision: planRunSlotClaimDecision,
    planRunSlotReleaseDecision: planRunSlotReleaseDecision,
    planRunClassifyEndRequest: planRunClassifyEndRequest,
    // SLICE 2 additions -- Mark Occurrence In Progress.
    planRunClassifyMarkInProgressRequest: planRunClassifyMarkInProgressRequest,
    planRunValidateMarkInProgressInput: planRunValidateMarkInProgressInput,
    planRunRemoveFromRemaining: planRunRemoveFromRemaining,
    planRunValidateStartPackage: planRunValidateStartPackage,
    planRunValidateFinishPackage: planRunValidateFinishPackage,
    planRunValidateEndPackage: planRunValidateEndPackage,
    // ROUND 13 IMPLEMENTATION additions -- Begin/Cancel/Abandon package
    // validators (spec SS6.1/SS6.5/SS6.5b).
    planRunValidateBeginEndPackage: planRunValidateBeginEndPackage,
    planRunValidateCancelEndPackage: planRunValidateCancelEndPackage,
    planRunValidateAbandonOccurrencePackage: planRunValidateAbandonOccurrencePackage,
    planRunPreflightStart: planRunPreflightStart,
    planRunStartContextValid: planRunStartContextValid,
    planRunStartFreshnessReadCount: planRunStartFreshnessReadCount,
    planRunPreflightFinish: planRunPreflightFinish,
    planRunPreflightEnd: planRunPreflightEnd,
    // ROUND 2 CORRECTION additions (sections 1-3).
    planRunEstimateFinishBudget: planRunEstimateFinishBudget,
    planRunCheckFinishBudget: planRunCheckFinishBudget,
    planRunEstimateEndBudget: planRunEstimateEndBudget,
    planRunCheckEndBudget: planRunCheckEndBudget,
    planRunClassifyOperationReceiptGuard: planRunClassifyOperationReceiptGuard,
    planRunValidateCheckStartStatusInput: planRunValidateCheckStartStatusInput,
    planRunValidateCheckFinishStatusInput: planRunValidateCheckFinishStatusInput,
    planRunValidateCheckEndStatusInput: planRunValidateCheckEndStatusInput,
    // ROUND 3 CORRECTION additions (finding 3 -- realistic byte estimator +
    // actual-staged-write-set enforcement).
    PLAN_RUN_SIZE_MARGIN_FACTOR: PLAN_RUN_SIZE_MARGIN_FACTOR,
    PLAN_RUN_WRITE_PATH_OVERHEAD_BYTES: PLAN_RUN_WRITE_PATH_OVERHEAD_BYTES,
    planRunEstimateFirestoreValueBytes: planRunEstimateFirestoreValueBytes,
    planRunEstimateFirestoreDocBytes: planRunEstimateFirestoreDocBytes,
    planRunEstimateFinalDocBytes: planRunEstimateFinalDocBytes,
    planRunFinalDocumentByteCapFor: planRunFinalDocumentByteCapFor,
    planRunCheckStagedTransactionBytes: planRunCheckStagedTransactionBytes,
    // SLICE 1 additions (active-Run discovery / read-only ReadForDisplay
    // support): shared cross-document binding check plus the v2 pagination
    // cursor encode/decode pair used by fsPlanRunListActiveRuns.
    planRunOccurrenceRunBindingOk: planRunOccurrenceRunBindingOk,
    // FOUNDATION SLICE additions -- slot-state corroboration classifier and
    // deterministic Timestamp hash normalization (spec §3A.6.9/§3A.10).
    planRunClassifySlotState: planRunClassifySlotState,
    PLAN_RUN_CANONICAL_TIMESTAMP_FIELD_NAMES: PLAN_RUN_CANONICAL_TIMESTAMP_FIELD_NAMES,
    PlanRunTimestampNormalizationError: PlanRunTimestampNormalizationError,
    planRunNormalizeTimestampForHash: planRunNormalizeTimestampForHash,
    planRunNormalizeForCanonicalHash: planRunNormalizeForCanonicalHash,
    PLAN_RUN_PAGE_CURSOR_VERSION: PLAN_RUN_PAGE_CURSOR_VERSION,
    PLAN_RUN_PAGE_CURSOR_KEYS: PLAN_RUN_PAGE_CURSOR_KEYS,
    planRunEncodePageCursor: planRunEncodePageCursor,
    planRunDecodePageCursor: planRunDecodePageCursor,
    // SLICE 1 CORRECTION additions (independent-review Finding 1) -- the
    // dependency-free UTF-8/base64 codec `planRunEncodePageCursor`/
    // `planRunDecodePageCursor` are now built on. Exported for direct,
    // dedicated codec testing (round-trip, cross-realm consistency,
    // malformed-input rejection) independent of the cursor's own shape
    // rules above.
    PLAN_RUN_BASE64_ALPHABET: PLAN_RUN_BASE64_ALPHABET,
    planRunUtf8EncodeToBytes: planRunUtf8EncodeToBytes,
    planRunUtf8DecodeFromBytes: planRunUtf8DecodeFromBytes,
    planRunBase64EncodeBytes: planRunBase64EncodeBytes,
    planRunBase64DecodeToBytes: planRunBase64DecodeToBytes,
    // OPTIONAL PROGRESSION STARTING VALUES -- implementation round exports
    // (canonical-program-run-optional-progression-values-specification,
    // Round 6 controlling).
    PLAN_RUN_STATE_KEYS_V2: PLAN_RUN_STATE_KEYS_V2,
    PLAN_RUN_VALUE_INITIALIZATION_SOURCES: PLAN_RUN_VALUE_INITIALIZATION_SOURCES,
    planRunProgressionStateDocValidV2: planRunProgressionStateDocValidV2,
    planRunProgressionStateDocValidAnyVersion: planRunProgressionStateDocValidAnyVersion,
    PLAN_RUN_UNRESOLVED_TM_CURSOR_VERSION: PLAN_RUN_UNRESOLVED_TM_CURSOR_VERSION,
    PLAN_RUN_UNRESOLVED_TM_CURSOR_KEYS: PLAN_RUN_UNRESOLVED_TM_CURSOR_KEYS,
    planRunEncodeUnresolvedTrainingMaxCursor: planRunEncodeUnresolvedTrainingMaxCursor,
    planRunDecodeUnresolvedTrainingMaxCursor: planRunDecodeUnresolvedTrainingMaxCursor,
    PLAN_RUN_TRAINING_MAX_ESTABLISH_KEYS: PLAN_RUN_TRAINING_MAX_ESTABLISH_KEYS,
    planRunValidateTrainingMaxEstablishPackage: planRunValidateTrainingMaxEstablishPackage,
    planRunValidateCheckTrainingMaxEstablishStatusInput: planRunValidateCheckTrainingMaxEstablishStatusInput,
    planRunClassifyTrainingMaxEstablishRequest: planRunClassifyTrainingMaxEstablishRequest,
    planRunSelectQualifyingWorkingLoadWeight: planRunSelectQualifyingWorkingLoadWeight,
    // WORKOUT-FLEXIBILITY CORRECTION exports -- exposed so the focused test
    // harness (and any future caller) can reference the real origin
    // vocabulary/predicate instead of re-deriving or hardcoding it.
    PLAN_RUN_WORKOUT_EXERCISE_ORIGINS: PLAN_RUN_WORKOUT_EXERCISE_ORIGINS,
    planRunWorkoutExerciseIsPrescribedOrigin: planRunWorkoutExerciseIsPrescribedOrigin,
    // FIRST-WORKOUT EVALUATION, CHOICE AND REFERENCE EDITS (spec revision 3.3)
    planRunWorkoutRecordedUnit: planRunWorkoutRecordedUnit,
    planRunIsApprovalRuleEntry: planRunIsApprovalRuleEntry,
    planRunPrescribedHasWrittenWeight: planRunPrescribedHasWrittenWeight,
    planRunUsableWeight: planRunUsableWeight,
    planRunWorkingLoadBasis: planRunWorkingLoadBasis,
    PLAN_RUN_CHOOSE_WL_KEYS: PLAN_RUN_CHOOSE_WL_KEYS,
    PLAN_RUN_REFERENCE_EDIT_KEYS: PLAN_RUN_REFERENCE_EDIT_KEYS,
    PLAN_RUN_EXPECTED_BEFORE_KEYS: PLAN_RUN_EXPECTED_BEFORE_KEYS,
    PLAN_RUN_NEW_OPERATION_TYPES: PLAN_RUN_NEW_OPERATION_TYPES,
    PLAN_RUN_FENCE_REASONS: PLAN_RUN_FENCE_REASONS,
    planRunReferenceValueOk: planRunReferenceValueOk,
    planRunValidateChooseWorkingLoadPackage: planRunValidateChooseWorkingLoadPackage,
    planRunValidateReferenceEditPackage: planRunValidateReferenceEditPackage,
    planRunCanonicalJson: planRunCanonicalJson,
    planRunTimestampParts: planRunTimestampParts,
    planRunExpectedBefore: planRunExpectedBefore,
    planRunExpectedBeforeMatches: planRunExpectedBeforeMatches,
    planRunReferenceIdOf: planRunReferenceIdOf,
    planRunHeadId: planRunHeadId,
    planRunChoiceEligibility: planRunChoiceEligibility,
    planRunChoiceOffer: planRunChoiceOffer,
    planRunBuildNewOperationReceipt: planRunBuildNewOperationReceipt,
    planRunBuildFence: planRunBuildFence,
    planRunBuildHead: planRunBuildHead,
    planRunChoiceResultRefs: planRunChoiceResultRefs,
    planRunEditResultRefs: planRunEditResultRefs,
    planRunClassifyAttemptEvidence: planRunClassifyAttemptEvidence,
    planRunPlainData: planRunPlainData,
    planRunDigest: planRunDigest,
    planRunGoverningRuleAndAssignment: planRunGoverningRuleAndAssignment,
    planRunExerciseTrackingOf: planRunExerciseTrackingOf
  };
}
