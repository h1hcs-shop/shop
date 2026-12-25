/* shop-admin-v1 (Kimi 11-14 15:05): the owner's 🛠 商品管理 overrides for 香烟 + 酒水 come from overrides.json (same site;
   published from the bot's private master copy): 下架 items are removed, override prices replace the mall price (the bot
   validates with the very same prices), a manual order replaces the default order inside its category. No overrides.json /
   a bad one = the catalog exactly as before.
   shop-miniapp-v4 (Kimi 11-14 04:10 / 04:13): catalog.json "view" = merged categories (香烟 / 酒水 / 重振雄风 / 槟榔 …, chips
   wrap to 2-3 rows), brand + price order (done by tools/catalog_view.py, the page keeps the item order) and 整箱 packs shown
   inside their single item's sheet (each keeps its own product code: the payload to the bot is unchanged). No
   「用 Telegram 提供号码」 any more: the phone is typed and optional; without it the pre-filled 客服 text names the customer.
   A catalog without "view" falls back to the v3 layout.
   shop-miniapp-v3 「下单入口」 Mini App (烟酒槟榔 + the mall's 零食/饮料/速食/粮油/冷冻/洗护/日用, Kimi 21:02 / 21:05). Static page; loads catalog.json (built hourly by GitHub Actions, NO stock), keeps the
   cart in localStorage, submits {v:2,items:[[key,qty,shownPrice]],cs,city,note,addr,ph,pc,j} via Telegram.WebApp.sendData
   (keyboard-button launch only). The bot re-prices everything server-side. Page switches come from catalog.json "opts":
   location / geocode / phone / jump (all off when missing). No personal data ever leaves the device except:
   sendData -> the bot; the optional prefilled message the user sends to 客服; and (only with opts.geocode) the coordinates
   to the reverse-geocoding endpoint named in opts.geocode_url. */
