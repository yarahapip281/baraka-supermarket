/* =========================================================
   sync.js — المزامنة بين الموبايلات على Firebase
   ---------------------------------------------------------
   الشاشات مش عارفة حاجة عن Firebase: الوحدة دي بتسجل نفسها
   كـ remote adapter في BarakaDB، وBarakaDB هي اللي بتحفظ
   محليًا وبتطرد طابور التغييرات.

   - تسجيل دخول بإيميل وباسورد (حساب واحد للمحل).
   - Firestore: shops/{uid}/products | sales | damaged
   - realtime: أي بيع على موبايل بيظهر على التاني فورًا.
   - أوفلاين: كل حاجة بتتحفظ محليًا وبتترفع لما النت يرجع.
   ========================================================= */
(function () {
  'use strict';

  var cfg = window.BARAKA_FIREBASE_CONFIG;
  var DB = window.BarakaDB;

  /* لو مفيش إعدادات (أو مكتبة Firebase مش محمّلة) التطبيق بيفضل شغال محلي */
  if (!cfg || !DB || typeof firebase === 'undefined') return;

  var COLLECTIONS = ['products', 'sales', 'damaged'];

  var auth, db;
  var uid = null;
  var unsubs = [];
  var retryTimer = null;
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

  /* ===== المزامنة ===== */
  function stopRealtime() {
    unsubs.forEach(function (u) { try { u(); } catch (e) {} });
    unsubs = [];
  }

  function startRealtime() {
    stopRealtime();
    COLLECTIONS.forEach(function (col) {
      var ref = db.collection('shops').doc(uid).collection(col);
      var un = ref.onSnapshot(function (snap) {
        var changes = [];
        snap.forEach(function (doc) {
          var d = doc.data() || {};
          changes.push({
            entity: col,
            op: d.deleted ? 'delete' : 'upsert',
            id: doc.id,
            data: d,
            ts: d.updatedAt || 0
          });
        });
        if (changes.length) DB.applyRemote(changes);
      }, function (err) {
        /* مشكلة صلاحيات أو نت — الطابور بيفضل محفوظ */
        if (window.console && console.warn) console.warn('snapshot', err && err.code);
      });
      unsubs.push(un);
    });
  }

  function makeAdapter() {
    return {
      push: function (changes) {
        if (!navigator.onLine) return Promise.reject(new Error('offline'));
        var batch = db.batch();
        changes.forEach(function (c) {
          var ref = db.collection('shops').doc(uid).collection(c.entity).doc(c.id);
          var data;
          if (c.op === 'delete') {
            data = { id: c.id, deleted: true, updatedAt: c.ts || Date.now() };
          } else {
            data = Object.assign({}, c.data || {}, { id: c.id, deleted: false });
            if (!data.updatedAt) data.updatedAt = c.ts || Date.now();
          }
          data.serverTs = firebase.firestore.FieldValue.serverTimestamp();
          batch.set(ref, data);
        });
        return batch.commit().then(function () {
          return { acked: changes.map(function (c) { return c.seq; }) };
        });
      },
      /* الـ realtime بيجيب الجديد، فمش محتاجين pull */
      pull: function () { return Promise.resolve({ changes: [], serverTime: Date.now() }); },
      status: function () {
        return {
          connected: !!navigator.onLine,
          label: navigator.onLine ? 'متزامن مع باقي الموبايلات' : 'مفيش نت — التغييرات محفوظة ومستنية'
        };
      }
    };
  }

  function scheduleRetry() {
    if (retryTimer) clearInterval(retryTimer);
    retryTimer = setInterval(function () {
      if (uid && navigator.onLine && DB.pendingCount() > 0) DB.sync();
    }, 30000);
  }

  function updateSignOut() {
    var b = el('signOutBtn');
    if (!b) return;
    b.hidden = !uid;
  }

  /* ===== تسجيل الدخول ===== */
  function mapError(err) {
    var code = (err && err.code) || '';
    if (code === 'auth/invalid-email') return 'الإيميل مش مكتوب صح';
    if (code === 'auth/user-not-found' || code === 'auth/wrong-password' || code === 'auth/invalid-credential' || code === 'auth/invalid-login-credentials') return 'الإيميل أو الباسورد غلط';
    if (code === 'auth/network-request-failed') return 'مفيش نت — جرب تاني لما النت يرجع';
    if (code === 'auth/too-many-requests') return 'محاولات كتير، استنى شوية وجرب تاني';
    if (code === 'auth/user-disabled') return 'الحساب ده متوقف';
    return 'مش قادر أسجل الدخول دلوقتي، جرب تاني';
  }

  function doLogin(e) {
    e.preventDefault();
    hideError();
    var email = (el('loginEmail').value || '').trim();
    var pass = el('loginPass').value || '';
    if (!email || !pass) { showError('اكتب الإيميل والباسورد'); return; }
    var btn = el('loginBtn');
    btn.disabled = true;
    auth.signInWithEmailAndPassword(email, pass).then(function () {
      el('loginPass').value = '';
      hideLogin();
    }).catch(function (err) {
      showError(mapError(err));
    }).then(function () {
      btn.disabled = false;
    });
  }

  function wire() {
    var form = el('loginForm');
    if (form) form.addEventListener('submit', doLogin);

    var skip = el('loginOffline');
    if (skip) skip.addEventListener('click', function () {
      offlineSkip = true;
      hideLogin();
      DB.setRemote(null);
      var note = el('syncNote');
      if (note) note.textContent = 'بتشتغل أوفلاين على الجهاز ده — سجّل دخول عشان البيانات تبان على كل الموبايلات';
    });

    var out = el('signOutBtn');
    if (out) out.addEventListener('click', function () {
      if (!window.confirm('تسجيل الخروج؟ البيانات هتفضل محفوظة على الجهاز.')) return;
      auth.signOut();
    });

    window.addEventListener('online', function () {
      if (uid) DB.sync();
    });
  }

  function init() {
    try {
      firebase.initializeApp(cfg);
      auth = firebase.auth();
      db = firebase.firestore();
    } catch (e) {
      return; /* إعدادات غلط: التطبيق بيفضل محلي */
    }

    wire();
    scheduleRetry();

    auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(function () {});

    auth.onAuthStateChanged(function (user) {
      if (user) {
        uid = user.uid;
        hideLogin();
        DB.setRemote(makeAdapter());
        startRealtime();
        updateSignOut();
        DB.sync();
        var note = el('syncNote');
        if (note) note.textContent = 'متزامن مع باقي الموبايلات';
      } else {
        uid = null;
        stopRealtime();
        DB.setRemote(null);
        updateSignOut();
        showLogin();
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
