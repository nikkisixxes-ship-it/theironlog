// R2 (rev 1): the PLAN save's heavy, pure work runs here, off the page's main
// thread: building the format-3 package and checking it with the reader's own
// validator (C10), and turning an acknowledged save into the next base (C6).
// The SAME app-plan.js functions run here as on the page; this file adds only
// the message plumbing. Firestore is never used here: the page still reads,
// commits and acknowledges every save exactly as before.
//
// Loaded twice:
//   * by index.html as an ordinary script: it only records its own URL;
//   * as a dedicated Worker: it loads app-plan.js from the same release folder.
(function () {
  'use strict';
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    var me = document.currentScript;
    window.PLAN_SAVE_WORKER_URL = me && me.src ? me.src : null;
    return;
  }
  /* global importScripts, self */
  importScripts(self.location.href.replace(/plan-save-worker\.js(\?.*)?$/, 'app-plan.js'));

  var BASE_FIELDS = ['headRevisionId', 'templateId', 'templateSubject', 'priorRevisionsBySubjectId', 'priorChildHeadsBySubjectId',
    'priorAssignmentSubjectIds', 'priorManifestFormat', 'manifestChunks', 'writerGateways', 'schemaAuthority'];
  var bases = {};          // token -> worker copy of the fields of the base a save needs
  var building = {};       // token -> base being received
  var attempts = {};       // operationId -> { pkg, session, token }
  var tokenSeq = 0;

  // The page only commits the package: it needs the writes, the read plan and
  // the chunks it may have to validate for reuse -- not every graph entry.
  // (The full package stays here for the acknowledgement step.)
  function slimForPage(pkg) {
    var planned = {}; (pkg.readPlan.chunkRefs || []).forEach(function (r) { planned[r.chunkId] = true; });
    var graph = { slim: true, manifest: pkg.graph.manifest, chunks: pkg.graph.chunks.filter(function (c) { return planned[c.chunkId]; }), entries: [], revisionsBySubjectId: {} };
    return Object.assign({}, pkg, { graph: graph });
  }
  function workerBaseOf(cb) { var o = {}; BASE_FIELDS.forEach(function (k) { o[k] = cb[k]; }); return o; }
  function reply(id, payload) { self.postMessage(Object.assign({ id: id }, payload)); }
  function fail(id, e) { reply(id, { error: { message: e && e.message ? e.message : String(e), name: e && e.name || 'Error' } }); }

  // A large result goes back in parts so the page never has one long task
  // reading it: each field of the base, and the big maps in slices.
  function sendInParts(id, cb) {
    var keys = Object.keys(cb);
    keys.forEach(function (k) {
      var v = cb[k];
      if (k === 'priorRevisionsBySubjectId' || k === 'priorChildHeadsBySubjectId' || k === 'writerGateways') {
        var ids = Object.keys(v || {}), step = 400;
        if (!ids.length) reply(id, { part: { field: k, map: {} } });
        for (var i = 0; i < ids.length; i += step) {
          var slice = {}; ids.slice(i, i + step).forEach(function (s) { slice[s] = v[s]; });
          reply(id, { part: { field: k, map: slice } });
        }
      } else if (k === 'manifestChunks' && Array.isArray(v)) {
        if (!v.length) reply(id, { part: { field: k, list: [] } });
        for (var c = 0; c < v.length; c += 6) reply(id, { part: { field: k, list: v.slice(c, c + 6) } });
      } else if (k === 'canonicalGraph' && v && typeof v === 'object') {
        Object.keys(v).forEach(function (gk) { reply(id, { part: { field: k, sub: gk, value: v[gk] } }); });
      } else {
        reply(id, { part: { field: k, value: v } });
      }
    });
  }

  self.onmessage = function (e) {
    var m = e.data || {};
    try {
      if (m.type === 'baseBegin') { building[m.token] = Object.assign({}, m.light); return; }
      if (m.type === 'basePart') {
        var b = building[m.token]; if (!b) return;
        if (m.map) b[m.field] = Object.assign(b[m.field] || {}, m.map);
        else if (m.list) b[m.field] = (b[m.field] || []).concat(m.list);
        else b[m.field] = m.value;
        return;
      }
      if (m.type === 'baseEnd') { if (building[m.token]) { bases = {}; bases[m.token] = building[m.token]; delete building[m.token]; } reply(m.id, { ok: true }); return; }
      if (m.type === 'build') {
        var base = bases[m.token];
        if (!m.baseless && !base) { reply(m.id, { missingBase: true }); return; }
        var es = planAdaptCanonicalDraftToEditorState(m.editorDraft);
        if (!m.baseless) es._priorCanonicalBase = base;
        if (m.pendingLineage) es._pendingDuplicationLineage = m.pendingLineage;
        var ctx = { ownerUid: m.ctx.ownerUid, actorUid: m.ctx.actorUid, deviceId: m.ctx.deviceId, sessionId: m.ctx.sessionId, allocateId: planDefaultIdAllocator };
        var built = planBuildCanonicalSaveAttempt(es, ctx);
        if (built.ok && built.package && built.package.operation) {
          attempts = {};   // only the latest attempt can be acknowledged
          attempts[built.package.operation.operationId] = { pkg: built.package, session: built.selfCheckedSession || null, token: m.token || null, base: base || null };
        }
        reply(m.id, { result: { ok: built.ok, status: built.status, blockReason: built.blockReason, details: built.details, draft: built.draft, package: built.package ? slimForPage(built.package) : null, hasSession: !!built.selfCheckedSession } });
        return;
      }
      if (m.type === 'ack') {
        var at = attempts[m.operationId];
        if (!at) { reply(m.id, { done: true, session: null, reason: 'unknownAttempt' }); return; }
        var session = planM3BuildAcknowledgedEditSession(at.pkg, at.base, m.ackGateway, m.reusedChunkIds, { reusedChunks: m.reusedChunks || [], reusedChunkWriterGateways: m.reusedChunkWriterGateways || {} }, at.session);
        delete attempts[m.operationId];
        if (!session) { reply(m.id, { done: true, session: null, reason: (typeof planM3LastAckFallback !== 'undefined' && planM3LastAckFallback) ? planM3LastAckFallback.reason : 'refused' }); return; }
        var token = 'w' + (++tokenSeq) + ':' + session.canonicalBase.headRevisionId;
        bases = {}; bases[token] = workerBaseOf(session.canonicalBase);
        sendInParts(m.id, session.canonicalBase);
        reply(m.id, { done: true, session: { outcome: session.outcome, readerState: session.readerState, draft: session.draft }, token: token });
        return;
      }
      // The verified open's pure step (planBuildCanonicalTemplateEditSession),
      // on documents the page already read and sent here in slices.
      if (m.type === 'esBegin') { building['es:' + m.key] = Object.assign({}, m.light, { docs: Object.assign({}, m.light.docs) }); return; }
      if (m.type === 'esPart') {
        var eb = building['es:' + m.key]; if (!eb) return;
        if (m.map) eb.docs[m.field] = Object.assign(eb.docs[m.field] || {}, m.map);
        else if (m.list) eb.docs[m.field] = (eb.docs[m.field] || []).concat(m.list);
        return;
      }
      if (m.type === 'esRun') {
        var input = building['es:' + m.key]; delete building['es:' + m.key];
        if (!input) { reply(m.id, { done: true, missing: true }); return; }
        var r = planBuildCanonicalTemplateEditSession(input);
        if (!r || r.outcome !== 'verifiedCurrent' || !r.canonicalBase) { reply(m.id, { done: true, result: r }); return; }
        var etok = 'w' + (++tokenSeq) + ':' + r.canonicalBase.headRevisionId;
        bases = {}; bases[etok] = workerBaseOf(r.canonicalBase);
        sendInParts(m.id, r.canonicalBase);
        reply(m.id, { done: true, session: { outcome: r.outcome, readerState: r.readerState, draft: r.draft }, token: etok });
        return;
      }
      if (m.type === 'dropBase') { bases = {}; building = {}; attempts = {}; reply(m.id, { ok: true }); return; }
    } catch (err) { fail(m.id, err); }
  };
})();