(function () {
  "use strict";
  var tg = (window.Telegram && window.Telegram.WebApp) || null;
  var CAT_ICON = {cig: "🚬", baijiu: "🥃", beer: "🍺", spirits: "🥂", wine: "🍷", drink: "🍶", betel: "🌰",
                  vape: "💨", snack: "🍪", drinkm: "🥤", instant: "🍜", grain: "🍚", frozen: "🧊", care: "🧴", home: "🏠", adult: "💊"};
  var ENTRY = "🛍 下单入口", PAGE_N = 60;   // tiles rendered per batch; more are appended while scrolling (images lazy)
  // keyboard-button launches carry NO initData; menu-button / inline-button launches do (and cannot use sendData)
  var KB_LAUNCH = !!(tg && typeof tg.initData === "string" && tg.initData === "");
  var LS = "h1h_shop_cart_v1", MAX_BYTES = 4096, IMG_HOSTS = ["erp.laimalai.com", "h1hcs.com"], ADDR_MAX = 120, PREFILL_MAX = 900;
  var PHONE_RX = /^\+?[0-9][0-9 ()\-]{5,22}$/;
  // 货到付款 methods (Kimi 20:49). Codes must match shop_cart.PAY_METHODS; the bot rejects anything else.
  var PAY = [["cash", "现金"], ["tng", "TNG"], ["usdt", "USDT"], ["wechat", "微信"], ["alipay", "支付宝"]];
  function payLabel(c) { var x = PAY.filter(function (p) { return p[0] === c; })[0]; return x ? x[1] : ""; }
  var S = {cat: "all", q: "", tab: "shop", cart: {}, city: "KL", cs: null, note: "", addr: "", ph: "", pc: false, loc: null, pay: null,
           locMsg: "", data: null, byKey: {}, opts: {}, groups: [], packs: {}, hidden: {}, headOf: {}, addrWarned: false, fx: null, fxFail: false};

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function money(v) { if (v == null) return "价格待确认"; return (Math.round(v * 100) / 100).toFixed(2).replace(/\.00$/, ""); }
  function norm(s) { return (s || "").toLowerCase().replace(/[\s（）()【】\[\]·•\-_/]/g, ""); }
  function toast(t) { var x = $("toast"); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 1800); }
  function haptic(k) { try { tg && tg.HapticFeedback && tg.HapticFeedback.impactOccurred(k || "light"); } catch (e) {} }
  function ver(v) { try { return !!(tg && tg.isVersionAtLeast && tg.isVersionAtLeast(v)); } catch (e) { return false; } }
  function one(s) { return (s || "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " "); }
  function mapLink(l) { return "https://maps.google.com/?q=" + l.lat.toFixed(6) + "," + l.lng.toFixed(6); }
  function safeImg(u) {
    try { var x = new URL(u); return x.protocol === "https:" && IMG_HOSTS.indexOf(x.hostname) >= 0 ? x.href : ""; }
    catch (e) { return /^(img|demo)\/[\w.\-]+$/.test(u || "") ? u : ""; }      // relative = locally hosted copies
  }
  function csUser(i) { var c = S.data.cs[i] || {}; return /^[A-Za-z0-9_]{5,32}$/.test(c.user || "") ? c.user : ""; }

  /* ---------- miniapp-cs-follow-v1 (Kimi 12-01 02:22): 客服 from contacts.json (published by the bot) ----------
     A valid contacts.json replaces catalog.json "cs" (shown 客服 + the pre-filled jump) and its rev goes to the bot as "cr"
     with the chosen username as "cu": the bot keeps that 客服 while he/she is still on its list, otherwise the order goes
     to its first 客服. Missing / invalid contacts.json = catalog.json "cs" exactly as before (no cr / cu sent).
     An open page re-reads contacts.json every minute and when it comes back to the foreground (refreshContacts). */
  var CT_USER = /^[A-Za-z][A-Za-z0-9_]{3,30}[A-Za-z0-9]$/, CT_NAME_BAD = /[<>&@\/\\\s`*_\[\]()~|#]|https?:|t\.me/i;
  function applyContacts(data, ct) {
    if (!ct || typeof ct !== "object" || ct.v !== 1 || !Number.isInteger(ct.rev) || ct.rev < 0 || !Array.isArray(ct.cs)) return false;
    if (ct.cs.length < 1 || ct.cs.length > 3) return false;
    var seen = {}, out = [];
    for (var i = 0; i < ct.cs.length; i++) {
      var c = ct.cs[i] || {}, u = typeof c.user === "string" ? c.user : "", n = typeof c.name === "string" ? c.name : "";
      if (!CT_USER.test(u) || /bot$/i.test(u) || seen[u.toLowerCase()]) return false;
      var nl = Array.from(n).length;          // code points, like the bot / check_contacts.py
      if (nl < 1 || nl > 10 || CT_NAME_BAD.test(n) || /[\u0000-\u001f]/.test(n)) return false;
      if (c.icon !== "👩" && c.icon !== "👨") return false;
      seen[u.toLowerCase()] = 1; out.push({name: n, icon: c.icon, user: u});
    }
    data.cs = out; data.cr = ct.rev;
    return true;
  }

  /* ---------- shop-admin-v1: owner overrides (香烟 / 酒水 only) ---------- */
  var MANAGED = {cig: 1, baijiu: 1, spirits: 1, wine: 1, beer: 1, drink: 1};
  function applyOverrides(data, ov) {
    if (!ov || ov.v !== 1 || typeof ov !== "object") return;
    var hide = {}, price = {}, order = {}, own = Object.prototype.hasOwnProperty;
    (Array.isArray(ov.hide) ? ov.hide : []).forEach(function (k) { if (typeof k === "string") hide[k] = 1; });
    if (ov.price && typeof ov.price === "object") Object.keys(ov.price).forEach(function (k) {
      var v = ov.price[k]; if (typeof v === "number" && isFinite(v) && v > 0 && v <= 99999) price[k] = Math.round(v * 100) / 100;
    });
    if (ov.order && typeof ov.order === "object") Object.keys(ov.order).forEach(function (c) {
      if (!MANAGED[c] || !Array.isArray(ov.order[c])) return;
      var m = {}; ov.order[c].forEach(function (k, i) { if (typeof k === "string" && !own.call(m, k)) m[k] = i; }); order[c] = m;
    });
    var items = data.items, packOf = {}, packsOf = {};
    if (data.view && Array.isArray(data.view.packs)) data.view.packs.forEach(function (p) {
      if (!Array.isArray(p) || p.length < 2 || !items[p[0]]) return;
      var h = items[p[0]].k;
      p.slice(1).forEach(function (i) { var x = items[i]; if (x && x.k !== h && !packOf[x.k]) { packOf[x.k] = h; (packsOf[h] = packsOf[h] || []).push(x.k); } });
    });
    items.forEach(function (it) { if (MANAGED[it.c] && own.call(price, it.k)) { it.p = price[it.k]; it.o = null; } });
    var keep = items.filter(function (it) { return !(MANAGED[it.c] && hide[it.k]); }), vis = {};
    keep.forEach(function (it) { vis[it.k] = 1; });
    function headOf(k) { var h = packOf[k]; return h && vis[h] ? h : null; }     // a pack whose single is 下架 stands alone
    var out = [], done = {};
    keep.forEach(function (it) {
      if (!order[it.c]) { out.push(it); return; }
      if (done[it.c]) return;
      done[it.c] = 1;
      var rows = keep.filter(function (x) { return x.c === it.c; }), pos = order[it.c];
      rows.filter(function (x) { return !headOf(x.k); })
        .map(function (x, j) { return [own.call(pos, x.k) ? pos[x.k] : 1e6 + j, x]; })
        .sort(function (a, b) { return a[0] - b[0]; })
        .forEach(function (a) { out.push(a[1]); rows.forEach(function (x) { if (headOf(x.k) === a[1].k) out.push(x); }); });
    });
    if (data.view && Array.isArray(data.view.packs)) {
      var idx = {}; out.forEach(function (it, i) { idx[it.k] = i; });
      data.view.packs = Object.keys(packsOf).filter(function (h) { return idx[h] != null; }).map(function (h) {
        return [idx[h]].concat(packsOf[h].filter(function (k) { return idx[k] != null; }).map(function (k) { return idx[k]; }));
      }).filter(function (p) { return p.length > 1; });
    }
    data.items = out; data.ovRev = typeof ov.rev === "number" ? ov.rev : null;
  }

  /* ---------- v4: view (groups / packs) ---------- */
  function setupView(data) {
    var v = data.view, cats = {}, items = data.items;
    data.cats.forEach(function (c) { cats[c.id] = c; });
    var ok = v && v.v === 1 && Array.isArray(v.groups) && Array.isArray(v.packs);
    if (ok) {
      S.groups = v.groups.filter(function (g) { return g && typeof g.id === "string" && Array.isArray(g.cats) && g.cats.length; })
        .map(function (g) { return {id: g.id, name: String(g.name || g.id), short: String(g.short || g.name || g.id), cats: g.cats, sub: g.sub === true}; });
      v.packs.forEach(function (p) {
        if (!Array.isArray(p) || p.length < 2) return;
        var h = items[p[0]]; if (!h || S.hidden[h.k]) return;
        var ps = p.slice(1).map(function (i) { return items[i]; }).filter(function (x) { return x && x.k !== h.k && !S.packs[x.k]; });
        if (!ps.length) return;
        S.packs[h.k] = ps; ps.forEach(function (x) { S.hidden[x.k] = true; S.headOf[x.k] = h.k; });
      });
    }
    if (!S.groups.length) S.groups = data.cats.map(function (c) { return {id: c.id, name: c.name.replace(/^\S+\s/, ""), short: c.name.replace(/^\S+\s/, ""), cats: [c.id], sub: false}; });
    S.catName = function (id) { return cats[id] ? cats[id].name.replace(/^\S+\s/, "") : id; };
  }
  function variants(k) { return [S.byKey[k]].concat(S.packs[k] || []); }
  function groupQty(k) { return variants(k).reduce(function (n, it) { return n + (S.cart[it.k] || 0); }, 0); }
  // 「单瓶」 / 「整箱 · 15瓶」 labels and the per-piece price of a pack (only when its spec says how many)
  function singleLabel(it) { return /^[\u4e00-\u9fa5]$/.test(it.u || "") ? "单" + it.u : "单件"; }
  function packLabel(it) { return "整箱" + (it.s && it.s !== "箱" && it.s !== it.u ? " · " + it.s : ""); }
  function perPiece(pk) {
    var m = /^(\d{1,3})\s*(瓶|罐|盒|包|袋|桶|杯|个|小包|小条|支|条)$/.exec(pk.s || "");
    if (!m || pk.p == null || +m[1] < 2) return "";
    return "约 RM" + money(Math.round(pk.p / +m[1] * 100) / 100) + "/" + m[2].replace(/^小/, "");
  }

  function save() { try { localStorage.setItem(LS, JSON.stringify({c: S.cart, city: S.city, cs: S.cs, cr: S.data.cr, note: S.note, addr: S.addr, ph: S.ph, pay: S.pay})); } catch (e) {} }
  function load() {
    try {
      var o = JSON.parse(localStorage.getItem(LS) || "{}");
      if (o.c && typeof o.c === "object") Object.keys(o.c).forEach(function (k) {
        var q = o.c[k]; if (S.byKey[k] && Number.isInteger(q) && q > 0) S.cart[k] = Math.min(q, S.data.limits.qty);
      });
      if (o.city === "KL" || o.city === "JB") S.city = o.city;
      if (Number.isInteger(o.cs) && o.cs >= 0 && o.cs < S.data.cs.length && o.cr === S.data.cr) S.cs = o.cs;   // 客服 list changed -> choose again
      if (typeof o.note === "string") S.note = o.note.slice(0, S.data.limits.note);
      if (typeof o.addr === "string") S.addr = one(o.addr).slice(0, ADDR_MAX);
      if (typeof o.ph === "string") S.ph = o.ph.slice(0, 23);
      if (payLabel(o.pay)) S.pay = o.pay;
    } catch (e) {}
  }

  function setQty(k, q) {
    var L = S.data.limits;
    if (q > L.qty) { toast("每款最多 " + L.qty); q = L.qty; }
    if (q > 0 && !S.cart[k]) toast("✅ 已加入购物车");   // polish-v1: visible feedback on the first add
    if (q <= 0) delete S.cart[k];
    else {
      if (!S.cart[k] && Object.keys(S.cart).length >= L.lines) { toast("一单最多 " + L.lines + " 款商品"); return; }
      S.cart[k] = q;
    }
    haptic(); save(); renderBar();
    if (S.tab === "shop") renderList(); else renderCart();
    if (S.sheetKey) renderSheet();
  }

  function stepper(k, big) {
    var q = S.cart[k] || 0;
    if (!q) { var b = el("button", big ? "primary wide" : "add", big ? "加入购物车" : "+ 加入"); b.onclick = function () { setQty(k, 1); }; return b; }
    var w = el("div", big ? "step big" : "step"), m = el("button", null, "−"), n = el("span", null, String(q)), p = el("button", null, "+");
    m.onclick = function () { setQty(k, q - 1); }; p.onclick = function () { setQty(k, q + 1); };
    w.append(m, n, p); return w;
  }

  function onSale(it) { return it.p != null && it.o != null && it.o > it.p; }   // polish-v1: mall original price above ours
  function priceNode(it) {
    var d = el("div", "money");
    if (it.p == null) { d.textContent = "价格待确认"; return d; }
    d.append(el("small", null, "RM"), el("b", null, money(it.p)), el("i", null, "/ " + it.u));
    if (onSale(it)) d.append(el("s", null, "RM " + money(it.o)));
    return d;
  }

  function imgBox(it) {
    var im = el("div", "img"), src = safeImg(it.img), ph = el("span", null, CAT_ICON[it.c] || "🛒"); im.append(ph);
    if (src) {   // attached at once: a detached loading=lazy image never loads
      var i = document.createElement("img"); i.loading = "lazy"; i.decoding = "async"; i.referrerPolicy = "no-referrer"; i.alt = "";
      i.onload = function () { ph.remove(); im.classList.add("ok"); };   // hidden by opacity, not display:none (which blocks lazy load)
      i.onerror = function () { i.remove(); };
      i.src = src; im.append(i);
    }
    return im;
  }

  function tile(it) {      // v3: 5 per row; tap = detail sheet with the − / + buttons. v4: single price, 整箱 in the sheet
    var t = el("button", "tile"); t.type = "button";
    var im = imgBox(it); if (S.packs[it.k]) im.append(el("span", "pk", "可整箱"));
    if (onSale(it)) { im.append(el("span", "sale", "特价")); t.classList.add("on-sale"); }   // polish-v1
    t.append(im, el("div", "tn", it.n), el("div", "tp", it.p == null ? "待确认" : "RM" + money(it.p) + (it.u === "箱" ? "/箱" : "")));
    var q = groupQty(it.k); if (q) t.append(el("span", "badge", String(q)));
    t.onclick = function () { openSheet(it.k); };
    return t;
  }

  function row(it) {       // cart lines keep the roomy row layout
    var r = el("div", "row"), info = el("div", "info");
    info.append(el("div", "nm", it.n), el("div", "sp", (it.s ? "规格：" + it.s + " · " : "") + "单位：" + it.u));
    var pr = el("div", "pr"); pr.append(priceNode(it), stepper(it.k)); info.append(pr);
    r.append(imgBox(it), info); return r;
  }

  function openSheet(k) { S.sheetKey = k; renderSheet(); $("sheet").hidden = false; try { tg && tg.BackButton.show(); } catch (e) {} }
  function closeSheet() { S.sheetKey = null; $("sheet").hidden = true; try { if (tg && S.tab !== "cart") tg.BackButton.hide(); } catch (e) {} }
  function renderSheet() {
    var it = S.byKey[S.sheetKey], c = $("sheet-card"); c.textContent = ""; if (!it) return closeSheet();
    var top = el("div", "sh-top"), info = el("div", "info");
    info.append(el("div", "nm", it.n), el("div", "sp", (it.s ? "规格：" + it.s + " · " : "") + "单位：" + it.u), priceNode(it));
    top.append(imgBox(it), info);
    var done = el("button", "link", "完成"); done.onclick = closeSheet;
    var ps = S.packs[it.k];
    if (!ps) { c.append(top, stepper(it.k, true), done); return; }
    // v4: 单瓶 + 整箱 options, each with its own − / + (both product codes go to the bot as before)
    var box = el("div", "opts"); box.append(el("div", "lbl", "选择规格"));
    variants(it.k).forEach(function (v, i) {
      var r = el("div", "opt" + (S.cart[v.k] ? " on" : "")), l = el("div", "ol");
      l.append(el("b", null, i ? packLabel(v) : singleLabel(v)));
      var pr = el("div", "op"); pr.append(el("span", null, v.p == null ? "价格待确认" : "RM " + money(v.p)), el("i", null, " / " + v.u));
      var pp = i ? perPiece(v) : ""; if (pp) pr.append(el("em", null, " · " + pp));
      l.append(pr); r.append(l, stepper(v.k)); box.append(r);
    });
    c.append(top, box, done);
  }

  function curGroup() { return S.groups.filter(function (g) { return g.id === S.cat; })[0] || null; }
  function visible() {     // v4: packs are shown inside their single item; items keep the catalog (= display) order
    var q = norm(S.q), items = S.data.items.filter(function (it) { return !S.hidden[it.k]; });
    if (q) return items.filter(function (it) { return variants(it.k).some(function (v) { return norm(v.n + v.s).indexOf(q) >= 0; }); });
    var g = curGroup(); if (!g) return items;
    return items.filter(function (it) { return g.cats.indexOf(it.c) >= 0; });
  }
  // the list with section headers: 「全部」 -> one per group, 酒水 -> 白酒 / 洋酒 / 葡萄酒 / 啤酒 / 其他酒水
  function entries(v) {
    if (S.q) return v;
    var g = curGroup(), out = [], last = null, byCat = {};
    S.groups.forEach(function (x) { x.cats.forEach(function (c) { byCat[c] = x; }); });
    var keyOf = g ? (g.sub ? function (it) { return it.c; } : null) : function (it) { return (byCat[it.c] || {}).id || it.c; };
    if (!keyOf) return v;
    var cnt = {}; v.forEach(function (it) { var h = keyOf(it); cnt[h] = (cnt[h] || 0) + 1; });
    v.forEach(function (it) {
      var h = keyOf(it);
      if (h !== last) { last = h; out.push({hd: g ? S.catName(h) : ((byCat[it.c] || {}).name || S.catName(it.c)), n: cnt[h]}); }
      out.push(it);
    });
    return out;
  }

  // v4 (Kimi 04:10): every category visible, 2 balanced rows; 3 rows only when 2 do not fit (narrow phones). No side scroll.
  function renderChips() {
    var c = $("chips"), all = [{id: "all", short: "全部"}].concat(S.groups);
    var draw = function (rows) {
      c.textContent = ""; var per = Math.ceil(all.length / rows), row = null;
      all.forEach(function (x, i) {
        if (i % per === 0) { row = el("div", "crow"); c.append(row); }
        var b = el("button", S.cat === x.id && !S.q ? "on" : "", x.short);
        b.onclick = function () { S.cat = x.id; S.q = ""; $("q").value = ""; renderChips(); renderList(); window.scrollTo(0, 0); };
        row.append(b);
      });
      return [].some.call(c.children, function (r) { return r.scrollWidth > r.clientWidth + 1; });
    };
    var rows = all.length > 7 ? 2 : 1;
    while (draw(rows) && rows < 4) rows++;
    S.chipRows = rows;
  }

  function renderList() {
    var v = visible(), l = $("list"); l.textContent = "";
    var g = curGroup();
    $("sec-t").textContent = S.q ? "搜索「" + S.q + "」" : (g ? g.name : "全部");
    $("sec-n").textContent = v.length + " 款商品 · 点商品选数量";
    if (!v.length) l.append(el("div", "empty", S.q ? "🔍 没找到「" + S.q + "」，换个关键词试试，或回机器人问客服" : "这个品类暂时没有商品"));
    S.listV = entries(v); S.listN = 0; moreTiles();
  }
  // render in batches (1000+ goods): only PAGE_N tiles at a time, the next batch when the sentinel scrolls into view;
  // every <img> is loading=lazy, so only images near the viewport are fetched
  function moreTiles() {
    var l = $("list"), v = S.listV || [], old = $("more"); if (old) old.remove();
    var frag = document.createDocumentFragment(), end = Math.min(v.length, S.listN + PAGE_N);
    for (var i = S.listN; i < end; i++) {
      if (v[i].hd) { var h = el("div", "gh"); h.append(el("b", null, v[i].hd), el("span", null, v[i].n + " 款")); frag.append(h); }
      else frag.append(tile(v[i]));
    }
    S.listN = end; l.append(frag);
    if (end < v.length) {
      var m = el("button", "more", "加载更多（还有 " + (v.length - end) + " 款）"); m.id = "more"; m.onclick = moreTiles; l.append(m);
      if (window.IntersectionObserver) {
        if (S.io) S.io.disconnect();
        S.io = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) { S.io.disconnect(); moreTiles(); } }, {rootMargin: "600px"});
        S.io.observe(m);
      }
    }
  }

  /* header-glow-v1 fx: live MYR→USD / MYR→CNY, USDT = USD 1:1. No hardcoded rate. Cache 1h.
     Primary open.er-api.com, fallback jsdelivr currency-api. Failure = RM only, never blocks checkout. */
  var FX_LS = "h1h_fx_v1", FX_TTL = 3600 * 1000;
  var FX_SRC = [
    {url: "https://open.er-api.com/v6/latest/MYR", pick: function (j) {
      var r = j && j.result === "success" && j.rates ? j.rates : null;
      return r ? fxRates(r.USD, r.CNY) : null;
    }},
    {url: "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/myr.json", pick: function (j) {
      var m = j && j.myr; return m ? fxRates(m.usd, m.cny) : null;
    }}
  ];
  function fxRates(usd, cny) {
    usd = +usd; cny = +cny;
    return (usd > 0 && cny > 0 && isFinite(usd) && isFinite(cny)) ? {usd: usd, cny: cny} : null;
  }
  function fxCache() {
    try {
      var o = JSON.parse(localStorage.getItem(FX_LS) || "");
      if (o && typeof o.t === "number" && (Date.now() - o.t) < FX_TTL) return fxRates(o.usd, o.cny);
    } catch (e) {}
    return null;
  }
  function fxSave(r) { try { localStorage.setItem(FX_LS, JSON.stringify({t: Date.now(), usd: r.usd, cny: r.cny})); } catch (e) {} }
  function fx2(n) { return (Math.round(n * 100) / 100).toFixed(2); }
  function fxInfo(rm) {
    if (!S.opts.pay || !payLabel(S.pay) || S.pay === "cash" || S.pay === "tng") return null;
    if (S.pay === "usdt") {
      if (!S.fx) return {conv: null, hint: "汇率暂时获取不到，金额由客服确认"};
      return {conv: " ≈ " + fx2(rm * S.fx.usd) + " USDT",
              hint: "按当前汇率 1 USDT ≈ RM " + fx2(1 / S.fx.usd) + " 换算，仅供参考，实际金额以客服确认为准"};
    }
    if (S.pay === "wechat" || S.pay === "alipay") {
      if (!S.fx) return {conv: null, hint: "汇率暂时获取不到，金额由客服确认"};
      return {conv: " ≈ ¥" + fx2(rm * S.fx.cny),
              hint: "按当前汇率 1 CNY ≈ RM " + fx2(1 / S.fx.cny) + " 换算，仅供参考，实际金额以客服确认为准"};
    }
    return null;
  }
  function moneyLine(rm, suffix) {
    var s = "RM " + money(rm) + (suffix || ""), fx = fxInfo(rm);
    if (fx && fx.conv) s += fx.conv;
    return s;
  }
  function fillMoney(el, rm, suffix) {
    if (!el) return;
    var fx = fxInfo(rm);
    el.textContent = "";
    el.append(document.createTextNode("RM " + money(rm) + (suffix || "")));
    if (fx && fx.conv) {
      el.append(document.createElement("br"));
      el.append(document.createTextNode(fx.conv.replace(/^\s≈\s/, "≈ ")));
    }
    el.classList.toggle("fx", !!(fx && fx.conv));
  }
  function renderMoney() {
    var t = totals(), fx = fxInfo(t.sub);
    fillMoney($("tot"), t.sub, t.missing ? "+" : "");
    fillMoney($("sub"), t.sub, t.missing ? "（部分待确认）" : "");
    var h = $("fx-hint");
    if (h) {
      var show = !!(S.opts.pay && !$("pay-box").hidden && fx && fx.hint);
      h.hidden = !show; h.textContent = show ? fx.hint : "";
    }
  }
  function fetchFx() {
    var hit = fxCache();
    if (hit) { S.fx = hit; S.fxFail = false; renderMoney(); return; }
    S.fx = null; S.fxFail = false;
    (function next(i) {
      if (i >= FX_SRC.length) { S.fxFail = true; renderMoney(); return; }
      var spec = FX_SRC[i];
      var ctl = window.AbortController ? new AbortController() : null;
      if (ctl) setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 8000);
      fetch(spec.url, {cache: "no-cache", referrerPolicy: "strict-origin-when-cross-origin", signal: ctl ? ctl.signal : undefined})
        .then(function (r) { if (!r.ok) throw 0; return r.json(); })
        .then(function (j) { var r = spec.pick(j); if (!r) throw 0; S.fx = r; S.fxFail = false; fxSave(r); renderMoney(); })
        .catch(function () { next(i + 1); });
    })(0);
  }

  function totals() {
    var n = 0, kinds = 0, sub = 0, missing = false;
    Object.keys(S.cart).forEach(function (k) { var it = S.byKey[k]; if (!it) return; kinds++; n += S.cart[k]; if (it.p == null) missing = true; else sub += it.p * S.cart[k]; });
    return {n: n, kinds: kinds, sub: sub, missing: missing};
  }

  function renderBar() {
    var t = totals();
    var onCart = S.tab === "cart";
    $("cnt").textContent = "已选 " + t.kinds + " 款，共 " + t.n + " 件";
    renderMoney();
    $("go").textContent = onCart ? "继续选购" : t.kinds ? "去结算（" + t.kinds + "）" : "购物车（0）";
    $("go").classList.toggle("ready", !onCart && t.kinds > 0);
    $("go").classList.toggle("primary", !onCart);
    $("go").classList.toggle("side", onCart);
    $("submit").hidden = !(onCart && t.kinds);
    $("tabn").textContent = t.kinds ? "（" + t.kinds + "）" : "";
  }

  function seg(box, opts, cur, onpick) {
    box.textContent = "";
    opts.forEach(function (o) { var b = el("button", o.v === cur ? "on" : "", o.t); b.onclick = function () { onpick(o.v); }; box.append(b); });
  }

  function hasAddr() { return !!(S.loc || (S.addr && S.addr.trim())); }
  function clearAddrNeed() { $("addr-box").classList.remove("need"); $("addr-need").hidden = true; }

  /* ---------- v3: address (Telegram LocationManager -> browser geolocation -> manual) ---------- */
  function renderAddr() {
    $("addr-box").hidden = !S.opts.location;
    var st = $("loc-st"); st.textContent = "";
    if (S.loc) {
      st.append(document.createTextNode("✅ 已定位" + (S.loc.acc ? "（精度约 " + S.loc.acc + " 米）" : "") + " · "));
      var a = el("a", null, "在地图上查看"); a.href = mapLink(S.loc); a.target = "_blank"; a.rel = "noopener";
      a.onclick = function (e) { if (tg && tg.openLink) { e.preventDefault(); try { tg.openLink(a.href); } catch (x) {} } };
      st.append(a, document.createTextNode("　"));
      var x = el("button", "rm", "清除定位"); x.onclick = function () { S.loc = null; renderAddr(); }; st.append(x);
    } else if (S.locMsg) st.textContent = S.locMsg;
    if (S.locSettings) {
      var b = el("button", "rm", "去开启定位权限");
      b.onclick = function () { try { tg.LocationManager.openSettings(); } catch (e) {} };
      st.append(document.createTextNode(" "), b);
    }
    $("loc").textContent = S.loc ? "📍 重新定位" : "📍 定位我的位置";
    if (document.activeElement !== $("addr")) $("addr").value = S.addr;
    if (hasAddr()) clearAddrNeed();
  }
  function gotLoc(lat, lng, acc) {
    if (typeof lat !== "number" || typeof lng !== "number" || !isFinite(lat) || !isFinite(lng)) return locFail("定位失败，请重试或手动填写地址");
    S.loc = {lat: +lat.toFixed(6), lng: +lng.toFixed(6), acc: acc && isFinite(acc) ? Math.min(Math.round(acc), 99999) : null};
    S.locMsg = ""; S.locSettings = false; haptic("medium"); renderAddr();
    if (S.opts.geocode) reverse(S.loc);
  }
  function locFail(msg, settings) { S.locMsg = msg; S.locSettings = !!settings; renderAddr(); }
  function browserLoc() {
    if (!navigator.geolocation) return locFail("此设备不支持定位，请手动填写地址");
    navigator.geolocation.getCurrentPosition(function (p) { gotLoc(p.coords.latitude, p.coords.longitude, p.coords.accuracy); },
      function (e) { locFail(e && e.code === 1 ? "没有定位权限，请在系统设置里允许 Telegram 定位，或手动填写地址" : "定位失败，请重试或手动填写地址"); },
      {enableHighAccuracy: true, timeout: 12000, maximumAge: 60000});
  }
  function locate() {
    S.locMsg = "定位中…"; S.locSettings = false; renderAddr();
    var LM = tg && tg.LocationManager;
    if (!LM || !ver("8.0")) return browserLoc();
    var go = function () {
      if (!LM.isLocationAvailable) return browserLoc();
      LM.getLocation(function (d) {
        if (d && typeof d.latitude === "number") return gotLoc(d.latitude, d.longitude, d.horizontal_accuracy);
        locFail("没有定位权限，可以手动填写地址", !!(LM.isAccessRequested && !LM.isAccessGranted));
      });
    };
    try { LM.isInited ? go() : LM.init(go); } catch (e) { browserLoc(); }
  }
  /* Optional reverse geocoding (opts.geocode, default OFF). One request per tap, cached per ~10 m, never automatic,
     endpoint switchable via opts.geocode_url without a page update. Failure = coordinates only. */
  function reverse(l) {
    var base = S.opts.geocode_url || "";
    try { if (new URL(base).protocol !== "https:") return; } catch (e) { return; }
    var key = "h1h_geo_" + l.lat.toFixed(4) + "," + l.lng.toFixed(4), hit = null;
    try { hit = sessionStorage.getItem(key); } catch (e) {}
    var use = function (name) { if (name && !S.addr.trim()) { S.addr = one(name).slice(0, ADDR_MAX); save(); } $("osm").hidden = !name; renderAddr(); };
    if (hit) return use(hit);
    if (Date.now() - (reverse.t || 0) < 1100) return;     // ≤ 1 request per second
    reverse.t = Date.now();
    var u = base + (base.indexOf("?") < 0 ? "?" : "&") + "format=jsonv2&zoom=18&addressdetails=0&accept-language=zh-CN,en&lat=" +
            l.lat.toFixed(6) + "&lon=" + l.lng.toFixed(6);
    var ctl = window.AbortController ? new AbortController() : null; if (ctl) setTimeout(function () { ctl.abort(); }, 6000);
    fetch(u, {referrerPolicy: "strict-origin-when-cross-origin", signal: ctl ? ctl.signal : undefined})
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (j) { var n = j && typeof j.display_name === "string" ? j.display_name : ""; if (n) { try { sessionStorage.setItem(key, n); } catch (e) {} } use(n); })
      .catch(function () {});
  }

  /* ---------- phone: v4 typed only (optional) ---------- */
  function renderPh() {
    $("ph-box").hidden = !S.opts.phone;   // v4 (Kimi 04:13): typed only, optional; the Telegram-number button is gone
    if (document.activeElement !== $("ph")) $("ph").value = S.ph;
  }
  // order-text-v2 (Kimi 12-01 05:00 / 05:09): who the customer is, for the 🤴客户 line of the pre-filled 客服 text: Telegram
  // name (first_name + last_name) and, when set, @username, e.g. "Ali Tan @ali_kl". Sources, in order:
  //   1. tg.initDataUnsafe.user -- menu / inline launches only;
  //   2. h1n / h1u that the bot puts in the URL FRAGMENT of THIS user's private 「🛍 下单入口」 keyboard button (a keyboard
  //      launch has no initData). Telegram appends its own params to that fragment with "&"; read via
  //      Telegram.WebView.initParams, else parsed from location.hash. An old bot / old keyboard has no fragment -> skipped.
  //   3. nothing -> "" -> the caller writes 「就是发这条消息的我」.
  // Plain text only (the link is built with encodeURIComponent; a pre-filled draft parses no HTML / Markdown). Control,
  // zero-width (except ZWJ, used inside emoji), bidi-override and blank-looking (Hangul filler, braille blank) characters are
  // removed; the name is capped at 40 code points (never splits a surrogate pair); never the numeric id / a tg:// link.
  var LONE_SURR = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
  var NAME_JUNK = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\u034f\u115f\u1160\u2800\u3164\uffa0]/g;
  function hashUser() {      // {first_name, username} from the keyboard URL fragment, or null
    var p = null;
    try { var ip = window.Telegram && window.Telegram.WebView && window.Telegram.WebView.initParams; if (ip && typeof ip === "object") p = ip; } catch (e) {}
    if (!p || (typeof p.h1n !== "string" && typeof p.h1u !== "string")) {
      p = {};
      try {
        String(location.hash || "").replace(/^#/, "").split(/[&?#]/).forEach(function (kv) {
          var i = kv.indexOf("="), k = i < 0 ? kv : kv.slice(0, i);
          if (i < 0 || (k !== "h1n" && k !== "h1u")) return;
          try { p[k] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, "%20")); } catch (e) {}
        });
      } catch (e) {}
    }
    var n = typeof p.h1n === "string" ? p.h1n.slice(0, 400).replace(LONE_SURR, "$1") : "", u = typeof p.h1u === "string" ? p.h1u : "";
    return n || u ? {first_name: n, username: u} : null;
  }
  function who() {
    var u = tg && tg.initDataUnsafe && tg.initDataUnsafe.user;
    if (!u || typeof u !== "object") u = hashUser();
    if (!u) return "";
    var raw = [u.first_name, u.last_name].filter(function (x) { return typeof x === "string" && x; }).join(" ");
    var nm = Array.from(one(raw).replace(NAME_JUNK, "").trim()).slice(0, 40).join("").trim();
    var at = typeof u.username === "string" && /^[A-Za-z0-9_]{5,32}$/.test(u.username) ? "@" + u.username : "";
    return nm && at ? nm + " " + at : nm || at;
  }

  function renderPay() {
    $("pay-box").hidden = !S.opts.pay;
    seg($("pay"), PAY.map(function (p) { return {v: p[0], t: p[1]}; }), S.pay, function (v) { S.pay = v; $("pay-box").classList.remove("need"); save(); renderPay(); });
    renderMoney();
  }

  function renderCart() {
    var keys = Object.keys(S.cart).filter(function (k) { return S.byKey[k]; }), L = $("lines"); L.textContent = "";
    $("empty").hidden = !!keys.length; $("checkout").hidden = !keys.length;
    keys.forEach(function (k) {
      var it = S.byKey[k], r = row(it), rm = el("button", "rm", "移除");
      rm.onclick = function () { setQty(k, 0); };
      var line = el("div", "sp", it.p == null ? "价格待确认" : "小计 RM " + money(it.p * S.cart[k]));
      line.append(document.createTextNode("　")); line.append(rm);
      r.querySelector(".info").append(line); L.append(r);
    });
    renderMoney();
    seg($("city"), S.data.cities.map(function (c) { return {v: c.id, t: c.name}; }), S.city, function (v) { S.city = v; save(); renderCart(); });
    // Kimi 21:03: only 客服阿霞 left -> no choice shown, the order simply goes to her (index 0)
    var oneCs = S.data.cs.length === 1;
    $("cs").parentNode.style.display = oneCs ? "none" : "";
    if (oneCs) S.cs = 0;
    else seg($("cs"), S.data.cs.map(function (c, i) { return {v: i, t: c.icon + " 客服" + c.name}; }), S.cs, function (v) { S.cs = v; save(); renderCart(); });
    $("note").value = S.note; $("notec").textContent = S.note.length;
    renderAddr(); renderPh(); renderPay();
  }

  function showTab(t) {
    closeSheet();
    S.tab = t; $("v-shop").hidden = t !== "shop"; $("v-cart").hidden = t !== "cart";
    document.querySelectorAll(".tabs button").forEach(function (b) { b.classList.toggle("on", b.dataset.tab === t); });
    if (t === "cart") renderCart(); else renderList();
    renderBar(); window.scrollTo(0, 0);
    try { if (tg) { t === "cart" ? tg.BackButton.show() : tg.BackButton.hide(); } } catch (e) {}
  }

  function err(t) { var e = $("err"); e.textContent = t; e.hidden = !t; if (t) e.scrollIntoView({block: "center"}); }

  function lines() { return Object.keys(S.cart).filter(function (k) { return S.byKey[k]; }); }
  function payload(jump) {
    var d = {v: 2, items: lines().map(function (k) { return [k, S.cart[k], S.byKey[k].p]; }), cs: S.cs, city: S.city,
             note: S.note.trim(), pc: S.pc, j: !!jump};
    if (Number.isInteger(S.data.cr)) { d.cr = S.data.cr; d.cu = csUser(S.cs); }     // miniapp-cs-follow-v1
    if (S.opts.location && (S.loc || S.addr.trim())) d.addr = {t: S.addr.trim(), lat: S.loc ? S.loc.lat : null, lng: S.loc ? S.loc.lng : null, acc: S.loc ? S.loc.acc : null};
    if (S.opts.phone && S.ph.trim()) d.ph = S.ph.trim();
    if (S.opts.pay && S.pay) d.pay = S.pay;
    return JSON.stringify(d);
  }
  // order-text-v2 (Kimi 12-01 04:56): the text pre-filled into the 客服 chat (the customer presses 发送 themselves), in the
  // layout Kimi wrote. City / 客服 / items / total / address / phone / customer / payment stay dynamic. No order-number note
  // and no 运费 line any more; money() never adds thousands separators; no 收款 account, no stock, plain Unicode emoji only.
  function summary() {
    var cs = S.data.cs[S.cs] || {}, city = (S.data.cities.filter(function (c) { return c.id === S.city; })[0] || {}).name || S.city, t = totals();
    var head = ["Telegram ✈️ 商城订单", "", "🌇" + city + " · 💁‍♀️客服：" + (cs.name || ""), "", "   🛍️商品信息"];
    var items = lines().map(function (k, i) { var it = S.byKey[k]; return "    " + (i + 1) + ". " + it.n + " × " + S.cart[k] + it.u + (it.p == null ? "（价格待确认）" : " ≈ RM " + money(it.p * S.cart[k])); });
    var all = t.missing && !t.sub ? "价格待确认" : "RM " + money(t.sub) + (t.missing ? "（另有商品价格待确认）" : "");
    var tail = ["", "💰金额合计：" + all, ""];        // the total always counts EVERY item, even when lines are left out below
    if (S.opts.location) {       // typed address first, the map link on its own line (Telegram makes it tappable); neither -> 未填
      var ad = S.addr.trim(), ml = S.loc ? mapLink(S.loc) : "";
      tail.push("地址：" + (ad || ml || "未填"));
      if (ad && ml) tail.push(ml);
      tail.push("");
    }
    tail.push("☎️电话：" + (S.opts.phone && S.ph.trim() ? S.ph.trim() : "未填"));
    tail.push("🤴客户：" + (who() || "就是发这条消息的我"));
    if (S.opts.pay && S.pay) tail.push("🤳付款：货到付款 · " + payLabel(S.pay));
    if (S.note.trim()) tail.push("📝备注：" + S.note.trim());
    // too long for the pre-filled draft: drop item LINES from the end first (address / phone / customer / payment are what the
    // 客服 needs most, and a menu launch has no sendData copy), then -- only for an absurdly long address / note -- hard-cut.
    function build(n) {
      var it = items.slice(0, n);
      if (n < items.length) it.push("    …另有 " + (items.length - n) + " 项商品（文字过长已省略）");
      return head.concat(it, tail).join("\n");
    }
    var n = items.length, s = build(n);
    while (s.length > PREFILL_MAX && n > 1) s = build(--n);
    if (s.length <= PREFILL_MAX) return s;
    var c = s.slice(0, PREFILL_MAX - 1); if (/[\uD800-\uDBFF]$/.test(c)) c = c.slice(0, -1);   // never split an emoji / surrogate pair
    return c + "…";
  }

  function submit() {
    err("");
    if (!lines().length) return err("购物车是空的");
    if (S.data.cs.length === 1) S.cs = 0;                 // single 客服 (阿霞): never ask
    if (S.cs == null) return err("请选择为你服务的客服");
    if (/[\r\n]/.test(S.note) || S.note.length > S.data.limits.note) return err("备注需单行、最多 " + S.data.limits.note + " 字");
    if (S.opts.location && S.addr.length > ADDR_MAX) return err("地址最多 " + ADDR_MAX + " 字");
    if (S.opts.pay && !payLabel(S.pay)) {     // required: highlight the section instead of a silently disabled button
      $("pay-box").classList.add("need"); $("pay-box").scrollIntoView({block: "center"}); haptic("medium");
      return toast("请选择付款方式（货到付款）");
    }
    // header-glow-v1: address is marked required, but only reminded once; a second tap still submits (payload unchanged).
    if (S.opts.location && !hasAddr() && !S.addrWarned) {
      S.addrWarned = true;
      $("addr-box").classList.add("need");
      $("addr-need").hidden = false;
      $("addr-box").scrollIntoView({block: "center"});
      haptic("medium");
      return;
    }
    if (S.opts.phone && S.ph.trim() && !(PHONE_RX.test(S.ph.trim()) && S.ph.replace(/\D/g, "").length >= 6)) return err("电话号码格式不对（只填数字，可带 + 和区号）");
    var user = csUser(S.cs), jump = !!(S.opts.jump && user && ver("7.0") && tg && typeof tg.openTelegramLink === "function");
    var p = payload(jump);
    if (new TextEncoder().encode(p).length > MAX_BYTES) return err("商品太多，请分开下单");
    var menuMode = !!(tg && !KB_LAUNCH);   // menu / inline launch: sendData is unavailable -> straight to the 客服 chat, pre-filled
    if (menuMode && !jump) return err("请从机器人底部键盘「" + ENTRY + "」打开后再提交");
    if (!tg || (!menuMode && typeof tg.sendData !== "function")) return err("请在 Telegram 里从机器人底部键盘「" + ENTRY + "」打开后再提交");
    haptic("medium");
    // v3 one tap: open the chosen 客服's chat with the order pre-filled (Bot API 7.0+: the Mini App stays open), then hand
    // the order to the bot (sendData closes the Mini App). If the jump is not supported the bot's reply carries the same link.
    if (jump) { try { tg.openTelegramLink("https://t.me/" + user + "?text=" + encodeURIComponent(summary())); } catch (e) {} }
    if (menuMode) return toast("已打开客服对话，点「发送」即可；要在机器人里留订单号，请用底部键盘「" + ENTRY + "」");
    try { tg.sendData(p); }
    catch (e) { err("请从机器人底部键盘「" + ENTRY + "」打开后再提交（菜单/链接打开的页面无法提交给机器人）"); }
  }

  function boot(data) {
    S.data = data; S.opts = data.opts && typeof data.opts === "object" ? data.opts : {};
    data.items.forEach(function (it) { S.byKey[it.k] = it; });
    setupView(data);
    if (S.cat !== "all" && !curGroup()) S.cat = "all";
    load(); renderChips(); renderList(); renderBar();
    if (tg && !KB_LAUNCH) $("mode").hidden = false;   // opened from the menu button: say what 提交 will do
    var u = (data.updated_at || "").replace("T", " ").slice(5, 16);
    $("upd").textContent = (u ? "🕒 价格更新：" + u + "（UTC+8）· " : "") + "下单时按最新价格计算，以客服确认为准";
    $("q").oninput = function (e) { S.q = e.target.value.trim().slice(0, 20); renderChips(); renderList(); };
    $("note").oninput = function (e) { S.note = e.target.value.replace(/[\r\n]/g, " ").slice(0, S.data.limits.note); $("notec").textContent = S.note.length; save(); };
    $("addr").oninput = function (e) { S.addr = one(e.target.value).slice(0, ADDR_MAX); if (hasAddr()) clearAddrNeed(); save(); };
    $("ph").oninput = function (e) { S.ph = e.target.value.slice(0, 23); save(); };
    $("loc").onclick = locate;
    $("go").onclick = function () { showTab(S.tab === "cart" ? "shop" : "cart"); };
    document.querySelectorAll(".tabs button").forEach(function (b) { b.onclick = function () { showTab(b.dataset.tab); }; });
    $("submit").onclick = submit; $("sheet-bg").onclick = closeSheet;
    $("clear").onclick = function () { S.cart = {}; save(); renderCart(); renderBar(); };
    if (tg) { try { tg.BackButton.onClick(function () { if (S.sheetKey) closeSheet(); else showTab("shop"); }); } catch (e) {} }
    var rw = 0; window.addEventListener("resize", function () { if (innerWidth !== rw) { rw = innerWidth; renderChips(); } });
    S.render = function () { save(); renderBar(); if (S.tab === "cart") renderCart(); else renderList(); };
    S.gotLoc = gotLoc; S.openSheet = openSheet; S.summary = summary; S.payload = payload; S.submit = submit; S.hasAddr = hasAddr;
    S.fxInfo = fxInfo; S.fetchFx = fetchFx; S.fxCache = fxCache;
    fetchFx();
    S.refreshContacts = refreshContacts;    // miniapp-cs-follow-v1
    setInterval(refreshContacts, 60000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) refreshContacts(); });
    if (tg) { try { tg.onEvent("activated", refreshContacts); } catch (e) {} }
    window.__shop = S;   // for the offline demo / screenshots
  }

  if (tg) { try { tg.ready(); tg.expand(); } catch (e) {} }
  var src = (document.querySelector("meta[name=catalog]") || {}).content || "catalog.json";
  var osrc = (document.querySelector("meta[name=overrides]") || {}).content || "overrides.json";
  var bust = function (u, n) { return u + (u.indexOf("?") < 0 ? "?t=" : "&t=") + Math.floor(Date.now() / n); };
  // shop-admin-v1: overrides.json is optional (missing / broken = no overrides); fetched every minute-bucket, no-cache
  var ovp = fetch(bust(osrc, 60000), {cache: "no-cache"}).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  // miniapp-cs-follow-v1: contacts.json is optional too (missing / broken = catalog.json "cs"), same minute bucket
  var csrc = (document.querySelector("meta[name=contacts]") || {}).content || "contacts.json";
  function getContacts() { return fetch(bust(csrc, 60000), {cache: "no-cache"}).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  var ctp = getContacts();
  // an already-open page follows a newly published 客服 list (Telegram keeps Mini Apps alive in the background)
  function refreshContacts() {
    if (!S.data) return Promise.resolve(false);
    return getContacts().then(function (ct) {
      var t = {};
      if (!S.data || !applyContacts(t, ct) || t.cr === S.data.cr) return false;
      var old = (csUser(S.cs) || "").toLowerCase(), k = -1;
      S.data.cs = t.cs; S.data.cr = t.cr;
      t.cs.forEach(function (c, i) { if (old && c.user.toLowerCase() === old) k = i; });
      S.cs = t.cs.length === 1 ? 0 : (k >= 0 ? k : null);          // one 客服: always selected (no chooser is shown)
      if (S.cs === null && old) toast("客服有变动，请重新选择为你服务的客服");
      try { if (S.render) S.render(); } catch (e) {}
      return true;
    }).catch(function () { return false; });
  }
  fetch(bust(src, 300000), {cache: "no-cache"})
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (d) { if (!d || d.v !== 1 || !Array.isArray(d.items)) throw new Error("bad");
      return Promise.all([ovp, ctp]).then(function (r) { try { applyOverrides(d, r[0]); } catch (e) {} try { applyContacts(d, r[1]); } catch (e) {} boot(d); }); })
    .catch(function () { err("商品目录加载失败，请稍后重试，或回到机器人点「👩‍💼 客服」直接下单。"); });
})();
