/* =========================================================
   sync.js — المزامنة بين الموبايلات على Supabase
   ---------------------------------------------------------
   الشاشات مش عارفة حاجة عن Supabase: الوحدة دي بتسجل نفسها
   كـ remote adapter في BarakaDB، وBarakaDB هي اللي بتحفظ
   محليًا وبتطرد طابور التغييرات (outbox).

   - تسجيل دخول بإيميل وباسورد (حساب واحد للمحل).
   - 3 جداول: products | sales | damaged
     كل صف: id (text), user_id (uuid), data (jsonb),
            deleted (bool), updated_at (bigint)
   - RLS: كل مستخدم بيشوف صفوفه بس.
   - الجديد بيظهر على التاني خلال ثواني (مزامنة دورية + عند
     رجوع النت أو فتح الشاشة).
   - أوفلاين: كل حاجة بتتحفظ محليًا وبتترفع لما النت يرجع.
   ========================================================= */
(function () {
  'use strict';

  var cfg = window.BARAKA_SUPABASE;
  var DB = window.BarakaDB;

  /* لو مفيش إعدادات التطبيق بيفضل شغال محلي */
  if (!cfg || !cfg.url || !cfg.anonKey || !DB) return;

  var ENTITIES = ['products', 'sales', 'damaged'];
  var SESSION_KEY = 'baraka_sb_session_v1';
  var POLL_MS = 10000;

  var session = null;
  var pollTimer = null;
  var offlineSkip = false;

  function el(id) { return document.getElementById(id); }

  function showError(msg) {
    var box = el('loginError');
    if (!box) return;
    box.textContent = msg;
    box.hidden = false;
  }
  function hideError() {
    var box = el('loginError');
    if (box) box.hidden = true;
  }
  function showLogin() {
    var ov = el('loginOverlay');
    if (!ov) return;
    if (offlineSkip) { ov.hidden = true; return; }
    ov.hidden = false;
  }
  function hideLogin() {
    var ov = el('loginOverlay');
    if (ov) ov.hidden = true;
    hideError();
  }
  function setNote(t) {
    var note = el('syncNote');
    if (note) note.textContent = t;
  }

  /* ===== الجلسة ===== */
  function saveSession(s) {
    session = s;
    try {
      if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
      else localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }
  function loadSession() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function authCall(body, grant) {
    return fetch(cfg.url + '/auth/v1/token?grant_type=' + grant, {
      method: 'POST',
      headers: { 'apikey': cfg.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) { var e = new Error((j && (j.error_description || j.msg || j.error)) || 'auth_failed'); e.status = r.status; throw e; }
        return j;
      });
    });
  }

  function signIn(email, pass) {
    return authCall({ email: email, password: pass }, 'password').then(function (j) {
      saveSession({
        access_token: j.access_token,
        refresh_token: j.refresh_token,
        expires_at: Date.now() + ((j.expires_in || 3600) * 1000)
      });
      return session;
    });
  }

  function refresh() {
    if (!session || !session.refresh_token) return Promise.reject(new Error('no_session'));
    return authCall({ refresh_token: session.refresh_token }, 'refresh_token').then(function (j) {
      saveSession({
        access_token: j.access_token,
        refresh_token: j.refresh_token || session.refresh_token,
        expires_at: Date.now() + ((j.expires_in || 3600) * 1000)
      });
      return session;
    });
  }

  function ensureToken() {
    if (session && session.expires_at && Date.now() < session.expires_at - 60000) return Promise.resolve(session);
    return refresh();
  }

  /* طلب REST مع تجديد التوكن مرة واحدة لو رجع 401 */
  function api(path, opts) {
    opts = opts || {};
    var attempt = function (s) {
      var headers = { 'apikey': cfg.anonKey, 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + s.access_token };
      if (opts.headers) Object.keys(opts.headers).forEach(function (k) { headers[k] = opts.headers[k]; });
      return fetch(cfg.url + path, { method: opts.method || 'GET', headers: headers, body: opts.body });
    };
    return ensureToken().then(attempt).then(function (r) {
      if (r.status !== 401) return r;
      return refresh().then(attempt);
    });
  }

  /* ===== المزامنة ===== */
  function rowsFor(entity, changes) {
    return changes.filter(function (c) { return c.entity === entity; }).map(function (c) {
      return {
        id: c.id,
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
    var q = '/rest/v1/' + entity + '?select=id,data,deleted,updated_at&updated_at=gt.' + encodeURIComponent(since) +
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

  function makeAdapter() {
    return {
      push: function (changes) {
        if (!navigator.onLine) return Promise.reject(new Error('offline'));
        return Promise.all(ENTITIES.map(function (e) { return pushEntity(e, changes); }))
          .then(function (lists) {
            var acked = [];
            lists.forEach(function (l) { acked = acked.concat(l); });
            return { acked: acked };
          });
      },
      pull: function (since) {
        if (!navigator.onLine) return Promise.resolve({ changes: [], serverTime: Date.now() });
        var from = since || 0;
        return Promise.all(ENTITIES.map(function (e) { return pullEntity(e, from); }))
          .then(function (results) {
            var changes = [];
            var maxTs = 0;
            results.forEach(function (r) {
              changes = changes.concat(r.changes);
              if (r.maxTs > maxTs) maxTs = r.maxTs;
            });
            return { changes: changes, serverTime: Math.max(Date.now(), maxTs + 1) };
          });
      },
      status: function () {
        return {
          connected: !!navigator.onLine,
          label: navigator.onLine ? 'متزامن مع باقي الموبايلات' : 'مفيش نت — التغييرات محفوظة ومستنية'
        };
      }
    };
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(function () {
      if (!session || !navigator.onLine) return;
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      DB.sync();
    }, POLL_MS);
  }
  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function updateSignOut() {
    var b = el('signOutBtn');
    if (b) b.hidden = !session;
  }

  /* ===== تسجيل الدخول ===== */
  function mapError(err) {
    var msg = String((err && err.message) || '');
    var status = err && err.status;
    if (msg.indexOf('Invalid login credentials') >= 0) return 'الإيميل أو الباسورد غلط';
    if (msg.indexOf('Email not confirmed') >= 0) return 'الحساب لسه محتاج تأكيد الإيميل';
    if (status === 429) return 'محاولات كتير، استنى شوية وجرب تاني';
    if (!navigator.onLine) return 'مفيش نت — جرب تاني لما النت يرجع';
    return 'مش قادر أسجل الدخول دلوقتي، جرب تاني';
  }

  function doLogin(e) {
    e.preventDefault();
    hideError();
    var email = (el('loginEmail').value || '').trim();
    var pass = el('loginPass').value || '';
    if (!email || !pass) { showError('اكتب الإيميل والباسورد'); return; }
    var btn = el('loginBtn');
    if (btn) btn.disabled = true;
    signIn(email, pass).then(function () {
      var p = el('loginPass');
      if (p) p.value = '';
      hideLogin();
      startSession();
    }).catch(function (err) {
      showError(mapError(err));
    }).then(function () {
      if (btn) btn.disabled = false;
    });
  }

  function startSession() {
    DB.setRemote(makeAdapter());
    setNote('متزامن مع باقي الموبايلات');
    updateSignOut();
    DB.sync();
    startPolling();
  }

  function wire() {
    var form = el('loginForm');
    if (form) form.addEventListener('submit', doLogin);

    var skip = el('loginOffline');
    if (skip) skip.addEventListener('click', function () {
      offlineSkip = true;
      hideLogin();
      DB.setRemote(null);
      stopPolling();
      setNote('بتشتغل أوفلاين على الجهاز ده — سجّل دخول عشان البيانات تبان على كل الموبايلات');
    });

    var out = el('signOutBtn');
    if (out) out.addEventListener('click', function () {
      if (!window.confirm('تسجيل الخروج؟ البيانات هتفضل محفوظة على الجهاز.')) return;
      saveSession(null);
      DB.setRemote(null);
      stopPolling();
      updateSignOut();
      showLogin();
    });

    window.addEventListener('online', function () {
      if (session) DB.sync();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && session) DB.sync();
    });
  }

  function init() {
    wire();
    session = loadSession();
    if (session) startSession();
    else showLogin();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
