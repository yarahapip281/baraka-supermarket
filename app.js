/* سوبر ماركت البركة — الشاشات والتفاعل
   كل التخزين والتعامل مع البيانات بيمر على BarakaDB (db.js)،
   عشان نقدر نوصّل مزامنة بين الموبايلات بعدين من غير ما نلمس الشاشات. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var DB = window.BarakaDB;

  /* نسخة في الذاكرة للعرض السريع، بتتجدد من BarakaDB بعد كل تعديل */
  var products = [];
  var sales = [];
  var damaged = [];
  var reps = [];

  var cart = [];
  var editingId = null;
  /* البند: بقالة / عطارة / منظفات — الافتراضي بقالة */
  var CATS = ['بقالة', 'عطارة', 'منظفات', 'ألبان'];
  /* عطارة وألبان بيتوزنوا بالكيلو، مش بالكراتين */
  function isWeightCat(c) { return c === 'عطارة' || c === 'ألبان'; }
  var CAT_DEFAULT = 'بقالة';
  var curCat = CAT_DEFAULT;
  var photoData = null;
  var damageKind = 'تالف';
  var pickedDamage = null;
  var scanControls = null;

  /* ===== أدوات ===== */
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  var moneyFmt = new Intl.NumberFormat('ar-EG-u-nu-latn', { maximumFractionDigits: 2 });
  function money(v) { return moneyFmt.format(Math.round((Number(v) || 0) * 100) / 100) + ' ج.م'; }
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }

  var dayFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  var timeFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });

  function dayKey(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function dayLabel(key) {
    var p = key.split('-');
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    var label = dayFmt.format(d);
    if (key === dayKey(Date.now())) label = 'النهاردة — ' + label;
    return label;
  }
  function timeLabel(ts) { return timeFmt.format(new Date(ts)); }

  function norm(s) {
    return String(s == null ? '' : s)
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }
  function digits(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }

  function findProductByCode(code) {
    var d = digits(code);
    if (!d) return null;
    for (var i = 0; i < products.length; i++) {
      if (products[i].code && digits(products[i].code) === d) return products[i];
    }
    return null;
  }
  function searchProducts(q) {
    var nq = norm(q);
    var dq = digits(q);
    if (!nq && !dq) return [];
    var out = [];
    for (var i = 0; i < products.length; i++) {
      var p = products[i];
      var hitName = nq && norm(p.name).indexOf(nq) !== -1;
      var hitCode = dq && p.code && digits(p.code).indexOf(dq) !== -1;
      if (hitName || hitCode) out.push(p);
      if (out.length >= 12) break;
    }
    return out;
  }

  /* ===== تحميل البيانات من طبقة التخزين ===== */
  function refresh() {
    return Promise.all([DB.products.list(), DB.sales.list(), DB.damaged.list(), DB.reps.list()]).then(function (r) {
      products = r[0] || [];
      sales = r[1] || [];
      damaged = r[2] || [];
      reps = r[3] || [];
    });
  }

  function refreshAndRender() {
    return refresh().then(function () { renderAll(); });
  }

  function storageProblem() {
    toast('مساحة الموبايل امتلت — امسح شوية صور أصناف وحاول تاني');
  }

  /* ===== توست ===== */
  var toastTimer = null;
  function appShareUrl() {
    if (/^https?:/.test(location.protocol)) return location.origin + location.pathname;
    return 'https://yarahapip281.github.io/baraka-supermarket/';
  }

  function shareApp() {
    var url = appShareUrl();
    var text = 'سوبر ماركت البركة — برنامج الكاشير. افتحه من الرابط ده:';
    if (navigator.share) {
      try { navigator.share({ title: 'البركة', text: text, url: url }).catch(function () {}); return; } catch (e) {}
    }
    copyText(url + '\n' + text);
  }

  function copyText(txt) {
    var done = function () { toast('الرابط اتنسخ — ابعته لأي حد'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done, function () { legacyCopy(txt, done); });
      return;
    }
    legacyCopy(txt, done);
  }

  function legacyCopy(txt, done) {
    try {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      done();
    } catch (e) { toast(txt); }
  }

  function toast(msg, actionLabel, action) {
    var box = $('toast');
    box.textContent = '';
    var span = document.createElement('span');
    span.textContent = msg;
    box.appendChild(span);
    if (actionLabel && action) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-action';
      b.textContent = actionLabel;
      b.addEventListener('click', function () { hideToast(); action(); });
      box.appendChild(b);
    }
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, actionLabel ? 6000 : 2600);
  }
  function hideToast() { $('toast').hidden = true; }

  /* ===== تنقل بين الشاشات ===== */
  function showView(name, skipGate) {
    if (name === 'users' && !skipGate && !ownerKnown() && !usersUnlocked()) {
      openUsersGate(function () { showView('users', true); });
      return;
    }
    if (name !== 'sale' && !allowed(name)) { toast('الشاشة دي مش متاحة لحسابك'); return; }
    ['sale', 'products', 'stock', 'damaged', 'reports', 'reps', 'users'].forEach(function (v) {
      var sec = $('view-' + v);
      if (sec) sec.hidden = (v !== name);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.classList.toggle('active', t.getAttribute('data-view') === name);
    });
    if (name !== 'sale') stopScanner();
    if (name === 'products') renderProductList();
    if (name === 'stock') renderStockList();
    if (name === 'damaged') renderDamagedList();
    if (name === 'reports') renderReports();
    if (name === 'reps') renderReps();
    if (name === 'users') renderUsers();
    if (name === 'sale') { renderOutList(); $('saleName').focus(); }
    closeMenu();
    window.scrollTo(0, 0);
  }

  function renderAll() {
    renderCart();
    renderOutList();
    renderProductList();
    renderStockList();
    renderDamagedList();
    renderReports();
    renderReps();
    renderSyncNote();
    renderExpiryWarnings();
  }

  /* ===== تواريخ الصلاحية ===== */
  var EXPIRY_WARN_DAYS = 20;

  function daysToExpiry(expDate) {
    if (!expDate) return null;
    var parts = String(expDate).split('-');
    if (parts.length !== 3) return null;
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (isNaN(d.getTime())) return null;
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((d.getTime() - today.getTime()) / 86400000);
  }

  function daysText(d) {
    if (d < 0) return 'انتهت صلاحيته من ' + Math.abs(d) + ' يوم';
    if (d === 0) return 'ينتهي النهاردة';
    return 'باقي ' + d + ' يوم';
  }

  function renderExpiryWarnings() {
    var box = $('expiryWarn');
    if (!box) return;
    var soon = [];
    products.forEach(function (p) {
      var d = daysToExpiry(p.expDate);
      if (d === null || d > EXPIRY_WARN_DAYS) return;
      soon.push({ p: p, d: d });
    });
    if (!soon.length) { box.hidden = true; box.textContent = ''; return; }
    soon.sort(function (x, y) { return x.d - y.d; });
    box.textContent = '';
    var title = document.createElement('div');
    title.className = 'expiry-title';
    title.textContent = soon.length === 1 ? 'صنف قرب ينتهي' : (soon.length + ' أصناف قرب تنتهي');
    box.appendChild(title);
    var ul = document.createElement('ul');
    soon.forEach(function (it) {
      var li = document.createElement('li');
      li.textContent = it.p.name + ' — ' + daysText(it.d);
      if (it.d <= 5) li.className = 'expiry-hot';
      ul.appendChild(li);
    });
    box.appendChild(ul);
    box.hidden = false;
  }

  /* =========================================================
     شاشة البيع
     ========================================================= */
  function lineTotal(l) {
    var lvl = l.lvlPrice != null ? Number(l.lvlPrice) : (Number(l.price) || 0) * (Number(l.mult) || 1);
    return lvl * (Number(l.qty) || 0);
  }

  function cartTotal() {
    return cart.reduce(function (s, l) { return s + lineTotal(l); }, 0);
  }

  function unitLabelOf(u) {
    return u === 'carton' ? 'كرتونة' : (u === 'box' ? 'علبة' : 'وحدة');
  }

  function unitMultiplier(p, u) {
    if (!p) return 0;
    if (u === 'unit') return 1;
    var pc = Number(p.perCarton) || 0;
    var pb = Number(p.perBox) || 0;
    if (u === 'box') return pb > 0 ? pb : 0;
    if (u === 'carton') return (pc > 0 && pb > 0) ? pc * pb : 0;
    return 1;
  }

  /* أسعار الكرتونة والعلبة والوحدة: هو بيكتب اللي يعرفه،
     والبرنامج بيحسب الباقي من تركيبة الصنف. */
  function packCounts(pc, pb) {
    var perBox = Number(pb) > 0 ? Number(pb) : 0;
    var boxes = Number(pc) > 0 ? Number(pc) : 0;
    return { unit: 1, box: perBox, carton: (perBox > 0 && boxes > 0) ? perBox * boxes : 0 };
  }

  var PRICE_FIELDS = {
    sell: { carton: 'pPriceCarton', box: 'pPriceBox', unit: 'pPrice' },
    whole: { carton: 'pWholeCarton', box: 'pWholeBox', unit: 'pWholesale' }
  };
  var priceAuto = false;

  function syncPriceLevels(kind, level) {
    if (priceAuto) return;
    var fields = PRICE_FIELDS[kind];
    if (!fields) return;
    var src = $(fields[level]);
    if (!src) return;
    var raw = src.value.trim();
    var counts = packCounts($('pPerCarton').value, $('pPerBox').value);
    if (raw === '' || !isFinite(parseFloat(raw)) || !(counts[level] > 0)) return;
    var perUnit = parseFloat(raw) / counts[level];
    if (!isFinite(perUnit) || perUnit <= 0) return;
    priceAuto = true;
    ['carton', 'box', 'unit'].forEach(function (lv) {
      if (lv === level) return;
      var el = $(fields[lv]);
      if (!el || !(counts[lv] > 0)) return;
      el.value = String(Math.round(perUnit * counts[lv] * 100) / 100);
    });
    priceAuto = false;
  }

  function refreshPriceFromUnit() {
    syncPriceLevels('sell', 'unit');
    syncPriceLevels('whole', 'unit');
  }

  function numOrNull(v) {
    var str = String(v == null ? '' : v).trim();
    if (str === '') return null;
    var n = parseFloat(str);
    if (!isFinite(n) || n < 0) return null;
    return Math.round(n * 100) / 100;
  }

  /* سعر الوحدة، ولو مش مكتوب نجيبه من أي مستوى متسجل */
  function perUnitFrom(p, keys) {
    if (!p) return null;
    var direct = p[keys.unit];
    if (direct != null && direct !== '') return Number(direct);
    var perBox = unitMultiplier(p, 'box');
    if (p[keys.box] != null && p[keys.box] !== '' && perBox > 0) return Number(p[keys.box]) / perBox;
    var perCarton = unitMultiplier(p, 'carton');
    if (p[keys.carton] != null && p[keys.carton] !== '' && perCarton > 0) return Number(p[keys.carton]) / perCarton;
    return null;
  }

  /* سعر البيع للمستوى اللي هيتباع بيه (كرتونة/علبة/وحدة) زي ما هو مكتوب */
  function levelSellPrice(p, u) {
    if (!p) return 0;
    var v = u === 'carton' ? p.priceCarton : (u === 'box' ? p.priceBox : p.price);
    if (v != null && v !== '') return Number(v) || 0;
    var pu = perUnitFrom(p, { carton: 'priceCarton', box: 'priceBox', unit: 'price' });
    if (pu == null) return 0;
    return Math.round(pu * (unitMultiplier(p, u) || 1) * 10000) / 10000;
  }

  /* سعر الجملة للمستوى، ولو مش مكتوب نجيبه من أي مستوى متسجل */
  function levelWholePrice(p, u) {
    if (!p) return null;
    var v = u === 'carton' ? p.wholesaleCarton : (u === 'box' ? p.wholesaleBox : p.wholesale);
    if (v != null && v !== '') return Number(v);
    var pu = perUnitFrom(p, { carton: 'wholesaleCarton', box: 'wholesaleBox', unit: 'wholesale' });
    if (pu == null) return null;
    return Math.round(pu * (unitMultiplier(p, u) || 1) * 10000) / 10000;
  }

  function levelPrice(p, u, kind) {
    if (kind === 'whole') {
      var w = levelWholePrice(p, u);
      return w == null ? 0 : w;
    }
    return levelSellPrice(p, u);
  }

  function unitSellPrice(p, u) {
    var per = unitMultiplier(p, u) || 1;
    return Math.round(levelSellPrice(p, u) / per * 10000) / 10000;
  }

  function unitWholePrice(p, u) {
    var lv = levelWholePrice(p, u);
    if (lv == null) return null;
    var per = unitMultiplier(p, u) || 1;
    return Math.round(lv / per * 10000) / 10000;
  }

  function lineUnits(l) {
    return (Number(l.qty) || 0) * (Number(l.mult) || 1);
  }

  function addToCart(product, unit, qty) {
    if (!product) return;
    var u = unit || 'unit';
    var isKg = u === 'kg';
    var mult = isKg ? 1 : unitMultiplier(product, u);
    if (!isKg && u !== 'unit' && !mult) {
      toast('الصنف ده مش متحدد فيه العلبة أو الكرتونة');
      return;
    }
    var count = Number(qty) > 0 ? Number(qty) : 1;
    var key = product.id + '|' + u;
    var line = null;
    for (var i = 0; i < cart.length; i++) {
      if (cart[i].key === key) { line = cart[i]; break; }
    }
    if (line) {
      line.qty = Math.round((Number(line.qty) + count) * 1000) / 1000;
    } else cart.push({
      key: key,
      productId: product.id,
      name: product.name,
      price: isKg ? num(product.price) : unitSellPrice(product, u),
      wholesale: isKg ? null : unitWholePrice(product, u),
      lvlPrice: isKg ? null : levelSellPrice(product, u),
      lvlWhole: isKg ? null : levelWholePrice(product, u),
      unit: u,
      unitLabel: isKg ? 'كجم' : unitLabelOf(u),
      mult: isKg ? 1 : mult,
      qty: count
    });
    renderCart();
    toast('اتضاف: ' + product.name + ' — ' + count + ' ' + unitLabelOf(u));
  }

  function renderCart() {
    var list = $('cartList');
    list.textContent = '';
    cart.forEach(function (line, idx) {
      var li = document.createElement('li');
      li.className = 'cart-row';

      var info = document.createElement('div');
      info.className = 'cart-info';
      var nm = document.createElement('div');
      nm.className = 'cart-name';
      nm.textContent = line.name;
      var sub = document.createElement('div');
      sub.className = 'cart-sub';
      var lvlShown = line.lvlPrice != null ? Number(line.lvlPrice) : num(line.price) * (Number(line.mult) || 1);
      if (line.unit === 'kg') {
        sub.textContent = money(line.price) + ' للكيلو';
      } else {
        sub.textContent = (line.unit && line.unit !== 'unit')
          ? money(lvlShown) + ' لل' + line.unitLabel + ' · ' + money(line.price) + ' للوحدة (' + line.mult + ' وحدة)'
          : money(line.price) + ' للوحدة';
      }
      var uq = document.createElement('div');
      uq.className = 'cart-units';
      uq.textContent = line.unit === 'kg'
        ? (line.qty + ' كجم · ' + money(Math.round(num(line.price) * line.qty * 100) / 100))
        : (line.qty + ' ' + (line.unitLabel || 'وحدة') + ' = ' + lineUnits(line) + ' وحدة');
      info.appendChild(nm);
      info.appendChild(sub);
      info.appendChild(uq);

      var qty = document.createElement('div');
      qty.className = 'qty';
      var minus = document.createElement('button');
      minus.type = 'button';
      minus.textContent = '−';
      minus.setAttribute('aria-label', 'تقليل');
      minus.addEventListener('click', function () {
        line.qty = Number(line.qty) - 1;
        if (line.qty <= 0) cart.splice(idx, 1);
        renderCart();
      });
      var qv = document.createElement('span');
      qv.textContent = line.qty;
      var plus = document.createElement('button');
      plus.type = 'button';
      plus.textContent = '+';
      plus.setAttribute('aria-label', 'زيادة');
      plus.addEventListener('click', function () {
        line.qty = Number(line.qty) + 1;
        renderCart();
      });
      qty.appendChild(minus); qty.appendChild(qv); qty.appendChild(plus);

      var total = document.createElement('div');
      total.className = 'cart-total';
      total.textContent = money(lineTotal(line));

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'del-btn';
      del.setAttribute('aria-label', 'مسح من الفاتورة');
      del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 11v5M14 11v5"/></svg>';
      del.addEventListener('click', function () {
        cart.splice(idx, 1);
        renderCart();
      });

      li.appendChild(info); li.appendChild(qty); li.appendChild(total); li.appendChild(del);
      list.appendChild(li);
    });

    $('cartEmpty').hidden = cart.length > 0;
    $('cartTotal').textContent = money(cartTotal());
    $('sellBtn').disabled = cart.length === 0;
  }

  /* ===== فلوس خارجة من المحل ===== */
  var OUT_KIND = 'خرج';
  var outRepId = null;   /* المورد اللي بنسجل له دفعة من شاشة البيع */
  function isOut(r) { return !!r && r.kind === OUT_KIND; }

  function renderOutList() {
    var list = $('outList');
    if (!list) return;
    list.textContent = '';
    var day = dayKey(Date.now());
    var rows = damaged.filter(function (r) { return isOut(r) && (r.day || dayKey(r.ts)) === day; })
      .sort(function (x, y) { return y.ts - x.ts; });
    var total = 0;
    rows.forEach(function (r) {
      total += Number(r.price) || 0;
      var li = document.createElement('li');
      li.className = 'out-row';
      var txt = document.createElement('div');
      txt.className = 'out-txt';
      txt.textContent = money(Number(r.price) || 0) + (r.repName ? ' — دفعة لـ ' + r.repName : (r.name ? ' — ' + r.name : ''));
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'del-btn';
      del.setAttribute('aria-label', 'مسح');
      del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 11v5M14 11v5"/></svg>';
      del.addEventListener('click', function () {
        var rep = r.repId ? reps.filter(function (x) { return x.id === r.repId; })[0] : null;
        var chain = Promise.resolve();
        if (rep && r.repEntryId) {
          var left = (rep.entries || []).filter(function (e) { return e.id !== r.repEntryId; });
          chain = DB.reps.save(Object.assign({}, rep, { entries: left }));
        }
        chain.then(function () { return DB.damaged.remove(r.id); })
          .then(refreshAndRender).catch(storageProblem);
      });
      li.appendChild(txt); li.appendChild(del);
      list.appendChild(li);
    });
    var sumEl = $('outDayTotal');
    if (sumEl) sumEl.textContent = rows.length ? 'خرج النهاردة: ' + money(Math.round(total * 100) / 100) : '';
  }

  function repById(id) {
    return id ? (reps.filter(function (x) { return x.id === id; })[0] || null) : null;
  }

  function clearOutRep() {
    outRepId = null;
    if ($('outSug')) $('outSug').hidden = true;
    if ($('outRepChip')) $('outRepChip').hidden = true;
    if ($('outRepChipTxt')) $('outRepChipTxt').textContent = '';
  }

  function pickOutRep(r) {
    if (!r) return;
    outRepId = r.id;
    if ($('outReason')) $('outReason').value = r.name || '';
    if ($('outSug')) $('outSug').hidden = true;
    var tot = repTotals(r);
    var left = Math.abs(tot.diff) < 0.005 ? 'متصافي'
      : (tot.diff > 0 ? 'الباقي ' + money(tot.diff) + ' ليه' : 'الباقي ' + money(-tot.diff) + ' عليه');
    if ($('outRepChipTxt')) $('outRepChipTxt').textContent = 'دفعة لـ ' + (r.name || 'مورد') + ' — ' + left;
    if ($('outRepChip')) $('outRepChip').hidden = false;
    if ($('outAmount')) $('outAmount').focus();
  }

  function renderOutSug() {
    var box = $('outSug');
    if (!box) return;
    /* اقتراحات الموردين بس لما يكتب في الخانة — لو كتب سبب عادي مفيش اقتراحات */
    var q = norm($('outReason') ? $('outReason').value : '');
    if (!q) { box.hidden = true; return; }
    var arr = reps.filter(function (r) {
      return norm(r.name).indexOf(q) > -1 || norm(r.company || '').indexOf(q) > -1 || norm(r.phone || '').indexOf(q) > -1;
    }).slice(0, 8);
    box.textContent = '';
    if (!arr.length) { box.hidden = true; return; }
    arr.forEach(function (r) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sug-btn';
      var main = document.createElement('div');
      main.className = 'sug-main';
      var nm = document.createElement('span');
      nm.className = 'sug-name';
      nm.textContent = r.name || 'مورد';
      main.appendChild(nm);
      var meta = document.createElement('span');
      meta.className = 'sug-meta';
      meta.textContent = [r.company, r.phone].filter(Boolean).join(' · ') || 'من غير شركة';
      main.appendChild(meta);
      btn.appendChild(main);
      var tot = repTotals(r);
      var pr = document.createElement('span');
      pr.className = 'sug-price';
      pr.textContent = Math.abs(tot.diff) < 0.005 ? 'متصافي'
        : (tot.diff > 0 ? money(tot.diff) + ' ليه' : money(-tot.diff) + ' عليه');
      btn.appendChild(pr);
      btn.addEventListener('click', function () { pickOutRep(r); });
      li.appendChild(btn);
      box.appendChild(li);
    });
    box.hidden = false;
  }

  function saveOut() {
    var amount = numOrNull($('outAmount').value);
    var reason = String($('outReason').value || '').trim();
    var err = $('outErr');
    if (amount == null || amount <= 0) {
      if (err) { err.textContent = 'اكتب مبلغ صح'; err.hidden = false; }
      $('outAmount').focus();
      return;
    }
    if (err) err.hidden = true;
    var rep = repById(outRepId);
    var outId = uid();
    var entryId = rep ? uid() : null;
    var rec = {
      id: outId,
      ts: Date.now(),
      day: dayKey(Date.now()),
      kind: OUT_KIND,
      name: rep ? rep.name : (reason || 'خرج فلوس'),
      qty: 1,
      price: amount,
      wholesale: null,
      note: reason,
      repId: rep ? rep.id : null,
      repName: rep ? rep.name : null,
      repEntryId: entryId
    };
    var chain = Promise.resolve();
    if (rep) {
      var entries = (rep.entries || []).slice();
      entries.push({
        id: entryId,
        type: 'pay',
        amount: Math.round(amount * 100) / 100,
        note: reason,
        ts: rec.ts,
        photo: null,
        outId: outId
      });
      chain = DB.reps.save(Object.assign({}, rep, { entries: entries }));
    }
    chain.then(function () { return DB.damaged.save(rec); })
      .then(function () {
        $('outAmount').value = '';
        $('outReason').value = '';
        clearOutRep();
        return refreshAndRender();
      })
      .then(function () {
        toast(rep ? ('اتسجلت دفعة ' + money(amount) + ' لـ ' + rep.name)
                  : ('اتسجل خروج ' + money(amount) + (reason ? ' — ' + reason : '')));
      }).catch(storageProblem);
  }

  /* ===== اختيار الوحدة والعدد قبل الإضافة ===== */
  var pickedProduct = null;
  var pickedUnit = 'unit';
  var pickedQty = 1;

  function openPick(p) {
    if (!p) return;
    pickedProduct = p;
    pickedUnit = p.weight ? 'kg' : 'unit';
    pickedQty = 1;
    var wt = !!p.weight;
    if ($('pickKgWrap')) $('pickKgWrap').hidden = !wt;
    if ($('pickUnits')) $('pickUnits').hidden = wt;
    var qtyBox = document.querySelector('#pickBox .pick-qty');
    if (qtyBox) qtyBox.hidden = wt;
    if ($('pickKg')) $('pickKg').value = '';
    markQuickKg(0);
    if (wt) {
      $('pickName').textContent = p.name + ' — ' + money(p.price) + ' للكيلو';
      $('pickNote').textContent = 'اكتب الوزن بالكيلو';
      $('pickBox').hidden = false;
      $('suggestions').hidden = true;
      setTimeout(function () { if ($('pickKg')) $('pickKg').focus(); }, 60);
      return;
    }
    var priceTxt = money(p.price) + ' للوحدة';
    $('pickName').textContent = p.name + ' — ' + priceTxt;
    var hasBox = unitMultiplier(p, 'box') > 0;
    var hasCarton = unitMultiplier(p, 'carton') > 0;
    Array.prototype.forEach.call(document.querySelectorAll('#pickUnits .unit-btn'), function (b) {
      var u = b.getAttribute('data-unit');
      b.disabled = !(u === 'unit' || (u === 'box' ? hasBox : hasCarton));
      b.classList.toggle('active', u === 'unit');
      var sp = b.querySelector('.unit-price');
      if (sp) {
        var up = b.disabled ? null : levelPrice(p, u, 'sell');
        sp.textContent = up != null ? money(up) : '';
      }
    });
    $('pickBox').hidden = false;
    $('suggestions').hidden = true;
    renderPick();
  }

  function renderPick() {
    if (!pickedProduct) return;
    if (pickedProduct.weight) { updatePickKgNote(); return; }
    $('pickQty').textContent = String(pickedQty);
    var mult = unitMultiplier(pickedProduct, pickedUnit);
    var units = pickedQty * (mult || 1);
    var total = num(levelPrice(pickedProduct, pickedUnit, 'sell')) * pickedQty;
    var txt;
    if (pickedUnit === 'unit') txt = units + ' وحدة · ' + money(total);
    else txt = pickedQty + ' ' + unitLabelOf(pickedUnit) + ' = ' + units + ' وحدة · ' + money(total);
    $('pickNote').textContent = txt;
    Array.prototype.forEach.call(document.querySelectorAll('#pickUnits .unit-btn'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-unit') === pickedUnit);
    });
  }

  function closePick() {
    pickedProduct = null;
    if ($('pickBox')) $('pickBox').hidden = true;
  }

  function pickKgValue() {
    var raw = ($('pickKg') && $('pickKg').value || '').trim();
    var v = parseFloat(raw);
    return (isFinite(v) && v > 0) ? Math.round(v * 1000) / 1000 : 0;
  }

  function markQuickKg(kg) {
    Array.prototype.forEach.call(document.querySelectorAll('#pickKgQuick .kg-btn'), function (b) {
      var v = parseFloat(b.getAttribute('data-kg'));
      b.classList.toggle('on', isFinite(v) && kg > 0 && Math.abs(v - kg) < 0.001);
    });
  }

  function updatePickKgNote() {
    if (!pickedProduct || !pickedProduct.weight) return;
    var kg = pickKgValue();
    markQuickKg(kg);
    if (!kg) { $('pickNote').textContent = 'اكتب الوزن بالكيلو'; return; }
    $('pickNote').textContent = kg + ' كجم × ' + money(pickedProduct.price) + ' = ' +
      money(Math.round(kg * num(pickedProduct.price) * 100) / 100);
  }

  function addPicked() {
    if (!pickedProduct) return;
    var p = pickedProduct, u = pickedUnit, q = pickedQty;
    if (p.weight) {
      var kg = pickKgValue();
      if (!kg) { toast('اكتب الوزن بالكيلو الأول'); if ($('pickKg')) $('pickKg').focus(); return; }
      closePick();
      addToCart(p, 'kg', kg);
      clearSaleSearch();
      return;
    }
    closePick();
    addToCart(p, u, q);
    clearSaleSearch();
  }

  /* دوسة على الصنف: لو ليه علبة/كرتونة نفتح اختيار الوحدة والكمية،
     ولو وحدة بس يتحط في الفاتورة على طول */
  function chooseProduct(p) {
    if (!p) return;
    if (p.weight) { openPick(p); return; }
    var hasPack = unitMultiplier(p, 'box') > 0 || unitMultiplier(p, 'carton') > 0;
    if (hasPack) { openPick(p); return; }
    addToCart(p, 'unit', 1);
    clearSaleSearch();
  }

  function renderSaleSuggestions() {
    var q = $('saleName').value;
    var list = $('suggestions');
    list.textContent = '';
    var qq = q.trim();
    if (!qq) { list.hidden = true; return; }

    var matches = searchProducts(qq);
    matches.forEach(function (p) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sug-btn';

      var main = document.createElement('div');
      main.className = 'sug-main';
      var nm = document.createElement('div');
      nm.className = 'sug-name';
      nm.textContent = p.name;
      var meta = document.createElement('div');
      meta.className = 'sug-meta';
      meta.textContent = p.code ? ('كود: ' + p.code) : 'من غير كود';
      main.appendChild(nm); main.appendChild(meta);

      var price = document.createElement('div');
      price.className = 'sug-price';
      price.textContent = p.weight ? (money(p.price) + ' /كيلو') : money(p.price);

      btn.appendChild(main); btn.appendChild(price);
      btn.addEventListener('click', function () {
        chooseProduct(p);
      });
      li.appendChild(btn);
      list.appendChild(li);
    });

    var liAdd = document.createElement('li');
    var addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'sug-btn sug-add';
    addBtn.textContent = matches.length ? '+ إضافة صنف جديد' : 'مفيش صنف بالاسم ده — ضيفه جديد';
    addBtn.addEventListener('click', function () {
      prefillNewProduct(qq);
      showView('products');
    });
    liAdd.appendChild(addBtn);
    list.appendChild(liAdd);
    list.hidden = false;
  }

  function clearSaleSearch() {
    $('saleName').value = '';
    $('saleCode').value = '';
    $('suggestions').hidden = true;
    $('suggestions').textContent = '';
    $('saleName').focus();
  }

  function moveStock(items, sign) {
    var jobs = [];
    items.forEach(function (l) {
      if (!l.productId) return;
      var p = null;
      for (var i = 0; i < products.length; i++) {
        if (products[i].id === l.productId) { p = products[i]; break; }
      }
      if (!p) return;
      if (p.stock == null) return; /* العدد مش متسجل — منخترعش رقم */
      var cur = Number(p.stock) || 0;
      var rec = Object.assign({}, p);
      rec.stock = cur + sign * lineUnits(l);
      jobs.push(DB.products.save(rec));
    });
    return Promise.all(jobs);
  }

  function completeSale(payment) {
    if (!cart.length) { toast('العربة فاضية'); return; }
    var total = cartTotal();
    var sale = {
      ts: Date.now(),
      day: dayKey(Date.now()),
      total: Math.round(total * 100) / 100,
      payment: payment || 'cash',
      items: cart.map(function (l) {
        return {
          productId: l.productId,
          name: l.name,
          price: Number(l.price) || 0,
          wholesale: l.wholesale != null ? Number(l.wholesale) : null,
          lvlPrice: l.lvlPrice != null ? Number(l.lvlPrice) : null,
          lvlWhole: l.lvlWhole != null ? Number(l.lvlWhole) : null,
          qty: lineUnits(l),
          packCount: Number(l.qty) || 0,
          packUnit: l.unitLabel || 'وحدة',
          packUnits: lineUnits(l)
        };
      })
    };
    DB.sales.save(sale).then(function (saved) {
      cart = [];
      renderCart();
      return moveStock(sale.items, -1).then(function () {
        return refreshAndRender().then(function () {
          showReceipt(saved);
        });
      });
    }).catch(storageProblem);
  }

  /* ===== فاتورة البيع: بتظهر بعد تحديد الدفع، وتحتها طباعة ===== */
  var lastSale = null;

  function saleLineRows(s) {
    return (s.items || []).map(function (it) {
      var packs = Number(it.packCount) > 0 ? Number(it.packCount) : (Number(it.qty) || 0);
      var units = Number(it.qty) || packs;
      var total = (it.lvlPrice != null && Number(it.packCount) > 0)
        ? Number(it.lvlPrice) * Number(it.packCount)
        : (Number(it.price) || 0) * units;
      return {
        name: it.name,
        qty: packs + ' ' + (it.packUnit || 'وحدة'),
        price: packs > 0 ? Math.round(total / packs * 100) / 100 : total,
        total: Math.round(total * 100) / 100
      };
    });
  }

  function saleNumber(s) {
    var list = daySalesAsc(s.day || dayKey(s.ts));
    for (var i = 0; i < list.length; i++) { if (list[i].id === s.id) return i + 1; }
    return 1;
  }

  function showReceipt(s) {
    if (!$('receiptModal') || !$('receiptBody')) return;
    lastSale = s;
    var rows = saleLineRows(s).map(function (l) {
      return '<li class="rc-row"><span class="rc-name">' + esc(l.name) + '</span>' +
        '<span class="rc-qty">' + esc(l.qty) + '</span>' +
        '<span class="rc-price">' + money(l.price) + '</span>' +
        '<span class="rc-total">' + money(l.total) + '</span></li>';
    }).join('');
    $('receiptBody').innerHTML =
      '<div class="rc-shop">سوبر ماركت البركة</div>' +
      '<div class="rc-kind">فاتورة</div>' +
      '<div class="rc-meta"><span>' + esc(printDateText(s.ts)) + '</span><span>#' + esc(String(saleNumber(s))) + '</span></div>' +
      '<ul class="rc-list">' + rows + '</ul>' +
      '<div class="rc-sum"><span>الإجمالي</span><strong>' + money(s.total) + '</strong></div>' +
      '<div class="rc-pay">الدفع: ' + esc(payLabel(s.payment)) + '</div>';
    $('receiptModal').hidden = false;
  }

  function closeReceipt() {
    if ($('receiptModal')) $('receiptModal').hidden = true;
  }

  /* حذف أي فاتورة من المبيعات — بتأكيد، وبترجّع الكميات للمخزون */
  function askDeleteSale(s) {
    var q = 'تحذف الفاتورة؟\n' +
      'وقت الفاتورة ' + timeLabel(s.ts) + ' — ' + money(s.total) + '\n' +
      'هترجع الكميات للمخزون، وتتخصم من مبيعات اليوم.';
    if (!window.confirm(q)) return;
    DB.sales.remove(s.id).then(function () {
      return moveStock(s.items, 1);
    }).then(function () {
      return refreshAndRender();
    }).then(function () {
      toast('اتحذفت الفاتورة');
    }).catch(storageProblem);
  }

  function undoLastSale() {
    var s = lastSale;
    if (!s) { closeReceipt(); return; }
    DB.sales.remove(s.id).then(function () {
      return moveStock(s.items, 1);
    }).then(function () {
      lastSale = null;
      closeReceipt();
      return refreshAndRender();
    }).then(function () {
      toast('اتلغت الفاتورة');
    }).catch(storageProblem);
  }

  /* ===== سكانر الباركود ===== */
  function onScanned(text) {
    var p = findProductByCode(text);
    if (p) { openPick(p); return; }
    $('saleCode').value = text;
    renderSaleSuggestions();
    toast('مفيش صنف بالكود ' + text + ' — تقدر تضيفه');
  }

  function startScanner() {
    var panel = $('scanPanel');
    var video = $('scanVideo');
    var hint = $('scanHint');
    panel.hidden = false;
    hint.textContent = 'بفتح الكاميرا...';

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      hint.textContent = 'الكاميرا مش متاحة على الجهاز ده. اكتب كود الباركود في خانة البحث.';
      return;
    }
    if (typeof window.ZXingBrowser === 'undefined' || !window.ZXingBrowser.BrowserMultiFormatReader) {
      hint.textContent = 'قارئ الباركود مش محمّل. اكتب الكود في خانة البحث.';
      return;
    }

    var hints = null;
    try {
      if (window.ZXing) {
        hints = new Map();
        hints.set(window.ZXing.DecodeHintType.POSSIBLE_FORMATS, [
          window.ZXing.BarcodeFormat.EAN_13,
          window.ZXing.BarcodeFormat.EAN_8,
          window.ZXing.BarcodeFormat.UPC_A,
          window.ZXing.BarcodeFormat.UPC_E,
          window.ZXing.BarcodeFormat.CODE_128,
          window.ZXing.BarcodeFormat.CODE_39,
          window.ZXing.BarcodeFormat.ITF,
          window.ZXing.BarcodeFormat.CODABAR
        ]);
        hints.set(window.ZXing.DecodeHintType.TRY_HARDER, true);
      }
    } catch (e) { hints = null; }

    var reader = new window.ZXingBrowser.BrowserMultiFormatReader(hints, 300);
    reader.decodeFromConstraints(
      { video: { facingMode: { ideal: 'environment' } }, audio: false },
      video,
      function (result) {
        if (result) {
          var text = '';
          try { text = result.getText(); } catch (e) { text = ''; }
          stopScanner();
          if (text) onScanned(text);
        }
      }
    ).then(function (controls) {
      scanControls = controls;
      hint.textContent = 'وجّه الكاميرا على الباركود — الكود هيظهر لوحده';
    }).catch(function (err) {
      var name = (err && err.name) || '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        hint.textContent = 'الكاميرا مرفوضة. اسمح للموقع بالكاميرا من إعدادات المتصفح، أو اكتب الكود في خانة البحث.';
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        hint.textContent = 'مفيش كاميرا متاحة. اكتب الكود في خانة البحث.';
      } else {
        hint.textContent = 'مش قادر أفتح الكاميرا. اكتب كود الباركود في خانة البحث.';
      }
    });
  }

  function stopScanner() {
    try { if (scanControls && scanControls.stop) scanControls.stop(); } catch (e) {}
    scanControls = null;
    var panel = $('scanPanel');
    if (panel) panel.hidden = true;
  }

  /* =========================================================
     شاشة الأصناف
     ========================================================= */
  function prefillNewProduct(text) {
    resetProductForm();
    var t = String(text || '').trim();
    if (t && digits(t) === t) $('pCode').value = t;
    else $('pName').value = t;
    showView('products');
    setTimeout(function () { $('pPrice').focus(); }, 80);
  }

  /* ===== الكراتين والعلب والوحدات ===== */
  /* العدد (p.stock) بيفضل هو المصدر: بيعد وحدات، والبيع بينقص منه.
     الشاشة بتاخد عدد الكراتين × علب الكرتونة × وحدات العلبة وتحوّلها لوحدات.
     لو الصنف قديم وكان فيه باقي وحدات، بنحتفظ بيه في packRemainder ونرجّعه عند الحفظ. */
  var packRemainder = 0;

  function packPerUnit() {
    var pc = parseInt($('pPerCarton').value, 10);
    var pb = parseInt($('pPerBox').value, 10);
    var per = (isFinite(pc) && pc > 0 ? pc : 1) * (isFinite(pb) && pb > 0 ? pb : 1);
    return per > 0 ? per : 1;
  }

  function packPerUnitOf(pc, pb) {
    var a = Number(pc) || 0;
    var b = Number(pb) || 0;
    var per = (a > 0 ? a : 1) * (b > 0 ? b : 1);
    return per > 0 ? per : 1;
  }

  function updatePackHint() {
    var hint = $('packHint');
    if (!hint) return;
    var raw = $('pCartonsCount').value.trim();
    if (raw === '') { hint.textContent = ''; return; }
    var cartons = parseInt(raw, 10);
    if (!isFinite(cartons) || cartons < 0) { hint.textContent = ''; return; }
    var pc = parseInt($('pPerCarton').value, 10);
    var pb = parseInt($('pPerBox').value, 10);
    var hasPacks = (isFinite(pc) && pc > 0) || (isFinite(pb) && pb > 0);
    var units = cartons * packPerUnit() + packRemainder;
    var txt;
    if (!hasPacks) {
      txt = 'الإجمالي: ' + units + ' وحدة';
    } else {
      var boxes = cartons * (isFinite(pc) && pc > 0 ? pc : 1);
      txt = 'الإجمالي: ' + boxes + ' علبة · ' + units + ' وحدة';
      if (packRemainder > 0) txt += ' (منهم ' + packRemainder + ' وحدة زيادة من العدد القديم)';
    }
    hint.textContent = txt;
    refreshPriceFromUnit();
  }

  function setProductCat(c) {
    curCat = CATS.indexOf(c) > -1 ? c : CAT_DEFAULT;
    Array.prototype.forEach.call(document.querySelectorAll('#pCatSeg input'), function (r) {
      var on = r.value === curCat;
      r.checked = on;
      if (r.parentNode && r.parentNode.classList) r.parentNode.classList.toggle('on', on);
    });
    var wt = isWeightCat(curCat);
    if ($('pPackFields')) $('pPackFields').hidden = wt;
    if ($('pWeightFields')) $('pWeightFields').hidden = !wt;
  }

  function resetProductForm() {
    editingId = null;
    photoData = null;
    $('pName').value = '';
    setProductCat(CAT_DEFAULT);
    if ($('pKgPrice')) $('pKgPrice').value = '';
    if ($('pKgStock')) $('pKgStock').value = '';
    $('pPrice').value = '';
    $('pWholesale').value = '';
    $('pPriceBox').value = '';
    $('pPriceCarton').value = '';
    $('pWholeBox').value = '';
    $('pWholeCarton').value = '';
    $('pCartonsCount').value = '';
    $('pPerCarton').value = '';
    $('pPerBox').value = '';
    packRemainder = 0;
    if ($('packHint')) $('packHint').textContent = '';
    $('pCode').value = '';
    $('pProdDate').value = '';
    $('pExpDate').value = '';
    $('pPhoto').value = '';
    $('pError').hidden = true;
    $('productFormTitle').textContent = 'إضافة صنف جديد';
    $('pSave').textContent = 'حفظ الصنف';
    $('pCancel').hidden = true;
    $('pPhotoLabel').textContent = 'صوّر الصنف';
    $('pPhotoPreview').hidden = true;
    $('pPhotoImg').removeAttribute('src');
  }

  function startEditProduct(p) {
    resetProductForm();
    editingId = p.id;
    photoData = p.photo || null;
    $('pName').value = p.name || '';
    setProductCat(p.cat || CAT_DEFAULT);
    if ($('pKgPrice')) $('pKgPrice').value = p.price != null ? String(p.price) : '';
    if ($('pKgStock')) $('pKgStock').value = p.stock != null ? String(p.stock) : '';
    $('pPrice').value = p.price != null && !p.weight ? String(p.price) : '';
    $('pWholesale').value = p.wholesale != null ? String(p.wholesale) : '';
    var counts0 = packCounts(p.perCarton, p.perBox);
    $('pPriceBox').value = p.priceBox != null ? String(p.priceBox)
      : (p.price != null && counts0.box > 0 ? String(Math.round(num(p.price) * counts0.box * 100) / 100) : '');
    $('pPriceCarton').value = p.priceCarton != null ? String(p.priceCarton)
      : (p.price != null && counts0.carton > 0 ? String(Math.round(num(p.price) * counts0.carton * 100) / 100) : '');
    $('pWholeBox').value = p.wholesaleBox != null ? String(p.wholesaleBox)
      : (p.wholesale != null && counts0.box > 0 ? String(Math.round(num(p.wholesale) * counts0.box * 100) / 100) : '');
    $('pWholeCarton').value = p.wholesaleCarton != null ? String(p.wholesaleCarton)
      : (p.wholesale != null && counts0.carton > 0 ? String(Math.round(num(p.wholesale) * counts0.carton * 100) / 100) : '');
    $('pPerCarton').value = p.perCarton != null ? String(p.perCarton) : '';
    $('pPerBox').value = p.perBox != null ? String(p.perBox) : '';
    if (p.stock != null) {
      var perUnit = packPerUnitOf(p.perCarton, p.perBox);
      var cartonsNow = Math.floor(Number(p.stock) / perUnit);
      packRemainder = Number(p.stock) - cartonsNow * perUnit;
      $('pCartonsCount').value = String(cartonsNow);
    } else {
      packRemainder = 0;
      $('pCartonsCount').value = '';
    }
    updatePackHint();
    $('pCode').value = p.code || '';
    $('pProdDate').value = p.prodDate || '';
    $('pExpDate').value = p.expDate || '';
    $('productFormTitle').textContent = 'تعديل صنف';
    $('pSave').textContent = 'حفظ التعديل';
    $('pCancel').hidden = false;
    if (photoData) {
      $('pPhotoImg').src = photoData;
      $('pPhotoPreview').hidden = false;
      $('pPhotoLabel').textContent = 'تغيير الصورة';
    }
    showView('products');
    window.scrollTo(0, 0);
    $('pName').focus();
  }

  function renderProductList() {
    var list = $('productList');
    var q = $('pSearch').value || '';
    list.textContent = '';
    var items;
    if (q.trim()) items = searchProducts(q);
    else items = products.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ar'); });

    $('pCount').textContent = products.length;
    $('productEmpty').hidden = items.length > 0;

    items.forEach(function (p) {
      var li = document.createElement('li');
      li.className = 'product-row';

      var thumb = document.createElement('div');
      thumb.className = 'thumb';
      if (p.photo) {
        var img = document.createElement('img');
        img.src = p.photo;
        img.alt = '';
        thumb.appendChild(img);
      } else {
        thumb.textContent = String(p.name || '؟').trim().charAt(0);
      }

      var info = document.createElement('div');
      info.className = 'p-info';
      var nm = document.createElement('div');
      nm.className = 'p-name';
      nm.textContent = p.name;
      var meta = document.createElement('div');
      meta.className = 'p-meta';
      var cat = document.createElement('span');
      cat.className = 'p-cat';
      cat.textContent = p.cat || CAT_DEFAULT;
      meta.appendChild(cat);
      var price = document.createElement('span');
      price.className = 'p-price';
      price.textContent = (p.weight ? 'الكيلو: ' : 'بيع: ') + money(p.price);
      meta.appendChild(price);
      if (p.weight) {
        var wspan = document.createElement('span');
        wspan.textContent = p.stock != null ? ('الوزن: ' + Number(p.stock) + ' كجم') : 'الوزن: مش متسجل';
        meta.appendChild(wspan);
      }
      if (!p.weight && p.wholesale != null) {
        var whole = document.createElement('span');
        whole.className = 'p-whole';
        whole.textContent = 'جملة: ' + money(p.wholesale);
        meta.appendChild(whole);
      }
      var pbU = Number(p.perBox) || 0;
      var pcU = Number(p.perCarton) || 0;
      var hasWhole = p.wholesale != null || p.wholesaleBox != null || p.wholesaleCarton != null;
      if (!p.weight && p.price != null && pbU > 0) {
        var deriv = document.createElement('span');
        deriv.className = 'p-deriv';
        var dparts = [];
        dparts.push('علبة: بيع ' + money(levelPrice(p, 'box', 'sell')) + (hasWhole ? ' · جملة ' + money(levelPrice(p, 'box', 'whole')) : ''));
        if (pcU > 0) {
          dparts.push('كرتونة: بيع ' + money(levelPrice(p, 'carton', 'sell')) + (hasWhole ? ' · جملة ' + money(levelPrice(p, 'carton', 'whole')) : ''));
        }
        deriv.textContent = dparts.join(' · ');
        meta.appendChild(deriv);
      }
      if (p.code) {
        var code = document.createElement('span');
        code.textContent = 'كود: ' + p.code;
        meta.appendChild(code);
      }
      if (p.prodDate) {
        var prod = document.createElement('span');
        prod.className = 'p-exp';
        prod.textContent = 'إنتاج: ' + p.prodDate;
        meta.appendChild(prod);
      }
      if (p.stock != null && !p.weight) {
        var cnt = document.createElement('span');
        cnt.className = 'p-count' + (Number(p.stock) <= 0 ? ' p-count-low' : '');
        cnt.textContent = 'العدد: ' + p.stock;
        meta.appendChild(cnt);
      }
      if (p.perCarton != null || p.perBox != null) {
        var pack = document.createElement('span');
        pack.className = 'p-pack';
        var bits = [];
        if (p.perCarton != null) bits.push('كرتونة: ' + p.perCarton + ' علبة');
        if (p.perBox != null) bits.push('علبة: ' + p.perBox + ' وحدة');
        pack.textContent = bits.join(' · ');
        meta.appendChild(pack);
      }
      var stockBits = [];
      if (p.cartons != null) stockBits.push('كراتين: ' + p.cartons);
      if (p.boxes != null) stockBits.push('علب: ' + p.boxes);
      if (p.units != null) stockBits.push('وحدات: ' + p.units);
      if (stockBits.length) {
        var stock = document.createElement('span');
        stock.className = 'p-stock';
        stock.textContent = stockBits.join(' · ');
        meta.appendChild(stock);
      }
      if (p.expDate) {
        var dleft = daysToExpiry(p.expDate);
        var exp = document.createElement('span');
        exp.className = 'p-exp' + (dleft !== null && dleft <= EXPIRY_WARN_DAYS ? ' p-exp-warn' : '');
        exp.textContent = 'ينتهي: ' + p.expDate + (dleft !== null && dleft <= EXPIRY_WARN_DAYS ? ' (' + daysText(dleft) + ')' : '');
        meta.appendChild(exp);
      }
      info.appendChild(nm); info.appendChild(meta);

      var actions = document.createElement('div');
      actions.className = 'p-actions';

      var edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'mini-btn';
      edit.setAttribute('aria-label', 'تعديل');
      edit.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16z"/><path d="M14 6l4 4"/></svg>';
      edit.addEventListener('click', function () { startEditProduct(p); });

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'mini-btn danger';
      del.setAttribute('aria-label', 'مسح الصنف');
      del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>';
      del.addEventListener('click', function () {
        if (!window.confirm('تمسح الصنف «' + p.name + '»؟ الفواتير القديمة هتفضل زي ما هي.')) return;
        DB.products.remove(p.id).then(function () {
          if (editingId === p.id) resetProductForm();
          return refreshAndRender();
        }).then(function () { toast('اتمسح الصنف'); }).catch(storageProblem);
      });

      actions.appendChild(edit);
      actions.appendChild(del);
      li.appendChild(thumb); li.appendChild(info); li.appendChild(actions);
      list.appendChild(li);
    });
  }

  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var maxSide = 480;
          var scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          var w = Math.max(1, Math.round(img.width * scale));
          var h = Math.max(1, Math.round(img.height * scale));
          var canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL('image/jpeg', 0.68));
        } catch (e) { reject(e); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('bad image')); };
      img.src = url;
    });
  }

  function compressPhoto(file, maxSide, quality) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var side = maxSide || 900;
          var scale = Math.min(1, side / Math.max(img.width, img.height));
          var w = Math.max(1, Math.round(img.width * scale));
          var h = Math.max(1, Math.round(img.height * scale));
          var canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL('image/jpeg', quality || 0.62));
        } catch (e) { reject(e); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('bad image')); };
      img.src = url;
    });
  }

  function qtyOrNull(v) {
    var s = String(v == null ? '' : v).trim();
    if (s === '') return null;
    var n = parseInt(s, 10);
    return isFinite(n) && n >= 0 ? n : null;
  }

  /* صنف بالوزن (عطارة / ألبان): سعر الكيلو والوزن الموجود */
  function saveWeightProduct(name, code) {
    var err = $('pError');
    var kgPriceRaw = ($('pKgPrice').value || '').trim();
    var kgStockRaw = ($('pKgStock').value || '').trim();
    if (kgPriceRaw === '' || !isFinite(parseFloat(kgPriceRaw)) || parseFloat(kgPriceRaw) < 0) {
      err.textContent = 'اكتب سعر الكيلو صح';
      err.hidden = false;
      $('pKgPrice').focus();
      return;
    }
    if (kgStockRaw !== '' && (!isFinite(parseFloat(kgStockRaw)) || parseFloat(kgStockRaw) < 0)) {
      err.textContent = 'اكتب الوزن بالكيلو صح';
      err.hidden = false;
      $('pKgStock').focus();
      return;
    }
    if (code) {
      var clash = findProductByCode(code);
      if (clash && clash.id !== editingId) {
        err.textContent = 'الكود ده متسجل قبل كده لصنف: ' + clash.name;
        err.hidden = false;
        return;
      }
    }
    err.hidden = true;
    var wasEditing = !!editingId;
    var record = {
      name: name,
      cat: curCat,
      weight: true,
      price: Math.round(parseFloat(kgPriceRaw) * 100) / 100,
      stock: kgStockRaw === '' ? null : Math.round(parseFloat(kgStockRaw) * 1000) / 1000,
      perCarton: null,
      perBox: null,
      priceBox: null,
      priceCarton: null,
      wholesale: null,
      wholesaleBox: null,
      wholesaleCarton: null,
      code: code,
      prodDate: $('pProdDate').value || '',
      expDate: $('pExpDate').value || '',
      photo: photoData || null
    };
    if (editingId) record.id = editingId;
    DB.products.save(record).then(function () {
      resetProductForm();
      return refreshAndRender();
    }).then(function () {
      toast(wasEditing ? 'اتحفظ التعديل' : 'اتحفظ الصنف');
      $('pName').focus();
    }).catch(storageProblem);
  }

  function saveProduct(ev) {
    ev.preventDefault();
    var name = $('pName').value.trim();
    var priceRaw = $('pPrice').value.trim();
    var code = $('pCode').value.trim();
    var err = $('pError');

    if (!name) { err.textContent = 'اكتب اسم الصنف'; err.hidden = false; $('pName').focus(); return; }
    if (isWeightCat(curCat)) { saveWeightProduct(name, code); return; }
    if (priceRaw === '' || !isFinite(parseFloat(priceRaw)) || parseFloat(priceRaw) < 0) {
      err.textContent = 'اكتب سعر صح'; err.hidden = false; $('pPrice').focus(); return;
    }
    if (code) {
      var clash = findProductByCode(code);
      if (clash && clash.id !== editingId) {
        err.textContent = 'الكود ده متسجل قبل كده لصنف: ' + clash.name;
        err.hidden = false;
        return;
      }
    }
    err.hidden = true;

    var prodDate = $('pProdDate').value || '';
    var expDate = $('pExpDate').value || '';
    if (prodDate && expDate && expDate < prodDate) {
      err.textContent = 'تاريخ الانتهاء لازم يكون بعد تاريخ الإنتاج';
      err.hidden = false;
      return;
    }

    var wholeRaw = $('pWholesale').value.trim();
    if (wholeRaw !== '' && (!isFinite(parseFloat(wholeRaw)) || parseFloat(wholeRaw) < 0)) {
      err.textContent = 'اكتب سعر جملة صح';
      err.hidden = false;
      $('pWholesale').focus();
      return;
    }

    var pricePairs = [['pPriceCarton', 'سعر بيع الكرتونة'], ['pPriceBox', 'سعر بيع العلبة'], ['pWholeCarton', 'سعر جملة الكرتونة'], ['pWholeBox', 'سعر جملة العلبة']];
    for (var pi = 0; pi < pricePairs.length; pi++) {
      var praw = $(pricePairs[pi][0]).value.trim();
      if (praw !== '' && (!isFinite(parseFloat(praw)) || parseFloat(praw) < 0)) {
        err.textContent = 'اكتب ' + pricePairs[pi][1] + ' صح';
        err.hidden = false;
        $(pricePairs[pi][0]).focus();
        return;
      }
    }

    var cartonsRaw = $('pCartonsCount').value.trim();
    if (cartonsRaw !== '' && (!isFinite(parseFloat(cartonsRaw)) || parseFloat(cartonsRaw) < 0)) {
      err.textContent = 'اكتب عدد الكراتين صح';
      err.hidden = false;
      $('pCartonsCount').focus();
      return;
    }

    var pcRaw = $('pPerCarton').value.trim();
    var pbRaw = $('pPerBox').value.trim();
    if (pcRaw !== '' && (!isFinite(parseFloat(pcRaw)) || parseFloat(pcRaw) < 1)) {
      err.textContent = 'عدد العلب في الكرتونة لازم يكون 1 أو أكتر';
      err.hidden = false;
      $('pPerCarton').focus();
      return;
    }
    if (pbRaw !== '' && (!isFinite(parseFloat(pbRaw)) || parseFloat(pbRaw) < 1)) {
      err.textContent = 'عدد الوحدات في العلبة لازم يكون 1 أو أكتر';
      err.hidden = false;
      $('pPerBox').focus();
      return;
    }

    var price = Math.round(parseFloat(priceRaw) * 100) / 100;
    var wholesale = wholeRaw === '' ? null : Math.round(parseFloat(wholeRaw) * 100) / 100;
    var stockNow = cartonsRaw === ''
      ? null
      : Math.round(parseFloat(cartonsRaw)) * packPerUnit() + packRemainder;
    var perCarton = pcRaw === '' ? null : Math.round(parseFloat(pcRaw));
    var perBox = pbRaw === '' ? null : Math.round(parseFloat(pbRaw));
    var wasEditing = !!editingId;
    var record = {
      name: name,
      cat: curCat,
      price: price,
      priceBox: numOrNull($('pPriceBox').value),
      priceCarton: numOrNull($('pPriceCarton').value),
      wholesale: wholesale,
      wholesaleBox: numOrNull($('pWholeBox').value),
      wholesaleCarton: numOrNull($('pWholeCarton').value),
      stock: stockNow,
      perCarton: perCarton,
      perBox: perBox,
      code: code,
      prodDate: prodDate,
      expDate: expDate,
      photo: photoData || null
    };
    if (editingId) record.id = editingId;

    DB.products.save(record).then(function () {
      resetProductForm();
      return refreshAndRender();
    }).then(function () {
      toast(wasEditing ? 'اتحفظ التعديل' : 'اتحفظ الصنف');
      $('pName').focus();
    }).catch(storageProblem);
  }

  /* =========================================================
     شاشة تالف / مسترجع
     ========================================================= */
  function setDamageKind(kind) {
    damageKind = kind;
    Array.prototype.forEach.call(document.querySelectorAll('#kindSeg .seg-btn'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-kind') === kind);
    });
  }

  function renderDamageSuggestions() {
    var q = $('dSearch').value;
    var list = $('dSuggestions');
    list.textContent = '';
    var qq = q.trim();
    if (!qq) { list.hidden = true; return; }
    var matches = searchProducts(qq);
    if (!matches.length) {
      var li0 = document.createElement('li');
      var d0 = document.createElement('div');
      d0.className = 'sug-add';
      d0.textContent = 'مفيش صنف بالاسم ده. لازم تضيفه الأول من شاشة الأصناف.';
      li0.appendChild(d0);
      list.appendChild(li0);
      list.hidden = false;
      return;
    }
    matches.forEach(function (p) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sug-btn';
      var main = document.createElement('div');
      main.className = 'sug-main';
      var nm = document.createElement('div');
      nm.className = 'sug-name';
      nm.textContent = p.name;
      var meta = document.createElement('div');
      meta.className = 'sug-meta';
      meta.textContent = p.code ? ('كود: ' + p.code) : money(p.price);
      main.appendChild(nm); main.appendChild(meta);
      btn.appendChild(main);
      btn.addEventListener('click', function () { pickDamageProduct(p); });
      li.appendChild(btn);
      list.appendChild(li);
    });
    list.hidden = false;
  }

  function pickDamageProduct(p) {
    pickedDamage = p;
    $('dPickedName').textContent = p.name;
    $('dPicked').hidden = false;
    $('dSearch').value = p.name;
    $('dSuggestions').hidden = true;
    $('dQty').focus();
  }

  function clearDamagePick() {
    pickedDamage = null;
    $('dPicked').hidden = true;
    $('dSearch').value = '';
    $('dSearch').focus();
  }

  function saveDamage(ev) {
    ev.preventDefault();
    var err = $('dError');
    if (!pickedDamage) {
      err.textContent = 'اختار الصنف من القائمة الأول';
      err.hidden = false;
      $('dSearch').focus();
      return;
    }
    var qty = parseInt($('dQty').value, 10);
    if (!isFinite(qty) || qty < 1) {
      err.textContent = 'اكتب كمية صح (١ أو أكتر)';
      err.hidden = false;
      return;
    }
    err.hidden = true;
    var prod = pickedDamage;
    var rec = {
      ts: Date.now(),
      day: dayKey(Date.now()),
      kind: damageKind,
      productId: prod.id,
      name: prod.name,
      qty: qty,
      price: prod.price != null ? Number(prod.price) : null,
      wholesale: prod.wholesale != null ? Number(prod.wholesale) : null,
      note: $('dNote').value.trim()
    };
    DB.damaged.save(rec).then(function () {
      /* التالف والمسترجع بيرجعوا للمخزون */
      if (prod && prod.stock != null) {
        var upd = Object.assign({}, prod);
        upd.stock = (Number(prod.stock) || 0) + qty;
        return DB.products.save(upd);
      }
    }).then(function () {
      $('dNote').value = '';
      $('dQty').value = '1';
      clearDamagePick();
      return refreshAndRender();
    }).then(function () {
      toast('اتسجل ' + rec.kind + ': ' + rec.name + ' ×' + rec.qty + ' ورجع للمخزون');
    }).catch(storageProblem);
  }

  /* ===== شاشة المخزون ===== */
  /* معنى العدد: 'units' = العدد بيعد وحدات. لو العدد بيعد كراتين غيّر القيمة دي لـ 'cartons' وبس. */
  var STOCK_COUNT_MODE = 'units';

  function unitsPerCount(p) {
    if (STOCK_COUNT_MODE === 'cartons') {
      var per = (Number(p.perCarton) || 0) * (Number(p.perBox) || 0);
      return per > 0 ? per : 1;
    }
    return 1;
  }

  function stockUnits(p) {
    if (p.stock == null) return null;
    return Math.round((Number(p.stock) || 0) * unitsPerCount(p));
  }

  function packBreakdown(p) {
    var units = stockUnits(p);
    if (units == null) return null;
    var perBox = Number(p.perBox) || 0;
    var perCarton = Number(p.perCarton) || 0;
    var unitsPerCarton = (perCarton && perBox) ? perCarton * perBox : 0;
    var out = { units: units, cartons: 0, boxes: 0, singles: 0, split: false };
    if (units < 0) return out;
    var rest = units;
    if (unitsPerCarton > 0) {
      out.cartons = Math.floor(rest / unitsPerCarton);
      rest -= out.cartons * unitsPerCarton;
      out.split = true;
    }
    if (perBox > 0) {
      out.boxes = Math.floor(rest / perBox);
      rest -= out.boxes * perBox;
      out.split = true;
    }
    out.singles = rest;
    return out;
  }

  function breakdownText(bd) {
    if (!bd) return 'العدد مش متسجل';
    if (bd.units < 0) return 'العدد بالسالب: ' + bd.units + ' وحدة';
    if (!bd.split) return bd.units + ' وحدة';
    return bd.cartons + ' كرتونة · ' + bd.boxes + ' علبة · ' + bd.singles + ' وحدة';
  }

  function renderStockList() {
    var list = $('stockList');
    if (!list) return;
    list.textContent = '';
    var q = ($('stockSearch') && $('stockSearch').value || '').trim();
    var sorted = products.slice().sort(function (x, y) {
      return String(x.name).localeCompare(String(y.name), 'ar');
    });
    if (q) sorted = searchProducts(q);
    var totalUnits = 0;

    sorted.forEach(function (p) {
      var li = document.createElement('li');
      li.className = 'stock-row';

      var head = document.createElement('div');
      head.className = 'stock-head';
      var nm = document.createElement('div');
      nm.className = 'stock-name';
      nm.textContent = p.name;
      head.appendChild(nm);
      if (p.stock != null && Number(p.stock) <= 0) {
        var cnt = document.createElement('div');
        cnt.className = 'stock-total low';
        cnt.textContent = 'خلص';
        head.appendChild(cnt);
      }

      var bd = packBreakdown(p);
      var derived = document.createElement('div');
      derived.className = 'stock-derived';
      if (p.weight) {
        derived.textContent = p.stock != null ? ('المتبقي: ' + Number(p.stock) + ' كجم') : 'المتبقي: مش متسجل';
      } else if (!bd) {
        derived.textContent = 'المتبقي: مش متسجل';
      } else if (bd.split && bd.units >= 0) {
        derived.textContent = 'المتبقي: ' + breakdownText(bd) + ' (' + bd.units + ' وحدة)';
      } else {
        derived.textContent = 'المتبقي: ' + bd.units + ' وحدة';
      }
      if (bd && bd.units > 0) totalUnits += bd.units;

      var fields = document.createElement('div');
      fields.className = 'stock-fields';
      [['stock', p.weight ? 'العدد بالكيلو' : 'العدد بالوحدات']].forEach(function (pair) {
        var key = pair[0];
        var wrap = document.createElement('label');
        wrap.className = 'stock-field';
        var sp = document.createElement('span');
        sp.textContent = pair[1];
        var inp = document.createElement('input');
        inp.type = 'number';
        inp.step = '1';
        inp.inputMode = 'numeric';
        inp.value = p[key] == null ? '' : String(p[key]);
        inp.addEventListener('change', function () { saveStockField(p.id, key, inp.value); });
        wrap.appendChild(sp);
        wrap.appendChild(inp);
        fields.appendChild(wrap);
      });

      li.appendChild(head);
      li.appendChild(derived);
      li.appendChild(fields);
      list.appendChild(li);
    });

    $('stockKinds').textContent = String(sorted.length);
    $('stockTotal').textContent = String(Math.round(totalUnits));
    if ($('stockEmpty')) {
      $('stockEmpty').textContent = q
        ? 'مفيش صنف بالاسم ده. جرب تكتب جزء من الاسم.'
        : 'مفيش أصناف مسجلة لسه.';
      $('stockEmpty').hidden = sorted.length > 0;
    }
  }
  function saveStockField(id, key, raw) {
    var p = null;
    for (var i = 0; i < products.length; i++) {
      if (products[i].id === id) { p = products[i]; break; }
    }
    if (!p) return;
    var s = String(raw == null ? "" : raw).trim();
    var val = null;
    if (s !== "") {
      var n = parseFloat(s);
      if (!isFinite(n)) { renderStockList(); return; }
      val = Math.round(n);
    }
    if (p[key] === val) return;
    var rec = Object.assign({}, p);
    rec[key] = val;
    DB.products.save(rec).then(function () {
      return refreshAndRender();
    }).then(function () {
      toast('اتحدث المخزون: ' + p.name);
    }).catch(storageProblem);
  }

  /* ===== باسورد الشاشات ===== */
  /* ===== باسورد الشاشات ===== */
  var NAV_MODE = 'tabs'; /* كل الشاشات في الشريط اللي تحت */
  var PIN_VIEWS = { products: 1, stock: 1, damaged: 1, reports: 1 };
  var pinAfter = null;
  var PIN_HASH = null;

  function pinCfg() { return window.BARAKA_SUPABASE || {}; }
  function pinRowId() { return 'pin_' + (pinCfg().shopId || 'shop'); }
  /* جدول settings بقى مقروء ومكتوب للأعضاء المسجلين بس — فبنبعت توكن الحساب
     بدل المفتاح العام، وبنجدده الأول لو قرب يخلص. */
  function pinHeaders(tok) {
    var cfg = pinCfg();
    var s = (window.BarakaAuth && window.BarakaAuth.session) ? window.BarakaAuth.session() : null;
    var t = tok || (s && s.token) || '';
    return {
      'apikey': cfg.anonKey,
      'Authorization': 'Bearer ' + (t || cfg.anonKey),
      'Content-Type': 'application/json',
      'x-shop-id': cfg.shopId
    };
  }
  function pinHeadersAsync() {
    var A = window.BarakaAuth;
    if (!A || !A.freshToken) return Promise.resolve(pinHeaders());
    return A.freshToken().then(function (t) { return pinHeaders(t); }).catch(function () { return pinHeaders(); });
  }
  function pinFallback() { return String(pinCfg().pinHash || '').toLowerCase(); }

  function loadPinHash() {
    var cfg = pinCfg();
    if (!cfg.url) { PIN_HASH = pinFallback(); return Promise.resolve(PIN_HASH); }
    var url = cfg.url + '/rest/v1/settings?select=data&id=eq.' + encodeURIComponent(pinRowId());
    return pinHeadersAsync().then(function (hd) { return fetch(url, { headers: hd }); }).then(function (r) {
      if (!r.ok) throw new Error('settings_failed');
      return r.json();
    }).then(function (rows) {
      var h = rows && rows[0] && rows[0].data && rows[0].data.hash;
      PIN_HASH = h ? String(h).toLowerCase() : pinFallback();
      return PIN_HASH;
    }).catch(function () {
      PIN_HASH = pinFallback();
      return PIN_HASH;
    });
  }

  function currentPinHash() {
    if (PIN_HASH) return Promise.resolve(PIN_HASH);
    return loadPinHash();
  }

  function savePinHash(hash) {
    var cfg = pinCfg();
    var now = Date.now();
    var body = [{
      id: pinRowId(),
      shop_id: cfg.shopId,
      data: { hash: hash, updatedAt: now },
      deleted: false,
      updated_at: now
    }];
    return pinHeadersAsync().then(function (h) {
      h.Prefer = 'resolution=merge-duplicates,return=minimal';
      return fetch(cfg.url + '/rest/v1/settings?on_conflict=id', { method: 'POST', headers: h, body: JSON.stringify(body) });
    }).then(function (r) {
      if (!r.ok) throw new Error('save_failed');
      PIN_HASH = hash;
      return hash;
    });
  }

  function sha256Hex(text) {
    var data = new TextEncoder().encode(text);
    return crypto.subtle.digest('SHA-256', data).then(function (buf) {
      var bytes = new Uint8Array(buf);
      var out = '';
      for (var i = 0; i < bytes.length; i++) {
        out += ('0' + bytes[i].toString(16)).slice(-2);
      }
      return out;
    });
  }

  function pinEl(id) { return document.getElementById(id); }

  function pinErr(text) {
    var e = pinEl('pinErr');
    if (!e) return;
    e.textContent = text || '';
    e.hidden = !text;
  }

  var pinMode = 'menu';
  var USERS_ROW = 'userspin_';
  var USERS_KEY = 'baraka_users_unlocked';

  /* الباسورد ده بيتسأل مرة واحدة بس على كل تليفون، وبيفضل محفوظ بعد قفل البرنامج */
  function usersKey() {
    var s = (window.BarakaAuth && window.BarakaAuth.session) ? window.BarakaAuth.session() : null;
    return USERS_KEY + '_' + ((s && (s.uid || s.username)) || 'anon');
  }
  function usersUnlocked() {
    try { return localStorage.getItem(usersKey()) === '1'; } catch (e) { return false; }
  }
  function markUsersUnlocked() {
    try { localStorage.setItem(usersKey(), '1'); } catch (e) {}
  }
  function usersRowId() { return USERS_ROW + (pinCfg().shopId || 'shop'); }

  function loadUsersHash() {
    var cfg = pinCfg();
    if (!cfg.url) return Promise.resolve('');
    var url = cfg.url + '/rest/v1/settings?select=data&id=eq.' + encodeURIComponent(usersRowId());
    return pinHeadersAsync().then(function (hd) { return fetch(url, { headers: hd }); }).then(function (r) {
      if (!r.ok) throw new Error('settings_failed');
      return r.json();
    }).then(function (rows) {
      var h = rows && rows[0] && rows[0].data && rows[0].data.hash;
      USERS_HASH = h ? String(h).toLowerCase() : '';
      return USERS_HASH;
    }).catch(function () { return USERS_HASH || ''; });
  }

  function saveUsersHash(hash) {
    var cfg = pinCfg();
    var now = Date.now();
    var body = [{ id: usersRowId(), shop_id: cfg.shopId, data: { hash: hash, updatedAt: now }, deleted: false, updated_at: now }];
    return pinHeadersAsync().then(function (h) {
      h.Prefer = 'resolution=merge-duplicates,return=minimal';
      return fetch(cfg.url + '/rest/v1/settings?on_conflict=id', { method: 'POST', headers: h, body: JSON.stringify(body) });
    }).then(function (r) {
      if (!r.ok) throw new Error('save_failed');
      USERS_HASH = hash;
      return hash;
    });
  }

  var USERS_HASH = '';

  /* أول مرة: باسورد المستخدمين بيتحدد هنا. بعد كده أي حد بيفتح الشاشة لازم يكتبه. */
  function openUsersGate(onOk) {
    if (ownerKnown()) { markUsersUnlocked(); if (onOk) onOk(); return; }
    loadUsersHash().then(function (stored) {
      if (!stored) {
        var a = window.prompt('اعمل باسورد للمستخدمين (4 أو 6 أرقام) — غير باسورد التلت نقاط');
        if (a === null) return;
        if (!/^\d{4,6}$/.test(String(a).trim())) { toast('الباسورد من 4 لـ 6 أرقام'); return; }
        var b = window.prompt('اكتبه تاني');
        if (b === null) return;
        if (String(b).trim() !== String(a).trim()) { toast('الباسورد مش زي بعضه'); return; }
        sha256Hex(String(a).trim()).then(saveUsersHash).then(function () {
          markUsersUnlocked();
          if (onOk) onOk();
        }).catch(function () { toast('مقدرتش أحفظ الباسورد — اتأكد من النت'); });
        return;
      }
      pinMode = 'users';
      openPinGate(function () { markUsersUnlocked(); if (onOk) onOk(); });
    });
  }

  function changeUsersPin() {
    loadUsersHash().then(function (stored) {
      if (stored && !isOwner()) {
        var old = window.prompt('الباسورد القديم بتاع المستخدمين');
        if (old === null) return;
        return sha256Hex(String(old).trim()).then(function (h) {
          if (h !== stored) { toast('الباسورد القديم غلط'); return null; }
          return true;
        });
      }
      return true;
    }).then(function (ok) {
      if (!ok) return;
      var a = window.prompt('الباسورد الجديد بتاع المستخدمين (4 أو 6 أرقام)');
      if (a === null) return;
      if (!/^\d{4,6}$/.test(String(a).trim())) { toast('الباسورد من 4 لـ 6 أرقام'); return; }
      var b = window.prompt('اكتبه تاني');
      if (b === null) return;
      if (String(b).trim() !== String(a).trim()) { toast('الباسورد مش زي بعضه'); return; }
      sha256Hex(String(a).trim()).then(saveUsersHash).then(function () {
        markUsersUnlocked();
        toast('اتغير باسورد المستخدمين');
      }).catch(function () { toast('مقدرتش أحفظ — اتأكد من النت'); });
    });
  }

  var pinOnOk = null;
  var menuOpenedAt = 0;
  var UNLOCK_KEY = 'baraka_unlocked';

  function pinUnlocked() {
    try { return sessionStorage.getItem(UNLOCK_KEY) === '1'; } catch (e) { return false; }
  }

  function markUnlocked() {
    try { sessionStorage.setItem(UNLOCK_KEY, '1'); } catch (e) {}
  }

  function openPinGate(onOk) {
    pinOnOk = typeof onOk === 'function' ? onOk : null;
    pinErr('');
    var inp = pinEl('pinNew');
    if (inp) inp.value = '';
    if (pinEl('pinModal')) pinEl('pinModal').hidden = false;
    if (inp) setTimeout(function () { inp.focus(); }, 60);
  }

  function closePinGate() {
    pinOnOk = null;
    if (pinEl('pinModal')) pinEl('pinModal').hidden = true;
  }

  function submitPin() {
    var inp = pinEl('pinNew');
    var val = inp ? String(inp.value || '').trim() : '';
    if (!/^\d{4,6}$/.test(val)) { pinErr('الباسورد من 4 لـ 6 أرقام'); return; }
    pinErr('');
    (pinMode === 'users' ? loadUsersHash() : currentPinHash()).then(function (stored) {
      return sha256Hex(val).then(function (h) {
        if (!stored || h !== stored) { pinErr('الباسورد غلط'); return; }
        if (pinMode === 'users') { markUsersUnlocked(); } else { markUnlocked(); }
        var next = pinOnOk;
        pinOnOk = null;
        if (pinEl('pinModal')) pinEl('pinModal').hidden = true;
        if (inp) inp.value = '';
        if (next) next();
      });
    }).catch(function () { pinErr('مش عارف أتأكد، جرب تاني'); });
  }

  /* ===== قائمة التلت نقاط (الشاشات المقفولة) ===== */
  function menuOpen() {
    var m = pinEl('navMenu');
    return !!(m && !m.hidden);
  }

  function closeMenu() {
    var m = pinEl('navMenu');
    if (m) m.hidden = true;
    var b = pinEl('menuBtn');
    if (b) b.setAttribute('aria-expanded', 'false');
  }

  function openMenu() {
    var m = pinEl('navMenu');
    if (!m) return;
    menuOpenedAt = Date.now();
    m.hidden = false;
    var b = pinEl('menuBtn');
    if (b) b.setAttribute('aria-expanded', 'true');
  }

  function tapMenu() {
    if (menuOpen()) { closeMenu(); return; }
    openMenu();
  }

  function openPinChange() {
    var e = pinEl('pcErr');
    if (e) { e.textContent = ''; e.hidden = true; }
    ['pcOld', 'pcNew'].forEach(function (id) {
      var f = pinEl(id);
      if (f) f.value = '';
    });
    if (pinEl('pinChangeModal')) pinEl('pinChangeModal').hidden = false;
    var first = pinEl('pcOld');
    if (first) setTimeout(function () { first.focus(); }, 60);
  }

  function closePinChange() {
    if (pinEl('pinChangeModal')) pinEl('pinChangeModal').hidden = true;
  }

  function pcErr(text) {
    var e = pinEl('pcErr');
    if (!e) return;
    e.textContent = text || '';
    e.hidden = !text;
  }

  function savePinChange() {
    var oldV = String((pinEl('pcOld') || {}).value || '').trim();
    var newV = String((pinEl('pcNew') || {}).value || '').trim();
    if (!/^\d{4,6}$/.test(oldV)) { pcErr('الباسورد القديم من 4 لـ 6 أرقام'); return; }
    if (!/^\d{4,6}$/.test(newV)) { pcErr('الباسورد الجديد من 4 لـ 6 أرقام'); return; }
        if (newV === oldV) { pcErr('الجديد زي القديم، اختار رقم تاني'); return; }
    pcErr('بستنى...');
    currentPinHash().then(function (stored) {
      return sha256Hex(oldV).then(function (oldHash) {
        if (!stored || oldHash !== stored) { pcErr('الباسورد القديم غلط'); return; }
        return sha256Hex(newV).then(function (newHash) {
          return savePinHash(newHash).then(function () {
            closePinChange();
            var inp = pinEl('pinNew');
            if (inp) inp.value = '';
            if (pinEl('pinModal')) pinEl('pinModal').hidden = true;
            var msg = pinEl('pcOkMsg');
            if (msg) { msg.hidden = false; setTimeout(function () { msg.hidden = true; }, 4000); }
          });
        });
      });
    }).catch(function () { pcErr('مش عارف أحفظ، جرب تاني'); });
  }

