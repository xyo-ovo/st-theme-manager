/**
 * 美化管理器 (Theme Manager) v2.4 for SillyTavern / TauriTavern
 * - Shadow DOM 物理级样式隔离：100% 免疫一切外部美化 CSS 污染！
 * - 全量内联极简 SVG 图标：零外部字体依赖，滚动点击更轻快
 * - 精准锚点不跑偏 & 整理模式保持卡片排列一致（不再错位）
 * - 单张完整原图 + 轻量裁剪封面（~20KB），按需加载原图释放内存
 * - 自定义列数、顶部标签全自定义排序/隐藏、最近使用、同系列合集、真改名
 */

(function () {
    'use strict';

    const EXT_KEY = 'st_theme_manager';
    const LS_KEY = 'st_theme_manager_backup_v1';
    const DB_NAME = 'st_theme_manager_db';
    const DB_VERSION = 2;
    const STORE_FULLS = 'previews';
    const STORE_THUMBS = 'thumbs';

    const PAGE_SIZE = 16;
    const THUMB_W = 480;
    const THUMB_H = 330;
    const RAW_KEEP_MAX_BYTES = 2.5 * 1024 * 1024;
    const FULL_IMG_MAX_WIDTH = 1440;
    const MAX_RECENT = 15;

    const BUILTIN_TABS = {
        __all__: { id: '__all__', label: '全部', canHide: false },
        __ungrouped__: { id: '__ungrouped__', label: '未分组', canHide: true },
        __recent__: { id: '__recent__', label: '最近', canHide: true },
        __fav__: { id: '__fav__', label: '★ 收藏', canHide: true },
    };

    const DEFAULT_DATA = {
        version: 4,
        viewMode: 'list',
        gridCols: 2,
        collapsed: false,
        collapseSeries: true,
        groups: [
            { id: 'grp_light', name: '浅色' },
            { id: 'grp_dark', name: '暗黑' },
            { id: 'grp_cute', name: '可爱' },
        ],
        tabOrder: ['__all__', '__ungrouped__', '__recent__', '__fav__', 'grp_light', 'grp_dark', 'grp_cute'],
        hiddenTabs: [],
        series: [],
        recent: [],
        order: [],
        themes: {},
    };

    /* ======================================================================
       轻量内联 SVG 图标（零字体依赖、不被外部主题破坏、极速渲染）
       ====================================================================== */

    const SVG_PATHS = {
        search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
        list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
        grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
        sort: '<path d="m3 8 4-4 4 4M7 4v16M13 8h8M13 12h6M13 16h4"/>',
        expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
        compress: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7"/>',
        moreV: '<circle cx="12" cy="5" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.5" fill="currentColor" stroke="none"/>',
        moreH: '<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
        arrowLeft: '<path d="m15 18-6-6 6-6"/>',
        chevDown: '<path d="m6 9 6 6 6-6"/>',
        chevUp: '<path d="m18 15-6-6-6 6"/>',
        chevRight: '<path d="m9 18 6-6-6-6"/>',
        chevLeft: '<path d="m15 18-6-6 6-6"/>',
        anglesUp: '<path d="m17 11-5-5-5 5M17 18l-5-5-5 5"/>',
        close: '<path d="M18 6 6 18M6 6l12 12"/>',
        star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
        starFill: '<polygon fill="currentColor" points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
        image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
        crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
        folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>',
        layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 12 12 17 22 12"/><polyline points="2 17 12 22 22 17"/>',
        pen: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
        trash: '<path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
        check: '<polyline points="20 6 9 17 4 12"/>',
        grip: '<circle cx="9" cy="5" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="5" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="19" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="19" r="1.3" fill="currentColor" stroke="none"/>',
        sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
        eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
        eyeOff: '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20"/>',
        drive: '<line x1="22" y1="12" x2="2" y2="12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
        download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
        upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
        zoomIn: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>',
        zoomOut: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/>',
        circleX: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
    };

    function icon(name, size = 14) {
        const path = SVG_PATHS[name] || '';
        return `<svg class="tm-svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
    }

    /* ======================================================================
       Shadow DOM 内部完整样式（100% 物理隔离，任何酒馆美化无法污染！）
       ====================================================================== */

    const SHADOW_CSS = `
:host {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    font-size: 14px;
    line-height: 1.4;
    -webkit-font-smoothing: antialiased;
    color-scheme: light dark;
}
*, *::before, *::after { box-sizing: border-box; }
button, input { font-family: inherit; }
.tm-svg { display: inline-block; vertical-align: middle; flex-shrink: 0; }

.tm-light {
    --tm-panel-bg: #f6f7f9;
    --tm-card-bg: #ffffff;
    --tm-header-bg: #ffffff;
    --tm-ink: #1e2229;
    --tm-ink-sub: #6c7380;
    --tm-line: rgba(20, 24, 31, 0.1);
    --tm-pill-bg: #f1f3f6;
    --tm-pill-active-bg: #1e2229;
    --tm-pill-active-ink: #ffffff;
    --tm-input-bg: #eef0f4;
    --tm-cover-empty-bg: #f1f3f6;
    --tm-accent: #272b35;
    --tm-accent-ink: #ffffff;
    --tm-danger: #e5484d;
}
.tm-dark {
    --tm-panel-bg: #16181e;
    --tm-card-bg: #1f222a;
    --tm-header-bg: #1c1f26;
    --tm-ink: #f1f3f5;
    --tm-ink-sub: #9aa2b1;
    --tm-line: rgba(255, 255, 255, 0.11);
    --tm-pill-bg: #262a33;
    --tm-pill-active-bg: #f1f3f5;
    --tm-pill-active-ink: #16181e;
    --tm-input-bg: #272b35;
    --tm-cover-empty-bg: #252932;
    --tm-accent: #e6e9ef;
    --tm-accent-ink: #16181e;
    --tm-danger: #f05a5f;
}

.tm-shell {
    width: 100%;
    background: var(--tm-panel-bg);
    color: var(--tm-ink);
    border: 1px solid var(--tm-line);
    border-radius: 16px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    position: relative;
    pointer-events: auto;
}
.tm-shell.tm-fullscreen {
    position: fixed;
    inset: 0;
    z-index: 99999;
    height: 100dvh;
    width: 100vw;
    border-radius: 0;
    border: none;
    margin: 0;
}
.tm-exit-fs-btn {
    display: none;
    height: 30px;
    padding: 0 9px;
    border-radius: 9px;
    border: 1px solid var(--tm-line);
    background: var(--tm-card-bg);
    color: var(--tm-ink);
    align-items: center;
    gap: 4px;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
}
.tm-shell.tm-fullscreen .tm-exit-fs-btn { display: inline-flex; }
.tm-shell.tm-fullscreen .tm-collapse-caret { display: none; }
.tm-shell.tm-collapsed .tm-collapsible { display: none !important; }

.tm-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 9px 11px;
    background: var(--tm-header-bg);
    border-bottom: 1px solid var(--tm-line);
    flex-shrink: 0;
}
.tm-shell.tm-fullscreen .tm-header { padding-top: calc(10px + env(safe-area-inset-top, 0px)); }
.tm-shell.tm-collapsed .tm-header { border-bottom: none; }
.tm-header-left {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    cursor: pointer;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
}
.tm-collapse-caret { color: var(--tm-ink-sub); display: inline-flex; }
.tm-shell.tm-collapsed .tm-collapse-caret { transform: rotate(-90deg); }
.tm-header-title { font-size: 14px; font-weight: 700; color: var(--tm-ink); white-space: nowrap; }
.tm-header-count { font-size: 11.5px; color: var(--tm-ink-sub); font-weight: 500; }
.tm-header-actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }

.tm-icon-btn {
    height: 30px;
    min-width: 30px;
    padding: 0 7px;
    border-radius: 9px;
    border: 1px solid var(--tm-line);
    background: var(--tm-card-bg);
    color: var(--tm-ink);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
}
.tm-icon-btn:active { transform: scale(0.94); }
.tm-icon-btn.tm-active { background: var(--tm-pill-active-bg); color: var(--tm-pill-active-ink); border-color: transparent; }
.tm-cols-btn { font-size: 11.5px; font-weight: 600; padding: 0 7px; }

.tm-search-wrap { padding: 8px 11px 2px 11px; background: var(--tm-header-bg); display: none; flex-shrink: 0; }
.tm-search-wrap.tm-show { display: block; }
.tm-search-box {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 11px;
    height: 34px;
    border-radius: 10px;
    background: var(--tm-input-bg);
    border: 1px solid transparent;
    color: var(--tm-ink-sub);
}
.tm-search-box:focus-within { border-color: var(--tm-accent); }
.tm-search-box input { flex: 1; border: none; background: transparent; color: var(--tm-ink); font-size: 13px; outline: none; min-width: 0; }
.tm-search-box input::placeholder { color: var(--tm-ink-sub); }
.tm-search-clear { border: none; background: transparent; color: var(--tm-ink-sub); cursor: pointer; padding: 3px; display: none; align-items: center; }
.tm-search-clear.tm-show { display: inline-flex; }

.tm-groups-bar {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 8px 11px;
    background: var(--tm-header-bg);
    border-bottom: 1px solid var(--tm-line);
    overflow-x: auto;
    scrollbar-width: none;
    flex-shrink: 0;
    -webkit-overflow-scrolling: touch;
}
.tm-groups-bar::-webkit-scrollbar { display: none; }
.tm-group-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 5px 11px;
    border-radius: 999px;
    border: 1px solid var(--tm-line);
    background: var(--tm-pill-bg);
    color: var(--tm-ink);
    font-size: 12.5px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    flex-shrink: 0;
    -webkit-tap-highlight-color: transparent;
}
.tm-group-pill .tm-pill-count { font-size: 11px; opacity: 0.65; }
.tm-group-pill.tm-active { background: var(--tm-pill-active-bg); color: var(--tm-pill-active-ink); border-color: transparent; }
.tm-group-pill.tm-pill-add { border-style: dashed; background: transparent; color: var(--tm-ink-sub); padding: 5px 10px; }

.tm-sort-banner {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 11px;
    background: var(--tm-input-bg);
    color: var(--tm-ink);
    font-size: 12px;
    border-bottom: 1px solid var(--tm-line);
    flex-shrink: 0;
}
.tm-sort-banner.tm-show { display: flex; }

