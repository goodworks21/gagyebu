/*
 * storage.js - 이 기기 안에 데이터를 저장하는 부품 (IndexedDB)
 *
 * 앱 화면 코드는 이 파일의 "저장소 규격"만 알면 된다. 그래서 나중에 저장 방식을 바꾸거나
 * 클라우드 부품을 붙여도 화면 코드는 그대로다.
 *
 * 저장소 규격 (모든 메서드는 Promise를 돌려준다)
 *   getAllRecords()              내역 전부(삭제 표시 포함)
 *   putItems(list, {dirty})      내역 저장. dirty:true 이면 "이 기기에서 바뀐 것"으로 표시
 *   getSettings() / putSettings(s, {dirty})   분류·카드 목록(문서 1개)
 *   getMeta(key) / setMeta(key, value)        작은 설정값
 *   getDirty() / clearDirty(entries)          서버로 아직 못 보낸 내역
 *   getSettingsDirty() / clearSettingsDirty(ts)
 *
 * 저장 위치: IndexedDB "gagyebu" (안 되면 localStorage, 그것도 안 되면 메모리)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.GagyebuStorage = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var DB_NAME = "gagyebu";

  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

  // ---- 공통: dirty 처리 규칙 (세 가지 저장소가 같은 규칙을 쓴다) ----
  function sameOrOlder(entry, ts) { return entry && entry.updatedAt <= ts; }

  // ---- 메모리 저장소 (시험용, 또는 최후의 대비책) ----
  function createMemoryStore() {
    var items = {}, kv = {}, dirty = {};
    return {
      kind: "memory",
      getAllRecords: function () { return Promise.resolve(Object.keys(items).map(function (k) { return clone(items[k]); })); },
      putItems: function (list, o) {
        list.forEach(function (r) {
          items[r.id] = clone(r);
          if (o && o.dirty) dirty[r.id] = { id: r.id, updatedAt: r.updatedAt || 0 };
        });
        return Promise.resolve();
      },
      getSettings: function () { return Promise.resolve(clone(kv.settings) || null); },
      putSettings: function (s, o) {
        kv.settings = clone(s);
        if (o && o.dirty) kv.settingsDirty = s.updatedAt || 0;
        return Promise.resolve();
      },
      getMeta: function (k) { var v = kv["meta:" + k]; return Promise.resolve(v === undefined ? null : clone(v)); },
      setMeta: function (k, v) { kv["meta:" + k] = clone(v); return Promise.resolve(); },
      getDirty: function () { return Promise.resolve(Object.keys(dirty).map(function (k) { return clone(dirty[k]); })); },
      clearDirty: function (entries) {
        entries.forEach(function (e) { if (dirty[e.id] && dirty[e.id].updatedAt === e.updatedAt) delete dirty[e.id]; });
        return Promise.resolve();
      },
      getSettingsDirty: function () { return Promise.resolve(kv.settingsDirty === undefined ? null : kv.settingsDirty); },
      clearSettingsDirty: function (ts) {
        if (kv.settingsDirty !== undefined && kv.settingsDirty <= ts) delete kv.settingsDirty;
        return Promise.resolve();
      }
    };
  }

  // ---- localStorage 저장소 (IndexedDB를 쓸 수 없을 때) ----
  function createLocalStorageStore() {
    var P = "gagyebu2:";
    try { localStorage.setItem(P + "probe", "1"); localStorage.removeItem(P + "probe"); } catch (e) { return null; }
    function load(k, d) { try { var s = localStorage.getItem(P + k); return s ? JSON.parse(s) : d; } catch (e) { return d; } }
    function save(k, v) { localStorage.setItem(P + k, JSON.stringify(v)); }
    return {
      kind: "localstorage",
      getAllRecords: function () { var m = load("items", {}); return Promise.resolve(Object.keys(m).map(function (k) { return m[k]; })); },
      putItems: function (list, o) {
        return new Promise(function (res, rej) {
          try {
            var m = load("items", {}), d = load("dirty", {});
            list.forEach(function (r) {
              m[r.id] = r;
              if (o && o.dirty) d[r.id] = { id: r.id, updatedAt: r.updatedAt || 0 };
            });
            save("items", m); save("dirty", d); res();
          } catch (e) { rej(e); }
        });
      },
      getSettings: function () { return Promise.resolve(load("settings", null)); },
      putSettings: function (s, o) {
        return new Promise(function (res, rej) {
          try { save("settings", s); if (o && o.dirty) save("settingsDirty", s.updatedAt || 0); res(); } catch (e) { rej(e); }
        });
      },
      getMeta: function (k) { return Promise.resolve(load("meta:" + k, null)); },
      setMeta: function (k, v) { try { save("meta:" + k, v); } catch (e) { return Promise.reject(e); } return Promise.resolve(); },
      getDirty: function () { var d = load("dirty", {}); return Promise.resolve(Object.keys(d).map(function (k) { return d[k]; })); },
      clearDirty: function (entries) {
        var d = load("dirty", {});
        entries.forEach(function (e) { if (d[e.id] && d[e.id].updatedAt === e.updatedAt) delete d[e.id]; });
        save("dirty", d); return Promise.resolve();
      },
      getSettingsDirty: function () { return Promise.resolve(load("settingsDirty", null)); },
      clearSettingsDirty: function (ts) {
        var v = load("settingsDirty", null);
        if (v !== null && v <= ts) localStorage.removeItem(P + "settingsDirty");
        return Promise.resolve();
      }
    };
  }

  // ---- IndexedDB 저장소 ----
  function idbOpen() {
    return new Promise(function (resolve, reject) {
      var req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
      var timer = setTimeout(function () { reject(new Error("IndexedDB timeout")); }, 4000);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("items")) db.createObjectStore("items", { keyPath: "id" });
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv", { keyPath: "key" });
        if (!db.objectStoreNames.contains("dirty")) db.createObjectStore("dirty", { keyPath: "id" });
      };
      req.onsuccess = function () { clearTimeout(timer); resolve(req.result); };
      req.onerror = function () { clearTimeout(timer); reject(req.error); };
      req.onblocked = function () { clearTimeout(timer); reject(new Error("IndexedDB blocked")); };
    });
  }

  function createIdbStore(db) {
    function run(stores, mode, fn) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(stores, mode), out;
        t.oncomplete = function () {
          resolve(out && typeof out === "object" && "result" in out && typeof IDBRequest !== "undefined" && out instanceof IDBRequest ? out.result : out);
        };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error || new Error("aborted")); };
        out = fn(t);
      });
    }
    function getKv(key) {
      return run("kv", "readonly", function (t) { return t.objectStore("kv").get(key); }).then(function (r) { return r ? r.value : null; });
    }
    function setKv(key, value) {
      return run("kv", "readwrite", function (t) { t.objectStore("kv").put({ key: key, value: value }); });
    }
    return {
      kind: "indexeddb",
      getAllRecords: function () { return run("items", "readonly", function (t) { return t.objectStore("items").getAll(); }); },
      putItems: function (list, o) {
        return run(["items", "dirty"], "readwrite", function (t) {
          var si = t.objectStore("items"), sd = t.objectStore("dirty");
          list.forEach(function (r) {
            si.put(r);
            if (o && o.dirty) sd.put({ id: r.id, updatedAt: r.updatedAt || 0 });
          });
        });
      },
      getSettings: function () { return getKv("settings"); },
      putSettings: function (s, o) {
        return run("kv", "readwrite", function (t) {
          var st = t.objectStore("kv");
          st.put({ key: "settings", value: s });
          if (o && o.dirty) st.put({ key: "settingsDirty", value: s.updatedAt || 0 });
        });
      },
      getMeta: function (k) { return getKv("meta:" + k); },
      setMeta: function (k, v) { return setKv("meta:" + k, v); },
      getDirty: function () { return run("dirty", "readonly", function (t) { return t.objectStore("dirty").getAll(); }); },
      clearDirty: function (entries) {
        if (!entries.length) return Promise.resolve();
        return run("dirty", "readwrite", function (t) {
          var s = t.objectStore("dirty");
          entries.forEach(function (e) {
            var g = s.get(e.id);
            g.onsuccess = function () { if (g.result && g.result.updatedAt === e.updatedAt) s.delete(e.id); };
          });
        });
      },
      getSettingsDirty: function () { return getKv("settingsDirty"); },
      clearSettingsDirty: function (ts) {
        return run("kv", "readwrite", function (t) {
          var s = t.objectStore("kv"), g = s.get("settingsDirty");
          g.onsuccess = function () { if (g.result && g.result.value <= ts) s.delete("settingsDirty"); };
        });
      }
    };
  }

  function open() {
    if (typeof indexedDB === "undefined") return Promise.resolve(createLocalStorageStore() || createMemoryStore());
    return idbOpen().then(createIdbStore).catch(function () { return createLocalStorageStore() || createMemoryStore(); });
  }

  return { open: open, createMemoryStore: createMemoryStore, sameOrOlder: sameOrOlder };
});
