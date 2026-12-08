/* =========================================================
   sync.js — المزامنة بين الموبايلات على Supabase
   ---------------------------------------------------------
   التطبيق بيفتح على الكاشير طول: مفيش تسجيل دخول.
   كل جهاز بيشيل معاه مفتاح المحل (shopId) من supabase-config.js،
   وكل صف في قاعدة البيانات مربوط بالمفتاح ده، فالجهاز بيشوف
   ويعدّل بيانات المحل بس.

   - 4 جداول: products | sales | damaged | reps
     كل صف: id (text), shop_id (text), data (jsonb),
            deleted (bool), updated_at (bigint)
   - الجديد بيظهر على التاني خلال ثواني (مزامنة دورية + عند
     رجوع النت أو فتح الشاشة).
   - أوفلاين: كل حاجة بتتحفظ محليًا وبتترفع لما النت يرجع.
   ========================================================= */
(function () {
  'use strict';

  var cfg = window.BARAKA_SUPABASE;
  var DB = window.BarakaDB;

  /* لو مفيش إعدادات التطبيق بيفضل شغال محلي */
  if (!cfg || !cfg.url || !cfg.anonKey || !cfg.shopId || !DB) return;

  var ENTITIES = ['products', 'sales', 'damaged', 'reps'];
  var authToken = null;   /* توكن الحساب اللي داخل — بيتجدد لوحده */
  var POLL_MS = 10000;
  var OVERLAP_MS = 15 * 60 * 1000;
  var pollTimer = null;

  function el(id) { return document.getElementById(id); }

  function setNote(t) {
    var note = el('syncNote');
    if (note) note.textContent = t;
  }

  function headers(extra) {
    var h = {
      'apikey': cfg.anonKey,
      'Authorization': 'Bearer ' + (authToken || cfg.anonKey),
      'Content-Type': 'application/json',
      'x-shop-id': cfg.shopId
    };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }

  function api(path, opts) {
    opts = opts || {};
    return fetch(cfg.url + path, {
      method: opts.method || 'GET',
      headers: headers(opts.headers),
      body: opts.body
    });
  }

  /* ===== المزامنة ===== */
  /* السيرفر بيرفض البوست لو فيه نفس الـ id مرتين في نفس الطلب
     (ON CONFLICT DO UPDATE cannot affect row a second time)،
     فبنجمع تغييرات نفس الصف ونبعت آخر نسخة بس. */
  function rowsFor(entity, changes) {
    var byId = {};
    var order = [];
    changes.forEach(function (c) {
      if (c.entity !== entity) return;
      if (!byId[c.id]) { byId[c.id] = c; order.push(c.id); }
      else if ((c.seq || 0) >= (byId[c.id].seq || 0)) byId[c.id] = c;
    });
    return order.map(function (id) {
      var c = byId[id];
      return {
        id: c.id,
        shop_id: cfg.shopId,
        data: c.op === 'delete' ? null : (c.data || null),
        deleted: c.op === 'delete',
        updated_at: c.ts || Date.now()
      };
    });
  }

  function pushEntity(entity, changes) {
    var rows = rowsFor(entity, changes);
    if (!rows.length) return Promise.resolve([]);
    return api('/rest/v1/' + entity + '?on_conflict=id', {
      method: 'POST',
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows)
    }).then(function (r) {
      if (!r.ok) {
        return r.text().then(function (t) { throw new Error('push_failed:' + r.status + ':' + String(t).slice(0, 120)); });
      }
      return changes.filter(function (c) { return c.entity === entity; }).map(function (c) { return c.seq; });
    });
  }

  function pullEntity(entity, since) {
    var q = '/rest/v1/' + entity + '?select=id,data,deleted,updated_at' +
            '&shop_id=eq.' + encodeURIComponent(cfg.shopId) +
            '&updated_at=gt.' + encodeURIComponent(since) +
            '&order=updated_at.asc&limit=500';
    return api(q).then(function (r) {
      if (!r.ok) return [];
      return r.json();
    }).then(function (rows) {
      if (!Array.isArray(rows)) return { changes: [], maxTs: 0 };
      var maxTs = 0;
      var changes = rows.map(function (row) {
        if (row.updated_at > maxTs) maxTs = row.updated_at;
        return {
          entity: entity,
          op: row.deleted ? 'delete' : 'upsert',
          id: row.id,
          data: row.data || null,
          ts: row.updated_at
        };
      });
      return { changes: changes, maxTs: maxTs };
    });
  }

  var lastErr = null, lastOkAt = 0;
  function makeAdapter() {
    return {
      push: function (changes) {
        if (!navigator.onLine) return Promise.reject(new Error('offline'));
        return Promise.all(ENTITIES.map(function (e) { return pushEntity(e, changes); }))
          .then(function (lists) {
            var acked = [];
            lists.forEach(function (l) { acked = acked.concat(l); });
            lastErr = null; lastOkAt = Date.now();
            return { acked: acked };
          })
          .catch(function (err) {
            lastErr = String((err && err.message) || err || 'خطأ غير معروف').replace(/^push_failed:\d+:/, '').slice(0, 80);
            throw err;
          });
      },
      pull: function (since) {
        if (!navigator.onLine) return Promise.resolve({ changes: [], serverTime: since || 0 });
        /* بنرجع نقرا شوية لورا عشان فروق ساعات الموبايلات */
        var from = Math.max(0, (since || 0) - OVERLAP_MS);
        return Promise.all(ENTITIES.map(function (e) { return pullEntity(e, from); }))
          .then(function (results) {
            var changes = [];
            var maxTs = 0;
            results.forEach(function (r) {
              changes = changes.concat(r.changes);
              if (r.maxTs > maxTs) maxTs = r.maxTs;
            });
            /* المؤشر بيتحرك بس على آخر صف جاي من السيرفر، ومش بيتحرك لو مفيش صفوف */
            return { changes: changes, serverTime: maxTs > 0 ? (maxTs + 1) : (since || 0) };
          });
      },
      status: function () {
        if (!navigator.onLine) return { connected: false, label: 'مفيش نت — التغييرات محفوظة ومستنية' };
        if (lastErr) return { connected: false, failed: true, label: 'فشل الرفع — ' + lastErr };
        return { connected: true, label: 'متزامن مع باقي الموبايلات' };
      },
      retry: function () { lastErr = null; return syncNow(); }
    };
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(function () {
      if (!navigator.onLine) return;
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      syncNow();
    }, POLL_MS);
  }
  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function refreshToken() {
    if (!window.BarakaAuth) return Promise.resolve();
    return window.BarakaAuth.freshToken().then(function (t) {
      if (t) authToken = t;
    }).catch(function () {});
  }

  function syncNow() {
    return refreshToken().then(function () { return DB.sync(); }).catch(function () {});
  }

  /* قراية كاملة مرة واحدة كل ما التطبيق يفتح، عشان أي جهاز فاتته حاجة يلحق نفسه */
  function reconcileAll() {
    return Promise.all(ENTITIES.map(function (e) { return pullEntity(e, 0); }))
      .then(function (results) {
        var changes = [];
        results.forEach(function (r) { changes = changes.concat(r.changes || []); });
        if (changes.length) DB.applyRemote(changes);
      })
      .catch(function () {});
  }

  function start() {
    DB.setRemote(makeAdapter());
    setNote('متزامن مع باقي الموبايلات');
    refreshToken().then(reconcileAll).then(syncNow).catch(syncNow);
    startPolling();
    /* أول ما النت يرجع: نرفع اللي مستني ونقرا كل حاجة من جديد فورًا */
    window.addEventListener('online', function () { refreshToken().then(reconcileAll).then(syncNow).catch(syncNow); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') syncNow();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
