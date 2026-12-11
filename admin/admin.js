/* =========================================================
   攝影集後台
   透過 GitHub REST API 讀寫 data/site.json 與 images/ 照片
   ========================================================= */
(function () {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  const DATA_PATH = 'data/site.json';
  const MAX_EDGE = 2400;      // 上傳照片長邊上限
  const JPEG_Q = 0.86;
  const OLD_CFG_KEY = 'photo-admin-cfg'; // 舊版明碼儲存，啟動時會移除

  const S = {
    cfg: null,
    data: null,
    sha: null,
    pending: new Map(),   // 路徑 -> base64（待上傳）
    previews: new Map(),  // 路徑 -> objectURL（待上傳的本機預覽）
    toDelete: new Set(),  // 待刪除的儲存庫檔案
    curCat: null,
    dirty: false
  };

  /* ---------- UI 小工具 ---------- */
  function toast(msg, err) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.className = 'toast', err ? 5000 : 2500);
  }
  function overlay(text, pct) {
    const o = $('#overlay');
    if (text === false) { o.hidden = true; return; }
    o.hidden = false;
    $('#overlayText').textContent = text;
    $('#overlayBar').style.width = (pct || 0) + '%';
  }
  function markDirty(v = true) {
    S.dirty = v;
    ['#status', '#status2'].forEach(sel => {
      const st = $(sel);
      st.textContent = v ? '● 有未儲存的變更' : '已同步';
      st.classList.toggle('dirty', v);
    });
  }
  window.addEventListener('beforeunload', e => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  const imgUrl = path => S.previews.get(path) || (path ? '../' + path : '');

  /* ---------- Base64（支援中文） ---------- */
  function utf8ToB64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64ToUtf8(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  /* ---------- GitHub API ---------- */
  async function gh(path, opts = {}) {
    const { owner, repo, token } = S.cfg;
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/${path}`, {
      ...opts,
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {})
      }
    });
    if (!res.ok && res.status !== 404) {
      let msg = res.status + ' ' + res.statusText;
      try { msg = (await res.json()).message || msg; } catch (_) {}
      const e = new Error(msg); e.status = res.status; throw e;
    }
    return res;
  }
  const contentsUrl = p => `contents/${p.split('/').map(encodeURIComponent).join('/')}`;

  async function getFile(path) {
    const res = await gh(`${contentsUrl(path)}?ref=${encodeURIComponent(S.cfg.branch)}&t=${Date.now()}`);
    if (res.status === 404) return null;
    return res.json();
  }
  async function putFile(path, b64, message, sha) {
    const body = { message, content: b64, branch: S.cfg.branch };
    if (sha) body.sha = sha;
    const res = await gh(contentsUrl(path), { method: 'PUT', body: JSON.stringify(body) });
    if (res.status === 404) throw new Error('找不到儲存庫或分支，請確認設定與 Token 權限');
    return res.json();
  }
  async function deleteFile(path, message) {
    const f = await getFile(path);
    if (!f) return;
    await gh(contentsUrl(path), { method: 'DELETE', body: JSON.stringify({ message, sha: f.sha, branch: S.cfg.branch }) });
  }

  /* ---------- 密碼保護：用密碼加密 Token 後才存進瀏覽器 ----------
     - Token 以 AES-GCM 加密，金鑰由密碼經 PBKDF2（31 萬次）推導
     - 瀏覽器裡只存加密後的資料，沒有密碼就無法取出 Token
     - 解鎖後 Token 只留在記憶體，重新整理或閒置 30 分鐘會自動上鎖 */
  const VAULT_KEY = 'photo-admin-vault';
  const PBKDF2_ITER = 310000;
  const IDLE_LOCK_MIN = 30;
  const bufToB64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const b64ToBuf = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

  async function deriveKey(password, salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function saveVault(cfg, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(cfg)));
    localStorage.setItem(VAULT_KEY, JSON.stringify({
      v: 1, salt: bufToB64(salt), iv: bufToB64(iv), ct: bufToB64(ct), repo: `${cfg.owner}/${cfg.repo}`
    }));
  }
  async function openVault(password) {
    const v = loadVault();
    const key = await deriveKey(password, b64ToBuf(v.salt));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(v.iv) }, key, b64ToBuf(v.ct)); // 密碼錯誤會丟出例外
    return JSON.parse(new TextDecoder().decode(pt));
  }
  function loadVault() {
    try { return JSON.parse(localStorage.getItem(VAULT_KEY)); } catch (_) { return null; }
  }
  function guessRepo() {
    // 在 GitHub Pages 上時自動帶入帳號與儲存庫名稱
    const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
    if (!m) return {};
    const seg = location.pathname.split('/').filter(Boolean);
    return { owner: m[1], repo: seg.length > 1 ? seg[0] : `${m[1]}.github.io` };
  }
  function show(view) {
    ['loginView', 'unlockView', 'appView'].forEach(id => $('#' + id).hidden = id !== view);
    $('#savebar').hidden = view !== 'appView';
  }

  async function connect(cfg, newPassword) {
    S.cfg = cfg;
    overlay('連接 GitHub…', 30);
    try {
      const f = await getFile(DATA_PATH);
      if (f) {
        S.sha = f.sha;
        let text;
        if (f.content) text = b64ToUtf8(f.content);
        else { // 檔案超過 1MB 時改用 blob API
          const b = await (await gh(`git/blobs/${f.sha}`)).json();
          text = b64ToUtf8(b.content);
        }
        S.data = JSON.parse(text);
      } else {
        S.sha = null;
        S.data = { site: { title: 'My Photography' }, categories: [], photos: [] };
        toast('儲存庫中還沒有 data/site.json，將在第一次儲存時建立');
      }
      S.data.site = S.data.site || {};
      S.data.categories = S.data.categories || [];
      S.data.photos = (S.data.photos || []).map(p => {
        if (p.type === 'instagram' && p.cover) { p.type = 'image'; p.src = p.cover; delete p.cover; }
        return p;
      });
      if (newPassword) await saveVault(cfg, newPassword);
      show('appView');
      S.curCat = (S.data.categories[0] || {}).id || null;
      renderAll();
      markDirty(false);
      startIdleLock();
    } catch (e) {
      console.error(e);
      S.cfg = null;
      toast('連接失敗：' + (e.status === 401 ? 'Token 無效或已過期' : e.message), true);
      if (newPassword || !loadVault()) showLogin(); else showUnlock();
    } finally { overlay(false); }
  }

  /* ---- 首次設定 ---- */
  function showLogin(prefill = {}) {
    const g = guessRepo();
    $('#cfgOwner').value = prefill.owner || g.owner || '';
    $('#cfgRepo').value = prefill.repo || g.repo || '';
    $('#cfgBranch').value = prefill.branch || 'main';
    $('#cfgToken').value = prefill.token || '';
    $('#cfgPw').value = $('#cfgPw2').value = '';
    show('loginView');
  }
  $('#btnLogin').addEventListener('click', () => {
    const cfg = {
      owner: $('#cfgOwner').value.trim(),
      repo: $('#cfgRepo').value.trim(),
      branch: $('#cfgBranch').value.trim() || 'main',
      token: $('#cfgToken').value.trim()
    };
    const pw = $('#cfgPw').value, pw2 = $('#cfgPw2').value;
    if (!cfg.owner || !cfg.repo || !cfg.token) return toast('請填寫帳號、儲存庫與 Token', true);
    if (pw.length < 8) return toast('後台密碼至少 8 個字元', true);
    if (pw !== pw2) return toast('兩次輸入的密碼不一致', true);
    connect(cfg, pw);
  });

  /* ---- 輸入密碼解鎖 ---- */
  let fails = +(sessionStorage.getItem('pa-fails') || 0);
  let waitUntil = +(sessionStorage.getItem('pa-wait') || 0);
  function showUnlock() {
    const v = loadVault();
    $('#unlockRepo').textContent = v && v.repo ? v.repo : '';
    $('#unlockPw').value = '';
    show('unlockView');
    setTimeout(() => $('#unlockPw').focus(), 50);
  }
  async function unlock() {
    const left = Math.ceil((waitUntil - Date.now()) / 1000);
    if (left > 0) return toast(`密碼錯誤次數過多，請 ${left} 秒後再試`, true);
    const pw = $('#unlockPw').value;
    if (!pw) return;
    overlay('驗證密碼…', 40);
    let cfg;
    try { cfg = await openVault(pw); }
    catch (_) {
      overlay(false);
      fails++;
      if (fails >= 5) { waitUntil = Date.now() + 60000 * Math.min(fails - 4, 10); sessionStorage.setItem('pa-wait', waitUntil); }
      sessionStorage.setItem('pa-fails', fails);
      $('#unlockPw').value = '';
      return toast('密碼錯誤', true);
    }
    fails = 0; sessionStorage.removeItem('pa-fails'); sessionStorage.removeItem('pa-wait');
    connect(cfg);
  }
  $('#btnUnlock').addEventListener('click', unlock);
  $('#unlockPw').addEventListener('keydown', e => { if (e.key === 'Enter') unlock(); });
  $('#btnReset').addEventListener('click', e => {
    e.preventDefault();
    if (!confirm('忘記密碼時，可以清除這台電腦上的加密資料，重新輸入 GitHub Token 並設定新密碼。\n確定要重新設定嗎？')) return;
    localStorage.removeItem(VAULT_KEY);
    showLogin();
  });

  /* ---- 上鎖 ---- */
  function lock(force) {
    if (!force && S.dirty && !confirm('有未儲存的變更，確定要上鎖嗎？（變更會遺失）')) return;
    S.dirty = false;
    location.reload(); // 清掉記憶體中的 Token
  }
  $('#btnLogout').addEventListener('click', () => lock());
  let idleTimer;
  function startIdleLock() {
    const reset = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { if (!S.dirty) lock(true); else reset(); }, IDLE_LOCK_MIN * 60000);
    };
    ['click', 'keydown', 'mousemove', 'touchstart', 'scroll'].forEach(t => document.addEventListener(t, reset, { passive: true }));
    reset();
  }

  /* ---- 變更密碼 ---- */
  $('#btnChangePw').addEventListener('click', async () => {
    const cur = $('#curPw').value, pw = $('#newPw').value, pw2 = $('#newPw2').value;
    if (!cur) return toast('請輸入目前的密碼', true);
    try { await openVault(cur); } catch (_) { return toast('目前的密碼不正確', true); }
    if (pw.length < 8) return toast('新密碼至少 8 個字元', true);
    if (pw !== pw2) return toast('兩次輸入的密碼不一致', true);
    await saveVault(S.cfg, pw);
    $('#curPw').value = $('#newPw').value = $('#newPw2').value = '';
    toast('後台密碼已更新');
  });
  $('#btnForget').addEventListener('click', () => {
    if (!confirm('將清除這台電腦上儲存的 GitHub Token（已加密），下次需重新輸入 Token 並設定密碼。確定嗎？')) return;
    localStorage.removeItem(VAULT_KEY);
    lock();
  });

  /* ---------- 分頁 ---------- */
  $$('nav.tabs button').forEach(b => b.addEventListener('click', () => {
    $$('nav.tabs button').forEach(x => x.classList.toggle('on', x === b));
    $$('.pane').forEach(p => p.hidden = p.id !== 'pane-' + b.dataset.pane);
    if (b.dataset.pane === 'settings') renderHeroLabel();
  }));

  function renderAll() { renderCatSelect(); renderPhotos(); renderCats(); renderSettings(); }

  /* =========================================================
     分類管理
     ========================================================= */
  function slugify(s) {
    return String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }
  $('#btnAddCat').addEventListener('click', () => {
    const name = $('#newCatName').value.trim();
    if (!name) return toast('請輸入分類名稱', true);
    let id = slugify($('#newCatId').value) || slugify(name) || 'cat-' + uid();
    while (S.data.categories.some(c => c.id === id)) id += '-' + Math.random().toString(36).slice(2, 4);
    S.data.categories.push({ id, name, description: $('#newCatDesc').value.trim() });
    $('#newCatName').value = $('#newCatId').value = $('#newCatDesc').value = '';
    if (!S.curCat) S.curCat = id;
    markDirty(); renderAll();
    toast(`已新增分類「${name}」`);
  });

  function renderCats() {
    const list = $('#catList');
    if (!S.data.categories.length) { list.innerHTML = '<p class="empty">還沒有分類，先在上方新增一個吧。</p>'; return; }
    list.innerHTML = S.data.categories.map((c, i) => `
      <div class="cat-row" data-i="${i}">
        <input type="text" data-k="name" value="${esc(c.name)}" aria-label="分類名稱">
        <span class="count">代稱：${esc(c.id)}<br>${S.data.photos.filter(p => p.category === c.id).length} 件作品</span>
        <input type="text" class="desc" data-k="description" value="${esc(c.description || '')}" placeholder="分類簡介（選填）">
        <div class="row-actions">
          <button class="btn sm" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="上移">↑</button>
          <button class="btn sm" data-act="down" ${i === S.data.categories.length - 1 ? 'disabled' : ''} aria-label="下移">↓</button>
          <button class="btn sm danger" data-act="del">刪除</button>
        </div>
      </div>`).join('');
  }
  $('#catList').addEventListener('input', e => {
    const row = e.target.closest('.cat-row');
    if (!row || !e.target.dataset.k) return;
    S.data.categories[row.dataset.i][e.target.dataset.k] = e.target.value;
    markDirty();
    if (e.target.dataset.k === 'name') renderCatSelect();
  });
  $('#catList').addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const i = +btn.closest('.cat-row').dataset.i;
    const cats = S.data.categories;
    if (btn.dataset.act === 'up') [cats[i - 1], cats[i]] = [cats[i], cats[i - 1]];
    if (btn.dataset.act === 'down') [cats[i + 1], cats[i]] = [cats[i], cats[i + 1]];
    if (btn.dataset.act === 'del') {
      const c = cats[i];
      const n = S.data.photos.filter(p => p.category === c.id).length;
      if (!confirm(`確定刪除分類「${c.name}」？${n ? `\n裡面的 ${n} 件作品也會一併刪除。` : ''}`)) return;
      S.data.photos.filter(p => p.category === c.id).forEach(removePhotoFiles);
      S.data.photos = S.data.photos.filter(p => p.category !== c.id);
      cats.splice(i, 1);
      if (S.curCat === c.id) S.curCat = (cats[0] || {}).id || null;
    }
    markDirty(); renderAll();
  });

  /* =========================================================
     照片管理
     ========================================================= */
  function renderCatSelect() {
    const sel = $('#photoCat');
    sel.innerHTML = S.data.categories.length
      ? S.data.categories.map(c => `<option value="${esc(c.id)}" ${c.id === S.curCat ? 'selected' : ''}>${esc(c.name)}</option>`).join('')
      : '<option value="">（請先到「分類管理」新增分類）</option>';
  }
  $('#photoCat').addEventListener('change', e => { S.curCat = e.target.value; renderPhotos(); });

  function igInfo(url) {
    const share = String(url || '').match(/instagram\.com\/share\/(?:(p|reel|reels)\/)?([A-Za-z0-9_-]+)/i);
    if (share) { // 分享短連結：會自動跳轉到原貼文，原樣保留（去掉追蹤參數）
      const u = `https://www.instagram.com/share/${share[1] ? share[1] + '/' : ''}${share[2]}/`;
      return { kind: 'share', code: share[2], url: u, embed: null };
    }
    const m = String(url || '').match(/instagram\.com\/(?:[^/]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
    if (!m) return null;
    const kind = m[1].toLowerCase() === 'reels' ? 'reel' : m[1].toLowerCase();
    return { url: `https://www.instagram.com/${kind}/${m[2]}/`, embed: `https://www.instagram.com/${kind}/${m[2]}/embed/` };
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


  function renderPhotos() {
    const list = $('#photoList');
    const photos = S.data.photos.filter(p => p.category === S.curCat);
    $('#photoCount').textContent = S.curCat ? `共 ${photos.length} 件作品` : '';
    if (!S.curCat) { list.innerHTML = '<p class="empty">請先新增分類。</p>'; return; }
    if (!photos.length) { list.innerHTML = '<p class="empty">這個分類還沒有作品，從上方上傳照片或加入 IG 連結。</p>'; return; }
    list.innerHTML = photos.map((p, i) => {
      const isNew = S.pending.has(p.src) || S.pending.has(p.cover);
      const path = p.src || p.cover;
      const media = path
        ? `<img src="${esc(imgUrl(path))}" alt="" loading="lazy">`
        : `<label class="need-photo">⚠️ 需補照片<br><small>前台暫不顯示，點這裡上傳這篇貼文的照片</small><input type="file" accept="image/*" data-fill hidden></label>`;
      const orient = p.w && p.h ? (p.w > p.h ? '橫式' : p.w < p.h ? '直式' : '方形') : '';
      return `
      <div class="ph" data-id="${esc(p.id)}">
        <div class="thumb">
          ${/^images\/sample\//.test(path || '') ? '<span class="tag sample">範例・僅暫代首頁照片</span>' : (orient ? `<span class="tag">${orient}</span>` : '')}
          ${p.url ? `<span class="tag ig">${threadsInfo(p.url) ? 'Threads' : 'IG'}</span>` : ''}
          ${isNew ? '<span class="tag new">未發布</span>' : ''}
          ${media}
        </div>
        <div class="body">
          <input type="text" data-k="title" value="${esc(p.title || '')}" placeholder="標題（選填）">
          <textarea data-k="caption" placeholder="照片說明（選填）">${esc(p.caption || '')}</textarea>
          <input type="url" data-k="url" value="${esc(p.url || '')}" placeholder="IG 或 Threads 貼文連結（選填）">
          <div class="meta">
            <label><input type="checkbox" data-k="featured" ${p.featured ? 'checked' : ''}> 首頁精選</label>
            <div class="row-actions">
              <button class="btn sm" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="往前">←</button>
              <button class="btn sm" data-act="down" ${i === photos.length - 1 ? 'disabled' : ''} aria-label="往後">→</button>
              ${path ? '<label class="btn sm" title="換成另一張照片，標題、說明等設定都會保留">替換<input type="file" accept="image/*" data-fill hidden></label>' : ''}
              <button class="btn sm danger" data-act="del">刪除</button>
            </div>
          </div>
          <select data-k="category" aria-label="移到其他分類">
            ${S.data.categories.map(c => `<option value="${esc(c.id)}" ${c.id === p.category ? 'selected' : ''}>移到：${esc(c.name)}</option>`).join('')}
          </select>
        </div>
      </div>`;
    }).join('');
  }

  const findPhoto = el => S.data.photos.find(p => p.id === el.closest('.ph').dataset.id);

  $('#photoList').addEventListener('input', e => {
    const k = e.target.dataset.k;
    if (!k || k === 'category' || k === 'featured' || k === 'url') return;
    findPhoto(e.target)[k] = e.target.value;
    markDirty();
  });
  $('#photoList').addEventListener('change', e => {
    const k = e.target.dataset.k;
    const p = findPhoto(e.target);
    if (k === 'featured') { p.featured = e.target.checked; markDirty(); }
    if (k === 'category') {
      // 移到其他分類時，排到該分類最後
      S.data.photos.splice(S.data.photos.indexOf(p), 1);
      p.category = e.target.value;
      S.data.photos.push(p);
      markDirty(); renderPhotos(); renderCats();
      toast('已移到其他分類');
    }
    if (k === 'url') {
      const v = e.target.value.trim();
      if (!v) { delete p.url; markDirty(); renderPhotos(); return; }
      const post = postInfo(v);
      if (!post) return toast('不是有效的 IG 或 Threads「貼文」連結（貼文網址或分享連結都可以，個人頁連結不行）', true);
      p.url = post.url; markDirty(); renderPhotos();
    }
    if (e.target.matches('[data-fill]')) fillPhoto(p, e.target.files[0]);
  });
  $('#photoList').addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const p = findPhoto(btn);
    const all = S.data.photos;
    const same = all.filter(x => x.category === p.category);
    const i = same.indexOf(p);
    if (btn.dataset.act === 'del') {
      if (!confirm('確定刪除這件作品？')) return;
      removePhotoFiles(p);
      all.splice(all.indexOf(p), 1);
    } else {
      const other = same[btn.dataset.act === 'up' ? i - 1 : i + 1];
      if (!other) return;
      const a = all.indexOf(p), b = all.indexOf(other);
      [all[a], all[b]] = [all[b], all[a]];
    }
    markDirty(); renderPhotos(); renderCats();
  });

  function forgetFile(path) {
    if (!path) return;
    if (S.pending.has(path)) {
      S.pending.delete(path);
      URL.revokeObjectURL(S.previews.get(path));
      S.previews.delete(path);
    } else if (path.startsWith('images/')) {
      S.toDelete.add(path);
    }
  }
  function removePhotoFiles(p) { forgetFile(p.src); forgetFile(p.cover); }

  // 替換照片（或替舊的 IG 項目補上照片）：只換圖片，標題、說明、IG 連結、精選、排序都保留
  async function fillPhoto(p, file) {
    if (!file) return;
    const replacing = !!(p.src || p.cover);
    overlay('處理照片…', 50);
    try {
      const img = await processImage(file);
      forgetFile(p.src); forgetFile(p.cover); delete p.cover;
      p.type = 'image';
      p.src = stage(p.category, img); p.w = img.w; p.h = img.h;
      markDirty(); renderPhotos();
      toast(replacing ? '已替換照片，記得按「儲存並發布」' : '已補上照片，記得按「儲存並發布」');
    } catch (_) { toast('照片無法讀取（HEIC 請先轉成 JPG）', true); }
    overlay(false);
  }

  /* ---------- 圖片壓縮 ---------- */
  async function processImage(file) {
    let src;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (_) {
      src = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(file); });
    }
    const w0 = src.width, h0 = src.height;
    const scale = Math.min(1, MAX_EDGE / Math.max(w0, h0));
    const w = Math.round(w0 * scale), h = Math.round(h0 * scale);
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', JPEG_Q));
    const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result.split(',')[1]); fr.readAsDataURL(blob); });
    return { b64, w, h, url: URL.createObjectURL(blob) };
  }
  function stage(dir, img) {
    const path = `images/${dir}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.jpg`;
    S.pending.set(path, img.b64);
    S.previews.set(path, img.url);
    return path;
  }

  async function addFiles(files) {
    if (!S.curCat) return toast('請先新增分類', true);
    files = [...files].filter(f => f.type.startsWith('image/'));
    if (!files.length) return;
    for (let i = 0; i < files.length; i++) {
      overlay(`處理照片 ${i + 1} / ${files.length}`, (i / files.length) * 100);
      try {
        const img = await processImage(files[i]);
        S.data.photos.push({
          id: uid(), category: S.curCat, type: 'image',
          src: stage(S.curCat, img), w: img.w, h: img.h,
          title: '', caption: '', featured: false
        });
      } catch (e) { console.error(e); toast(`「${files[i].name}」無法讀取（HEIC 請先轉成 JPG）`, true); }
    }
    overlay(false);
    markDirty(); renderPhotos(); renderCats();
    toast(`已加入 ${files.length} 張照片，記得按「儲存並發布」`);
  }

  const drop = $('#drop');
  drop.addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; });
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => addFiles(e.dataTransfer.files));

  /* ---------- IG 貼文 ---------- */
  $('#btnIgPreview').addEventListener('click', () => {
    const v = $('#igUrl').value, ig = igInfo(v), th = threadsInfo(v);
    $('#igPreview').innerHTML = ig && ig.embed ? `<iframe src="${ig.embed}"></iframe>`
      : ig ? `<p class="hint">分享短連結無法在後台預覽，可<a href="${ig.url}" target="_blank" rel="noopener">開新分頁確認</a>。</p>`
      : th ? `<p class="hint">Threads 貼文無法在後台預覽，可<a href="${th.url}" target="_blank" rel="noopener">開新分頁確認</a>。</p>`
      : '<p class="hint">請貼上公開的 IG 貼文（/p/、/reel/）或 Threads 貼文連結</p>';
  });
  $('#btnIgAdd').addEventListener('click', async () => {
    if (!S.curCat) return toast('請先新增分類', true);
    const ig = postInfo($('#igUrl').value);
    if (!ig) return toast('不是有效的 IG 或 Threads「貼文」連結（貼文網址或分享連結都可以，個人頁連結不行）', true);
    const files = [...$('#igCover').files];
    if (!files.length) return toast('請上傳這篇貼文的照片（輪播貼文可一次選多張）', true);
    const title = $('#igTitle').value.trim(), caption = $('#igCaption').value.trim();
    let added = 0;
    for (let i = 0; i < files.length; i++) {
      overlay(`處理照片 ${i + 1} / ${files.length}`, (i / files.length) * 100);
      try {
        const img = await processImage(files[i]);
        S.data.photos.push({
          id: uid(), category: S.curCat, type: 'image', src: stage(S.curCat, img), w: img.w, h: img.h,
          url: ig.url, title, caption, featured: false
        });
        added++;
      } catch (e) { toast(`「${files[i].name}」無法讀取（HEIC 請先轉成 JPG）`, true); }
    }
    overlay(false);
    $('#igUrl').value = $('#igTitle').value = $('#igCaption').value = '';
    $('#igCover').value = '';
    $('#igPreview').innerHTML = '';
    markDirty(); renderPhotos(); renderCats();
    if (added) toast(`已從貼文加入 ${added} 張照片，記得按「儲存並發布」`);
  });

  /* =========================================================
     網站設定
     ========================================================= */
  // 主標上方小字（自動帶入分類）
  function heroPreviewText() {
    const s = S.data.site;
    if (s.heroLabelAuto === false) return s.heroLabel || '';
    const loc = s.heroLocation != null ? s.heroLocation : String(s.heroLabel || '').split('・')[0];
    const cats = S.data.categories.filter(c => S.data.photos.some(p => p.category === c.id && (p.src || p.cover) && !/^images\/sample\//.test(p.src || p.cover))).map(c => c.name);
    return [loc, cats.join('／')].filter(Boolean).join('・');
  }
  function renderHeroLabel() {
    const s = S.data.site, auto = s.heroLabelAuto !== false;
    $('#heroAuto').checked = auto;
    $('#heroAutoBox').hidden = !auto;
    $('#heroManualBox').hidden = auto;
    const locInput = $('[data-set="heroLocation"]');
    if (s.heroLocation == null) locInput.value = String(s.heroLabel || '').split('・')[0];
    $('#heroPreview').textContent = heroPreviewText() || '（空白）';
  }
  $('#heroAuto').addEventListener('change', e => {
    S.data.site.heroLabelAuto = e.target.checked;
    if (!e.target.checked && !S.data.site.heroLabel) S.data.site.heroLabel = heroPreviewText();
    markDirty(); renderSettings();
  });
  document.addEventListener('input', e => { if (e.target.matches('[data-set="heroLocation"], [data-set="heroLabel"]')) renderHeroLabel(); });

  function renderSettings() {
    setTimeout(renderHeroLabel, 0);
    if (typeof renderShare === 'function') renderShare();
    $$('[data-set]').forEach(el => { el.value = S.data.site[el.dataset.set] || ''; });
    [['aboutImage', '#aboutPreview'], ['avatar', '#avatarPreview']].forEach(([k, sel]) => {
      const v = S.data.site[k];
      $(sel).src = v ? imgUrl(v) : '';
      $(sel).style.display = v ? '' : 'none';
    });
    const facts = S.data.site.facts || [];
    $('#factsEdit').innerHTML = [0, 1, 2].map(i => `
      <div class="facts-row" data-fi="${i}">
        <label class="f"><input type="text" data-fk="value" value="${esc((facts[i] || {}).value || '')}" placeholder="數字或關鍵字，例如 50+"></label>
        <label class="f"><input type="text" data-fk="label" value="${esc((facts[i] || {}).label || '')}" placeholder="說明，例如 合作樂團"></label>
      </div>`).join('');
  }
  $('#factsEdit').addEventListener('input', e => {
    const k = e.target.dataset.fk;
    if (!k) return;
    const i = +e.target.closest('[data-fi]').dataset.fi;
    const facts = S.data.site.facts = S.data.site.facts || [];
    while (facts.length < 3) facts.push({ value: '', label: '' });
    facts[i][k] = e.target.value.trim();
    markDirty();
  });
  function bindImageSetting(key, fileSel, clearSel, dir) {
    $(fileSel).addEventListener('change', async e => {
      const f = e.target.files[0];
      if (!f) return;
      overlay('處理照片…', 50);
      try {
        const img = await processImage(f);
        forgetFile(S.data.site[key]);
        S.data.site[key] = stage(dir, img);
        markDirty(); renderSettings();
      } catch (_) { toast('照片無法讀取', true); }
      overlay(false);
      e.target.value = '';
    });
    $(clearSel).addEventListener('click', e => {
      e.preventDefault();
      forgetFile(S.data.site[key]);
      S.data.site[key] = '';
      markDirty(); renderSettings();
    });
  }
  bindImageSetting('aboutImage', '#aboutFile', '#aboutClear', 'about');
  bindImageSetting('avatar', '#avatarFile', '#avatarClear', 'about');

  /* ---------- 分享預覽（Open Graph） ---------- */
  const DEFAULT_SHARE = 'images/share/og.jpg';
  const shareImagePath = () => S.data.site.shareImage || DEFAULT_SHARE;
  function renderShare() { $('#sharePreview').src = imgUrl(shareImagePath()) + (S.previews.has(shareImagePath()) ? '' : '?t=' + Date.now()); }
  // 依「長邊鋪滿、上下取中間偏上」裁成 1200×630
  async function cropShare(src) {
    const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
    const W = 1200, H = 630, cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    if (im.naturalWidth / im.naturalHeight < 1.5) {
      // 直式或接近方形：整張完整放中間，左右留白，不裁切人物
      const k = H / im.naturalHeight, w = im.naturalWidth * k;
      ctx.drawImage(im, (W - w) / 2, 0, w, H);
    } else {
      // 橫式：鋪滿後上下取中間偏上
      const k = Math.max(W / im.naturalWidth, H / im.naturalHeight);
      const w = im.naturalWidth * k, h = im.naturalHeight * k;
      ctx.drawImage(im, (W - w) / 2, Math.min(0, Math.max(H - h, H * 0.45 - h * 0.45)), w, h);
    }
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.86));
    const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result.split(',')[1]); fr.readAsDataURL(blob); });
    return { b64, w: W, h: H, url: URL.createObjectURL(blob) };
  }
  async function setShareImage(src) {
    overlay('產生分享縮圖…', 50);
    try {
      const img = await cropShare(src);
      if (S.data.site.shareImage) forgetFile(S.data.site.shareImage);
      else if (!S.pending.has(DEFAULT_SHARE)) S.toDelete.add(DEFAULT_SHARE);
      S.data.site.shareImage = stage('share', img);
      markDirty(); renderShare();
      toast('分享縮圖已更新，記得按「儲存並發布」');
    } catch (_) { toast('照片無法讀取', true); }
    overlay(false);
  }
  $('#shareFile').addEventListener('change', e => {
    const f = e.target.files[0];
    if (f) setShareImage(URL.createObjectURL(f));
    e.target.value = '';
  });
  $('#shareFromAbout').addEventListener('click', () => {
    if (!S.data.site.aboutImage) return toast('還沒有上傳「關於我照片」', true);
    setShareImage(imgUrl(S.data.site.aboutImage));
  });
  /* ---- 用首頁第一屏畫面生成分享封面 ----
     在背景開啟網站首頁（1520×798，與 1200×630 同比例），讀取第一屏每個元素的
     位置與樣式，用同樣字體重畫到 canvas，再縮成 1200×630。 */
  const CAP_W = 1520, CAP_H = 798;
  function loadHomeFrame() {
    return new Promise((resolve, reject) => {
      const f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true');
      f.style.cssText = `position:fixed;left:-${CAP_W + 200}px;top:0;width:${CAP_W}px;height:${CAP_H}px;border:0;opacity:0;pointer-events:none;`;
      f.src = '../?capture=' + Date.now();
      const timer = setTimeout(() => { f.remove(); reject(new Error('首頁載入逾時')); }, 25000);
      f.onload = async () => {
        try {
          const d = f.contentDocument, w = f.contentWindow;
          // 等首頁資料與照片都出現
          for (let i = 0; i < 100 && !d.querySelector('.hero__collage img, .hero__grid.no-photos'); i++) await new Promise(r => setTimeout(r, 100));
          d.querySelectorAll('img').forEach(im => { im.loading = 'eager'; });
          await Promise.all([...d.querySelectorAll('.nav img, .hero img')].map(im =>
            im.complete && im.naturalWidth ? 0 : new Promise(r => { im.onload = im.onerror = r; setTimeout(r, 8000); })));
          await d.fonts.ready;
          w.scrollTo(0, 0);
          await new Promise(r => setTimeout(r, 400));
          clearTimeout(timer);
          resolve(f);
        } catch (e) { clearTimeout(timer); f.remove(); reject(e); }
      };
      document.body.appendChild(f);
    });
  }
  const isVisible = (el, w) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = w.getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
      if (n.classList.contains('float-social') || n.classList.contains('skip')) return false;
    }
    return true;
  };
  const transparent = c => !c || c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c);
  function drawCover(ctx, im, r, cs) {
    // 依 object-fit: cover 與 object-position 計算要擷取的原圖範圍
    const iw = im.naturalWidth, ih = im.naturalHeight;
    if (!iw || !ih) return;
    const k = Math.max(r.width / iw, r.height / ih);
    const sw = r.width / k, sh = r.height / k;
    const pos = (cs.objectPosition || '50% 50%').split(' ').map(v => v.endsWith('%') ? parseFloat(v) / 100 : 0.5);
    ctx.drawImage(im, (iw - sw) * pos[0], (ih - sh) * (pos[1] ?? 0.5), sw, sh, r.left, r.top, r.width, r.height);
  }
  async function captureHomeHero() {
    const f = await loadHomeFrame();
    try {
      const d = f.contentDocument, w = f.contentWindow;
      const S2 = 2400 / CAP_W; // 先畫成兩倍大，再縮小，文字比較銳利
      const cv = document.createElement('canvas');
      cv.width = 2400; cv.height = Math.round(CAP_H * S2);
      const ctx = cv.getContext('2d');
      ctx.scale(S2, S2);
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, CAP_W, CAP_H);
      const inView = r => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < CAP_H && r.right > 0 && r.left < CAP_W;
      const els = [...d.querySelectorAll('.nav, .nav *, .hero, .hero *')].filter(el => isVisible(el, w));
      // 1) 背景與框線
      for (const el of els) {
        const r = el.getBoundingClientRect(), cs = w.getComputedStyle(el);
        if (!inView(r) || el.tagName === 'IMG') continue;
        if (!transparent(cs.backgroundColor) && !el.classList.contains('nav')) { ctx.fillStyle = cs.backgroundColor; ctx.fillRect(r.left, r.top, r.width, r.height); }
        [['Top', r.left, r.top, r.width, 0], ['Bottom', r.left, r.bottom, r.width, 0], ['Left', r.left, r.top, 0, r.height], ['Right', r.right, r.top, 0, r.height]].forEach(([side, x, y, ww, hh]) => {
          const bw = parseFloat(cs['border' + side + 'Width']), bc = cs['border' + side + 'Color'];
          if (bw > 0 && !transparent(bc) && cs['border' + side + 'Style'] !== 'none') {
            ctx.fillStyle = bc;
            ctx.fillRect(side === 'Right' ? x - bw : x, side === 'Bottom' ? y - bw : y, ww || bw, hh || bw);
          }
        });
      }
      // 選單目前頁面的底線（CSS 偽元素）
      els.filter(el => el.matches('.nav__links a.is-active')).forEach(el => {
        const r = el.getBoundingClientRect(), pc = w.getComputedStyle(el, '::after');
        ctx.fillStyle = pc.backgroundColor && !transparent(pc.backgroundColor) ? pc.backgroundColor : '#1a1a1a';
        ctx.fillRect(r.left, r.bottom + 2 - 1, r.width, 1);
      });
      // 2) 照片（含圓形大頭照）
      for (const im of els.filter(el => el.tagName === 'IMG')) {
        const r = im.getBoundingClientRect(), cs = w.getComputedStyle(im);
        if (!inView(r) || !im.complete) continue;
        ctx.save();
        if (parseFloat(cs.borderTopLeftRadius) >= r.width / 2 - 1) { ctx.beginPath(); ctx.arc(r.left + r.width / 2, r.top + r.height / 2, r.width / 2, 0, Math.PI * 2); ctx.clip(); }
        else { ctx.beginPath(); ctx.rect(r.left, r.top, r.width, r.height); ctx.clip(); }
        drawCover(ctx, im, r, cs);
        ctx.restore();
      }
      // 3) 文字：逐字取得位置，用相同字體畫上去（字距、換行都與網頁一致）
      const walker = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
      const range = d.createRange();
      const jobs = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const p = n.parentElement;
        if (!n.nodeValue.trim() || !p || !p.closest('.nav, .hero') || !isVisible(p, w)) continue;
        const cs = w.getComputedStyle(p);
        const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        jobs.push({ n, cs, font });
      }
      // 確保 canvas 用到的字體子集都已下載
      await Promise.all(jobs.map(j => document.fonts.load(j.font, j.n.nodeValue).catch(() => {})));
      for (const { n, cs, font } of jobs) {
        ctx.font = font;
        ctx.fillStyle = cs.color;
        ctx.textBaseline = 'alphabetic';
        const text = n.nodeValue;
        for (let i = 0; i < text.length; i++) {
          if (/\s/.test(text[i])) continue;
          range.setStart(n, i); range.setEnd(n, i + 1);
          const r = range.getBoundingClientRect();
          if (!inView(r)) continue;
          const m = ctx.measureText(text[i]);
          const asc = m.fontBoundingBoxAscent ?? parseFloat(cs.fontSize) * 0.88;
          const desc = m.fontBoundingBoxDescent ?? parseFloat(cs.fontSize) * 0.24;
          const base = r.top + (r.height - (asc + desc)) / 2 + asc;
          ctx.fillText(text[i], r.left, base);
        }
      }
      // 縮成 1200×630
      const out = document.createElement('canvas');
      out.width = 1200; out.height = 630;
      const o = out.getContext('2d');
      o.imageSmoothingQuality = 'high';
      o.drawImage(cv, 0, 0, 1200, 630);
      const blob = await new Promise(r => out.toBlob(r, 'image/jpeg', 0.9));
      const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result.split(',')[1]); fr.readAsDataURL(blob); });
      return { b64, w: 1200, h: 630, url: URL.createObjectURL(blob) };
    } finally { f.remove(); }
  }
  $('#shareFromHome').addEventListener('click', async () => {
    if (S.dirty && !confirm('封面會依照「已發布」的首頁產生。你有尚未儲存的變更，要先繼續用目前已發布的首頁產生嗎？\n（想反映最新內容，請先按「儲存並發布」，等 1～2 分鐘後再產生）')) return;
    overlay('依首頁第一屏產生封面…', 40);
    try {
      const img = await captureHomeHero();
      if (S.data.site.shareImage) forgetFile(S.data.site.shareImage);
      else if (!S.pending.has(DEFAULT_SHARE)) S.toDelete.add(DEFAULT_SHARE);
      S.data.site.shareImage = stage('share', img);
      markDirty(); renderShare();
      toast('已依首頁第一屏產生封面，記得按「儲存並發布」');
    } catch (e) { console.error(e); toast('產生失敗：' + e.message, true); }
    overlay(false);
  });

  // 產生 index.html 裡 SHARE-META 區塊
  function siteBaseUrl() {
    return location.origin + location.pathname.replace(/admin\/.*$/, '');
  }
  function buildShareMeta() {
    const s = S.data.site;
    const a = v => esc(String(v || '').replace(/\s+/g, ' ').trim());
    const siteName = a(s.title || 'Photography');
    const title = a(s.shareTitle || [s.title || 'Photography', s.subtitle].filter(Boolean).join(' │ '));
    const desc = a(s.shareDescription || s.subtitle) || title;
    const base = siteBaseUrl();
    const img = base + shareImagePath();
    return `<!-- SHARE-META:START（後台「分享預覽」存檔時會自動更新這一段，請勿手動刪除標記） -->
  <title>${title}</title>
  <meta name="description" content="${desc}" />
  <link rel="canonical" href="${base}" />
  <meta property="og:type" content="website" />
  <meta property="og:locale" content="zh_TW" />
  <meta property="og:site_name" content="${siteName}" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${desc}" />
  <meta property="og:url" content="${base}" />
  <meta property="og:image" content="${img}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="${siteName}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="${desc}" />
  <meta name="twitter:image" content="${img}" />
  <!-- SHARE-META:END -->`;
  }
  async function syncShareMeta() {
    const f = await getFile('index.html');
    if (!f || !f.content) return;
    const html = b64ToUtf8(f.content);
    const re = /<!-- SHARE-META:START[\s\S]*?<!-- SHARE-META:END -->/;
    if (!re.test(html)) return;
    const next = html.replace(re, buildShareMeta());
    if (next !== html) await putFile('index.html', utf8ToB64(next), '更新分享預覽資訊', f.sha);
  }
  $$('[data-set]').forEach(el => el.addEventListener('input', () => {
    S.data.site[el.dataset.set] = el.value.trim();
    markDirty();
  }));

  /* =========================================================
     儲存並發布
     ========================================================= */
  $('#btnSave').addEventListener('click', save);
  $('#btnSave2').addEventListener('click', save);
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); save(); }
  });

  async function save() {
    if (!S.dirty) return toast('沒有需要儲存的變更');
    const uploads = [...S.pending.entries()];
    const deletes = [...S.toDelete];
    const total = uploads.length + deletes.length + 1;
    let done = 0;
    const tick = msg => overlay(msg, (++done / total) * 100);
    try {
      // 依序上傳（GitHub 同一分支同時寫入會衝突）
      for (const [path, b64] of uploads) {
        overlay(`上傳照片 ${done + 1} / ${uploads.length}`, (done / total) * 100);
        await putFile(path, b64, `新增照片 ${path}`);
        S.pending.delete(path);
        tick('上傳中…');
      }
      for (const path of deletes) {
        overlay('刪除舊照片…', (done / total) * 100);
        try { await deleteFile(path, `刪除照片 ${path}`); } catch (e) { console.warn('刪除失敗', path, e); }
        S.toDelete.delete(path);
        tick('刪除中…');
      }
      overlay('更新網站資料…', (done / total) * 100);
      const json = JSON.stringify(S.data, null, 2) + '\n';
      let r;
      try { r = await putFile(DATA_PATH, utf8ToB64(json), '更新攝影集資料', S.sha); }
      catch (e) {
        if (e.status !== 409 && e.status !== 422) throw e;
        // sha 過期（例如在別台電腦改過）→ 取最新 sha 後覆寫
        const f = await getFile(DATA_PATH);
        r = await putFile(DATA_PATH, utf8ToB64(json), '更新攝影集資料', f && f.sha);
      }
      S.sha = r.content.sha;
      overlay('更新分享預覽…', 100);
      try { await syncShareMeta(); } catch (e) { console.warn('分享預覽更新失敗', e); }
      overlay(false);
      markDirty(false);
      renderPhotos();
      toast('已發布！GitHub Pages 約 1～2 分鐘後更新');
    } catch (e) {
      console.error(e);
      overlay(false);
      toast('儲存失敗：' + (e.status === 403 || e.status === 401 ? 'Token 沒有寫入權限（Contents: Read and write）' : e.message), true);
    }
  }

  /* ---------- 啟動 ---------- */
  let legacy = null;
  try { legacy = JSON.parse(localStorage.getItem(OLD_CFG_KEY)); } catch (_) {}
  localStorage.removeItem(OLD_CFG_KEY);
  if (loadVault()) showUnlock();
  else {
    showLogin(legacy || {});
    if (legacy) toast('後台已加入密碼保護，請設定一組密碼');
  }
})();
