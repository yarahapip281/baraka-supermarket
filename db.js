/* =========================================================
   db.js — طبقة البيانات لتطبيق البركة
   ---------------------------------------------------------
   كل الشاشات بتتكلم مع الوحدة دي بس (BarakaDB)، ومش عارفة
   البيانات متخزنة فين. دلوقتي التخزين محلي على الموبايل
   (localStorage) وده النسخة اللي بتشتغل من غير نت.

   كل تعديل (إضافة/تعديل/مسح) بيتحفظ محليًا فورًا، وكمان
   بيتسجل في طابور تغييرات (outbox) عشان لما نوصّل مزامنة
   بين الموبايلات ترفع اللي حصل وقت ما يكون فيه نت.

   لتوصيل مزامنة بعدين: بنعمل كائن بنفذ 3 دوال وبنسجله بـ
   BarakaDB.setRemote(adapter) — من غير أي تغيير في الشاشات:

     adapter.push(changes)  -> Promise<{acked: [seq,...]}>
         changes = [{seq, ts, entity, op, id, data}, ...]
     adapter.pull(since)    -> Promise<{changes:[...], serverTime}>
         since = آخر وقت شفناه من السيرفر (ms) أو 0
         changes بنفس شكل عناصر الطابور (بـ ts السيرفر)
     adapter.status()       -> {connected: bool, label: string}

   الشكل ده مقصود يبقى بسيط: أي خدمة (Firebase، Supabase،
   Google Sheets، سيرفر خاص...) تقدر تتنفذ وراه.
   ========================================================= */