.tm-body {
    max-height: 440px;
    overflow-y: auto;
    padding: 10px;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
}
.tm-shell.tm-fullscreen .tm-body { flex: 1; max-height: none; padding: 12px; }

.tm-items.tm-view-grid { display: grid; grid-template-columns: repeat(var(--tm-cols, 2), minmax(0, 1fr)); gap: 9px; }
.tm-items.tm-view-grid.tm-cols-3 { gap: 8px; }
.tm-items.tm-view-grid.tm-cols-4 { gap: 6px; }
.tm-items.tm-view-list { display: flex; flex-direction: column; gap: 8px; }

.tm-card {
    background: var(--tm-card-bg);
    border: 1.5px solid var(--tm-line);
    border-radius: 13px;
    overflow: hidden;
    position: relative;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
    cursor: pointer;
    contain: layout style;
}
.tm-card.tm-current { border-color: var(--tm-accent); }
.tm-card.tm-selected { border-color: var(--tm-accent); box-shadow: inset 0 0 0 1px var(--tm-accent); }
.tm-card.tm-dragging { opacity: 0.45; }
.tm-card.tm-drag-over { border-color: var(--tm-accent); border-style: dashed; }

.tm-view-grid .tm-card { display: flex; flex-direction: column; }
.tm-view-grid .tm-cover {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 11;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--tm-cover-empty-bg);
}
.tm-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.tm-cover-placeholder {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 6px;
    text-align: center;
    background: var(--tm-cover-empty-bg);
    color: var(--tm-ink);
}
.tm-cover-initial { font-size: 22px; font-weight: 700; opacity: 0.24; line-height: 1; }
.tm-cover-upload-hint {
    font-size: 10px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--tm-card-bg);
    border: 1px solid var(--tm-line);
    color: var(--tm-ink-sub);
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 3px;
}
.tm-cols-3 .tm-cover-upload-hint, .tm-cols-4 .tm-cover-upload-hint { display: none; }

.tm-img-count {
    position: absolute;
    right: 6px;
    bottom: 6px;
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(20, 22, 28, 0.62);
    color: #ffffff;
    font-size: 9.5px;
    font-weight: 600;
    pointer-events: none;
}
.tm-view-list .tm-img-count { display: none; }

.tm-current-pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--tm-accent);
    color: var(--tm-accent-ink);
    font-size: 10px;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    line-height: 1.35;
}
.tm-fav-dot {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 23px;
    height: 23px;
    border-radius: 50%;
    border: none;
    background: rgba(20, 22, 28, 0.36);
    color: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    z-index: 2;
}
.tm-fav-dot.tm-is-fav { background: #f59e0b; color: #ffffff; }
.tm-cols-4 .tm-fav-dot { width: 20px; height: 20px; top: 4px; right: 4px; }

.tm-view-grid .tm-info { padding: 7px 8px 8px 9px; display: flex; flex-direction: column; gap: 4px; flex: 1; }
.tm-cols-3 .tm-info, .tm-cols-4 .tm-info { padding: 6px; }
.tm-info-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 3px; }
.tm-name {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--tm-ink);
    line-height: 1.3;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
    flex: 1;
}
.tm-cols-3 .tm-name { font-size: 11.5px; -webkit-line-clamp: 1; }
.tm-cols-4 .tm-name { font-size: 11px; -webkit-line-clamp: 1; }

.tm-more-btn {
    width: 26px;
    height: 26px;
    border-radius: 8px;
    border: none;
    background: transparent;
    color: var(--tm-ink-sub);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
}
.tm-cols-4 .tm-more-btn { width: 20px; height: 20px; }

.tm-meta-row { display: flex; align-items: center; justify-content: space-between; gap: 4px; margin-top: auto; }
.tm-meta-left { display: flex; align-items: center; gap: 4px; min-width: 0; overflow: hidden; }
.tm-tag {
    font-size: 10px;
    color: var(--tm-ink-sub);
    background: var(--tm-input-bg);
    padding: 2px 6px;
    border-radius: 6px;
    max-width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    display: inline-flex;
    align-items: center;
    gap: 3px;
}
.tm-cols-4 .tm-tag { display: none; }

/* 单列列表 */
.tm-view-list .tm-card { display: flex; flex-direction: column; }
.tm-list-row { display: flex; align-items: center; gap: 9px; padding: 8px 9px; }
.tm-view-list .tm-cover { width: 56px; height: 42px; border-radius: 9px; overflow: hidden; flex-shrink: 0; position: relative; }
.tm-view-list .tm-cover-initial { font-size: 17px; }
.tm-view-list .tm-cover-upload-hint { display: none; }
.tm-view-list .tm-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.tm-view-list .tm-name { -webkit-line-clamp: 1; font-size: 13.5px; }
.tm-list-right { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }

.tm-expand-btn {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    border: none;
    background: var(--tm-input-bg);
    color: var(--tm-ink-sub);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
}
.tm-card.tm-expanded .tm-expand-btn { transform: rotate(180deg); color: var(--tm-ink); }
.tm-list-expand { padding: 9px 10px 10px 10px; border-top: 1px solid var(--tm-line); background: var(--tm-panel-bg); }

.tm-gallery-strip { display: flex; gap: 8px; overflow-x: auto; scroll-snap-type: x mandatory; -webkit-overflow-scrolling: touch; padding-bottom: 4px; }
.tm-gallery-item {
    position: relative;
    flex: 0 0 82%;
    max-width: 300px;
    aspect-ratio: 16 / 11;
    border-radius: 10px;
    overflow: hidden;
    background: var(--tm-card-bg);
    border: 1px solid var(--tm-line);
    scroll-snap-align: start;
}
.tm-gallery-item.tm-single { flex: 1 0 100%; max-width: 100%; }
.tm-gallery-item img { width: 100%; height: 100%; object-fit: contain; background: var(--tm-cover-empty-bg); display: block; }
.tm-gallery-badge {
    position: absolute;
    left: 7px;
    bottom: 7px;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(20, 22, 28, 0.62);
    color: #ffffff;
    font-size: 10px;
    font-weight: 600;
}
.tm-expand-no-img {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 5px;
    color: var(--tm-ink-sub);
    font-size: 12px;
    width: 100%;
    height: 112px;
    border: 1.5px dashed var(--tm-line);
    border-radius: 10px;
    background: var(--tm-card-bg);
}
.tm-expand-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.tm-mini-btn {
    height: 29px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1px solid var(--tm-line);
    background: var(--tm-card-bg);
    color: var(--tm-ink);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
}
.tm-mini-btn.tm-primary { background: var(--tm-accent); color: var(--tm-accent-ink); border-color: transparent; }

/* 整理模式控件 */
.tm-sort-controls {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: 5px 7px;
    border-top: 1px solid var(--tm-line);
    background: var(--tm-input-bg);
}
.tm-sorting .tm-sort-controls { display: flex; }
.tm-view-list.tm-sorting .tm-sort-controls { border-top: none; background: transparent; padding: 0; flex-shrink: 0; }
.tm-sort-btn {
    width: 26px;
    height: 26px;
    border-radius: 7px;
    border: 1px solid var(--tm-line);
    background: var(--tm-card-bg);
    color: var(--tm-ink);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
}
.tm-drag-handle { cursor: grab; touch-action: none; color: var(--tm-ink-sub); padding: 3px 5px; display: inline-flex; align-items: center; }

.tm-select-check {
    display: none;
    position: absolute;
    top: 6px;
    left: 6px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 2px solid #ffffff;
    background: rgba(0, 0, 0, 0.35);
    color: #ffffff;
    align-items: center;
    justify-content: center;
    z-index: 4;
}
.tm-sorting .tm-select-check { display: flex; }
.tm-card.tm-selected .tm-select-check { background: var(--tm-accent); border-color: var(--tm-accent); color: var(--tm-accent-ink); }
.tm-view-list .tm-select-check { position: static; flex-shrink: 0; border-color: var(--tm-line); background: var(--tm-input-bg); color: transparent; }
.tm-view-list .tm-card.tm-selected .tm-select-check { color: var(--tm-accent-ink); background: var(--tm-accent); border-color: var(--tm-accent); }

.tm-load-more { grid-column: 1 / -1; text-align: center; padding: 8px 0 4px 0; }

.tm-batch-bar {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 9px 12px;
    background: var(--tm-header-bg);
    border-top: 1px solid var(--tm-line);
    flex-shrink: 0;
}
.tm-shell.tm-fullscreen .tm-batch-bar { padding-bottom: calc(9px + env(safe-area-inset-bottom, 0px)); }
.tm-batch-bar.tm-show { display: flex; }

.tm-btn {
    height: 34px;
    padding: 0 12px;
    border-radius: 10px;
    border: 1px solid var(--tm-line);
    background: var(--tm-card-bg);
    color: var(--tm-ink);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
}
.tm-btn.tm-btn-primary { background: var(--tm-accent); color: var(--tm-accent-ink); border-color: transparent; }
.tm-empty { text-align: center; padding: 34px 16px; color: var(--tm-ink-sub); font-size: 13px; grid-column: 1 / -1; }

