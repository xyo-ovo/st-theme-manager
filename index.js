/**
 * 美化管理器 (Theme Manager) v2.2 for SillyTavern / TauriTavern
 * - 单张完整原图 + 轻量裁剪封面（~20KB），按需加载原图，关窗即释放内存
 * - 「🕒 最近」自动分组（记录最近使用的 15 套美化）
 * - 「系列」合集收纳（二改 / 改色 / 日夜版自动折叠合并，一键弹出切换）
 * - 自定义列数（列表 / 1~4列）、真改名、存储统计与残留清理
 */

(function () {
    'use strict';

    const EXT_KEY = 'st_theme_manager';
    const LS_KEY = 'st_theme_manager_backup_v1';
    const DB_NAME = 'st_theme_manager_db';
    const DB_VERSION = 2;
    const STORE_FULLS = 'previews'; // 存 string[] 高清完整图（按需读取，不常驻内存）
    const STORE_THUMBS = 'thumbs';  // 存 { thumb: dataUrl(~20KB), count: number }（轻量封面常驻）

    const PAGE_SIZE = 16;
    const THUMB_W = 480;
    const THUMB_H = 330; // 16:11 轻量高清小封面
    const RAW_KEEP_MAX_BYTES = 2.5 * 1024 * 1024;
    const FULL_IMG_MAX_WIDTH = 1440;
    const MAX_RECENT = 15;

    const BUILTIN_TABS = {
        __all__: { id: '__all__', label: '全部', canHide: false },
        __ungrouped__: { id: '__ungrouped__', label: '未分组', canHide: true },
        __recent__: { id: '__recent__', label: '🕒 最近', canHide: true },
        __fav__: { id: '__fav__', label: '★ 收藏', canHide: true },
    };

    const DEFAULT_DATA = {
        version: 4,
        viewMode: 'list',      // 'list' | 'grid'
        gridCols: 2,           // 1 | 2 | 3 | 4
        collapsed: false,
        collapseSeries: true,  // 同系列美化自动折叠成合集卡片
        groups: [
            { id: 'grp_light', name: '浅色' },
            { id: 'grp_dark', name: '暗黑' },
            { id: 'grp_cute', name: '可爱' },
        ],
        tabOrder: ['__all__', '__ungrouped__', '__recent__', '__fav__', 'grp_light', 'grp_dark', 'grp_cute'],
        hiddenTabs: [],        // string[] 可隐藏内置标签
        series: [],            // { id: string, name: string }[]
        recent: [],            // string[] 最近使用（最多15套）
        order: [],             // string[]
        themes: {},            // { [name]: { groupId?: string, fav?: boolean, seriesId?: string } }
    };

    const state = {
        data: structuredClone(DEFAULT_DATA),
        activeGroup: '__all__', // '__all__' | '__recent__' | '__fav__' | '__ungrouped__' | groupId
        searchQuery: '',
        searchOpen: false,
        sortMode: false,
        fullscreen: false,
        expandedTheme: null,
        selectedThemes: new Set(),
        // 仅常驻超轻量封面 Blob URL：themeName -> { thumbBlobUrl: string, count: number }
        thumbs: new Map(),
        // 列表展开时临时借用的原图 Blob URLs（收起或切页时释放）
        expandedTempUrls: [],
        domThemesCache: [],
        displayEntries: [], // 渲染条目：{ type: 'theme', name } | { type: 'series', seriesId, seriesName, members: string[] }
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
            const groups = Array.isArray(saved.groups) ? saved.groups.filter(g => g && g.id && g.name) : structuredClone(DEFAULT_DATA.groups);
            state.data = {
                version: 4,
                viewMode: saved.viewMode === 'grid' ? 'grid' : 'list',
                gridCols: [1, 2, 3, 4].includes(cols) ? cols : 2,
                collapsed: Boolean(saved.collapsed),
                collapseSeries: saved.collapseSeries !== false,
                groups,
                tabOrder: Array.isArray(saved.tabOrder) ? [...saved.tabOrder] : ['__all__', '__ungrouped__', '__recent__', '__fav__', ...groups.map(g => g.id)],
                hiddenTabs: Array.isArray(saved.hiddenTabs) ? [...saved.hiddenTabs] : [],
                series: Array.isArray(saved.series) ? saved.series.filter(s => s && s.id && s.name) : [],
                recent: Array.isArray(saved.recent) ? saved.recent.slice(0, MAX_RECENT) : [],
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

    function uid(prefix = 'id') {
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

    function getSeriesById(sid) {
        if (!sid) return null;
        return state.data.series.find(x => x.id === sid) || null;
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

    function getNormalizedTabOrder() {
        const builtinIds = Object.keys(BUILTIN_TABS);
        const groupIds = state.data.groups.map(g => g.id);
        const validSet = new Set([...builtinIds, ...groupIds]);
        const result = [];
        const seen = new Set();

        for (const id of (state.data.tabOrder || [])) {
            if (validSet.has(id) && !seen.has(id)) {
                result.push(id);
                seen.add(id);
            }
        }
        for (const id of [...builtinIds, ...groupIds]) {
            if (!seen.has(id)) {
                result.push(id);
                seen.add(id);
            }
        }
        state.data.tabOrder = result;
        return result;
    }

    function suggestSeriesName(names) {
        if (!names || names.length === 0) return '';
        if (names.length === 1) return names[0].slice(0, 28);
        let prefix = names[0];
        for (let i = 1; i < names.length; i++) {
            const cur = names[i];
            let j = 0;
            while (j < prefix.length && j < cur.length && prefix[j] === cur[j]) j++;
            prefix = prefix.slice(0, j);
            if (!prefix) break;
        }
        prefix = prefix.replace(/[\s\-·•_（(【\[|]+$/g, '').trim();
        if (prefix.length >= 2) return prefix.slice(0, 28);
        return names[0].slice(0, 28);
    }

    function getShortVariantLabel(name, seriesName) {
        if (!seriesName) return name;
        if (name.startsWith(seriesName)) {
            const rest = name.slice(seriesName.length).replace(/^[\s\-·•_（）()【】\[\]|]+/g, '').trim();
            if (rest) return rest;
        }
        return name;
    }

    function recordRecent(themeName) {
        if (!themeName) return;
        const list = state.data.recent.filter(n => n !== themeName);
        list.unshift(themeName);
        state.data.recent = list.slice(0, MAX_RECENT);
        saveData();
    }

    /* ======================================================================
       IndexedDB v2：轻量封面常驻 + 高清完整原图按需加载（极致省内存！）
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

    function revokeBlobUrls(urls) {
        if (!Array.isArray(urls)) return;
        urls.forEach(u => {
            if (typeof u === 'string' && u.startsWith('blob:')) URL.revokeObjectURL(u);
        });
    }

    function setThumbCache(themeName, thumbDataUrl, count) {
        const old = state.thumbs.get(themeName);
        if (old?.thumbBlobUrl?.startsWith('blob:')) {
            URL.revokeObjectURL(old.thumbBlobUrl);
        }
        if (!thumbDataUrl || count <= 0) {
            state.thumbs.delete(themeName);
            return;
        }
        state.thumbs.set(themeName, {
            thumbBlobUrl: dataUrlToBlobUrl(thumbDataUrl),
            count,
        });
    }

    let dbPromise = null;
    function openDB() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            if (!window.indexedDB) {
                reject(new Error('IndexedDB unavailable'));
                return;
            }
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(STORE_FULLS)) {
                    db.createObjectStore(STORE_FULLS);
                }
                if (!db.objectStoreNames.contains(STORE_THUMBS)) {
                    db.createObjectStore(STORE_THUMBS);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        return dbPromise;
    }

    /**
     * 启动时仅加载轻量 thumbs（~20KB/张），不把原图读进内存！
     * 并自动兼容迁移 v1/v2.1 尚未生成 thumbs 的旧记录
     */
    async function loadThumbsOnly() {
        try {
            const db = await openDB();
            const tx = db.transaction([STORE_THUMBS, STORE_FULLS], 'readonly');
            const tStore = tx.objectStore(STORE_THUMBS);
            const fStore = tx.objectStore(STORE_FULLS);
            const tKeysReq = tStore.getAllKeys();
            const tValsReq = tStore.getAll();
            const fKeysReq = fStore.getAllKeys();
            await new Promise((res, rej) => {
                tx.oncomplete = res;
                tx.onerror = () => rej(tx.error);
            });

            state.thumbs.clear();
            const tKeys = tKeysReq.result || [];
            const tVals = tValsReq.result || [];
            const hasThumbSet = new Set();

            tKeys.forEach((k, i) => {
                const key = String(k);
                const v = tVals[i];
                if (v && typeof v.thumb === 'string' && v.count > 0) {
                    setThumbCache(key, v.thumb, v.count);
                    hasThumbSet.add(key);
                }
            });

            // 后台静默为旧版本数据补全小封面（不阻塞首屏）
            const missingKeys = (fKeysReq.result || []).map(String).filter(k => !hasThumbSet.has(k));
            if (missingKeys.length > 0) {
                migrateMissingThumbs(missingKeys);
            }
        } catch (err) {
            console.warn('[ThemeManager] loadThumbsOnly failed:', err);
        }
    }

    async function migrateMissingThumbs(keys) {
        for (const k of keys) {
            try {
                const fulls = await getFullImages(k);
                if (fulls.length > 0) {
                    const thumb = await makeAutoThumbFromDataUrl(fulls[0]);
                    await saveThumbRecord(k, thumb, fulls.length);
                    refreshSingleCard(k);
                }
            } catch { /* ignore */ }
        }
    }

    async function getFullImages(themeName) {
        try {
            const db = await openDB();
            const tx = db.transaction(STORE_FULLS, 'readonly');
            const req = tx.objectStore(STORE_FULLS).get(themeName);
            const val = await new Promise((res, rej) => {
                req.onsuccess = () => res(req.result);
                req.onerror = () => rej(req.error);
            });
            if (typeof val === 'string' && val.startsWith('data:image/')) return [val];
            if (Array.isArray(val)) return val.filter(u => typeof u === 'string' && u.startsWith('data:image/'));
        } catch (err) {
            console.warn('[ThemeManager] getFullImages failed:', err);
        }
        return [];
    }

    async function saveThumbRecord(themeName, thumbDataUrl, count) {
        setThumbCache(themeName, thumbDataUrl, count);
        const db = await openDB();
        const tx = db.transaction(STORE_THUMBS, 'readwrite');
        if (!thumbDataUrl || count <= 0) {
            tx.objectStore(STORE_THUMBS).delete(themeName);
        } else {
            tx.objectStore(STORE_THUMBS).put({ thumb: thumbDataUrl, count }, themeName);
        }
        await new Promise((res, rej) => {
            tx.oncomplete = res;
            tx.onerror = () => rej(tx.error);
        });
    }

    async function saveFullAndThumb(themeName, fullDataUrls, customThumbDataUrl = null) {
        const clean = (Array.isArray(fullDataUrls) ? fullDataUrls : []).filter(u => typeof u === 'string' && u.startsWith('data:image/'));
        const db = await openDB();

        if (clean.length === 0) {
            setThumbCache(themeName, null, 0);
            const tx = db.transaction([STORE_FULLS, STORE_THUMBS], 'readwrite');
            tx.objectStore(STORE_FULLS).delete(themeName);
            tx.objectStore(STORE_THUMBS).delete(themeName);
            await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
            return;
        }

        const thumbUrl = customThumbDataUrl || await makeAutoThumbFromDataUrl(clean[0]);
        setThumbCache(themeName, thumbUrl, clean.length);

        const tx = db.transaction([STORE_FULLS, STORE_THUMBS], 'readwrite');
        tx.objectStore(STORE_FULLS).put(clean, themeName);
        tx.objectStore(STORE_THUMBS).put({ thumb: thumbUrl, count: clean.length }, themeName);
        await new Promise((res, rej) => {
            tx.oncomplete = res;
            tx.onerror = () => rej(tx.error);
        });
    }

    function makeAutoThumbFromDataUrl(dataUrl) {
        return new Promise((resolve) => {
            const img = new Image();
            img.onerror = () => resolve(dataUrl);
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = THUMB_W;
                canvas.height = THUMB_H;
                const ctx = canvas.getContext('2d');
                const scale = Math.max(THUMB_W / img.width, THUMB_H / img.height);
                const dw = img.width * scale;
                const dh = img.height * scale;
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, (THUMB_W - dw) / 2, (THUMB_H - dh) / 2, dw, dh);
                let out = canvas.toDataURL('image/webp', 0.82);
                if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', 0.85);
                resolve(out);
            };
            img.src = dataUrl;
        });
    }

    function prepareFullImageFromFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('读取图片失败'));
            reader.onload = () => {
                const rawDataUrl = reader.result;
                if (file.size <= RAW_KEEP_MAX_BYTES && typeof rawDataUrl === 'string' && rawDataUrl.startsWith('data:image/')) {
                    resolve(rawDataUrl);
                    return;
                }
                const img = new Image();
                img.onerror = () => reject(new Error('图片格式不支持'));
                img.onload = () => {
                    let { width, height } = img;
                    if (width > FULL_IMG_MAX_WIDTH) {
                        height = Math.round((height * FULL_IMG_MAX_WIDTH) / width);
                        width = FULL_IMG_MAX_WIDTH;
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'high';
                    ctx.drawImage(img, 0, 0, width, height);
                    let dataUrl = canvas.toDataURL('image/webp', 0.94);
                    if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/jpeg', 0.95);
                    resolve(dataUrl);
                };
                img.src = rawDataUrl;
            };
            reader.readAsDataURL(file);
        });
    }

    async function computeStorageStats() {
        const db = await openDB();
        const tx = db.transaction([STORE_FULLS, STORE_THUMBS], 'readonly');
        const fKeysReq = tx.objectStore(STORE_FULLS).getAllKeys();
        const fValsReq = tx.objectStore(STORE_FULLS).getAll();
        const tValsReq = tx.objectStore(STORE_THUMBS).getAll();
        await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });

        const domSet = new Set(getAllThemes());
        const fKeys = (fKeysReq.result || []).map(String);
        const fVals = fValsReq.result || [];
        const tVals = tValsReq.result || [];

        let totalBytes = 0;
        let totalImgs = 0;
        const orphanKeys = [];

        fKeys.forEach((k, i) => {
            const v = fVals[i];
            const arr = typeof v === 'string' ? [v] : (Array.isArray(v) ? v : []);
            totalImgs += arr.length;
            arr.forEach(s => { totalBytes += (s.length * 3) / 4; });
            if (!domSet.has(k)) orphanKeys.push(k);
        });
        tVals.forEach(v => {
            if (v?.thumb) totalBytes += (v.thumb.length * 3) / 4;
        });

        return {
            themeCount: fKeys.length,
            totalImgs,
            totalMB: (totalBytes / (1024 * 1024)).toFixed(2),
            orphanKeys,
        };
    }

    async function cleanOrphanImages(orphanKeys) {
        if (!orphanKeys.length) return;
        const db = await openDB();
        const tx = db.transaction([STORE_FULLS, STORE_THUMBS], 'readwrite');
        for (const k of orphanKeys) {
            tx.objectStore(STORE_FULLS).delete(k);
            tx.objectStore(STORE_THUMBS).delete(k);
            setThumbCache(k, null, 0);
        }
        await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    }

    /* ======================================================================
       酒馆主题读取、秒响应切换与【真改名】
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
        recordRecent(themeName);
        if (prev === themeName) {
            showToast(`正在使用：${themeName}`);
            return true;
        }

        updateCurrentCardHighlight(themeName);
        showToast(`已切换：${themeName}`);

        requestAnimationFrame(() => {
            select.value = themeName;
            if (window.jQuery) window.jQuery(select).trigger('change');
            else select.dispatchEvent(new Event('change', { bubbles: true }));
            setTimeout(syncThemeMode, 160);
        });
        return true;
    }

    /**
     * 严格保证全场永远只有唯一 1 个「使用中」徽章
     */
    function updateCurrentCardHighlight(nextName) {
        if (!state.shellEl) return;
        const container = state.shellEl.querySelector('#tm-items');
        if (!container) return;

        container.querySelectorAll('.tm-card').forEach(card => {
            let isCur = false;
            if (card.dataset.seriesId) {
                const entry = state.displayEntries.find(e => e.type === 'series' && e.seriesId === card.dataset.seriesId);
                isCur = Boolean(entry && entry.members.includes(nextName));
            } else if (card.dataset.theme) {
                isCur = card.dataset.theme === nextName;
            }

            card.classList.toggle('tm-current', isCur);
            const slot = card.querySelector('.tm-current-slot');
            if (!slot) return;
            const existingPill = slot.querySelector('.tm-current-pill');
            if (isCur && !existingPill) {
                slot.insertAdjacentHTML('afterbegin', '<span class="tm-current-pill">使用中</span>');
            } else if (!isCur && existingPill) {
                existingPill.remove();
            }
        });
        renderGroupsBar();
    }

    function findCardEl(container, themeName) {
        const cards = container.querySelectorAll('.tm-card[data-theme]');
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
        } catch { /* fallback */ }

        if (!themeObj) {
            try {
                const res = await fetch('/api/settings/get', { method: 'POST', headers, body: JSON.stringify({}) });
                if (res.ok) {
                    const data = await res.json();
                    if (Array.isArray(data?.themes)) themeObj = data.themes.find(t => t && t.name === oldName) || null;
                }
            } catch { /* ignore */ }
        }

        if (!themeObj) {
            showToast('读取原美化数据失败，无法真改名');
            return false;
        }

        const newThemeObj = { ...JSON.parse(JSON.stringify(themeObj)), name: newName };
        const saveRes = await fetch('/api/themes/save', { method: 'POST', headers, body: JSON.stringify(newThemeObj) });
        if (!saveRes.ok) {
            showToast(`保存新名称失败 (${saveRes.status})`);
            return false;
        }

        await fetch('/api/themes/delete', { method: 'POST', headers, body: JSON.stringify({ name: oldName }) }).catch(() => {});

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

        // 迁移 order / recent / meta / 预览图
        const oi = state.data.order.indexOf(oldName);
        if (oi >= 0) state.data.order[oi] = newName;
        state.data.recent = state.data.recent.map(n => (n === oldName ? newName : n));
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

        const oldFulls = await getFullImages(oldName);
        if (oldFulls.length > 0) {
            const db = await openDB();
            const tx = db.transaction(STORE_THUMBS, 'readonly');
            const oldThumbRec = await new Promise(res => {
                const r = tx.objectStore(STORE_THUMBS).get(oldName);
                r.onsuccess = () => res(r.result);
                r.onerror = () => res(null);
            });
            await saveFullAndThumb(newName, oldFulls, oldThumbRec?.thumb || null);
            await saveFullAndThumb(oldName, []);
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
        const cur = getCurrentTheme();
        if (cur && !state.data.recent.includes(cur)) recordRecent(cur);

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
                        <input type="text" id="tm-search-input" placeholder="搜索美化或系列名…" autocomplete="off" />
                        <button type="button" class="tm-search-clear" id="tm-search-clear" title="清空">
                            <i class="fa-solid fa-circle-xmark"></i>
                        </button>
                    </div>
                </div>

                <div class="tm-groups-bar tm-collapsible" id="tm-groups-bar"></div>

                <div class="tm-sort-banner tm-collapsible" id="tm-sort-banner">
                    <span><i class="fa-solid fa-hand-pointer"></i> 拖抓手排序，点卡片多选移分组或设为系列</span>
                    <button type="button" class="tm-btn tm-btn-primary" style="height:26px;padding:0 10px;font-size:11.5px;" data-act="toggle-sort">完成</button>
                </div>

                <div class="tm-body tm-collapsible" id="tm-body">
                    <div class="tm-items tm-view-list" id="tm-items"></div>
                </div>

                <div class="tm-batch-bar tm-collapsible" id="tm-batch-bar">
                    <span id="tm-batch-info" style="font-size:12px;font-weight:600;">已选 0 项</span>
                    <div style="display:flex;gap:6px;">
                        <button type="button" class="tm-btn" data-act="batch-select-all" style="padding:0 9px;">全选</button>
                        <button type="button" class="tm-btn" data-act="batch-series" style="padding:0 9px;">设系列</button>
                        <button type="button" class="tm-btn tm-btn-primary" data-act="batch-move" style="padding:0 10px;">移分组</button>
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
            const next = getCurrentTheme();
            if (next) recordRecent(next);
            updateCurrentCardHighlight(next);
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
                renderContent({ keepScroll: false });
            }, 140);
        });
        searchClear.addEventListener('click', () => {
            state.searchQuery = '';
            searchInput.value = '';
            searchClear.classList.remove('tm-show');
            searchInput.focus();
            renderContent({ keepScroll: false });
        });

        shell.querySelector('#tm-groups-bar').addEventListener('click', (e) => {
            if (e.target.closest('[data-add-group]')) {
                openGroupManagerModal();
                return;
            }
            const pill = e.target.closest('[data-gid]');
            if (pill) {
                state.activeGroup = pill.dataset.gid;
                clearExpandedTempUrls();
                state.expandedTheme = null;
                renderGroupsBar();
                renderContent({ keepScroll: false });
            }
        });

        const body = shell.querySelector('#tm-body');
        body.addEventListener('scroll', () => {
            if (state.scrollTicking) return;
            state.scrollTicking = true;
            requestAnimationFrame(() => {
                state.scrollTicking = false;
                if (state.renderedCount < state.displayEntries.length) {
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

    function clearExpandedTempUrls() {
        revokeBlobUrls(state.expandedTempUrls);
        state.expandedTempUrls = [];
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
        if (state.data.viewMode === 'grid') container.classList.add(`tm-cols-${cols}`);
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
                renderContent({ keepScroll: false });
            }
        } else if (act === 'toggle-view') {
            state.data.viewMode = state.data.viewMode === 'grid' ? 'list' : 'grid';
            clearExpandedTempUrls();
            state.expandedTheme = null;
            saveData();
            renderHeaderState();
            renderContent({ keepScroll: true });
        } else if (act === 'cycle-cols') {
            const next = (state.data.gridCols % 4) + 1;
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
            clearExpandedTempUrls();
            state.expandedTheme = null;
            renderHeaderState();
            renderContent({ keepScroll: true });
        } else if (act === 'open-menu') {
            openMoreMenu();
        } else if (act === 'batch-select-all') {
            const names = state.displayEntries.filter(e => e.type === 'theme').map(e => e.name);
            const allSel = names.length > 0 && names.every(t => state.selectedThemes.has(t));
            if (allSel) names.forEach(t => state.selectedThemes.delete(t));
            else names.forEach(t => state.selectedThemes.add(t));
            state.shellEl.querySelectorAll('#tm-items .tm-card[data-theme]').forEach(c => {
                c.classList.toggle('tm-selected', state.selectedThemes.has(c.dataset.theme));
            });
            updateBatchBar();
        } else if (act === 'batch-move') {
            if (state.selectedThemes.size === 0) {
                showToast('请先点击勾选要移动的美化');
                return;
            }
            openMoveGroupModal(Array.from(state.selectedThemes));
        } else if (act === 'batch-series') {
            if (state.selectedThemes.size === 0) {
                showToast('请先点击勾选同系列的美化');
                return;
            }
            openAssignSeriesModal(Array.from(state.selectedThemes));
        }
    }

    /* ======================================================================
       渲染（含最近使用 + 系列合集折叠）
       ====================================================================== */

    function renderAll({ keepScroll = true } = {}) {
        if (!state.shellEl) return;
        renderHeaderState();
        renderGroupsBar();
        renderContent({ keepScroll });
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
        const domSet = new Set(allThemes);
        const validIds = new Set(state.data.groups.map(g => g.id));
        const hiddenSet = new Set(state.data.hiddenTabs || []);
        const order = getNormalizedTabOrder();

        const recentCount = state.data.recent.filter(n => domSet.has(n)).length;
        let favCount = 0;
        let ungroupedCount = 0;
        const grpCounts = new Map();
        for (const t of allThemes) {
            const meta = state.data.themes[t];
            if (meta?.fav) favCount++;
            const gid = meta?.groupId;
            if (!gid || !validIds.has(gid)) ungroupedCount++;
            else grpCounts.set(gid, (grpCounts.get(gid) || 0) + 1);
        }

        const pills = [];
        for (const id of order) {
            if (BUILTIN_TABS[id]) {
                if (BUILTIN_TABS[id].canHide && hiddenSet.has(id)) continue;
                const cnt = id === '__all__' ? allThemes.length
                    : id === '__recent__' ? recentCount
                    : id === '__fav__' ? favCount
                    : ungroupedCount;
                pills.push({ id, label: BUILTIN_TABS[id].label, count: cnt });
            } else {
                const g = state.data.groups.find(x => x.id === id);
                if (g) pills.push({ id: g.id, label: g.name, count: grpCounts.get(g.id) || 0 });
            }
        }

        if (!pills.some(p => p.id === state.activeGroup)) {
            state.activeGroup = pills[0]?.id || '__all__';
        }

        bar.innerHTML = pills.map(p => `
            <button type="button" class="tm-group-pill ${state.activeGroup === p.id ? 'tm-active' : ''}" data-gid="${escapeHtml(p.id)}">
                <span>${escapeHtml(p.label)}</span>
                <span class="tm-pill-count">${p.count}</span>
            </button>
        `).join('') + `
            <button type="button" class="tm-group-pill tm-pill-add" data-add-group="1" title="管理分组与顶部顺序">
                <i class="fa-solid fa-sliders"></i> 分组
            </button>
        `;
    }

    function computeDisplayEntries() {
        const allThemes = getOrderedThemes();
        const domSet = new Set(allThemes);
        const validGroupIds = new Set(state.data.groups.map(g => g.id));
        const q = state.searchQuery.toLowerCase();

        // 先筛选主题列表
        let themes;
        if (state.activeGroup === '__recent__') {
            themes = state.data.recent.filter(n => domSet.has(n));
        } else {
            themes = allThemes.filter(name => {
                const meta = state.data.themes[name] || {};
                if (state.activeGroup === '__fav__' && !meta.fav) return false;
                if (state.activeGroup === '__ungrouped__') {
                    if (meta.groupId && validGroupIds.has(meta.groupId)) return false;
                } else if (state.activeGroup !== '__all__' && state.activeGroup !== '__fav__') {
                    if (meta.groupId !== state.activeGroup) return false;
                }
                return true;
            });
        }

        if (q) {
            themes = themes.filter(name => {
                if (name.toLowerCase().includes(q)) return true;
                const s = getSeriesById(state.data.themes[name]?.seriesId);
                return Boolean(s && s.name.toLowerCase().includes(q));
            });
        }

        // 若开启系列折叠，且非整理模式、非搜索、非最近使用，则将同系列（≥2套）合并为合集卡
        const shouldCollapse = state.data.collapseSeries && !state.sortMode && !q && state.activeGroup !== '__recent__';
        if (!shouldCollapse) {
            return themes.map(name => ({ type: 'theme', name }));
        }

        const seriesMembersMap = new Map();
        for (const name of themes) {
            const sid = state.data.themes[name]?.seriesId;
            if (sid && getSeriesById(sid)) {
                if (!seriesMembersMap.has(sid)) seriesMembersMap.set(sid, []);
                seriesMembersMap.get(sid).push(name);
            }
        }

        const entries = [];
        const emittedSeries = new Set();
        for (const name of themes) {
            const sid = state.data.themes[name]?.seriesId;
            const members = sid ? seriesMembersMap.get(sid) : null;
            if (sid && members && members.length >= 2) {
                if (!emittedSeries.has(sid)) {
                    emittedSeries.add(sid);
                    const s = getSeriesById(sid);
                    entries.push({ type: 'series', seriesId: sid, seriesName: s.name, members });
                }
            } else {
                entries.push({ type: 'theme', name });
            }
        }
        return entries;
    }

    function buildEntryHtml(entry, idx, totalLen, currentTheme) {
        if (entry.type === 'series') {
            return buildSeriesCardHtml(entry, currentTheme);
        }
        return buildThemeCardHtml(entry.name, idx, totalLen, currentTheme);
    }

    function buildSeriesCardHtml(entry, currentTheme) {
        const { seriesId, seriesName, members } = entry;
        const isCurrent = members.includes(currentTheme);
        let coverTheme = (isCurrent && state.thumbs.has(currentTheme))
            ? currentTheme
            : (members.find(m => state.thumbs.has(m)) || members[0]);
        const thumbInfo = state.thumbs.get(coverTheme);
        const initial = getFirstChar(seriesName);

        const variantPreview = members.slice(0, 3).map(m => getShortVariantLabel(m, seriesName)).join(' · ');

        const coverHtml = thumbInfo
            ? `<img src="${thumbInfo.thumbBlobUrl}" alt="${escapeHtml(seriesName)}" loading="lazy" decoding="async" />`
            : `<div class="tm-cover-placeholder">
                   <span class="tm-cover-initial">${escapeHtml(initial)}</span>
               </div>`;

        if (state.data.viewMode === 'list') {
            return `
                <div class="tm-card tm-series-card ${isCurrent ? 'tm-current' : ''}" data-series-id="${escapeHtml(seriesId)}">
                    <div class="tm-list-row">
                        <div class="tm-cover">${coverHtml}</div>
                        <div class="tm-info">
                            <div class="tm-name">${escapeHtml(seriesName)}</div>
                            <div class="tm-meta-row">
                                <div class="tm-meta-left">
                                    <span class="tm-series-pill"><i class="fa-solid fa-layer-group"></i> 系列 ${members.length}套</span>
                                    <span class="tm-series-sub">${escapeHtml(isCurrent ? `当前：${getShortVariantLabel(currentTheme, seriesName)}` : variantPreview)}</span>
                                </div>
                            </div>
                        </div>
                        <div class="tm-list-right tm-current-slot">
                            ${isCurrent ? '<span class="tm-current-pill">使用中</span>' : ''}
                            <button type="button" class="tm-expand-btn" title="展开系列">
                                <i class="fa-solid fa-chevron-right"></i>
                            </button>
                        </div>
                    </div>
                </div>
            `;
        }

        return `
            <div class="tm-card tm-series-card ${isCurrent ? 'tm-current' : ''}" data-series-id="${escapeHtml(seriesId)}">
                <div class="tm-cover">
                    ${coverHtml}
                    <span class="tm-series-top-badge"><i class="fa-solid fa-layer-group"></i> 系列·${members.length}</span>
                </div>
                <div class="tm-info">
                    <div class="tm-info-top">
                        <div class="tm-name">${escapeHtml(seriesName)}</div>
                    </div>
                    <div class="tm-series-sub">${escapeHtml(variantPreview)}</div>
                    <div class="tm-meta-row">
                        <span class="tm-series-pill"><i class="fa-solid fa-layer-group"></i> ${members.length}套</span>
                        <span class="tm-current-slot">${isCurrent ? '<span class="tm-current-pill">使用中</span>' : ''}</span>
                    </div>
                </div>
            </div>
        `;
    }

    function buildThemeCardHtml(name, idx, totalLen, currentTheme) {
        const meta = state.data.themes[name] || {};
        const isCurrent = name === currentTheme;
        const isSelected = state.selectedThemes.has(name);
        const isExpanded = state.data.viewMode === 'list' && !state.sortMode && state.expandedTheme === name;
        const thumbInfo = state.thumbs.get(name);
        const coverUrl = thumbInfo?.thumbBlobUrl || '';
        const imgCount = thumbInfo?.count || 0;
        const groupLabel = getGroupNameById(meta.groupId);
        const seriesObj = getSeriesById(meta.seriesId);
        const initial = getFirstChar(name);

        const coverHtml = coverUrl
            ? `<img src="${coverUrl}" alt="${escapeHtml(name)}" loading="lazy" decoding="async" />` +
              (imgCount > 1 ? `<span class="tm-img-count">${imgCount}图</span>` : '')
            : `<div class="tm-cover-placeholder">
                   <span class="tm-cover-initial">${escapeHtml(initial)}</span>
                   <span class="tm-cover-upload-hint" data-card-act="manage-imgs"><i class="fa-regular fa-image"></i> 传预览图</span>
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
                                    ${seriesObj ? `<span class="tm-series-pill">${escapeHtml(seriesObj.name)}</span>` : ''}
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
                </div>
            `;
        }

        return `
            <div class="tm-card ${isCurrent ? 'tm-current' : ''} ${isSelected ? 'tm-selected' : ''}" data-theme="${escapeHtml(name)}">
                <div class="tm-cover" ${!state.sortMode ? `data-card-act="${coverUrl ? 'lightbox-0' : 'manage-imgs'}"` : ''}>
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
                        <span class="tm-tag">${seriesObj ? `${escapeHtml(seriesObj.name)}` : escapeHtml(groupLabel)}</span>
                        <span class="tm-current-slot">${isCurrent ? '<span class="tm-current-pill">使用中</span>' : ''}</span>
                    </div>
                </div>
                ${sortControlsHtml}
            </div>
        `;
    }

    async function populateListExpand(card, name) {
        let box = card.querySelector('.tm-list-expand');
        if (!box) {
            box = document.createElement('div');
            box.className = 'tm-list-expand';
            box.dataset.noCard = '1';
            card.appendChild(box);
        }
        const meta = state.data.themes[name] || {};
        box.innerHTML = `<div style="text-align:center;padding:18px;font-size:12px;opacity:.6;">加载预览图中…</div>`;

        clearExpandedTempUrls();
        const fulls = await getFullImages(name);
        if (state.expandedTheme !== name) return; // 已被收起或切走

        const blobUrls = fulls.map(dataUrlToBlobUrl);
        state.expandedTempUrls = blobUrls;

        let galleryHtml = '';
        if (blobUrls.length === 0) {
            galleryHtml = `
                <div class="tm-expand-no-img" data-card-act="manage-imgs">
                    <i class="fa-regular fa-image" style="font-size:20px;opacity:.55;"></i>
                    <span>还没有预览图，点此上传</span>
                </div>
            `;
        } else {
            const singleCls = blobUrls.length === 1 ? 'tm-single' : '';
            galleryHtml = `
                <div class="tm-gallery-strip">
                    ${blobUrls.map((u, i) => `
                        <div class="tm-gallery-item ${singleCls}" data-card-act="lightbox" data-img-idx="${i}">
                            <img src="${u}" alt="${escapeHtml(name)} #${i + 1}" decoding="async" />
                            <span class="tm-gallery-badge">${i + 1}/${blobUrls.length}</span>
                        </div>
                    `).join('')}
                </div>
            `;
        }

        box.innerHTML = `
            ${galleryHtml}
            <div class="tm-expand-actions">
                <button type="button" class="tm-mini-btn tm-primary" data-card-act="apply">
                    <i class="fa-solid fa-check"></i> 应用
                </button>
                <button type="button" class="tm-mini-btn" data-card-act="manage-imgs">
                    <i class="fa-regular fa-images"></i> 预览图${blobUrls.length ? `(${blobUrls.length})` : ''}
                </button>
                <button type="button" class="tm-mini-btn" data-card-act="rename">
                    <i class="fa-solid fa-pen"></i> 改名
                </button>
                <button type="button" class="tm-mini-btn" data-card-act="move">
                    <i class="fa-regular fa-folder"></i> 分组
                </button>
                <button type="button" class="tm-mini-btn" data-card-act="series">
                    <i class="fa-solid fa-layer-group"></i> 系列
                </button>
                <button type="button" class="tm-mini-btn" data-card-act="fav">
                    <i class="${meta.fav ? 'fa-solid' : 'fa-regular'} fa-star"></i> ${meta.fav ? '已藏' : '收藏'}
                </button>
            </div>
        `;
    }

    /**
     * 捕获当前视口最顶部的可见卡片作为锚点（不管卡片高度/列数/系列怎么变，都能 0 偏差回到原位！）
     */
    function captureScrollAnchor() {
        const body = state.shellEl?.querySelector('#tm-body');
        const container = state.shellEl?.querySelector('#tm-items');
        if (!body || !container || body.scrollTop <= 2) return null;

        const bodyRect = body.getBoundingClientRect();
        const cards = container.querySelectorAll('.tm-card');
        for (const card of cards) {
            const rect = card.getBoundingClientRect();
            // 找到第一个底部在视口顶部下方（即可见）的卡片
            if (rect.bottom > bodyRect.top + 8) {
                const theme = card.dataset.theme || null;
                const seriesId = card.dataset.seriesId || null;
                let fallbackTheme = theme;
                if (!fallbackTheme && seriesId) {
                    const entry = state.displayEntries.find(e => e.type === 'series' && e.seriesId === seriesId);
                    fallbackTheme = entry?.members?.[0] || null;
                }
                return {
                    theme: fallbackTheme,
                    seriesId,
                    delta: rect.top - bodyRect.top,
                    scrollTop: body.scrollTop,
                };
            }
        }
        return { theme: null, seriesId: null, delta: 0, scrollTop: body.scrollTop };
    }

    function restoreScrollAnchor(anchor) {
        if (!anchor) return;
        const body = state.shellEl?.querySelector('#tm-body');
        const container = state.shellEl?.querySelector('#tm-items');
        if (!body || !container) return;

        let targetCard = null;
        if (anchor.theme) {
            targetCard = findCardEl(container, anchor.theme);
            if (!targetCard) {
                // 可能被折叠进了某个系列卡
                const sid = state.data.themes[anchor.theme]?.seriesId;
                if (sid) targetCard = container.querySelector(`.tm-card[data-series-id="${CSS.escape(sid)}"]`);
            }
        } else if (anchor.seriesId) {
            targetCard = container.querySelector(`.tm-card[data-series-id="${CSS.escape(anchor.seriesId)}"]`);
        }

        if (targetCard) {
            const bodyRect = body.getBoundingClientRect();
            const cardRect = targetCard.getBoundingClientRect();
            const diff = (cardRect.top - bodyRect.top) - anchor.delta;
            body.scrollTop = Math.max(0, body.scrollTop + diff);
        } else {
            body.scrollTop = anchor.scrollTop;
        }
    }

    function renderContent({ keepScroll = true } = {}) {
        const container = state.shellEl.querySelector('#tm-items');
        const body = state.shellEl.querySelector('#tm-body');
        const anchor = keepScroll ? captureScrollAnchor() : null;
        const prevCount = keepScroll ? Math.max(PAGE_SIZE, state.renderedCount) : PAGE_SIZE;

        container.className = `tm-items tm-view-${state.data.viewMode}${state.sortMode ? ' tm-sorting' : ''}`;
        applyGridColsStyle();

        clearExpandedTempUrls();
        state.displayEntries = computeDisplayEntries();
        state.renderedCount = 0;
        container.innerHTML = '';

        if (state.displayEntries.length === 0) {
            container.innerHTML = `
                <div class="tm-empty">
                    <i class="fa-regular fa-folder-open" style="font-size:26px;opacity:.5;display:block;margin-bottom:8px;"></i>
                    ${state.searchQuery ? '没有找到匹配的美化主题' : (state.activeGroup === '__recent__' ? '还没有最近使用记录哦～' : '这个分组里还没有美化哦～')}
                </div>
            `;
            body.scrollTop = 0;
            return;
        }

        let targetCount = prevCount;
        if (anchor && (anchor.theme || anchor.seriesId)) {
            const anchorIdx = state.displayEntries.findIndex(e => {
                if (anchor.theme) {
                    if (e.type === 'theme' && e.name === anchor.theme) return true;
                    if (e.type === 'series' && e.members.includes(anchor.theme)) return true;
                }
                if (anchor.seriesId && e.type === 'series' && e.seriesId === anchor.seriesId) return true;
                return false;
            });
            if (anchorIdx >= 0) {
                targetCount = Math.max(targetCount, anchorIdx + PAGE_SIZE);
            }
        }

        appendNextBatch(targetCount);

        if (keepScroll && anchor) {
            restoreScrollAnchor(anchor);
            requestAnimationFrame(() => restoreScrollAnchor(anchor));
        } else {
            body.scrollTop = 0;
        }
    }

    function appendNextBatch(batchSize = PAGE_SIZE) {
        const container = state.shellEl.querySelector('#tm-items');
        container.querySelector('.tm-load-more')?.remove();

        const list = state.displayEntries;
        const start = state.renderedCount;
        const end = Math.min(start + batchSize, list.length);
        if (start >= end) return;

        const currentTheme = getCurrentTheme();
        let html = '';
        for (let i = start; i < end; i++) {
            html += buildEntryHtml(list[i], i, list.length, currentTheme);
        }
        state.renderedCount = end;

        if (state.renderedCount < list.length) {
            html += `
                <div class="tm-load-more">
                    <button type="button" class="tm-btn" data-load-more="1">
                        加载更多（剩余 ${list.length - state.renderedCount} 项）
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
        const idx = state.displayEntries.findIndex(e => e.type === 'theme' && e.name === themeName);
        if (idx < 0) return;
        const tmp = document.createElement('div');
        tmp.innerHTML = buildThemeCardHtml(themeName, idx, state.displayEntries.length, getCurrentTheme());
        const newCard = tmp.firstElementChild;
        if (newCard) {
            oldCard.replaceWith(newCard);
            if (state.expandedTheme === themeName && state.data.viewMode === 'list') {
                populateListExpand(newCard, themeName);
            }
        }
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

        // 点击系列合集卡片 -> 弹出系列版本切换抽屉
        if (card.dataset.seriesId) {
            const entry = state.displayEntries.find(x => x.type === 'series' && x.seriesId === card.dataset.seriesId);
            if (entry) openSeriesDrawer(entry.seriesId, entry.members);
            return;
        }

        const name = card.dataset.theme;
        if (!name) return;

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
            else if (act === 'manage-imgs') openImageManagerModal(name);
            else if (act === 'lightbox') openLightbox(name, Number(actEl.dataset.imgIdx) || 0);
            else if (act === 'lightbox-0') openLightbox(name, 0);
            else if (act === 'apply') applyTheme(name);
            else if (act === 'rename') openRenameModal(name);
            else if (act === 'move') openMoveGroupModal([name]);
            else if (act === 'series') openAssignSeriesModal([name]);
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
                prevCard.querySelector('.tm-list-expand')?.remove();
            }
            clearExpandedTempUrls();
        }

        if (wasExpanded) {
            state.expandedTheme = null;
            card.classList.remove('tm-expanded');
            card.querySelector('.tm-list-expand')?.remove();
            clearExpandedTempUrls();
        } else {
            state.expandedTheme = name;
            card.classList.add('tm-expanded');
            populateListExpand(card, name);
        }
    }

    function handleItemsPointerDown(e) {
        const handle = e.target.closest('.tm-drag-handle');
        if (!handle || !state.sortMode) return;
        const card = handle.closest('.tm-card[data-theme]');
        if (!card) return;
        startPointerDrag(e, card, card.dataset.theme, state.shellEl.querySelector('#tm-items'));
    }

    /* ======================================================================
       排序（微调 + 拖拽）
       ====================================================================== */

    function moveThemeInVisibleList(name, dir) {
        const list = state.displayEntries.filter(e => e.type === 'theme').map(e => e.name);
        const idx = list.indexOf(name);
        if (idx < 0) return;

        let targetName = null;
        if (dir === 'top' && idx > 0) targetName = list[0];
        else if (dir === 'up' && idx > 0) targetName = list[idx - 1];
        else if (dir === 'down' && idx < list.length - 1) targetName = list[idx + 1];
        if (!targetName || targetName === name) return;

        reorderGlobalOrder(name, targetName, dir === 'down' ? 'after' : 'before');
        const keepCount = Math.max(PAGE_SIZE, state.renderedCount);
        state.displayEntries = computeDisplayEntries();
        rerenderUpTo(keepCount);
    }

    function rerenderUpTo(count) {
        const container = state.shellEl.querySelector('#tm-items');
        const body = state.shellEl.querySelector('#tm-body');
        const prevScroll = body.scrollTop;
        container.innerHTML = '';
        state.renderedCount = 0;

        const list = state.displayEntries;
        const end = Math.min(count, list.length);
        const currentTheme = getCurrentTheme();
        let html = '';
        for (let i = 0; i < end; i++) {
            html += buildEntryHtml(list[i], i, list.length, currentTheme);
        }
        state.renderedCount = end;
        if (state.renderedCount < list.length) {
            html += `
                <div class="tm-load-more">
                    <button type="button" class="tm-btn" data-load-more="1">
                        加载更多（剩余 ${list.length - state.renderedCount} 项）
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
            const overCard = el?.closest?.('.tm-card[data-theme]');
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
                    state.displayEntries = computeDisplayEntries();
                    rerenderUpTo(keepCount);
                }
            }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
    }

    /* ======================================================================
       单图「完整原图 + 选区裁剪封面」上传 & 多图管理（按需加载释放内存）
       ====================================================================== */

    /**
     * 选 1 张完整图 -> 裁剪选区当小封面 -> 同时只存 1 份完整图 + 20KB 小封面！
     */
    function triggerUploadWithCoverCrop(themeName, { replaceFirst = false, onDone = null } = {}) {
        const input = state.shellEl.querySelector('#tm-file-single');
        input.value = '';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;
            try {
                const fullDataUrl = await prepareFullImageFromFile(file);
                const img = new Image();
                img.onerror = () => showToast('不支持该图片格式');
                img.onload = () => launchCoverCropperUI(img, themeName, fullDataUrl, { replaceFirst, onDone });
                img.src = fullDataUrl;
            } catch (err) {
                showToast(err?.message || '读取图片失败');
            }
        };
        input.click();
    }

    /**
     * 基于已有第 1 张完整原图重新裁剪封面（不重传、不占额外空间）
     */
    async function recropExistingCover(themeName, onDone = null) {
        const fulls = await getFullImages(themeName);
        if (fulls.length === 0) {
            showToast('还没有可裁剪的原图');
            return;
        }
        const img = new Image();
        img.onerror = () => showToast('加载原图失败');
        img.onload = () => launchCoverCropperUI(img, themeName, fulls[0], { recropOnly: true, onDone });
        img.src = fulls[0];
    }

    function triggerAppendFullImages(themeName, onDone = null) {
        const input = state.shellEl.querySelector('#tm-file-multi');
        input.value = '';
        input.onchange = async () => {
            const files = Array.from(input.files || []);
            if (files.length === 0) return;
            showToast(`正在保存 ${files.length} 张原图…`);
            const existing = await getFullImages(themeName);
            const hadAny = existing.length > 0;
            let added = 0;
            for (const f of files) {
                try {
                    const url = await prepareFullImageFromFile(f);
                    existing.push(url);
                    added++;
                } catch { /* skip */ }
            }
            if (added > 0) {
                // 若原本已有定制封面则保留，否则自动生成
                let keepThumb = null;
                if (hadAny) {
                    const db = await openDB();
                    const tx = db.transaction(STORE_THUMBS, 'readonly');
                    const rec = await new Promise(res => {
                        const r = tx.objectStore(STORE_THUMBS).get(themeName);
                        r.onsuccess = () => res(r.result);
                        r.onerror = () => res(null);
                    });
                    keepThumb = rec?.thumb || null;
                }
                await saveFullAndThumb(themeName, existing, keepThumb);
                refreshSingleCard(themeName);
                showToast(`已添加 ${added} 张完整图（共 ${existing.length} 张）✨`);
                if (typeof onDone === 'function') onDone();
            }
        };
        input.click();
    }

    function launchCoverCropperUI(img, themeName, fullDataUrl, { replaceFirst = false, recropOnly = false, onDone = null } = {}) {
        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">选择卡片封面显示区域</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="tm-crop-stage" id="tm-crop-stage">
                <canvas id="tm-crop-canvas"></canvas>
                <div class="tm-crop-grid"></div>
            </div>
            <div class="tm-crop-hint">仅裁剪封面缩略图，点开依然看 100% 完整原图 ✨</div>
            <div class="tm-crop-controls">
                <i class="fa-solid fa-magnifying-glass-minus" style="font-size:12px;opacity:.65;"></i>
                <input type="range" id="tm-crop-zoom" min="1" max="4" step="0.02" value="1" />
                <i class="fa-solid fa-magnifying-glass-plus" style="font-size:12px;opacity:.65;"></i>
                <button type="button" class="tm-mini-btn" id="tm-crop-reset">重置</button>
            </div>
            <div class="tm-modal-footer">
                <button type="button" class="tm-btn" data-close="1">取消</button>
                <button type="button" class="tm-btn tm-btn-primary" id="tm-crop-confirm">保存</button>
            </div>
        `, { center: true });

        const stage = modal.querySelector('#tm-crop-stage');
        const canvas = modal.querySelector('#tm-crop-canvas');
        const zoomInput = modal.querySelector('#tm-crop-zoom');
        const ctx = canvas.getContext('2d');

        canvas.width = THUMB_W;
        canvas.height = THUMB_H;

        const baseScale = Math.max(THUMB_W / img.width, THUMB_H / img.height);
        let zoom = 1;
        let offsetX = 0;
        let offsetY = 0;

        function clampOffsets() {
            const drawW = img.width * baseScale * zoom;
            const drawH = img.height * baseScale * zoom;
            const maxX = Math.max(0, (drawW - THUMB_W) / 2);
            const maxY = Math.max(0, (drawH - THUMB_H) / 2);
            offsetX = Math.max(-maxX, Math.min(maxX, offsetX));
            offsetY = Math.max(-maxY, Math.min(maxY, offsetY));
        }

        function draw() {
            clampOffsets();
            ctx.clearRect(0, 0, THUMB_W, THUMB_H);
            ctx.fillStyle = '#111318';
            ctx.fillRect(0, 0, THUMB_W, THUMB_H);
            const drawW = img.width * baseScale * zoom;
            const drawH = img.height * baseScale * zoom;
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, (THUMB_W - drawW) / 2 + offsetX, (THUMB_H - drawH) / 2 + offsetY, drawW, drawH);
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
            const rx = THUMB_W / Math.max(1, rect.width);
            const ry = THUMB_H / Math.max(1, rect.height);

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
            let thumbDataUrl = canvas.toDataURL('image/webp', 0.84);
            if (!thumbDataUrl.startsWith('data:image/webp')) {
                thumbDataUrl = canvas.toDataURL('image/jpeg', 0.86);
            }

            if (recropOnly) {
                const curCount = state.thumbs.get(themeName)?.count || 1;
                await saveThumbRecord(themeName, thumbDataUrl, curCount);
                showToast('封面区域已更新 ✨');
            } else {
                const existing = await getFullImages(themeName);
                if (replaceFirst && existing.length > 0) existing[0] = fullDataUrl;
                else existing.unshift(fullDataUrl);
                await saveFullAndThumb(themeName, existing, thumbDataUrl);
                showToast('已保存完整原图与封面 ✨');
            }

            modal.remove();
            refreshSingleCard(themeName);
            if (typeof onDone === 'function') onDone();
        });
    }

    async function openImageManagerModal(themeName) {
        let tempUrls = [];
        const cleanup = () => {
            revokeBlobUrls(tempUrls);
            tempUrls = [];
        };

        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">预览图 · ${escapeHtml(themeName)}</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="tm-mgr-img-grid" id="tm-mgr-img-grid">
                <div style="grid-column:1/-1;text-align:center;padding:24px 10px;opacity:.6;font-size:13px;">读取中…</div>
            </div>
            <div style="display:flex;gap:7px;flex-wrap:wrap;">
                <button type="button" class="tm-btn tm-btn-primary" id="tm-mgr-upload-cover" style="flex:1;">
                    <i class="fa-solid fa-crop-simple"></i> 传图并裁封面
                </button>
                <button type="button" class="tm-btn" id="tm-mgr-recrop" style="display:none;">
                    重裁封面
                </button>
                <button type="button" class="tm-btn" id="tm-mgr-add-more">
                    <i class="fa-regular fa-images"></i> 追加图
                </button>
            </div>
        `, { center: true, onClose: cleanup });

        const renderGrid = async () => {
            cleanup();
            const fulls = await getFullImages(themeName);
            tempUrls = fulls.map(dataUrlToBlobUrl);
            const grid = modal.querySelector('#tm-mgr-img-grid');
            const recropBtn = modal.querySelector('#tm-mgr-recrop');
            if (recropBtn) recropBtn.style.display = fulls.length > 0 ? 'inline-flex' : 'none';

            if (tempUrls.length === 0) {
                grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:22px 10px;opacity:.65;font-size:12.5px;line-height:1.6;">
                    点「传图并裁封面」选一张完整截图：<br/>卡片展示你裁的封面，点开直接看整张原图 ✨
                </div>`;
                return;
            }
            grid.innerHTML = tempUrls.map((u, i) => `
                <div class="tm-mgr-img-card" data-idx="${i}">
                    <img class="tm-mgr-img-thumb" src="${u}" alt="图${i + 1}" data-iact="view" />
                    <div class="tm-mgr-img-bar">
                        <span>${i === 0 ? '★ 主图' : `第 ${i + 1} 张`}</span>
                        <div style="display:flex;gap:4px;">
                            ${i > 0 ? `<button type="button" class="tm-sort-btn" data-iact="cover" style="width:auto;padding:0 6px;font-size:10.5px;">设主图</button>` : ''}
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
                        const arr = await getFullImages(themeName);
                        const [picked] = arr.splice(idx, 1);
                        arr.unshift(picked);
                        await saveFullAndThumb(themeName, arr, null);
                        refreshSingleCard(themeName);
                        renderGrid();
                        showToast('已设为主图 ★');
                    } else if (act === 'del') {
                        const arr = await getFullImages(themeName);
                        arr.splice(idx, 1);
                        await saveFullAndThumb(themeName, arr, null);
                        refreshSingleCard(themeName);
                        renderGrid();
                        showToast('已删除该图片');
                    }
                });
            });
        };

        modal.querySelector('[data-close]').addEventListener('click', () => { cleanup(); modal.remove(); });
        await renderGrid();

        modal.querySelector('#tm-mgr-upload-cover').addEventListener('click', () => {
            cleanup();
            modal.remove();
            triggerUploadWithCoverCrop(themeName, { onDone: () => openImageManagerModal(themeName) });
        });
        modal.querySelector('#tm-mgr-recrop').addEventListener('click', () => {
            cleanup();
            modal.remove();
            recropExistingCover(themeName, () => openImageManagerModal(themeName));
        });
        modal.querySelector('#tm-mgr-add-more').addEventListener('click', () => {
            triggerAppendFullImages(themeName, () => renderGrid());
        });
    }

    /* ======================================================================
       多图相册 Lightbox（按需读原图 + 左右滑屏切图 + 关窗立即释放内存！）
       ====================================================================== */

    async function openLightbox(themeName, startIndex = 0) {
        const fulls = await getFullImages(themeName);
        if (fulls.length === 0) {
            showToast('该美化还没有上传预览图');
            return;
        }
        const blobUrls = fulls.map(dataUrlToBlobUrl);
        let idx = Math.max(0, Math.min(startIndex, blobUrls.length - 1));

        const box = document.createElement('div');
        box.className = 'tm-lightbox';
        box.innerHTML = `
            <button type="button" class="tm-lightbox-close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
            <img id="tm-lb-img" src="${blobUrls[idx]}" alt="${escapeHtml(themeName)}" />
            ${blobUrls.length > 1 ? `
                <div class="tm-lightbox-nav">
                    <button type="button" id="tm-lb-prev"><i class="fa-solid fa-chevron-left"></i> 上一张</button>
                    <span id="tm-lb-counter">${idx + 1} / ${blobUrls.length}</span>
                    <button type="button" id="tm-lb-next">下一张 <i class="fa-solid fa-chevron-right"></i></button>
                </div>
            ` : ''}
            <div class="tm-lightbox-caption">${escapeHtml(themeName)}</div>
        `;
        blockDrawerAutoClose(box);

        const closeBox = () => {
            revokeBlobUrls(blobUrls);
            box.remove();
        };

        const update = () => {
            box.querySelector('#tm-lb-img').src = blobUrls[idx];
            const counter = box.querySelector('#tm-lb-counter');
            if (counter) counter.textContent = `${idx + 1} / ${blobUrls.length}`;
        };

        box.querySelector('#tm-lb-prev')?.addEventListener('click', (e) => {
            e.stopPropagation();
            idx = (idx - 1 + blobUrls.length) % blobUrls.length;
            update();
        });
        box.querySelector('#tm-lb-next')?.addEventListener('click', (e) => {
            e.stopPropagation();
            idx = (idx + 1) % blobUrls.length;
            update();
        });

        // 手机左右划屏切图
        if (blobUrls.length > 1) {
            let touchStartX = 0;
            box.addEventListener('touchstart', (e) => {
                touchStartX = e.touches[0]?.clientX || 0;
            }, { passive: true });
            box.addEventListener('touchend', (e) => {
                const dx = (e.changedTouches[0]?.clientX || 0) - touchStartX;
                if (Math.abs(dx) > 48) {
                    idx = dx < 0 ? (idx + 1) % blobUrls.length : (idx - 1 + blobUrls.length) % blobUrls.length;
                    update();
                }
            }, { passive: true });
        }

        box.addEventListener('click', (e) => {
            if (e.target === box || e.target.closest('.tm-lightbox-close')) closeBox();
        });
        document.body.appendChild(box);
    }

    /* ======================================================================
       系列（同系列二改/改色/日夜合集）切换抽屉 & 管理
       ====================================================================== */

    function openSeriesDrawer(seriesId, members) {
        const series = getSeriesById(seriesId);
        if (!series) return;
        const currentTheme = getCurrentTheme();

        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title"><i class="fa-solid fa-layer-group" style="opacity:.7;margin-right:6px;"></i>${escapeHtml(series.name)}（${members.length}套）</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="tm-series-list">
                ${members.map(m => {
                    const thumb = state.thumbs.get(m);
                    const isCur = m === currentTheme;
                    return `
                        <div class="tm-series-item ${isCur ? 'tm-current' : ''}" data-s-theme="${escapeHtml(m)}">
                            <div class="tm-series-thumb" data-s-act="view" title="看大图">
                                ${thumb ? `<img src="${thumb.thumbBlobUrl}" alt="${escapeHtml(m)}" />` : escapeHtml(getFirstChar(m))}
                            </div>
                            <div class="tm-series-item-info">
                                <div class="tm-series-item-name">${escapeHtml(m)}</div>
                            </div>
                            ${isCur ? '<span class="tm-current-pill">使用中</span>' : ''}
                            <button type="button" class="tm-more-btn" data-s-act="more" title="更多"><i class="fa-solid fa-ellipsis-vertical"></i></button>
                        </div>
                    `;
                }).join('')}
            </div>
            <div style="display:flex;gap:8px;justify-content:flex-end;">
                <button type="button" class="tm-btn" id="tm-series-rename">改系列名</button>
                <button type="button" class="tm-btn" id="tm-series-ungroup" style="color:var(--tm-danger);">解散系列</button>
            </div>
        `);

        modal.querySelector('[data-close]').addEventListener('click', () => modal.remove());

        modal.querySelectorAll('.tm-series-item').forEach(row => {
            const name = row.dataset.sTheme;
            row.addEventListener('click', (e) => {
                const actBtn = e.target.closest('[data-s-act]');
                if (actBtn) {
                    e.stopPropagation();
                    if (actBtn.dataset.sAct === 'view') {
                        if (state.thumbs.has(name)) openLightbox(name, 0);
                        else openImageManagerModal(name);
                    } else if (actBtn.dataset.sAct === 'more') {
                        modal.remove();
                        openThemeActionSheet(name);
                    }
                    return;
                }
                applyTheme(name);
                modal.remove();
            });
        });

        modal.querySelector('#tm-series-rename').addEventListener('click', () => {
            const next = prompt('输入新的系列名称：', series.name);
            if (next && next.trim()) {
                series.name = next.trim().slice(0, 30);
                saveData();
                modal.remove();
                renderAll();
                showToast(`系列已改名为「${series.name}」`);
            }
        });

        modal.querySelector('#tm-series-ungroup').addEventListener('click', () => {
            if (!confirm(`确定解散系列「${series.name}」？\n里面的美化会完好保留并恢复独立显示。`)) return;
            state.data.series = state.data.series.filter(s => s.id !== seriesId);
            Object.values(state.data.themes).forEach(m => {
                if (m.seriesId === seriesId) delete m.seriesId;
            });
            saveData();
            modal.remove();
            renderAll();
            showToast('系列已解散');
        });
    }

    function openAssignSeriesModal(themeNames) {
        const suggested = suggestSeriesName(themeNames);
        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">设置所属系列（${themeNames.length} 项）</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div style="display:flex;gap:8px;margin-bottom:10px;">
                <input type="text" class="tm-input" id="tm-new-series-input" value="${escapeHtml(suggested)}" placeholder="输入系列名（已自动提取）" maxlength="30" />
                <button type="button" class="tm-btn tm-btn-primary" id="tm-new-series-btn" style="flex-shrink:0;">新建并加入</button>
            </div>
            <div class="tm-action-list">
                ${state.data.series.map(s => `
                    <button type="button" class="tm-action-item" data-target-sid="${escapeHtml(s.id)}">
                        <i class="fa-solid fa-layer-group"></i> <span>${escapeHtml(s.name)}</span>
                    </button>
                `).join('')}
                <button type="button" class="tm-action-item" data-target-sid="">
                    <i class="fa-regular fa-circle-xmark"></i> <span>移出系列（独立显示）</span>
                </button>
            </div>
        `, { center: true });

        const applySeries = (sid, label) => {
            themeNames.forEach(n => {
                const meta = getThemeMeta(n);
                if (sid) meta.seriesId = sid;
                else delete meta.seriesId;
            });
            saveData();
            state.selectedThemes.clear();
            modal.remove();
            renderAll({ keepScroll: true });
            showToast(sid ? `已归入系列「${label}」✨` : '已移出系列');
        };

        modal.querySelector('[data-close]').addEventListener('click', () => modal.remove());
        modal.querySelectorAll('[data-target-sid]').forEach(btn => {
            btn.addEventListener('click', () => {
                const sid = btn.dataset.targetSid;
                const s = getSeriesById(sid);
                applySeries(sid, s?.name || '');
            });
        });

        const createAndJoin = () => {
            const input = modal.querySelector('#tm-new-series-input');
            const name = (input.value.trim() || suggested || '未命名系列').slice(0, 30);
            const id = uid('ser');
            state.data.series.push({ id, name });
            applySeries(id, name);
        };
        modal.querySelector('#tm-new-series-btn').addEventListener('click', createAndJoin);
        modal.querySelector('#tm-new-series-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') createAndJoin(); });
    }

    /* ======================================================================
       全局浮层（Action Sheet / 真改名 / 分组 / 更多与存储统计）
       ====================================================================== */

    function openPortalModal(html, { center = false, onClose = null } = {}) {
        document.querySelectorAll('.tm-portal-backdrop').forEach(m => m.remove());
        const isLight = detectIsLightTheme();
        const backdrop = document.createElement('div');
        backdrop.className = `tm-portal-backdrop ${center ? 'tm-center' : ''} ${isLight ? 'tm-light' : 'tm-dark'}`;
        backdrop.innerHTML = `<div class="tm-sheet">${html}</div>`;
        blockDrawerAutoClose(backdrop);
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) {
                if (typeof onClose === 'function') onClose();
                backdrop.remove();
            }
        });
        document.body.appendChild(backdrop);
        return backdrop;
    }

    function toggleFav(name) {
        const meta = getThemeMeta(name);
        meta.fav = !meta.fav;
        saveData();
        renderGroupsBar();
        if (state.activeGroup === '__fav__' && !meta.fav) renderContent({ keepScroll: true });
        else refreshSingleCard(name);
        showToast(meta.fav ? '已加入收藏 ★' : '已取消收藏');
    }

    function openThemeActionSheet(name) {
        const meta = state.data.themes[name] || {};
        const imgCount = state.thumbs.get(name)?.count || 0;
        const seriesObj = getSeriesById(meta.seriesId);

        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">${escapeHtml(name)}</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="tm-action-list">
                <button type="button" class="tm-action-item" data-act="apply">
                    <i class="fa-solid fa-check-circle"></i> <span>应用此美化</span>
                </button>
                <button type="button" class="tm-action-item" data-act="manage-imgs">
                    <i class="fa-regular fa-images"></i> <span>${imgCount > 0 ? `预览图（${imgCount} 张 · 看图/裁封面/增删）` : '上传预览图（原图 + 选区封面）'}</span>
                </button>
                <button type="button" class="tm-action-item" data-act="rename">
                    <i class="fa-solid fa-pen"></i> <span>重命名美化（修改真实名称）</span>
                </button>
                <button type="button" class="tm-action-item" data-act="move">
                    <i class="fa-regular fa-folder"></i> <span>移动到分组（${escapeHtml(getGroupNameById(meta.groupId))}）</span>
                </button>
                <button type="button" class="tm-action-item" data-act="series">
                    <i class="fa-solid fa-layer-group"></i> <span>所属系列（${seriesObj ? escapeHtml(seriesObj.name) : '未归入'}）</span>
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
                else if (act === 'manage-imgs') openImageManagerModal(name);
                else if (act === 'rename') openRenameModal(name);
                else if (act === 'move') openMoveGroupModal([name]);
                else if (act === 'series') openAssignSeriesModal([name]);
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
            <label class="tm-field-label">将直接修改酒馆中的真实美化名称（自动保留分组、系列与预览图）</label>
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
            const order = getNormalizedTabOrder();
            const hiddenSet = new Set(state.data.hiddenTabs || []);

            listEl.innerHTML = order.map((id, i) => {
                const isBuiltin = Boolean(BUILTIN_TABS[id]);
                const grp = isBuiltin ? null : state.data.groups.find(x => x.id === id);
                const label = isBuiltin ? BUILTIN_TABS[id].label : (grp?.name || id);
                const isHidden = isBuiltin && BUILTIN_TABS[id].canHide && hiddenSet.has(id);

                return `
                    <div class="tm-group-row ${isHidden ? 'tm-row-hidden' : ''}" data-tid="${escapeHtml(id)}">
                        <span class="tm-group-row-name">${escapeHtml(label)}${isBuiltin ? ' <span style="font-size:11px;opacity:.55;">(内置)</span>' : ''}</span>
                        <button type="button" class="tm-sort-btn" data-gact="up" title="上移" ${i === 0 ? 'disabled style="opacity:.35"' : ''}>
                            <i class="fa-solid fa-chevron-up"></i>
                        </button>
                        <button type="button" class="tm-sort-btn" data-gact="down" title="下移" ${i === order.length - 1 ? 'disabled style="opacity:.35"' : ''}>
                            <i class="fa-solid fa-chevron-down"></i>
                        </button>
                        ${isBuiltin
                            ? (BUILTIN_TABS[id].canHide
                                ? `<button type="button" class="tm-sort-btn" data-gact="toggle-hide" title="${isHidden ? '显示' : '隐藏'}">
                                       <i class="fa-regular ${isHidden ? 'fa-eye-slash' : 'fa-eye'}"></i>
                                   </button>`
                                : `<span style="width:26px;"></span>`)
                            : `<button type="button" class="tm-sort-btn" data-gact="rename" title="改名"><i class="fa-solid fa-pen"></i></button>
                               <button type="button" class="tm-sort-btn" data-gact="del" title="删除" style="color:var(--tm-danger);"><i class="fa-regular fa-trash-can"></i></button>`
                        }
                    </div>
                `;
            }).join('');

            listEl.querySelectorAll('[data-gact]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const tid = btn.closest('.tm-group-row').dataset.tid;
                    const ord = getNormalizedTabOrder();
                    const idx = ord.indexOf(tid);
                    if (idx < 0) return;
                    const act = btn.dataset.gact;

                    if (act === 'up' && idx > 0) {
                        [ord[idx - 1], ord[idx]] = [ord[idx], ord[idx - 1]];
                        state.data.tabOrder = ord;
                    } else if (act === 'down' && idx < ord.length - 1) {
                        [ord[idx + 1], ord[idx]] = [ord[idx], ord[idx + 1]];
                        state.data.tabOrder = ord;
                    } else if (act === 'toggle-hide') {
                        const set = new Set(state.data.hiddenTabs || []);
                        if (set.has(tid)) set.delete(tid);
                        else set.add(tid);
                        state.data.hiddenTabs = Array.from(set);
                    } else if (act === 'rename') {
                        const g = state.data.groups.find(x => x.id === tid);
                        if (!g) return;
                        const nextName = prompt('输入新的分组名称：', g.name);
                        if (nextName && nextName.trim()) g.name = nextName.trim().slice(0, 24);
                    } else if (act === 'del') {
                        const gIdx = state.data.groups.findIndex(x => x.id === tid);
                        if (gIdx < 0) return;
                        if (!confirm(`确定删除分组「${state.data.groups[gIdx].name}」？\n里面的美化会安全保留在「未分组」中。`)) return;
                        state.data.groups.splice(gIdx, 1);
                        state.data.tabOrder = ord.filter(x => x !== tid);
                        Object.values(state.data.themes).forEach(m => { if (m.groupId === tid) delete m.groupId; });
                        if (state.activeGroup === tid) state.activeGroup = '__all__';
                    }
                    saveData();
                    renderList(modal);
                    renderAll({ keepScroll: true });
                });
            });
        };

        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">管理分组与顶部顺序</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <label class="tm-field-label" style="margin-top:0;">按上下箭头自由排顶栏顺序，内置标签可点眼睛隐藏</label>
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
            const id = uid('grp');
            state.data.groups.push({ id, name: name.slice(0, 24) });
            state.data.tabOrder = [...getNormalizedTabOrder(), id];
            input.value = '';
            saveData();
            renderList(modal);
            renderGroupsBar();
            showToast(`已新建分组「${name}」`);
        };
        modal.querySelector('#tm-new-grp-btn').addEventListener('click', addGroup);
        modal.querySelector('#tm-new-grp-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') addGroup(); });
    }

    async function openStorageModal() {
        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">预览图存储统计与清理</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="tm-stat-box" id="tm-stat-box">正在统计…</div>
            <div class="tm-modal-footer">
                <button type="button" class="tm-btn" data-close="1">关闭</button>
                <button type="button" class="tm-btn tm-btn-primary" id="tm-clean-orphans" style="display:none;">清理残留图片</button>
            </div>
        `, { center: true });

        modal.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => modal.remove()));
        const stats = await computeStorageStats();
        const box = modal.querySelector('#tm-stat-box');
        box.innerHTML = `
            <div>已有预览图的美化：<b>${stats.themeCount}</b> 套（共 <b>${stats.totalImgs}</b> 张原图）</div>
            <div>本地数据库占用：<b>${stats.totalMB} MB</b>（平时仅加载小封面，几乎不占运行内存）</div>
            <div>已删除美化的残留图：<b>${stats.orphanKeys.length}</b> 套</div>
        `;
        const cleanBtn = modal.querySelector('#tm-clean-orphans');
        if (stats.orphanKeys.length > 0) {
            cleanBtn.style.display = 'inline-flex';
            cleanBtn.addEventListener('click', async () => {
                await cleanOrphanImages(stats.orphanKeys);
                modal.remove();
                showToast(`已清理 ${stats.orphanKeys.length} 套残留预览图 ✨`);
            });
        }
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
                <button type="button" class="tm-action-item" data-mact="toggle-series-collapse">
                    <i class="fa-solid fa-layer-group"></i> <span>同系列合并显示：<b>${state.data.collapseSeries ? '已开启' : '已关闭'}</b></span>
                </button>
                <button type="button" class="tm-action-item" data-mact="groups">
                    <i class="fa-regular fa-folder-open"></i> <span>管理分组（新建/改名/排序）</span>
                </button>
                <button type="button" class="tm-action-item" data-mact="storage">
                    <i class="fa-solid fa-hard-drive"></i> <span>预览图存储统计与清理</span>
                </button>
                <button type="button" class="tm-action-item" data-mact="export">
                    <i class="fa-solid fa-download"></i> <span>导出备份（含分组、系列与预览图）</span>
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
                if (val === 'list') state.data.viewMode = 'list';
                else {
                    state.data.viewMode = 'grid';
                    state.data.gridCols = Number(val.replace('grid-', '')) || 2;
                }
                state.expandedTheme = null;
                saveData();
                modal.remove();
                renderHeaderState();
                renderContent({ keepScroll: true });
            });
        });

        modal.querySelectorAll('[data-mact]').forEach(btn => {
            btn.addEventListener('click', () => {
                const act = btn.dataset.mact;
                modal.remove();
                if (act === 'toggle-series-collapse') {
                    state.data.collapseSeries = !state.data.collapseSeries;
                    saveData();
                    renderContent({ keepScroll: true });
                    showToast(state.data.collapseSeries ? '已开启同系列折叠合并' : '已切换为全部平铺显示');
                }
                else if (act === 'groups') openGroupManagerModal();
                else if (act === 'storage') openStorageModal();
                else if (act === 'export') exportBackup();
                else if (act === 'import') state.shellEl.querySelector('#tm-import-input').click();
            });
        });
    }

    async function exportBackup() {
        showToast('正在打包备份…');
        const db = await openDB();
        const tx = db.transaction([STORE_FULLS, STORE_THUMBS], 'readonly');
        const fKeysReq = tx.objectStore(STORE_FULLS).getAllKeys();
        const fValsReq = tx.objectStore(STORE_FULLS).getAll();
        const tKeysReq = tx.objectStore(STORE_THUMBS).getAllKeys();
        const tValsReq = tx.objectStore(STORE_THUMBS).getAll();
        await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });

        const previewsObj = {};
        (fKeysReq.result || []).forEach((k, i) => { previewsObj[String(k)] = fValsReq.result[i]; });
        const thumbsObj = {};
        (tKeysReq.result || []).forEach((k, i) => { thumbsObj[String(k)] = tValsReq.result[i]; });

        const payload = {
            app: 'st-theme-manager',
            version: 3,
            exportedAt: new Date().toISOString(),
            data: state.data,
            previews: previewsObj,
            thumbs: thumbsObj,
        };
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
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
            const parsed = JSON.parse(await file.text());
            if (!parsed?.data || !Array.isArray(parsed.data.groups)) throw new Error('备份文件格式不正确');
            const cols = Number(parsed.data.gridCols);
            state.data = {
                version: 3,
                viewMode: parsed.data.viewMode === 'grid' ? 'grid' : 'list',
                gridCols: [1, 2, 3, 4].includes(cols) ? cols : 2,
                collapsed: Boolean(parsed.data.collapsed),
                collapseSeries: parsed.data.collapseSeries !== false,
                groups: parsed.data.groups,
                tabOrder: Array.isArray(parsed.data.tabOrder) ? parsed.data.tabOrder : ['__all__', '__ungrouped__', '__recent__', '__fav__', ...parsed.data.groups.map(g => g.id)],
                hiddenTabs: Array.isArray(parsed.data.hiddenTabs) ? parsed.data.hiddenTabs : [],
                series: Array.isArray(parsed.data.series) ? parsed.data.series : [],
                recent: Array.isArray(parsed.data.recent) ? parsed.data.recent.slice(0, MAX_RECENT) : [],
                order: Array.isArray(parsed.data.order) ? parsed.data.order : [],
                themes: parsed.data.themes && typeof parsed.data.themes === 'object' ? parsed.data.themes : {},
            };
            saveData();

            if (parsed.previews && typeof parsed.previews === 'object') {
                const thumbsMap = parsed.thumbs || {};
                for (const [k, v] of Object.entries(parsed.previews)) {
                    const arr = typeof v === 'string' ? [v] : (Array.isArray(v) ? v : []);
                    if (arr.length > 0) {
                        await saveFullAndThumb(k, arr, thumbsMap[k]?.thumb || null);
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
        await loadThumbsOnly();

        if (!injectInlineManager()) {
            let tries = 0;
            const timer = setInterval(() => {
                tries += 1;
                if (injectInlineManager() || tries > 60) clearInterval(timer);
            }, 400);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
