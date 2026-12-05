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
  function showView(name) {
    ['sale', 'products', 'damaged', 'reports'].forEach(function (v) {
      var sec = $('view-' + v);
      if (sec) sec.hidden = (v !== name);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.classList.toggle('active', t.getAttribute('data-view') === name);
    });
    if (name !== 'sale') stopScanner();
    if (name === 'products') renderProductList();
    if (name === 'damaged') renderDamagedList();
    if (name === 'reports') renderReports();
    if (name === 'sale') $('saleName').focus();
    window.scrollTo(0, 0);
  }

  function renderAll() {
    renderCart();
    renderProductList();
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
    return cart.reduce(function (s, l) { return s + (Number(l.price) || 0) * (Number(l.qty) || 0); }, 0);
  }

  function addToCart(product) {
    if (!product) return;
    var line = null;
    for (var i = 0; i < cart.length; i++) {
      if (cart[i].productId === product.id) { line = cart[i]; break; }
    }
    if (line) line.qty = Number(line.qty) + 1;
    else cart.push({ productId: product.id, name: product.name, price: num(product.price), qty: 1 });
    renderCart();
    toast('اتضاف: ' + product.name);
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
      sub.textContent = money(line.price) + ' للقطعة';
      info.appendChild(nm);
      info.appendChild(sub);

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
      total.textContent = money((Number(line.price) || 0) * (Number(line.qty) || 0));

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
        addToCart(p);
        clearSaleSearch();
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

  function completeSale() {
    if (!cart.length) { toast('العربة فاضية'); return; }
    var total = cartTotal();
    var sale = {
      ts: Date.now(),
      day: dayKey(Date.now()),
      total: Math.round(total * 100) / 100,
      items: cart.map(function (l) {
        return { productId: l.productId, name: l.name, price: Number(l.price) || 0, qty: Number(l.qty) || 0 };
      })
    };
    DB.sales.save(sale).then(function (saved) {
      cart = [];
      renderCart();
      return refreshAndRender().then(function () {
        toast('تم البيع — الإجمالي ' + money(total), 'تراجع', function () {
          DB.sales.remove(saved.id).then(refreshAndRender).then(function () {
            toast('اتلغت الفاتورة');
          });
        });
      });
    }).catch(storageProblem);
  }

  /* ===== سكانر الباركود ===== */
  function onScanned(text) {
    var p = findProductByCode(text);
    if (p) { addToCart(p); return; }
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

  function resetProductForm() {
    editingId = null;
    photoData = null;
    $('pName').value = '';
    $('pPrice').value = '';
    $('pCode').value = '';
    $('pProdDate').value = '';
    $('pExpDate').value = '';
    $('pCartons').value = '';
    $('pBoxes').value = '';
    $('pUnits').value = '';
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
    $('pCode').value = p.code || '';
    $('pProdDate').value = p.prodDate || '';
    $('pExpDate').value = p.expDate || '';
    $('pCartons').value = p.cartons != null ? String(p.cartons) : '';
    $('pBoxes').value = p.boxes != null ? String(p.boxes) : '';
    $('pUnits').value = p.units != null ? String(p.units) : '';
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
      price.textContent = money(p.price);
      meta.appendChild(price);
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

    var price = Math.round(parseFloat(priceRaw) * 100) / 100;
    var wasEditing = !!editingId;
    var record = {
      name: name,
      price: price,
      code: code,
      prodDate: prodDate,
      expDate: expDate,
      cartons: qtyOrNull($('pCartons').value),
      boxes: qtyOrNull($('pBoxes').value),
      units: qtyOrNull($('pUnits').value),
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
  function renderReports() {
    var today = dayKey(Date.now());
    var todaySales = sales.filter(function (s) { return s.day === today; });
    var todayTotal = todaySales.reduce(function (a, s) { return a + (Number(s.total) || 0); }, 0);
    $('statToday').textContent = money(todayTotal);
    $('statTodayCount').textContent = String(todaySales.length);

    var byDay = {};
    sales.forEach(function (s) {
      var k = s.day || dayKey(s.ts);
      if (!byDay[k]) byDay[k] = { day: k, total: 0, count: 0, sales: [] };
      byDay[k].total += Number(s.total) || 0;
      byDay[k].count += 1;
      byDay[k].sales.push(s);
    });
    var days = Object.keys(byDay).sort().reverse();
    $('dayEmpty').hidden = days.length > 0;

    var list = $('dayList');
    list.textContent = '';

    days.forEach(function (k) {
      var d = byDay[k];
      var card = document.createElement('li');
      card.className = 'day-card';

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-btn';
      var left = document.createElement('div');
      var nm = document.createElement('div');
      nm.className = 'day-name';
      nm.textContent = dayLabel(k);
      var sub = document.createElement('div');
      sub.className = 'day-sub';
      sub.textContent = d.count + ' فاتورة';
      left.appendChild(nm); left.appendChild(sub);
      var tot = document.createElement('div');
      tot.className = 'day-total';
      tot.textContent = money(d.total);
      btn.appendChild(left); btn.appendChild(tot);

      var body = document.createElement('div');
      body.className = 'day-body';
      body.hidden = true;

      d.sales.slice().sort(function (a, b) { return b.ts - a.ts; }).forEach(function (s) {
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'sale-btn';
        var l1 = document.createElement('div');
        var t = document.createElement('div');
        t.className = 'day-name';
        t.textContent = timeLabel(s.ts);
        var itemsCount = (s.items || []).reduce(function (a, it) { return a + (Number(it.qty) || 0); }, 0);
        var s2 = document.createElement('div');
        s2.className = 'day-sub';
        s2.textContent = itemsCount + ' قطعة';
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
          n.textContent = it.name + ' ×' + it.qty;
          var v = document.createElement('span');
          v.textContent = money((Number(it.price) || 0) * (Number(it.qty) || 0));
          li.appendChild(n); li.appendChild(v);
          ul.appendChild(li);
        });
        details.appendChild(ul);

        row.addEventListener('click', function () { details.hidden = !details.hidden; });

        body.appendChild(row);
        body.appendChild(details);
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

    /* البيع — خانة الاسم */
    $('saleName').addEventListener('input', renderSaleSuggestions);
    $('saleName').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var q = $('saleName').value.trim();
      if (!q) return;
      var p = searchProducts(q)[0];
      if (p) { addToCart(p); clearSaleSearch(); }
      else { renderSaleSuggestions(); toast('مفيش صنف بالاسم ده'); }
    });

    /* البيع — خانة الباركود */
    $('saleCode').addEventListener('input', function () {
      var v = $('saleCode').value.trim();
      if (!v) return;
      var exact = findProductByCode(v);
      if (exact) { addToCart(exact); $('saleCode').value = ''; $('saleCode').focus(); }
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
      if (p) { addToCart(p); $('saleCode').value = ''; $('saleCode').focus(); return; }
      toast('مفيش صنف بالكود ' + v, 'ضيفه', function () { prefillNewProduct(v); });
    });
    $('scanBtn').addEventListener('click', function () {
      if (!$('scanPanel').hidden) { stopScanner(); return; }
      startScanner();
    });
    $('scanStop').addEventListener('click', stopScanner);
    $('sellBtn').addEventListener('click', completeSale);

    /* الأصناف */
    $('productForm').addEventListener('submit', saveProduct);
    $('pCancel').addEventListener('click', function () { resetProductForm(); renderProductList(); });
    $('pSearch').addEventListener('input', renderProductList);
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
    setDamageKind('تالف');
    refreshAndRender().then(function () { showView('sale'); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