function renderDamagedList() {
    var list = $('damagedList');
    list.textContent = '';
    var sorted = damaged.filter(function (r) { return !isOut(r); }).sort(function (a, b) { return b.ts - a.ts; });
    $('damagedEmpty').hidden = sorted.length > 0;
    var lastDay = null;

    sorted.forEach(function (r) {
      if (r.day !== lastDay) {
        lastDay = r.day;
        var head = document.createElement('li');
        head.className = 'day-head';
        head.textContent = dayLabel(r.day);
        list.appendChild(head);
      }
      var li = document.createElement('li');
      li.className = 'record-row';

      var info = document.createElement('div');
      var nm = document.createElement('div');
      nm.className = 'r-name';
      var dv = damageValue(r);
      nm.textContent = r.name + ' ×' + r.qty + (dv != null ? ' — ' + money(dv) : '');
      var meta = document.createElement('div');
      meta.className = 'r-meta';
      var tag = document.createElement('span');
      tag.className = 'tag' + (r.kind === 'مسترجع' ? ' ret' : '');
      tag.textContent = r.kind;
      var time = document.createElement('span');
      time.textContent = timeLabel(r.ts);
      meta.appendChild(tag);
      meta.appendChild(time);
      if (r.note) {
        var note = document.createElement('span');
        note.textContent = '— ' + r.note;
        meta.appendChild(note);
      }
      info.appendChild(nm); info.appendChild(meta);

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'mini-btn danger';
      del.setAttribute('aria-label', 'مسح السجل');
      del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>';
      del.addEventListener('click', function () {
        if (!window.confirm('تمسح السطر ده من السجل؟')) return;
        DB.damaged.remove(r.id).then(refreshAndRender).catch(storageProblem);
      });

      li.appendChild(info);
      li.appendChild(del);
      list.appendChild(li);
    });
  }

  /* =========================================================
     شاشة المبيعات اليومية
     ========================================================= */
  function payLabel(p) {
    if (p === 'vodafone') return 'فودافون كاش';
    if (p === 'cash') return 'نقدي';
    return 'دفع غير محدد';
  }

  function lineProfit(it) {
    /* المكسب = (سعر البيع − سعر الجملة) للمستوى اللي اتباع × عدد المستويات */
    if (it.lvlPrice != null && it.lvlWhole != null && Number(it.packCount) > 0) {
      return (Number(it.lvlPrice) - Number(it.lvlWhole)) * Number(it.packCount);
    }
    if (it.wholesale == null || it.wholesale === '') return null;
    return ((Number(it.price) || 0) - (Number(it.wholesale) || 0)) * (Number(it.qty) || 0);
  }

  function saleProfit(s) {
    var sum = 0, unknown = 0;
    (s.items || []).forEach(function (it) {
      var p = lineProfit(it);
      if (p === null) unknown++;
      else sum += p;
    });
    return { profit: Math.round(sum * 100) / 100, unknown: unknown };
  }

  function sumSales(list) {
    var out = { total: 0, profit: 0, unknown: 0, cash: 0, vodafone: 0, count: list.length };
    list.forEach(function (s) {
      out.total += Number(s.total) || 0;
      var pr = saleProfit(s);
      out.profit += pr.profit;
      out.unknown += pr.unknown;
      if (s.payment === 'vodafone') out.vodafone += Number(s.total) || 0;
      else out.cash += Number(s.total) || 0;
    });
    out.total = Math.round(out.total * 100) / 100;
    out.profit = Math.round(out.profit * 100) / 100;
    out.cash = Math.round(out.cash * 100) / 100;
    out.vodafone = Math.round(out.vodafone * 100) / 100;
    return out;
  }

  function profitText(sum) {
    return money(sum.profit) + (sum.unknown ? ' (+' + sum.unknown + ' بند من غير سعر جملة)' : '');
  }

  function monthLabel(key) {
    var names = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    var p = String(key).split('-');
    var y = Number(p[0]), m = Number(p[1]);
    if (!y || !m || m < 1 || m > 12) return key;
    return names[m - 1] + ' ' + y;
  }

  function openPayModal() {
    if (!cart.length) { toast('العربة فاضية'); return; }
    $('payTotal').textContent = money(cartTotal());
    $('payModal').hidden = false;
  }

  /* قيمة التالف والمسترجع في يوم: بتتخصم من إيراد اليوم */
  function damageValue(r) {
    if (r.price == null || r.price === '') return null;
    return Math.round(Number(r.price) * (Number(r.qty) || 0) * 100) / 100;
  }

  /* فلوس خارجة من المحل: مسجلة في نفس الجدول بنوع لوحده عشان تتزامن زي الباقي */
  function outDay(day) {
    var rows = damaged.filter(function (r) { return isOut(r) && (r.day || dayKey(r.ts)) === day; });
    var value = 0;
    rows.forEach(function (r) { value += Number(r.price) || 0; });
    return { rows: rows, value: Math.round(value * 100) / 100 };
  }

  function damageDay(day) {
    var rows = damaged.filter(function (r) { return !isOut(r) && (r.day || dayKey(r.ts)) === day; });
    var value = 0, unknown = 0, qty = 0;
    rows.forEach(function (r) {
      var v = damageValue(r);
      qty += Number(r.qty) || 0;
      if (v == null) { unknown++; return; }
      value += v;
    });
    return { rows: rows, value: Math.round(value * 100) / 100, unknown: unknown, qty: qty };
  }

  function monthKeyOf(d) { return String(d || '').slice(0, 7); }

  /* مبيعات الشهر والمكسب بتاعه */
  function renderMonth() {
    var el = $('repMonth');
    if (!el) return;
    if (!el.value) el.value = monthKeyOf(dayKey(Date.now()));
    var mk = el.value;
    if (!mk) return;
    var list = sales.filter(function (s) { return monthKeyOf(s.day || dayKey(s.ts)) === mk; });
    var sum = sumSales(list);
    var dmg = 0, out = 0;
    damaged.forEach(function (r) {
      if (monthKeyOf(r.day || dayKey(r.ts)) !== mk) return;
      if (isOut(r)) { out += Number(r.price) || 0; return; }
      var v = damageValue(r);
      if (v != null) dmg += v;
    });
    var head = $('repMonthHead');
    if (head) head.textContent = 'مبيعات شهر ' + monthLabel(mk);
    if ($('repMonthTotal')) $('repMonthTotal').textContent = money(sum.total);
    if ($('repMonthProfit')) $('repMonthProfit').textContent = profitText({ profit: Math.round((sum.profit - dmg) * 100) / 100, unknown: sum.unknown });
    if ($('repMonthCount')) $('repMonthCount').textContent = String(sum.count);
    if ($('repMonthDiscount')) $('repMonthDiscount').textContent = money(Math.round(dmg * 100) / 100);
    if ($('repMonthOut')) $('repMonthOut').textContent = money(Math.round(out * 100) / 100);
    if ($('repMonthNet')) $('repMonthNet').textContent = money(Math.round((sum.total - dmg - out) * 100) / 100);
  }

  function repDayKey() {
    var el = $('repDate');
    var v = el && el.value ? el.value : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    return dayKey(Date.now());
  }

  /* المبيعات: يوم بيوم، وكل فاتورة لوحدها ببنودها */
  function renderReports() {
    var day = repDayKey();
    if ($('repDate') && !$('repDate').value) $('repDate').value = day;

    var daySales = sales.filter(function (s) {
      return (s.day || dayKey(s.ts)) === day;
    }).sort(function (x, y) { return y.ts - x.ts; });
    var sum = sumSales(daySales);

    $('repDayTotal').textContent = money(sum.total);
    $('repDayCount').textContent = String(sum.count);
    $('repDayProfit').textContent = profitText(sum);

    $('repDayCash').textContent = money(sum.cash);
    $('repDayWallet').textContent = money(sum.vodafone);

    var dmg = damageDay(day);
    var out = outDay(day);
    $('repDayDiscount').textContent = money(dmg.value) + (dmg.unknown ? ' (+' + dmg.unknown + ' بند من غير سعر)' : '');
    if ($('repDayOut')) $('repDayOut').textContent = money(out.value);
    /* صافي إيراد اليوم = المبيعات − الخصم − الفلوس اللي خرجت */
    $('repDayNet').textContent = money(Math.round((sum.total - dmg.value - out.value) * 100) / 100);
    if ($('repDayDrawer')) $('repDayDrawer').textContent = money(Math.round((sum.cash - out.value) * 100) / 100);
    /* الخصم بيتخصم من المكسب كمان */
    $('repDayProfit').textContent = profitText({
      profit: Math.round((sum.profit - dmg.value) * 100) / 100,
      unknown: sum.unknown
    });

    var list = $('repSalesList');
    list.textContent = '';
    daySales.forEach(function (s) {
      var li = document.createElement('li');
      li.className = 'day-card';

      var head = document.createElement('div');
      head.className = 'rep-head';
      var left = document.createElement('div');
      var t = document.createElement('div');
      t.className = 'day-name';
      t.textContent = timeLabel(s.ts) + ' — ' + payLabel(s.payment);
      var sub = document.createElement('div');
      sub.className = 'day-sub';
      var units = (s.items || []).reduce(function (acc, it) { return acc + (Number(it.qty) || 0); }, 0);
      sub.textContent = units + ' وحدة · مكسب ' + profitText(saleProfit(s));
      left.appendChild(t); left.appendChild(sub);
      var tot = document.createElement('div');
      tot.className = 'day-total';
      tot.textContent = money(s.total);
      head.appendChild(left); head.appendChild(tot);

      var ul = document.createElement('ul');
      ul.className = 'rep-items';
      (s.items || []).forEach(function (it) {
        var row = document.createElement('li');
        var n = document.createElement('span');
        n.className = 'it-name';
        var pack = (it.packCount && it.packUnit) ? ' (' + it.packCount + ' ' + it.packUnit + ')' : '';
        n.textContent = it.name + ' ×' + it.qty + pack + ' — ' + money(it.price) + ' للوحدة';
        var v2 = document.createElement('span');
        v2.textContent = money((Number(it.price) || 0) * (Number(it.qty) || 0));
        row.appendChild(n); row.appendChild(v2);
        ul.appendChild(row);
      });

      var printFoot = document.createElement('div');
      printFoot.className = 'rep-print';
      var pbtn = document.createElement('button');
      pbtn.type = 'button';
      pbtn.className = 'mini-btn';
      pbtn.setAttribute('aria-label', 'طباعة الفاتورة');
      pbtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 8V4h10v4"/><path d="M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2"/><path d="M7 14h10v6H7z"/></svg>';
      pbtn.addEventListener('click', function () { printSale(s); });
      printFoot.appendChild(pbtn);
      if (allowed('delinv')) {
        var dbtn = document.createElement('button');
        dbtn.type = 'button';
        dbtn.className = 'mini-btn danger';
        dbtn.setAttribute('aria-label', 'حذف الفاتورة');
        dbtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/></svg>';
        dbtn.addEventListener('click', function () { askDeleteSale(s); });
        printFoot.appendChild(dbtn);
      }
      li.appendChild(head);
      li.appendChild(ul);
      li.appendChild(printFoot);
      list.appendChild(li);
    });

    $('repEmpty').hidden = daySales.length > 0;
    renderMonth();
  }


  /* ===== طباعة الفاتورة ===== */
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  }

  function printDateText(ts) {
    var d = new Date(ts);
    var days = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    var months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    var h = d.getHours(), m = d.getMinutes();
    var ap = h >= 12 ? 'م' : 'ص';
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    function two(x) { return (x < 10 ? '0' : '') + x; }
    return days[d.getDay()] + '، ' + d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear() + ' — ' + h12 + ':' + two(m) + ' ' + ap;
  }

  function daySalesAsc(day) {
    return sales.filter(function (s) { return (s.day || dayKey(s.ts)) === day; })
      .sort(function (x, y) { return x.ts - y.ts; });
  }

  function buildPrintDoc(opts) {
    var area = $('printArea');
    if (!area) return;
    var rows = (opts.lines || []).map(function (l) {
      return '<tr><td>' + esc(l.name) + '</td><td>' + esc(l.qty) + '</td><td>' + money(l.price) + '</td><td>' + money(l.total) + '</td></tr>';
    }).join('');
    area.innerHTML =
      '<div class="pr-head"><div class="pr-shop">سوبر ماركت البركة</div><div class="pr-kind">فاتورة</div></div>' +
      '<div class="pr-meta"><span>' + esc(opts.dateText) + '</span><span>فاتورة رقم ' + esc(String(opts.number)) + '</span></div>' +
      '<table class="pr-table"><thead><tr><th>الصنف</th><th>العدد</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="pr-total"><span>الإجمالي</span><span>' + money(opts.total) + '</span></div>' +
      (opts.payment ? '<div class="pr-meta"><span>الدفع</span><span>' + esc(opts.payment) + '</span></div>' : '') +
      '<div class="pr-foot">شكراً لتعاملكم معانا</div>';
  }

  function doPrint() {
    var area = $('printArea');
    if (!area || !area.innerHTML) { toast('مفيش حاجة تتطبع'); return; }
    setTimeout(function () { window.print(); }, 80);
  }

  function printCart() {
    if (!cart.length) { toast('العربة فاضية'); return; }
    var day = dayKey(Date.now());
    var lines = cart.map(function (l) {
      var total = lineTotal(l);
      var qty = Number(l.qty) || 0;
      return {
        name: l.name,
        qty: qty + ' ' + (l.unitLabel || 'وحدة'),
        price: qty > 0 ? Math.round(total / qty * 100) / 100 : total,
        total: total
      };
    });
    buildPrintDoc({
      lines: lines,
      total: cartTotal(),
      dateText: printDateText(Date.now()),
      number: daySalesAsc(day).length + 1,
      payment: ''
    });
    doPrint();
  }

  function printSale(s) {
    if (!s) return;
    var day = s.day || dayKey(s.ts);
    var list = daySalesAsc(day);
    var num = 0;
    for (var i = 0; i < list.length; i++) { if (list[i].id === s.id) num = i + 1; }
    buildPrintDoc({
      lines: saleLineRows(s),
      total: Number(s.total) || 0,
      dateText: printDateText(s.ts || Date.now()),
      number: num || 1,
      payment: payLabel(s.payment)
    });
    doPrint();
  }

  /* ===== قفل الشفت لوحده الساعة 12 بالليل ===== */
  var shiftDay = dayKey(Date.now());
  var shiftTimer = null;

  function fillShiftClosed(day, sum) {
    if (!$('shiftClosedDay')) return;
    $('shiftClosedDay').textContent = dayLabel(day);
    var body = $('shiftClosedBody');
    body.textContent = '';
    var dmg = damageDay(day);
    var out = outDay(day);
    var rows = [
      ['إجمالي المبيعات', money(sum.total)],
      ['خصم تالف ومسترجع', money(dmg.value)],
      ['خرج فلوس', money(out.value)],
      ['صافي الإيراد', money(Math.round((sum.total - dmg.value - out.value) * 100) / 100)],
      ['عدد الفواتير', String(sum.count)],
      ['نقدي', money(sum.cash)],
      ['فودافون كاش', money(sum.vodafone)],
      ['الكاش في الدرج', money(Math.round((sum.cash - out.value) * 100) / 100)],
      ['المكسب', profitText({ profit: Math.round((sum.profit - dmg.value) * 100) / 100, unknown: sum.unknown })]
    ];
    var tbl = document.createElement('div');
    tbl.className = 'shift-totals';
    rows.forEach(function (r) {
      var line = document.createElement('div');
      line.className = 'shift-line';
      var a1 = document.createElement('span'); a1.textContent = r[0];
      var b1 = document.createElement('strong'); b1.textContent = r[1];
      line.appendChild(a1); line.appendChild(b1);
      tbl.appendChild(line);
    });
    body.appendChild(tbl);
    $('shiftClosedModal').hidden = false;
  }

  function closeShift(prevDay, showIt) {
    var list = sales.filter(function (s) { return (s.day || dayKey(s.ts)) === prevDay; });
    var sum = sumSales(list);
    if (cart.length) { cart = []; renderCart(); }
    if (showIt && sum.count) fillShiftClosed(prevDay, sum);
    renderReports();
  }

  function checkShift() {
    var today = dayKey(Date.now());
    if (today === shiftDay) return;
    var prev = shiftDay;
    shiftDay = today;
    closeShift(prev, !document.hidden);
  }

  function startShiftWatch() {
    if (shiftTimer) return;
    shiftTimer = setInterval(checkShift, 20000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) checkShift(); });
  }

  window.addEventListener('offline', function () { setTimeout(renderSyncNote, 50); });
  window.addEventListener('online', function () { setTimeout(renderSyncNote, 50); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) renderSyncNote(); });

  function renderSyncNote() {
    var note = $('syncNote');
    if (!note) return;
    var st = DB.status();
    var text = st.label;
    if (DB.hasRemote()) {
      var pending = DB.pendingCount();
      if (pending) text += ' — ' + pending + ' تغيير مستني الرفع';
    }
    note.textContent = text;
  }

  /* =========================================================
     ربط الأحداث
     ========================================================= */
  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.addEventListener('click', function () { showView(t.getAttribute('data-view')); });
    });

    /* تلت النقاط */
    if ($('menuBtn')) $('menuBtn').addEventListener('click', tapMenu);
    Array.prototype.forEach.call(document.querySelectorAll('.nav-item[data-view]'), function (b) {
      b.addEventListener('click', function () { showView(b.getAttribute('data-view')); });
    });
    if ($('navChangePin')) $('navChangePin').addEventListener('click', function () { closeMenu(); openPinChange(); });

    /* عين إظهار الباسورد */
    function bindEye(btnId, inputId) {
      var b = pinEl(btnId), i = pinEl(inputId);
      if (!b || !i) return;
      b.addEventListener('click', function (e) {
        e.preventDefault();
        var show = i.type === 'password';
        i.type = show ? 'text' : 'password';
        b.classList.toggle('on', show);
        b.setAttribute('aria-pressed', show ? 'true' : 'false');
        i.focus();
      });
    }
    bindEye('pinEye', 'pinNew');
    bindEye('pcEye', 'pcNew');
    document.addEventListener('click', function (e) {
      if (!menuOpen()) return;
      if (Date.now() - menuOpenedAt < 400) return;
      var m = pinEl('navMenu'), b = pinEl('menuBtn');
      var pm = pinEl('pinModal'), cm = pinEl('pinChangeModal');
      if (m && m.contains(e.target)) return;
      if (b && b.contains(e.target)) return;
      if (pm && pm.contains(e.target)) return;
      if (cm && cm.contains(e.target)) return;
      closeMenu();
    });

    /* البيع — خانة الاسم */
    $('saleName').addEventListener('input', renderSaleSuggestions);
    $('saleName').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var q = $('saleName').value.trim();
      if (!q) return;
      var p = searchProducts(q)[0];
      if (p) { chooseProduct(p); }
      else { renderSaleSuggestions(); toast('مفيش صنف بالاسم ده'); }
    });

    /* البيع — خانة الباركود */
    $('saleCode').addEventListener('input', function () {
      var v = $('saleCode').value.trim();
      if (!v) return;
      var exact = findProductByCode(v);
      if (exact) { openPick(exact); $('saleCode').value = ''; $('saleCode').focus(); }
    });
    $('saleCode').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var v = $('saleCode').value.trim();
      if (!v) return;
      var p = findProductByCode(v);
      if (!p) {
        var partial = products.filter(function (x) { return String(x.code || '').indexOf(v) === 0; });
        if (partial.length === 1) p = partial[0];
      }
      if (p) { openPick(p); $('saleCode').value = ''; $('saleCode').focus(); return; }
      toast('مفيش صنف بالكود ' + v, 'ضيفه', function () { prefillNewProduct(v); });
    });
    $('scanBtn').addEventListener('click', function () {
      if (!$('scanPanel').hidden) { stopScanner(); return; }
      startScanner();
    });
    $('scanStop').addEventListener('click', stopScanner);
    $('sellBtn').addEventListener('click', openPayModal);
    Array.prototype.forEach.call(document.querySelectorAll('#pickUnits .unit-btn'), function (b) {
      b.addEventListener('click', function () {
        if (b.disabled) return;
        pickedUnit = b.getAttribute('data-unit');
        renderPick();
      });
    });
    if ($('pickMinus')) $('pickMinus').addEventListener('click', function () { pickedQty = Math.max(1, pickedQty - 1); renderPick(); });
    if ($('pickPlus')) $('pickPlus').addEventListener('click', function () { pickedQty = Math.min(999, pickedQty + 1); renderPick(); });
    if ($('pickAdd')) $('pickAdd').addEventListener('click', addPicked);
    $('payCash').addEventListener('click', function () { $('payModal').hidden = true; completeSale('cash'); });
    $('payVodafone').addEventListener('click', function () { $('payModal').hidden = true; completeSale('vodafone'); });
    $('payCancel').addEventListener('click', function () { $('payModal').hidden = true; });
    if ($('repDate')) {
      $('repDate').value = dayKey(Date.now());
      $('repDate').addEventListener('change', renderReports);
    }
    if ($('repMonth')) {
      $('repMonth').addEventListener('change', renderMonth);
      $('repMonth').addEventListener('input', renderMonth);
    }
    if ($('printBtn')) $('printBtn').addEventListener('click', printCart);
    if ($('receiptPrint')) $('receiptPrint').addEventListener('click', function () { if (lastSale) printSale(lastSale); });
    if ($('receiptClose')) $('receiptClose').addEventListener('click', closeReceipt);
    if ($('receiptUndo')) $('receiptUndo').addEventListener('click', undoLastSale);
    if ($('outSave')) $('outSave').addEventListener('click', saveOut);
    if ($('outReason')) {
      $('outReason').addEventListener('input', function () {
        if (outRepId) {
          var cur = repById(outRepId);
          if (!cur || norm($('outReason').value) !== norm(cur.name)) clearOutRep();
        }
        renderOutSug();
      });
      $('outReason').addEventListener('blur', function () { setTimeout(function () { if ($('outSug')) $('outSug').hidden = true; }, 200); });
    }
    if ($('outRepClear')) $('outRepClear').addEventListener('click', function () {
      clearOutRep();
      if ($('outReason')) { $('outReason').value = ''; $('outReason').focus(); }
    });
    if ($('outToggle')) $('outToggle').addEventListener('click', function () {
      var f = $('outForm');
      if (!f) return;
      f.hidden = !f.hidden;
      this.setAttribute('aria-expanded', f.hidden ? 'false' : 'true');
      if (f.hidden) clearOutRep();
      if (!f.hidden) $('outAmount').focus();
    });
    if ($('shiftClosedOk')) $('shiftClosedOk').addEventListener('click', function () { $('shiftClosedModal').hidden = true; });
    $('pinOk').addEventListener('click', submitPin);
    $('pinCancel').addEventListener('click', closePinGate);
    $('pcCancel').addEventListener('click', closePinChange);
    $('pcSave').addEventListener('click', savePinChange);
    $('pinNew').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submitPin(); }
    });

    /* الأصناف */
    $('productForm').addEventListener('submit', saveProduct);
    $('pCancel').addEventListener('click', function () { resetProductForm(); renderProductList(); });
    $('pSearch').addEventListener('input', renderProductList);
    if ($('stockSearch')) $('stockSearch').addEventListener('input', renderStockList);
    ['pCartonsCount', 'pPerCarton', 'pPerBox'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('input', updatePackHint);
    });
    [['pPriceCarton', 'sell', 'carton'], ['pPriceBox', 'sell', 'box'], ['pPrice', 'sell', 'unit'],
     ['pWholeCarton', 'whole', 'carton'], ['pWholeBox', 'whole', 'box'], ['pWholesale', 'whole', 'unit']].forEach(function (spec) {
      var el = $(spec[0]);
      if (el) el.addEventListener('input', function () { syncPriceLevels(spec[1], spec[2]); });
    });
    $('pPhoto').addEventListener('change', function (ev) {
      var file = ev.target.files && ev.target.files[0];
      if (!file) return;
      compressImage(file).then(function (dataUrl) {
        photoData = dataUrl;
        $('pPhotoImg').src = dataUrl;
        $('pPhotoPreview').hidden = false;
        $('pPhotoLabel').textContent = 'تغيير الصورة';
      }).catch(function () {
        toast('مش قادر أقرا الصورة دي، جرب صورة تانية');
      });
    });
    /* المندوبين */
    if ($('repForm')) $('repForm').addEventListener('submit', saveRep);
    if ($('rCancel')) $('rCancel').addEventListener('click', function () { resetRepForm(); renderReps(); });
    if ($('repPayOk')) $('repPayOk').addEventListener('click', addRepEntry);
    if ($('repPayCancel')) $('repPayCancel').addEventListener('click', function () {
      $('repPayModal').hidden = true;
      repPayTarget = null;
      repPayPhoto = null;
    });
    if ($('repPayPhoto')) $('repPayPhoto').addEventListener('change', function (ev) {
      var file = ev.target.files && ev.target.files[0];
      if (!file) return;
      compressPhoto(file, 900, 0.62).then(function (dataUrl) {
        repPayPhoto = dataUrl;
        $('repPayImg').src = dataUrl;
        $('repPayPreview').hidden = false;
        $('repPayPhotoLabel').textContent = 'تغيير صورة الفاتورة';
      }).catch(function () { toast('مش قادر أقرا الصورة دي، جرب صورة تانية'); });
    });
    if ($('repPayPhotoClear')) $('repPayPhotoClear').addEventListener('click', function () {
      repPayPhoto = null;
      $('repPayPhoto').value = '';
      $('repPayImg').removeAttribute('src');
      $('repPayPreview').hidden = true;
      $('repPayPhotoLabel').textContent = 'صوّر الفاتورة';
    });
    if ($('photoModalClose')) $('photoModalClose').addEventListener('click', function () {
      $('photoModal').hidden = true;
      $('photoModalImg').removeAttribute('src');
    });
    if ($('photoModal')) $('photoModal').addEventListener('click', function (ev) {
      if (ev.target === $('photoModal')) { $('photoModal').hidden = true; }
    });

    $('pPhotoClear').addEventListener('click', function () {
      photoData = null;
      $('pPhoto').value = '';
      $('pPhotoImg').removeAttribute('src');
      $('pPhotoPreview').hidden = true;
      $('pPhotoLabel').textContent = 'صوّر الصنف';
    });

    /* تالف */
    Array.prototype.forEach.call(document.querySelectorAll('#kindSeg .seg-btn'), function (b) {
      b.addEventListener('click', function () { setDamageKind(b.getAttribute('data-kind')); });
    });
    if ($('pickKg')) {
      $('pickKg').addEventListener('input', updatePickKgNote);
    }
    Array.prototype.forEach.call(document.querySelectorAll('#pickKgQuick .kg-btn'), function (btn) {
      btn.addEventListener('click', function () {
        var kg = parseFloat(btn.getAttribute('data-kg')) || 0;
        if (!kg || !$('pickKg')) return;
        $('pickKg').value = kg;
        markQuickKg(kg);
        updatePickKgNote();
      });
    });
    /* البند: تلات اختيارات بنقطة */
    Array.prototype.forEach.call(document.querySelectorAll('#pCatSeg input'), function (r) {
      r.addEventListener('change', function () { setProductCat(r.value); });
    });
    $('dSearch').addEventListener('input', function () {
      pickedDamage = null;
      $('dPicked').hidden = true;
      renderDamageSuggestions();
    });
    $('dSearch').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var first = searchProducts($('dSearch').value)[0];
      if (first) pickDamageProduct(first);
    });
    $('dPickedClear').addEventListener('click', clearDamagePick);
    $('damageForm').addEventListener('submit', saveDamage);

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stopScanner();
    });

    /* لو طبقة البيانات اتغيرت من برّه (مزامنة مثلًا) نعيد الرسم */
    DB.subscribe(function () { refreshAndRender(); });
  }


  /* ===== الدخول والحسابات ===== */
  var AUTH = window.BarakaAuth;

  function authErr(id, msg) {
    var el = $(id);
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.textContent = msg;
  }
  function busy(btn, on, label) {
    if (!btn) return;
    btn.disabled = !!on;
    if (label) btn.textContent = label;
  }
  function showAuth() {
    var s = $('authScreen');
    if (s) s.hidden = false;
    var msg = takeAuthMsg();
    if (msg) authErr('loginErr', msg);
    var sr = $('showRegister');
    if (sr) {
      sr.hidden = true;
      if (AUTH && AUTH.shopHasMembers) {
        AUTH.shopHasMembers().then(function (has) { sr.hidden = !!has; }).catch(function () {});
      }
    }
  }
  function hideAuth() { var s = $('authScreen'); if (s) s.hidden = true; }

  var LOCKED_MSG = 'الحساب ده مربوط بتليفون تاني. لو غيّرت التليفون، صاحب المحل يفكّه من شاشة المستخدمين.';
  var AUTH_MSG_KEY = 'baraka_auth_msg';

  function setAuthMsg(t) { try { localStorage.setItem(AUTH_MSG_KEY, t || ''); } catch (e) {} }
  function takeAuthMsg() {
    var t = '';
    try { t = localStorage.getItem(AUTH_MSG_KEY) || ''; localStorage.removeItem(AUTH_MSG_KEY); } catch (e) {}
    return t;
  }

  /* لو السيرفر قال مربوط بتليفون تاني: نخرج فورًا ونقول السبب على شاشة الدخول */
  function guardDevice() {
    return AUTH.bindDevice().then(function (r) {
      if (r && r.ok === false && r.reason === 'locked') {
        setAuthMsg(LOCKED_MSG);
        return AUTH.signOut().then(function () { location.reload(); return true; });
      }
      return false;
    }).catch(function () { return false; });
  }

  function doLogin(e) {
    if (e) e.preventDefault();
    var u = $('loginUser').value.trim();
    var p = $('loginPass').value;
    var remember = $('loginRemember') ? !!$('loginRemember').checked : true;
    if (AUTH && AUTH.setRemember) AUTH.setRemember(remember);
    authErr('loginErr', '');
    busy($('loginBtn'), true, 'بيدخل...');
    AUTH.signIn(u, p, remember).then(function () {
      return AUTH.bindDevice().then(function (r) {
        if (r && r.ok === false && r.reason === 'locked') {
          return AUTH.signOut().then(function () { throw new Error(LOCKED_MSG); });
        }
        location.reload();
      });
    }).catch(function (err) {
      var msg = (err && err.message) ? err.message : 'مقدرتش أدخل';
      /* لو الباسورد اللي اتكتب أقصر من ٦، البرنامج بيكمّله بلاحقة ثابتة قبل ما يبعته،
         فمستحيل يطابق باسورد ٦ أرقام — نقول له عدّ الأرقام بدل الرسالة العامة. */
      if (msg === 'اليوزر أو الباسورد غلط' && p && p.length < 6) {
        msg = 'الباسورد اللي كتبته ' + p.length + ' حروف بس، والباسورد الصح أطول من كده — اكتبه كله.';
      }
      authErr('loginErr', msg);
      busy($('loginBtn'), false, 'دخول');
    });
  }

  function doRegister(e) {
    if (e) e.preventDefault();
    var name = $('regName').value.trim();
    var u = $('regUser').value.trim();
    var p = $('regPass').value;
    var p2 = $('regPass2').value;
    authErr('regErr', '');
    if (p !== p2) { authErr('regErr', 'الباسورد مش زي بعضه'); return; }
    busy($('regBtn'), true, 'بيعمل الحساب...');
    AUTH.createAccount(u, p, name, 'owner', null).then(function () {
      return AUTH.signIn(u, p);
    }).then(function () {
      location.reload();
    }).catch(function (err) {
      authErr('regErr', (err && err.message) ? err.message : 'مقدرتش أعمل الحساب');
      busy($('regBtn'), false, 'اعمل الحساب وادخل');
    });
  }

  /* الأربعة (وأي تليفون تاني) زي بعض: مفيش صلاحيات مختلفة */
  var ALL_SCREENS = ['sale', 'products', 'stock', 'damaged', 'reports', 'reps', 'users', 'share', 'logout', 'delinv'];
  var MY_ROLE = null;
  var MY_SCREENS = null;
  var editMemberId = null;
  var editMemberUser = null;

  function isOwner() { return MY_ROLE === null || MY_ROLE === 'owner'; }
  /* صاحب المحل معروف من الدور المحفوظ في الجلسة، حتى قبل ما بياناته توصل من السيرفر */
  function ownerKnown() {
    if (MY_ROLE) return MY_ROLE === 'owner';
    var s = (window.BarakaAuth && window.BarakaAuth.session) ? window.BarakaAuth.session() : null;
    return !!(s && s.role === 'owner');
  }

  function allowed(v) {
    if (isOwner()) return true;
    if (!MY_SCREENS) return true;
    return MY_SCREENS.indexOf(v) > -1;
  }

  function applyScreens() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-view]'), function (el) {
      var v = el.getAttribute('data-view');
      if (!v || v === 'sale') return;
      el.hidden = !allowed(v);
    });
    var ut = $('btnUsersTop');
    if (ut) ut.hidden = !allowed('users');
    /* مشاركة وتسجيل الخروج بقوا صلاحيات زي أي شاشة */
    var shb = $('btnShareTop');
    if (shb) shb.hidden = !allowed('share');
    var lgb = $('btnLogoutTop');
    if (lgb) lgb.hidden = !allowed('logout');
    /* «تراجع عن البيع» في شاشة الفاتورة حذف فاتورة برضه */
    var ru = $('receiptUndo');
    if (ru) ru.hidden = !allowed('delinv');
    var nu = $('navUsers');
    if (nu) nu.hidden = !isOwner();
  }

  /* ===== الموردين / التجار ===== */
  var editRepId = null;
  var repPayTarget = null;
  var repPayPhoto = null;
  var repOpenId = null;

  function repTotals(r) {
    var paid = 0, goods = 0;
    ((r && r.entries) || []).forEach(function (e) {
      var v = num(e.amount);
      if (e.type === 'pay') paid += v;
      else if (e.type === 'goods') goods += v;
    });
    return { paid: paid, goods: goods, diff: goods - paid };
  }

  function repBit(label, value, cls, tag) {
    var b = document.createElement('div');
    b.className = 'rep-bit' + (cls ? ' ' + cls : '');
    var l = document.createElement('span');
    l.className = 'rep-bit-l';
    l.textContent = label;
    var v = document.createElement('b');
    v.className = 'rep-bit-v';
    v.textContent = value;
    b.appendChild(l);
    b.appendChild(v);
    if (tag) {
      var t = document.createElement('i');
      t.className = 'rep-bit-tag';
      t.textContent = tag;
      b.appendChild(t);
    }
    return b;
  }

  function repBtn(text, kind, fn) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn tiny ' + (kind === 'primary' ? 'primary' : 'ghost');
    b.textContent = text;
    b.addEventListener('click', fn);
    return b;
  }

  function repErr(msg) {
    var el = $('rError');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function resetRepForm() {
    editRepId = null;
    ['rName', 'rPhone', 'rCompany', 'rProducts'].forEach(function (id) { if ($(id)) $(id).value = ''; });
    if ($('repFormTitle')) $('repFormTitle').textContent = 'إضافة مورد / تاجر جديد';
    if ($('rSave')) $('rSave').textContent = 'حفظ المورد';
    if ($('rCancel')) $('rCancel').hidden = true;
    repErr('');
  }

  function startEditRep(r) {
    editRepId = r.id;
    $('rName').value = r.name || '';
    $('rPhone').value = r.phone || '';
    $('rCompany').value = r.company || '';
    $('rProducts').value = r.products || '';
    if ($('repFormTitle')) $('repFormTitle').textContent = 'تعديل بيانات: ' + (r.name || '');
    if ($('rSave')) $('rSave').textContent = 'احفظ التعديلات';
    if ($('rCancel')) $('rCancel').hidden = false;
    window.scrollTo(0, 0);
    $('rName').focus();
  }

  function saveRep(e) {
    if (e) e.preventDefault();
    var name = ($('rName').value || '').trim();
    if (!name) { repErr('اكتب اسم المورد الأول'); $('rName').focus(); return; }
    var rec = {
      name: name,
      phone: ($('rPhone').value || '').trim(),
      company: ($('rCompany').value || '').trim(),
      products: ($('rProducts').value || '').trim()
    };
    var old = editRepId ? reps.filter(function (x) { return x.id === editRepId; })[0] : null;
    if (old) {
      rec.id = old.id;
      rec.entries = old.entries || [];
      rec.createdAt = old.createdAt;
    }
    DB.reps.save(rec).then(function () {
      resetRepForm();
      return refreshAndRender().then(function () { toast(old ? 'اتحفظ التعديل' : 'اتضاف المورد'); });
    }).catch(storageProblem);
  }

  function askDeleteRep(r) {
    if (!window.confirm('هتحذف «' + (r.name || '') + '» وحسابه كله. متأكد؟')) return;
    DB.reps.remove(r.id).then(function () {
      if (editRepId === r.id) resetRepForm();
      if (repOpenId === r.id) repOpenId = null;
      return refreshAndRender().then(function () { toast('اتحذف المورد'); });
    }).catch(storageProblem);
  }

  function askDeleteRepEntry(rep, entry) {
    if (!window.confirm('هتحذف الحركة دي من حساب ' + (rep.name || '') + '؟')) return;
    var entries = (rep.entries || []).filter(function (e) { return e.id !== entry.id; });
    DB.reps.save(Object.assign({}, rep, { entries: entries })).then(function () {
      return refreshAndRender().then(function () { toast('اتحذفت الحركة'); });
    }).catch(storageProblem);
  }

  function openPhoto(src) {
    if (!src || !$('photoModalImg')) return;
    $('photoModalImg').src = src;
    $('photoModal').hidden = false;
  }

  function openRepPay(r, type) {
    repPayTarget = { id: r.id, type: type };
    repPayPhoto = null;
    $('repPayTitle').textContent = type === 'pay' ? 'دفعت للمورد' : 'خدت منه بضاعة';
    $('repPayWho').textContent = (r.name || '') + (r.company ? ' — ' + r.company : '');
    $('repPayAmount').value = '';
    $('repPayNote').value = '';
    $('repPayPhoto').value = '';
    $('repPayPhotoLabel').textContent = 'صوّر الفاتورة';
    $('repPayPreview').hidden = true;
    $('repPayErr').hidden = true;
    $('repPayModal').hidden = false;
    setTimeout(function () { $('repPayAmount').focus(); }, 80);
  }

  function addRepEntry() {
    if (!repPayTarget) return;
    var amount = num($('repPayAmount').value);
    if (!amount || amount <= 0) {
      $('repPayErr').textContent = 'اكتب مبلغ أكبر من صفر';
      $('repPayErr').hidden = false;
      $('repPayAmount').focus();
      return;
    }
    var rep = reps.filter(function (x) { return x.id === repPayTarget.id; })[0];
    if (!rep) { $('repPayModal').hidden = true; return; }
    var entries = (rep.entries || []).slice();
    entries.push({
      id: uid(),
      type: repPayTarget.type,
      amount: Math.round(amount * 100) / 100,
      note: ($('repPayNote').value || '').trim(),
      ts: Date.now(),
      photo: repPayPhoto || null
    });
    DB.reps.save(Object.assign({}, rep, { entries: entries })).then(function () {
      $('repPayModal').hidden = true;
      repPayTarget = null;
      repPayPhoto = null;
      return refreshAndRender().then(function () { toast('اتسجلت الحركة'); });
    }).catch(storageProblem);
  }

  function repEntryRow(rep, e) {
    var row = document.createElement('li');
    row.className = 'rep-entry';
    var main = document.createElement('div');
    main.className = 'rep-entry-main';
    var t = document.createElement('span');
    t.className = 'rep-entry-t ' + (e.type === 'pay' ? 'pay' : 'goods');
    t.textContent = (e.type === 'pay' ? 'دفعت له: ' : 'بضاعة منه: ') + money(e.amount);
    main.appendChild(t);
    if (e.note) {
      var n = document.createElement('span');
      n.className = 'rep-entry-n';
      n.textContent = e.note;
      main.appendChild(n);
    }
    var when = document.createElement('span');
    when.className = 'rep-entry-d';
    var ts = e.ts || Date.now();
    when.textContent = fmtDay(dayKey(ts)) + ' — ' + timeLabel(ts);
    main.appendChild(when);
    row.appendChild(main);
    if (e.photo) {
      var thumb = document.createElement('img');
      thumb.className = 'rep-thumb';
      thumb.src = e.photo;
      thumb.alt = 'صورة الفاتورة';
      thumb.addEventListener('click', function () { openPhoto(e.photo); });
      row.appendChild(thumb);
    }
    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'mini-btn danger';
    del.setAttribute('aria-label', 'حذف الحركة');
    del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/></svg>';
    del.addEventListener('click', function () { askDeleteRepEntry(rep, e); });
    row.appendChild(del);
    return row;
  }

  function renderReps() {
    var list = $('repList');
    if (!list) return;
    list.textContent = '';
    var arr = reps.slice().sort(function (a, b) {
      return String(a.name || '').localeCompare(String(b.name || ''), 'ar');
    });
    if ($('rCount')) $('rCount').textContent = arr.length;
    if ($('repListEmpty')) $('repListEmpty').hidden = arr.length > 0;
    arr.forEach(function (r) {
      var li = document.createElement('li');
      li.className = 'rep-card';

      var head = document.createElement('div');
      head.className = 'rep-head';
      var nm = document.createElement('div');
      nm.className = 'rep-name';
      nm.textContent = r.name || 'مورد';
      head.appendChild(nm);
      if (r.company) {
        var co = document.createElement('span');
        co.className = 'rep-co';
        co.textContent = r.company;
        head.appendChild(co);
      }
      li.appendChild(head);

      if (r.phone || r.products) {
        var bits = document.createElement('div');
        bits.className = 'rep-bits';
        if (r.phone) {
          var ph = document.createElement('a');
          ph.className = 'rep-phone';
          ph.href = 'tel:' + digits(r.phone);
          ph.textContent = 'تليفون: ' + r.phone;
          bits.appendChild(ph);
        }
        if (r.products) {
          var prd = document.createElement('span');
          prd.className = 'rep-prod';
          prd.textContent = 'منتجات: ' + r.products;
          bits.appendChild(prd);
        }
        li.appendChild(bits);
      }

      var tot = repTotals(r);
      var nums = document.createElement('div');
      nums.className = 'rep-nums';
      nums.appendChild(repBit('دفعت له', money(tot.paid)));
      nums.appendChild(repBit('بضاعة منه', money(tot.goods)));
      if (Math.abs(tot.diff) < 0.005) nums.appendChild(repBit('الباقي', 'متصافي', 'rep-zero'));
      else if (tot.diff > 0) nums.appendChild(repBit('الباقي', money(tot.diff), 'rep-him', 'ليه'));
      else nums.appendChild(repBit('الباقي', money(-tot.diff), 'rep-me', 'عليه'));
      li.appendChild(nums);

      var acts = document.createElement('div');
      acts.className = 'rep-acts';
      acts.appendChild(repBtn('دفعت له', 'primary', function () { openRepPay(r, 'pay'); }));
      acts.appendChild(repBtn('خدت منه بضاعة', 'ghost', function () { openRepPay(r, 'goods'); }));
      var n = (r.entries || []).length;
      acts.appendChild(repBtn('الحساب' + (n ? ' (' + n + ')' : ''), 'ghost', function () {
        repOpenId = (repOpenId === r.id) ? null : r.id;
        renderReps();
      }));
      acts.appendChild(repBtn('تعديل', 'ghost', function () { startEditRep(r); }));
      li.appendChild(acts);

      if (repOpenId === r.id) {
        var box = document.createElement('ul');
        box.className = 'rep-entries';
        var entries = (r.entries || []).slice().sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
        if (!entries.length) {
          var none = document.createElement('li');
          none.className = 'rep-entry-none';
          none.textContent = 'مفيش حركات لسه. اضغط «دفعت له» أو «خدت منه بضاعة».';
          box.appendChild(none);
        } else {
          entries.forEach(function (e) { box.appendChild(repEntryRow(r, e)); });
        }
        li.appendChild(box);
        var delRep = document.createElement('button');
        delRep.type = 'button';
        delRep.className = 'btn tiny ghost rep-del';
        delRep.textContent = 'حذف المورد';
        delRep.addEventListener('click', function () { askDeleteRep(r); });
        li.appendChild(delRep);
      }

      list.appendChild(li);
    });
  }

  function fmtDay(d) {
    var p = String(d || '').split('-');
    if (p.length === 3) return p[2] + '/' + p[1] + '/' + p[0];
    return String(d || '');
  }

  function renderUsers() {
    var list = $('usersList');
    if (!list) return;
    list.textContent = '';
    if (!isOwner()) {
      var li0 = document.createElement('li');
      li0.className = 'user-row';
      li0.textContent = 'المستخدمين لصاحب المحل بس';
      list.appendChild(li0);
      var f0 = $('userForm'); if (f0) f0.hidden = true;
      return;
    }
    var f = $('userForm'); if (f) f.hidden = false;
    AUTH.listMembers().then(function (rows) {
      (rows || []).forEach(function (m) {
        var li = document.createElement('li');
        li.className = 'user-row';
        var head = document.createElement('div');
        head.className = 'user-head';
        if (m.photo) {
          var av = document.createElement('img');
          av.className = 'user-avatar';
          av.src = m.photo;
          av.alt = '';
          head.appendChild(av);
        } else {
          var av0 = document.createElement('div');
          av0.className = 'user-avatar user-avatar-ph';
          av0.textContent = String(m.name || m.username || '?').trim().charAt(0);
          head.appendChild(av0);
        }
        var main = document.createElement('div');
        main.className = 'user-main';
        var n = document.createElement('div');
        n.className = 'user-name';
        n.textContent = m.name || m.username;
        var sub = document.createElement('div');
        sub.className = 'user-sub';
        sub.textContent = '@' + m.username;
        main.appendChild(n);
        main.appendChild(sub);
        head.appendChild(main);
        li.appendChild(head);
        if (m.phone || m.birth_date) {
          var info = document.createElement('div');
          info.className = 'user-info';
          var mkBit = function (label, val) {
            var sp = document.createElement('span');
            sp.className = 'user-bit';
            sp.appendChild(document.createTextNode(label + ' '));
            var v = document.createElement('span');
            v.dir = 'ltr';
            v.textContent = val;
            sp.appendChild(v);
            return sp;
          };
          if (m.phone) info.appendChild(mkBit('تليفون:', m.phone));
          if (m.birth_date) info.appendChild(mkBit('ميلاد:', fmtDay(m.birth_date)));
          li.appendChild(info);
        } else {
          var none = document.createElement('div');
          none.className = 'user-info user-info-none';
          none.textContent = 'لسه مكمّلش بياناته';
          li.appendChild(none);
        }
        var perm = document.createElement('div');
        perm.className = 'user-perm';
        var names = { sale: 'البيع', products: 'الأصناف', stock: 'المخزون', damaged: 'تالف', reports: 'المبيعات', reps: 'الموردين', users: 'المستخدمين', share: 'مشاركة', logout: 'تسجيل الخروج', delinv: 'حذف الفواتير' };
        var sc = (m.role === 'owner') ? ALL_SCREENS : (m.screens && m.screens.length ? m.screens : ALL_SCREENS);
        perm.textContent = 'يشوف: ' + sc.map(function (k) { return names[k] || k; }).join(' · ');
        li.appendChild(perm);
        var dev = document.createElement('div');
        dev.className = 'user-dev';
        if (m.device_exempt) {
          dev.textContent = 'بيفتح من أي تليفون';
        } else if (m.device_id) {
          var when = '';
          if (m.device_bound_at) {
            try { when = ' — ' + new Date(m.device_bound_at).toLocaleDateString('ar-EG-u-nu-latn'); } catch (e) {}
          }
          dev.textContent = 'مربوط بتليفون: ' + (m.device_label || 'تليفون') + when;
        } else {
          dev.textContent = 'مش مربوط بتليفون — أول دخول بيربطه';
        }
        li.appendChild(dev);
        if (!m.device_exempt && m.device_id) {
          var fb = document.createElement('button');
          fb.type = 'button';
          fb.className = 'user-free';
          fb.textContent = 'فك الجهاز';
          fb.addEventListener('click', function () {
            if (!window.confirm('تفك ارتباط ' + (m.name || m.username) + ' من التليفون اللي عليه؟ هتقدر تدخل بيه من تليفون تاني.')) return;
            AUTH.releaseDevice(m.id).then(function (ok) {
              toast(ok ? 'اتفك الجهاز — يقدر يدخل من تليفون تاني' : 'مقدرتش أفك الجهاز');
              if (ok) renderUsers();
            }).catch(function () { toast('مقدرتش أفك الجهاز — اتأكد من النت'); });
          });
          li.appendChild(fb);
        }
        var eb = document.createElement('button');
        eb.type = 'button';
        eb.className = 'user-edit';
        eb.textContent = 'تعديل الصلاحيات';
        eb.addEventListener('click', function () { startEditMember(m); });
        li.appendChild(eb);
        if (m.id !== ((AUTH.session() || {}).uid)) {
          var db = document.createElement('button');
          db.type = 'button';
          db.className = 'user-del';
          db.textContent = 'احذف';
          db.addEventListener('click', function () {
            if (!window.confirm('تحذف حساب ' + (m.name || m.username) + '؟ مش هيعرف يدخل تاني.')) return;
            AUTH.deleteMember(m.id).then(function () {
              toast('اتحذف حساب ' + (m.name || m.username));
              renderUsers();
            }).catch(function () { toast('مقدرتش أحذف الحساب'); });
          });
          li.appendChild(db);
        }
        list.appendChild(li);
      });
      if (!rows || !rows.length) {
        var li2 = document.createElement('li');
        li2.className = 'user-row';
        li2.textContent = 'مفيش حسابات لسه';
        list.appendChild(li2);
      }
    }).catch(function () {
      list.textContent = '';
      var li3 = document.createElement('li');
      li3.className = 'user-row';
      li3.textContent = 'مقدرتش أجيب المستخدمين — اتأكد من النت';
      list.appendChild(li3);
    });
  }

  function pickedScreens() {
    var out = [];
    Array.prototype.forEach.call(document.querySelectorAll('#permBox input[type=checkbox]'), function (c) {
      if (c.checked) out.push(c.value);
    });
    if (out.indexOf('sale') === -1) out.unshift('sale');
    return out;
  }

  function setPickedScreens(list) {
    var arr = list && list.length ? list : ALL_SCREENS;
    Array.prototype.forEach.call(document.querySelectorAll('#permBox input[type=checkbox]'), function (c) {
      c.checked = arr.indexOf(c.value) > -1;
    });
  }

  function passLabel(text, ph) {
    if ($('uPassWrap')) {
      var sp = $('uPassWrap').querySelector('span');
      if (sp) sp.textContent = text;
    }
    if ($('uPass')) $('uPass').placeholder = ph;
  }

  function resetUserForm() {
    editMemberId = null;
    editMemberUser = null;
    if ($('uName')) { $('uName').value = ''; $('uName').readOnly = false; }
    if ($('uUser')) { $('uUser').value = ''; $('uUser').readOnly = false; }
    if ($('uPass')) $('uPass').value = '';
    if ($('uPassWrap')) $('uPassWrap').hidden = false;
    passLabel('الباسورد (4 على الأقل)', '••••••');
    if ($('userFormTitle')) $('userFormTitle').textContent = 'حساب جديد';
    if ($('uCancelEdit')) $('uCancelEdit').hidden = true;
    if ($('uAdd')) $('uAdd').textContent = 'ضيف الحساب';
    setPickedScreens(['sale', 'products', 'stock', 'damaged', 'reports']);
  }

  function startEditMember(m) {
    editMemberId = m.id;
    editMemberUser = m.username;
    if ($('uName')) { $('uName').value = m.name || m.username; }
    if ($('uUser')) { $('uUser').value = m.username; $('uUser').readOnly = false; }
    if ($('uPass')) $('uPass').value = '';
    if ($('uPassWrap')) $('uPassWrap').hidden = false;
    passLabel('باسورد جديد (سيبه فاضي لو مش هتغيّره)', 'باسورد جديد لو عايز تغيّره');
    if ($('userFormTitle')) $('userFormTitle').textContent = 'صلاحيات ' + (m.name || m.username);
    if ($('uCancelEdit')) $('uCancelEdit').hidden = false;
    if ($('uAdd')) $('uAdd').textContent = 'احفظ التعديلات';
    setPickedScreens(m.screens);
    if ($('userForm')) $('userForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function addUser(e) {
    if (e) e.preventDefault();
    var name = $('uName').value.trim();
    var u = $('uUser').value.trim();
    var p = $('uPass').value;
    var screens = pickedScreens();
    authErr('uErr', '');
    if (!isOwner()) { authErr('uErr', 'إضافة المستخدمين لصاحب المحل بس'); return; }
    if (editMemberId) {
      var newU = String(u || '').trim().toLowerCase();
      var newP = String(p || '');
      var userChanged = !!newU && newU !== editMemberUser;
      if (newU && !AUTH.validUser(newU)) { authErr('uErr', 'اليوزر بحروف إنجليزي وأرقام من 3 لـ 20 حرف'); return; }
      if (newP && newP.length < 4) { authErr('uErr', 'الباسورد 4 حروف أو أرقام على الأقل'); return; }
      busy($('uAdd'), true, 'بيحفظ...');
      var job = Promise.resolve(true);
      if (userChanged || newP || name) {
        job = AUTH.setMemberCredentials(editMemberId, userChanged ? newU : null, newP || null, name || null);
      }
      job.then(function () {
        return AUTH.updateScreens(editMemberId, screens);
      }).then(function () {
        busy($('uAdd'), false, 'ضيف الحساب');
        var msg = (userChanged || newP) ? 'اتحفظت بيانات الدخول' : 'اتحفظت الصلاحيات';
        resetUserForm();
        renderUsers();
        toast(msg);
      }).catch(function (err) {
        authErr('uErr', (err && err.message) ? err.message : 'مقدرتش أحفظ — اتأكد من النت');
        busy($('uAdd'), false, 'احفظ التعديلات');
      });
      return;
    }
    busy($('uAdd'), true, 'بيضيف...');
    AUTH.freshToken().then(function (t) {
      return AUTH.createAccount(u, p, name, 'cashier', t, screens);
    }).then(function () {
      resetUserForm();
      busy($('uAdd'), false, 'ضيف الحساب');
      renderUsers();
      toast('اتعمل حساب ' + (name || u));
    }).catch(function (err) {
      authErr('uErr', (err && err.message) ? err.message : 'مقدرتش أضيف الحساب');
      busy($('uAdd'), false, 'ضيف الحساب');
    });
  }

  function bindAuth() {
    /* أول حساب في المحل بيبقى باسم صاحب المحل: osama */
    if ($('regUser')) {
      $('regUser').value = 'osama';
      $('regUser').readOnly = true;
    }
    var lf = $('loginForm');
    if (lf) lf.addEventListener('submit', doLogin);
    /* «افتكرني»: متعلمة افتراضيًا، وبتفتكر آخر اختيار */
    var lr = $('loginRemember');
    if (lr) {
      lr.checked = (AUTH && AUTH.getRemember) ? AUTH.getRemember() : true;
      lr.addEventListener('change', function () {
        if (AUTH && AUTH.setRemember) AUTH.setRemember(lr.checked);
      });
    }
    var rf = $('registerForm');
    if (rf) rf.addEventListener('submit', doRegister);
    var sr = $('showRegister');
    if (sr) sr.addEventListener('click', function () {
      $('loginForm').hidden = true;
      sr.hidden = true;
      $('registerForm').hidden = false;
      if ($('regName')) $('regName').focus();
    });
    var bl = $('backLogin');
    if (bl) bl.addEventListener('click', function () {
      $('registerForm').hidden = true;
      $('showRegister').hidden = false;
      $('loginForm').hidden = false;
      if ($('loginUser')) $('loginUser').focus();
    });
    var uf = $('userForm');
    if (uf) uf.addEventListener('submit', addUser);
    var ce = $('uCancelEdit');
    if (ce) ce.addEventListener('click', function () { authErr('uErr', ''); resetUserForm(); });
    var sh = $('btnShareTop');
    if (sh) sh.addEventListener('click', function () { closeMenu(); shareApp(); });
    var lt = $('btnLogoutTop');
    if (lt) lt.addEventListener('click', function () {
      closeMenu();
      AUTH.signOut().then(function () { location.reload(); });
    });
    [['pfD', 'pfM', 2], ['pfM', 'pfY', 2], ['pfY', null, 4]].forEach(function (t) {
      var el = $(t[0]);
      if (!el) return;
      el.addEventListener('input', function () {
        var v = onlyDigits(el.value);
        if (v !== el.value) el.value = v;
        if (t[1] && el.value.length >= t[2]) { var nx = $(t[1]); if (nx) nx.focus(); }
      });
    });
    var pff = $('profileForm');
    if (pff) pff.addEventListener('submit', saveProfileForm);
    var pfPick = function () { if ($('pfFile')) $('pfFile').click(); };
    if ($('pfPick')) $('pfPick').addEventListener('click', pfPick);
    if ($('pfPhotoBox')) $('pfPhotoBox').addEventListener('click', pfPick);
    if ($('pfFile')) $('pfFile').addEventListener('change', function () {
      var f = $('pfFile').files && $('pfFile').files[0];
      if (!f) return;
      shrinkPhoto(f).then(function (d) { PF_PHOTO = d; paintPhoto(); authErr('pfErr', ''); })
        .catch(function () { authErr('pfErr', 'مقدرتش أقرا الصورة — جرّب صورة تانية'); });
    });
    if ($('pfOut')) $('pfOut').addEventListener('click', function () {
      AUTH.signOut().then(function () { location.reload(); });
    });
    var ut = $('btnUsersTop');
    if (ut) ut.addEventListener('click', function () { closeMenu(); showView('users'); });
    var cup = $('btnChangeUsersPin');
    if (cup) cup.addEventListener('click', function () { changeUsersPin(); });
    var cp = $('btnChangePass');
    if (cp) cp.addEventListener('click', function () {
      var p1 = window.prompt('اكتب الباسورد الجديد بتاع حسابك (4 على الأقل)');
      if (p1 === null) return;
      if (!p1 || p1.length < 4) { toast('الباسورد 4 حروف أو أرقام على الأقل'); return; }
      var p2 = window.prompt('اكتبه تاني');
      if (p2 !== p1) { toast('الباسورد مش زي بعضه'); return; }
      AUTH.changePassword(p1).then(function () {
        toast('اتغير الباسورد');
      }).catch(function () { toast('مقدرتش أغيّر الباسورد — اتأكد من النت'); });
    });
    var lo = $('btnLogout');
    if (lo) lo.addEventListener('click', function () {
      AUTH.signOut().then(function () { location.reload(); });
    });
  }

  /* ===== بيانات العضو: صورة + اسم + تليفون + تاريخ ميلاد ===== */
  var PF_PHOTO = '';
  var PF_WATCHED = false;

  function showProfile(row) {
    hideAuth();
    var sc = $('profileScreen');
    if (!sc) { startApp(); return; }
    if ($('pfName')) $('pfName').value = (row && row.name) || '';
    if ($('pfPhone')) $('pfPhone').value = (row && row.phone) || '';
    var bd = String((row && row.birth_date) || '');
    var parts = bd.split('-');
    if ($('pfY')) $('pfY').value = parts.length === 3 ? parts[0] : '';
    if ($('pfM')) $('pfM').value = parts.length === 3 ? String(Number(parts[1])) : '';
    if ($('pfD')) $('pfD').value = parts.length === 3 ? String(Number(parts[2])) : '';
    PF_PHOTO = (row && row.photo) || '';
    paintPhoto();
    authErr('pfErr', '');
    sc.hidden = false;
    if ($('pfName')) $('pfName').focus();
  }
  function hideProfile() { var s = $('profileScreen'); if (s) s.hidden = true; }

  function paintPhoto() {
    var img = $('pfPhotoImg'), ph = $('pfPhotoPh'), hint = $('pfPhotoHint');
    if (!img) return;
    if (PF_PHOTO) {
      img.src = PF_PHOTO; img.hidden = false;
      if (ph) ph.hidden = true;
      if (hint) hint.textContent = 'دوس على الصورة تغيّرها';
    } else {
      img.removeAttribute('src'); img.hidden = true;
      if (ph) ph.hidden = false;
      if (hint) hint.textContent = 'دوس هنا واختار صورة من الكاميرا أو المعرض';
    }
  }

  /* بنصغّر الصورة لـ 480 بكسل ونحوّلها JPEG عشان تتحفظ على الحساب من غير ما تتقل */
  function shrinkPhoto(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var im = new Image();
        im.onload = function () {
          var max = 480;
          var w = im.width || max, h = im.height || max;
          var k = Math.min(1, max / Math.max(w, h));
          w = Math.round(w * k) || max; h = Math.round(h * k) || max;
          var c = document.createElement('canvas');
          c.width = w; c.height = h;
          var g = c.getContext('2d');
          g.drawImage(im, 0, 0, w, h);
          try { resolve(c.toDataURL('image/jpeg', 0.72)); } catch (e) { reject(e); }
        };
        im.onerror = function () { reject(new Error('photo')); };
        im.src = String(fr.result || '');
      };
      fr.onerror = function () { reject(new Error('photo')); };
      fr.readAsDataURL(file);
    });
  }

  /* الأرقام العربية بتتحول لأرقام إنجليزي، وأي حاجة مش رقم بتتشال */
  function onlyDigits(v) {
    var m = { '\u0660': '0', '\u0661': '1', '\u0662': '2', '\u0663': '3', '\u0664': '4', '\u0665': '5', '\u0666': '6', '\u0667': '7', '\u0668': '8', '\u0669': '9',
              '\u06F0': '0', '\u06F1': '1', '\u06F2': '2', '\u06F3': '3', '\u06F4': '4', '\u06F5': '5', '\u06F6': '6', '\u06F7': '7', '\u06F8': '8', '\u06F9': '9' };
    var out = '';
    String(v || '').split('').forEach(function (ch) {
      if (m[ch] !== undefined) out += m[ch];
      else if (ch >= '0' && ch <= '9') out += ch;
    });
    return out;
  }

  /* بيرجّع {empty} أو {err} أو {value: 'YYYY-MM-DD'} */
  function readBirth() {
    var d = onlyDigits($('pfD') && $('pfD').value);
    var m = onlyDigits($('pfM') && $('pfM').value);
    var y = onlyDigits($('pfY') && $('pfY').value);
    if (!d && !m && !y) return { empty: true };
    if (y.length !== 4) return { err: 'السنة 4 أرقام — مثال 1996' };
    if (!m.length) return { err: 'اكتب الشهر' };
    if (!d.length) return { err: 'اكتب اليوم' };
    var yi = Number(y), mi = Number(m), di = Number(d);
    var nowY = new Date().getFullYear();
    if (mi < 1 || mi > 12) return { err: 'الشهر من 1 لـ 12' };
    if (di < 1 || di > 31) return { err: 'اليوم من 1 لـ 31' };
    if (yi < 1900 || yi > nowY) return { err: 'السنة تكون بين 1900 و ' + nowY };
    var dt = new Date(yi, mi - 1, di);
    if (dt.getFullYear() !== yi || dt.getMonth() !== mi - 1 || dt.getDate() !== di) {
      return { err: 'التاريخ ده مش موجود — اتأكد من اليوم والشهر' };
    }
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return { value: yi + '-' + pad(mi) + '-' + pad(di) };
  }

  function saveProfileForm(e) {
    if (e) e.preventDefault();
    var name = (($('pfName') && $('pfName').value) || '').trim();
    var phone = (($('pfPhone') && $('pfPhone').value) || '').trim();
    var bd = readBirth();
    authErr('pfErr', '');
    if (!name) { authErr('pfErr', 'اكتب اسمك'); return; }
    if (!/^[0-9+][0-9\s-]{7,14}$/.test(phone)) { authErr('pfErr', 'اكتب رقم تليفون صح'); return; }
    if (bd.empty) { authErr('pfErr', 'اكتب تاريخ الميلاد — شهر ويوم وسنة'); return; }
    if (bd.err) { authErr('pfErr', bd.err); return; }
    var birth = bd.value;
    busy($('pfSave'), true, 'بيحفظ...');
    AUTH.saveProfile({ name: name, phone: phone, birth: birth, photo: PF_PHOTO }).then(function () {
      busy($('pfSave'), false, 'حفظ');
      hideProfile();
      toast('اتحفظت بياناتك');
      startApp();
    }).catch(function (err) {
      busy($('pfSave'), false, 'حفظ');
      authErr('pfErr', (err && err.message) ? err.message : 'مقدرتش أحفظ — اتأكد من النت');
    });
  }

  function startApp() {
    hideAuth();
    hideProfile();
    init();
    if (!isOwner()) { var nu = $('navUsers'); if (nu) nu.hidden = true; }
    applyScreens();
    if (!PF_WATCHED) {
      PF_WATCHED = true;
      setInterval(function () { if (!document.hidden) guardDevice(); }, 300000);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) guardDevice(); });
    }
    guardDevice();
  }

  function boot() {
    try { window.BarakaAuth && window.BarakaAuth.membershipWatch && window.BarakaAuth.membershipWatch(); } catch (e) {}
    bindAuth();
    var s = (AUTH && AUTH.session) ? AUTH.session() : null;
    if (!s || !s.token) { showAuth(); return; }
    AUTH.me().then(function (row) {
      /* مفيش صف في members = الحساب مش تابع للمحل: نخرج بدل ما نفتح له البرنامج */
      if (!row) {
        setAuthMsg('الحساب ده مش تابع للمحل. صاحب المحل يضيفه من شاشة المستخدمين.');
        AUTH.signOut().then(function () { location.reload(); });
        return;
      }
      MY_ROLE = row.role || 'owner';
      if (MY_ROLE === 'owner') MY_SCREENS = ALL_SCREENS;
      else MY_SCREENS = (row.screens && row.screens.length) ? row.screens : ALL_SCREENS;
      /* أول دخول للحساب: نطلب منه بياناته قبل ما البرنامج يفتح */
      /* الفورم للعضو الجديد بس (مش صاحب المحل) */
      if (!row.profile_at && (row.role || '') !== 'owner') { showProfile(row); return; }
      startApp();
    }).catch(function () { startApp(); });
  }

  function init() {
    bind();
    loadPinHash();
    startShiftWatch();
    if (NAV_MODE === 'menu') {
      Array.prototype.forEach.call(document.querySelectorAll('.tab[data-view]'), function (t) {
        if (t.getAttribute('data-view') !== 'sale') t.hidden = true;
      });
    }
    setDamageKind('تالف');
    refreshAndRender().then(function () { showView('sale'); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

;(function(){
  var EYE='\u{1F441}\u{FE0F}', HIDE='\u{1F648}';
  function add(inp){
    if(inp.__eye) return; inp.__eye=1;
    var par=inp.parentNode; if(!par) return;
    try{ if(getComputedStyle(par).position==='static') par.style.position='relative'; }catch(e){}
    var b=document.createElement('button');
    b.type='button'; b.textContent=EYE; b.setAttribute('aria-label','إظهار الباسورد');
    b.style.cssText='position:absolute;left:6px;top:50%;transform:translateY(-50%);background:transparent;border:0;padding:2px 4px;font-size:17px;line-height:1;cursor:pointer;z-index:3;opacity:.75';
    b.addEventListener('click',function(ev){
      ev.preventDefault(); ev.stopPropagation();
      var shown = inp.type==='text';
      inp.type = shown ? 'password' : 'text';
      b.textContent = shown ? EYE : HIDE;
      b.setAttribute('aria-label', shown ? 'إظهار الباسورد' : 'إخفاء الباسورد');
      if(!shown){ clearTimeout(inp.__t); inp.__t=setTimeout(function(){ try{ inp.type='password'; b.textContent=EYE; }catch(e){} }, 15000); }
    });
    par.appendChild(b);
  }
  function scan(){ var l=document.querySelectorAll('input[type=password]'); for(var i=0;i<l.length;i++){ if(!l[i].__eye) add(l[i]); } }
  var iv=setInterval(scan,600);
  document.addEventListener('DOMContentLoaded',scan);
  document.addEventListener('click',function(){setTimeout(scan,50);},true);
  scan();
  setTimeout(function(){clearInterval(iv);},600000);
})();
