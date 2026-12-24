/*
 * backup.js - 백업 파일 만들기 / 읽기 / 합치기 / 엑셀(CSV) 변환
 *
 * 백업 파일(JSON) 모양
 *   {
 *     "app": "gagyebu", "version": 2, "exportedAt": 1764900000000,
 *     "items":      [ { id, type, date, cat, amt, memo, pay, card, inst, instN, grp, updatedAt } ],
 *     "tombstones": [ { id, deleted:true, updatedAt } ],      // 지운 내역 표시(동기화용)
 *     "settings":   { in:[...], out:[...], card:[...], updatedAt }
 *   }
 * 이전 앱(Claude 안의 가계부)이 내보낸 version 1 파일도 그대로 읽는다.
 *
 * 읽을 때는 모든 항목을 검사해서 규칙에 맞지 않는 것은 버린다(id는 영문·숫자·-·_ 만 허용 등).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./sync.js"));
  else root.GagyebuBackup = factory(root.GagyebuSync);
})(typeof self !== "undefined" ? self : this, function (Sync) {
  "use strict";

  var ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  var MAX_ITEMS = 200000;

  function isStr(v, max) { return typeof v === "string" && v.length <= max; }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function validDate(s) {
    if (typeof s !== "string" || !DATE_RE.test(s)) return false;
    var p = s.split("-").map(Number), d = new Date(p[0], p[1] - 1, p[2]);
    return d.getFullYear() === p[0] && d.getMonth() === p[1] - 1 && d.getDate() === p[2];
  }

  // 내역 하나를 검사해서 깨끗한 복사본을 돌려준다 (규칙에 안 맞으면 null)
  function cleanItem(x, fallbackTs) {
    if (!x || typeof x !== "object") return null;
    if (typeof x.id !== "string" || !ID_RE.test(x.id)) return null;
    if (x.type !== "in" && x.type !== "out") return null;
    if (!validDate(x.date)) return null;
    if (!isStr(x.cat, 40) || !x.cat) return null;
    var amt = Number(x.amt);
    if (!isFinite(amt) || amt <= 0 || amt > 1e12) return null;
    var o = {
      id: x.id, type: x.type, date: x.date, cat: x.cat, amt: Math.round(amt),
      memo: isStr(x.memo, 200) ? x.memo : "",
      updatedAt: isNum(x.updatedAt) ? x.updatedAt : (fallbackTs || 0)
    };
    if (x.type === "out") {
      if (x.pay && isStr(x.pay, 20)) {
        o.pay = x.pay;
        o.card = isStr(x.card, 40) ? x.card : "";
      }
      if (Number.isInteger(x.inst) && Number.isInteger(x.instN) && x.inst >= 1 && x.instN >= 2 && x.instN <= 60 && x.inst <= x.instN) {
        o.inst = x.inst; o.instN = x.instN;
      }
      if (typeof x.grp === "string" && ID_RE.test(x.grp)) o.grp = x.grp;
      if (Number.isInteger(x.rec) && Number.isInteger(x.recN) && x.recN >= 2 && x.recN <= 60 && x.rec >= 1 && x.rec <= x.recN && (x.recT === "m" || x.recT === "y")) {
        o.rec = x.rec; o.recN = x.recN; o.recT = x.recT;
      }
      if (typeof x.rg === "string" && ID_RE.test(x.rg) && Number.isInteger(x.rk) && x.rk >= 0 && (x.recT === "m" || x.recT === "y") && validDate(x.recStart)) {
        o.rg = x.rg; o.rk = x.rk; o.recT = x.recT; o.recStart = x.recStart;
        if (x.recEnd === true) o.recEnd = true;
      }
    }
    return o;
  }

  function cleanTomb(x, fallbackTs) {
    if (!x || typeof x.id !== "string" || !ID_RE.test(x.id)) return null;
    return { id: x.id, deleted: true, updatedAt: isNum(x.updatedAt) ? x.updatedAt : (fallbackTs || 0) };
  }

  function cleanList(a) {
    if (!Array.isArray(a) || !a.length) return null;
    for (var i = 0; i < a.length; i++) if (!isStr(a[i], 20) || !a[i]) return null;
    return a.slice();
  }

  // 분류·카드 목록 검사 (지출/수입 목록이 올바르지 않으면 null)
  function cleanSettings(s, fallbackTs) {
    if (!s || typeof s !== "object") return null;
    var i = cleanList(s.in), o = cleanList(s.out);
    if (!i || !o) return null;
    var out = { in: i, out: o, updatedAt: isNum(s.updatedAt) ? s.updatedAt : (fallbackTs || 0) };
    var c = cleanList(s.card);
    if (c) out.card = c;
    if (isNum(s.loan) && s.loan >= 0) out.loan = s.loan;
    var pv = cleanList(s.pay);
    if (pv && pv.indexOf("카드") >= 0) out.pay = pv;
    return out;
  }

  // 백업 파일 내용(글자)을 읽는다
  function parse(text) {
    var d;
    try { d = JSON.parse(text); } catch (e) {
      return { ok: false, error: "백업 내용을 읽을 수 없어요. 백업 파일(JSON)이 맞는지 확인하세요." };
    }
    if (Array.isArray(d)) d = { items: d };
    if (!d || typeof d !== "object" || !Array.isArray(d.items)) return { ok: false, error: "가계부 백업 형식이 아니에요." };
    if (d.app && d.app !== "gagyebu") return { ok: false, error: "다른 앱의 백업 파일이에요." };
    if (d.items.length > MAX_ITEMS) return { ok: false, error: "내역이 너무 많아요." };
    var exportedAt = isNum(d.exportedAt) ? d.exportedAt : 0;
    var items = [], tombs = [], seen = {}, skipped = 0;
    d.items.forEach(function (x) {
      var c = cleanItem(x, exportedAt);
      if (!c || seen[c.id]) { skipped++; return; }
      seen[c.id] = 1; items.push(c);
    });
    (Array.isArray(d.tombstones) ? d.tombstones : []).forEach(function (x) {
      var t = cleanTomb(x, exportedAt);
      if (t && !seen[t.id]) { seen[t.id] = 1; tombs.push(t); }
    });
    if (!items.length && !tombs.length && skipped) return { ok: false, error: "읽을 수 있는 내역이 없어요." };
    return { ok: true, data: { items: items, tombstones: tombs, settings: cleanSettings(d.settings, exportedAt), exportedAt: exportedAt, skipped: skipped } };
  }

  function copy(o) { return JSON.parse(JSON.stringify(o)); }

  // 지금 데이터로 백업 내용(객체)을 만든다
  function build(state, now) {
    return {
      app: "gagyebu", version: 2, exportedAt: now || Date.now(),
      items: state.items.map(copy),
      tombstones: (state.tombstones || []).map(copy),
      settings: state.settings ? copy(state.settings) : null
    };
  }

  function sameContent(a, b) {
    var x = copy(a), y = copy(b);
    delete x.updatedAt; delete y.updatedAt;
    return JSON.stringify(x, Object.keys(x).sort()) === JSON.stringify(y, Object.keys(y).sort());
  }

  /*
   * 합치기: 같은 id는 수정 시각이 더 최근인 쪽을 남긴다.
   * local = { records: { id: 기록 }, settings: 객체|null }
   */
  function planMerge(local, parsed) {
    var write = [], st = { added: 0, updated: 0, deleted: 0, kept: 0 };
    parsed.items.concat(parsed.tombstones).forEach(function (r) {
      var l = local.records[r.id], w = Sync.newerOf(l, r);
      if (w === l || (l && JSON.stringify(l) === JSON.stringify(r))) { st.kept++; return; }
      write.push(w);
      if (r.deleted) { if (l && !l.deleted) st.deleted++; else st.kept++; }
      else if (!l || l.deleted) st.added++;
      else st.updated++;
    });
    var settings = null;
    if (parsed.settings && (!local.settings || parsed.settings.updatedAt > (local.settings.updatedAt || 0))) settings = parsed.settings;
    return { items: write, settings: settings, stats: st };
  }

  /*
   * 모두 바꾸기: 백업에 있는 내역을 그대로 쓰고, 백업에 없는 현재 내역은 "삭제 표시"로 바꾼다.
   * (삭제 표시를 남겨야 나중에 다른 기기와 동기화해도 지운 내역이 되살아나지 않는다.)
   */
  function planReplace(local, parsed, stamp) {
    var write = [], st = { added: 0, updated: 0, deleted: 0, kept: 0 }, inBackup = {};
    parsed.items.forEach(function (r) {
      inBackup[r.id] = 1;
      var l = local.records[r.id];
      if (l && !l.deleted && sameContent(l, r)) { st.kept++; return; }
      var n = copy(r); n.updatedAt = stamp();
      write.push(n);
      if (l && !l.deleted) st.updated++; else st.added++;
    });
    Object.keys(local.records).forEach(function (id) {
      var l = local.records[id];
      if (l.deleted || inBackup[id]) return;
      write.push({ id: id, deleted: true, updatedAt: stamp() });
      st.deleted++;
    });
    var settings = null;
    if (parsed.settings) { settings = copy(parsed.settings); settings.updatedAt = stamp(); }
    return { items: write, settings: settings, stats: st };
  }

  // 엑셀에서 열 수 있는 CSV (맨 앞에 BOM을 붙여 한글이 깨지지 않게 함)
  function csvText(v) {
    var s = String(v == null ? "" : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // 엑셀 수식으로 실행되지 않게
    return csvCell(s);
  }
  function csvCell(s) { return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function toCsv(items) {
    var rows = items.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.id < b.id ? -1 : 1); });
    var lines = [["날짜", "구분", "분류", "금액", "지출방법", "카드", "할부", "메모"].join(",")];
    rows.forEach(function (i) {
      lines.push([
        i.date, i.type === "in" ? "수입" : "지출", csvText(i.cat), i.amt,
        i.pay ? ({ card: "카드", cash: "현금", bank: "계좌이체", cashdg: "현금(당근)", cashnp: "현금(Npay)" }[i.pay] || i.pay) : "",
        csvText(i.card || ""),
        i.inst && i.instN ? i.inst + "/" + i.instN : "",
        csvText(i.memo || "")
      ].join(","));
    });
    return "﻿" + lines.join("\r\n") + "\r\n";
  }

  return { cleanItem: cleanItem, cleanSettings: cleanSettings, parse: parse, build: build, planMerge: planMerge, planReplace: planReplace, toCsv: toCsv };
});