(function () {
  'use strict';

  var K = {
    products: 'baraka_products_v1',
    sales: 'baraka_sales_v1',
    damaged: 'baraka_damaged_v1',
    reps: 'baraka_reps_v1',
    outbox: 'baraka_outbox_v1',
    meta: 'baraka_meta_v1'
  };

  var remote = null;          // adapter المزامنة (null = محلي بس)
  var listeners = [];
  var syncing = false;

  /* ---------- تخزين خام ---------- */
  function load(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function store(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      var err = new Error('storage_full');
      err.code = 'storage_full';
      throw err;
    }
  }

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function meta() {
    var m = load(K.meta, null);
    if (!m || typeof m !== 'object') m = { seq: 0, lastPull: 0 };
    if (typeof m.seq !== 'number') m.seq = 0;
    if (typeof m.lastPull !== 'number') m.lastPull = 0;
    return m;
  }
  function saveMeta(m) { store(K.meta, m); }

  function emit() {
    listeners.forEach(function (fn) { try { fn(); } catch (e) {} });
  }

  /* ---------- طابور التغييرات ---------- */
  function enqueue(entity, op, id, data) {
    var m = meta();
    m.seq += 1;
    saveMeta(m);
    var q = load(K.outbox, []);
    if (!Array.isArray(q)) q = [];
    q.push({ seq: m.seq, ts: Date.now(), entity: entity, op: op, id: id, data: data || null });
    store(K.outbox, q);
    return m.seq;
  }

  /* ---------- مخزن كيانات عام ---------- */
  function makeRepo(key, entity) {
    return {
      /* كل السجلات الحية (من غير اللي اتمسح) */
      list: function () {
        var all = load(key, []);
        if (!Array.isArray(all)) all = [];
        return Promise.resolve(all.filter(function (r) { return !r.deleted; }));
      },

      get: function (id) {
        var all = load(key, []);
        if (!Array.isArray(all)) all = [];
        var hit = all.filter(function (r) { return r.id === id && !r.deleted; })[0] || null;
        return Promise.resolve(hit);
      },

      /* إضافة أو تعديل: لو فيه id موجود بيعدل، لو لأ بيضيف */
      save: function (record) {
        var all = load(key, []);
        if (!Array.isArray(all)) all = [];
        var now = Date.now();
        var rec;
        var idx = -1;
        if (record && record.id) {
          for (var i = 0; i < all.length; i++) {
            if (all[i].id === record.id) { idx = i; break; }
          }
        }
        if (idx >= 0) {
          rec = Object.assign({}, all[idx], record, { updatedAt: now, deleted: false });
        } else {
          rec = Object.assign({}, record, {
            id: (record && record.id) || newId(),
            createdAt: (record && record.createdAt) || now,
            updatedAt: now,
            deleted: false
          });
        }
        if (idx >= 0) all[idx] = rec; else all.push(rec);
        store(key, all);
        enqueue(entity, 'upsert', rec.id, rec);
        emit();
        return Promise.resolve(rec);
      },

      /* مسح ناعم: بنحتفظ بالسطر كـ deleted عشان المزامنة تعرف تنقل المسح */
      remove: function (id) {
        var all = load(key, []);
        if (!Array.isArray(all)) all = [];
        var found = null;
        for (var i = 0; i < all.length; i++) {
          if (all[i].id === id) {
            all[i] = Object.assign({}, all[i], { deleted: true, updatedAt: Date.now() });
            found = all[i];
            break;
          }
        }
        if (!found) return Promise.resolve(false);
        store(key, all);
        enqueue(entity, 'delete', id, null);
        emit();
        return Promise.resolve(true);
      }
    };
  }

  var productsRepo = makeRepo(K.products, 'products');
  var salesRepo = makeRepo(K.sales, 'sales');
  var damagedRepo = makeRepo(K.damaged, 'damaged');
  var repsRepo = makeRepo(K.reps, 'reps');

  /* ---------- واجهة عامة ---------- */
  var BarakaDB = {
    products: productsRepo,
    sales: salesRepo,
    damaged: damagedRepo,
    reps: repsRepo,

    /* اشترك في أي تغيير في البيانات */
    subscribe: function (fn) {
      if (typeof fn === 'function') listeners.push(fn);
      return function () {
        listeners = listeners.filter(function (f) { return f !== fn; });
      };
    },

    /* طابور التغييرات اللي مستنية ترفع */
    pending: function () {
      var q = load(K.outbox, []);
      return Array.isArray(q) ? q : [];
    },
    pendingCount: function () { return this.pending().length; },

    /* بعد ما المزامنة ترفع تغييرات، بتشيلها من الطابور */
    ack: function (seqs) {
      if (!seqs || !seqs.length) return 0;
      var set = {};
      seqs.forEach(function (s) { set[s] = true; });
      var q = load(K.outbox, []);
      if (!Array.isArray(q)) q = [];
      var before = q.length;
      q = q.filter(function (c) { return !set[c.seq]; });
      store(K.outbox, q);
      return before - q.length;
    },

    /* تطبيق تغييرات جاية من السيرفر (من غير ما ترجع للطابور) */
    applyRemote: function (changes) {
      if (!changes || !changes.length) return 0;
      var map = { products: K.products, sales: K.sales, damaged: K.damaged, reps: K.reps };
      var byKey = {};
      changes.forEach(function (c) {
        var key = map[c.entity];
        if (!key) return;
        if (!byKey[key]) byKey[key] = load(key, []);
        var all = byKey[key];
        if (!Array.isArray(all)) all = [];
        var idx = -1;
        for (var i = 0; i < all.length; i++) {
          if (all[i].id === c.id) { idx = i; break; }
        }
        var local = idx >= 0 ? all[idx] : null;
        var incomingTs = c.ts || 0;
        if (local && (local.updatedAt || 0) > incomingTs) return; // المحلي أحدث
        var rec = c.op === 'delete'
          ? Object.assign({}, local || { id: c.id }, { deleted: true, updatedAt: incomingTs })
          : Object.assign({}, local || {}, c.data || {}, { deleted: false, updatedAt: incomingTs });
        rec.id = c.id;
        if (idx >= 0) all[idx] = rec; else all.push(rec);
        byKey[key] = all;
      });
      Object.keys(byKey).forEach(function (key) { store(key, byKey[key]); });
      emit();
      return changes.length;
    },

    /* توصيل/فصل خدمة مزامنة */
    setRemote: function (adapter) { remote = adapter || null; emit(); },
    hasRemote: function () { return !!remote; },

    /* محاولة مزامنة واحدة: ترفع الطابور وتنزل الجديد */
    sync: function () {
      if (!remote || syncing) return Promise.resolve({ skipped: true });
      syncing = true;
      var m = meta();
      var pending = this.pending();
      var self = this;
      return Promise.resolve()
        .then(function () {
          if (!pending.length || typeof remote.push !== 'function') return { acked: [] };
          return remote.push(pending.slice());
        })
        .then(function (res) {
          var acked = (res && res.acked) || [];
          self.ack(acked);
          if (typeof remote.pull === 'function') {
            return remote.pull(m.lastPull).then(function (incoming) {
              if (incoming && incoming.changes && incoming.changes.length) {
                self.applyRemote(incoming.changes);
              }
              if (incoming && incoming.serverTime) {
                var mm = meta(); mm.lastPull = incoming.serverTime; saveMeta(mm);
              }
              return { acked: acked.length };
            });
          }
          return { acked: acked.length };
        })
        .catch(function (err) { return { error: (err && err.message) || 'sync_failed' }; })
        .then(function (out) { syncing = false; emit(); return out; });
    },

    /* حالة المزامنة للعرض في الشاشة */
    status: function () {
      if (!remote) return { connected: false, label: 'البيانات على الجهاز ده بس (مفيش مزامنة متوصلة)' };
      var st = {};
      try { st = (typeof remote.status === 'function' && remote.status()) || {}; } catch (e) { st = {}; }
      return {
        connected: !!st.connected,
        label: st.label || (st.connected ? 'متزامن' : 'المزامنة واقفة — التغييرات محفوظة ومستنية النت')
      };
    },

    /* عدادات سريعة */
    counts: function () {
      var self = this;
      return Promise.all([self.products.list(), self.sales.list(), self.damaged.list(), self.reps.list()]).then(function (r) {
        return { products: r[0].length, sales: r[1].length, damaged: r[2].length, reps: r[3].length };
      });
    }
  };

  window.BarakaDB = BarakaDB;
})();
