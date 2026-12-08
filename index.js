/**
 * 美化管理器 (Theme Manager) v2.1 for SillyTavern / TauriTavern
 * - 极致流畅：Blob URL 图片缓存 + DOM 主题列表缓存 + 防抖保存 + 分批增量 + 下一帧切换
 * - 自定义列数：列表 / 1列 / 2列 / 3列 / 4列 自由切换
 * - 多图预览画廊：支持裁剪封面 + 批量直传完整长图 + 列表展开横滑看图 + 多图相册左右切换
 * - 「使用中」移至右侧，彻底不遮挡预览图
 * - 真改名：直接修改酒馆真实美化名
 */

(function () {
    'use strict';

    const EXT_KEY = 'st_theme_manager';
    const LS_KEY = 'st_theme_manager_backup_v1';
    const DB_NAME = 'st_theme_manager_db';
    const DB_STORE = 'previews';
    const PAGE_SIZE = 16;
    const CROP_OUT_W = 800;
    const CROP_OUT_H = 550; // 16:11
    const FULL_IMG_MAX_SIDE = 1280; // 完整图最长边，清晰又省空间

    const DEFAULT_DATA = {
        version: 2,
        viewMode: 'list', // 'list' | 'grid'
        gridCols: 2,      // 1 | 2 | 3 | 4
        collapsed: false,
        groups: [
            { id: 'grp_light', name: '浅色' },
            { id: 'grp_dark', name: '暗黑' },
            { id: 'grp_cute', name: '可爱' },
        ],
        order: [],
        themes: {}, // { [themeName]: { groupId?: string, fav?: boolean } }
    };

    const state = {
        data: structuredClone(DEFAULT_DATA),
        activeGroup: '__all__',
        searchQuery: '',
        searchOpen: false,
        sortMode: false,
        fullscreen: false,
        expandedTheme: null,
        selectedThemes: new Set(),
        // 预览图缓存：themeName -> { dataUrls: string[], blobUrls: string[] }
        previews: new Map(),
        domThemesCache: [],
        filteredList: [],
        renderedCount: 0,
        inlineRootEl: null,
        shellEl: null,
        toastEl: null,
        toastTimer: null,
        saveTimer: null,
        scrollTicking: false,
    };

    /* ======================================================================
       基础工具与防抖持久化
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
            const cols = Number(saved.gridCols);
            state.data = {
                version: 2,
                viewMode: saved.viewMode === 'grid' ? 'grid' : 'list',
                gridCols: [1, 2, 3, 4].includes(cols) ? cols : 2,
                collapsed: Boolean(saved.collapsed),
                groups: Array.isArray(saved.groups) ? saved.groups.filter(g => g && g.id && g.name) : structuredClone(DEFAULT_DATA.groups),
                order: Array.isArray(saved.order) ? [...saved.order] : [],
                themes: saved.themes && typeof saved.themes === 'object' ? { ...saved.themes } : {},
            };
        } else {
            state.data = structuredClone(DEFAULT_DATA);
        }
    }

    function saveData() {
        clearTimeout(state.saveTimer);
        state.saveTimer = setTimeout(() => {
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
        }, 260);
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function getFirstChar(str) {
        const chars = Array.from(String(str ?? '').trim());
        return (chars[0] || 'T').toUpperCase();
    }

    function uid(prefix = 'grp') {
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    }

    function getThemeMeta(name) {
        if (!state.data.themes[name]) state.data.themes[name] = {};
        return state.data.themes[name];
    }

    function getGroupNameById(gid) {
        if (!gid) return '未分组';
        const g = state.data.groups.find(x => x.id === gid);
        return g ? g.name : '未分组';
    }

    function detectIsLightTheme() {
        try {
            const probe = document.querySelector('#user-settings-block') || document.body;
            const bg = getComputedStyle(probe).backgroundColor;
            const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
            if (m) {
                const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
                if (a > 0.15) {
                    const yiq = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
                    return yiq >= 135;
                }
            }
            const c = getComputedStyle(document.body).color;
            const cm = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            if (cm) {
                const yiq = (Number(cm[1]) * 299 + Number(cm[2]) * 587 + Number(cm[3]) * 114) / 1000;
                return yiq < 130;
            }
        } catch { /* ignore */ }
        return true;
    }

    function syncThemeMode() {
        if (!state.shellEl) return;
        const isLight = detectIsLightTheme();
        state.shellEl.classList.toggle('tm-light', isLight);
        state.shellEl.classList.toggle('tm-dark', !isLight);
    }

    function blockDrawerAutoClose(el) {
        if (!el) return;
        const stop = (e) => e.stopPropagation();
        el.addEventListener('click', stop);
        el.addEventListener('mousedown', stop);
        el.addEventListener('pointerdown', stop);
        el.addEventListener('touchstart', stop, { passive: true });
    }

    function showToast(msg) {
        if (!state.toastEl) {
            state.toastEl = document.createElement('div');
            state.toastEl.className = 'tm-toast';
            document.body.appendChild(state.toastEl);
        }
        state.toastEl.textContent = msg;
        state.toastEl.classList.add('tm-show');
        clearTimeout(state.toastTimer);
        state.toastTimer = setTimeout(() => state.toastEl.classList.remove('tm-show'), 2000);
    }

    /* ======================================================================
       IndexedDB 多图预览存储 + Blob URL 高性能缓存
       ====================================================================== */

    function dataUrlToBlobUrl(dataUrl) {
        try {
            const parts = dataUrl.split(',');
            if (parts.length < 2) return dataUrl;
            const mimeMatch = parts[0].match(/:(.*?);/);
            const mime = mimeMatch ? mimeMatch[1] : 'image/webp';
            const bin = atob(parts[1]);
            const arr = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            return URL.createObjectURL(new Blob([arr], { type: mime }));
        } catch {
            return dataUrl;
        }
    }

    function setPreviewCache(themeName, dataUrls) {
        const old = state.previews.get(themeName);
        if (old?.blobUrls) {
            old.blobUrls.forEach(u => {
                if (u.startsWith('blob:')) URL.revokeObjectURL(u);
            });
        }
        const clean = (Array.isArray(dataUrls) ? dataUrls : []).filter(u => typeof u === 'string' && u.startsWith('data:image/'));
        if (clean.length === 0) {
            state.previews.delete(themeName);
            return;
        }
        const blobUrls = clean.map(dataUrlToBlobUrl);
        state.previews.set(themeName, { dataUrls: clean, blobUrls });
    }

    function getPreviewUrls(themeName) {
        return state.previews.get(themeName)?.blobUrls || [];
    }

    function getPreviewDataUrls(themeName) {
        return state.previews.get(themeName)?.dataUrls || [];
    }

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
                const v = vals[idx];
                if (typeof v === 'string' && v.startsWith('data:image/')) {
                    setPreviewCache(String(k), [v]);
                } else if (Array.isArray(v) && v.length > 0) {
                    setPreviewCache(String(k), v);
                }
            });
        } catch (err) {
            console.warn('[ThemeManager] IndexedDB load failed:', err);
        }
    }

    async function saveThemePreviews(themeName, dataUrls) {
        const clean = (Array.isArray(dataUrls) ? dataUrls : []).filter(u => typeof u === 'string' && u.startsWith('data:image/'));
        setPreviewCache(themeName, clean);
        try {
            const db = await openDB();
            const tx = db.transaction(DB_STORE, 'readwrite');
            if (clean.length === 0) {
                tx.objectStore(DB_STORE).delete(themeName);
            } else {
                tx.objectStore(DB_STORE).put(clean, themeName);
            }
            await new Promise((res, rej) => {
                tx.oncomplete = res;
                tx.onerror = () => rej(tx.error);
            });
        } catch (err) {
            console.warn('[ThemeManager] IndexedDB save failed:', err);
        }
    }

    function compressFullImage(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('读取图片失败'));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('图片格式不支持'));
                img.onload = () => {
                    let { width, height } = img;
                    if (width > FULL_IMG_MAX_SIDE || height > FULL_IMG_MAX_SIDE) {
                        if (width >= height) {
                            height = Math.round((height * FULL_IMG_MAX_SIDE) / width);
                            width = FULL_IMG_MAX_SIDE;
                        } else {
                            width = Math.round((width * FULL_IMG_MAX_SIDE) / height);
                            height = FULL_IMG_MAX_SIDE;
                        }
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'high';
                    ctx.drawImage(img, 0, 0, width, height);
                    let dataUrl = canvas.toDataURL('image/webp', 0.86);
                    if (!dataUrl.startsWith('data:image/webp')) {
                        dataUrl = canvas.toDataURL('image/jpeg', 0.88);
                    }
                    resolve(dataUrl);
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        });
    }

    /* ======================================================================
       酒馆主题读取（带缓存）、秒响应切换与【真改名】
       ====================================================================== */

    function getThemeSelect() {
        return document.getElementById('themes');
    }

    function refreshDomThemesCache() {
        const select = getThemeSelect();
        if (!select) {
            state.domThemesCache = [];
            return state.domThemesCache;
        }
        const list = [];
        for (const opt of select.options) {
            if (opt.value) list.push(opt.value);
        }
        state.domThemesCache = list;
        return list;
    }

    function getAllThemes() {
        if (state.domThemesCache.length === 0) refreshDomThemesCache();
        return state.domThemesCache;
    }

    function getCurrentTheme() {
        const select = getThemeSelect();
        return select ? select.value : '';
    }

    function getOrderedThemes() {
        const domThemes = getAllThemes();
        const domSet = new Set(domThemes);

        const ordered = state.data.order.filter(name => domSet.has(name));
        const orderedSet = new Set(ordered);
        for (const name of domThemes) {
            if (!orderedSet.has(name)) ordered.push(name);
        }

        if (ordered.length !== state.data.order.length || ordered.some((v, i) => v !== state.data.order[i])) {
            state.data.order = ordered;
            saveData();
        }
        return ordered;
    }

    function applyTheme(themeName) {
        const select = getThemeSelect();
        if (!select) {
            showToast('未找到酒馆主题选择器');
            return false;
        }
        const prev = select.value;
        if (prev === themeName) {
            showToast(`正在使用：${themeName}`);
            return true;
        }

        // 先立刻更新卡片高亮与 Toast，下一帧再触发酒馆全页重算，体感丝滑不顿卡！
        updateCurrentCardHighlight(prev, themeName);
        showToast(`已切换：${themeName}`);

        requestAnimationFrame(() => {
            select.value = themeName;
            if (window.jQuery) {
                window.jQuery(select).trigger('change');
            } else {
                select.dispatchEvent(new Event('change', { bubbles: true }));
            }
            setTimeout(syncThemeMode, 160);
        });
        return true;
    }

    function updateCurrentCardHighlight(prevName, nextName) {
        if (!state.shellEl) return;
        const container = state.shellEl.querySelector('#tm-items');
        if (!container) return;

        if (prevName && prevName !== nextName) {
            const prevCard = findCardEl(container, prevName);
            if (prevCard) {
                prevCard.classList.remove('tm-current');
                prevCard.querySelector('.tm-current-pill')?.remove();
            }
        }
        const nextCard = findCardEl(container, nextName);
        if (nextCard) {
            nextCard.classList.add('tm-current');
            if (!nextCard.querySelector('.tm-current-pill')) {
                const slot = nextCard.querySelector('.tm-current-slot');
                if (slot) slot.insertAdjacentHTML('afterbegin', '<span class="tm-current-pill">使用中</span>');
            }
        }
    }

    function findCardEl(container, themeName) {
        const cards = container.querySelectorAll('.tm-card');
        for (const c of cards) {
            if (c.dataset.theme === themeName) return c;
        }
        return null;
    }

    async function renameThemeReal(oldName, rawNewName) {
        const newName = rawNewName.trim().replace(/[\\/:*?"<>|]/g, '').trim();
        if (!newName) {
            showToast('名称不能为空或仅含非法字符');
            return false;
        }
        if (newName === oldName) return true;

        if (getAllThemes().includes(newName)) {
            showToast('已存在同名的美化主题，换个名字吧');
            return false;
        }

        const ctx = getSTContext();
        const headers = typeof ctx?.getRequestHeaders === 'function'
            ? ctx.getRequestHeaders()
            : { 'Content-Type': 'application/json' };

        let puModule = null;
        let themeObj = null;

        try {
            puModule = await import('/scripts/power-user.js');
            if (Array.isArray(puModule?.themes)) {
                themeObj = puModule.themes.find(t => t && t.name === oldName) || null;
            }
        } catch (err) {
            console.warn('[ThemeManager] import power-user.js fallback:', err);
        }

        if (!themeObj) {
            try {
                const res = await fetch('/api/settings/get', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({}),
                });
                if (res.ok) {
                    const data = await res.json();
                    if (Array.isArray(data?.themes)) {
                        themeObj = data.themes.find(t => t && t.name === oldName) || null;
                    }
                }
            } catch (err) {
                console.warn('[ThemeManager] /api/settings/get failed:', err);
            }
        }

        if (!themeObj) {
            showToast('读取原美化数据失败，无法真改名');
            return false;
        }

        const newThemeObj = { ...JSON.parse(JSON.stringify(themeObj)), name: newName };
        const saveRes = await fetch('/api/themes/save', {
            method: 'POST',
            headers,
            body: JSON.stringify(newThemeObj),
        });
        if (!saveRes.ok) {
            showToast(`保存新名称失败 (${saveRes.status})`);
            return false;
        }

        const delRes = await fetch('/api/themes/delete', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: oldName }),
        });
        if (!delRes.ok && delRes.status !== 404) {
            showToast('新主题已保存，但旧文件删除失败，请刷新确认');
        }

        if (puModule) {
            if (Array.isArray(puModule.themes)) {
                const idx = puModule.themes.findIndex(t => t && t.name === oldName);
                if (idx >= 0) puModule.themes[idx] = newThemeObj;
                else puModule.themes.push(newThemeObj);
            }
            if (puModule.power_user && puModule.power_user.theme === oldName) {
                puModule.power_user.theme = newName;
                if (typeof ctx?.saveSettingsDebounced === 'function') ctx.saveSettingsDebounced();
            }
        }

        const select = getThemeSelect();
        if (select) {
            const wasSelected = select.value === oldName;
            for (const opt of select.options) {
                if (opt.value === oldName) {
                    opt.value = newName;
                    opt.textContent = newName;
                    break;
                }
            }
            if (wasSelected) select.value = newName;
        }
        refreshDomThemesCache();

        const orderIdx = state.data.order.indexOf(oldName);
        if (orderIdx >= 0) state.data.order[orderIdx] = newName;
        if (state.data.themes[oldName]) {
            state.data.themes[newName] = { ...state.data.themes[oldName] };
            delete state.data.themes[oldName];
        }
        if (state.expandedTheme === oldName) state.expandedTheme = newName;
        if (state.selectedThemes.has(oldName)) {
            state.selectedThemes.delete(oldName);
            state.selectedThemes.add(newName);
        }
        saveData();

        const oldImgs = getPreviewDataUrls(oldName);
        if (oldImgs.length > 0) {
            await saveThemePreviews(newName, [...oldImgs]);
            await saveThemePreviews(oldName, []);
        }

        renderAll();
        showToast(`已改名为：${newName} ✨`);
        return true;
    }

    /* ======================================================================
       主界面注入
       ====================================================================== */

    function injectInlineManager() {
        if (document.getElementById('tm-inline-root')) return true;
        const select = getThemeSelect();
        if (!select) return false;

        const anchor = select.closest('.flex-container') || select.parentElement;
        if (!anchor) return false;

        refreshDomThemesCache();

        const root = document.createElement('div');
        root.id = 'tm-inline-root';
        root.innerHTML = `
            <div class="tm-shell tm-light ${state.data.collapsed ? 'tm-collapsed' : ''}" id="tm-shell">
                <div class="tm-header">
                    <div class="tm-header-left" data-act="toggle-collapse" title="展开/收起美化管理器">
                        <button type="button" class="tm-exit-fs-btn" data-act="exit-fullscreen" title="退出全屏">
                            <i class="fa-solid fa-arrow-left"></i> 退出
                        </button>
                        <i class="fa-solid fa-chevron-down tm-collapse-caret"></i>
                        <span class="tm-header-title">美化管理</span>
                        <span class="tm-header-count" id="tm-total-count"></span>
                    </div>
                    <div class="tm-header-actions">
                        <button type="button" class="tm-icon-btn" data-act="toggle-search" title="搜索">
                            <i class="fa-solid fa-magnifying-glass"></i>
                        </button>
                        <button type="button" class="tm-icon-btn" data-act="toggle-view" title="切换列表/画廊">
                            <i class="fa-solid fa-border-all"></i>
                        </button>
                        <button type="button" class="tm-icon-btn tm-cols-btn" data-act="cycle-cols" title="切换列数" style="display:none;">
                            2列
                        </button>
                        <button type="button" class="tm-icon-btn" data-act="toggle-sort" title="整理排序">
                            <i class="fa-solid fa-arrow-up-wide-short"></i>
                            <span class="tm-sort-label">整理</span>
                        </button>
                        <button type="button" class="tm-icon-btn" data-act="toggle-fullscreen" title="全屏/还原">
                            <i class="fa-solid fa-expand"></i>
                        </button>
                        <button type="button" class="tm-icon-btn" data-act="open-menu" title="更多">
                            <i class="fa-solid fa-ellipsis-vertical"></i>
                        </button>
                    </div>
                </div>

                <div class="tm-search-wrap tm-collapsible" id="tm-search-wrap">
                    <div class="tm-search-box">
                        <i class="fa-solid fa-magnifying-glass" style="opacity:.5;font-size:12.5px;"></i>
                        <input type="text" id="tm-search-input" placeholder="搜索美化名称…" autocomplete="off" />
                        <button type="button" class="tm-search-clear" id="tm-search-clear" title="清空">
                            <i class="fa-solid fa-circle-xmark"></i>
                        </button>
                    </div>
                </div>

                <div class="tm-groups-bar tm-collapsible" id="tm-groups-bar"></div>

                <div class="tm-sort-banner tm-collapsible" id="tm-sort-banner">
                    <span><i class="fa-solid fa-hand-pointer"></i> 拖抓手/点箭头排序，点卡片多选移分组</span>
                    <button type="button" class="tm-btn tm-btn-primary" style="height:26px;padding:0 10px;font-size:11.5px;" data-act="toggle-sort">完成</button>
                </div>

                <div class="tm-body tm-collapsible" id="tm-body">
                    <div class="tm-items tm-view-list" id="tm-items"></div>
                </div>

                <div class="tm-batch-bar tm-collapsible" id="tm-batch-bar">
                    <span id="tm-batch-info" style="font-size:12.5px;font-weight:600;">已选 0 项</span>
                    <div style="display:flex;gap:7px;">
                        <button type="button" class="tm-btn" data-act="batch-select-all">全选</button>
                        <button type="button" class="tm-btn tm-btn-primary" data-act="batch-move">移至分组</button>
                    </div>
                </div>

                <input type="file" id="tm-file-single" accept="image/*" style="display:none;" />
                <input type="file" id="tm-file-multi" accept="image/*" multiple style="display:none;" />
                <input type="file" id="tm-import-input" accept=".json,application/json" style="display:none;" />
            </div>
        `;

        anchor.insertAdjacentElement('afterend', root);
        state.inlineRootEl = root;
        state.shellEl = root.querySelector('#tm-shell');
        blockDrawerAutoClose(state.shellEl);

        bindShellEvents();
        syncThemeMode();
        renderAll();

        select.addEventListener('change', () => {
            const cur = getCurrentTheme();
            const container = state.shellEl.querySelector('#tm-items');
            if (container) {
                container.querySelectorAll('.tm-card.tm-current').forEach(c => {
                    if (c.dataset.theme !== cur) {
                        c.classList.remove('tm-current');
                        c.querySelector('.tm-current-pill')?.remove();
                    }
                });
                updateCurrentCardHighlight(null, cur);
            }
            setTimeout(syncThemeMode, 160);
        });

        let moTimer = null;
        const mo = new MutationObserver(() => {
            clearTimeout(moTimer);
            moTimer = setTimeout(() => {
                refreshDomThemesCache();
                renderAll();
            }, 180);
        });
        mo.observe(select, { childList: true });

        return true;
    }

    function bindShellEvents() {
        const shell = state.shellEl;

        shell.querySelectorAll('[data-act]').forEach(el => {
            el.addEventListener('click', (e) => {
                e.stopPropagation();
                handleTopAction(el.dataset.act);
            });
        });

        const searchInput = shell.querySelector('#tm-search-input');
        const searchClear = shell.querySelector('#tm-search-clear');
        let searchTimer = null;
        searchInput.addEventListener('input', () => {
            const val = searchInput.value.trim();
            searchClear.classList.toggle('tm-show', val.length > 0);
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => {
                state.searchQuery = val;
                renderContent(true);
            }, 140);
        });
        searchClear.addEventListener('click', () => {
            state.searchQuery = '';
            searchInput.value = '';
            searchClear.classList.remove('tm-show');
            searchInput.focus();
            renderContent(true);
        });

        shell.querySelector('#tm-groups-bar').addEventListener('click', (e) => {
            if (e.target.closest('[data-add-group]')) {
                openGroupManagerModal();
                return;
            }
            const pill = e.target.closest('[data-gid]');
            if (pill) {
                state.activeGroup = pill.dataset.gid;
                state.expandedTheme = null;
                renderGroupsBar();
                renderContent(true);
            }
        });

        const body = shell.querySelector('#tm-body');
        body.addEventListener('scroll', () => {
            if (state.scrollTicking) return;
            state.scrollTicking = true;
            requestAnimationFrame(() => {
                state.scrollTicking = false;
                if (state.renderedCount < state.filteredList.length) {
                    if (body.scrollTop + body.clientHeight >= body.scrollHeight - 200) {
                        appendNextBatch();
                    }
                }
            });
        }, { passive: true });

        const itemsEl = shell.querySelector('#tm-items');
        itemsEl.addEventListener('click', handleItemsClick);
        itemsEl.addEventListener('pointerdown', handleItemsPointerDown);

        shell.querySelector('#tm-import-input').addEventListener('change', handleImportBackup);

        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const topModal = document.querySelector('.tm-lightbox, .tm-portal-backdrop');
            if (topModal) topModal.remove();
            else if (state.fullscreen) toggleFullscreen(false);
        });
    }

    /* ======================================================================
       顶部按钮与列数切换
       ====================================================================== */

    function toggleFullscreen(force) {
        const next = typeof force === 'boolean' ? force : !state.fullscreen;
        if (next === state.fullscreen) return;
        state.fullscreen = next;

        if (state.fullscreen) {
            if (state.data.collapsed) {
                state.data.collapsed = false;
                state.shellEl.classList.remove('tm-collapsed');
            }
            document.body.appendChild(state.shellEl);
        } else if (state.inlineRootEl) {
            state.inlineRootEl.appendChild(state.shellEl);
        }

        state.shellEl.classList.toggle('tm-fullscreen', state.fullscreen);
        const icon = state.shellEl.querySelector('[data-act="toggle-fullscreen"] i');
        if (icon) icon.className = state.fullscreen ? 'fa-solid fa-compress' : 'fa-solid fa-expand';
    }

    function applyGridColsStyle() {
        const container = state.shellEl?.querySelector('#tm-items');
        if (!container) return;
        const cols = state.data.gridCols || 2;
        container.style.setProperty('--tm-cols', String(cols));
        container.classList.remove('tm-cols-1', 'tm-cols-2', 'tm-cols-3', 'tm-cols-4');
        if (state.data.viewMode === 'grid') {
            container.classList.add(`tm-cols-${cols}`);
        }
    }

    function handleTopAction(act) {
        if (act === 'exit-fullscreen') {
            toggleFullscreen(false);
        } else if (act === 'toggle-collapse') {
            if (state.fullscreen) return;
            state.data.collapsed = !state.data.collapsed;
            state.shellEl.classList.toggle('tm-collapsed', state.data.collapsed);
            saveData();
        } else if (act === 'toggle-fullscreen') {
            toggleFullscreen();
        } else if (act === 'toggle-search') {
            if (state.data.collapsed) {
                state.data.collapsed = false;
                state.shellEl.classList.remove('tm-collapsed');
            }
            state.searchOpen = !state.searchOpen;
            state.shellEl.querySelector('#tm-search-wrap').classList.toggle('tm-show', state.searchOpen);
            state.shellEl.querySelector('[data-act="toggle-search"]').classList.toggle('tm-active', state.searchOpen);
            if (state.searchOpen) {
                state.shellEl.querySelector('#tm-search-input').focus();
            } else if (state.searchQuery) {
                state.searchQuery = '';
                state.shellEl.querySelector('#tm-search-input').value = '';
                state.shellEl.querySelector('#tm-search-clear').classList.remove('tm-show');
                renderContent(true);
            }
        } else if (act === 'toggle-view') {
            state.data.viewMode = state.data.viewMode === 'grid' ? 'list' : 'grid';
            state.expandedTheme = null;
            saveData();
            renderHeaderState();
            renderContent(true);
        } else if (act === 'cycle-cols') {
            const next = (state.data.gridCols % 4) + 1; // 1 -> 2 -> 3 -> 4 -> 1
            state.data.gridCols = next;
            saveData();
            renderHeaderState();
            applyGridColsStyle();
            showToast(`已切换为 ${next} 列画廊`);
        } else if (act === 'toggle-sort') {
            if (state.data.collapsed) {
                state.data.collapsed = false;
                state.shellEl.classList.remove('tm-collapsed');
            }
            state.sortMode = !state.sortMode;
            state.selectedThemes.clear();
            state.expandedTheme = null;
            renderHeaderState();
            renderContent(true);
        } else if (act === 'open-menu') {
            openMoreMenu();
        } else if (act === 'batch-select-all') {
            const visible = state.filteredList;
            const allSel = visible.length > 0 && visible.every(t => state.selectedThemes.has(t));
            if (allSel) visible.forEach(t => state.selectedThemes.delete(t));
            else visible.forEach(t => state.selectedThemes.add(t));
            state.shellEl.querySelectorAll('#tm-items .tm-card').forEach(c => {
                c.classList.toggle('tm-selected', state.selectedThemes.has(c.dataset.theme));
            });
            updateBatchBar();
        } else if (act === 'batch-move') {
            if (state.selectedThemes.size === 0) {
                showToast('请先点击勾选要移动的美化');
                return;
            }
            openMoveGroupModal(Array.from(state.selectedThemes));
        }
    }

    /* ======================================================================
       渲染（分批增量 + Blob URL + 使用中右置）
       ====================================================================== */

    function renderAll() {
        if (!state.shellEl) return;
        renderHeaderState();
        renderGroupsBar();
        renderContent(true);
        updateBatchBar();
    }

    function renderHeaderState() {
        const all = getOrderedThemes();
        state.shellEl.querySelector('#tm-total-count').textContent = `(${all.length})`;

        const viewIcon = state.shellEl.querySelector('[data-act="toggle-view"] i');
        viewIcon.className = state.data.viewMode === 'grid' ? 'fa-solid fa-list' : 'fa-solid fa-border-all';

        const colsBtn = state.shellEl.querySelector('[data-act="cycle-cols"]');
        if (colsBtn) {
            colsBtn.style.display = state.data.viewMode === 'grid' ? 'inline-flex' : 'none';
            colsBtn.textContent = `${state.data.gridCols}列`;
        }

        const sortBtn = state.shellEl.querySelector('[data-act="toggle-sort"]');
        sortBtn.classList.toggle('tm-active', state.sortMode);
        sortBtn.querySelector('.tm-sort-label').textContent = state.sortMode ? '完成' : '整理';

        state.shellEl.querySelector('#tm-sort-banner').classList.toggle('tm-show', state.sortMode);
        state.shellEl.querySelector('#tm-batch-bar').classList.toggle('tm-show', state.sortMode);
    }

    function updateBatchBar() {
        const info = state.shellEl?.querySelector('#tm-batch-info');
        if (info) info.textContent = `已选 ${state.selectedThemes.size} 项`;
    }

    function renderGroupsBar() {
        const bar = state.shellEl.querySelector('#tm-groups-bar');
        const allThemes = getOrderedThemes();
        const validIds = new Set(state.data.groups.map(g => g.id));

        if (!['__all__', '__fav__', '__ungrouped__'].includes(state.activeGroup) && !validIds.has(state.activeGroup)) {
            state.activeGroup = '__all__';
        }

        // 单次遍历统计所有分组计数，比之前多次 filter 快 N 倍
        let favCount = 0;
        let ungroupedCount = 0;
        const grpCounts = new Map();
        for (const t of allThemes) {
            const meta = state.data.themes[t];
            if (meta?.fav) favCount++;
            const gid = meta?.groupId;
            if (!gid || !validIds.has(gid)) {
                ungroupedCount++;
            } else {
                grpCounts.set(gid, (grpCounts.get(gid) || 0) + 1);
            }
        }

        const pills = [
            { id: '__all__', label: '全部', count: allThemes.length },
            { id: '__fav__', label: '★ 收藏', count: favCount },
            ...state.data.groups.map(g => ({
                id: g.id,
                label: g.name,
                count: grpCounts.get(g.id) || 0,
            })),
            { id: '__ungrouped__', label: '未分组', count: ungroupedCount },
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
    }

    function computeFilteredThemes() {
        const allThemes = getOrderedThemes();
        const validIds = new Set(state.data.groups.map(g => g.id));
        const q = state.searchQuery.toLowerCase();

        return allThemes.filter(name => {
            const meta = state.data.themes[name] || {};
            if (state.activeGroup === '__fav__' && !meta.fav) return false;
            if (state.activeGroup === '__ungrouped__') {
                if (meta.groupId && validIds.has(meta.groupId)) return false;
            } else if (state.activeGroup !== '__all__' && state.activeGroup !== '__fav__') {
                if (meta.groupId !== state.activeGroup) return false;
            }
            if (q && !name.toLowerCase().includes(q)) return false;
            return true;
        });
    }

    function buildCardHtml(name, idx, totalLen, currentTheme) {
        const meta = state.data.themes[name] || {};
        const isCurrent = name === currentTheme;
        const isSelected = state.selectedThemes.has(name);
        const isExpanded = state.data.viewMode === 'list' && !state.sortMode && state.expandedTheme === name;
        const urls = getPreviewUrls(name);
        const coverUrl = urls[0] || '';
        const imgCount = urls.length;
        const groupLabel = getGroupNameById(meta.groupId);
        const initial = getFirstChar(name);

        const coverHtml = coverUrl
            ? `<img src="${coverUrl}" alt="${escapeHtml(name)}" loading="lazy" decoding="async" />` +
              (imgCount > 1 ? `<span class="tm-img-count">${imgCount}图</span>` : '')
            : `<div class="tm-cover-placeholder">
                   <span class="tm-cover-initial">${escapeHtml(initial)}</span>
                   <span class="tm-cover-upload-hint" data-card-act="upload"><i class="fa-regular fa-image"></i> 传预览图</span>
               </div>`;

        const sortControlsHtml = state.sortMode ? `
            <div class="tm-sort-controls" data-no-card="1">
                <span class="tm-drag-handle" title="拖动排序"><i class="fa-solid fa-grip-vertical"></i></span>
                <div style="display:flex;gap:4px;">
                    <button type="button" class="tm-sort-btn" data-move="top" title="置顶" ${idx === 0 ? 'disabled style="opacity:.35"' : ''}>
                        <i class="fa-solid fa-angles-up"></i>
                    </button>
                    <button type="button" class="tm-sort-btn" data-move="up" title="上移" ${idx === 0 ? 'disabled style="opacity:.35"' : ''}>
                        <i class="fa-solid fa-chevron-up"></i>
                    </button>
                    <button type="button" class="tm-sort-btn" data-move="down" title="下移" ${idx === totalLen - 1 ? 'disabled style="opacity:.35"' : ''}>
                        <i class="fa-solid fa-chevron-down"></i>
                    </button>
                </div>
            </div>
        ` : '';

        if (state.data.viewMode === 'list') {
            return `
                <div class="tm-card ${isCurrent ? 'tm-current' : ''} ${isSelected ? 'tm-selected' : ''} ${isExpanded ? 'tm-expanded' : ''}" data-theme="${escapeHtml(name)}">
                    <div class="tm-list-row">
                        <div class="tm-select-check"><i class="fa-solid fa-check"></i></div>
                        <div class="tm-cover" data-card-act="toggle-expand" title="点击展开预览图">
                            ${coverHtml}
                        </div>
                        <div class="tm-info">
                            <div class="tm-name">${escapeHtml(name)}</div>
                            <div class="tm-meta-row">
                                <div class="tm-meta-left">
                                    <span class="tm-tag">${meta.fav ? '★ ' : ''}${escapeHtml(groupLabel)}</span>
                                    ${imgCount > 0 ? `<span class="tm-tag" style="opacity:.78;"><i class="fa-regular fa-image"></i> ${imgCount}图</span>` : ''}
                                </div>
                            </div>
                        </div>
                        <div class="tm-list-right tm-current-slot">
                            ${isCurrent ? '<span class="tm-current-pill">使用中</span>' : ''}
                            ${state.sortMode ? sortControlsHtml : `
                                <button type="button" class="tm-expand-btn" data-card-act="toggle-expand" title="展开/收起预览图">
                                    <i class="fa-solid fa-chevron-down"></i>
                                </button>
                                <button type="button" class="tm-more-btn" data-card-act="more" title="更多操作">
                                    <i class="fa-solid fa-ellipsis-vertical"></i>
                                </button>
                            `}
                        </div>
                    </div>
                    <div class="tm-list-expand" data-no-card="1">
                        ${isExpanded ? buildListExpandInner(name) : ''}
                    </div>
                </div>
            `;
        }

        return `
            <div class="tm-card ${isCurrent ? 'tm-current' : ''} ${isSelected ? 'tm-selected' : ''}" data-theme="${escapeHtml(name)}">
                <div class="tm-cover" ${coverUrl && !state.sortMode ? 'data-card-act="lightbox-0"' : ''}>
                    ${coverHtml}
                    ${state.sortMode ? '<div class="tm-select-check"><i class="fa-solid fa-check"></i></div>' : ''}
                    ${!state.sortMode ? `
                        <button type="button" class="tm-fav-dot ${meta.fav ? 'tm-is-fav' : ''}" data-card-act="fav" title="收藏">
                            <i class="${meta.fav ? 'fa-solid' : 'fa-regular'} fa-star"></i>
                        </button>
                    ` : ''}
                </div>
                <div class="tm-info">
                    <div class="tm-info-top">
                        <div class="tm-name">${escapeHtml(name)}</div>
                        ${!state.sortMode ? `
                            <button type="button" class="tm-more-btn" data-card-act="more" title="更多操作">
                                <i class="fa-solid fa-ellipsis"></i>
                            </button>
                        ` : ''}
                    </div>
                    <div class="tm-meta-row">
                        <span class="tm-tag">${escapeHtml(groupLabel)}</span>
                        <span class="tm-current-slot">${isCurrent ? '<span class="tm-current-pill">使用中</span>' : ''}</span>
                    </div>
                </div>
                ${sortControlsHtml}
            </div>
        `;
    }

    function buildListExpandInner(name) {
        const meta = state.data.themes[name] || {};
        const urls = getPreviewUrls(name);

        let galleryHtml = '';
        if (urls.length === 0) {
            galleryHtml = `
                <div class="tm-expand-no-img" data-card-act="upload">
                    <i class="fa-regular fa-image" style="font-size:20px;opacity:.55;"></i>
                    <span>还没有预览图，点此上传（支持裁剪或多选整图）</span>
                </div>
            `;
        } else {
            const singleCls = urls.length === 1 ? 'tm-single' : '';
            galleryHtml = `
                <div class="tm-gallery-strip">
                    ${urls.map((u, i) => `
                        <div class="tm-gallery-item ${singleCls}" data-card-act="lightbox" data-img-idx="${i}">
                            <img src="${u}" alt="${escapeHtml(name)} #${i + 1}" decoding="async" />
                            <span class="tm-gallery-badge">${i === 0 ? '封面 ' : ''}${i + 1}/${urls.length}</span>
                        </div>
                    `).join('')}
                </div>
            `;
        }

        return `
            ${galleryHtml}
            <div class="tm-expand-actions">
                <button type="button" class="tm-mini-btn tm-primary" data-card-act="apply">
                    <i class="fa-solid fa-check"></i> 应用
                </button>
                <button type="button" class="tm-mini-btn" data-card-act="upload">
                    <i class="fa-solid fa-crop-simple"></i> 裁剪加图
                </button>
                <button type="button" class="tm-mini-btn" data-card-act="upload-multi">
                    <i class="fa-regular fa-images"></i> 批量传整图
                </button>
                ${urls.length > 0 ? `
                    <button type="button" class="tm-mini-btn" data-card-act="manage-imgs">
                        <i class="fa-solid fa-sliders"></i> 管图(${urls.length})
                    </button>
                ` : ''}
                <button type="button" class="tm-mini-btn" data-card-act="rename">
                    <i class="fa-solid fa-pen"></i> 改名
                </button>
                <button type="button" class="tm-mini-btn" data-card-act="move">
                    <i class="fa-regular fa-folder"></i> 分组
                </button>
                <button type="button" class="tm-mini-btn" data-card-act="fav">
                    <i class="${meta.fav ? 'fa-solid' : 'fa-regular'} fa-star"></i> ${meta.fav ? '已藏' : '收藏'}
                </button>
            </div>
        `;
    }

    function renderContent(reset = true) {
        const container = state.shellEl.querySelector('#tm-items');
        container.className = `tm-items tm-view-${state.data.viewMode}${state.sortMode ? ' tm-sorting' : ''}`;
        applyGridColsStyle();

        if (reset) {
            state.filteredList = computeFilteredThemes();
            state.renderedCount = 0;
            container.innerHTML = '';
            state.shellEl.querySelector('#tm-body').scrollTop = 0;
        }

        if (state.filteredList.length === 0) {
            container.innerHTML = `
                <div class="tm-empty">
                    <i class="fa-regular fa-folder-open" style="font-size:26px;opacity:.5;display:block;margin-bottom:8px;"></i>
                    ${state.searchQuery ? '没有找到匹配的美化主题' : '这个分组里还没有美化哦～'}
                </div>
            `;
            return;
        }

        appendNextBatch();
    }

    function appendNextBatch() {
        const container = state.shellEl.querySelector('#tm-items');
        container.querySelector('.tm-load-more')?.remove();

        const list = state.filteredList;
        const start = state.renderedCount;
        const end = Math.min(start + PAGE_SIZE, list.length);
        if (start >= end) return;

        const currentTheme = getCurrentTheme();
        let html = '';
        for (let i = start; i < end; i++) {
            html += buildCardHtml(list[i], i, list.length, currentTheme);
        }
        state.renderedCount = end;

        if (state.renderedCount < list.length) {
            const remain = list.length - state.renderedCount;
            html += `
                <div class="tm-load-more">
                    <button type="button" class="tm-btn" data-load-more="1">
                        加载更多（剩余 ${remain} 套）
                    </button>
                </div>
            `;
        }

        container.insertAdjacentHTML('beforeend', html);
    }

    function refreshSingleCard(themeName) {
        const container = state.shellEl?.querySelector('#tm-items');
        if (!container) return;
        const oldCard = findCardEl(container, themeName);
        if (!oldCard) return;
        const idx = state.filteredList.indexOf(themeName);
        if (idx < 0) return;
        const tmp = document.createElement('div');
        tmp.innerHTML = buildCardHtml(themeName, idx, state.filteredList.length, getCurrentTheme());
        const newCard = tmp.firstElementChild;
        if (newCard) oldCard.replaceWith(newCard);
    }

    /* ======================================================================
       单容器事件委托
       ====================================================================== */

    function handleItemsClick(e) {
        if (e.target.closest('[data-load-more]')) {
            appendNextBatch();
            return;
        }

        const card = e.target.closest('.tm-card');
        if (!card) return;
        const name = card.dataset.theme;

        const moveBtn = e.target.closest('[data-move]');
        if (moveBtn) {
            e.stopPropagation();
            moveThemeInVisibleList(name, moveBtn.dataset.move);
            return;
        }

        const actEl = e.target.closest('[data-card-act]');
        if (actEl) {
            e.stopPropagation();
            const act = actEl.dataset.cardAct;
            if (act === 'more') openThemeActionSheet(name);
            else if (act === 'fav') toggleFav(name);
            else if (act === 'upload') triggerUploadSingleCrop(name);
            else if (act === 'upload-multi') triggerUploadMultipleFull(name);
            else if (act === 'manage-imgs') openImageManagerModal(name);
            else if (act === 'lightbox') openLightbox(name, Number(actEl.dataset.imgIdx) || 0);
            else if (act === 'lightbox-0') {
                // 网格视图：如果有多图点封面直接看相册，单图则切主题或看图，这里直接看图超方便
                if (getPreviewUrls(name).length > 1) openLightbox(name, 0);
                else applyTheme(name);
            }
            else if (act === 'apply') applyTheme(name);
            else if (act === 'rename') openRenameModal(name);
            else if (act === 'move') openMoveGroupModal([name]);
            else if (act === 'toggle-expand') toggleListExpand(card, name);
            return;
        }

        if (e.target.closest('[data-no-card]')) return;

        if (state.sortMode) {
            if (state.selectedThemes.has(name)) state.selectedThemes.delete(name);
            else state.selectedThemes.add(name);
            card.classList.toggle('tm-selected', state.selectedThemes.has(name));
            updateBatchBar();
            return;
        }

        applyTheme(name);
    }

    function toggleListExpand(card, name) {
        if (state.sortMode || state.data.viewMode !== 'list') return;
        const container = state.shellEl.querySelector('#tm-items');
        const wasExpanded = state.expandedTheme === name;

        if (state.expandedTheme && state.expandedTheme !== name) {
            const prevCard = findCardEl(container, state.expandedTheme);
            if (prevCard) {
                prevCard.classList.remove('tm-expanded');
                const box = prevCard.querySelector('.tm-list-expand');
                if (box) box.innerHTML = '';
            }
        }

        if (wasExpanded) {
            state.expandedTheme = null;
            card.classList.remove('tm-expanded');
            const box = card.querySelector('.tm-list-expand');
            if (box) box.innerHTML = '';
        } else {
            state.expandedTheme = name;
            const box = card.querySelector('.tm-list-expand');
            if (box) box.innerHTML = buildListExpandInner(name);
            card.classList.add('tm-expanded');
        }
    }

    function handleItemsPointerDown(e) {
        const handle = e.target.closest('.tm-drag-handle');
        if (!handle || !state.sortMode) return;
        const card = handle.closest('.tm-card');
        if (!card) return;
        startPointerDrag(e, card, card.dataset.theme, state.shellEl.querySelector('#tm-items'));
    }

    /* ======================================================================
       排序（微调 + 指针拖拽）
       ====================================================================== */

    function moveThemeInVisibleList(name, dir) {
        const list = state.filteredList;
        const idx = list.indexOf(name);
        if (idx < 0) return;

        let targetName = null;
        if (dir === 'top' && idx > 0) targetName = list[0];
        else if (dir === 'up' && idx > 0) targetName = list[idx - 1];
        else if (dir === 'down' && idx < list.length - 1) targetName = list[idx + 1];
        if (!targetName || targetName === name) return;

        reorderGlobalOrder(name, targetName, dir === 'down' ? 'after' : 'before');
        const keepCount = Math.max(PAGE_SIZE, state.renderedCount);
        state.filteredList = computeFilteredThemes();
        rerenderUpTo(keepCount);
    }

    function rerenderUpTo(count) {
        const container = state.shellEl.querySelector('#tm-items');
        const body = state.shellEl.querySelector('#tm-body');
        const prevScroll = body.scrollTop;
        container.innerHTML = '';
        state.renderedCount = 0;

        const list = state.filteredList;
        const end = Math.min(count, list.length);
        const currentTheme = getCurrentTheme();
        let html = '';
        for (let i = 0; i < end; i++) {
            html += buildCardHtml(list[i], i, list.length, currentTheme);
        }
        state.renderedCount = end;
        if (state.renderedCount < list.length) {
            html += `
                <div class="tm-load-more">
                    <button type="button" class="tm-btn" data-load-more="1">
                        加载更多（剩余 ${list.length - state.renderedCount} 套）
                    </button>
                </div>
            `;
        }
        container.innerHTML = html;
        body.scrollTop = prevScroll;
    }

    function reorderGlobalOrder(fromName, toName, position = 'before') {
        const order = getOrderedThemes();
        const fromIdx = order.indexOf(fromName);
        if (fromIdx < 0) return;
        order.splice(fromIdx, 1);
        let toIdx = order.indexOf(toName);
        if (toIdx < 0) order.push(fromName);
        else {
            if (position === 'after') toIdx += 1;
            order.splice(toIdx, 0, fromName);
        }
        state.data.order = order;
        saveData();
    }

    function startPointerDrag(e, card, origName, container) {
        e.preventDefault();
        e.stopPropagation();
        card.classList.add('tm-dragging');

        let lastOverCard = null;
        const onMove = (ev) => {
            const el = document.elementFromPoint(ev.clientX, ev.clientY);
            const overCard = el?.closest?.('.tm-card');
            if (lastOverCard && lastOverCard !== overCard) lastOverCard.classList.remove('tm-drag-over');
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
                    const keepCount = Math.max(PAGE_SIZE, state.renderedCount);
                    state.filteredList = computeFilteredThemes();
                    rerenderUpTo(keepCount);
                }
            }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
    }

    /* ======================================================================
       多图上传（裁剪加图 + 批量直传完整图 + 图集管理）
       ====================================================================== */

    function triggerUploadSingleCrop(themeName, { asCover = false, onDone = null } = {}) {
        const input = state.shellEl.querySelector('#tm-file-single');
        input.value = '';
        input.onchange = () => {
            const file = input.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onerror = () => showToast('读取图片失败');
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => showToast('不支持该图片格式');
                img.onload = () => launchCropperUI(img, themeName, { asCover, onDone });
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        };
        input.click();
    }

    function triggerUploadMultipleFull(themeName, onDone = null) {
        const input = state.shellEl.querySelector('#tm-file-multi');
        input.value = '';
        input.onchange = async () => {
            const files = Array.from(input.files || []);
            if (files.length === 0) return;
            showToast(`正在处理 ${files.length} 张预览图…`);
            const existing = [...getPreviewDataUrls(themeName)];
            let added = 0;
            for (const f of files) {
                try {
                    const url = await compressFullImage(f);
                    existing.push(url);
                    added++;
                } catch { /* skip bad file */ }
            }
            if (added > 0) {
                await saveThemePreviews(themeName, existing);
                refreshSingleCard(themeName);
                showToast(`已添加 ${added} 张完整预览图（共 ${existing.length} 张）✨`);
                if (typeof onDone === 'function') onDone();
            } else {
                showToast('图片处理失败');
            }
        };
        input.click();
    }

    function launchCropperUI(img, themeName, { asCover = false, onDone = null } = {}) {
        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">裁剪预览图区域</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="tm-crop-stage" id="tm-crop-stage">
                <canvas id="tm-crop-canvas"></canvas>
                <div class="tm-crop-grid"></div>
            </div>
            <div class="tm-crop-hint">单指拖动选区 · 滑块或双指缩放</div>
            <div class="tm-crop-controls">
                <i class="fa-solid fa-magnifying-glass-minus" style="font-size:12px;opacity:.65;"></i>
                <input type="range" id="tm-crop-zoom" min="1" max="4" step="0.02" value="1" />
                <i class="fa-solid fa-magnifying-glass-plus" style="font-size:12px;opacity:.65;"></i>
                <button type="button" class="tm-mini-btn" id="tm-crop-reset">重置</button>
            </div>
            <div class="tm-modal-footer">
                <button type="button" class="tm-btn" data-close="1">取消</button>
                <button type="button" class="tm-btn tm-btn-primary" id="tm-crop-confirm">保存预览图</button>
            </div>
        `, { center: true });

        const stage = modal.querySelector('#tm-crop-stage');
        const canvas = modal.querySelector('#tm-crop-canvas');
        const zoomInput = modal.querySelector('#tm-crop-zoom');
        const ctx = canvas.getContext('2d');

        canvas.width = CROP_OUT_W;
        canvas.height = CROP_OUT_H;

        const baseScale = Math.max(CROP_OUT_W / img.width, CROP_OUT_H / img.height);
        let zoom = 1;
        let offsetX = 0;
        let offsetY = 0;

        function clampOffsets() {
            const drawW = img.width * baseScale * zoom;
            const drawH = img.height * baseScale * zoom;
            const maxX = Math.max(0, (drawW - CROP_OUT_W) / 2);
            const maxY = Math.max(0, (drawH - CROP_OUT_H) / 2);
            offsetX = Math.max(-maxX, Math.min(maxX, offsetX));
            offsetY = Math.max(-maxY, Math.min(maxY, offsetY));
        }

        function draw() {
            clampOffsets();
            ctx.clearRect(0, 0, CROP_OUT_W, CROP_OUT_H);
            ctx.fillStyle = '#111318';
            ctx.fillRect(0, 0, CROP_OUT_W, CROP_OUT_H);
            const drawW = img.width * baseScale * zoom;
            const drawH = img.height * baseScale * zoom;
            const x = (CROP_OUT_W - drawW) / 2 + offsetX;
            const y = (CROP_OUT_H - drawH) / 2 + offsetY;
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, x, y, drawW, drawH);
        }

        draw();

        const pointers = new Map();
        let lastCenter = null;
        let lastDist = 0;

        function getPinchMetrics() {
            const pts = Array.from(pointers.values());
            return {
                dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
                cx: (pts[0].x + pts[1].x) / 2,
                cy: (pts[0].y + pts[1].y) / 2,
            };
        }

        stage.addEventListener('pointerdown', (e) => {
            stage.setPointerCapture(e.pointerId);
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (pointers.size === 1) lastCenter = { x: e.clientX, y: e.clientY };
            else if (pointers.size === 2) {
                const m = getPinchMetrics();
                lastDist = m.dist;
                lastCenter = { x: m.cx, y: m.cy };
            }
        });

        stage.addEventListener('pointermove', (e) => {
            if (!pointers.has(e.pointerId)) return;
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            const rect = stage.getBoundingClientRect();
            const rx = CROP_OUT_W / Math.max(1, rect.width);
            const ry = CROP_OUT_H / Math.max(1, rect.height);

            if (pointers.size === 1 && lastCenter) {
                offsetX += (e.clientX - lastCenter.x) * rx;
                offsetY += (e.clientY - lastCenter.y) * ry;
                lastCenter = { x: e.clientX, y: e.clientY };
                draw();
            } else if (pointers.size === 2) {
                const m = getPinchMetrics();
                if (lastDist > 0) {
                    zoom = Math.max(1, Math.min(4, zoom * (m.dist / lastDist)));
                    zoomInput.value = zoom.toFixed(2);
                }
                if (lastCenter) {
                    offsetX += (m.cx - lastCenter.x) * rx;
                    offsetY += (m.cy - lastCenter.y) * ry;
                }
                lastDist = m.dist;
                lastCenter = { x: m.cx, y: m.cy };
                draw();
            }
        });

        const endPointer = (e) => {
            pointers.delete(e.pointerId);
            if (pointers.size === 1) {
                const pt = Array.from(pointers.values())[0];
                lastCenter = { x: pt.x, y: pt.y };
            } else {
                lastCenter = null;
                lastDist = 0;
            }
        };
        stage.addEventListener('pointerup', endPointer);
        stage.addEventListener('pointercancel', endPointer);

        stage.addEventListener('wheel', (e) => {
            e.preventDefault();
            zoom = Math.max(1, Math.min(4, zoom + (e.deltaY < 0 ? 0.12 : -0.12)));
            zoomInput.value = zoom.toFixed(2);
            draw();
        }, { passive: false });

        zoomInput.addEventListener('input', () => {
            zoom = parseFloat(zoomInput.value) || 1;
            draw();
        });

        modal.querySelector('#tm-crop-reset').addEventListener('click', () => {
            zoom = 1; offsetX = 0; offsetY = 0; zoomInput.value = '1'; draw();
        });

        modal.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', () => modal.remove()));

        modal.querySelector('#tm-crop-confirm').addEventListener('click', async () => {
            draw();
            let dataUrl = canvas.toDataURL('image/webp', 0.88);
            if (!dataUrl.startsWith('data:image/webp')) {
                dataUrl = canvas.toDataURL('image/jpeg', 0.9);
            }
            const existing = [...getPreviewDataUrls(themeName)];
            if (asCover) existing.unshift(dataUrl);
            else existing.push(dataUrl);
            await saveThemePreviews(themeName, existing);
            modal.remove();
            refreshSingleCard(themeName);
            showToast(`已保存预览图（共 ${existing.length} 张）✨`);
            if (typeof onDone === 'function') onDone();
        });
    }

    function openImageManagerModal(themeName) {
        const renderImgGrid = (modal) => {
            const urls = getPreviewUrls(themeName);
            const grid = modal.querySelector('#tm-mgr-img-grid');
            if (urls.length === 0) {
                grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:24px 10px;opacity:.6;font-size:13px;">还没有上传预览图，点下方按钮添加吧～</div>`;
                return;
            }
            grid.innerHTML = urls.map((u, i) => `
                <div class="tm-mgr-img-card" data-idx="${i}">
                    <img class="tm-mgr-img-thumb" src="${u}" alt="图${i + 1}" data-iact="view" />
                    <div class="tm-mgr-img-bar">
                        <span>${i === 0 ? '★ 封面' : `第 ${i + 1} 张`}</span>
                        <div style="display:flex;gap:4px;">
                            ${i > 0 ? `<button type="button" class="tm-sort-btn" data-iact="cover" title="设为封面" style="width:auto;padding:0 6px;font-size:10.5px;">设封面</button>` : ''}
                            <button type="button" class="tm-sort-btn" data-iact="del" title="删除" style="color:var(--tm-danger);">
                                <i class="fa-regular fa-trash-can"></i>
                            </button>
                        </div>
                    </div>
                </div>
            `).join('');

            grid.querySelectorAll('[data-iact]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const idx = Number(btn.closest('.tm-mgr-img-card').dataset.idx);
                    const act = btn.dataset.iact;
                    if (act === 'view') {
                        openLightbox(themeName, idx);
                    } else if (act === 'cover') {
                        const arr = [...getPreviewDataUrls(themeName)];
                        const [picked] = arr.splice(idx, 1);
                        arr.unshift(picked);
                        await saveThemePreviews(themeName, arr);
                        refreshSingleCard(themeName);
                        renderImgGrid(modal);
                        showToast('已设为封面 ★');
                    } else if (act === 'del') {
                        const arr = [...getPreviewDataUrls(themeName)];
                        arr.splice(idx, 1);
                        await saveThemePreviews(themeName, arr);
                        refreshSingleCard(themeName);
                        renderImgGrid(modal);
                        showToast('已删除该图片');
                    }
                });
            });
        };

        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">管理预览图 · ${escapeHtml(themeName)}</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="tm-mgr-img-grid" id="tm-mgr-img-grid"></div>
            <div style="display:flex;gap:8px;">
                <button type="button" class="tm-btn" id="tm-mgr-add-crop" style="flex:1;">
                    <i class="fa-solid fa-crop-simple"></i> 裁剪添加
                </button>
                <button type="button" class="tm-btn tm-btn-primary" id="tm-mgr-add-multi" style="flex:1;">
                    <i class="fa-regular fa-images"></i> 批量传完整图
                </button>
            </div>
        `, { center: true });

        modal.querySelector('[data-close]').addEventListener('click', () => modal.remove());
        renderImgGrid(modal);

        modal.querySelector('#tm-mgr-add-crop').addEventListener('click', () => {
            modal.remove();
            triggerUploadSingleCrop(themeName, { onDone: () => openImageManagerModal(themeName) });
        });
        modal.querySelector('#tm-mgr-add-multi').addEventListener('click', () => {
            triggerUploadMultipleFull(themeName, () => renderImgGrid(modal));
        });
    }

    /* ======================================================================
       多图相册 Lightbox（支持左右切换）
       ====================================================================== */

    function openLightbox(themeName, startIndex = 0) {
        const urls = getPreviewUrls(themeName);
        if (urls.length === 0) return;

        let idx = Math.max(0, Math.min(startIndex, urls.length - 1));
        const box = document.createElement('div');
        box.className = 'tm-lightbox';
        box.innerHTML = `
            <button type="button" class="tm-lightbox-close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
            <img id="tm-lb-img" src="${urls[idx]}" alt="${escapeHtml(themeName)}" />
            ${urls.length > 1 ? `
                <div class="tm-lightbox-nav">
                    <button type="button" id="tm-lb-prev"><i class="fa-solid fa-chevron-left"></i> 上一张</button>
                    <span id="tm-lb-counter">${idx + 1} / ${urls.length}</span>
                    <button type="button" id="tm-lb-next">下一张 <i class="fa-solid fa-chevron-right"></i></button>
                </div>
            ` : ''}
            <div class="tm-lightbox-caption">${escapeHtml(themeName)}</div>
        `;
        blockDrawerAutoClose(box);

        const update = () => {
            box.querySelector('#tm-lb-img').src = urls[idx];
            const counter = box.querySelector('#tm-lb-counter');
            if (counter) counter.textContent = `${idx + 1} / ${urls.length}`;
        };

        box.querySelector('#tm-lb-prev')?.addEventListener('click', (e) => {
            e.stopPropagation();
            idx = (idx - 1 + urls.length) % urls.length;
            update();
        });
        box.querySelector('#tm-lb-next')?.addEventListener('click', (e) => {
            e.stopPropagation();
            idx = (idx + 1) % urls.length;
            update();
        });

        box.addEventListener('click', (e) => {
            if (e.target === box || e.target.closest('.tm-lightbox-close')) box.remove();
        });
        document.body.appendChild(box);
    }

    /* ======================================================================
       全局浮层（Action Sheet / 真改名 / 分组 / 更多菜单）
       ====================================================================== */

    function openPortalModal(html, { center = false } = {}) {
        document.querySelectorAll('.tm-portal-backdrop').forEach(m => m.remove());
        const isLight = detectIsLightTheme();
        const backdrop = document.createElement('div');
        backdrop.className = `tm-portal-backdrop ${center ? 'tm-center' : ''} ${isLight ? 'tm-light' : 'tm-dark'}`;
        backdrop.innerHTML = `<div class="tm-sheet">${html}</div>`;
        blockDrawerAutoClose(backdrop);
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) backdrop.remove();
        });
        document.body.appendChild(backdrop);
        return backdrop;
    }

    function toggleFav(name) {
        const meta = getThemeMeta(name);
        meta.fav = !meta.fav;
        saveData();
        renderGroupsBar();
        if (state.activeGroup === '__fav__' && !meta.fav) {
            renderContent(true);
        } else {
            refreshSingleCard(name);
        }
        showToast(meta.fav ? '已加入收藏 ★' : '已取消收藏');
    }

    function openThemeActionSheet(name) {
        const meta = state.data.themes[name] || {};
        const imgCount = getPreviewUrls(name).length;

        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">${escapeHtml(name)}</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="tm-action-list">
                <button type="button" class="tm-action-item" data-act="apply">
                    <i class="fa-solid fa-check-circle"></i> <span>应用此美化</span>
                </button>
                <button type="button" class="tm-action-item" data-act="upload-crop">
                    <i class="fa-solid fa-crop-simple"></i> <span>上传并裁剪封面图</span>
                </button>
                <button type="button" class="tm-action-item" data-act="upload-multi">
                    <i class="fa-regular fa-images"></i> <span>批量上传多张完整图（不裁切）</span>
                </button>
                ${imgCount > 0 ? `
                    <button type="button" class="tm-action-item" data-act="view-img">
                        <i class="fa-solid fa-magnifying-glass-plus"></i> <span>查看预览图相册（${imgCount} 张）</span>
                    </button>
                    <button type="button" class="tm-action-item" data-act="manage-imgs">
                        <i class="fa-solid fa-sliders"></i> <span>管理预览图（设封面 / 删除）</span>
                    </button>
                ` : ''}
                <button type="button" class="tm-action-item" data-act="rename">
                    <i class="fa-solid fa-pen"></i> <span>重命名美化（修改真实名称）</span>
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
            btn.addEventListener('click', () => {
                const act = btn.dataset.act;
                modal.remove();
                if (act === 'apply') applyTheme(name);
                else if (act === 'upload-crop') triggerUploadSingleCrop(name, { asCover: true });
                else if (act === 'upload-multi') triggerUploadMultipleFull(name);
                else if (act === 'view-img') openLightbox(name, 0);
                else if (act === 'manage-imgs') openImageManagerModal(name);
                else if (act === 'rename') openRenameModal(name);
                else if (act === 'move') openMoveGroupModal([name]);
                else if (act === 'fav') toggleFav(name);
            });
        });
    }

    function openRenameModal(oldName) {
        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">重命名美化</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <label class="tm-field-label">将直接修改酒馆中的真实美化名称（自动保留分组与预览图）</label>
            <input type="text" class="tm-input" id="tm-rename-input" value="${escapeHtml(oldName)}" maxlength="100" />
            <div class="tm-modal-footer">
                <button type="button" class="tm-btn" data-close="1">取消</button>
                <button type="button" class="tm-btn tm-btn-primary" id="tm-rename-save">确认改名</button>
            </div>
        `, { center: true });

        const input = modal.querySelector('#tm-rename-input');
        const saveBtn = modal.querySelector('#tm-rename-save');
        setTimeout(() => { input.focus(); input.select(); }, 30);

        const doRename = async () => {
            saveBtn.disabled = true;
            saveBtn.textContent = '保存中…';
            const ok = await renameThemeReal(oldName, input.value);
            if (ok) modal.remove();
            else {
                saveBtn.disabled = false;
                saveBtn.textContent = '确认改名';
            }
        };

        modal.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => modal.remove()));
        saveBtn.addEventListener('click', doRename);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doRename(); });
    }

    function openMoveGroupModal(themeNames) {
        const modal = openPortalModal(`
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

    function openGroupManagerModal() {
        const renderList = (modal) => {
            const listEl = modal.querySelector('#tm-grp-list');
            if (state.data.groups.length === 0) {
                listEl.innerHTML = `<div style="text-align:center;padding:16px;opacity:.6;font-size:13px;">还没有自定义分组，在下方新建一个吧～</div>`;
            } else {
                listEl.innerHTML = state.data.groups.map((g, i) => `
                    <div class="tm-group-row" data-gid="${escapeHtml(g.id)}">
                        <span class="tm-group-row-name">${escapeHtml(g.name)}</span>
                        <button type="button" class="tm-sort-btn" data-gact="up" ${i === 0 ? 'disabled style="opacity:.35"' : ''}>
                            <i class="fa-solid fa-chevron-up"></i>
                        </button>
                        <button type="button" class="tm-sort-btn" data-gact="down" ${i === state.data.groups.length - 1 ? 'disabled style="opacity:.35"' : ''}>
                            <i class="fa-solid fa-chevron-down"></i>
                        </button>
                        <button type="button" class="tm-sort-btn" data-gact="rename">
                            <i class="fa-solid fa-pen"></i>
                        </button>
                        <button type="button" class="tm-sort-btn" data-gact="del" style="color:var(--tm-danger);">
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
                        if (!confirm(`确定删除分组「${state.data.groups[idx].name}」？\n里面的美化会安全保留在「未分组」中。`)) return;
                        state.data.groups.splice(idx, 1);
                        Object.values(state.data.themes).forEach(m => {
                            if (m.groupId === gid) delete m.groupId;
                        });
                        if (state.activeGroup === gid) state.activeGroup = '__all__';
                    }
                    saveData();
                    renderList(modal);
                    renderAll();
                });
            });
        };

        const modal = openPortalModal(`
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
        renderList(modal);

        const addGroup = () => {
            const input = modal.querySelector('#tm-new-grp-input');
            const name = input.value.trim();
            if (!name) return;
            state.data.groups.push({ id: uid('grp'), name: name.slice(0, 24) });
            input.value = '';
            saveData();
            renderList(modal);
            renderGroupsBar();
            showToast(`已新建分组「${name}」`);
        };

        modal.querySelector('#tm-new-grp-btn').addEventListener('click', addGroup);
        modal.querySelector('#tm-new-grp-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') addGroup(); });
    }

    function openMoreMenu() {
        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">管理器选项</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <label class="tm-field-label">视图与列数</label>
            <div style="display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap;">
                <button type="button" class="tm-mini-btn ${state.data.viewMode === 'list' ? 'tm-primary' : ''}" data-layout="list">单列列表</button>
                ${[1, 2, 3, 4].map(n => `
                    <button type="button" class="tm-mini-btn ${state.data.viewMode === 'grid' && state.data.gridCols === n ? 'tm-primary' : ''}" data-layout="grid-${n}">画廊 ${n} 列</button>
                `).join('')}
            </div>
            <div class="tm-action-list">
                <button type="button" class="tm-action-item" data-mact="groups">
                    <i class="fa-regular fa-folder-open"></i> <span>管理分组（新建/改名/排序）</span>
                </button>
                <button type="button" class="tm-action-item" data-mact="export">
                    <i class="fa-solid fa-download"></i> <span>导出备份（含分组、排序与多张预览图）</span>
                </button>
                <button type="button" class="tm-action-item" data-mact="import">
                    <i class="fa-solid fa-upload"></i> <span>导入备份 JSON</span>
                </button>
            </div>
        `);

        modal.querySelector('[data-close]').addEventListener('click', () => modal.remove());
        modal.querySelectorAll('[data-layout]').forEach(btn => {
            btn.addEventListener('click', () => {
                const val = btn.dataset.layout;
                if (val === 'list') {
                    state.data.viewMode = 'list';
                } else {
                    state.data.viewMode = 'grid';
                    state.data.gridCols = Number(val.replace('grid-', '')) || 2;
                }
                state.expandedTheme = null;
                saveData();
                modal.remove();
                renderHeaderState();
                renderContent(true);
            });
        });

        modal.querySelectorAll('[data-mact]').forEach(btn => {
            btn.addEventListener('click', () => {
                const act = btn.dataset.mact;
                modal.remove();
                if (act === 'groups') openGroupManagerModal();
                else if (act === 'export') exportBackup();
                else if (act === 'import') state.shellEl.querySelector('#tm-import-input').click();
            });
        });
    }

    function exportBackup() {
        const previewsObj = {};
        state.previews.forEach((v, k) => {
            if (v?.dataUrls?.length) previewsObj[k] = v.dataUrls;
        });
        const payload = {
            app: 'st-theme-manager',
            version: 2,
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
            const cols = Number(parsed.data.gridCols);
            state.data = {
                version: 2,
                viewMode: parsed.data.viewMode === 'grid' ? 'grid' : 'list',
                gridCols: [1, 2, 3, 4].includes(cols) ? cols : 2,
                collapsed: Boolean(parsed.data.collapsed),
                groups: parsed.data.groups,
                order: Array.isArray(parsed.data.order) ? parsed.data.order : [],
                themes: parsed.data.themes && typeof parsed.data.themes === 'object' ? parsed.data.themes : {},
            };
            saveData();

            if (parsed.previews && typeof parsed.previews === 'object') {
                for (const [k, v] of Object.entries(parsed.previews)) {
                    if (typeof v === 'string' && v.startsWith('data:image/')) {
                        await saveThemePreviews(k, [v]);
                    } else if (Array.isArray(v)) {
                        await saveThemePreviews(k, v);
                    }
                }
            }
            renderAll();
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

        if (!injectInlineManager()) {
            let tries = 0;
            const timer = setInterval(() => {
                tries += 1;
                if (injectInlineManager() || tries > 60) {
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
