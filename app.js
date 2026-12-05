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

  var cart = [];
  var editingId = null;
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
    return Promise.all([DB.products.list(), DB.sales.list(), DB.damaged.list()]).then(function (r) {
      products = r[0] || [];
      sales = r[1] || [];
      damaged = r[2] || [];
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
    ['sale', 'products', 'stock', 'damaged', 'reports'].forEach(function (v) {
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
    if (name === 'sale') $('saleName').focus();
    closeMenu();
    window.scrollTo(0, 0);
  }

  function renderAll() {
    renderCart();
    renderProductList();
    renderStockList();
    renderDamagedList();
    renderReports();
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
  function cartTotal() {
    return cart.reduce(function (s, l) { return s + (Number(l.price) || 0) * lineUnits(l); }, 0);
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

  /* سعر العلبة أو الكرتونة = سعر الوحدة × عدد الوحدات فيها.
     الأسعار في الأصناف (بيع وجملة) كلها للوحدة الواحدة. */
  function unitPriceOf(p, u, field) {
    var mult = unitMultiplier(p, u);
    if (!mult) return null;
    var base = field === 'wholesale' ? p.wholesale : p.price;
    if (base == null || base === '') return null;
    return Math.round(num(base) * mult * 100) / 100;
  }

  function lineUnits(l) {
    return (Number(l.qty) || 0) * (Number(l.mult) || 1);
  }

  function addToCart(product, unit, qty) {
    if (!product) return;
    var u = unit || 'unit';
    var mult = unitMultiplier(product, u);
    if (u !== 'unit' && !mult) {
      toast('الصنف ده مش متحدد فيه العلبة أو الكرتونة');
      return;
    }
    var count = Number(qty) > 0 ? Number(qty) : 1;
    var key = product.id + '|' + u;
    var line = null;
    for (var i = 0; i < cart.length; i++) {
      if (cart[i].key === key) { line = cart[i]; break; }
    }
    if (line) line.qty = Number(line.qty) + count;
    else cart.push({
      key: key,
      productId: product.id,
      name: product.name,
      price: num(product.price),
      wholesale: product.wholesale != null ? num(product.wholesale) : null,
      unit: u,
      unitLabel: unitLabelOf(u),
      mult: mult,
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
      sub.textContent = (line.unit && line.unit !== 'unit')
        ? money(num(line.price) * line.mult) + ' لل' + line.unitLabel + ' · ' + money(line.price) + ' للوحدة (' + line.mult + ' وحدة)'
        : money(line.price) + ' للوحدة';
      var uq = document.createElement('div');
      uq.className = 'cart-units';
      uq.textContent = line.qty + ' ' + (line.unitLabel || 'وحدة') + ' = ' + lineUnits(line) + ' وحدة';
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
      total.textContent = money((Number(line.price) || 0) * lineUnits(line));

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

  /* ===== اختيار الوحدة والعدد قبل الإضافة ===== */
  var pickedProduct = null;
  var pickedUnit = 'unit';
  var pickedQty = 1;

  function openPick(p) {
    if (!p) return;
    pickedProduct = p;
    pickedUnit = 'unit';
    pickedQty = 1;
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
        var up = b.disabled ? null : unitPriceOf(p, u, 'price');
        sp.textContent = up != null ? money(up) : '';
      }
    });
    $('pickBox').hidden = false;
    $('suggestions').hidden = true;
    renderPick();
  }

  function renderPick() {
    if (!pickedProduct) return;
    $('pickQty').textContent = String(pickedQty);
    var mult = unitMultiplier(pickedProduct, pickedUnit);
    var units = pickedQty * (mult || 1);
    var total = num(pickedProduct.price) * units;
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

  function addPicked() {
    if (!pickedProduct) return;
    var p = pickedProduct, u = pickedUnit, q = pickedQty;
    closePick();
    addToCart(p, u, q);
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
      price.textContent = money(p.price);

      btn.appendChild(main); btn.appendChild(price);
      btn.addEventListener('click', function () {
        openPick(p);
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
          toast('تم البيع — الإجمالي ' + money(total), 'تراجع', function () {
            DB.sales.remove(saved.id).then(function () {
              return moveStock(sale.items, 1);
            }).then(refreshAndRender).then(function () {
              toast('اتلغت الفاتورة');
            });
          });
        });
      });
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
    updatePriceHint();
  }

  /* أسعار العلبة والكرتونة المشتقة من سعر الوحدة (بيع وجملة) */
  function updatePriceHint() {
    var hint = $('priceHint');
    if (!hint) return;
    var sell = $('pPrice').value.trim();
    var whole = $('pWholesale').value.trim();
    if (sell === '' && whole === '') { hint.textContent = ''; return; }
    var pc = parseInt($('pPerCarton').value, 10);
    var pb = parseInt($('pPerBox').value, 10);
    var hasBox = isFinite(pb) && pb > 0;
    var hasCarton = hasBox && isFinite(pc) && pc > 0;
    var parts = [];
    function addLine(label, units) {
      var bits = [];
      if (sell !== '') bits.push('بيع ' + money(num(sell) * units));
      if (whole !== '') bits.push('جملة ' + money(num(whole) * units));
      if (bits.length) parts.push(label + ' (' + units + ' وحدة): ' + bits.join(' · '));
    }
    if (hasBox) addLine('العلبة', pb);
    if (hasCarton) addLine('الكرتونة', pc * pb);
    if (!parts.length) {
      hint.textContent = 'الأسعار للوحدة الواحدة. حدّد العلبة فيها كام وحدة عشان يظهر سعر العلبة والكرتونة.';
      return;
    }
    hint.textContent = 'الأسعار للوحدة الواحدة' + '\n' + parts.join('\n');
  }

  function resetProductForm() {
    editingId = null;
    photoData = null;
    $('pName').value = '';
    $('pPrice').value = '';
    $('pWholesale').value = '';
    $('pCartonsCount').value = '';
    $('pPerCarton').value = '';
    $('pPerBox').value = '';
    packRemainder = 0;
    if ($('packHint')) $('packHint').textContent = '';
    if ($('priceHint')) $('priceHint').textContent = '';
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
    $('pPrice').value = p.price != null ? String(p.price) : '';
    $('pWholesale').value = p.wholesale != null ? String(p.wholesale) : '';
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
      var price = document.createElement('span');
      price.className = 'p-price';
      price.textContent = 'بيع: ' + money(p.price);
      meta.appendChild(price);
      if (p.wholesale != null) {
        var whole = document.createElement('span');
        whole.className = 'p-whole';
        whole.textContent = 'جملة: ' + money(p.wholesale);
        meta.appendChild(whole);
      }
      var pbU = Number(p.perBox) || 0;
      var pcU = Number(p.perCarton) || 0;
      if (p.price != null && pbU > 0) {
        var deriv = document.createElement('span');
        deriv.className = 'p-deriv';
        var dparts = [];
        dparts.push('علبة: بيع ' + money(num(p.price) * pbU) + (p.wholesale != null ? ' · جملة ' + money(num(p.wholesale) * pbU) : ''));
        if (pcU > 0) {
          dparts.push('كرتونة: بيع ' + money(num(p.price) * pbU * pcU) + (p.wholesale != null ? ' · جملة ' + money(num(p.wholesale) * pbU * pcU) : ''));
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
      var bdP = packBreakdown(p);
      if (p.stock != null && !(bdP && bdP.split)) {
        var cnt = document.createElement('span');
        cnt.className = 'p-count' + (Number(p.stock) <= 0 ? ' p-count-low' : '');
        cnt.textContent = 'العدد: ' + p.stock + ' وحدة';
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

      /* الفاضي بالمخزون: كراتين وعلب ووحدات تحت كل صنف */
      if (bdP && bdP.split && bdP.units >= 0) {
        var rem = document.createElement('div');
        rem.className = 'p-remain' + (bdP.units <= 0 ? ' low' : '');
        rem.textContent = 'فاضل ' + breakdownText(bdP) + ' (' + bdP.units + ' وحدة)';
        info.appendChild(rem);
      }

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

  function qtyOrNull(v) {
    var s = String(v == null ? '' : v).trim();
    if (s === '') return null;
    var n = parseInt(s, 10);
    return isFinite(n) && n >= 0 ? n : null;
  }

  function saveProduct(ev) {
    ev.preventDefault();
    var name = $('pName').value.trim();
    var priceRaw = $('pPrice').value.trim();
    var code = $('pCode').value.trim();
    var err = $('pError');

    if (!name) { err.textContent = 'اكتب اسم الصنف'; err.hidden = false; $('pName').focus(); return; }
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
      price: price,
      wholesale: wholesale,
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
    var rec = {
      ts: Date.now(),
      day: dayKey(Date.now()),
      kind: damageKind,
      productId: pickedDamage.id,
      name: pickedDamage.name,
      qty: qty,
      note: $('dNote').value.trim()
    };
    DB.damaged.save(rec).then(function () {
      $('dNote').value = '';
      $('dQty').value = '1';
      clearDamagePick();
      return refreshAndRender();
    }).then(function () {
      toast('اتسجل ' + rec.kind + ': ' + rec.name + ' ×' + rec.qty);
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
    var sorted = products.slice().sort(function (x, y) {
      return String(x.name).localeCompare(String(y.name), 'ar');
    });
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
      if (!bd) {
        derived.textContent = 'المتبقي: مش متسجل';
      } else {
        derived.textContent = 'المتبقي: ' + bd.units + ' وحدة';
      }
      if (bd && bd.split && bd.units >= 0) {
        var bdLine = document.createElement('div');
        bdLine.className = 'stock-breakdown';
        bdLine.textContent = bd.cartons + ' كرتونة · ' + bd.boxes + ' علبة · ' + bd.singles + ' وحدة';
        derived.appendChild(bdLine);
      }
      if (bd && bd.units > 0) totalUnits += bd.units;

      var fields = document.createElement('div');
      fields.className = 'stock-fields';
      [['stock', 'العدد بالوحدات']].forEach(function (pair) {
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
    $('stockEmpty').hidden = sorted.length > 0;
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
  var NAV_MODE = 'menu'; /* 'menu' = قائمة التلت نقاط، 'tabs' = الشريط تحت */
  var PIN_VIEWS = { products: 1, stock: 1, damaged: 1, reports: 1 };
  var pinAfter = null;
  var PIN_HASH = null;

  function pinCfg() { return window.BARAKA_SUPABASE || {}; }
  function pinRowId() { return 'pin_' + (pinCfg().shopId || 'shop'); }
  function pinHeaders() {
    var cfg = pinCfg();
    return {
      'apikey': cfg.anonKey,
      'Authorization': 'Bearer ' + cfg.anonKey,
      'Content-Type': 'application/json',
      'x-shop-id': cfg.shopId
    };
  }
  function pinFallback() { return String(pinCfg().pinHash || '').toLowerCase(); }

  function loadPinHash() {
    var cfg = pinCfg();
    if (!cfg.url) { PIN_HASH = pinFallback(); return Promise.resolve(PIN_HASH); }
    var url = cfg.url + '/rest/v1/settings?select=data&id=eq.' + encodeURIComponent(pinRowId());
    return fetch(url, { headers: pinHeaders() }).then(function (r) {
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
    var h = pinHeaders();
    h.Prefer = 'resolution=merge-duplicates,return=minimal';
    return fetch(cfg.url + '/rest/v1/settings?on_conflict=id', {
      method: 'POST',
      headers: h,
      body: JSON.stringify(body)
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
    if (!/^\d{5}$/.test(val)) { pinErr('الباسورد 5 أرقام'); return; }
    pinErr('');
    currentPinHash().then(function (stored) {
      return sha256Hex(val).then(function (h) {
        if (!stored || h !== stored) { pinErr('الباسورد غلط'); return; }
        markUnlocked();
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
    if (pinUnlocked()) { openMenu(); return; }
    openPinGate(openMenu);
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
    if (!/^\d{5}$/.test(oldV)) { pcErr('الباسورد القديم 5 أرقام'); return; }
    if (!/^\d{5}$/.test(newV)) { pcErr('الباسورد الجديد 5 أرقام'); return; }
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
    var sorted = damaged.slice().sort(function (a, b) { return b.ts - a.ts; });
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
      nm.textContent = r.name + ' ×' + r.qty;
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

  function openShiftReport() {
    var today = dayKey(Date.now());
    var daySales = sales.filter(function (s) { return s.day === today; });
    var sum = sumSales(daySales);
    $('shiftDay').textContent = dayLabel(today);
    var body = $('shiftBody');
    body.textContent = '';

    if (!daySales.length) {
      var p0 = document.createElement('p');
      p0.className = 'modal-sub';
      p0.textContent = 'مفيش مبيعات النهاردة لسه.';
      body.appendChild(p0);
      $('shiftModal').hidden = false;
      return;
    }

    var agg = {};
    daySales.forEach(function (s) {
      (s.items || []).forEach(function (it) {
        var k = it.productId || it.name;
        if (!agg[k]) agg[k] = { name: it.name, price: Number(it.price) || 0, qty: 0, total: 0 };
        agg[k].qty += Number(it.qty) || 0;
        agg[k].total += (Number(it.price) || 0) * (Number(it.qty) || 0);
      });
    });
    var ul = document.createElement('ul');
    ul.className = 'shift-items';
    Object.keys(agg).forEach(function (k) {
      var it = agg[k];
      var li = document.createElement('li');
      var n = document.createElement('span');
      n.textContent = it.name + ' ×' + it.qty + ' — ' + money(it.price);
      var v = document.createElement('span');
      v.textContent = money(it.total);
      li.appendChild(n); li.appendChild(v);
      ul.appendChild(li);
    });
    body.appendChild(ul);

    var rows = [
      ['إجمالي مبيعات اليوم', money(sum.total)],
      ['عدد الفواتير', String(sum.count)],
      ['نقدي', money(sum.cash)],
      ['فودافون كاش', money(sum.vodafone)],
      ['المكسب', profitText(sum)]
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
    $('shiftModal').hidden = false;
  }

  function openPayModal() {
    if (!cart.length) { toast('العربة فاضية'); return; }
    $('payTotal').textContent = money(cartTotal());
    $('payModal').hidden = false;
  }

  function renderReports() {
    var today = dayKey(Date.now());
    var todaySales = sales.filter(function (s) { return s.day === today; });
    var tsum = sumSales(todaySales);
    $('statToday').textContent = money(tsum.total);
    $('statTodayCount').textContent = String(tsum.count);
    $('statTodayProfit').textContent = profitText(tsum);

    var payBox = $('statTodayPay');
    payBox.textContent = '';
    if (tsum.count) {
      var c = document.createElement('span');
      c.textContent = 'نقدي: ' + money(tsum.cash);
      var v = document.createElement('span');
      v.textContent = 'فودافون كاش: ' + money(tsum.vodafone);
      payBox.appendChild(c); payBox.appendChild(v);
    }

    var list = $('monthList');
    list.textContent = '';
    $('dayEmpty').hidden = sales.length > 0;

    var byMonth = {};
    sales.forEach(function (s) {
      var day = s.day || dayKey(s.ts);
      var m = String(day).slice(0, 7);
      if (!byMonth[m]) byMonth[m] = {};
      if (!byMonth[m][day]) byMonth[m][day] = [];
      byMonth[m][day].push(s);
    });
    var months = Object.keys(byMonth).sort().reverse();

    months.forEach(function (m) {
      var daysInMonth = byMonth[m];
      var all = [];
      Object.keys(daysInMonth).forEach(function (d) { all = all.concat(daysInMonth[d]); });
      var msum = sumSales(all);

      var card = document.createElement('li');
      card.className = 'day-card month-card';

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-btn';
      var left = document.createElement('div');
      var nm = document.createElement('div');
      nm.className = 'day-name';
      nm.textContent = monthLabel(m);
      var sub = document.createElement('div');
      sub.className = 'day-sub';
      sub.textContent = Object.keys(daysInMonth).length + ' يوم · ' + msum.count + ' فاتورة · مكسب ' + profitText(msum);
      left.appendChild(nm); left.appendChild(sub);
      var tot = document.createElement('div');
      tot.className = 'day-total';
      tot.textContent = money(msum.total);
      btn.appendChild(left); btn.appendChild(tot);

      var body = document.createElement('div');
      body.className = 'day-body';
      body.hidden = true;

      Object.keys(daysInMonth).sort().reverse().forEach(function (d) {
        var daySales = daysInMonth[d].slice().sort(function (x, y) { return y.ts - x.ts; });
        var dsum = sumSales(daySales);

        var dcard = document.createElement('div');
        dcard.className = 'day-sub-card';
        var dbtn = document.createElement('button');
        dbtn.type = 'button';
        dbtn.className = 'sale-btn';
        var dl = document.createElement('div');
        var dn = document.createElement('div');
        dn.className = 'day-name';
        dn.textContent = dayLabel(d);
        var ds = document.createElement('div');
        ds.className = 'day-sub';
        ds.textContent = dsum.count + ' فاتورة · مكسب ' + profitText(dsum);
        dl.appendChild(dn); dl.appendChild(ds);
        var dv = document.createElement('div');
        dv.className = 'day-total';
        dv.textContent = money(dsum.total);
        dbtn.appendChild(dl); dbtn.appendChild(dv);

        var dbody = document.createElement('div');
        dbody.className = 'day-body';
        dbody.hidden = true;
        dbtn.addEventListener('click', function () { dbody.hidden = !dbody.hidden; });

        daySales.forEach(function (s) {
          var row = document.createElement('button');
          row.type = 'button';
          row.className = 'sale-btn';
          var l1 = document.createElement('div');
          var t = document.createElement('div');
          t.className = 'day-name';
          t.textContent = timeLabel(s.ts) + ' — ' + payLabel(s.payment);
          var sp = saleProfit(s);
          var s2 = document.createElement('div');
          s2.className = 'day-sub';
          s2.textContent = (s.items || []).reduce(function (acc, it) { return acc + (Number(it.qty) || 0); }, 0) + ' قطعة · مكسب ' + profitText(sp);
          l1.appendChild(t); l1.appendChild(s2);
          var val = document.createElement('div');
          val.className = 'day-total';
          val.textContent = money(s.total);
          row.appendChild(l1); row.appendChild(val);

          var details = document.createElement('div');
          details.className = 'sale-items';
          details.hidden = true;
          var ul = document.createElement('ul');
          (s.items || []).forEach(function (it) {
            var li = document.createElement('li');
            var n = document.createElement('span');
            n.className = 'it-name';
            n.textContent = it.name + ' ×' + it.qty + ' — ' + money(it.price);
            var v = document.createElement('span');
            v.textContent = money((Number(it.price) || 0) * (Number(it.qty) || 0));
            li.appendChild(n); li.appendChild(v);
            ul.appendChild(li);
          });
          details.appendChild(ul);
          row.addEventListener('click', function () { details.hidden = !details.hidden; });
          dbody.appendChild(row);
          dbody.appendChild(details);
        });

        dcard.appendChild(dbtn);
        dcard.appendChild(dbody);
        body.appendChild(dcard);
      });

      btn.addEventListener('click', function () { body.hidden = !body.hidden; });
      card.appendChild(btn);
      card.appendChild(body);
      list.appendChild(card);
    });
  }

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
      if (p) { openPick(p); }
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
    $('shiftBtn').addEventListener('click', openShiftReport);
    $('shiftClose').addEventListener('click', function () { $('shiftModal').hidden = true; });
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
    ['pCartonsCount', 'pPerCarton', 'pPerBox'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('input', updatePackHint);
    });
    ['pPrice', 'pWholesale'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('input', updatePriceHint);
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

  function init() {
    bind();
    loadPinHash();
    if (NAV_MODE === 'menu') {
      Array.prototype.forEach.call(document.querySelectorAll('.tab[data-view]'), function (t) {
        if (t.getAttribute('data-view') !== 'sale') t.hidden = true;
      });
    }
    setDamageKind('تالف');
    refreshAndRender().then(function () { showView('sale'); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
