/**
 * 美化管理器 (Theme Manager) for SillyTavern / TauriTavern
 * 二级管理界面：分组、排序（拖拽+微调）、改名（别名）、上传预览图（自动压缩存 IndexedDB）、双视图切换、备份导入导出
 */

(function () {
    'use strict';

    const EXT_KEY = 'st_theme_manager';
    const LS_KEY = 'st_theme_manager_backup_v1';
    const DB_NAME = 'st_theme_manager_db';
    const DB_STORE = 'previews';
    const MAX_IMG_SIDE = 640;

    // 柔和马卡龙/莫兰迪默认封面渐变
    const COVER_GRADIENTS = [
        'linear-gradient(135deg, #e0e7ff 0%, #f5d0fe 100%)',
        'linear-gradient(135deg, #fce7f3 0%, #ffedd5 100%)',
        'linear-gradient(135deg, #dcfce7 0%, #e0f2fe 100%)',
        'linear-gradient(135deg, #fef3c7 0%, #fce7f3 100%)',
        'linear-gradient(135deg, #e0f2fe 0%, #ede9fe 100%)',
        'linear-gradient(135deg, #f3e8ff 0%, #dbeafe 100%)',
        'linear-gradient(135deg, #ffe4e6 0%, #e0e7ff 100%)',
        'linear-gradient(135deg, #d1fae5 0%, #fef9c3 100%)',
    ];

    const DEFAULT_DATA = {
        version: 1,
        viewMode: 'grid', // 'grid' | 'list'
        groups: [
            { id: 'grp_light', name: '浅色' },
            { id: 'grp_dark', name: '暗黑' },
            { id: 'grp_cute', name: '可爱' },
        ],
        order: [],      // string[] 主题原名排序
        themes: {},     // { [origName]: { alias?: string, groupId?: string, fav?: boolean } }
    };

    // 运行时状态
    let state = {
        data: structuredClone(DEFAULT_DATA),
        activeGroup: '__all__', // '__all__' | '__fav__' | '__ungrouped__' | groupId
        searchQuery: '',
        searchOpen: false,
        sortMode: false,
        selectedThemes: new Set(),
        previews: new Map(), // origName -> dataUrl
        overlayEl: null,
        toastTimer: null,
        draggingTheme: null,
    };

    /* ======================================================================
       工具函数 & 持久化
       ====================================================================== */

    function getSTContext() {
        try {
            return globalThis.SillyTavern?.getContext?.() || null;
        } catch {
            return null;
        }
    }

    function loadData() {
        let saved = null;
        const ctx = getSTContext();
        if (ctx?.extensionSettings?.[EXT_KEY]) {
            saved = ctx.extensionSettings[EXT_KEY];
        } else {
            try {
                const raw = localStorage.getItem(LS_KEY);
                if (raw) saved = JSON.parse(raw);
            } catch { /* ignore */ }
        }

        if (saved && typeof saved === 'object') {
            state.data = {
                version: 1,
                viewMode: saved.viewMode === 'list' ? 'list' : 'grid',
                groups: Array.isArray(saved.groups) ? saved.groups.filter(g => g && g.id && g.name) : structuredClone(DEFAULT_DATA.groups),
                order: Array.isArray(saved.order) ? [...saved.order] : [],
                themes: saved.themes && typeof saved.themes === 'object' ? { ...saved.themes } : {},
            };
        } else {
            state.data = structuredClone(DEFAULT_DATA);
        }
    }

    function saveData() {
        try {
            localStorage.setItem(LS_KEY, JSON.stringify(state.data));
        } catch { /* ignore */ }

        const ctx = getSTContext();
        if (ctx?.extensionSettings) {
            ctx.extensionSettings[EXT_KEY] = JSON.parse(JSON.stringify(state.data));
            if (typeof ctx.saveSettingsDebounced === 'function') {
                ctx.saveSettingsDebounced();
            }
        }
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function hashString(str) {
        let h = 0;
        for (let i = 0; i < str.length; i++) {
            h = ((h << 5) - h) + str.charCodeAt(i);
            h |= 0;
        }
        return Math.abs(h);
    }

    function uid(prefix = 'grp') {
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    }

    function getThemeMeta(origName) {
        if (!state.data.themes[origName]) {
            state.data.themes[origName] = {};
        }
        return state.data.themes[origName];
    }

    function getDisplayName(origName) {
        const alias = state.data.themes[origName]?.alias?.trim();
        return alias || origName;
    }

    /* ======================================================================
       IndexedDB 预览图存储与压缩
       ====================================================================== */

    let dbPromise = null;
    function openDB() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            if (!window.indexedDB) {
                reject(new Error('IndexedDB unavailable'));
                return;
            }
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(DB_STORE)) {
                    db.createObjectStore(DB_STORE);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        return dbPromise;
    }

    async function loadAllPreviews() {
        try {
            const db = await openDB();
            const tx = db.transaction(DB_STORE, 'readonly');
            const store = tx.objectStore(DB_STORE);
            const keysReq = store.getAllKeys();
            const valsReq = store.getAll();
            await new Promise((res, rej) => {
                tx.oncomplete = res;
                tx.onerror = () => rej(tx.error);
            });
            const keys = keysReq.result || [];
            const vals = valsReq.result || [];
            state.previews.clear();
            keys.forEach((k, idx) => {
                if (typeof vals[idx] === 'string') {
                    state.previews.set(String(k), vals[idx]);
                }
            });
        } catch (err) {
            console.warn('[ThemeManager] IndexedDB load failed:', err);
        }
    }

    async function savePreview(origName, dataUrl) {
        state.previews.set(origName, dataUrl);
        try {
            const db = await openDB();
            const tx = db.transaction(DB_STORE, 'readwrite');
            tx.objectStore(DB_STORE).put(dataUrl, origName);
            await new Promise((res, rej) => {
                tx.oncomplete = res;
                tx.onerror = () => rej(tx.error);
            });
        } catch (err) {
            console.warn('[ThemeManager] IndexedDB save failed:', err);
        }
    }

    async function deletePreview(origName) {
        state.previews.delete(origName);
        try {
            const db = await openDB();
            const tx = db.transaction(DB_STORE, 'readwrite');
            tx.objectStore(DB_STORE).delete(origName);
            await new Promise((res, rej) => {
                tx.oncomplete = res;
                tx.onerror = () => rej(tx.error);
            });
        } catch (err) {
            console.warn('[ThemeManager] IndexedDB delete failed:', err);
        }
    }

    function compressImageFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('读取图片失败'));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('图片格式不支持'));
                img.onload = () => {
                    let { width, height } = img;
                    if (width > MAX_IMG_SIDE || height > MAX_IMG_SIDE) {
                        if (width >= height) {
                            height = Math.round((height * MAX_IMG_SIDE) / width);
                            width = MAX_IMG_SIDE;
                        } else {
                            width = Math.round((width * MAX_IMG_SIDE) / height);
                            height = MAX_IMG_SIDE;
                        }
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);
                    let dataUrl = canvas.toDataURL('image/webp', 0.82);
                    if (!dataUrl.startsWith('data:image/webp')) {
                        dataUrl = canvas.toDataURL('image/jpeg', 0.84);
                    }
                    resolve(dataUrl);
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        });
    }

    /* ======================================================================
       读取与切换酒馆主题
       ====================================================================== */

    function getThemeSelect() {
        return document.getElementById('themes');
    }

    function getAllThemesFromDOM() {
        const select = getThemeSelect();
        if (!select) return [];
        const list = [];
        for (const opt of select.options) {
            if (opt.value) list.push(opt.value);
        }
        return list;
    }

    function getCurrentTheme() {
        const select = getThemeSelect();
        return select ? select.value : '';
    }

    function applyTheme(origName) {
        const select = getThemeSelect();
        if (!select) {
            showToast('未找到酒馆主题选择器');
            return false;
        }
        const exists = Array.from(select.options).some(o => o.value === origName);
        if (!exists) {
            showToast('该主题已不存在');
            return false;
        }
        select.value = origName;
        if (window.jQuery) {
            window.jQuery(select).trigger('change');
        } else {
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        updateEntryCard();
        setTimeout(() => {
            syncOverlayThemeMode();
            renderContent();
        }, 120);
        showToast(`已切换：${getDisplayName(origName)}`);
        return true;
    }

    /**
     * 将 DOM 中实际存在的主题与保存的排序同步
     */
    function getOrderedThemes() {
        const domThemes = getAllThemesFromDOM();
        const domSet = new Set(domThemes);

        // 保留已排序且仍存在的
        const ordered = state.data.order.filter(name => domSet.has(name));
        const orderedSet = new Set(ordered);

        // 追加新出现的主题
        for (const name of domThemes) {
            if (!orderedSet.has(name)) {
                ordered.push(name);
            }
        }

        if (ordered.length !== state.data.order.length || ordered.some((v, i) => v !== state.data.order[i])) {
            state.data.order = ordered;
            saveData();
        }
        return ordered;
    }

    function detectIsLightTheme() {
        try {
            const probe = document.querySelector('#user-settings-block') || document.body;
            const bg = getComputedStyle(probe).backgroundColor;
            const match = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
            if (match) {
                const a = match[4] !== undefined ? parseFloat(match[4]) : 1;
                if (a > 0.15) {
                    const r = Number(match[1]);
                    const g = Number(match[2]);
                    const b = Number(match[3]);
                    const yiq = (r * 299 + g * 587 + b * 114) / 1000;
                    return yiq >= 135;
                }
            }
            const bodyColor = getComputedStyle(document.body).color;
            const cm = bodyColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            if (cm) {
                const yiq = (Number(cm[1]) * 299 + Number(cm[2]) * 587 + Number(cm[3]) * 114) / 1000;
                return yiq < 130; // 深色文字代表浅色主题
            }
        } catch { /* ignore */ }
        return true;
    }

    function syncOverlayThemeMode() {
        if (!state.overlayEl) return;
        const isLight = detectIsLightTheme();
        state.overlayEl.classList.toggle('tm-light', isLight);
        state.overlayEl.classList.toggle('tm-dark', !isLight);
    }

    /* ======================================================================
       设置页入口注入
       ====================================================================== */

    function updateEntryCard() {
        const entry = document.getElementById('tm-settings-entry');
        if (!entry) return;
        const themes = getAllThemesFromDOM();
        const current = getCurrentTheme();
        const badge = entry.querySelector('.tm-entry-badge');
        const sub = entry.querySelector('.tm-entry-sub');
        if (badge) badge.textContent = `${themes.length} 套`;
        if (sub) {
            sub.textContent = current
                ? `当前：${getDisplayName(current)}`
                : '分组 · 排序 · 改名 · 预览图';
        }
    }

    function injectSettingsEntry() {
        if (document.getElementById('tm-settings-entry')) {
            updateEntryCard();
            return true;
        }
        const select = getThemeSelect();
        if (!select) return false;

        // 找到包含 #themes 的整行容器，插在它下方，避免破坏横向 flex
        let anchor = select.closest('.flex-container') || select.parentElement;
        if (!anchor) return false;

        const wrapper = document.createElement('div');
        wrapper.id = 'tm-settings-entry';
        wrapper.innerHTML = `
            <div class="tm-entry-card" role="button" tabindex="0" aria-label="打开美化管理器">
                <div class="tm-entry-left">
                    <div class="tm-entry-icon">
                        <i class="fa-solid fa-palette"></i>
                    </div>
                    <div class="tm-entry-text">
                        <div class="tm-entry-title">美化管理器</div>
                        <div class="tm-entry-sub">分组 · 排序 · 改名 · 预览图</div>
                    </div>
                </div>
                <div class="tm-entry-right">
                    <span class="tm-entry-badge">0 套</span>
                    <i class="fa-solid fa-chevron-right tm-entry-arrow"></i>
                </div>
            </div>
        `;

        wrapper.querySelector('.tm-entry-card').addEventListener('click', openManager);
        wrapper.querySelector('.tm-entry-card').addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openManager();
            }
        });

        anchor.insertAdjacentElement('afterend', wrapper);
        updateEntryCard();

        // 监听主题切换及选项增删
        select.addEventListener('change', updateEntryCard);
        const mo = new MutationObserver(() => {
            updateEntryCard();
            if (state.overlayEl?.classList.contains('tm-open')) {
                renderAll();
            }
        });
        mo.observe(select, { childList: true });
        return true;
    }

    /* ======================================================================
       二级管理器主界面构建
       ====================================================================== */

    function ensureOverlay() {
        if (state.overlayEl) return state.overlayEl;

        const overlay = document.createElement('div');
        overlay.className = 'tm-overlay tm-light';
        overlay.id = 'tm-manager-overlay';
        overlay.innerHTML = `
            <div class="tm-panel" role="dialog" aria-modal="true" aria-label="美化管理器">
                <div class="tm-header">
                    <div class="tm-header-left">
                        <button type="button" class="tm-icon-btn tm-back-btn" data-act="close" title="返回设置">
                            <i class="fa-solid fa-arrow-left"></i>
                        </button>
                        <span class="tm-header-title">美化管理器</span>
                        <span class="tm-header-count" id="tm-total-count"></span>
                    </div>
                    <div class="tm-header-actions">
                        <button type="button" class="tm-icon-btn" data-act="toggle-search" title="搜索主题">
                            <i class="fa-solid fa-magnifying-glass"></i>
                        </button>
                        <button type="button" class="tm-icon-btn" data-act="toggle-view" title="切换视图">
                            <i class="fa-solid fa-list"></i>
                        </button>
                        <button type="button" class="tm-icon-btn" data-act="toggle-sort" title="整理与排序">
                            <i class="fa-solid fa-arrow-up-wide-short"></i>
                            <span class="tm-sort-label">整理</span>
                        </button>
                        <button type="button" class="tm-icon-btn" data-act="open-menu" title="更多设置">
                            <i class="fa-solid fa-ellipsis-vertical"></i>
                        </button>
                    </div>
                </div>

                <div class="tm-search-wrap" id="tm-search-wrap">
                    <div class="tm-search-box">
                        <i class="fa-solid fa-magnifying-glass" style="opacity:.5;font-size:13px;"></i>
                        <input type="text" id="tm-search-input" placeholder="搜索美化名称或原名…" autocomplete="off" />
                        <button type="button" class="tm-search-clear" id="tm-search-clear" title="清空">
                            <i class="fa-solid fa-circle-xmark"></i>
                        </button>
                    </div>
                </div>

                <div class="tm-groups-bar" id="tm-groups-bar"></div>

                <div class="tm-sort-banner" id="tm-sort-banner">
                    <span><i class="fa-solid fa-hand-pointer"></i> 拖动抓手或点箭头排序，点卡片可多选移分组</span>
                    <button type="button" class="tm-btn tm-btn-primary" style="height:28px;padding:0 10px;font-size:12px;" data-act="toggle-sort">完成</button>
                </div>

                <div class="tm-body" id="tm-body">
                    <div class="tm-items tm-view-grid" id="tm-items"></div>
                </div>

                <div class="tm-batch-bar" id="tm-batch-bar">
                    <span id="tm-batch-info" style="font-size:13px;font-weight:600;">已选 0 项</span>
                    <div style="display:flex;gap:8px;">
                        <button type="button" class="tm-btn" data-act="batch-select-all">全选</button>
                        <button type="button" class="tm-btn tm-btn-primary" data-act="batch-move">移至分组</button>
                    </div>
                </div>

                <div class="tm-toast" id="tm-toast"></div>
                <input type="file" id="tm-file-input" accept="image/*" style="display:none;" />
                <input type="file" id="tm-import-input" accept=".json,application/json" style="display:none;" />
            </div>
        `;

        // 点击遮罩关闭（仅桌面端外部）
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeManager();
        });

        // 顶部按钮事件
        overlay.querySelectorAll('[data-act]').forEach(btn => {
            btn.addEventListener('click', () => handleTopAction(btn.dataset.act));
        });

        // 搜索输入
        const searchInput = overlay.querySelector('#tm-search-input');
        const searchClear = overlay.querySelector('#tm-search-clear');
        searchInput.addEventListener('input', () => {
            state.searchQuery = searchInput.value.trim();
            searchClear.classList.toggle('tm-show', state.searchQuery.length > 0);
            renderContent();
        });
        searchClear.addEventListener('click', () => {
            state.searchQuery = '';
            searchInput.value = '';
            searchClear.classList.remove('tm-show');
            searchInput.focus();
            renderContent();
        });

        // 导入备份 JSON
        overlay.querySelector('#tm-import-input').addEventListener('change', handleImportBackup);

        // ESC 关闭
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && overlay.classList.contains('tm-open')) {
                const subModal = overlay.querySelector('.tm-lightbox, .tm-modal-backdrop');
                if (subModal) {
                    subModal.remove();
                } else {
                    closeManager();
                }
            }
        });

        document.body.appendChild(overlay);
        state.overlayEl = overlay;
        return overlay;
    }

    function openManager() {
        ensureOverlay();
        syncOverlayThemeMode();
        state.sortMode = false;
        state.selectedThemes.clear();
        renderAll();
        requestAnimationFrame(() => {
            state.overlayEl.classList.add('tm-open');
        });
    }

    function closeManager() {
        if (!state.overlayEl) return;
        state.overlayEl.classList.remove('tm-open');
        state.sortMode = false;
        state.selectedThemes.clear();
        updateEntryCard();
    }

    function showToast(msg) {
        if (!state.overlayEl) return;
        const el = state.overlayEl.querySelector('#tm-toast');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('tm-show');
        clearTimeout(state.toastTimer);
        state.toastTimer = setTimeout(() => el.classList.remove('tm-show'), 2000);
    }

    /* ======================================================================
       顶部操作
       ====================================================================== */

    function handleTopAction(act) {
        if (act === 'close') {
            closeManager();
        } else if (act === 'toggle-search') {
            state.searchOpen = !state.searchOpen;
            const wrap = state.overlayEl.querySelector('#tm-search-wrap');
            const btn = state.overlayEl.querySelector('[data-act="toggle-search"]');
            wrap.classList.toggle('tm-show', state.searchOpen);
            btn.classList.toggle('tm-active', state.searchOpen);
            if (state.searchOpen) {
                state.overlayEl.querySelector('#tm-search-input').focus();
            } else if (state.searchQuery) {
                state.searchQuery = '';
                state.overlayEl.querySelector('#tm-search-input').value = '';
                state.overlayEl.querySelector('#tm-search-clear').classList.remove('tm-show');
                renderContent();
            }
        } else if (act === 'toggle-view') {
            state.data.viewMode = state.data.viewMode === 'grid' ? 'list' : 'grid';
            saveData();
            renderHeaderState();
            renderContent();
        } else if (act === 'toggle-sort') {
            state.sortMode = !state.sortMode;
            state.selectedThemes.clear();
            renderHeaderState();
            renderContent();
        } else if (act === 'open-menu') {
            openMoreMenu();
        } else if (act === 'batch-select-all') {
            const visible = getFilteredThemes();
            const allSelected = visible.length > 0 && visible.every(t => state.selectedThemes.has(t));
            if (allSelected) {
                visible.forEach(t => state.selectedThemes.delete(t));
            } else {
                visible.forEach(t => state.selectedThemes.add(t));
            }
            renderContent();
            updateBatchBar();
        } else if (act === 'batch-move') {
            if (state.selectedThemes.size === 0) {
                showToast('请先点击勾选要移动的主题');
                return;
            }
            openMoveGroupModal(Array.from(state.selectedThemes));
        }
    }

    /* ======================================================================
       渲染分组、头部状态与主题列表
       ====================================================================== */

    function renderAll() {
        renderHeaderState();
        renderGroupsBar();
        renderContent();
        updateBatchBar();
    }

    function renderHeaderState() {
        if (!state.overlayEl) return;
        const all = getOrderedThemes();
        state.overlayEl.querySelector('#tm-total-count').textContent = `(${all.length})`;

        const viewBtn = state.overlayEl.querySelector('[data-act="toggle-view"] i');
        viewBtn.className = state.data.viewMode === 'grid' ? 'fa-solid fa-list' : 'fa-solid fa-border-all';

        const sortBtn = state.overlayEl.querySelector('[data-act="toggle-sort"]');
        sortBtn.classList.toggle('tm-active', state.sortMode);
        sortBtn.querySelector('.tm-sort-label').textContent = state.sortMode ? '完成' : '整理';

        state.overlayEl.querySelector('#tm-sort-banner').classList.toggle('tm-show', state.sortMode);
        state.overlayEl.querySelector('#tm-batch-bar').classList.toggle('tm-show', state.sortMode);
    }

    function updateBatchBar() {
        if (!state.overlayEl) return;
        const info = state.overlayEl.querySelector('#tm-batch-info');
        if (info) info.textContent = `已选 ${state.selectedThemes.size} 项`;
    }

    function countThemesInGroup(groupKey, allThemes) {
        if (groupKey === '__all__') return allThemes.length;
        if (groupKey === '__fav__') return allThemes.filter(t => state.data.themes[t]?.fav).length;
        const validIds = new Set(state.data.groups.map(g => g.id));
        if (groupKey === '__ungrouped__') {
            return allThemes.filter(t => {
                const gid = state.data.themes[t]?.groupId;
                return !gid || !validIds.has(gid);
            }).length;
        }
        return allThemes.filter(t => state.data.themes[t]?.groupId === groupKey).length;
    }

    function renderGroupsBar() {
        const bar = state.overlayEl.querySelector('#tm-groups-bar');
        const allThemes = getOrderedThemes();

        // 若当前选中的分组已被删，回到全部
        const validIds = new Set(['__all__', '__fav__', '__ungrouped__', ...state.data.groups.map(g => g.id)]);
        if (!validIds.has(state.activeGroup)) {
            state.activeGroup = '__all__';
        }

        const pills = [
            { id: '__all__', label: '全部', count: countThemesInGroup('__all__', allThemes) },
            { id: '__fav__', label: '★ 收藏', count: countThemesInGroup('__fav__', allThemes) },
            ...state.data.groups.map(g => ({
                id: g.id,
                label: g.name,
                count: countThemesInGroup(g.id, allThemes),
            })),
            { id: '__ungrouped__', label: '未分组', count: countThemesInGroup('__ungrouped__', allThemes) },
        ];

        bar.innerHTML = pills.map(p => `
            <button type="button" class="tm-group-pill ${state.activeGroup === p.id ? 'tm-active' : ''}" data-gid="${escapeHtml(p.id)}">
                <span>${escapeHtml(p.label)}</span>
                <span class="tm-pill-count">${p.count}</span>
            </button>
        `).join('') + `
            <button type="button" class="tm-group-pill tm-pill-add" data-add-group="1" title="新建或管理分组">
                <i class="fa-solid fa-plus"></i> 分组
            </button>
        `;

        bar.querySelectorAll('[data-gid]').forEach(btn => {
            btn.addEventListener('click', () => {
                state.activeGroup = btn.dataset.gid;
                renderGroupsBar();
                renderContent();
            });
        });

        bar.querySelector('[data-add-group]')?.addEventListener('click', openGroupManagerModal);
    }

    function getFilteredThemes() {
        const allThemes = getOrderedThemes();
        const validIds = new Set(state.data.groups.map(g => g.id));
        const q = state.searchQuery.toLowerCase();

        return allThemes.filter(origName => {
            const meta = state.data.themes[origName] || {};
            // 分组过滤
            if (state.activeGroup === '__fav__' && !meta.fav) return false;
            if (state.activeGroup === '__ungrouped__') {
                if (meta.groupId && validIds.has(meta.groupId)) return false;
            } else if (state.activeGroup !== '__all__' && state.activeGroup !== '__fav__') {
                if (meta.groupId !== state.activeGroup) return false;
            }
            // 搜索过滤
            if (q) {
                const alias = (meta.alias || '').toLowerCase();
                if (!origName.toLowerCase().includes(q) && !alias.includes(q)) return false;
            }
            return true;
        });
    }

    function getGroupNameById(gid) {
        if (!gid) return '未分组';
        const g = state.data.groups.find(x => x.id === gid);
        return g ? g.name : '未分组';
    }

    function renderContent() {
        const container = state.overlayEl.querySelector('#tm-items');
        container.className = `tm-items tm-view-${state.data.viewMode}${state.sortMode ? ' tm-sorting' : ''}`;

        const list = getFilteredThemes();
        const currentTheme = getCurrentTheme();

        if (list.length === 0) {
            container.innerHTML = `
                <div class="tm-empty" style="grid-column: 1 / -1;">
                    <div class="tm-empty-icon"><i class="fa-regular fa-folder-open"></i></div>
                    <div>${state.searchQuery ? '没有找到匹配的美化主题' : '这个分组里还没有美化哦～'}</div>
                </div>
            `;
            return;
        }

        container.innerHTML = list.map((origName, idx) => {
            const meta = state.data.themes[origName] || {};
            const displayName = getDisplayName(origName);
            const hasAlias = Boolean(meta.alias && meta.alias.trim() && meta.alias.trim() !== origName);
            const isCurrent = origName === currentTheme;
            const isSelected = state.selectedThemes.has(origName);
            const preview = state.previews.get(origName);
            const groupLabel = getGroupNameById(meta.groupId);
            const gradient = COVER_GRADIENTS[hashString(origName) % COVER_GRADIENTS.length];
            const initial = (displayName.trim()[0] || 'T').toUpperCase();

            const coverHtml = preview
                ? `<img src="${preview}" alt="${escapeHtml(displayName)}" loading="lazy" />`
                : `<div class="tm-cover-placeholder" style="background:${gradient};">
                       <span class="tm-cover-initial">${escapeHtml(initial)}</span>
                       <span class="tm-cover-upload-hint"><i class="fa-regular fa-image"></i> 传预览图</span>
                   </div>`;

            const sortControlsHtml = `
                <div class="tm-sort-controls" data-no-card-click="1">
                    <span class="tm-drag-handle" title="拖动排序"><i class="fa-solid fa-grip-vertical"></i></span>
                    <div style="display:flex;gap:4px;">
                        <button type="button" class="tm-sort-btn" data-move="top" title="置顶" ${idx === 0 ? 'disabled style="opacity:.35"' : ''}>
                            <i class="fa-solid fa-angles-up"></i>
                        </button>
                        <button type="button" class="tm-sort-btn" data-move="up" title="上移" ${idx === 0 ? 'disabled style="opacity:.35"' : ''}>
                            <i class="fa-solid fa-chevron-up"></i>
                        </button>
                        <button type="button" class="tm-sort-btn" data-move="down" title="下移" ${idx === list.length - 1 ? 'disabled style="opacity:.35"' : ''}>
                            <i class="fa-solid fa-chevron-down"></i>
                        </button>
                    </div>
                </div>
            `;

            if (state.data.viewMode === 'list') {
                return `
                    <div class="tm-card ${isCurrent ? 'tm-current' : ''} ${isSelected ? 'tm-selected' : ''}" data-theme="${escapeHtml(origName)}">
                        <div class="tm-select-check"><i class="fa-solid fa-check"></i></div>
                        <div class="tm-cover" data-cover-click="1">
                            ${coverHtml}
                            ${isCurrent ? '<span class="tm-badge-current">使用中</span>' : ''}
                        </div>
                        <div class="tm-info">
                            <div class="tm-name">${escapeHtml(displayName)}</div>
                            ${hasAlias ? `<div class="tm-orig-name">原名：${escapeHtml(origName)}</div>` : ''}
                            <div class="tm-meta-row">
                                <span class="tm-tag">${meta.fav ? '★ ' : ''}${escapeHtml(groupLabel)}</span>
                            </div>
                        </div>
                        ${state.sortMode ? sortControlsHtml : `
                            <button type="button" class="tm-more-btn" data-open-actions="1" title="更多操作">
                                <i class="fa-solid fa-ellipsis-vertical"></i>
                            </button>
                        `}
                    </div>
                `;
            }

            return `
                <div class="tm-card ${isCurrent ? 'tm-current' : ''} ${isSelected ? 'tm-selected' : ''}" data-theme="${escapeHtml(origName)}">
                    <div class="tm-cover" data-cover-click="1">
                        ${coverHtml}
                        ${state.sortMode
                            ? '<div class="tm-select-check"><i class="fa-solid fa-check"></i></div>'
                            : (isCurrent ? '<span class="tm-badge-current">使用中</span>' : '')
                        }
                        ${!state.sortMode ? `
                            <button type="button" class="tm-fav-dot ${meta.fav ? 'tm-is-fav' : ''}" data-toggle-fav="1" title="收藏">
                                <i class="${meta.fav ? 'fa-solid' : 'fa-regular'} fa-star"></i>
                            </button>
                        ` : ''}
                    </div>
                    <div class="tm-info">
                        <div class="tm-info-top">
                            <div class="tm-name-wrap">
                                <div class="tm-name">${escapeHtml(displayName)}</div>
                                ${hasAlias ? `<div class="tm-orig-name">${escapeHtml(origName)}</div>` : ''}
                            </div>
                            ${!state.sortMode ? `
                                <button type="button" class="tm-more-btn" data-open-actions="1" title="更多操作">
                                    <i class="fa-solid fa-ellipsis"></i>
                                </button>
                            ` : ''}
                        </div>
                        <div class="tm-meta-row">
                            <span class="tm-tag">${escapeHtml(groupLabel)}</span>
                        </div>
                    </div>
                    ${sortControlsHtml}
                </div>
            `;
        }).join('');

        bindCardEvents(container, list);
    }

    function bindCardEvents(container, visibleList) {
        container.querySelectorAll('.tm-card').forEach(card => {
            const origName = card.dataset.theme;

            // 卡片主体点击
            card.addEventListener('click', (e) => {
                if (e.target.closest('[data-no-card-click], [data-open-actions], [data-toggle-fav]')) return;

                if (state.sortMode) {
                    if (state.selectedThemes.has(origName)) {
                        state.selectedThemes.delete(origName);
                    } else {
                        state.selectedThemes.add(origName);
                    }
                    card.classList.toggle('tm-selected', state.selectedThemes.has(origName));
                    updateBatchBar();
                    return;
                }

                // 如果点了空白封面的“传预览图”提示，直接唤起上传
                if (e.target.closest('.tm-cover-upload-hint')) {
                    e.stopPropagation();
                    triggerUploadPreview(origName);
                    return;
                }

                // 平时点击卡片一键切换主题
                applyTheme(origName);
            });

            // 收藏星标
            card.querySelector('[data-toggle-fav]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleFav(origName);
            });

            // 更多菜单
            card.querySelector('[data-open-actions]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                openThemeActionSheet(origName);
            });

            // 整理模式：上移 / 下移 / 置顶
            card.querySelectorAll('[data-move]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    moveThemeInVisibleList(origName, btn.dataset.move, visibleList);
                });
            });

            // 整理模式：拖拽抓手（支持手机触摸与桌面指针）
            const handle = card.querySelector('.tm-drag-handle');
            if (handle) {
                handle.addEventListener('pointerdown', (e) => startPointerDrag(e, card, origName, container));
            }
        });
    }

    /* ======================================================================
       排序逻辑（按钮微调 + 触摸/指针拖拽）
       ====================================================================== */

    function moveThemeInVisibleList(origName, dir, visibleList) {
        const idx = visibleList.indexOf(origName);
        if (idx < 0) return;

        let targetName = null;
        if (dir === 'top' && idx > 0) {
            targetName = visibleList[0];
        } else if (dir === 'up' && idx > 0) {
            targetName = visibleList[idx - 1];
        } else if (dir === 'down' && idx < visibleList.length - 1) {
            targetName = visibleList[idx + 1];
        }
        if (!targetName || targetName === origName) return;

        reorderGlobalOrder(origName, targetName, dir === 'down' ? 'after' : 'before');
        renderContent();
    }

    function reorderGlobalOrder(fromName, toName, position = 'before') {
        const order = getOrderedThemes();
        const fromIdx = order.indexOf(fromName);
        if (fromIdx < 0) return;
        order.splice(fromIdx, 1);
        let toIdx = order.indexOf(toName);
        if (toIdx < 0) {
            order.push(fromName);
        } else {
            if (position === 'after') toIdx += 1;
            order.splice(toIdx, 0, fromName);
        }
        state.data.order = order;
        saveData();
    }

    function startPointerDrag(e, card, origName, container) {
        e.preventDefault();
        e.stopPropagation();

        state.draggingTheme = origName;
        card.classList.add('tm-dragging');

        let lastOverCard = null;

        const onMove = (ev) => {
            const el = document.elementFromPoint(ev.clientX, ev.clientY);
            const overCard = el?.closest?.('.tm-card');
            if (lastOverCard && lastOverCard !== overCard) {
                lastOverCard.classList.remove('tm-drag-over');
            }
            if (overCard && overCard !== card && container.contains(overCard)) {
                overCard.classList.add('tm-drag-over');
                lastOverCard = overCard;
            } else {
                lastOverCard = null;
            }
        };

        const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);

            card.classList.remove('tm-dragging');
            if (lastOverCard) {
                const targetName = lastOverCard.dataset.theme;
                lastOverCard.classList.remove('tm-drag-over');
                if (targetName && targetName !== origName) {
                    const order = getOrderedThemes();
                    const fromIdx = order.indexOf(origName);
                    const toIdx = order.indexOf(targetName);
                    reorderGlobalOrder(origName, targetName, fromIdx < toIdx ? 'after' : 'before');
                    renderContent();
                }
            }
            state.draggingTheme = null;
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
    }

    /* ======================================================================
       单项主题操作（Action Sheet、改名、上传预览图、移分组、收藏、大图）
       ====================================================================== */

    function toggleFav(origName) {
        const meta = getThemeMeta(origName);
        meta.fav = !meta.fav;
        saveData();
        renderGroupsBar();
        renderContent();
        showToast(meta.fav ? '已加入收藏 ★' : '已取消收藏');
    }

    function triggerUploadPreview(origName) {
        const input = state.overlayEl.querySelector('#tm-file-input');
        input.value = '';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;
            try {
                showToast('正在压缩保存预览图…');
                const dataUrl = await compressImageFile(file);
                await savePreview(origName, dataUrl);
                renderContent();
                showToast('预览图已更新 ✨');
            } catch (err) {
                showToast(err?.message || '上传预览图失败');
            }
        };
        input.click();
    }

    function openLightbox(origName) {
        const src = state.previews.get(origName);
        if (!src) return;
        const panel = state.overlayEl.querySelector('.tm-panel');
        const box = document.createElement('div');
        box.className = 'tm-lightbox';
        box.innerHTML = `
            <button type="button" class="tm-lightbox-close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
            <img src="${src}" alt="${escapeHtml(getDisplayName(origName))}" />
            <div class="tm-lightbox-caption">${escapeHtml(getDisplayName(origName))}</div>
        `;
        box.addEventListener('click', (e) => {
            if (e.target === box || e.target.closest('.tm-lightbox-close')) {
                box.remove();
            }
        });
        panel.appendChild(box);
    }

    function openModal(html, { center = false } = {}) {
        const panel = state.overlayEl.querySelector('.tm-panel');
        panel.querySelectorAll('.tm-modal-backdrop').forEach(m => m.remove());
        const backdrop = document.createElement('div');
        backdrop.className = `tm-modal-backdrop ${center ? 'tm-center' : ''}`;
        backdrop.innerHTML = `<div class="tm-sheet">${html}</div>`;
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) backdrop.remove();
        });
        panel.appendChild(backdrop);
        return backdrop;
    }

    function openThemeActionSheet(origName) {
        const meta = state.data.themes[origName] || {};
        const displayName = getDisplayName(origName);
        const hasPreview = state.previews.has(origName);

        const modal = openModal(`
            <div class="tm-sheet-header">
                <div style="min-width:0;">
                    <div class="tm-sheet-title">${escapeHtml(displayName)}</div>
                    <div class="tm-sheet-sub">原名：${escapeHtml(origName)}</div>
                </div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="tm-action-list">
                <button type="button" class="tm-action-item" data-act="apply">
                    <i class="fa-solid fa-check-circle"></i> <span>应用此美化</span>
                </button>
                <button type="button" class="tm-action-item" data-act="upload">
                    <i class="fa-regular fa-image"></i> <span>${hasPreview ? '更换预览图' : '上传预览图'}</span>
                </button>
                ${hasPreview ? `
                    <button type="button" class="tm-action-item" data-act="view-img">
                        <i class="fa-solid fa-magnifying-glass-plus"></i> <span>查看大图</span>
                    </button>
                    <button type="button" class="tm-action-item tm-danger" data-act="remove-img">
                        <i class="fa-regular fa-trash-can"></i> <span>移除预览图</span>
                    </button>
                ` : ''}
                <button type="button" class="tm-action-item" data-act="rename">
                    <i class="fa-solid fa-pen"></i> <span>修改显示名称</span>
                </button>
                <button type="button" class="tm-action-item" data-act="move">
                    <i class="fa-regular fa-folder"></i> <span>移动到分组（当前：${escapeHtml(getGroupNameById(meta.groupId))}）</span>
                </button>
                <button type="button" class="tm-action-item" data-act="fav">
                    <i class="${meta.fav ? 'fa-solid' : 'fa-regular'} fa-star"></i> <span>${meta.fav ? '取消收藏' : '加入收藏'}</span>
                </button>
            </div>
        `);

        modal.querySelector('[data-close]')?.addEventListener('click', () => modal.remove());
        modal.querySelectorAll('[data-act]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const act = btn.dataset.act;
                modal.remove();
                if (act === 'apply') applyTheme(origName);
                else if (act === 'upload') triggerUploadPreview(origName);
                else if (act === 'view-img') openLightbox(origName);
                else if (act === 'remove-img') {
                    await deletePreview(origName);
                    renderContent();
                    showToast('已移除预览图');
                }
                else if (act === 'rename') openRenameModal(origName);
                else if (act === 'move') openMoveGroupModal([origName]);
                else if (act === 'fav') toggleFav(origName);
            });
        });
    }

    function openRenameModal(origName) {
        const currentAlias = state.data.themes[origName]?.alias || '';
        const modal = openModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">修改显示名称</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <label class="tm-field-label">显示别名（留空恢复原名，不影响酒馆原主题与角色绑定）</label>
            <input type="text" class="tm-input" id="tm-rename-input" value="${escapeHtml(currentAlias)}" placeholder="${escapeHtml(origName)}" maxlength="80" />
            <div class="tm-modal-footer">
                <button type="button" class="tm-btn" data-reset="1">恢复原名</button>
                <button type="button" class="tm-btn tm-btn-primary" data-save="1">保存</button>
            </div>
        `, { center: true });

        const input = modal.querySelector('#tm-rename-input');
        setTimeout(() => { input.focus(); input.select(); }, 30);

        const doSave = (val) => {
            const meta = getThemeMeta(origName);
            const trimmed = val.trim();
            if (!trimmed || trimmed === origName) {
                delete meta.alias;
            } else {
                meta.alias = trimmed;
            }
            saveData();
            modal.remove();
            renderContent();
            updateEntryCard();
            showToast(meta.alias ? `已改名为：${meta.alias}` : '已恢复原名');
        };

        modal.querySelector('[data-close]').addEventListener('click', () => modal.remove());
        modal.querySelector('[data-reset]').addEventListener('click', () => doSave(''));
        modal.querySelector('[data-save]').addEventListener('click', () => doSave(input.value));
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') doSave(input.value);
        });
    }

    function openMoveGroupModal(themeNames) {
        const modal = openModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">移动到分组（${themeNames.length} 项）</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="tm-action-list">
                ${state.data.groups.map(g => `
                    <button type="button" class="tm-action-item" data-target-gid="${escapeHtml(g.id)}">
                        <i class="fa-regular fa-folder"></i> <span>${escapeHtml(g.name)}</span>
                    </button>
                `).join('')}
                <button type="button" class="tm-action-item" data-target-gid="">
                    <i class="fa-regular fa-circle-xmark"></i> <span>移出分组（未分组）</span>
                </button>
            </div>
        `);

        modal.querySelector('[data-close]').addEventListener('click', () => modal.remove());
        modal.querySelectorAll('[data-target-gid]').forEach(btn => {
            btn.addEventListener('click', () => {
                const gid = btn.dataset.targetGid;
                themeNames.forEach(name => {
                    const meta = getThemeMeta(name);
                    if (gid) meta.groupId = gid;
                    else delete meta.groupId;
                });
                saveData();
                state.selectedThemes.clear();
                modal.remove();
                renderAll();
                showToast(gid ? `已移至「${getGroupNameById(gid)}」` : '已移至「未分组」');
            });
        });
    }

    /* ======================================================================
       分组管理 & 备份导入导出
       ====================================================================== */

    function openGroupManagerModal() {
        const renderModalBody = (modal) => {
            const listEl = modal.querySelector('#tm-grp-list');
            if (state.data.groups.length === 0) {
                listEl.innerHTML = `<div style="text-align:center;padding:18px;opacity:.6;font-size:13px;">还没有自定义分组，在下方新建一个吧～</div>`;
            } else {
                listEl.innerHTML = state.data.groups.map((g, i) => `
                    <div class="tm-group-row" data-gid="${escapeHtml(g.id)}">
                        <span class="tm-group-row-name">${escapeHtml(g.name)}</span>
                        <button type="button" class="tm-sort-btn" data-gact="up" title="上移" ${i === 0 ? 'disabled style="opacity:.35"' : ''}>
                            <i class="fa-solid fa-chevron-up"></i>
                        </button>
                        <button type="button" class="tm-sort-btn" data-gact="down" title="下移" ${i === state.data.groups.length - 1 ? 'disabled style="opacity:.35"' : ''}>
                            <i class="fa-solid fa-chevron-down"></i>
                        </button>
                        <button type="button" class="tm-sort-btn" data-gact="rename" title="改名">
                            <i class="fa-solid fa-pen"></i>
                        </button>
                        <button type="button" class="tm-sort-btn" data-gact="del" title="删除" style="color:var(--tm-danger);">
                            <i class="fa-regular fa-trash-can"></i>
                        </button>
                    </div>
                `).join('');
            }

            listEl.querySelectorAll('[data-gact]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const gid = btn.closest('.tm-group-row').dataset.gid;
                    const idx = state.data.groups.findIndex(x => x.id === gid);
                    if (idx < 0) return;
                    const act = btn.dataset.gact;

                    if (act === 'up' && idx > 0) {
                        [state.data.groups[idx - 1], state.data.groups[idx]] = [state.data.groups[idx], state.data.groups[idx - 1]];
                    } else if (act === 'down' && idx < state.data.groups.length - 1) {
                        [state.data.groups[idx + 1], state.data.groups[idx]] = [state.data.groups[idx], state.data.groups[idx + 1]];
                    } else if (act === 'rename') {
                        const nextName = prompt('输入新的分组名称：', state.data.groups[idx].name);
                        if (nextName && nextName.trim()) {
                            state.data.groups[idx].name = nextName.trim().slice(0, 24);
                        }
                    } else if (act === 'del') {
                        const gName = state.data.groups[idx].name;
                        if (!confirm(`确定删除分组「${gName}」？\n里面的主题会安全保留在「未分组」中。`)) return;
                        state.data.groups.splice(idx, 1);
                        Object.values(state.data.themes).forEach(m => {
                            if (m.groupId === gid) delete m.groupId;
                        });
                        if (state.activeGroup === gid) state.activeGroup = '__all__';
                    }
                    saveData();
                    renderModalBody(modal);
                    renderAll();
                });
            });
        };

        const modal = openModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">管理分组</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div id="tm-grp-list"></div>
            <div style="display:flex;gap:8px;margin-top:10px;">
                <input type="text" class="tm-input" id="tm-new-grp-input" placeholder="输入新分组名（如：奶油风）" maxlength="24" />
                <button type="button" class="tm-btn tm-btn-primary" id="tm-new-grp-btn" style="flex-shrink:0;">新建</button>
            </div>
        `, { center: true });

        modal.querySelector('[data-close]').addEventListener('click', () => modal.remove());
        renderModalBody(modal);

        const addGroup = () => {
            const input = modal.querySelector('#tm-new-grp-input');
            const name = input.value.trim();
            if (!name) return;
            state.data.groups.push({ id: uid('grp'), name: name.slice(0, 24) });
            input.value = '';
            saveData();
            renderModalBody(modal);
            renderGroupsBar();
            showToast(`已新建分组「${name}」`);
        };

        modal.querySelector('#tm-new-grp-btn').addEventListener('click', addGroup);
        modal.querySelector('#tm-new-grp-input').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') addGroup();
        });
    }

    function openMoreMenu() {
        const modal = openModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">管理器选项</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="tm-action-list">
                <button type="button" class="tm-action-item" data-mact="groups">
                    <i class="fa-regular fa-folder-open"></i> <span>管理分组（新建/改名/排序）</span>
                </button>
                <button type="button" class="tm-action-item" data-mact="export">
                    <i class="fa-solid fa-download"></i> <span>导出备份（含分组、别名与预览图）</span>
                </button>
                <button type="button" class="tm-action-item" data-mact="import">
                    <i class="fa-solid fa-upload"></i> <span>导入备份 JSON</span>
                </button>
            </div>
        `);

        modal.querySelector('[data-close]').addEventListener('click', () => modal.remove());
        modal.querySelectorAll('[data-mact]').forEach(btn => {
            btn.addEventListener('click', () => {
                const act = btn.dataset.mact;
                modal.remove();
                if (act === 'groups') openGroupManagerModal();
                else if (act === 'export') exportBackup();
                else if (act === 'import') state.overlayEl.querySelector('#tm-import-input').click();
            });
        });
    }

    function exportBackup() {
        const previewsObj = {};
        state.previews.forEach((v, k) => { previewsObj[k] = v; });
        const payload = {
            app: 'st-theme-manager',
            exportedAt: new Date().toISOString(),
            data: state.data,
            previews: previewsObj,
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `theme-manager-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('备份文件已导出 ✨');
    }

    async function handleImportBackup(e) {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
            const text = await file.text();
            const parsed = JSON.parse(text);
            if (!parsed?.data || !Array.isArray(parsed.data.groups)) {
                throw new Error('备份文件格式不正确');
            }
            state.data = {
                version: 1,
                viewMode: parsed.data.viewMode === 'list' ? 'list' : 'grid',
                groups: parsed.data.groups,
                order: Array.isArray(parsed.data.order) ? parsed.data.order : [],
                themes: parsed.data.themes && typeof parsed.data.themes === 'object' ? parsed.data.themes : {},
            };
            saveData();

            if (parsed.previews && typeof parsed.previews === 'object') {
                for (const [k, v] of Object.entries(parsed.previews)) {
                    if (typeof v === 'string' && v.startsWith('data:image/')) {
                        await savePreview(k, v);
                    }
                }
            }
            renderAll();
            updateEntryCard();
            showToast('备份导入成功 ✨');
        } catch (err) {
            showToast(err?.message || '导入失败');
        }
    }

    /* ======================================================================
       启动初始化
       ====================================================================== */

    async function init() {
        loadData();
        await loadAllPreviews();

        // 尝试立即注入，若设置页尚未渲染则重试
        if (!injectSettingsEntry()) {
            let tries = 0;
            const timer = setInterval(() => {
                tries += 1;
                if (injectSettingsEntry() || tries > 60) {
                    clearInterval(timer);
                }
            }, 400);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