/* 系列合集卡片 */
.tm-card.tm-series-card {
    overflow: visible;
    margin-top: 6px;
    border-color: color-mix(in srgb, var(--tm-ink) 22%, transparent);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
}
.tm-view-grid .tm-card.tm-series-card::before,
.tm-view-grid .tm-card.tm-series-card::after {
    content: '';
    position: absolute;
    left: 8px;
    right: 8px;
    height: 6px;
    border-radius: 10px 10px 0 0;
    border: 1.5px solid color-mix(in srgb, var(--tm-ink) 16%, transparent);
    border-bottom: none;
    background: var(--tm-card-bg);
    pointer-events: none;
}
.tm-view-grid .tm-card.tm-series-card::before { top: -5px; z-index: -1; }
.tm-view-grid .tm-card.tm-series-card::after { left: 16px; right: 16px; top: -9px; opacity: 0.65; z-index: -2; }
.tm-view-grid .tm-card.tm-series-card .tm-cover { border-radius: 11px 11px 0 0; }
.tm-view-list .tm-card.tm-series-card { margin-top: 0; border-left: 3.5px solid var(--tm-accent); }
.tm-series-top-badge {
    position: absolute;
    top: 6px;
    right: 6px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--tm-accent);
    color: var(--tm-accent-ink);
    font-size: 10px;
    font-weight: 700;
    line-height: 1.4;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    z-index: 2;
    pointer-events: none;
}
.tm-view-list .tm-series-top-badge { display: none; }
.tm-series-sub { font-size: 10.5px; color: var(--tm-ink-sub); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tm-series-pill {
    font-size: 10px;
    font-weight: 600;
    color: var(--tm-accent-ink);
    background: var(--tm-accent);
    padding: 1.5px 7px;
    border-radius: 6px;
    white-space: nowrap;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 3px;
}

/* 弹窗 & 浮层（位于 portal Shadow DOM 内） */
.tm-portal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 100000;
    background: rgba(12, 15, 20, 0.52);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 12px;
    pointer-events: auto;
}
.tm-portal-backdrop.tm-center { align-items: center; }
.tm-sheet {
    width: 100%;
    max-width: 440px;
    background: var(--tm-card-bg);
    color: var(--tm-ink);
    border-radius: 18px;
    border: 1px solid var(--tm-line);
    padding: 14px;
    box-shadow: 0 14px 40px rgba(0, 0, 0, 0.28);
    max-height: 86vh;
    overflow-y: auto;
}
.tm-sheet-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 10px;
    margin-bottom: 8px;
    border-bottom: 1px solid var(--tm-line);
}
.tm-sheet-title { font-size: 15px; font-weight: 700; color: var(--tm-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; align-items: center; gap: 6px; }
.tm-action-list { display: flex; flex-direction: column; gap: 3px; }
.tm-action-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 10px 12px;
    border-radius: 11px;
    border: none;
    background: transparent;
    color: var(--tm-ink);
    font-size: 13.5px;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
}
.tm-action-item:active, .tm-action-item:hover { background: var(--tm-input-bg); }
.tm-action-item.tm-danger { color: var(--tm-danger); }
.tm-field-label { font-size: 12.5px; font-weight: 600; color: var(--tm-ink-sub); margin: 6px 0; display: block; }
.tm-input {
    width: 100%;
    height: 38px;
    padding: 0 12px;
    border-radius: 10px;
    border: 1px solid var(--tm-line);
    background: var(--tm-input-bg);
    color: var(--tm-ink);
    font-size: 14px;
    outline: none;
}
.tm-input:focus { border-color: var(--tm-accent); }
.tm-modal-footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }

.tm-group-row { display: flex; align-items: center; gap: 6px; padding: 7px 9px; border-radius: 10px; background: var(--tm-input-bg); margin-bottom: 7px; }
.tm-group-row.tm-row-hidden { opacity: 0.48; }
.tm-group-row-name { flex: 1; font-size: 13.5px; font-weight: 500; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tm-ink); }

