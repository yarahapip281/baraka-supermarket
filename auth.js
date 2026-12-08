/* =========================================================
   auth.js — الدخول بحساب لكل تليفون
   ---------------------------------------------------------
   كل تليفون بيدخل بيوزر وباسورد. الحسابات على Supabase Auth
   (الباسورد متشفّر على السيرفر، إحنا مش بنخزنه)، وجدول members
   بيربط كل حساب بالمحل وبيقول اسمه وصلاحيته (owner / cashier).

   - أول حساب في المحل = صاحب المحل، بيتعمل من شاشة الدخول
     (زرار "أول مرة؟ اعمل حساب صاحب المحل").
   - باقي الحسابات صاحب المحل بيعملها من جوه البرنامج (شاشة المستخدمين).
   - بعد أول دخول، التليفون بيفضل شغال من غير نت (الجلسة محفوظة محليًا).
   ========================================================= */
(function () {
  'use strict';

  var CFG = window.BARAKA_SUPABASE || {};
  var DOMAIN = 'baraka-shop.app';        /* اليوزر بيتحول لإيميل داخلي، مفيش بريد بيتبعت */
  var SKEY = 'baraka_session_v1';
  var RKEY = 'baraka_remember_pref';

  function emailFor(u) { return String(u || '').trim().toLowerCase() + '@' + DOMAIN; }

 /* السيرفر بيرفض أي باسورد أقل من 6 حروف. عشان 4 أو 5 أرقام تنفع، بنكمّل
 الباسورد القصير بلاحقة ثابتة قبل ما يتبعت، وبنفس الطريقة وقت الدخول والتغيير. */
 function pwForServer(p) {
 var s = String(p || '');
 if (s.length >= 6) return s;
 return s + 'baraka'.slice(0, 6 - s.length);
 }
  function normUser(u) { return String(u || '').trim().toLowerCase(); }
  function validUser(u) { return /^[a-z0-9._-]{3,20}$/.test(normUser(u)); }

  /* الجلسة بتتحفظ في localStorage لو «افتكرني» متعلمة (بتفضل بعد قفل المتصفح)،
     وفي sessionStorage لو مش متعلمة (بتفضل مع إعادة التحميل وتتمسح لما المتصفح يتقفل). */
  function readSession() {
    try {
      var raw = localStorage.getItem(SKEY);
      if (!raw) { try { raw = sessionStorage.getItem(SKEY); } catch (e2) {} }
      return JSON.parse(raw || 'null');
    } catch (e) { return null; }
  }
  function writeSession(s) {
    try {
      var raw = JSON.stringify(s);
      if (s && s.remember === false) {
        try { sessionStorage.setItem(SKEY, raw); } catch (e2) {}
        try { localStorage.removeItem(SKEY); } catch (e3) {}
      } else {
        try { localStorage.setItem(SKEY, raw); } catch (e2) {}
        try { sessionStorage.removeItem(SKEY); } catch (e3) {}
      }
    } catch (e) {}
  }
  function clearSession() {
    try { localStorage.removeItem(SKEY); } catch (e) {}
    try { sessionStorage.removeItem(SKEY); } catch (e) {}
  }

  /* «افتكرني»: الافتراضي متعلمة */
  function getRemember() {
    var v = '';
    try { v = localStorage.getItem(RKEY) || ''; } catch (e) {}
    return v !== '0';
  }
  function setRemember(on) {
    try { localStorage.setItem(RKEY, on ? '1' : '0'); } catch (e) {}
  }

  function api(path, opts) {
    opts = opts || {};
    var h = { 'apikey': CFG.anonKey };
    if (opts.body) h['Content-Type'] = 'application/json';
    if (opts.token) h['Authorization'] = 'Bearer ' + opts.token;
    if (opts.headers) Object.keys(opts.headers).forEach(function (k) { h[k] = opts.headers[k]; });
    return fetch(CFG.url + path, {
      method: opts.method || 'GET',
      headers: h,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = t ? JSON.parse(t) : null; } catch (e) {}
        if (!r.ok) {
          var msg = (j && (j.error_description || j.msg || j.message || j.error)) || ('خطأ ' + r.status);
          var err = new Error(msg);
          err.status = r.status;
          err.code = j && (j.error_code || j.code);
          err.body = j;
          throw err;
        }
        return j;
      });
    });
  }

  function sessionFrom(j, username, remember) {
    return {
      token: j.access_token,
      refresh: j.refresh_token,
      exp: Date.now() + (Number(j.expires_in || 3600) * 1000),
      uid: (j.user && j.user.id) || '',
      username: normUser(username),
      remember: remember !== false
    };
  }

  /* ---------- الدخول ---------- */
  function signIn(username, password, remember) {
    if (!validUser(username)) return Promise.reject(new Error('اليوزر بحروف إنجليزي وأرقام من 3 لـ 20 حرف'));
    if (!password || String(password).length < 4) return Promise.reject(new Error('الباسورد 4 حروف أو أرقام على الأقل'));
    return api('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: { email: emailFor(username), password: pwForServer(password) }
    }).then(function (j) {
      var s = sessionFrom(j, username, remember);
      writeSession(s);
      return me(true).catch(function () { return s; }).then(function (m) {
        return { session: s, me: m };
      });
    }, function (err) {
      if (err && (err.code === 'invalid_credentials' || err.status === 400)) {
        throw new Error('اليوزر أو الباسورد غلط');
      }
      throw err;
    });
  }

  /* ---------- إنشاء حساب ---------- */
  /* ownerToken موجود = صاحب المحل بيضيف حساب من جوه البرنامج.
     من غيره = أول حساب في المحل (صاحب المحل بيعمله بنفسه). */
  function createAccount(username, password, name, role, ownerToken, screens) {
    if (!validUser(username)) return Promise.reject(new Error('اليوزر بحروف إنجليزي وأرقام من 3 لـ 20 حرف'));
    if (!password || String(password).length < 4) return Promise.reject(new Error('الباسورد 4 حروف أو أرقام على الأقل'));
    var newUser = null;
    return api('/auth/v1/signup', {
      method: 'POST',
      body: { email: emailFor(username), password: pwForServer(password) }
    }).then(function (j) {
      newUser = j && j.user;
      if (!newUser || !newUser.id) throw new Error('مقدرتش أعمل الحساب');
      var row = {
        id: newUser.id,
        shop_id: CFG.shopId,
        username: normUser(username),
        name: String(name || '').trim() || normUser(username),
        role: role === 'owner' ? 'owner' : 'cashier'
      };
      if (screens && screens.length) row.screens = screens;
      /* الإدخال بيتعمل بتوكن صاحب المحل (أو بتوكن الحساب الجديد وقت أول حساب) */
      var token = ownerToken || j.access_token;
      return api('/rest/v1/members', {
        method: 'POST',
        token: token,
        body: row,
        headers: { 'Prefer': 'return=minimal' }
      }).catch(function (err) {
        if (err && (err.status === 401 || err.status === 403 || (err.body && err.body.code === '42501'))) {
          throw new Error('مقدرتش أضيف الحساب للمحل — يمكن المحل فيه حساب صاحب المحل بالفعل');
        }
        if (err && err.body && err.body.code === '23505') {
          throw new Error('اليوزر ده موجود بالفعل');
        }
        throw err;
      }).then(function () {
        return { id: newUser.id, username: normUser(username), name: row.name, role: row.role };
      });
    }, function (err) {
      var m = String((err && err.message) || '');
      if (/already|registered|exists/i.test(m)) throw new Error('اليوزر ده موجود بالفعل، اختار يوزر تاني');
      if (/password/i.test(m)) throw new Error('الباسورد ضعيف، خليه 6 حروف أو أرقام على الأقل');
      throw err;
    });
  }

  /* ---------- بصمة التليفون: اليوزر مربوط بتليفون واحد ---------- */
  var DKEY = 'baraka_device_v1';

  function deviceId() {
    var id = '';
    try { id = localStorage.getItem(DKEY) || ''; } catch (e) {}
    if (!id || id.length < 10) {
      var rnd = '';
      if (window.crypto && window.crypto.randomUUID) {
        rnd = String(window.crypto.randomUUID()).replace(/-/g, '');
      } else {
        var chars = 'abcdef0123456789';
        for (var i = 0; i < 32; i++) rnd += chars.charAt(Math.floor(Math.random() * 16));
      }
      id = 'd' + rnd;
      try { localStorage.setItem(DKEY, id); } catch (e) {}
    }
    return id;
  }

  function deviceLabel() {
    var ua = navigator.userAgent || '';
    var os = /Android/i.test(ua) ? 'أندرويد'
      : (/iPhone|iPad|iPod/i.test(ua) ? 'آيفون'
      : (/Windows/i.test(ua) ? 'ويندوز' : (/Macintosh|Mac OS/i.test(ua) ? 'ماك' : 'جهاز')));
    var br = /Chrome/i.test(ua) ? 'كروم'
      : (/Firefox/i.test(ua) ? 'فايرفوكس'
      : (/Safari/i.test(ua) ? 'سفاري' : 'متصفح'));
    return os + ' · ' + br;
  }

  /* بيسأل السيرفر: التليفون ده مسموح لليوزر ده؟
     locked = مربوط بتليفون تاني. أي مشكلة تانية (نت/سيرفر) مش بتمنع الدخول. */
  function bindDevice() {
    return freshToken().then(function (t) {
      return api('/rest/v1/rpc/bind_device', {
        method: 'POST', token: t,
        body: { p_device_id: deviceId(), p_label: deviceLabel() }
      });
    }).then(function (v) {
      return v || { ok: false, reason: 'no_answer' };
    }).catch(function (e) {
      return { ok: false, reason: 'error', message: (e && e.message) || '' };
    });
  }

  /* صاحب المحل بس: بيفك ارتباط اليوزر من تليفونه */
  function releaseDevice(id) {
    return freshToken().then(function (t) {
      return api('/rest/v1/rpc/release_device', { method: 'POST', token: t, body: { target: id } });
    }).then(function (v) { return !!(v && v.ok); });
  }

  /* ---------- التوكن ---------- */
  function freshToken() {
    var s = readSession();
    if (!s || !s.token) return Promise.reject(new Error('مفيش دخول'));
    if (s.exp && s.exp - 60000 > Date.now()) return Promise.resolve(s.token);
    if (!s.refresh) return Promise.resolve(s.token);
    return api('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      body: { refresh_token: s.refresh }
    }).then(function (j) {
      var ns = sessionFrom(j, s.username, s.remember);
      ns.uid = ns.uid || s.uid;
      writeSession(ns);
      return ns.token;
    }, function () { return s.token; });
  }

  /* ---------- بياناتي من جدول members ---------- */
  function me(skipCache) {
    var s = readSession();
    if (!s || !s.uid) return Promise.reject(new Error('مفيش دخول'));
    return freshToken().then(function (t) {
      return api('/rest/v1/members?select=id,username,name,role,screens,profile_at,phone,birth_date,photo&id=eq.' + encodeURIComponent(s.uid), { token: t });
    }).then(function (rows) {
      var row = (rows && rows[0]) || null;
      if (row) {
        s.name = row.name; s.role = row.role; s.username = row.username;
        writeSession(s);
      }
      return row;
    });
  }

  function listMembers() {
    return freshToken().then(function (t) {
      return api('/rest/v1/members?select=id,username,name,role,screens,created_at,device_id,device_bound_at,device_label,device_exempt,phone,birth_date,photo,profile_at&order=created_at.asc', { token: t });
    });
  }

  /* تعديل الشاشات المسموحة لمستخدم */
  function updateScreens(id, screens) {
    return freshToken().then(function (t) {
      return api('/rest/v1/members?id=eq.' + encodeURIComponent(id), {
        method: 'PATCH',
        token: t,
        body: { screens: screens || [] },
        headers: { 'Prefer': 'return=minimal' }
      });
    }).then(function () { return true; });
  }

  /* حذف مستخدم (صاحب المحل بس، ومش بيقدر يحذف صاحب المحل) */
  function deleteMember(id) {
    return freshToken().then(function (t) {
      return api('/rest/v1/rpc/delete_member', { method: 'POST', token: t, body: { target: id } });
    }).then(function () { return true; });
  }

  /* صاحب المحل بس: يغيّر يوزر أو باسورد أو اسم عضو — نفس الحساب وبياناته زي ما هي */
  function setMemberCredentials(id, username, password, name) {
    return freshToken().then(function (t) {
      return api('/rest/v1/rpc/member_set_credentials', {
        method: 'POST', token: t,
        body: {
          p_target: id,
          p_username: username || null,
          p_password: password ? pwForServer(password) : null,
          p_name: name || null
        }
      });
    }).then(function (v) {
      if (v && v.ok === false) {
        var e = v.error || '';
        if (e === 'taken') throw new Error('اليوزر ده موجود بالفعل، اختار يوزر تاني');
        if (e === 'username') throw new Error('اليوزر بحروف إنجليزي وأرقام من 3 لـ 20 حرف');
        if (e === 'password') throw new Error('الباسورد 4 حروف أو أرقام على الأقل');
        if (e === 'not_owner') throw new Error('التعديل ده لصاحب المحل بس');
        if (e === 'not_member') throw new Error('الحساب ده مش موجود');
        throw new Error('مقدرتش أحفظ التعديل');
      }
      return true;
    });
  }

  /* ---------- بيانات العضو: الاسم والتليفون وتاريخ الميلاد والصورة ---------- */
  function saveProfile(d) {
    d = d || {};
    return freshToken().then(function (t) {
      return api('/rest/v1/rpc/member_profile', {
        method: 'POST', token: t,
        body: {
          p_name: d.name || null,
          p_phone: d.phone || null,
          p_birth: d.birth || null,
          p_photo: d.photo || null
        }
      });
    }).then(function (v) {
      if (!v || v.ok === false) throw new Error('مقدرتش أحفظ البيانات — جرّب تاني');
      return true;
    });
  }

  /* هل المحل فيه حسابات؟ (بيتسأل قبل الدخول عشان زرار أول حساب يظهر مرة واحدة بس) */
  function shopHasMembers() {
    return api('/rest/v1/rpc/shop_has_members', { method: 'POST', body: {} })
      .then(function (v) { return v === true; })
      .catch(function () { return false; });
  }

  /* تغيير باسورد الحساب الحالي */
  function changePassword(newPassword) {
    if (!newPassword || String(newPassword).length < 4) return Promise.reject(new Error('الباسورد 4 حروف أو أرقام على الأقل'));
    return freshToken().then(function (t) {
      return api('/auth/v1/user', { method: 'PUT', token: t, body: { password: pwForServer(newPassword) } });
    }).then(function () { return true; });
  }

  /* ---------- الحساب لو اتشال من المحل: يخرج على طول ---------- */
  function kickScreen(msg) {
    try { clearSession(); } catch (e) {}
    if (document.getElementById('baraka-kick')) return;
    var w = document.createElement('div'); w.id = 'baraka-kick';
    w.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:24px;direction:rtl';
    var c = document.createElement('div');
    c.style.cssText = 'background:#fff;border-radius:16px;padding:22px 18px;max-width:340px;width:100%;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.3)';
    var e = document.createElement('div'); e.textContent = '!';
    e.style.cssText = 'width:58px;height:58px;border-radius:50%;background:#fdecec;color:#b3261e;font-size:34px;font-weight:800;line-height:58px;margin:0 auto';
    var t = document.createElement('div'); t.textContent = msg; t.style.cssText = 'font-weight:700;font-size:17px;margin:12px 0 4px;color:#111';
    var b = document.createElement('button'); b.textContent = '\u062A\u0645\u0627\u0645';
    b.style.cssText = 'margin-top:16px;padding:11px 22px;border-radius:12px;border:0;background:#16a34a;color:#fff;font-size:16px;font-weight:700';
    b.onclick = function () { location.reload(); };
    c.appendChild(e); c.appendChild(t); c.appendChild(b); w.appendChild(c); document.body.appendChild(w);
  }

  var watchBusy = false;
  function checkMembership() {
    var s = readSession();
    if (!s || !s.uid || watchBusy) return Promise.resolve(null);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve(null);
    watchBusy = true;
    return freshToken().then(function (t) {
      return api('/rest/v1/rpc/is_shop_member', { method: 'POST', token: t, body: {} });
    }).then(function (v) {
      watchBusy = false;
      if (v === false) kickScreen('\u062D\u0633\u0627\u0628\u0643 \u0627\u062A\u0634\u0627\u0644 \u0645\u0646 \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062C \u2014 \u0643\u0644\u0651\u0645 \u0635\u0627\u062D\u0628 \u0627\u0644\u0645\u062D\u0644');
      return v;
    }).catch(function (err) {
      watchBusy = false;
      if (err && (err.status === 401 || err.status === 403)) kickScreen('\u062D\u0633\u0627\u0628\u0643 \u0627\u062A\u0634\u0627\u0644 \u0645\u0646 \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062C \u2014 \u0643\u0644\u0651\u0645 \u0635\u0627\u062D\u0628 \u0627\u0644\u0645\u062D\u0644');
      return null;
    });
  }

  function membershipWatch() {
    setTimeout(checkMembership, 4000);
    setInterval(checkMembership, 45000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) checkMembership(); });
    window.addEventListener('online', checkMembership);
  }

  function signOut() {
    var s = readSession();
    clearSession();
    if (s && s.token) {
      api('/auth/v1/logout', { method: 'POST', token: s.token }).catch(function () {});
    }
    return Promise.resolve(true);
  }

  function session() { return readSession(); }

  window.BarakaAuth = {
    emailFor: emailFor,
    validUser: validUser,
    session: session,
    signIn: signIn,
    getRemember: getRemember,
    setRemember: setRemember,
    createAccount: createAccount,
    freshToken: freshToken,
    me: me,
    deviceId: deviceId,
    deviceLabel: deviceLabel,
    bindDevice: bindDevice,
    releaseDevice: releaseDevice,
    listMembers: listMembers,
    updateScreens: updateScreens,
    deleteMember: deleteMember,
    shopHasMembers: shopHasMembers,
    checkMembership: checkMembership,
    membershipWatch: membershipWatch,
    setMemberCredentials: setMemberCredentials,
    saveProfile: saveProfile,
    changePassword: changePassword,
    signOut: signOut
  };
})();
