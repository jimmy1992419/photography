/* =========================================================
   攝影集網站 前台
   資料來源：data/site.json（由後台 admin/ 編輯）
   ========================================================= */
(function () {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const ICONS = {
    instagram: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.4" cy="6.6" r="1" fill="currentColor" stroke="none"/></svg>',
    threads: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M16.6 11.2c-.4-2.6-2.1-3.9-4.5-3.9-2 0-3.4 1-4 2.4"/><path d="M16.6 11.2c2.3.9 3.3 2.6 3 4.5-.5 3-3.4 5.3-7.6 5.3C7 21 4 17.6 4 12S7 3 12 3c3.6 0 6.2 1.8 7.3 5"/><path d="M16.6 11.2c-3.6-.7-7.7-.3-7.5 2.6.2 2.4 4.5 2.9 6.3.5.7-.9 1.1-1.9 1.2-3.1z"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 7 8.5-7"/></svg>',
    top: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg>'
  };

  let DATA = null;
  let SAMPLES = []; // 範例圖：只用來撐首頁三張照片的版面
  let lbList = [];
  let lbIndex = 0;

  /* ---------- 工具 ---------- */
  function igInfo(url) {
    const share = String(url || '').match(/instagram\.com\/share\/(?:(p|reel|reels)\/)?([A-Za-z0-9_-]+)/i);
    if (share) { // 分享短連結：會自動跳轉到原貼文，原樣保留（去掉追蹤參數）
      const u = `https://www.instagram.com/share/${share[1] ? share[1] + '/' : ''}${share[2]}/`;
      return { kind: 'share', code: share[2], url: u, embed: null };
    }
    const m = String(url || '').match(/instagram\.com\/(?:[^/]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
    if (!m) return null;
    const kind = m[1].toLowerCase() === 'reels' ? 'reel' : m[1].toLowerCase();
    return { kind, code: m[2], url: `https://www.instagram.com/${kind}/${m[2]}/`, embed: `https://www.instagram.com/${kind}/${m[2]}/embed/` };
  }
  // Threads 貼文連結：threads.com／threads.net 的 /@帳號/post/代碼 或 /t/代碼
  function threadsInfo(url) {
    const s = String(url || '');
    let m = s.match(/threads\.(?:net|com)\/(@[A-Za-z0-9._]+)\/post\/([A-Za-z0-9_-]+)/i);
    if (m) return { platform: 'threads', url: `https://www.threads.com/${m[1]}/post/${m[2]}` };
    m = s.match(/threads\.(?:net|com)\/t\/([A-Za-z0-9_-]+)/i);
    if (m) return { platform: 'threads', url: `https://www.threads.com/t/${m[1]}` };
    m = s.match(/threads\.(?:net|com)\/share\/([A-Za-z0-9_-]+)/i); // 分享選單的短連結，會自動跳轉到原貼文
    if (m) return { platform: 'threads', url: `https://www.threads.com/share/${m[1]}` };
    return null;
  }
  // 貼文連結（IG 或 Threads）
  function postInfo(url) {
    const ig = igInfo(url);
    return ig ? Object.assign({ platform: 'instagram' }, ig) : threadsInfo(url);
  }
  const ratioOf = p => {
    if (p.w && p.h) return p.w / p.h;
    return 1;
  };
  // 照片路徑：一般照片用 src；從 IG 匯入的舊資料用 cover
  const imgOf = p => p.src || p.cover || '';
  const catName = id => (DATA.categories.find(c => c.id === id) || {}).name || '';
  const photosOf = id => DATA.photos.filter(p => p.category === id);

  /* ---------- 建立照片格 ---------- */
  function tile(p, onClick) {
    const btn = document.createElement('button');
    btn.className = 'g-item';
    btn.style.setProperty('--r', ratioOf(p).toFixed(4));
    btn.setAttribute('aria-label', `放大檢視：${p.title || catName(p.category)}`);

    {
      const img = new Image();
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = p.title || p.caption || catName(p.category);
      img.onload = () => img.classList.add('is-loaded');
      img.src = imgOf(p);
      if (img.complete) img.classList.add('is-loaded');
      btn.appendChild(img);
    }
    if (p.title || p.caption) btn.insertAdjacentHTML('beforeend', `<span class="g-cap">${esc(p.title || p.caption)}</span>`);
    btn.addEventListener('click', onClick);
    return btn;
  }

  /* ---------- 渲染 ---------- */
  function renderSite() {
    const s = DATA.site || {};
    // 分頁標題：後台有填「分享標題」就用它，否則用「網站名稱 │ 副標語」
    document.title = s.shareTitle || [s.title || 'Photography', s.subtitle].filter(Boolean).join(' │ ');
    document.querySelectorAll('[data-bind]').forEach(el => { el.textContent = s[el.dataset.bind] || ''; });
    $('[data-bind="heroLabel"]').textContent = heroLabelText(s);

    // 主視覺精選
    const strip = $('#heroStrip');
    // 首頁三張照片：先用「首頁精選」，不足用其他作品補，再不足暫用範例圖撐版面
    const picks = DATA.photos.filter(p => p.featured);
    DATA.photos.forEach(p => { if (picks.length < 3 && !picks.includes(p)) picks.push(p); });
    [...SAMPLES].sort((a, b) => !!b.featured - !!a.featured).forEach(p => { if (picks.length < 3) picks.push(p); });
    strip.classList.add('n' + picks.length);
    if (!picks.length) { strip.hidden = true; $('.hero__grid').classList.add('no-photos'); }
    // 點首頁照片：放大檢視，左右切換這三張
    picks.forEach(p => strip.appendChild(tile(p, () => openLightbox(p, picks, '首頁精選'))));

    // 自我介紹、大頭照、重點數字
    $('#heroIntro').innerHTML = String(s.heroIntro || '').split(/\n{2,}/).filter(Boolean)
      .map(t => `<p>${esc(t).replace(/\n/g, '<br>')}</p>`).join('');
    if (s.avatar) { const a = $('#heroAvatar'); a.src = s.avatar; a.hidden = false; }
    $('#heroFacts').innerHTML = (s.facts || []).filter(f => f && (f.value || f.label))
      .map(f => `<div><dt>${esc(f.value)}</dt><dd>${esc(f.label)}</dd></div>`).join('');

    // 關於
    $('#aboutBody').innerHTML = String(s.about || '').split(/\n{2,}/).filter(Boolean)
      .map(t => `<p>${esc(t).replace(/\n/g, '<br>')}</p>`).join('');
    if (s.aboutImage) {
      const f = $('#aboutImg'), im = f.querySelector('img');
      // 依照片原本比例顯示：橫式照片放寬欄位，不裁切
      im.onload = () => $('.about').classList.toggle('about--landscape', im.naturalWidth > im.naturalHeight * 1.05);
      im.src = s.aboutImage;
      f.hidden = false;
    }

    // 聯絡卡片
    const cards = [];
    if (s.instagram) cards.push(['instagram', 'INSTAGRAM', handle(s.instagram), s.instagram]);
    if (s.threads) cards.push(['threads', 'THREADS', handle(s.threads), s.threads]);
    if (s.email) cards.push(['mail', 'EMAIL', s.email, 'mailto:' + s.email]);
    $('#contactCards').innerHTML = cards.map(([ic, lb, txt, href]) =>
      `<a class="c-card" href="${esc(href)}" target="_blank" rel="noopener">${ICONS[ic]}<span><small>${lb}</small>${esc(txt)}</span></a>`).join('');

    // 固定社群按鈕
    const fs = [];
    if (s.instagram) fs.push(`<a class="fs-btn" href="${esc(s.instagram)}" target="_blank" rel="noopener" aria-label="Instagram">${ICONS.instagram}</a>`);
    if (s.threads) fs.push(`<a class="fs-btn" href="${esc(s.threads)}" target="_blank" rel="noopener" aria-label="Threads">${ICONS.threads}</a>`);
    fs.push(`<a class="fs-btn fs-top" id="toTop" href="#home" aria-label="回到頂端">${ICONS.top}</a>`);
    $('#floatSocial').innerHTML = fs.join('');

    $('#year').textContent = new Date().getFullYear();
    renderWorks();
  }

  // 主標上方小字：「地區・風格分類」，分類自動依作品區同步（只列出有作品的分類，順序同後台）
  function heroLabelText(s) {
    if (s.heroLabelAuto === false) return s.heroLabel || '';
    const loc = s.heroLocation != null ? s.heroLocation : String(s.heroLabel || '').split('・')[0];
    const cats = DATA.categories.filter(c => photosOf(c.id).length).map(c => c.name);
    return [loc, cats.join('／')].filter(Boolean).join('・');
  }

  function handle(url) {
    const m = String(url).match(/(?:instagram\.com|threads\.(?:net|com))\/(@?[^/?#]+)/i);
    return m ? '@' + m[1].replace(/^@/, '') : url;
  }

  /* ---------- 作品：依分類由上往下排列 ---------- */
  function renderWorks() {
    const cats = DATA.categories.filter(c => photosOf(c.id).length);
    // 分類快速跳轉（只是錨點，不會篩選）
    $('#catJump').innerHTML = cats.length > 1
      ? cats.map(c => `<a href="#cat-${esc(c.id)}" data-cat="${esc(c.id)}">${esc(c.name)}</a>`).join('')
      : '';
    const wrap = $('#catSections');
    wrap.innerHTML = '';
    if (!cats.length) {
      // 還沒有任何作品：整個作品區與選單的「作品」先隱藏
      $('#works').hidden = true;
      document.querySelectorAll('a[href="#works"]').forEach(a => a.hidden = true);
      return;
    }
    cats.forEach((c, i) => {
      const list = photosOf(c.id);
      const sec = document.createElement('section');
      sec.className = 'cat-block';
      sec.id = 'cat-' + c.id;
      sec.innerHTML = `
        <header class="cat-block__head">
          <span class="cat-block__no">${String(i + 1).padStart(2, '0')}</span>
          <h3>${esc(c.name)}</h3>
          ${c.description ? `<p class="muted">${esc(c.description)}</p>` : ''}
          <span class="cat-block__count">${list.length} 件作品</span>
        </header>
        <div class="gallery"></div>`;
      const g = sec.querySelector('.gallery');
      list.forEach(p => g.appendChild(tile(p, () => openLightbox(p))));
      const more = document.createElement('div');
      more.className = 'cat-more';
      more.innerHTML = '<button type="button" class="btn"></button>';
      more.firstChild.addEventListener('click', () => toggleSection(sec));
      sec.appendChild(more);
      wrap.appendChild(sec);
    });
    requestAnimationFrame(relayoutAll);
    watchActiveCat();
  }

  // 捲動時，把目前看到的分類按鈕標成黑底
  let catObserver;
  function watchActiveCat() {
    if (catObserver) catObserver.disconnect();
    const links = [...document.querySelectorAll('#catJump a')];
    if (!links.length) return;
    const visible = new Map();
    catObserver = new IntersectionObserver(entries => {
      entries.forEach(en => visible.set(en.target.id, en.isIntersecting));
      const cur = [...document.querySelectorAll('.cat-block')].find(s => visible.get(s.id));
      links.forEach(a => a.classList.toggle('is-active', !!cur && a.getAttribute('href') === '#' + cur.id));
      // 手機上按鈕列可左右滑：讓目前分類的按鈕保持在可見範圍
      const bar = $('#catJump'), on = bar.querySelector('.is-active');
      if (on && bar.scrollWidth > bar.clientWidth) bar.scrollTo({ left: on.offsetLeft - 16, behavior: 'smooth' });
    }, { rootMargin: '-35% 0px -55% 0px' });
    document.querySelectorAll('.cat-block').forEach(s => catObserver.observe(s));
  }

  /* ---------- 作品牆排版：先決定排數，再把照片平均分到每一排 ----------
     每一排都撐滿整列、照片維持原比例；不會留下孤單的最後一排。 */
  const MAX_ROWS = 2;        // 每個分類預設只顯示兩排，其餘按「展開」
  const MAX_ROW_SCALE = 1.8; // 單排最高不超過一般列高的倍數（例如分類只有一張直式照片）
  let MAX_CROP = 0.05;        // 為了讓每排等高，每張照片最多裁掉的比例（上下或左右），由後台設定
  // 找出最佳分排：每排撐滿寬度 W 時的高度盡量接近目標 H；太高的排（例如單張直式）重罰
  function bestRows(rs, W, H, gap) {
    const n = rs.length, pre = [0];
    rs.forEach(r => pre.push(pre[pre.length - 1] + r));
    const cost = (i, j) => {
      const h = (W - gap * (j - i - 1)) / (pre[j] - pre[i]);   // 不裁切時的高度
      const hEff = Math.min(h / (1 - MAX_CROP), Math.max(h * (1 - MAX_CROP), H)); // 允許少量裁切後的高度
      let c = Math.log(hEff / H) ** 2 * 40 + Math.log(h / hEff) ** 2; // 先求等高，再求少裁
      if (h > H * (W <= 600 ? 2.8 : MAX_ROW_SCALE)) c += 10;
      return c;
    };
    const dp = [0], from = [0];
    for (let j = 1; j <= n; j++) {
      dp[j] = Infinity;
      for (let i = Math.max(0, j - 12); i < j; i++) { // 一排最多 12 張
        const c = dp[i] + cost(i, j);
        if (c < dp[j]) { dp[j] = c; from[j] = i; }
      }
    }
    const rows = [];
    for (let j = n; j > 0; j = from[j]) rows.unshift([from[j], j]);
    rows.cost = dp[n];
    return rows;
  }
  // 全站共用一個列高：在基準列高的 75%～130% 之間，挑出讓「所有分類」每排都最接近等高的高度
  let GLOBAL_H = null;
  function galleryInfo(g) {
    if (!g._items) g._items = [...g.children];
    const cs = getComputedStyle(g);
    return {
      items: g._items,
      rs: g._items.map(it => parseFloat(it.style.getPropertyValue('--r')) || 1),
      W: g.clientWidth, gap: parseFloat(cs.rowGap) || 0,
      Hbase: parseFloat(cs.getPropertyValue('--row-h')) || 300
    };
  }
  function chooseGlobalH(infos) {
    if (!infos.length) return 300;
    const Hbase = infos[0].Hbase;
    let best = null;
    for (let f = 0.75; f <= 1.3001; f += 0.025) {
      const H = Hbase * f;
      const score = infos.reduce((s, x) => s + bestRows(x.rs, x.W, H, x.gap).cost, 0) + Math.log(f) ** 2 * 0.5 * infos.length;
      if (!best || score < best.score) best = { H, score };
    }
    return best.H;
  }
  function layoutGallery(g, H) {
    const { items, rs, W, gap } = galleryInfo(g);
    const plan = bestRows(rs, W, H, gap);
    g.innerHTML = '';
    return plan.map(([i, j]) => {
      const row = document.createElement('div');
      row.className = 'g-row';
      const sumR = rs.slice(i, j).reduce((a, b) => a + b, 0);
      const maxW = sumR * H * (W <= 600 ? 2.8 : MAX_ROW_SCALE) + gap * (j - i - 1); // 手機上允許單張照片撐滿螢幕寬
      const fullH = (W - gap * (j - i - 1)) / sumR; // 不裁切、剛好撐滿時的高度
      if (maxW < W) {
        row.classList.add('is-capped');
        row.style.maxWidth = maxW + 'px'; // 撐滿會太大時（例如分類只有一張），維持合理大小、不裁切
        row.style.height = (sumR ? (maxW - gap * (j - i - 1)) / sumR : H) + 'px';
      } else {
        // 統一列高：每張照片最多裁掉 MAX_CROP，讓每一排都是同樣高度 H
        row.style.height = (plan.length === 1 && j - i === 1 ? fullH // 整個分類只有一張：不必對齊別張，完整顯示不裁切
          : Math.min(fullH / (1 - MAX_CROP), Math.max(fullH * (1 - MAX_CROP), H))) + 'px';
      }
      items.slice(i, j).forEach(it => row.appendChild(it));
      g.appendChild(row);
      return { row, count: j - i };
    });
  }
  function relayoutAll() {
    // 裁切上限由後台「作品牆排版」設定（%），預設 5%：數字越小越不裁切，越大每排高度越一致
    const pct = parseFloat((DATA && DATA.site && DATA.site.galleryCrop) ?? '');
    MAX_CROP = Math.min(0.3, Math.max(0, isNaN(pct) ? 0.05 : pct / 100));
    const secs = [...document.querySelectorAll('.cat-block')];
    GLOBAL_H = chooseGlobalH(secs.map(s => galleryInfo(s.querySelector('.gallery'))));
    secs.forEach(applyCollapse);
  }
  function applyCollapse(sec) {
    const g = sec.querySelector('.gallery');
    const btn = sec.querySelector('.cat-more button');
    if (GLOBAL_H == null) GLOBAL_H = chooseGlobalH([galleryInfo(g)]);
    const rows = layoutGallery(g, GLOBAL_H);
    if (rows.length <= MAX_ROWS) { btn.parentNode.hidden = true; return; }
    btn.parentNode.hidden = false;
    const expanded = sec.dataset.expanded === '1';
    let n = 0;
    rows.forEach((r, i) => { const hide = !expanded && i >= MAX_ROWS; r.row.hidden = hide; if (hide) n += r.count; });
    btn.textContent = expanded ? '收合' : `展開更多（還有 ${n} 件）`;
  }

  function toggleSection(sec) {
    const expanding = sec.dataset.expanded !== '1';
    sec.dataset.expanded = expanding ? '1' : '';
    applyCollapse(sec);
    if (!expanding) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  let rzTimer, lastW = window.innerWidth;
  window.addEventListener('resize', () => {
    if (window.innerWidth === lastW) return; // 手機捲動時網址列伸縮不重算
    lastW = window.innerWidth;
    clearTimeout(rzTimer);
    rzTimer = setTimeout(relayoutAll, 200);
  });

  /* ---------- 燈箱：只在同一分類內切換 ---------- */
  const lb = $('#lightbox');
  let lbLabel = null; // 有值時顯示這個名稱（例如首頁精選），否則顯示分類名
  function openLightbox(p, list, label) {
    lbList = list || photosOf(p.category);
    lbLabel = label || null;
    lbIndex = Math.max(0, lbList.indexOf(p));
    lb.hidden = false;
    document.body.style.overflow = 'hidden';
    showLb();
    if (!matchMedia('(hover: none)').matches) $('#lbClose').focus(); // 觸控裝置不自動聚焦，避免出現焦點框
  }
  function closeLightbox() {
    lb.hidden = true;
    $('#lbStage').innerHTML = '';
    document.body.style.overflow = '';
  }
  function showLb() {
    const p = lbList[lbIndex];
    const stage = $('#lbStage');
    const post = postInfo(p.url);
    stage.innerHTML = `<img src="${esc(imgOf(p))}" alt="${esc(p.title || p.caption || '')}" draggable="false">`;
    resetZoom();
    $('#lbCount').textContent = `${lbLabel || catName(p.category)}　${lbIndex + 1} / ${lbList.length}`;
    const parts = [];
    if (p.title) parts.push(`<strong>${esc(p.title)}</strong>`);
    if (p.caption) parts.push(esc(p.caption));
    const link = !post ? '' : post.platform === 'threads'
      ? `<a class="lb__ig" href="${post.url}" target="_blank" rel="noopener">${ICONS.threads}在 Threads 查看</a>`
      : `<a class="lb__ig" href="${post.url}" target="_blank" rel="noopener">${ICONS.instagram}在 Instagram 查看</a>`;
    // 電腦版：連結接在標題後面；手機版：標題在上方，連結在底部左右按鈕中間（另一份）
    const cap = $('#lbCaption');
    cap.innerHTML = parts.join(' ') + (link ? ' ' + link.replace('class="lb__ig"', 'class="lb__ig lb__ig--inline"') : '');
    cap.classList.toggle('has-text', parts.length > 0);
    $('#lbLinkBar').innerHTML = link;
    $('#lbPrev').disabled = lbList.length < 2;
    $('#lbNext').disabled = lbList.length < 2;
    // 預載下一張
    const n = lbList[(lbIndex + 1) % lbList.length];
    if (n) new Image().src = imgOf(n);
  }
  const step = d => { if (lbList.length < 2) return; lbIndex = (lbIndex + d + lbList.length) % lbList.length; showLb(); };

  $('#lbPrev').addEventListener('click', () => step(-1));
  $('#lbNext').addEventListener('click', () => step(1));
  $('#lbClose').addEventListener('click', closeLightbox);
  lb.addEventListener('click', e => { if (e.target === lb || e.target.id === 'lbStage') closeLightbox(); });
  document.addEventListener('keydown', e => {
    if (lb.hidden) return;
    if (e.key === 'Escape') closeLightbox();
    if (e.key === '+' || e.key === '=') zoomBy(1.4);
    if (e.key === '-' || e.key === '_') zoomBy(1 / 1.4);
    if (e.key === '0') resetZoom();
    if (zoom.s > 1 && e.key.startsWith('Arrow')) return; // 放大時方向鍵不換張
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });
  // 觸控手勢：左右滑換照片；往下滑關閉（照片跟著手指移動、背景漸淡）
  let tx = 0, ty = 0, swipe = null;
  const CLOSE_DIST = 110;
  lb.addEventListener('touchstart', e => {
    tx = e.touches[0].clientX; ty = e.touches[0].clientY;
    swipe = e.touches.length === 1 && zoom.s <= 1 ? { dir: null } : null;
  }, { passive: true });
  lb.addEventListener('touchmove', e => {
    if (!swipe || e.touches.length !== 1 || zoom.s > 1 || zoom.pinched) { swipe = null; return; }
    const dx = e.touches[0].clientX - tx, dy = e.touches[0].clientY - ty;
    if (!swipe.dir && Math.abs(dx) + Math.abs(dy) > 10) swipe.dir = Math.abs(dy) > Math.abs(dx) && dy > 0 ? 'down' : 'side';
    if (swipe.dir !== 'down') return;
    const d = Math.max(0, dy), img = lbImg();
    if (img) { img.style.transition = 'none'; img.style.transform = `translate(${dx * 0.3}px, ${d}px) scale(${Math.max(0.8, 1 - d / 1500)})`; }
    lb.style.transition = 'none';
    lb.style.backgroundColor = `rgba(255,255,255,${Math.max(0.35, 1 - d / 450)})`;
    lb.classList.add('is-dragging');
  }, { passive: true });
  function endDownSwipe(dy) {
    const img = lbImg();
    lb.classList.remove('is-dragging');
    if (dy > CLOSE_DIST) {
      // 往下滑出畫面後關閉
      lb.style.transition = 'background-color .2s';
      lb.style.backgroundColor = 'rgba(255,255,255,0)';
      if (img) { img.style.transition = 'transform .2s ease, opacity .2s'; img.style.transform = `translateY(${window.innerHeight * 0.6}px) scale(.85)`; img.style.opacity = '0'; }
      setTimeout(() => { closeLightbox(); lb.style.backgroundColor = ''; lb.style.transition = ''; }, 200);
    } else {
      // 距離不夠：彈回原位
      lb.style.transition = 'background-color .2s';
      lb.style.backgroundColor = '';
      applyZoom(true);
    }
  }
  lb.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
    if (swipe && swipe.dir === 'down') { swipe = null; endDownSwipe(dy); return; }
    swipe = null;
    if (zoom.s > 1 || zoom.pinched) { if (!e.touches.length) zoom.pinched = false; return; }
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
  }, { passive: true });
  lb.addEventListener('touchcancel', () => { if (swipe && swipe.dir === 'down') endDownSwipe(0); swipe = null; }, { passive: true });

  /* ---------- 燈箱縮放：按鈕、滾輪、雙擊、雙指縮放、拖曳移動 ---------- */
  const ZMIN = 1, ZMAX = 5;
  const zoom = { s: 1, x: 0, y: 0, pinched: false };
  const lbImg = () => $('#lbStage img');
  function applyZoom(animate) {
    const img = lbImg();
    if (!img) return;
    img.style.transition = animate ? 'transform .25s ease' : 'none';
    img.style.transform = `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})`;
    lb.classList.toggle('is-zoomed', zoom.s > 1.001);
    $('#zoomReset').textContent = Math.round(zoom.s * 100) + '%';
    $('#zoomOut').disabled = zoom.s <= ZMIN + 0.001;
    $('#zoomIn').disabled = zoom.s >= ZMAX - 0.001;
  }
  function clampPan() {
    const img = lbImg();
    if (!img) return;
    // 照片放大後的邊緣不要被拖離畫面太遠
    const mx = Math.max(0, (img.offsetWidth * zoom.s - lb.clientWidth) / 2 + 40, img.offsetWidth * (zoom.s - 1) / 2);
    const my = Math.max(0, (img.offsetHeight * zoom.s - lb.clientHeight) / 2 + 40, img.offsetHeight * (zoom.s - 1) / 2);
    zoom.x = Math.min(mx, Math.max(-mx, zoom.x));
    zoom.y = Math.min(my, Math.max(-my, zoom.y));
  }
  // 以畫面上某一點為中心縮放（clientX/Y）；不給座標就以照片中心
  function setZoom(s, cx, cy, animate) {
    const img = lbImg();
    if (!img) return;
    s = Math.min(ZMAX, Math.max(ZMIN, s));
    if (s <= ZMIN + 0.001) { zoom.s = 1; zoom.x = 0; zoom.y = 0; applyZoom(animate); return; }
    const r = img.getBoundingClientRect();
    const bx = r.left + r.width / 2 - zoom.x, by = r.top + r.height / 2 - zoom.y; // 未位移時的照片中心
    const px = (cx == null ? bx + zoom.x : cx) - bx, py = (cy == null ? by + zoom.y : cy) - by;
    const k = s / zoom.s;
    zoom.x = px - (px - zoom.x) * k;
    zoom.y = py - (py - zoom.y) * k;
    zoom.s = s;
    clampPan();
    applyZoom(animate);
  }
  const zoomBy = f => setZoom(zoom.s * f, null, null, true);
  function resetZoom() { zoom.s = 1; zoom.x = 0; zoom.y = 0; applyZoom(false); }

  $('#zoomIn').addEventListener('click', () => zoomBy(1.5));
  $('#zoomOut').addEventListener('click', () => zoomBy(1 / 1.5));
  $('#zoomReset').addEventListener('click', () => setZoom(1, null, null, true));

  const stageEl = $('#lbStage');
  stageEl.addEventListener('wheel', e => {
    if (!lbImg()) return;
    e.preventDefault();
    setZoom(zoom.s * Math.exp(-e.deltaY * 0.0022), e.clientX, e.clientY, false);
  }, { passive: false });
  stageEl.addEventListener('dblclick', e => {
    if (e.target.tagName !== 'IMG') return;
    zoom.s > 1 ? setZoom(1, null, null, true) : setZoom(2.5, e.clientX, e.clientY, true);
  });

  // 拖曳移動與雙指縮放（Pointer Events，滑鼠與觸控通用）
  const pts = new Map();
  let pan = null, pinch = null, lastTap = 0;
  stageEl.addEventListener('pointerdown', e => {
    if (e.target.tagName !== 'IMG') return;
    e.target.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: zoom.s };
      pan = null; zoom.pinched = true;
    } else if (zoom.s > 1) {
      pan = { x: e.clientX, y: e.clientY, ox: zoom.x, oy: zoom.y, moved: false };
      lb.classList.add('is-panning');
    }
  });
  stageEl.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      setZoom(pinch.s * d / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2, false);
    } else if (pan) {
      zoom.x = pan.ox + e.clientX - pan.x;
      zoom.y = pan.oy + e.clientY - pan.y;
      if (Math.abs(e.clientX - pan.x) + Math.abs(e.clientY - pan.y) > 4) pan.moved = true;
      clampPan(); applyZoom(false);
    }
  });
  function endPointer(e) {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (!pts.size) { pan = null; lb.classList.remove('is-panning'); if (zoom.s < 1.05) setZoom(1, null, null, true); }
    // 手機點兩下：放大 / 還原
    if (e.pointerType === 'touch' && e.type === 'pointerup' && !zoom.pinched) {
      const now = Date.now();
      if (now - lastTap < 300) {
        zoom.s > 1 ? setZoom(1, null, null, true) : setZoom(2.5, e.clientX, e.clientY, true);
        lastTap = 0;
      } else lastTap = now;
    }
  }
  ['pointerup', 'pointercancel'].forEach(t => stageEl.addEventListener(t, endPointer));
  window.addEventListener('resize', () => { if (!lb.hidden && zoom.s > 1) { clampPan(); applyZoom(false); } });

  /* ---------- 選單：漢堡、捲動狀態、錨點高亮 ---------- */
  const burger = $('#burger'), links = $('#navLinks');
  burger.addEventListener('click', () => {
    const open = burger.getAttribute('aria-expanded') !== 'true';
    burger.setAttribute('aria-expanded', open);
    links.classList.toggle('is-open', open);
  });
  links.addEventListener('click', e => {
    if (e.target.tagName === 'A') { burger.setAttribute('aria-expanded', 'false'); links.classList.remove('is-open'); }
  });
  window.addEventListener('scroll', () => {
    const y = window.scrollY > 10;
    $('#nav').classList.toggle('is-scrolled', y);
    const t = $('#toTop');
    if (t) t.classList.toggle('is-show', window.scrollY > 600);
  }, { passive: true });

  const io = new IntersectionObserver(entries => {
    entries.forEach(en => {
      if (en.isIntersecting) {
        links.querySelectorAll('a').forEach(a => a.classList.toggle('is-active', a.getAttribute('href') === '#' + en.target.id));
      }
    });
  }, { rootMargin: '-45% 0px -50% 0px' });
  document.querySelectorAll('main section[id]').forEach(s => io.observe(s));

  /* ---------- 載入資料 ---------- */
  fetch('data/site.json', { cache: 'no-store' })
    .then(r => r.json())
    .then(json => {
      DATA = Object.assign({ site: {}, categories: [], photos: [] }, json);
      // 前台只顯示真正的作品：還沒補照片的 IG 項目、內建範例圖都不顯示
      const isSamplePath = p => /^images\/sample\//.test(imgOf(p));
      SAMPLES = DATA.photos.filter(p => imgOf(p) && isSamplePath(p));
      DATA.photos = DATA.photos.filter(p => imgOf(p) && !isSamplePath(p));
      renderSite();
      // 支援舊網址 #works/分類 與 #cat-分類
      const m = location.hash.match(/^#(?:works\/|cat-)(.+)$/);
      const target = m && document.getElementById('cat-' + decodeURIComponent(m[1]));
      if (target) target.scrollIntoView();
    })
    .catch(err => {
      console.error(err);
      $('#catSections').innerHTML = '<p class="muted">讀取作品資料失敗。若在本機直接開啟檔案，請改用本機伺服器（見 README）。</p>';
    });
})();