.tm-mgr-img-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 8px 0 12px 0; }
.tm-mgr-img-card { border: 1px solid var(--tm-line); border-radius: 11px; overflow: hidden; background: var(--tm-input-bg); display: flex; flex-direction: column; }
.tm-mgr-img-thumb { width: 100%; aspect-ratio: 16 / 11; object-fit: cover; display: block; background: #14161b; cursor: pointer; }
.tm-mgr-img-bar { display: flex; align-items: center; justify-content: space-between; padding: 5px 7px; gap: 4px; font-size: 11px; color: var(--tm-ink); }

.tm-crop-stage { position: relative; width: 100%; aspect-ratio: 16 / 11; background: #111318; border-radius: 12px; overflow: hidden; touch-action: none; cursor: grab; user-select: none; }
.tm-crop-stage canvas { width: 100%; height: 100%; display: block; }
.tm-crop-grid {
    position: absolute;
    inset: 0;
    pointer-events: none;
    border: 2px solid rgba(255, 255, 255, 0.85);
    border-radius: 12px;
    background-image:
        linear-gradient(to right, rgba(255, 255, 255, 0.22) 1px, transparent 1px),
        linear-gradient(to bottom, rgba(255, 255, 255, 0.22) 1px, transparent 1px);
    background-size: 33.333% 33.333%;
}
.tm-crop-controls { display: flex; align-items: center; gap: 10px; margin-top: 12px; color: var(--tm-ink-sub); }
.tm-crop-controls input[type="range"] { flex: 1; accent-color: var(--tm-accent); }
.tm-crop-hint { font-size: 11.5px; color: var(--tm-ink-sub); margin-top: 6px; text-align: center; }

.tm-series-list { display: flex; flex-direction: column; gap: 8px; margin: 8px 0 12px 0; }
.tm-series-item { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 12px; border: 1.5px solid var(--tm-line); background: var(--tm-input-bg); cursor: pointer; }
.tm-series-item.tm-current { border-color: var(--tm-accent); background: var(--tm-card-bg); }
.tm-series-thumb { width: 52px; height: 38px; border-radius: 8px; overflow: hidden; flex-shrink: 0; background: var(--tm-card-bg); display: flex; align-items: center; justify-content: center; font-size: 15px; font-weight: 700; color: var(--tm-ink-sub); }
.tm-series-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.tm-series-item-info { flex: 1; min-width: 0; }
.tm-series-item-name { font-size: 13.5px; font-weight: 600; color: var(--tm-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tm-stat-box { padding: 12px; border-radius: 12px; background: var(--tm-input-bg); font-size: 13px; line-height: 1.75; margin: 8px 0 12px 0; color: var(--tm-ink); }

.tm-lightbox {
    position: fixed;
    inset: 0;
    z-index: 100010;
    background: rgba(0, 0, 0, 0.92);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 20px 14px;
    pointer-events: auto;
}
.tm-lightbox img { max-width: 100%; max-height: 76vh; border-radius: 12px; object-fit: contain; }
.tm-lightbox-nav { display: flex; align-items: center; gap: 14px; margin-top: 14px; color: #ffffff; font-size: 13px; }
.tm-lightbox-nav button {
    height: 34px;
    padding: 0 14px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.28);
    background: rgba(255, 255, 255, 0.12);
    color: #ffffff;
    font-size: 13px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
}
.tm-lightbox-caption { color: rgba(255, 255, 255, 0.85); font-size: 13px; font-weight: 500; margin-top: 8px; text-align: center; }
.tm-lightbox-close {
    position: absolute;
    top: calc(14px + env(safe-area-inset-top, 0px));
    right: 16px;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    border: none;
    background: rgba(255, 255, 255, 0.18);
    color: #ffffff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
}

.tm-toast {
    position: fixed;
    left: 50%;
    bottom: 28px;
    transform: translateX(-50%) translateY(10px);
    background: rgba(22, 24, 29, 0.94);
    color: #ffffff;
    padding: 9px 16px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 500;
    z-index: 100020;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.18s ease, transform 0.18s ease;
    white-space: nowrap;
    max-width: 88vw;
    overflow: hidden;
    text-overflow: ellipsis;
}
.tm-toast.tm-show { opacity: 1; transform: translateX(-50%) translateY(0); }
`;

    /* ======================================================================
       运行时状态
       ====================================================================== */

    const state = {
        data: structuredClone(DEFAULT_DATA),
        activeGroup: '__all__',
        searchQuery: '',
        searchOpen: false,
        sortMode: false,
        fullscreen: false,
        expandedTheme: null,
        selectedThemes: new Set(),
        thumbs: new Map(),
        expandedTempUrls: [],
        domThemesCache: [],
        displayEntries: [],
        renderedCount: 0,
        inlineShadow: null,
        portalShadow: null,
        shellEl: null,
        toastEl: null,
        toastTimer: null,
        saveTimer: null,
        scrollTicking: false,
    };

    /* ======================================================================
       工具与持久化
       ====================================================================== */

    function getSTContext() {
        try { return globalThis.SillyTavern?.getContext?.() || null; } catch { return null; }
    }

    function loadData() {
        let saved = null;
        const ctx = getSTContext();
        if (ctx?.extensionSettings?.[EXT_KEY]) saved = ctx.extensionSettings[EXT_KEY];
        else {
            try { const raw = localStorage.getItem(LS_KEY); if (raw) saved = JSON.parse(raw); } catch { /* ignore */ }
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
            try { localStorage.setItem(LS_KEY, JSON.stringify(state.data)); } catch { /* ignore */ }
            const ctx = getSTContext();
            if (ctx?.extensionSettings) {
                ctx.extensionSettings[EXT_KEY] = JSON.parse(JSON.stringify(state.data));
                if (typeof ctx.saveSettingsDebounced === 'function') ctx.saveSettingsDebounced();
            }
        }, 260);
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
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

    function getNormalizedTabOrder() {
        const builtinIds = Object.keys(BUILTIN_TABS);
        const groupIds = state.data.groups.map(g => g.id);
        const validSet = new Set([...builtinIds, ...groupIds]);
        const result = [];
        const seen = new Set();
        for (const id of (state.data.tabOrder || [])) {
            if (validSet.has(id) && !seen.has(id)) { result.push(id); seen.add(id); }
        }
        for (const id of [...builtinIds, ...groupIds]) {
            if (!seen.has(id)) { result.push(id); seen.add(id); }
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

    function detectIsLightTheme() {
        try {
            const probe = document.querySelector('#user-settings-block') || document.body;
            const bg = getComputedStyle(probe).backgroundColor;
            const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
            if (m) {
                const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
                if (a > 0.15) return (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000 >= 135;
            }
            const c = getComputedStyle(document.body).color;
            const cm = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            if (cm) return (Number(cm[1]) * 299 + Number(cm[2]) * 587 + Number(cm[3]) * 114) / 1000 < 130;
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

    function ensurePortalShadow() {
        if (state.portalShadow) return state.portalShadow;
        let host = document.getElementById('tm-portal-host');
        if (!host) {
            host = document.createElement('div');
            host.id = 'tm-portal-host';
            document.body.appendChild(host);
        }
        blockDrawerAutoClose(host);
        const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
        if (!shadow.querySelector('style[data-tm-css]')) {
            const st = document.createElement('style');
            st.dataset.tmCss = '1';
            st.textContent = SHADOW_CSS;
            shadow.appendChild(st);
        }
        state.portalShadow = shadow;
        return shadow;
    }

    function showToast(msg) {
        const portal = ensurePortalShadow();
        if (!state.toastEl) {
            state.toastEl = document.createElement('div');
            state.toastEl.className = 'tm-toast';
            portal.appendChild(state.toastEl);
        }
        state.toastEl.textContent = msg;
        state.toastEl.classList.add('tm-show');
        clearTimeout(state.toastTimer);
        state.toastTimer = setTimeout(() => state.toastEl.classList.remove('tm-show'), 2000);
    }

    function recordRecent(themeName) {
        if (!themeName) return;
        const list = state.data.recent.filter(n => n !== themeName);
        list.unshift(themeName);
        state.data.recent = list.slice(0, MAX_RECENT);
        saveData();
    }

    /* ======================================================================
       IndexedDB v2：轻量封面常驻 + 原图按需加载释放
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
        } catch { return dataUrl; }
    }

    function revokeBlobUrls(urls) {
        if (!Array.isArray(urls)) return;
        urls.forEach(u => { if (typeof u === 'string' && u.startsWith('blob:')) URL.revokeObjectURL(u); });
    }

    function setThumbCache(themeName, thumbDataUrl, count) {
        const old = state.thumbs.get(themeName);
        if (old?.thumbBlobUrl?.startsWith('blob:')) URL.revokeObjectURL(old.thumbBlobUrl);
        if (!thumbDataUrl || count <= 0) { state.thumbs.delete(themeName); return; }
        state.thumbs.set(themeName, { thumbBlobUrl: dataUrlToBlobUrl(thumbDataUrl), count });
    }

    let dbPromise = null;
    function openDB() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            if (!window.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(STORE_FULLS)) db.createObjectStore(STORE_FULLS);
                if (!db.objectStoreNames.contains(STORE_THUMBS)) db.createObjectStore(STORE_THUMBS);
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        return dbPromise;
    }

    async function loadThumbsOnly() {
        try {
            const db = await openDB();
            const tx = db.transaction([STORE_THUMBS, STORE_FULLS], 'readonly');
            const tKeysReq = tx.objectStore(STORE_THUMBS).getAllKeys();
            const tValsReq = tx.objectStore(STORE_THUMBS).getAll();
            const fKeysReq = tx.objectStore(STORE_FULLS).getAllKeys();
            await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });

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

            const missingKeys = (fKeysReq.result || []).map(String).filter(k => !hasThumbSet.has(k));
            if (missingKeys.length > 0) {
                for (const k of missingKeys) {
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
        } catch (err) {
            console.warn('[ThemeManager] loadThumbsOnly failed:', err);
        }
    }

    async function getFullImages(themeName) {
        try {
            const db = await openDB();
            const tx = db.transaction(STORE_FULLS, 'readonly');
            const req = tx.objectStore(STORE_FULLS).get(themeName);
            const val = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
            if (typeof val === 'string' && val.startsWith('data:image/')) return [val];
            if (Array.isArray(val)) return val.filter(u => typeof u === 'string' && u.startsWith('data:image/'));
        } catch { /* ignore */ }
        return [];
    }

    async function saveThumbRecord(themeName, thumbDataUrl, count) {
        setThumbCache(themeName, thumbDataUrl, count);
        const db = await openDB();
        const tx = db.transaction(STORE_THUMBS, 'readwrite');
        if (!thumbDataUrl || count <= 0) tx.objectStore(STORE_THUMBS).delete(themeName);
        else tx.objectStore(STORE_THUMBS).put({ thumb: thumbDataUrl, count }, themeName);
        await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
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
        await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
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
        tVals.forEach(v => { if (v?.thumb) totalBytes += (v.thumb.length * 3) / 4; });

        return { themeCount: fKeys.length, totalImgs, totalMB: (totalBytes / (1024 * 1024)).toFixed(2), orphanKeys };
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
       酒馆主题操作与真改名
       ====================================================================== */

    function getThemeSelect() { return document.getElementById('themes'); }

    function refreshDomThemesCache() {
        const select = getThemeSelect();
        if (!select) { state.domThemesCache = []; return state.domThemesCache; }
        const list = [];
        for (const opt of select.options) if (opt.value) list.push(opt.value);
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
        for (const name of domThemes) if (!orderedSet.has(name)) ordered.push(name);
        if (ordered.length !== state.data.order.length || ordered.some((v, i) => v !== state.data.order[i])) {
            state.data.order = ordered;
            saveData();
        }
        return ordered;
    }

    function applyTheme(themeName) {
        const select = getThemeSelect();
        if (!select) { showToast('未找到酒馆主题选择器'); return false; }
        const prev = select.value;
        recordRecent(themeName);
        if (prev === themeName) { showToast(`正在使用：${themeName}`); return true; }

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
            if (isCur && !existingPill) slot.insertAdjacentHTML('afterbegin', '<span class="tm-current-pill">使用中</span>');
            else if (!isCur && existingPill) existingPill.remove();
        });
        renderGroupsBar();
    }

    function findCardEl(container, themeName) {
        const cards = container.querySelectorAll('.tm-card[data-theme]');
        for (const c of cards) if (c.dataset.theme === themeName) return c;
        return null;
    }

    async function renameThemeReal(oldName, rawNewName) {
        const newName = rawNewName.trim().replace(/[\\/:*?"<>|]/g, '').trim();
        if (!newName) { showToast('名称不能为空或仅含非法字符'); return false; }
        if (newName === oldName) return true;
        if (getAllThemes().includes(newName)) { showToast('已存在同名的美化主题，换个名字吧'); return false; }

        const ctx = getSTContext();
        const headers = typeof ctx?.getRequestHeaders === 'function' ? ctx.getRequestHeaders() : { 'Content-Type': 'application/json' };

        let puModule = null;
        let themeObj = null;
        try {
            puModule = await import('/scripts/power-user.js');
            if (Array.isArray(puModule?.themes)) themeObj = puModule.themes.find(t => t && t.name === oldName) || null;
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
        if (!themeObj) { showToast('读取原美化数据失败，无法真改名'); return false; }

        const newThemeObj = { ...JSON.parse(JSON.stringify(themeObj)), name: newName };
        const saveRes = await fetch('/api/themes/save', { method: 'POST', headers, body: JSON.stringify(newThemeObj) });
        if (!saveRes.ok) { showToast(`保存新名称失败 (${saveRes.status})`); return false; }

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
                if (opt.value === oldName) { opt.value = newName; opt.textContent = newName; break; }
            }
            if (wasSelected) select.value = newName;
        }
        refreshDomThemesCache();

        const oi = state.data.order.indexOf(oldName);
        if (oi >= 0) state.data.order[oi] = newName;
        state.data.recent = state.data.recent.map(n => (n === oldName ? newName : n));
        if (state.data.themes[oldName]) {
            state.data.themes[newName] = { ...state.data.themes[oldName] };
            delete state.data.themes[oldName];
        }
        if (state.expandedTheme === oldName) state.expandedTheme = newName;
        if (state.selectedThemes.has(oldName)) { state.selectedThemes.delete(oldName); state.selectedThemes.add(newName); }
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

        renderAll({ keepScroll: true });
        showToast(`已改名为：${newName} ✨`);
        return true;
    }

    /* ======================================================================
       Shadow DOM 主界面注入（彻底隔绝一切外部美化污染！）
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

        const host = document.createElement('div');
        host.id = 'tm-inline-root';
        anchor.insertAdjacentElement('afterend', host);
        blockDrawerAutoClose(host);

        const shadow = host.attachShadow({ mode: 'open' });
        const styleEl = document.createElement('style');
        styleEl.textContent = SHADOW_CSS;
        shadow.appendChild(styleEl);

        const shell = document.createElement('div');
        shell.className = `tm-shell tm-light ${state.data.collapsed ? 'tm-collapsed' : ''}`;
        shell.id = 'tm-shell';
        shell.innerHTML = `
            <div class="tm-header">
                <div class="tm-header-left" data-act="toggle-collapse" title="展开/收起美化管理器">
                    <button type="button" class="tm-exit-fs-btn" data-act="exit-fullscreen" title="退出全屏">
                        ${icon('arrowLeft', 14)} 退出
                    </button>
                    <span class="tm-collapse-caret">${icon('chevDown', 14)}</span>
                    <span class="tm-header-title">美化管理</span>
                    <span class="tm-header-count" id="tm-total-count"></span>
                </div>
                <div class="tm-header-actions">
                    <button type="button" class="tm-icon-btn" data-act="toggle-search" title="搜索">${icon('search', 14)}</button>
                    <button type="button" class="tm-icon-btn" data-act="toggle-view" title="切换列表/画廊">${icon('grid', 14)}</button>
                    <button type="button" class="tm-icon-btn tm-cols-btn" data-act="cycle-cols" title="切换列数" style="display:none;">2列</button>
                    <button type="button" class="tm-icon-btn" data-act="toggle-sort" title="整理排序">
                        ${icon('sort', 14)} <span class="tm-sort-label">整理</span>
                    </button>
                    <button type="button" class="tm-icon-btn" data-act="toggle-fullscreen" title="全屏/还原">${icon('expand', 14)}</button>
                    <button type="button" class="tm-icon-btn" data-act="open-menu" title="更多">${icon('moreV', 14)}</button>
                </div>
            </div>

            <div class="tm-search-wrap tm-collapsible" id="tm-search-wrap">
                <div class="tm-search-box">
                    ${icon('search', 13)}
                    <input type="text" id="tm-search-input" placeholder="搜索美化或系列名…" autocomplete="off" />
                    <button type="button" class="tm-search-clear" id="tm-search-clear" title="清空">${icon('circleX', 14)}</button>
                </div>
            </div>

            <div class="tm-groups-bar tm-collapsible" id="tm-groups-bar"></div>

            <div class="tm-sort-banner tm-collapsible" id="tm-sort-banner">
                <span>拖抓手/点箭头排序，点卡片多选移分组或设系列</span>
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
        `;
        shadow.appendChild(shell);

        state.inlineShadow = shadow;
        state.shellEl = shell;
        ensurePortalShadow();

        bindShellEvents();
        syncThemeMode();
        renderAll({ keepScroll: false });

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
                renderAll({ keepScroll: true });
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
            if (e.target.closest('[data-add-group]')) { openGroupManagerModal(); return; }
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
            const portal = state.portalShadow;
            const topModal = portal?.querySelector('.tm-lightbox, .tm-portal-backdrop');
            if (topModal) topModal.remove();
            else if (state.fullscreen) toggleFullscreen(false);
        });
    }

    function clearExpandedTempUrls() {
        revokeBlobUrls(state.expandedTempUrls);
        state.expandedTempUrls = [];
    }

    /* ======================================================================
       顶部按钮与全屏切换（在 inlineShadow 与 portalShadow 间无损切换）
       ====================================================================== */

    function toggleFullscreen(force) {
        const next = typeof force === 'boolean' ? force : !state.fullscreen;
        if (next === state.fullscreen) return;
        const anchor = captureScrollAnchor();
        state.fullscreen = next;

        if (state.fullscreen) {
            if (state.data.collapsed) {
                state.data.collapsed = false;
                state.shellEl.classList.remove('tm-collapsed');
            }
            ensurePortalShadow().appendChild(state.shellEl);
        } else if (state.inlineShadow) {
            state.inlineShadow.appendChild(state.shellEl);
        }

        state.shellEl.classList.toggle('tm-fullscreen', state.fullscreen);
        const fsBtn = state.shellEl.querySelector('[data-act="toggle-fullscreen"]');
        if (fsBtn) fsBtn.innerHTML = icon(state.fullscreen ? 'compress' : 'expand', 14);
        if (anchor) requestAnimationFrame(() => restoreScrollAnchor(anchor));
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
            if (state.data.collapsed) { state.data.collapsed = false; state.shellEl.classList.remove('tm-collapsed'); }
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
            const anchor = captureScrollAnchor();
            state.data.viewMode = state.data.viewMode === 'grid' ? 'list' : 'grid';
            clearExpandedTempUrls();
            state.expandedTheme = null;
            saveData();
            renderHeaderState();
            renderContent({ keepScroll: true, presetAnchor: anchor });
        } else if (act === 'cycle-cols') {
            const anchor = captureScrollAnchor();
            const next = (state.data.gridCols % 4) + 1;
            state.data.gridCols = next;
            saveData();
            renderHeaderState();
            applyGridColsStyle();
            if (anchor) requestAnimationFrame(() => restoreScrollAnchor(anchor));
            showToast(`已切换为 ${next} 列画廊`);
        } else if (act === 'toggle-sort') {
            // 关键：在显示/隐藏顶部整理提示条之前就先抓锚点！
            const anchor = captureScrollAnchor();
            if (state.data.collapsed) { state.data.collapsed = false; state.shellEl.classList.remove('tm-collapsed'); }
            state.sortMode = !state.sortMode;
            state.selectedThemes.clear();
            clearExpandedTempUrls();
            state.expandedTheme = null;
            renderHeaderState();
            renderContent({ keepScroll: true, presetAnchor: anchor });
        } else if (act === 'open-menu') {
            openMoreMenu();
        } else if (act === 'batch-select-all') {
            const names = getSelectableNamesInCurrentEntries();
            const allSel = names.length > 0 && names.every(t => state.selectedThemes.has(t));
            if (allSel) names.forEach(t => state.selectedThemes.delete(t));
            else names.forEach(t => state.selectedThemes.add(t));
            syncSelectedCardClasses();
            updateBatchBar();
        } else if (act === 'batch-move') {
            if (state.selectedThemes.size === 0) { showToast('请先点击勾选要移动的美化'); return; }
            openMoveGroupModal(Array.from(state.selectedThemes));
        } else if (act === 'batch-series') {
            if (state.selectedThemes.size === 0) { showToast('请先点击勾选同系列的美化'); return; }
            openAssignSeriesModal(Array.from(state.selectedThemes));
        }
    }

    function getSelectableNamesInCurrentEntries() {
        const out = [];
        for (const e of state.displayEntries) {
            if (e.type === 'theme') out.push(e.name);
            else if (e.type === 'series') out.push(...e.members);
        }
        return out;
    }

    function syncSelectedCardClasses() {
        state.shellEl.querySelectorAll('#tm-items .tm-card').forEach(c => {
            if (c.dataset.theme) {
                c.classList.toggle('tm-selected', state.selectedThemes.has(c.dataset.theme));
            } else if (c.dataset.seriesId) {
                const entry = state.displayEntries.find(e => e.type === 'series' && e.seriesId === c.dataset.seriesId);
                const sel = Boolean(entry && entry.members.every(m => state.selectedThemes.has(m)));
                c.classList.toggle('tm-selected', sel);
            }
        });
    }

    /* ======================================================================
       渲染 & 精准锚点定位（整理模式保持排列顺序一致！）
       ====================================================================== */

    function renderAll({ keepScroll = true } = {}) {
        if (!state.shellEl) return;
        const anchor = keepScroll ? captureScrollAnchor() : null;
        renderHeaderState();
        renderGroupsBar();
        renderContent({ keepScroll, presetAnchor: anchor });
        updateBatchBar();
    }

    function renderHeaderState() {
        const all = getOrderedThemes();
        state.shellEl.querySelector('#tm-total-count').textContent = `(${all.length})`;

        const viewBtn = state.shellEl.querySelector('[data-act="toggle-view"]');
        viewBtn.innerHTML = icon(state.data.viewMode === 'grid' ? 'list' : 'grid', 14);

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
                ${icon('sliders', 12)} 分组
            </button>
        `;
    }

    function computeDisplayEntries() {
        const allThemes = getOrderedThemes();
        const domSet = new Set(allThemes);
        const validGroupIds = new Set(state.data.groups.map(g => g.id));
        const q = state.searchQuery.toLowerCase();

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

        // 关键修复：整理模式下也保持同系列合集不强行拆散，左右列永远 100% 一致不跑偏！
        const shouldCollapse = state.data.collapseSeries && !q && state.activeGroup !== '__recent__';
        if (!shouldCollapse) return themes.map(name => ({ type: 'theme', name }));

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

    function buildSortControlsHtml(idx, totalLen) {
        if (!state.sortMode) return '';
        return `
            <div class="tm-sort-controls" data-no-card="1">
                <span class="tm-drag-handle" title="拖动排序">${icon('grip', 14)}</span>
                <div style="display:flex;gap:4px;">
                    <button type="button" class="tm-sort-btn" data-move="top" title="置顶" ${idx === 0 ? 'disabled style="opacity:.35"' : ''}>${icon('anglesUp', 12)}</button>
                    <button type="button" class="tm-sort-btn" data-move="up" title="上移" ${idx === 0 ? 'disabled style="opacity:.35"' : ''}>${icon('chevUp', 12)}</button>
                    <button type="button" class="tm-sort-btn" data-move="down" title="下移" ${idx === totalLen - 1 ? 'disabled style="opacity:.35"' : ''}>${icon('chevDown', 12)}</button>
                </div>
            </div>
        `;
    }

    function buildEntryHtml(entry, idx, totalLen, currentTheme) {
        if (entry.type === 'series') return buildSeriesCardHtml(entry, idx, totalLen, currentTheme);
        return buildThemeCardHtml(entry.name, idx, totalLen, currentTheme);
    }

    function buildSeriesCardHtml(entry, idx, totalLen, currentTheme) {
        const { seriesId, seriesName, members } = entry;
        const isCurrent = members.includes(currentTheme);
        const isSelected = members.every(m => state.selectedThemes.has(m));
        let coverTheme = (isCurrent && state.thumbs.has(currentTheme))
            ? currentTheme
            : (members.find(m => state.thumbs.has(m)) || members[0]);
        const thumbInfo = state.thumbs.get(coverTheme);
        const initial = getFirstChar(seriesName);
        const variantPreview = members.slice(0, 3).map(m => getShortVariantLabel(m, seriesName)).join(' · ');
        const sortHtml = buildSortControlsHtml(idx, totalLen);

        const coverHtml = thumbInfo
            ? `<img src="${thumbInfo.thumbBlobUrl}" alt="${escapeHtml(seriesName)}" loading="lazy" decoding="async" />`
            : `<div class="tm-cover-placeholder"><span class="tm-cover-initial">${escapeHtml(initial)}</span></div>`;

        if (state.data.viewMode === 'list') {
            return `
                <div class="tm-card tm-series-card ${isCurrent ? 'tm-current' : ''} ${isSelected ? 'tm-selected' : ''}" data-series-id="${escapeHtml(seriesId)}">
                    <div class="tm-list-row">
                        <div class="tm-select-check">${icon('check', 11)}</div>
                        <div class="tm-cover">${coverHtml}</div>
                        <div class="tm-info">
                            <div class="tm-name">${escapeHtml(seriesName)}</div>
                            <div class="tm-meta-row">
                                <div class="tm-meta-left">
                                    <span class="tm-series-pill">${icon('layers', 10)} 系列 ${members.length}套</span>
                                    <span class="tm-series-sub">${escapeHtml(isCurrent ? `当前：${getShortVariantLabel(currentTheme, seriesName)}` : variantPreview)}</span>
                                </div>
                            </div>
                        </div>
                        <div class="tm-list-right tm-current-slot">
                            ${isCurrent ? '<span class="tm-current-pill">使用中</span>' : ''}
                            ${state.sortMode ? sortHtml : `<button type="button" class="tm-expand-btn" title="展开系列">${icon('chevRight', 13)}</button>`}
                        </div>
                    </div>
                </div>
            `;
        }

        return `
            <div class="tm-card tm-series-card ${isCurrent ? 'tm-current' : ''} ${isSelected ? 'tm-selected' : ''}" data-series-id="${escapeHtml(seriesId)}">
                <div class="tm-cover">
                    ${coverHtml}
                    ${state.sortMode ? `<div class="tm-select-check">${icon('check', 11)}</div>` : ''}
                    <span class="tm-series-top-badge">${icon('layers', 10)} 系列·${members.length}</span>
                </div>
                <div class="tm-info">
                    <div class="tm-info-top"><div class="tm-name">${escapeHtml(seriesName)}</div></div>
                    <div class="tm-series-sub">${escapeHtml(variantPreview)}</div>
                    <div class="tm-meta-row">
                        <span class="tm-series-pill">${icon('layers', 10)} ${members.length}套</span>
                        <span class="tm-current-slot">${isCurrent ? '<span class="tm-current-pill">使用中</span>' : ''}</span>
                    </div>
                </div>
                ${sortHtml}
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
        const sortHtml = buildSortControlsHtml(idx, totalLen);

        const coverHtml = coverUrl
            ? `<img src="${coverUrl}" alt="${escapeHtml(name)}" loading="lazy" decoding="async" />` +
              (imgCount > 1 ? `<span class="tm-img-count">${imgCount}图</span>` : '')
            : `<div class="tm-cover-placeholder">
                   <span class="tm-cover-initial">${escapeHtml(initial)}</span>
                   <span class="tm-cover-upload-hint" data-card-act="manage-imgs">${icon('image', 11)} 传预览图</span>
               </div>`;

        if (state.data.viewMode === 'list') {
            return `
                <div class="tm-card ${isCurrent ? 'tm-current' : ''} ${isSelected ? 'tm-selected' : ''} ${isExpanded ? 'tm-expanded' : ''}" data-theme="${escapeHtml(name)}">
                    <div class="tm-list-row">
                        <div class="tm-select-check">${icon('check', 11)}</div>
                        <div class="tm-cover" data-card-act="toggle-expand" title="点击展开预览图">${coverHtml}</div>
                        <div class="tm-info">
                            <div class="tm-name">${escapeHtml(name)}</div>
                            <div class="tm-meta-row">
                                <div class="tm-meta-left">
                                    <span class="tm-tag">${meta.fav ? '★ ' : ''}${escapeHtml(groupLabel)}</span>
                                    ${seriesObj ? `<span class="tm-series-pill">${escapeHtml(seriesObj.name)}</span>` : ''}
                                    ${imgCount > 0 ? `<span class="tm-tag" style="opacity:.78;">${icon('image', 10)} ${imgCount}图</span>` : ''}
                                </div>
                            </div>
                        </div>
                        <div class="tm-list-right tm-current-slot">
                            ${isCurrent ? '<span class="tm-current-pill">使用中</span>' : ''}
                            ${state.sortMode ? sortHtml : `
                                <button type="button" class="tm-expand-btn" data-card-act="toggle-expand" title="展开/收起预览图">${icon('chevDown', 13)}</button>
                                <button type="button" class="tm-more-btn" data-card-act="more" title="更多操作">${icon('moreV', 14)}</button>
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
                    ${state.sortMode ? `<div class="tm-select-check">${icon('check', 11)}</div>` : ''}
                    ${!state.sortMode ? `
                        <button type="button" class="tm-fav-dot ${meta.fav ? 'tm-is-fav' : ''}" data-card-act="fav" title="收藏">
                            ${icon(meta.fav ? 'starFill' : 'star', 11)}
                        </button>
                    ` : ''}
                </div>
                <div class="tm-info">
                    <div class="tm-info-top">
                        <div class="tm-name">${escapeHtml(name)}</div>
                        ${!state.sortMode ? `<button type="button" class="tm-more-btn" data-card-act="more" title="更多操作">${icon('moreH', 14)}</button>` : ''}
                    </div>
                    <div class="tm-meta-row">
                        <span class="tm-tag">${seriesObj ? escapeHtml(seriesObj.name) : escapeHtml(groupLabel)}</span>
                        <span class="tm-current-slot">${isCurrent ? '<span class="tm-current-pill">使用中</span>' : ''}</span>
                    </div>
                </div>
                ${sortHtml}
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
        box.innerHTML = `<div style="text-align:center;padding:16px;font-size:12px;opacity:.6;">加载预览图中…</div>`;

        clearExpandedTempUrls();
        const fulls = await getFullImages(name);
        if (state.expandedTheme !== name) return;

        const blobUrls = fulls.map(dataUrlToBlobUrl);
        state.expandedTempUrls = blobUrls;

        const galleryHtml = blobUrls.length === 0
            ? `<div class="tm-expand-no-img" data-card-act="manage-imgs">${icon('image', 20)}<span>还没有预览图，点此上传</span></div>`
            : `<div class="tm-gallery-strip">${blobUrls.map((u, i) => `
                  <div class="tm-gallery-item ${blobUrls.length === 1 ? 'tm-single' : ''}" data-card-act="lightbox" data-img-idx="${i}">
                      <img src="${u}" alt="${escapeHtml(name)} #${i + 1}" decoding="async" />
                      <span class="tm-gallery-badge">${i + 1}/${blobUrls.length}</span>
                  </div>
              `).join('')}</div>`;

        box.innerHTML = `
            ${galleryHtml}
            <div class="tm-expand-actions">
                <button type="button" class="tm-mini-btn tm-primary" data-card-act="apply">${icon('check', 12)} 应用</button>
                <button type="button" class="tm-mini-btn" data-card-act="manage-imgs">${icon('image', 12)} 预览图${blobUrls.length ? `(${blobUrls.length})` : ''}</button>
                <button type="button" class="tm-mini-btn" data-card-act="rename">${icon('pen', 12)} 改名</button>
                <button type="button" class="tm-mini-btn" data-card-act="move">${icon('folder', 12)} 分组</button>
                <button type="button" class="tm-mini-btn" data-card-act="series">${icon('layers', 12)} 系列</button>
                <button type="button" class="tm-mini-btn" data-card-act="fav">${icon(meta.fav ? 'starFill' : 'star', 12)} ${meta.fav ? '已藏' : '收藏'}</button>
            </div>
        `;
    }

    /**
     * 抓取当前视口里第一张完整可见（或露出超过一半）的卡片作为精准锚点
     */
    function captureScrollAnchor() {
        const body = state.shellEl?.querySelector('#tm-body');
        const container = state.shellEl?.querySelector('#tm-items');
        if (!body || !container || body.scrollTop <= 2) return null;

        const bodyRect = body.getBoundingClientRect();
        const cards = container.querySelectorAll('.tm-card');
        let best = null;
        for (const card of cards) {
            const rect = card.getBoundingClientRect();
            const visTop = Math.max(rect.top, bodyRect.top);
            const visBottom = Math.min(rect.bottom, bodyRect.bottom);
            const visH = visBottom - visTop;
            if (visH <= 0) continue;
            // 优先选顶部在视口内（完整露出）的第一张卡片
            if (rect.top >= bodyRect.top - 6) {
                best = { card, rect };
                break;
            }
            if (!best && visH >= rect.height * 0.45) {
                best = { card, rect };
            }
        }
        if (!best) return { theme: null, seriesId: null, delta: 0, scrollTop: body.scrollTop };

        const theme = best.card.dataset.theme || null;
        const seriesId = best.card.dataset.seriesId || null;
        return {
            theme,
            seriesId,
            delta: Math.max(0, best.rect.top - bodyRect.top),
            scrollTop: body.scrollTop,
        };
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

    function renderContent({ keepScroll = true, presetAnchor = null } = {}) {
        const container = state.shellEl.querySelector('#tm-items');
        const body = state.shellEl.querySelector('#tm-body');
        const anchor = keepScroll ? (presetAnchor || captureScrollAnchor()) : null;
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
                    <div style="opacity:.45;margin-bottom:8px;">${icon('folder', 28)}</div>
                    ${state.searchQuery ? '没有找到匹配的美化主题' : (state.activeGroup === '__recent__' ? '还没有最近使用记录哦～' : '这个分组里还没有美化哦～')}
                </div>
            `;
            body.scrollTop = 0;
            return;
        }

        let targetCount = prevCount;
        if (anchor && (anchor.theme || anchor.seriesId)) {
            const anchorIdx = state.displayEntries.findIndex(e => {
                if (anchor.theme && ((e.type === 'theme' && e.name === anchor.theme) || (e.type === 'series' && e.members.includes(anchor.theme)))) return true;
                if (anchor.seriesId && e.type === 'series' && e.seriesId === anchor.seriesId) return true;
                return false;
            });
            if (anchorIdx >= 0) targetCount = Math.max(targetCount, anchorIdx + PAGE_SIZE);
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
        for (let i = start; i < end; i++) html += buildEntryHtml(list[i], i, list.length, currentTheme);
        state.renderedCount = end;

        if (state.renderedCount < list.length) {
            html += `<div class="tm-load-more"><button type="button" class="tm-btn" data-load-more="1">加载更多（剩余 ${list.length - state.renderedCount} 项）</button></div>`;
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
            if (state.expandedTheme === themeName && state.data.viewMode === 'list') populateListExpand(newCard, themeName);
        }
    }

    /* ======================================================================
       单容器事件委托 & 排序（支持普通卡片与系列卡片）
       ====================================================================== */

    function getEntryKeyFromCard(card) {
        if (card.dataset.theme) return { type: 'theme', id: card.dataset.theme };
        if (card.dataset.seriesId) return { type: 'series', id: card.dataset.seriesId };
        return null;
    }

    function handleItemsClick(e) {
        if (e.target.closest('[data-load-more]')) { appendNextBatch(); return; }
        const card = e.target.closest('.tm-card');
        if (!card) return;

        // 整理模式排序箭头
        const moveBtn = e.target.closest('[data-move]');
        if (moveBtn) {
            e.stopPropagation();
            const key = getEntryKeyFromCard(card);
            if (key) moveEntryInVisibleList(key, moveBtn.dataset.move);
            return;
        }

        // 系列卡片点击
        if (card.dataset.seriesId) {
            const entry = state.displayEntries.find(x => x.type === 'series' && x.seriesId === card.dataset.seriesId);
            if (!entry) return;
            if (state.sortMode) {
                const allSel = entry.members.every(m => state.selectedThemes.has(m));
                entry.members.forEach(m => allSel ? state.selectedThemes.delete(m) : state.selectedThemes.add(m));
                card.classList.toggle('tm-selected', !allSel);
                updateBatchBar();
            } else {
                openSeriesDrawer(entry.seriesId, entry.members);
            }
            return;
        }

        const name = card.dataset.theme;
        if (!name) return;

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
        const card = handle.closest('.tm-card');
        if (!card) return;
        const key = getEntryKeyFromCard(card);
        if (key) startPointerDrag(e, card, key);
    }

    function getMembersOfEntry(entry) {
        return entry.type === 'series' ? entry.members : [entry.name];
    }

    function moveEntryInVisibleList(key, dir) {
        const list = state.displayEntries;
        const idx = list.findIndex(e => (e.type === 'theme' && key.type === 'theme' && e.name === key.id)
            || (e.type === 'series' && key.type === 'series' && e.seriesId === key.id));
        if (idx < 0) return;

        let targetIdx = -1;
        if (dir === 'top' && idx > 0) targetIdx = 0;
        else if (dir === 'up' && idx > 0) targetIdx = idx - 1;
        else if (dir === 'down' && idx < list.length - 1) targetIdx = idx + 1;
        if (targetIdx < 0 || targetIdx === idx) return;

        const fromNames = getMembersOfEntry(list[idx]);
        const targetNames = getMembersOfEntry(list[targetIdx]);
        reorderBlockInGlobalOrder(fromNames, targetNames, dir === 'down' ? 'after' : 'before');
        renderContent({ keepScroll: true });
    }

    function reorderBlockInGlobalOrder(fromNames, targetNames, position = 'before') {
        const fromSet = new Set(fromNames);
        const order = getOrderedThemes().filter(n => !fromSet.has(n));
        const anchorName = position === 'after' ? targetNames[targetNames.length - 1] : targetNames[0];
        let toIdx = order.indexOf(anchorName);
        if (toIdx < 0) {
            order.push(...fromNames);
        } else {
            if (position === 'after') toIdx += 1;
            order.splice(toIdx, 0, ...fromNames);
        }
        state.data.order = order;
        saveData();
    }

    function startPointerDrag(e, card, fromKey) {
        e.preventDefault();
        e.stopPropagation();
        card.classList.add('tm-dragging');

        const activeRoot = state.fullscreen ? state.portalShadow : state.inlineShadow;
        const container = state.shellEl.querySelector('#tm-items');
        let lastOverCard = null;

        const onMove = (ev) => {
            const el = activeRoot?.elementFromPoint ? activeRoot.elementFromPoint(ev.clientX, ev.clientY) : null;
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
                const toKey = getEntryKeyFromCard(lastOverCard);
                lastOverCard.classList.remove('tm-drag-over');
                if (toKey && (toKey.type !== fromKey.type || toKey.id !== fromKey.id)) {
                    const list = state.displayEntries;
                    const fi = list.findIndex(x => (x.type === fromKey.type) && (x.type === 'theme' ? x.name === fromKey.id : x.seriesId === fromKey.id));
                    const ti = list.findIndex(x => (x.type === toKey.type) && (x.type === 'theme' ? x.name === toKey.id : x.seriesId === toKey.id));
                    if (fi >= 0 && ti >= 0) {
                        reorderBlockInGlobalOrder(getMembersOfEntry(list[fi]), getMembersOfEntry(list[ti]), fi < ti ? 'after' : 'before');
                        renderContent({ keepScroll: true });
                    }
                }
            }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
    }

    /* ======================================================================
       图片上传、选区裁剪、多图管理 & Lightbox（全部在 portalShadow 中）
       ====================================================================== */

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

    async function recropExistingCover(themeName, onDone = null) {
        const fulls = await getFullImages(themeName);
        if (fulls.length === 0) { showToast('还没有可裁剪的原图'); return; }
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
                try { existing.push(await prepareFullImageFromFile(f)); added++; } catch { /* skip */ }
            }
            if (added > 0) {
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
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;">${icon('close', 15)}</button>
            </div>
            <div class="tm-crop-stage" id="tm-crop-stage">
                <canvas id="tm-crop-canvas"></canvas>
                <div class="tm-crop-grid"></div>
            </div>
            <div class="tm-crop-hint">仅裁剪封面缩略图，点开依然看 100% 完整原图 ✨</div>
            <div class="tm-crop-controls">
                ${icon('zoomOut', 14)}
                <input type="range" id="tm-crop-zoom" min="1" max="4" step="0.02" value="1" />
                ${icon('zoomIn', 14)}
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
        let zoom = 1, offsetX = 0, offsetY = 0;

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
        let lastCenter = null, lastDist = 0;
        const getPinch = () => {
            const pts = Array.from(pointers.values());
            return { dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), cx: (pts[0].x + pts[1].x) / 2, cy: (pts[0].y + pts[1].y) / 2 };
        };

        stage.addEventListener('pointerdown', (e) => {
            stage.setPointerCapture(e.pointerId);
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (pointers.size === 1) lastCenter = { x: e.clientX, y: e.clientY };
            else if (pointers.size === 2) { const m = getPinch(); lastDist = m.dist; lastCenter = { x: m.cx, y: m.cy }; }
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
                const m = getPinch();
                if (lastDist > 0) { zoom = Math.max(1, Math.min(4, zoom * (m.dist / lastDist))); zoomInput.value = zoom.toFixed(2); }
                if (lastCenter) { offsetX += (m.cx - lastCenter.x) * rx; offsetY += (m.cy - lastCenter.y) * ry; }
                lastDist = m.dist; lastCenter = { x: m.cx, y: m.cy };
                draw();
            }
        });
        const endPt = (e) => {
            pointers.delete(e.pointerId);
            if (pointers.size === 1) { const pt = Array.from(pointers.values())[0]; lastCenter = { x: pt.x, y: pt.y }; }
            else { lastCenter = null; lastDist = 0; }
        };
        stage.addEventListener('pointerup', endPt);
        stage.addEventListener('pointercancel', endPt);
        stage.addEventListener('wheel', (e) => {
            e.preventDefault();
            zoom = Math.max(1, Math.min(4, zoom + (e.deltaY < 0 ? 0.12 : -0.12)));
            zoomInput.value = zoom.toFixed(2);
            draw();
        }, { passive: false });

        zoomInput.addEventListener('input', () => { zoom = parseFloat(zoomInput.value) || 1; draw(); });
        modal.querySelector('#tm-crop-reset').addEventListener('click', () => { zoom = 1; offsetX = 0; offsetY = 0; zoomInput.value = '1'; draw(); });
        modal.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', () => modal.remove()));

        modal.querySelector('#tm-crop-confirm').addEventListener('click', async () => {
            draw();
            let thumbDataUrl = canvas.toDataURL('image/webp', 0.84);
            if (!thumbDataUrl.startsWith('data:image/webp')) thumbDataUrl = canvas.toDataURL('image/jpeg', 0.86);

            if (recropOnly) {
                await saveThumbRecord(themeName, thumbDataUrl, state.thumbs.get(themeName)?.count || 1);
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
        const cleanup = () => { revokeBlobUrls(tempUrls); tempUrls = []; };

        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">预览图 · ${escapeHtml(themeName)}</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;">${icon('close', 15)}</button>
            </div>
            <div class="tm-mgr-img-grid" id="tm-mgr-img-grid">
                <div style="grid-column:1/-1;text-align:center;padding:24px 10px;opacity:.6;font-size:13px;">读取中…</div>
            </div>
            <div style="display:flex;gap:7px;flex-wrap:wrap;">
                <button type="button" class="tm-btn tm-btn-primary" id="tm-mgr-upload-cover" style="flex:1;">${icon('crop', 13)} 传图并裁封面</button>
                <button type="button" class="tm-btn" id="tm-mgr-recrop" style="display:none;">重裁封面</button>
                <button type="button" class="tm-btn" id="tm-mgr-add-more">${icon('image', 13)} 追加图</button>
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
                            <button type="button" class="tm-sort-btn" data-iact="del" title="删除" style="color:var(--tm-danger);">${icon('trash', 12)}</button>
                        </div>
                    </div>
                </div>
            `).join('');

            grid.querySelectorAll('[data-iact]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const idx = Number(btn.closest('.tm-mgr-img-card').dataset.idx);
                    const act = btn.dataset.iact;
                    if (act === 'view') openLightbox(themeName, idx);
                    else if (act === 'cover') {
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
            cleanup(); modal.remove();
            triggerUploadWithCoverCrop(themeName, { onDone: () => openImageManagerModal(themeName) });
        });
        modal.querySelector('#tm-mgr-recrop').addEventListener('click', () => {
            cleanup(); modal.remove();
            recropExistingCover(themeName, () => openImageManagerModal(themeName));
        });
        modal.querySelector('#tm-mgr-add-more').addEventListener('click', () => {
            triggerAppendFullImages(themeName, () => renderGrid());
        });
    }

    async function openLightbox(themeName, startIndex = 0) {
        const fulls = await getFullImages(themeName);
        if (fulls.length === 0) { showToast('该美化还没有上传预览图'); return; }
        const blobUrls = fulls.map(dataUrlToBlobUrl);
        let idx = Math.max(0, Math.min(startIndex, blobUrls.length - 1));

        const portal = ensurePortalShadow();
        const box = document.createElement('div');
        box.className = 'tm-lightbox';
        box.innerHTML = `
            <button type="button" class="tm-lightbox-close" title="关闭">${icon('close', 18)}</button>
            <img id="tm-lb-img" src="${blobUrls[idx]}" alt="${escapeHtml(themeName)}" />
            ${blobUrls.length > 1 ? `
                <div class="tm-lightbox-nav">
                    <button type="button" id="tm-lb-prev">${icon('chevLeft', 14)} 上一张</button>
                    <span id="tm-lb-counter">${idx + 1} / ${blobUrls.length}</span>
                    <button type="button" id="tm-lb-next">下一张 ${icon('chevRight', 14)}</button>
                </div>
            ` : ''}
            <div class="tm-lightbox-caption">${escapeHtml(themeName)}</div>
        `;
        const closeBox = () => { revokeBlobUrls(blobUrls); box.remove(); };
        const update = () => {
            box.querySelector('#tm-lb-img').src = blobUrls[idx];
            const counter = box.querySelector('#tm-lb-counter');
            if (counter) counter.textContent = `${idx + 1} / ${blobUrls.length}`;
        };

        box.querySelector('#tm-lb-prev')?.addEventListener('click', (e) => { e.stopPropagation(); idx = (idx - 1 + blobUrls.length) % blobUrls.length; update(); });
        box.querySelector('#tm-lb-next')?.addEventListener('click', (e) => { e.stopPropagation(); idx = (idx + 1) % blobUrls.length; update(); });

        if (blobUrls.length > 1) {
            let touchStartX = 0;
            box.addEventListener('touchstart', (e) => { touchStartX = e.touches[0]?.clientX || 0; }, { passive: true });
            box.addEventListener('touchend', (e) => {
                const dx = (e.changedTouches[0]?.clientX || 0) - touchStartX;
                if (Math.abs(dx) > 48) { idx = dx < 0 ? (idx + 1) % blobUrls.length : (idx - 1 + blobUrls.length) % blobUrls.length; update(); }
            }, { passive: true });
        }

        box.addEventListener('click', (e) => { if (e.target === box || e.target.closest('.tm-lightbox-close')) closeBox(); });
        portal.appendChild(box);
    }

    /* ======================================================================
       系列抽屉、浮层弹窗、分组与顶栏自定义
       ====================================================================== */

    function openPortalModal(html, { center = false, onClose = null } = {}) {
        const portal = ensurePortalShadow();
        portal.querySelectorAll('.tm-portal-backdrop').forEach(m => m.remove());
        const isLight = detectIsLightTheme();
        const backdrop = document.createElement('div');
        backdrop.className = `tm-portal-backdrop ${center ? 'tm-center' : ''} ${isLight ? 'tm-light' : 'tm-dark'}`;
        backdrop.innerHTML = `<div class="tm-sheet">${html}</div>`;
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) {
                if (typeof onClose === 'function') onClose();
                backdrop.remove();
            }
        });
        portal.appendChild(backdrop);
        return backdrop;
    }

    function openSeriesDrawer(seriesId, members) {
        const series = getSeriesById(seriesId);
        if (!series) return;
        const currentTheme = getCurrentTheme();

        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">${icon('layers', 15)} ${escapeHtml(series.name)}（${members.length}套）</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;">${icon('close', 15)}</button>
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
                            <div class="tm-series-item-info"><div class="tm-series-item-name">${escapeHtml(m)}</div></div>
                            ${isCur ? '<span class="tm-current-pill">使用中</span>' : ''}
                            <button type="button" class="tm-more-btn" data-s-act="more" title="更多">${icon('moreV', 14)}</button>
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
                renderAll({ keepScroll: true });
                showToast(`系列已改名为「${series.name}」`);
            }
        });
        modal.querySelector('#tm-series-ungroup').addEventListener('click', () => {
            if (!confirm(`确定解散系列「${series.name}」？\n里面的美化会完好保留并恢复独立显示。`)) return;
            state.data.series = state.data.series.filter(s => s.id !== seriesId);
            Object.values(state.data.themes).forEach(m => { if (m.seriesId === seriesId) delete m.seriesId; });
            saveData();
            modal.remove();
            renderAll({ keepScroll: true });
            showToast('系列已解散');
        });
    }

    function openAssignSeriesModal(themeNames) {
        const suggested = suggestSeriesName(themeNames);
        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">设置所属系列（${themeNames.length} 项）</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;">${icon('close', 15)}</button>
            </div>
            <div style="display:flex;gap:8px;margin-bottom:10px;">
                <input type="text" class="tm-input" id="tm-new-series-input" value="${escapeHtml(suggested)}" placeholder="输入系列名（已自动提取）" maxlength="30" />
                <button type="button" class="tm-btn tm-btn-primary" id="tm-new-series-btn" style="flex-shrink:0;">新建并加入</button>
            </div>
            <div class="tm-action-list">
                ${state.data.series.map(s => `
                    <button type="button" class="tm-action-item" data-target-sid="${escapeHtml(s.id)}">
                        ${icon('layers', 14)} <span>${escapeHtml(s.name)}</span>
                    </button>
                `).join('')}
                <button type="button" class="tm-action-item" data-target-sid="">
                    ${icon('circleX', 14)} <span>移出系列（独立显示）</span>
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
                applySeries(sid, getSeriesById(sid)?.name || '');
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
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;">${icon('close', 15)}</button>
            </div>
            <div class="tm-action-list">
                <button type="button" class="tm-action-item" data-act="apply">${icon('check', 15)} <span>应用此美化</span></button>
                <button type="button" class="tm-action-item" data-act="manage-imgs">${icon('image', 15)} <span>${imgCount > 0 ? `预览图（${imgCount} 张 · 看图/裁封面/增删）` : '上传预览图（原图 + 选区封面）'}</span></button>
                <button type="button" class="tm-action-item" data-act="rename">${icon('pen', 15)} <span>重命名美化（修改真实名称）</span></button>
                <button type="button" class="tm-action-item" data-act="move">${icon('folder', 15)} <span>移动到分组（${escapeHtml(getGroupNameById(meta.groupId))}）</span></button>
                <button type="button" class="tm-action-item" data-act="series">${icon('layers', 15)} <span>所属系列（${seriesObj ? escapeHtml(seriesObj.name) : '未归入'}）</span></button>
                <button type="button" class="tm-action-item" data-act="fav">${icon(meta.fav ? 'starFill' : 'star', 15)} <span>${meta.fav ? '取消收藏' : '加入收藏'}</span></button>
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
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;">${icon('close', 15)}</button>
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
            else { saveBtn.disabled = false; saveBtn.textContent = '确认改名'; }
        };

        modal.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => modal.remove()));
        saveBtn.addEventListener('click', doRename);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doRename(); });
    }

    function openMoveGroupModal(themeNames) {
        const modal = openPortalModal(`
            <div class="tm-sheet-header">
                <div class="tm-sheet-title">移动到分组（${themeNames.length} 项）</div>
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;">${icon('close', 15)}</button>
            </div>
            <div class="tm-action-list">
                ${state.data.groups.map(g => `
                    <button type="button" class="tm-action-item" data-target-gid="${escapeHtml(g.id)}">
                        ${icon('folder', 15)} <span>${escapeHtml(g.name)}</span>
                    </button>
                `).join('')}
                <button type="button" class="tm-action-item" data-target-gid="">
                    ${icon('circleX', 15)} <span>移出分组（未分组）</span>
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
                renderAll({ keepScroll: true });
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
                        <button type="button" class="tm-sort-btn" data-gact="up" title="上移" ${i === 0 ? 'disabled style="opacity:.35"' : ''}>${icon('chevUp', 12)}</button>
                        <button type="button" class="tm-sort-btn" data-gact="down" title="下移" ${i === order.length - 1 ? 'disabled style="opacity:.35"' : ''}>${icon('chevDown', 12)}</button>
                        ${isBuiltin
                            ? (BUILTIN_TABS[id].canHide
                                ? `<button type="button" class="tm-sort-btn" data-gact="toggle-hide" title="${isHidden ? '显示' : '隐藏'}">${icon(isHidden ? 'eyeOff' : 'eye', 12)}</button>`
                                : `<span style="width:26px;"></span>`)
                            : `<button type="button" class="tm-sort-btn" data-gact="rename" title="改名">${icon('pen', 12)}</button>
                               <button type="button" class="tm-sort-btn" data-gact="del" title="删除" style="color:var(--tm-danger);">${icon('trash', 12)}</button>`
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

                    if (act === 'up' && idx > 0) { [ord[idx - 1], ord[idx]] = [ord[idx], ord[idx - 1]]; state.data.tabOrder = ord; }
                    else if (act === 'down' && idx < ord.length - 1) { [ord[idx + 1], ord[idx]] = [ord[idx], ord[idx + 1]]; state.data.tabOrder = ord; }
                    else if (act === 'toggle-hide') {
                        const set = new Set(state.data.hiddenTabs || []);
                        if (set.has(tid)) set.delete(tid); else set.add(tid);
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
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;">${icon('close', 15)}</button>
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
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;">${icon('close', 15)}</button>
            </div>
            <div class="tm-stat-box" id="tm-stat-box">正在统计…</div>
            <div class="tm-modal-footer">
                <button type="button" class="tm-btn" data-close="1">关闭</button>
                <button type="button" class="tm-btn tm-btn-primary" id="tm-clean-orphans" style="display:none;">清理残留图片</button>
            </div>
        `, { center: true });

        modal.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => modal.remove()));
        const stats = await computeStorageStats();
        modal.querySelector('#tm-stat-box').innerHTML = `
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
                <button type="button" class="tm-icon-btn" data-close="1" style="border:none;">${icon('close', 15)}</button>
            </div>
            <label class="tm-field-label">视图与列数</label>
            <div style="display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap;">
                <button type="button" class="tm-mini-btn ${state.data.viewMode === 'list' ? 'tm-primary' : ''}" data-layout="list">单列列表</button>
                ${[1, 2, 3, 4].map(n => `
                    <button type="button" class="tm-mini-btn ${state.data.viewMode === 'grid' && state.data.gridCols === n ? 'tm-primary' : ''}" data-layout="grid-${n}">画廊 ${n} 列</button>
                `).join('')}
            </div>
            <div class="tm-action-list">
                <button type="button" class="tm-action-item" data-mact="toggle-series-collapse">${icon('layers', 15)} <span>同系列合并显示：<b>${state.data.collapseSeries ? '已开启' : '已关闭'}</b></span></button>
                <button type="button" class="tm-action-item" data-mact="groups">${icon('sliders', 15)} <span>管理分组与顶部顺序</span></button>
                <button type="button" class="tm-action-item" data-mact="storage">${icon('drive', 15)} <span>预览图存储统计与清理</span></button>
                <button type="button" class="tm-action-item" data-mact="export">${icon('download', 15)} <span>导出备份（含分组、系列与预览图）</span></button>
                <button type="button" class="tm-action-item" data-mact="import">${icon('upload', 15)} <span>导入备份 JSON</span></button>
            </div>
        `);

        modal.querySelector('[data-close]').addEventListener('click', () => modal.remove());
        modal.querySelectorAll('[data-layout]').forEach(btn => {
            btn.addEventListener('click', () => {
                const anchor = captureScrollAnchor();
                const val = btn.dataset.layout;
                if (val === 'list') state.data.viewMode = 'list';
                else { state.data.viewMode = 'grid'; state.data.gridCols = Number(val.replace('grid-', '')) || 2; }
                state.expandedTheme = null;
                saveData();
                modal.remove();
                renderHeaderState();
                renderContent({ keepScroll: true, presetAnchor: anchor });
            });
        });

        modal.querySelectorAll('[data-mact]').forEach(btn => {
            btn.addEventListener('click', () => {
                const act = btn.dataset.mact;
                modal.remove();
                if (act === 'toggle-series-collapse') {
                    const anchor = captureScrollAnchor();
                    state.data.collapseSeries = !state.data.collapseSeries;
                    saveData();
                    renderContent({ keepScroll: true, presetAnchor: anchor });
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

        const payload = { app: 'st-theme-manager', version: 4, exportedAt: new Date().toISOString(), data: state.data, previews: previewsObj, thumbs: thumbsObj };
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
            const parsed = JSON.parse(await file.text());
            if (!parsed?.data || !Array.isArray(parsed.data.groups)) throw new Error('备份文件格式不正确');
            const cols = Number(parsed.data.gridCols);
            state.data = {
                version: 4,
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
                    if (arr.length > 0) await saveFullAndThumb(k, arr, thumbsMap[k]?.thumb || null);
                }
            }
            renderAll({ keepScroll: false });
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

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
