/*
 * sync.js - 클라우드 동기화 "구조" (지금은 연결된 서비스 없이 로컬 전용으로 동작)
 *
 * 핵심 규칙
 *  1) 모든 기록(내역)은 id, updatedAt(수정 시각, ms)을 가진다.
 *  2) 삭제는 기록을 지우지 않고 { id, deleted:true, updatedAt } "삭제 표시"로 남긴다.
 *  3) 같은 id가 둘 이상이면 updatedAt이 큰 쪽이 이긴다(newerOf). 같으면 삭제 표시가 이긴다.
 *  4) 분류·카드 목록(settings)은 문서 하나로 보고 같은 규칙으로 합친다.
 *  5) 이 기기에서 바뀐 기록은 "dirty" 목록에 쌓이고, 서버로 보낸 뒤에만 지운다.
 *
 * 나중에 서비스를 붙이려면 아래 규격(provider)을 만족하는 객체 하나만 만들어
 *   GagyebuSync.setProvider(provider)
 * 를 호출하면 된다. 앱 화면 코드는 바꿀 필요가 없다.
 *
 *   provider = {
 *     name: "supabase",                       // 서비스 이름(저장소 구분용)
 *     async pull(cursor) {                    // cursor: 지난번에 받은 위치(처음엔 null)
 *       return { records: [...], settings: {...}|null, cursor: "..." };
 *     },
 *     async push({ records, settings }) {     // 이 기기에서 바뀐 것만 전달
 *       return {};                            // 성공하면 그냥 반환, 실패하면 throw
 *     }
 *   }
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.GagyebuSync = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function ts(r) { return r && typeof r.updatedAt === "number" ? r.updatedAt : 0; }

  // 둘 중 이긴 기록을 돌려준다 (돌려주는 것은 a 또는 b 그 자체)
  function newerOf(a, b) {
    if (!a) return b;
    if (!b) return a;
    var ta = ts(a), tb = ts(b);
    if (ta !== tb) return ta > tb ? a : b;
    if (!!a.deleted !== !!b.deleted) return a.deleted ? a : b;
    return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
  }

  function indexById(list) {
    var m = {};
    list.forEach(function (r) { m[r.id] = r; });
    return m;
  }

  // 서비스 하나와 로컬 저장소를 맞추는 엔진
  function createEngine(opts) {
    var S = opts.store, P = opts.provider;
    var base = "sync:" + P.name + ":";

    return {
      sync: async function () {
        var cursor = await S.getMeta(base + "cursor");
        var pulled = (await P.pull(cursor)) || {};

        // 1) 서버에서 받은 것을 로컬과 합친다
        var local = indexById(await S.getAllRecords());
        var write = [], fromRemote = {};
        (pulled.records || []).forEach(function (r) {
          if (!r || typeof r.id !== "string") return;
          var l = local[r.id];
          var w = newerOf(l, r);
          if (w !== l) { write.push(w); local[r.id] = w; fromRemote[r.id] = true; }
        });
        if (write.length) await S.putItems(write); // dirty 표시 없이 저장(서버에서 온 것이므로)

        var ls = await S.getSettings(), settingsApplied = false;
        if (pulled.settings && ts(pulled.settings) > ts(ls)) {
          await S.putSettings(pulled.settings);
          ls = pulled.settings;
          settingsApplied = true;
        }

        // 2) 이 기기에서 바뀐 것만 서버로 보낸다
        var dirty = await S.getDirty();
        var stale = dirty.filter(function (d) { return fromRemote[d.id]; }); // 서버 쪽이 이긴 것은 다시 보내지 않음
        var toPush = dirty.filter(function (d) { return !fromRemote[d.id]; });
        var recs = toPush.map(function (d) { return local[d.id]; }).filter(Boolean);
        var sd = await S.getSettingsDirty();
        var pushSettings = sd && ls && !settingsApplied ? ls : null;
        if (recs.length || pushSettings) {
          await P.push({ records: recs, settings: pushSettings });
        }
        await S.clearDirty(toPush.concat(stale));
        if (pushSettings) await S.clearSettingsDirty(ts(pushSettings));
        if (settingsApplied) await S.clearSettingsDirty(Infinity);

        if (pulled.cursor !== undefined) await S.setMeta(base + "cursor", pulled.cursor);
        return { applied: write.length + (settingsApplied ? 1 : 0), pushed: recs.length + (pushSettings ? 1 : 0) };
      }
    };
  }

  // ---- 브라우저에서 쓰는 한 개의 동기화 연결 ----
  var G = { store: null, provider: null, engine: null, onApplied: null, timer: null, running: false, again: false, status: { state: "off" } };

  function rebuild() {
    G.engine = G.store && G.provider ? createEngine({ store: G.store, provider: G.provider }) : null;
    if (!G.engine) G.status = { state: "off" };
  }
  function attach(o) { G.store = o.store; G.onApplied = o.onApplied || null; rebuild(); }
  function setProvider(p) { G.provider = p; rebuild(); if (G.engine) syncNow(); }
  function changed() {
    if (!G.engine) return;
    clearTimeout(G.timer);
    G.timer = setTimeout(syncNow, 1500);
  }
  function syncNow() {
    if (!G.engine) return Promise.resolve(null);
    if (G.running) { G.again = true; return Promise.resolve(null); }
    G.running = true;
    G.status = { state: "syncing" };
    return G.engine.sync().then(function (r) {
      G.status = { state: "ok", at: Date.now(), applied: r.applied, pushed: r.pushed };
      if (r.applied && G.onApplied) return G.onApplied(r);
    }, function (e) {
      G.status = { state: "error", message: String((e && e.message) || e) };
    }).then(function () {
      G.running = false;
      if (G.again) { G.again = false; return syncNow(); }
    });
  }
  function status() { return G.status; }

  if (typeof window !== "undefined") {
    window.addEventListener("online", function () { syncNow(); });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) syncNow(); });
  }

  return { newerOf: newerOf, createEngine: createEngine, attach: attach, setProvider: setProvider, changed: changed, syncNow: syncNow, status: status };
});
