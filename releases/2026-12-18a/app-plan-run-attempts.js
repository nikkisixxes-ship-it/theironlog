// =============================================================================
// PROGRAM RUN SAVE ATTEMPTS (spec revision 3.3 section 9.4) -- app module.
//
// Part 1 is the attempt store VERIFIED by protocol proof revision 3
// (protocol/attempt-store.js, independent emulator review f3249e9b), copied
// unchanged except that its two test-only self-check hooks (PROOF_MUTANT) are
// removed. Part 2 drives the real persistence functions (firebase-plan-run.js)
// with the verified outcome model. Part 3 (RELEASE B) connects it to the
// app: one shared instance, the update hold (C2 'referenceSave') and the
// Settings "Pending saves" list.
// =============================================================================
// ---- Part 1. Attempt store (spec 9.4, revision 3.2): IndexedDB, one record per attempt.
//
// Why IndexedDB and not localStorage (revision 1 used one localStorage key per
// owner with read-modify-write; the review reproduced a stale read/modify/write
// in one tab erasing another tab's pending attempt):
//  - Each attempt is its own record, keyed [ownerUid, operationId]. Separate
//    attempts never share a stored value, so one can't overwrite another.
//  - Every change is ONE readwrite transaction that reads the record, merges and
//    writes it. IndexedDB runs readwrite transactions with overlapping scope
//    one at a time, in order, across every connection to the database -- that
//    is, across tabs (IndexedDB spec, "transaction scheduling"). The merge can
//    therefore never act on a stale read.
//  - A write counts only when its transaction COMPLETES (durability 'strict'
//    where the browser supports it). Callers send only after that.
//  - Fail closed: if the database can't be opened, a transaction errors or
//    aborts, or a stored record is malformed, the call throws; nothing is sent,
//    and rollback readiness reports Not ready.
// Merge rules: a terminal outcome is never replaced by a non-terminal one; two
// different terminal outcomes become integrityConflict; the immutable part of an
// attempt (type, hash, package) can never change.
// Works in Node (fake-indexeddb, for deterministic tests) and in a browser (window.indexedDB).
'use strict';
(function (root) {
  const DB_NAME = 'ironlog-plan-run-attempts';
  const DB_VERSION = 1;
  const STORE = 'attempts';
  const TERMINAL = ['committed', 'notCommitted', 'integrityConflict'];
  const PHASES = ['prepared', 'sending', 'unconfirmed'].concat(TERMINAL);
  const TYPES = ['runProgressionChooseWorkingLoad', 'runProgressionReferenceEdit', 'runFinish'];

  class AttemptStoreError extends Error { constructor(code, msg) { super(code + ': ' + msg); this.code = code; } }

  function canonical(v) {
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  function validRecord(r) {
    return !!r && typeof r === 'object'
      && typeof r.ownerUid === 'string' && r.ownerUid.length > 0
      && typeof r.operationId === 'string' && r.operationId.length > 0
      && TYPES.includes(r.type) && PHASES.includes(r.phase)
      && typeof r.hash === 'string' && r.hash.length > 0
      && !!r.pkg && typeof r.pkg === 'object' && r.pkg.ownerUid === r.ownerUid && r.pkg.operationId === r.operationId
      && Number.isInteger(r.rev) && r.rev >= 1;
  }
  const immutable = (r) => canonical({ type: r.type, hash: r.hash, pkg: r.pkg, request: r.request || null });

  function merge(cur, inc) {
    if (!cur) return Object.assign({}, inc, { rev: 1 });
    if (immutable(cur) !== immutable(inc)) throw new AttemptStoreError('immutableChanged', 'attempt ' + cur.operationId + ' cannot change its type, hash or package');
    let next;
    if (TERMINAL.includes(cur.phase)) {
      if (!TERMINAL.includes(inc.phase)) next = Object.assign({}, cur, { lastCheckedAt: inc.lastCheckedAt || cur.lastCheckedAt });
      else if (inc.phase !== cur.phase) next = Object.assign({}, cur, { phase: 'integrityConflict', reason: 'conflictingOutcomes', conflictWith: inc.phase });
      else next = Object.assign({}, cur, inc);
    } else next = Object.assign({}, cur, inc);
    next.rev = cur.rev + 1;
    return next;
  }

  function openDatabase(idbFactory) {
    return new Promise((resolve, reject) => {
      let req;
      try { req = idbFactory.open(DB_NAME, DB_VERSION); } catch (e) { return reject(new AttemptStoreError('unavailable', String(e && e.message || e))); }
      req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: ['ownerUid', 'operationId'] }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(new AttemptStoreError('unavailable', String(req.error && req.error.message || req.error)));
      req.onblocked = () => reject(new AttemptStoreError('unavailable', 'database open blocked'));
    });
  }
  // Runs fn(store) in one transaction; resolves with fn's result only when the
  // transaction has COMPLETED.
  function tx(db, mode, fn) {
    return new Promise((resolve, reject) => {
      let t, result, failure = null;
      try { t = db.transaction(STORE, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined); }
      catch (e) { return reject(new AttemptStoreError('unavailable', String(e && e.message || e))); }
      const st = t.objectStore(STORE);
      t.oncomplete = () => (failure ? reject(failure) : resolve(result));
      t.onerror = () => reject(failure || new AttemptStoreError('writeFailed', String(t.error && t.error.message || t.error)));
      t.onabort = () => reject(failure || new AttemptStoreError('writeFailed', 'transaction aborted' + (t.error ? ': ' + t.error.message : '')));
      Promise.resolve().then(() => fn(st, (r) => { result = r; }, (e) => { failure = e; try { t.abort(); } catch (x) { /* already finished */ } }))
        .catch((e) => { failure = e; try { t.abort(); } catch (x) { /* ignore */ } });
    });
  }
  const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  class AttemptStore {
    constructor(db, uid) {
      if (!uid) throw new AttemptStoreError('noOwner', 'an attempt store needs an owner');
      this.db = db; this.uid = uid;
    }
    static async open(idbFactory, uid) {
      if (!idbFactory) throw new AttemptStoreError('unavailable', 'IndexedDB is not available');
      return new AttemptStore(await openDatabase(idbFactory), uid);
    }
    // Read-merge-write in ONE transaction. Resolves after the transaction completes.
    put(rec) {
      if (!rec || rec.ownerUid !== this.uid) return Promise.reject(new AttemptStoreError('wrongOwner', 'attempt belongs to another owner'));
      return tx(this.db, 'readwrite', (st, done, fail) => {
        const g = st.get([rec.ownerUid, rec.operationId]);
        g.onsuccess = () => {
          const cur = g.result;
          if (cur !== undefined && !validRecord(cur)) return fail(new AttemptStoreError('corrupt', 'stored attempt ' + rec.operationId + ' is malformed'));
          let next;
          try { next = merge(cur, rec); } catch (e) { return fail(e); }
          if (!validRecord(next)) return fail(new AttemptStoreError('invalid', 'refusing to store a malformed attempt'));
          st.put(next);
          done(next);
        };
      });
    }
    get(operationId) {
      return tx(this.db, 'readonly', (st, done, fail) => {
        const g = st.get([this.uid, operationId]);
        g.onsuccess = () => { const r = g.result; if (r !== undefined && !validRecord(r)) return fail(new AttemptStoreError('corrupt', 'stored attempt ' + operationId + ' is malformed')); done(r || null); };
      });
    }
    all() {
      return tx(this.db, 'readonly', (st, done, fail) => {
        const g = st.getAll();
        g.onsuccess = () => {
          const rs = (g.result || []).filter((r) => r && r.ownerUid === this.uid);
          const bad = rs.find((r) => !validRecord(r));
          if (bad) return fail(new AttemptStoreError('corrupt', 'a stored attempt is malformed'));
          done(rs);
        };
      });
    }
    async unresolved() { return (await this.all()).filter((a) => !TERMINAL.includes(a.phase) || a.phase === 'integrityConflict'); }
    close() { try { this.db.close(); } catch (e) { /* ignore */ } }
  }

  // Rollback readiness for the whole device (every owner). Fails closed.
  async function rollbackReadiness(idbFactory) {
    let db;
    try { db = await openDatabase(idbFactory); } catch (e) { return { ready: false, error: e.code || String(e), blocking: [] }; }
    try {
      const rs = await tx(db, 'readonly', (st, done) => { const g = st.getAll(); g.onsuccess = () => done(g.result || []); });
      const blocking = [];
      for (const r of rs) {
        if (!validRecord(r)) blocking.push({ corrupt: true, owner: r && r.ownerUid, operationId: r && r.operationId });
        else if (!TERMINAL.includes(r.phase) || r.phase === 'integrityConflict') blocking.push({ owner: r.ownerUid, operationId: r.operationId, type: r.type, phase: r.phase });
      }
      return { ready: blocking.length === 0, blocking };
    } catch (e) { return { ready: false, error: e.code || String(e), blocking: [] }; }
    finally { try { db.close(); } catch (e) { /* ignore */ } }
  }
  // Finish attempts definitively not committed (fenced) and not yet replaced
  // by Save workout again, for every owner. Spec 9.6: rollback is not ready
  // while an open or recoverable workout still holds one (the caller checks
  // the drafts). Fails closed (throws) like rollbackReadiness.
  async function fencedFinishes(idbFactory) {
    const db = await openDatabase(idbFactory);
    try {
      const rs = await tx(db, 'readonly', (st, done) => { const g = st.getAll(); g.onsuccess = () => done(g.result || []); });
      return rs.filter((r) => validRecord(r) && r.type === 'runFinish' && r.phase === 'notCommitted' && !r.replacedBy && r.pkg && r.pkg.workoutId)
        .map((r) => ({ owner: r.ownerUid, operationId: r.operationId, workoutId: r.pkg.workoutId, name: (r.pkg.workout && r.pkg.workout.name) || null }));
    } finally { try { db.close(); } catch (e) { /* ignore */ } }
  }
  // Test helper: write a raw value (e.g. a corrupt record) bypassing validation.
  async function rawPut(idbFactory, value) { const db = await openDatabase(idbFactory); try { await tx(db, 'readwrite', (st, done) => { st.put(value); done(true); }); } finally { db.close(); } }

  const api = { AttemptStore, AttemptStoreError, rollbackReadiness, fencedFinishes, rawPut, validRecord, TERMINAL, PHASES, DB_NAME, STORE, _reqP: reqP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.IronlogAttemptStore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ---- Part 2. Attempts on the real persistence functions.
//
// Outcome model (spec 9.4, I9):
//   committed          a receipt that passes exact evidence validation
//   notCommitted       a fence that passes exact evidence validation (written by
//                      this send, by Stop, or found on Check Status)
//   integrityConflict  any other document at the operation id
//   unconfirmed        everything else -- no receipt found, refusals,
//                      timeouts, lost acknowledgements, unreadable reads
// Every phase change is one attempt-store transaction; a request is sent only
// after the 'sending' record has been committed. If the store can't be used,
// nothing is sent.
(function (root) {
  'use strict';
  var TYPES = { choice: 'runProgressionChooseWorkingLoad', edit: 'runProgressionReferenceEdit', finish: 'runFinish' };
  var TERMINAL = ['committed', 'notCommitted', 'integrityConflict'];

  function storeApi() {
    if (typeof module !== 'undefined' && module.exports && module.exports.AttemptStore) return module.exports;
    return root.IronlogAttemptStore;
  }
  // persistence: the fsPlanRunPersistence surface. idb: an IndexedDB factory.
  // uid(): the signed-in owner. newOperationId(): planRunNewOperationId.
  function createPlanRunAttempts(opts) {
    var P = opts.persistence, S = storeApi();
    var stores = {};
    function storeFor(owner) { if (!stores[owner]) stores[owner] = S.AttemptStore.open(opts.idb, owner); return stores[owner]; }
    function now() { return Date.now(); }
    async function record(a, patch) { var s = await storeFor(a.ownerUid); return s.put(Object.assign({}, a, patch)); }
    async function current(a) {
      var s = await storeFor(a.ownerUid); var r = await s.get(a.operationId);
      if (!r) { var e = new Error('attempt not found in the store'); e.code = 'attemptMissing'; throw e; }
      return r;
    }
    function keyOf(type, pkg) { return type === TYPES.finish ? pkg.workoutId : pkg.stateKind + '_' + pkg.stateId; }
    async function guardNoUnresolved(owner, type, key) {
      var s = await storeFor(owner);
      var open = (await s.unresolved()).filter(function (x) { return x.type === type && keyOf(x.type, x.pkg) === key; });
      if (open.length) { var e = new Error('unresolvedAttemptExists: ' + open[0].operationId + ' is ' + open[0].phase); e.code = 'unresolvedAttemptExists'; e.attempt = open[0]; throw e; }
    }
    // PHASE 2B: `request` (optional) is kept in the attempt's IMMUTABLE part
    // (the store's merge refuses any change to it), so a Retry sends exactly
    // the same companion data as the first send. Used only for a correction
    // carry-forward: { correctionLink: <link spec> }.
    async function prepare(type, pkg, extra, request) {
      await guardNoUnresolved(pkg.ownerUid, type, keyOf(type, pkg));
      var a = Object.assign({ ownerUid: pkg.ownerUid, operationId: pkg.operationId, type: type, pkg: pkg,
        hash: P.fsPlanRunAttemptPackageHash(pkg), phase: 'prepared', createdAt: now() }, extra || {});
      if (request) a.request = request;
      return (await storeFor(pkg.ownerUid)).put(a); // resolves only once the record is committed
    }
    // The operation id is created here, when the person taps the button, and is
    // part of the immutable prepared package (spec 3.2 / 5.2).
    function prepareChoice(p) {
      var uid = opts.uid();
      return prepare(TYPES.choice, { operationId: opts.newOperationId(), ownerUid: uid, planRunId: p.planRunId, stateKind: p.stateKind, stateId: p.stateId,
        ruleOrSeriesId: p.ruleOrSeriesId, workoutId: p.workoutId, finishOperationId: p.finishOperationId, chosen: p.chosen, expectedHeadChangeCount: 0 });
    }
    // RELEASE C: `extra` -- the workout, row and refill facts of the logger
    // control -- is kept in the attempt record beside (never inside) the
    // exact server package, so it is not hashed or sent.
    function prepareEdit(p, extra, request) {
      var uid = opts.uid();
      var c = root.planRunCanonicalJson || (typeof planRunCanonicalJson !== 'undefined' ? planRunCanonicalJson : null);
      if (c && c(p.newValue) === c(p.expectedBefore.currentValue)) return Promise.resolve({ unchanged: true });
      return prepare(TYPES.edit, { operationId: opts.newOperationId(), ownerUid: uid, planRunId: p.planRunId, stateKind: p.stateKind, stateId: p.stateId,
        ruleOrSeriesId: p.ruleOrSeriesId, newValue: p.newValue, expectedBefore: p.expectedBefore }, extra, request);
    }
    // Finish: the real Finish package (it already carries its operation id).
    function prepareFinish(finishPkg, extra) { return prepare(TYPES.finish, finishPkg, extra); }

    function phaseOfResult(type, res) {
      var o = res && res.outcome;
      if (o === 'committed') return { phase: 'committed', reason: 'thisSend' };
      if (o === 'alreadyCommitted') return type === TYPES.finish && res.packageHashVerified !== true ? null : { phase: 'committed', reason: 'receipt' };
      if (o === 'notEligible' || o === 'conflict') return { phase: 'notCommitted', reason: o === 'conflict' ? 'conflict' : 'notEligible', detail: res.reason };
      if (o === 'alreadyFenced' || o === 'fenced') return { phase: 'notCommitted', reason: res.reason };
      if (o === 'integrityConflict' && type !== TYPES.finish) return { phase: 'integrityConflict', reason: res.reason };
      return null; // anything else: ask the server (a Finish may have met a fence)
    }
    function call(type, pkg, request) {
      if (type === TYPES.choice) return P.fsPlanRunChooseWorkingLoad(pkg);
      if (type === TYPES.edit && request && request.correctionLink) return P.fsPlanRunCarryCorrectionValue(pkg, request.correctionLink);
      if (type === TYPES.edit) return P.fsPlanRunEditReference(pkg);
      return P.fsPlanRunFinish(pkg);
    }
    async function recordOrReport(a, patch) {
      try { return await record(a, patch); }
      catch (e) { return Object.assign({}, a, patch, { storeError: e.code || String(e), phase: TERMINAL.indexOf(patch.phase) !== -1 ? patch.phase : 'unconfirmed' }); }
    }
    // Send (first send and Retry are the same call: same id, same package).
    async function send(a0) {
      var a;
      try { a = await current(a0); } catch (e) { return { phase: 'blocked', reason: 'storeUnavailable', error: e.code || String(e) }; }
      if (TERMINAL.indexOf(a.phase) !== -1) return a;
      try { a = await record(a, { phase: 'sending', lastSendAt: now() }); }
      catch (e) { return { phase: 'blocked', reason: 'storeUnavailable', error: e.code || String(e), operationId: a.operationId }; }
      var o, res;
      try { res = await call(a.type, a.pkg, a.request); }
      catch (e) {
        // A refusal, timeout or lost acknowledgement proves nothing (spec 9.4).
        return recordOrReport(a, { phase: 'unconfirmed', reason: 'sendError', lastError: (e && (e.sdkCode || e.code)) || String(e), lastCheckedAt: now() });
      }
      o = await classify(a, res);
      return recordOrReport(a, Object.assign(o, { lastCheckedAt: now() }));
    }
    // The verified outcome model for one returned result (spec 9.4): only
    // this send's own commit (or a receipt whose package hash matches this
    // attempt exactly) is "committed"; only a fence at this attempt's id
    // (written by the same transaction for a choice/edit refusal, or by
    // Stop) is "not committed"; anything that conflicts is "needs review";
    // every other result -- a refusal of THIS call, a local preflight
    // failure, no receipt yet -- is "unconfirmed", because an earlier send of
    // the same immutable attempt may still commit. For a Finish, every result
    // other than its own commit is decided by the server evidence at the
    // attempt's id. CORRECTION ROUND: a Finish told "already committed" by a
    // package that is NOT this one, with no receipt of its own, is conflicting
    // evidence -> needs review (never "not saved").
    async function classify(a, res) {
      var o = phaseOfResult(a.type, res);
      if (!o) {
        var st = await statusOf(a);
        if (st.phase === 'unconfirmed' && a.type === TYPES.finish && res && res.outcome === 'alreadyCommitted') o = { phase: 'integrityConflict', reason: 'finishCommittedWithAnotherPackage' };
        else o = st.phase === 'unconfirmed' ? { phase: 'unconfirmed', reason: (res && res.outcome) || 'noResult', detail: res && res.reason } : st;
      }
      o.result = res && res.outcome;
      if (res && res.progressionDecision) o.progressionDecision = res.progressionDecision;
      if (res && res.progressionDecisions) o.progressionDecisions = res.progressionDecisions;
      return o;
    }
    // CORRECTION ROUND: the Finish screen sends through the logger's own Finish
    // code; it then records the outcome here with exactly the same model.
    async function settle(a0, res) {
      var a;
      try { a = await current(a0); } catch (e) { a = a0; }
      var o = await classify(a, res);
      return recordOrReport(a, Object.assign(o, { lastCheckedAt: now() }));
    }
    async function statusOf(a) {
      var r;
      try { r = await P.fsPlanRunCheckAttemptStatus({ type: a.type, pkg: a.pkg }); }
      catch (e) { return { phase: 'unconfirmed', reason: 'unreadable', lastError: (e && e.code) || String(e) }; }
      if (r.outcome === 'committed' || r.outcome === 'notCommitted' || r.outcome === 'integrityConflict') return { phase: r.outcome, reason: r.reason };
      return { phase: 'unconfirmed', reason: r.reason || r.outcome };
    }
    // Check Status: server reads only.
    async function checkStatus(a0) {
      var a; try { a = await current(a0); } catch (e) { a = a0; }
      var st = await statusOf(a);
      if (st.phase === 'unconfirmed' && TERMINAL.indexOf(a.phase) !== -1) st.phase = a.phase;
      return recordOrReport(a, Object.assign(st, { lastCheckedAt: now() }));
    }
    // Stop this save: fence the operation id (idempotent; repeatable).
    async function stop(a0) {
      var a;
      try { a = await current(a0); } catch (e) { return { phase: 'blocked', reason: 'storeUnavailable', error: e.code || String(e) }; }
      if (TERMINAL.indexOf(a.phase) !== -1) return a;
      try {
        var res = await P.fsPlanRunFenceAttempt({ type: a.type, pkg: a.pkg, reason: 'userStopped' });
        var o = phaseOfResult(a.type, res) || (res.outcome === 'integrityConflict' ? { phase: 'integrityConflict', reason: res.reason } : { phase: 'unconfirmed', reason: res.outcome });
        if (a.type === TYPES.finish && res.outcome === 'alreadyCommitted') o = await statusOf(a);
        return recordOrReport(a, Object.assign(o, { lastCheckedAt: now() }));
      } catch (e) {
        return recordOrReport(a, { phase: 'unconfirmed', reason: 'stopUnconfirmed', lastError: (e && (e.sdkCode || e.code)) || String(e), lastCheckedAt: now() });
      }
    }
    // Save again (Finish only): allowed ONLY after the earlier attempt is
    // definitively not committed. The new package gets a fresh operation id.
    async function prepareFinishReplacement(old, freshPkg) {
      var cur = await current(old);
      if (cur.phase !== 'notCommitted') throw new Error('replacement refused: earlier attempt is ' + cur.phase);
      if (freshPkg.operationId === cur.operationId || freshPkg.workoutId !== cur.pkg.workoutId) throw new Error('replacement refused: needs a fresh operation id for the same workout');
      var fresh = await prepare(TYPES.finish, freshPkg, { replaces: cur.operationId });
      await record(cur, { replacedBy: freshPkg.operationId });
      return fresh;
    }
    async function unresolved() { return (await storeFor(opts.uid())).unresolved(); }
    // RELEASE B: a Finish is sent by the logger's own (unchanged) Finish code;
    // it records each phase here through the same merge rules. Callers send
    // only after a 'sending' record has been committed.
    async function recordPhase(a0, patch) { var a = await current(a0); return record(a, Object.assign({}, patch, { lastCheckedAt: now() })); }
    async function get(owner, operationId) { return (await storeFor(owner)).get(operationId); }
    return { TYPES: TYPES, storeFor: storeFor, prepareChoice: prepareChoice, prepareEdit: prepareEdit, prepareFinish: prepareFinish,
      prepareFinishReplacement: prepareFinishReplacement, send: send, retry: send, checkStatus: checkStatus, stop: stop, unresolved: unresolved,
      recordPhase: recordPhase, get: get, settle: settle };
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports.createPlanRunAttempts = createPlanRunAttempts; module.exports.ATTEMPT_TYPES = TYPES; }
  else root.createPlanRunAttempts = createPlanRunAttempts;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// ---- Part 3 (RELEASE B). The app's attempt layer. --------------------------
// One instance for the page, bound to the signed-in owner through `uid()`.
// planRunAttemptsHoldUpdate() is read synchronously by the updater (C2
// 'referenceSave'): it reports the last device-wide check of unresolved
// Working Load choice (and, later, edit) attempts for ANY account on this
// device. The check is refreshed at start, after every attempt change, and
// every 15 seconds. It is released only when no such attempt is sending,
// unconfirmed or an integrity conflict -- never by a timeout or a reload.
// A store that can't be opened holds nothing (no attempt can have been made
// there); a malformed record holds (fails closed).
(function (root) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) return;   // browser only
  var api = null, holdCount = 0, lastReadiness = null, refreshing = null;
  function idb() { try { return root.indexedDB || null; } catch (e) { return null; } }
  function planRunAttemptsApi() {
    if (api) return api;
    if (typeof root.createPlanRunAttempts !== 'function' || typeof fsPlanRunPersistence === 'undefined') return null;
    api = root.createPlanRunAttempts({
      persistence: fsPlanRunPersistence, idb: idb(),
      uid: function () { return (typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || null; },
      newOperationId: function () { return typeof uid === 'function' ? uid() : 'id' + Date.now() + Math.random().toString(36).slice(2, 7); }
    });
    return api;
  }
  // `fresh`: the caller needs a result that started after now (Settings), so
  // an in-flight refresh is followed by a new one rather than reused.
  function planRunAttemptsRefreshHold(fresh) {
    if (refreshing) return fresh ? refreshing.then(function () { return planRunAttemptsRefreshHold(false); }) : refreshing;
    var S = root.IronlogAttemptStore;
    if (!S || !idb()) { holdCount = 0; lastReadiness = { ready: false, error: 'unavailable', blocking: [] }; return Promise.resolve(lastReadiness); }
    refreshing = S.rollbackReadiness(idb()).then(function (r) {
      // Spec 9.6: add the draft gate -- an open or recoverable workout whose
      // Finish was stopped (fenced) and not yet saved again blocks rollback.
      return draftGate().then(function (drafts) {
        if (!drafts.length) return r;
        return { ready: false, error: r.error, blocking: (r.blocking || []).concat(drafts) };
      }, function (e) {
        return { ready: false, error: r.error || 'draftCheck', blocking: r.blocking || [] };
      });
    }).then(function (r) {
      refreshing = null; lastReadiness = r;
      holdCount = (r.blocking || []).filter(function (b) { return b.corrupt || b.type === 'runProgressionChooseWorkingLoad' || b.type === 'runProgressionReferenceEdit'; }).length;
      if (r.error && r.error !== 'unavailable') holdCount = Math.max(holdCount, 1);
      if (typeof root.planRunPendingSavesRender === 'function') root.planRunPendingSavesRender();
      if (typeof root.planRunRefEditOnAttemptsChanged === 'function') { try { root.planRunRefEditOnAttemptsChanged(); } catch (e) { /* display only */ } }
      return r;
    }, function () { refreshing = null; return lastReadiness; });
    return refreshing;
  }
  // Every device-wide fenced, unreplaced Finish whose workout is still open
  // here or kept as its owner's recovery draft. Nothing is deleted or changed.
  var DRAFT_PREFIX = 'ironlog.activeWorkoutDraft:';
  function draftGate() {
    var S = root.IronlogAttemptStore;
    return S.fencedFinishes(idb()).then(function (fenced) {
      var out = [];
      if (!fenced.length) return out;
      // Storage that can't be reached (access throws, or no storage object)
      // only means the recovery copy can't be checked right now -- not that
      // none exists -- so it blocks below (fails closed, as getItem() does).
      var ls = null, lsUnavailable = false;
      try { ls = root.localStorage || null; } catch (e) { ls = null; }
      if (!ls) lsUnavailable = true;
      var cw = (typeof currentWorkout !== 'undefined' && currentWorkout && !currentWorkout._isEdit) ? currentWorkout : null;
      var cwOwner = (typeof awDraftOwnerUid !== 'undefined' && awDraftOwnerUid) || ((typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || null);
      fenced.forEach(function (f) {
        var open = !!(cw && cw.id === f.workoutId && cwOwner === f.owner);
        var draft = false, unreadable = lsUnavailable;
        if (ls) {
          var raw = null;
          try { raw = ls.getItem(DRAFT_PREFIX + f.owner); } catch (e) { unreadable = true; }
          if (raw) {
            var wid = null;
            try { var d = JSON.parse(raw); wid = d && d.workoutId; } catch (e) { unreadable = true; }
            if (wid === f.workoutId) draft = true;
          }
        }
        if (open || draft || unreadable) out.push({ owner: f.owner, operationId: f.operationId, type: 'runFinish', phase: 'fencedDraft', workoutId: f.workoutId, name: f.name, open: open, draft: draft, unreadable: unreadable && !open && !draft });
      });
      return out;
    });
  }
  function planRunAttemptsHoldUpdate() { return holdCount > 0; }
  function planRunAttemptsLastReadiness() { return lastReadiness; }
  root.planRunAttemptsApi = planRunAttemptsApi;
  root.planRunAttemptsRefreshHold = planRunAttemptsRefreshHold;
  root.planRunAttemptsHoldUpdate = planRunAttemptsHoldUpdate;
  root.planRunAttemptsLastReadiness = planRunAttemptsLastReadiness;
  try { planRunAttemptsRefreshHold(); setInterval(planRunAttemptsRefreshHold, 15000); } catch (e) { /* the next refresh tries again */ }
})(typeof globalThis !== 'undefined' ? globalThis : this);
