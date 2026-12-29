const MODULE_NAME = 'modern_ui_overhaul';

const defaultSettings = Object.freeze({
  enabled: true,
  materialStyle: 'liquid-glass', // 'liquid-glass' | 'solid-modern'
  glassBlur: 24, // px (6..40)
  glassOpacity: 82, // % (45..96)
  glassInputBar: true,
  glassRefraction: false, // opt-in experimental Chromium-only bevel refraction
  glassSpecular: true,
  hideSliderTip: true,
  showSearch: true,
  sidebarWidth: 420,
  layoutMode: 'floating', // 'floating' | 'split'
  floatingWidth: null, // px | null (default 980)
  floatingHeight: null, // px | null (default auto)
  density: 'comfortable', // 'comfortable' | 'compact'
  collapsedGroups: {
    limits: false,
    sampling: true,
    behavior: true,
    extras: true,
  },
});

const TOP_BAR_LABEL_MAP = [
  { match: ['ai-config', 'ai response', 'presets', 'completion'], label: 'Presets' },
  { match: ['sys-settings', 'api-status', 'api connection'], label: 'API' },
  { match: ['advanced-formatting', 'formatting', 'instruct'], label: 'Formatting' },
  { match: ['wi-button', 'worldinfo', 'world info', 'lore'], label: 'World Info' },
  { match: ['user-settings', 'user settings'], label: 'Settings' },
  { match: ['backgrounds', 'background'], label: 'Backdrop' },
  { match: ['extensions', 'extension'], label: 'Extensions' },
  { match: ['persona', 'personas'], label: 'Personas' },
  { match: ['rightnav', 'character management', 'characters'], label: 'Characters' },
];

const GROUP_DEFS = [
  { id: 'limits', title: 'Context & Output', defaultCollapsed: false },
  { id: 'sampling', title: 'Sampling & Creativity', defaultCollapsed: true },
  { id: 'behavior', title: 'Model Behavior & Reasoning', defaultCollapsed: true },
  { id: 'extras', title: 'Prompt Extras & Logit Bias', defaultCollapsed: true },
];

let isGrouping = false;
let drawerObserver = null;
let groupObserver = null;
let resizeOverlayEl = null;
const MOVING_PANEL_SELECTOR = [
  '#floatingPrompt',
  '#cfgConfig',
  '#logprobsViewer',
  '#groupMemberListPopout',
  '#summaryExtensionPopout',
  '#objectiveExtensionPopout',
  '#gallery',
  '#quickReplyBarPopout',
  '#movingDivs > .drawer-content',
  '#movingDivs > .draggable:not(#expression-holder):not(.zoomed_avatar):not(.galleryImageDraggable)',
].join(', ');

let glassFloatPaneEl = null;
let glassPopoutPaneEl = null;
let glassLeftPaneEl = null;
let glassRightPaneEl = null;
let movingDivsContainerObserver = null;
let movingDivsPanelObserver = null;
let movingDivsTimer = null;
let refractLayerEl = null;
let svgDefsEl = null;
let activeResizeTarget = null;
let activeTargetObserver = null;
let splitLeftObserver = null;
let splitRightObserver = null;
let overlayRafId = null;
let settingsMountObserver = null;
let themePickerObserver = null;
let themePickerOriginals = new Map();
let drawerObserverTimer = null;
let groupObserverTimer = null;
let initPromise = null;
let lifecycleActive = false;
let resizeHandler = null;
let chatChangedHandler = null;
let appReadyHandler = null;
let colorPickerPointerHandler = null;
let colorPickerClickHandler = null;
let colorPickerKeyHandler = null;
let settingsMountPromise = null;
let groupedEntries = [];

let extensionsGridHost = null;
let extensionsColumnsObserver = null;
let extensionsColumnsTimer = null;
let extensionsColumnEntries = new Map();
let extensionsTrackedCards = [];
let isBalancingExtensions = false;
let lastExtDesktopMode = null;

let topTogglePointerHandler = null;
let topToggleMouseDownHandler = null;
let topToggleClickHandler = null;
let pendingToggleSnapshot = null;

let activeColorPicker = null;
let activeColorPickerShadowObserver = null;
let colorPickerStyleSnapshots = new Map();
let colorPickerScrollHandler = null;
let colorPickerResizeHandler = null;
let colorPickerRepositionRaf = null;
let colorPickerPollTimer = null;
let isPositioningColorPicker = false;

let specularPointerHandler = null;
let specularRafId = null;
let lastPointerX = 0;
let lastPointerY = 0;

let bodyClassObserver = null;

function getCtx() {
  return SillyTavern.getContext();
}

function getSettings() {
  const { extensionSettings } = getCtx();
  if (!extensionSettings[MODULE_NAME]) {
    extensionSettings[MODULE_NAME] = {
      ...defaultSettings,
      collapsedGroups: { ...defaultSettings.collapsedGroups },
      migratedFloatingV3: true,
      migratedGlassV4: true,
    };
  }
  const s = extensionSettings[MODULE_NAME];

  if (!s.migratedFloatingV3) {
    s.layoutMode = 'floating';
    s.migratedFloatingV3 = true;
    saveSettings();
  }

  // Upgrade earlier low-opacity / broken-refraction defaults once
  if (!s.migratedGlassV4) {
    if (s.glassOpacity === undefined || Number(s.glassOpacity) < 70) {
      s.glassOpacity = defaultSettings.glassOpacity;
    }
    s.glassRefraction = false;
    s.migratedGlassV4 = true;
    saveSettings();
  }

  for (const [key, val] of Object.entries(defaultSettings)) {
    if (s[key] === undefined) {
      s[key] = val && typeof val === 'object' ? { ...val } : val;
    }
  }
  s.collapsedGroups = {
    ...defaultSettings.collapsedGroups,
    ...(s.collapsedGroups && typeof s.collapsedGroups === 'object' ? s.collapsedGroups : {}),
  };
  if (!['floating', 'split'].includes(s.layoutMode)) s.layoutMode = defaultSettings.layoutMode;
  if (!['comfortable', 'compact'].includes(s.density)) s.density = defaultSettings.density;
  if (!['liquid-glass', 'solid-modern'].includes(s.materialStyle)) s.materialStyle = defaultSettings.materialStyle;
  s.sidebarWidth = Math.max(340, Math.min(560, Number(s.sidebarWidth) || defaultSettings.sidebarWidth));
  s.glassBlur = Math.max(6, Math.min(40, Number(s.glassBlur) || defaultSettings.glassBlur));
  s.glassOpacity = Math.max(45, Math.min(96, Number(s.glassOpacity) || defaultSettings.glassOpacity));
  return s;
}

function saveSettings() {
  getCtx().saveSettingsDebounced?.();
}

function isChromiumEngine() {
  const ua = navigator.userAgent || '';
  const hasChromeBrand = Array.isArray(navigator.userAgentData?.brands)
    && navigator.userAgentData.brands.some((b) => /chrom(e|ium)|edge/i.test(b.brand));
  const looksChromium = hasChromeBrand || (/Chrome\/|Chromium\/|Edg\//i.test(ua) && !/Firefox\//i.test(ua));
  return looksChromium && typeof CSS !== 'undefined' && (CSS.supports('backdrop-filter', 'blur(2px)') || CSS.supports('-webkit-backdrop-filter', 'blur(2px)'));
}

function isNoBlurActive() {
  return document.body.classList.contains('no-blur') || document.body.classList.contains('noBlur');
}

/* ---------- Extract Opaque RGB from --SmartThemeBlurTintColor (No Double-Alpha!) ---------- */
function syncGlassTintRgb() {
  const fallback = '22, 26, 34';
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--SmartThemeBlurTintColor').trim()
      || getComputedStyle(document.body).getPropertyValue('--SmartThemeBlurTintColor').trim();
    if (!raw) {
      document.body.style.setProperty('--mui-glass-rgb', fallback);
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      document.body.style.setProperty('--mui-glass-rgb', fallback);
      return;
    }

    // Resolve any valid CSS color format (hex, rgb, rgba, hsl, oklch) to raw RGB
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#161a22';
    ctx.fillStyle = raw;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    if (a === 0) {
      document.body.style.setProperty('--mui-glass-rgb', fallback);
    } else {
      document.body.style.setProperty('--mui-glass-rgb', `${r}, ${g}, ${b}`);
    }
  } catch {
    document.body.style.setProperty('--mui-glass-rgb', fallback);
  }
}

/* ---------- Liquid Glass Sibling Panes & Optional Sibling Bevel Refraction ---------- */
function generateBevelDisplacementDataUrl() {
  try {
    const size = 160;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    const img = ctx.createImageData(size, size);
    const data = img.data;
    const edgeBand = 0.14;

    for (let y = 0; y < size; y++) {
      const ny = y / (size - 1);
      for (let x = 0; x < size; x++) {
        const nx = x / (size - 1);
        let dx = 0;
        let dy = 0;

        if (nx < edgeBand) {
          const t = 1 - nx / edgeBand;
          dx = -t * t;
        } else if (nx > 1 - edgeBand) {
          const t = (nx - (1 - edgeBand)) / edgeBand;
          dx = t * t;
        }

        if (ny < edgeBand) {
          const t = 1 - ny / edgeBand;
          dy = -t * t;
        } else if (ny > 1 - edgeBand) {
          const t = (ny - (1 - edgeBand)) / edgeBand;
          dy = t * t;
        }

        const idx = (y * size + x) * 4;
        data[idx] = Math.round(128 + dx * 88);
        data[idx + 1] = Math.round(128 + dy * 88);
        data[idx + 2] = 0;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

function mountGlassSvgFilter() {
  if (document.getElementById('mui-svg-defs')) {
    svgDefsEl = document.getElementById('mui-svg-defs');
    return;
  }
  const mapUrl = generateBevelDisplacementDataUrl();
  if (!mapUrl) return;

  const wrapper = document.createElement('div');
  wrapper.id = 'mui-svg-defs';
  wrapper.setAttribute('aria-hidden', 'true');
  wrapper.innerHTML = `
    <svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" color-interpolation-filters="sRGB">
      <defs>
        <filter id="mui-liquid-refract" x="-5%" y="-5%" width="110%" height="110%">
          <feImage href="${mapUrl}" x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="bevelMap" />
          <feDisplacementMap in="SourceGraphic" in2="bevelMap" scale="12" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
    </svg>
  `;
  document.body.prepend(wrapper);
  svgDefsEl = wrapper;
}

function createGlassPane(id, extraClass = '') {
  const existing = document.getElementById(id);
  if (existing) return existing;
  const pane = document.createElement('div');
  pane.id = id;
  pane.className = `mui-glass-pane${extraClass ? ` ${extraClass}` : ''}`;
  pane.setAttribute('aria-hidden', 'true');
  // Prepend to body so DOM order is also strictly before #top-settings-holder
  document.body.prepend(pane);
  return pane;
}

function mountGlassLayers() {
  glassFloatPaneEl = createGlassPane('mui-glass-layer');
  glassPopoutPaneEl = createGlassPane('mui-glass-layer-popout');
  glassLeftPaneEl = createGlassPane('mui-glass-layer-left', 'mui-glass-split mui-glass-split-left');
  glassRightPaneEl = createGlassPane('mui-glass-layer-right', 'mui-glass-split mui-glass-split-right');

  if (!document.getElementById('mui-refract-layer')) {
    const rim = document.createElement('div');
    rim.id = 'mui-refract-layer';
    rim.setAttribute('aria-hidden', 'true');
    document.body.prepend(rim);
    refractLayerEl = rim;
  } else {
    refractLayerEl = document.getElementById('mui-refract-layer');
  }

  mountGlassSvgFilter();

  if (!bodyClassObserver) {
    bodyClassObserver = new MutationObserver(() => {
      if (!lifecycleActive) return;
      scheduleOverlayPosition();
    });
    bodyClassObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
}

function teardownGlassLayers() {
  bodyClassObserver?.disconnect();
  bodyClassObserver = null;
  glassFloatPaneEl?.remove();
  glassPopoutPaneEl?.remove();
  glassLeftPaneEl?.remove();
  glassRightPaneEl?.remove();
  refractLayerEl?.remove();
  svgDefsEl?.remove();
  glassFloatPaneEl = glassPopoutPaneEl = glassLeftPaneEl = glassRightPaneEl = refractLayerEl = svgDefsEl = null;
  splitLeftObserver?.disconnect();
  splitRightObserver?.disconnect();
  splitLeftObserver = splitRightObserver = null;
}

function isGlassModeEnabled() {
  const s = getSettings();
  return Boolean(s.enabled && s.materialStyle === 'liquid-glass' && !isNoBlurActive());
}

function syncPaneToElement(pane, el, matchRadius = false) {
  if (!pane) return;
  if (!el || !isGlassModeEnabled()) {
    pane.classList.remove('visible', 'closing');
    return;
  }
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') {
    pane.classList.remove('visible', 'closing');
    return;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width < 40 || rect.height < 40) {
    pane.classList.remove('visible', 'closing');
    return;
  }
  pane.style.left = `${rect.left}px`;
  pane.style.top = `${rect.top}px`;
  pane.style.width = `${rect.width}px`;
  pane.style.height = `${rect.height}px`;
  if (matchRadius) {
    pane.style.borderRadius = window.innerWidth <= 900 ? '0px' : (style.borderRadius || 'var(--mui-radius-sheet)');
  }
  pane.classList.remove('closing');
  pane.classList.add('visible');
}

function isMovingPanelVisible(el, checkOpacity = true) {
  if (!el || el.nodeType !== 1 || !el.matches(MOVING_PANEL_SELECTOR)) return false;
  const st = getComputedStyle(el);
  if (st.display === 'none' || st.visibility === 'hidden') return false;
  if (checkOpacity && parseFloat(st.opacity || '1') <= 0.05) return false;
  const r = el.getBoundingClientRect();
  return r.width >= 120 && r.height >= 60;
}

function getVisibleMovingPanels(checkOpacity = true) {
  const panels = Array.from(document.querySelectorAll(MOVING_PANEL_SELECTOR)).filter((el) =>
    isMovingPanelVisible(el, checkOpacity)
  );
  panels.sort((a, b) => (parseInt(getComputedStyle(b).zIndex, 10) || 0) - (parseInt(getComputedStyle(a).zIndex, 10) || 0));
  return panels;
}

function findActiveMobileDrawer() {
  if (window.innerWidth > 900) return null;
  const candidates = [
    ...document.querySelectorAll('#top-settings-holder .drawer-content.openDrawer:not(.closedDrawer)'),
    document.getElementById('left-nav-panel'),
    document.getElementById('right-nav-panel'),
  ].filter((el) => el && (el.classList.contains('openDrawer') || el.classList.contains('pinnedOpen')) && !el.classList.contains('closedDrawer'));

  const visible = [
    ...candidates.filter((el) => {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return r.width > 80 && r.height > 80;
    }),
    ...getVisibleMovingPanels(),
  ];
  if (!visible.length) return null;
  visible.sort((a, b) => (parseInt(getComputedStyle(b).zIndex, 10) || 0) - (parseInt(getComputedStyle(a).zIndex, 10) || 0));
  return visible[0];
}

function findClosingFloatingDrawer() {
  const settings = getSettings();
  const isMobile = window.innerWidth <= 900;
  const candidates = new Set([
    ...document.querySelectorAll('#top-settings-holder .drawer-content.closedDrawer.resizing'),
  ]);

  if (isMobile || settings.layoutMode === 'floating') {
    document
      .querySelectorAll('#left-nav-panel.closedDrawer.resizing, #right-nav-panel.closedDrawer.resizing')
      .forEach((el) => candidates.add(el));
  } else {
    candidates.delete(document.getElementById('left-nav-panel'));
    candidates.delete(document.getElementById('right-nav-panel'));
  }

  return Array.from(candidates).find((el) => {
    if (!el) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }) || null;
}

function findClosingMovingPanel() {
  return Array.from(document.querySelectorAll(MOVING_PANEL_SELECTOR)).find((el) => {
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity || '1') <= 0.05;
  }) || null;
}

function syncGlassLayers(floatingTarget) {
  const s = getSettings();
  const useGlass = isGlassModeEnabled();

  if (!useGlass) {
    glassFloatPaneEl?.classList.remove('visible', 'closing');
    glassPopoutPaneEl?.classList.remove('visible', 'closing');
    glassLeftPaneEl?.classList.remove('visible', 'closing');
    glassRightPaneEl?.classList.remove('visible', 'closing');
    refractLayerEl?.classList.remove('visible', 'closing');
    return;
  }

  const isMobile = window.innerWidth <= 900;
  const popoutTarget = getVisibleMovingPanels()[0] || null;
  const drawerTarget = isMobile
    ? (() => {
        const mob = findActiveMobileDrawer();
        return mob && !mob.matches(MOVING_PANEL_SELECTOR) ? mob : null;
      })()
    : (floatingTarget && !floatingTarget.matches(MOVING_PANEL_SELECTOR) ? floatingTarget : null);

  if (drawerTarget) {
    syncPaneToElement(glassFloatPaneEl, drawerTarget, true);
  } else if (glassFloatPaneEl?.classList.contains('visible') && findClosingFloatingDrawer()) {
    glassFloatPaneEl.classList.add('closing');
  } else {
    glassFloatPaneEl?.classList.remove('visible', 'closing');
  }

  if (popoutTarget) {
    syncPaneToElement(glassPopoutPaneEl, popoutTarget, true);
  } else if (glassPopoutPaneEl?.classList.contains('visible') && findClosingMovingPanel()) {
    glassPopoutPaneEl.classList.add('closing');
  } else {
    glassPopoutPaneEl?.classList.remove('visible', 'closing');
  }

  const refractTarget = popoutTarget || drawerTarget;
  if (refractTarget && !isMobile && s.glassRefraction && isChromiumEngine()) {
    refractLayerEl.style.zIndex = popoutTarget ? '3006' : '3004';
    syncPaneToElement(refractLayerEl, refractTarget, true);
  } else if (refractLayerEl?.classList.contains('visible') && (findClosingMovingPanel() || findClosingFloatingDrawer())) {
    refractLayerEl.classList.add('closing');
  } else {
    refractLayerEl?.classList.remove('visible', 'closing');
  }

  if (!isMobile && s.layoutMode === 'split') {
    const leftPanel = document.getElementById('left-nav-panel');
    const rightPanel = document.getElementById('right-nav-panel');
    const isOpen = (el) => Boolean(el && (el.classList.contains('openDrawer') || el.classList.contains('pinnedOpen')) && !el.classList.contains('closedDrawer'));

    syncPaneToElement(glassLeftPaneEl, isOpen(leftPanel) ? leftPanel : null, false);
    syncPaneToElement(glassRightPaneEl, isOpen(rightPanel) ? rightPanel : null, false);

    if (leftPanel && !splitLeftObserver && typeof ResizeObserver !== 'undefined') {
      splitLeftObserver = new ResizeObserver(scheduleOverlayPosition);
      splitLeftObserver.observe(leftPanel);
    }
    if (rightPanel && !splitRightObserver && typeof ResizeObserver !== 'undefined') {
      splitRightObserver = new ResizeObserver(scheduleOverlayPosition);
      splitRightObserver.observe(rightPanel);
    }
  } else {
    glassLeftPaneEl?.classList.remove('visible', 'closing');
    glassRightPaneEl?.classList.remove('visible', 'closing');
  }
}

function setupSpecularTracking() {
  if (specularPointerHandler) return;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion) return;

  specularPointerHandler = (e) => {
    if (!lifecycleActive || !isGlassModeEnabled() || !getSettings().glassSpecular) return;
    const activePane = glassPopoutPaneEl?.classList.contains('visible')
      ? glassPopoutPaneEl
      : (glassFloatPaneEl?.classList.contains('visible') ? glassFloatPaneEl : null);
    if (!activePane) return;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    if (specularRafId !== null) return;
    specularRafId = requestAnimationFrame(() => {
      specularRafId = null;
      const targetPane = glassPopoutPaneEl?.classList.contains('visible')
        ? glassPopoutPaneEl
        : (glassFloatPaneEl?.classList.contains('visible') ? glassFloatPaneEl : null);
      if (!targetPane) return;
      const rect = targetPane.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const rx = ((lastPointerX - rect.left) / rect.width) * 100;
      const ry = ((lastPointerY - rect.top) / rect.height) * 100;
      targetPane.style.setProperty('--mui-spot-x', `${Math.max(-20, Math.min(120, rx)).toFixed(1)}%`);
      targetPane.style.setProperty('--mui-spot-y', `${Math.max(-20, Math.min(120, ry)).toFixed(1)}%`);
    });
  };
  window.addEventListener('pointermove', specularPointerHandler, { passive: true });
}

function teardownSpecularTracking() {
  if (specularPointerHandler) {
    window.removeEventListener('pointermove', specularPointerHandler);
    specularPointerHandler = null;
  }
  if (specularRafId !== null) {
    cancelAnimationFrame(specularRafId);
    specularRafId = null;
  }
}

/* ---------- Top Bar Labelling ---------- */
function resolveTopLabel(drawerEl, toggleEl, iconEl) {
  const raw = [
    drawerEl?.id || '',
    toggleEl?.id || '',
    toggleEl?.getAttribute('title') || '',
    iconEl?.id || '',
    iconEl?.getAttribute('title') || '',
  ]
    .join(' ')
    .toLowerCase();

  for (const entry of TOP_BAR_LABEL_MAP) {
    if (entry.match.some((kw) => raw.includes(kw))) {
      return entry.label;
    }
  }

  const fallback = (iconEl?.getAttribute('title') || toggleEl?.getAttribute('title') || '').trim();
  if (!fallback) return '';
  return fallback.split(/\s+/).slice(0, 2).join(' ');
}

function enhanceTopBarLabels() {
  const settings = getSettings();
  const holder = document.getElementById('top-settings-holder');
  if (!holder) return;

  if (!settings.enabled) {
    holder.querySelectorAll('.mui-top-label').forEach((el) => el.remove());
    return;
  }

  const toggles = Array.from(holder.querySelectorAll('.drawer-toggle')).filter(
    (t) => !t.closest('.drawer-content')
  );

  for (const toggle of toggles) {
    if (toggle.querySelector('.mui-top-label')) continue;
    const drawer = toggle.closest('.drawer');
    const icon = toggle.querySelector('.drawer-icon');
    const labelText = resolveTopLabel(drawer, toggle, icon);
    if (!labelText) continue;

    const span = document.createElement('span');
    span.className = 'mui-top-label';
    span.textContent = labelText;
    toggle.appendChild(span);
  }
}

/* ---------- Balanced Two-Column Flex Layout for Extensions ---------- */
function getExtensionsContainers() {
  const left = document.getElementById('extensions_settings');
  const right = document.getElementById('extensions_settings2');
  if (!left || !right || left.parentElement !== right.parentElement) return null;
  return { host: left.parentElement, left, right };
}

function isExtensionCardVisible(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el.hidden || el.classList.contains('mui-filter-hidden')) return false;
  if (el.style.display === 'none' || el.style.visibility === 'hidden') return false;
  if (el.children.length === 0 && !el.textContent?.trim()) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return true;
}

function isExtensionCardMovable(el) {
  if (!el || el.nodeType !== 1) return false;
  return !el.querySelector('iframe, script');
}

function registerExtensionsCards(left, right) {
  extensionsTrackedCards = extensionsTrackedCards.filter((el) => {
    if (el && el.isConnected) return true;
    const entry = extensionsColumnEntries.get(el);
    entry?.anchor?.remove();
    extensionsColumnEntries.delete(el);
    return false;
  });

  const existing = [...Array.from(left.children), ...Array.from(right.children)];
  for (const el of existing) {
    if (extensionsColumnEntries.has(el)) continue;
    const originalParent = el.parentNode;
    const originalNextSibling = el.nextSibling;
    const anchor = document.createComment('mui-ext-restore');
    originalParent.insertBefore(anchor, el);
    extensionsColumnEntries.set(el, {
      el,
      anchor,
      originalParent,
      originalNextSibling,
    });
    extensionsTrackedCards.push(el);
  }
}

function applyColumnOrder(container, desiredCards) {
  const current = Array.from(container.children).filter((el) => extensionsColumnEntries.has(el));
  const same =
    current.length === desiredCards.length &&
    current.every((el, idx) => el === desiredCards[idx]);
  if (same) return;

  const hasImmovable = desiredCards.some((el) => !isExtensionCardMovable(el));
  if (!hasImmovable) {
    let cursor = container.firstElementChild;
    for (const el of desiredCards) {
      if (el !== cursor) {
        container.insertBefore(el, cursor);
      } else {
        cursor = cursor?.nextElementSibling || null;
      }
    }
    return;
  }

  for (const el of desiredCards) {
    if (!isExtensionCardMovable(el)) continue;
    if (el.parentNode !== container) {
      container.appendChild(el);
    }
  }
}

function restoreExtensionsColumns() {
  isBalancingExtensions = true;
  try {
    for (const entry of extensionsColumnEntries.values()) {
      const { el, anchor, originalParent, originalNextSibling } = entry;
      if (!el || !el.isConnected) continue;
      if (!isExtensionCardMovable(el)) {
        anchor?.remove();
        continue;
      }
      if (anchor?.parentNode) {
        anchor.parentNode.insertBefore(el, anchor);
        anchor.remove();
      } else if (originalParent?.isConnected) {
        const ref = originalNextSibling?.parentNode === originalParent ? originalNextSibling : null;
        originalParent.insertBefore(el, ref);
      }
    }
    extensionsColumnEntries.clear();
    extensionsTrackedCards = [];
    const host = extensionsGridHost || getExtensionsContainers()?.host;
    host?.classList.remove('mui-ext-grid-host');
  } finally {
    isBalancingExtensions = false;
  }
}

function balanceExtensionsColumns() {
  if (isBalancingExtensions) return;
  const settings = getSettings();
  const containers = getExtensionsContainers();

  if (!lifecycleActive || !settings.enabled || !containers) {
    restoreExtensionsColumns();
    return;
  }

  const { host, left, right } = containers;
  extensionsGridHost = host;
  host.classList.add('mui-ext-grid-host');

  const isDesktop = window.innerWidth > 900;
  lastExtDesktopMode = isDesktop;

  if (!isDesktop) {
    restoreExtensionsColumns();
    host.classList.add('mui-ext-grid-host');
    return;
  }

  isBalancingExtensions = true;
  try {
    registerExtensionsCards(left, right);

    const leftCards = [];
    const rightCards = [];
    let leftVisibleCount = 0;
    let rightVisibleCount = 0;

    const movableVisible = [];
    const movableHidden = [];

    for (const el of extensionsTrackedCards) {
      const entry = extensionsColumnEntries.get(el);
      if (!entry) continue;
      const visible = isExtensionCardVisible(el);

      if (!isExtensionCardMovable(el)) {
        if (entry.originalParent === right) {
          rightCards.push(el);
          if (visible) rightVisibleCount++;
        } else {
          leftCards.push(el);
          if (visible) leftVisibleCount++;
        }
        continue;
      }

      if (visible) movableVisible.push(el);
      else movableHidden.push(el);
    }

    for (const el of movableVisible) {
      if (leftVisibleCount <= rightVisibleCount) {
        leftCards.push(el);
        leftVisibleCount++;
      } else {
        rightCards.push(el);
        rightVisibleCount++;
      }
    }

    for (const el of movableHidden) {
      const entry = extensionsColumnEntries.get(el);
      if (entry?.originalParent === right) rightCards.push(el);
      else leftCards.push(el);
    }

    applyColumnOrder(left, leftCards);
    applyColumnOrder(right, rightCards);
  } finally {
    isBalancingExtensions = false;
  }
}

function scheduleExtensionsBalance(delay = 60) {
  clearTimeout(extensionsColumnsTimer);
  extensionsColumnsTimer = setTimeout(() => {
    extensionsColumnsTimer = null;
    balanceExtensionsColumns();
  }, delay);
}

function setupExtensionsColumns() {
  const containers = getExtensionsContainers();
  if (!containers) return;
  const { host, left, right } = containers;
  extensionsGridHost = host;
  host.classList.add('mui-ext-grid-host');

  if (extensionsColumnsObserver) extensionsColumnsObserver.disconnect();
  extensionsColumnsObserver = new MutationObserver(() => {
    if (isBalancingExtensions || !lifecycleActive || !getSettings().enabled) return;
    scheduleExtensionsBalance(80);
  });
  extensionsColumnsObserver.observe(left, { childList: true });
  extensionsColumnsObserver.observe(right, { childList: true });

  balanceExtensionsColumns();
}

function teardownExtensionsColumns() {
  extensionsColumnsObserver?.disconnect();
  extensionsColumnsObserver = null;
  clearTimeout(extensionsColumnsTimer);
  extensionsColumnsTimer = null;
  lastExtDesktopMode = null;
  restoreExtensionsColumns();
  extensionsGridHost = null;
}

/* ---------- Top-Menu Close-vs-Replay Toggle Guard ---------- */
function getDrawerForToggle(toggleEl) {
  if (!toggleEl) return null;
  const drawerWrap = toggleEl.closest('.drawer');
  const direct = drawerWrap?.querySelector('.drawer-content');
  if (direct) return direct;

  const ariaTarget = toggleEl.getAttribute('aria-controls') || toggleEl.getAttribute('data-for');
  if (ariaTarget) {
    const byId = document.getElementById(ariaTarget);
    if (byId) return byId;
  }

  const rawId = `${drawerWrap?.id || ''} ${toggleEl.id || ''} ${toggleEl.querySelector('.drawer-icon')?.id || ''}`.toLowerCase();
  if (rawId.includes('leftnav') || rawId.includes('left-nav') || rawId.includes('ai-config')) {
    return document.getElementById('left-nav-panel');
  }
  if (rawId.includes('rightnav') || rawId.includes('right-nav') || rawId.includes('rm_button')) {
    return document.getElementById('right-nav-panel');
  }
  return null;
}

function isTopToggleOpen(toggleEl, drawerEl) {
  const icon = toggleEl?.querySelector('.drawer-icon');
  if (drawerEl) {
    if (drawerEl.classList.contains('closedDrawer')) return false;
    if (drawerEl.classList.contains('openDrawer') || drawerEl.classList.contains('pinnedOpen')) {
      if (icon?.classList.contains('closedIcon') && !icon.classList.contains('openIcon')) return false;
      return true;
    }
  }
  if (icon) {
    if (icon.classList.contains('openIcon')) return true;
    if (icon.classList.contains('closedIcon')) return false;
  }
  if (!drawerEl) return false;
  const style = getComputedStyle(drawerEl);
  if (style.display !== 'none' && style.visibility !== 'hidden') {
    const rect = drawerEl.getBoundingClientRect();
    if (rect.height > 24 && rect.width > 100) return true;
  }
  return false;
}

function recordTopToggleState(event) {
  if (!lifecycleActive || !getSettings().enabled) return;
  const toggle = event.target?.closest?.('#top-settings-holder .drawer-toggle');
  if (!toggle || toggle.closest('.drawer-content')) {
    pendingToggleSnapshot = null;
    return;
  }
  const drawer = getDrawerForToggle(toggle);
  pendingToggleSnapshot = {
    toggle,
    drawer,
    wasOpen: isTopToggleOpen(toggle, drawer),
    timestamp: performance.now(),
  };
}

function setupTopMenuToggleGuard() {
  if (!topTogglePointerHandler) {
    topTogglePointerHandler = recordTopToggleState;
    window.addEventListener('pointerdown', topTogglePointerHandler, true);
  }
  if (!topToggleMouseDownHandler) {
    topToggleMouseDownHandler = (event) => {
      if (pendingToggleSnapshot && performance.now() - pendingToggleSnapshot.timestamp < 150) return;
      recordTopToggleState(event);
    };
    window.addEventListener('mousedown', topToggleMouseDownHandler, true);
  }
  if (!topToggleClickHandler) {
    topToggleClickHandler = (event) => {
      if (!lifecycleActive || !getSettings().enabled) return;
      const toggle = event.target?.closest?.('#top-settings-holder .drawer-toggle');
      if (!toggle || toggle.closest('.drawer-content')) return;

      const snap = pendingToggleSnapshot;
      pendingToggleSnapshot = null;
      if (!snap || snap.toggle !== toggle || performance.now() - snap.timestamp > 2500) return;
      if (!snap.wasOpen) return;

      const drawer = snap.drawer || getDrawerForToggle(toggle);
      const isOpenNow = isTopToggleOpen(toggle, drawer);

      if (!isOpenNow) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const icon = toggle.querySelector('.drawer-icon');
        if (icon) {
          icon.classList.remove('openIcon');
          icon.classList.add('closedIcon');
        }
        syncLayoutState();
        scheduleOverlayPosition();
      }
    };
    window.addEventListener('click', topToggleClickHandler, true);
  }
}

function teardownTopMenuToggleGuard() {
  if (topTogglePointerHandler) window.removeEventListener('pointerdown', topTogglePointerHandler, true);
  if (topToggleMouseDownHandler) window.removeEventListener('mousedown', topToggleMouseDownHandler, true);
  if (topToggleClickHandler) window.removeEventListener('click', topToggleClickHandler, true);
  topTogglePointerHandler = null;
  topToggleMouseDownHandler = null;
  topToggleClickHandler = null;
  pendingToggleSnapshot = null;
}

/* ---------- Resizable Floating Centered Menus ---------- */
function applyFloatingSizeVars() {
  const settings = getSettings();
  const body = document.body;

  if (settings.floatingWidth) {
    const clampedW = Math.max(420, Math.min(window.innerWidth - 24, Number(settings.floatingWidth)));
    body.style.setProperty('--mui-float-w', `${clampedW}px`);
  } else {
    body.style.removeProperty('--mui-float-w');
  }

  if (settings.floatingHeight) {
    const topBarH = parseFloat(getComputedStyle(body).getPropertyValue('--topBarBlockSize')) || 58;
    const maxH = Math.max(240, window.innerHeight - topBarH - 24);
    const clampedH = Math.max(240, Math.min(maxH, Number(settings.floatingHeight)));
    body.style.setProperty('--mui-float-h', `${clampedH}px`);
  } else {
    body.style.removeProperty('--mui-float-h');
  }
}

function findActiveFloatingDrawer() {
  const settings = getSettings();
  if (!settings.enabled || window.innerWidth <= 900) return null;

  const candidates = new Set([
    ...document.querySelectorAll('#top-settings-holder .drawer-content.openDrawer:not(.closedDrawer)'),
  ]);

  if (settings.layoutMode === 'floating') {
    document
      .querySelectorAll(
        '#left-nav-panel.openDrawer:not(.closedDrawer), #left-nav-panel.pinnedOpen:not(.closedDrawer), #right-nav-panel.openDrawer:not(.closedDrawer), #right-nav-panel.pinnedOpen:not(.closedDrawer)'
      )
      .forEach((el) => candidates.add(el));
  } else {
    candidates.delete(document.getElementById('left-nav-panel'));
    candidates.delete(document.getElementById('right-nav-panel'));
  }

  const visible = Array.from(candidates).filter((el) => {
    if (!el) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.position !== 'fixed') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width >= 200 && rect.height >= 120;
  });

  if (!visible.length) return null;

  visible.sort((a, b) => (parseInt(getComputedStyle(b).zIndex, 10) || 0) - (parseInt(getComputedStyle(a).zIndex, 10) || 0));
  return visible[0];
}

function positionResizeOverlay() {
  overlayRafId = null;
  const target = findActiveFloatingDrawer();

  syncGlassLayers(target);

  if (!resizeOverlayEl) return;

  if (!target) {
    resizeOverlayEl.classList.remove('visible');
    if (activeResizeTarget) {
      activeResizeTarget = null;
      if (activeTargetObserver) activeTargetObserver.disconnect();
    }
    return;
  }

  if (target !== activeResizeTarget) {
    activeResizeTarget = target;
    if (activeTargetObserver) activeTargetObserver.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      activeTargetObserver = new ResizeObserver(scheduleOverlayPosition);
      activeTargetObserver.observe(target);
    }
  }

  const rect = target.getBoundingClientRect();
  resizeOverlayEl.style.left = `${rect.left}px`;
  resizeOverlayEl.style.top = `${rect.top}px`;
  resizeOverlayEl.style.width = `${rect.width}px`;
  resizeOverlayEl.style.height = `${rect.height}px`;
  resizeOverlayEl.classList.add('visible');
}

function scheduleOverlayPosition() {
  if (overlayRafId !== null) return;
  overlayRafId = requestAnimationFrame(positionResizeOverlay);
}

function mountResizeOverlay() {
  if (document.getElementById('mui-resize-overlay')) {
    resizeOverlayEl = document.getElementById('mui-resize-overlay');
    return;
  }

  const overlay = document.createElement('div');
  overlay.id = 'mui-resize-overlay';
  overlay.innerHTML = `
    <div class="mui-resize-handle mui-resize-e" data-dir="e" title="Drag to resize width (double-click to reset)"></div>
    <div class="mui-resize-handle mui-resize-w" data-dir="w" title="Drag to resize width (double-click to reset)"></div>
    <div class="mui-resize-handle mui-resize-s" data-dir="s" title="Drag to resize height (double-click to reset)"></div>
    <div class="mui-resize-handle mui-resize-se" data-dir="se" title="Drag to resize (double-click to reset)"></div>
    <div class="mui-resize-handle mui-resize-sw" data-dir="sw" title="Drag to resize (double-click to reset)"></div>
  `;

  overlay.querySelectorAll('.mui-resize-handle').forEach((handle) => {
    handle.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      resetFloatingMenuSize();
    });

    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const target = findActiveFloatingDrawer();
      if (!target) return;

      e.preventDefault();
      e.stopPropagation();

      const dir = handle.dataset.dir;
      const startX = e.clientX;
      const startY = e.clientY;
      const startRect = target.getBoundingClientRect();
      const topBarH = parseFloat(getComputedStyle(document.body).getPropertyValue('--topBarBlockSize')) || 58;
      const maxW = Math.floor(window.innerWidth * 0.96);
      const minW = Math.min(420, maxW);
      const maxH = Math.max(240, window.innerHeight - topBarH - 24);

      handle.classList.add('active');
      document.body.classList.add('mui-resizing');

      const settings = getSettings();

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;

        if (dir === 'e' || dir === 'se') {
          const nextW = Math.round(Math.max(minW, Math.min(maxW, startRect.width + dx * 2)));
          settings.floatingWidth = nextW;
          document.body.style.setProperty('--mui-float-w', `${nextW}px`);
        } else if (dir === 'w' || dir === 'sw') {
          const nextW = Math.round(Math.max(minW, Math.min(maxW, startRect.width - dx * 2)));
          settings.floatingWidth = nextW;
          document.body.style.setProperty('--mui-float-w', `${nextW}px`);
        }

        if (dir === 's' || dir === 'se' || dir === 'sw') {
          const nextH = Math.round(Math.max(240, Math.min(maxH, startRect.height + dy)));
          settings.floatingHeight = nextH;
          document.body.style.setProperty('--mui-float-h', `${nextH}px`);
        }

        scheduleOverlayPosition();
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        handle.classList.remove('active');
        document.body.classList.remove('mui-resizing');
        saveSettings();
        scheduleOverlayPosition();
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp, { once: true });
      window.addEventListener('pointercancel', onUp, { once: true });
    });
  });

  document.body.appendChild(overlay);
  resizeOverlayEl = overlay;
}

function resetFloatingMenuSize() {
  const settings = getSettings();
  settings.floatingWidth = null;
  settings.floatingHeight = null;
  saveSettings();
  applyFloatingSizeVars();
  scheduleOverlayPosition();
}

/* ---------- Responsive Layout & Liquid Glass Sync ---------- */
function syncLayoutState() {
  const settings = getSettings();
  const body = document.body;

  if (!settings.enabled) {
    body.classList.remove(
      'modern-ui-enabled',
      'mui-style-liquid-glass',
      'mui-glass-input-bar',
      'mui-glass-refract-active',
      'mui-glass-specular',
      'mui-hide-slider-tip',
      'mui-mode-floating',
      'mui-mode-split',
      'mui-density-compact',
      'mui-tight-viewport'
    );
    [
      '--mui-sidebar-width',
      '--mui-sidebar-width-effective',
      '--mui-left-w',
      '--mui-right-w',
      '--mui-float-w',
      '--mui-float-h',
      '--mui-glass-blur',
      '--mui-glass-alpha',
      '--mui-glass-bar-alpha',
      '--mui-glass-rgb',
    ].forEach((prop) => body.style.removeProperty(prop));
    scheduleOverlayPosition();
    return;
  }

  const isSplit = settings.layoutMode === 'split';
  const isGlass = settings.materialStyle === 'liquid-glass';
  const allowRefract = isGlass && Boolean(settings.glassRefraction) && isChromiumEngine();

  body.classList.add('modern-ui-enabled');
  body.classList.toggle('mui-style-liquid-glass', isGlass);
  body.classList.toggle('mui-glass-input-bar', isGlass && Boolean(settings.glassInputBar));
  body.classList.toggle('mui-glass-refract-active', allowRefract);
  body.classList.toggle('mui-glass-specular', isGlass && Boolean(settings.glassSpecular));
  body.classList.toggle('mui-hide-slider-tip', Boolean(settings.hideSliderTip));
  body.classList.toggle('mui-density-compact', settings.density === 'compact');
  body.classList.toggle('mui-mode-split', isSplit);
  body.classList.toggle('mui-mode-floating', !isSplit);

  syncGlassTintRgb();
  const sheetAlpha = Math.max(0.45, Math.min(0.96, settings.glassOpacity / 100));
  const barAlpha = Math.max(0.42, Math.min(0.92, sheetAlpha - 0.14));
  body.style.setProperty('--mui-glass-blur', `${settings.glassBlur}px`);
  body.style.setProperty('--mui-glass-alpha', sheetAlpha.toFixed(2));
  body.style.setProperty('--mui-glass-bar-alpha', barAlpha.toFixed(2));

  const sidebarPx = Math.max(340, Math.min(560, Number(settings.sidebarWidth) || 420));
  body.style.setProperty('--mui-sidebar-width', `${sidebarPx}px`);

  applyFloatingSizeVars();

  const leftPanel = document.getElementById('left-nav-panel');
  const rightPanel = document.getElementById('right-nav-panel');

  const vw = window.innerWidth;
  if (vw <= 900 || !isSplit) {
    body.classList.remove('mui-tight-viewport');
    body.style.setProperty('--mui-left-w', '0px');
    body.style.setProperty('--mui-right-w', '0px');
    body.style.removeProperty('--mui-sidebar-width-effective');
    scheduleOverlayPosition();
    return;
  }

  const isPanelOpen = (panel) => Boolean(
    panel && (panel.classList.contains('openDrawer') || panel.classList.contains('pinnedOpen')) && !panel.classList.contains('closedDrawer')
  );
  const leftOpen = isPanelOpen(leftPanel);
  const rightOpen = isPanelOpen(rightPanel);

  const openPanelCount = Number(leftOpen) + Number(rightOpen);
  const availablePanelW = openPanelCount === 2
    ? Math.max(0, Math.floor((vw - 420) / 2))
    : Math.round(vw * 0.46);
  const effectivePanelW = Math.min(sidebarPx, availablePanelW);
  body.style.setProperty('--mui-sidebar-width-effective', `${effectivePanelW}px`);
  const leftW = leftOpen ? effectivePanelW : 0;
  const rightW = rightOpen ? effectivePanelW : 0;

  const remaining = vw - leftW - rightW;
  const isTight = remaining < 420;
  body.classList.toggle('mui-tight-viewport', isTight);

  body.style.setProperty('--mui-left-w', isTight ? '0px' : `${leftW}px`);
  body.style.setProperty('--mui-right-w', isTight ? '0px' : `${rightW}px`);
  scheduleOverlayPosition();
}

function attachMovingPanelObservers() {
  movingDivsPanelObserver?.disconnect();
  movingDivsPanelObserver = new MutationObserver(() => {
    scheduleOverlayPosition();
    clearTimeout(movingDivsTimer);
    movingDivsTimer = setTimeout(scheduleOverlayPosition, 160);
  });

  document.querySelectorAll(MOVING_PANEL_SELECTOR).forEach((el) => {
    movingDivsPanelObserver.observe(el, { attributes: true, attributeFilter: ['class', 'style'] });
  });
}

function setupDrawerObserver() {
  if (drawerObserver) drawerObserver.disconnect();
  movingDivsContainerObserver?.disconnect();

  const allDrawers = new Set([
    ...document.querySelectorAll('#top-settings-holder .drawer-content'),
    document.getElementById('left-nav-panel'),
    document.getElementById('right-nav-panel'),
  ].filter(Boolean));

  drawerObserver = new MutationObserver((mutations) => {
    syncLayoutState();
    applySettingsGrouping();

    const extDrawerOpened = mutations.some((m) => {
      const target = m.target;
      return (
        target?.classList?.contains('openDrawer') &&
        !target.classList.contains('closedDrawer') &&
        target.querySelector('#extensions_settings, #extensions_settings2')
      );
    });
    if (extDrawerOpened) scheduleExtensionsBalance(60);

    clearTimeout(drawerObserverTimer);
    drawerObserverTimer = setTimeout(() => {
      scheduleOverlayPosition();
    }, 180);
    scheduleOverlayPosition();
  });

  for (const el of allDrawers) {
    drawerObserver.observe(el, { attributes: true, attributeFilter: ['class', 'style'] });
  }

  attachMovingPanelObservers();
  const movingDivsEl = document.getElementById('movingDivs');
  if (movingDivsEl) {
    movingDivsContainerObserver = new MutationObserver(() => {
      attachMovingPanelObservers();
      scheduleOverlayPosition();
      clearTimeout(movingDivsTimer);
      movingDivsTimer = setTimeout(scheduleOverlayPosition, 160);
    });
    movingDivsContainerObserver.observe(movingDivsEl, { childList: true });
  }
}

/* ---------- Flat, row-level setting groups ---------- */
function classifySettingNode(el) {
  if (!el || el.nodeType !== 1 || !el.matches('.range-block')) return null;
  if (el.id === 'completion_prompt_manager' || el.querySelector('#completion_prompt_manager, .inline-drawer')) return null;

  const ownIds = [
    el.id,
    ...Array.from(el.querySelectorAll('input[id], select[id], textarea[id], input[name], select[name]'))
      .map((control) => `${control.id || ''} ${control.name || ''}`),
  ].join(' ').toLowerCase();
  const ownTitle = el.querySelector(':scope > .range-block-title')?.textContent ||
    el.querySelector(':scope > label, :scope > small')?.textContent || '';
  const key = `${ownIds} ${ownTitle}`.toLowerCase().replace(/[\s-]+/g, '_');

  if (/max_context|context_size|amount_gen|max_tokens|max_response|response_length|multiple_swipes|swipes|streaming|truncat/.test(key)) {
    return 'limits';
  }
  if (/temperature|(?:^|_)temp(?:_|$)|top_?p|top_?k|top_?a|min_?p|typical|rep_?pen|repetition|frequency_penalty|presence_penalty|seed|tfs|tail_free|mirostat|smoothing|xtc|(?:^|_)dry(?:_|$)|sigma|dynatemp|ban_eos|skip_special/.test(key)) {
    return 'sampling';
  }
  if (/quick_prompts?|utility_prompts?|character_names|continue_postfix|logit_?bias|squash/.test(key)) {
    return 'extras';
  }
  if (/reasoning|verbosity|system_prompt|fast_mode|web_search|prefill|impersonat|request_parameter|thought|thinking|safety|bias/.test(key)) {
    return 'behavior';
  }
  return null;
}

function buildGroupCard(def) {
  const settings = getSettings();
  const isCollapsed = settings.collapsedGroups?.[def.id] !== undefined
    ? Boolean(settings.collapsedGroups[def.id])
    : def.defaultCollapsed;

  const card = document.createElement('section');
  card.className = `mui-group-card${isCollapsed ? ' is-collapsed' : ''}`;
  card.dataset.muiGroup = def.id;
  card.dataset.muiManaged = 'true';
  card.innerHTML = `
    <button type="button" class="mui-group-header" aria-expanded="${!isCollapsed}">
      <span class="mui-group-title-wrap">
        <span>${def.title}</span>
        <span class="mui-group-count">0</span>
      </span>
      <span class="fa-solid fa-chevron-down mui-group-chevron" aria-hidden="true"></span>
    </button>
    <div class="mui-group-body"></div>
  `;

  const header = card.querySelector('.mui-group-header');
  header.addEventListener('click', () => {
    const collapsedNow = card.classList.toggle('is-collapsed');
    header.setAttribute('aria-expanded', String(!collapsedNow));
    settings.collapsedGroups[def.id] = collapsedNow;
    saveSettings();
    scheduleOverlayPosition();
  });
  return card;
}

function updateGroupCountsAndVisibility(root = document) {
  root.querySelectorAll('.mui-group-card[data-mui-managed="true"]').forEach((card) => {
    const body = card.querySelector('.mui-group-body');
    const countEl = card.querySelector('.mui-group-count');
    if (!body || !countEl) return;

    const visibleCount = Array.from(body.children).filter((child) =>
      !child.classList.contains('mui-filter-hidden') && !child.hidden && getComputedStyle(child).display !== 'none'
    ).length;
    countEl.textContent = String(visibleCount);
    card.hidden = visibleCount === 0;
    card.style.display = visibleCount === 0 ? 'none' : '';
  });
}

function getRangeGroupHosts() {
  const rangesRoot = document.getElementById('respective-ranges-and-temps');
  const hosts = rangesRoot
    ? Array.from(rangesRoot.children).filter((el) => el.id === 'range_block' || /^range_block_/.test(el.id))
    : [];
  if (!hosts.length) {
    document.querySelectorAll('[id^="range_block_"], #range_block').forEach((el) => {
      if (!hosts.includes(el)) hosts.push(el);
    });
  }
  return hosts;
}

function applySettingsGrouping() {
  const settings = getSettings();
  if (!settings.enabled || isGrouping) return;

  isGrouping = true;
  try {
    for (const host of getRangeGroupHosts()) {
      if (!host || host.closest('.mui-group-card')) continue;
      const groupCards = new Map(
        Array.from(host.querySelectorAll(':scope > .mui-group-card[data-mui-managed="true"]'))
          .map((card) => [card.dataset.muiGroup, card])
      );

      for (const node of Array.from(host.querySelectorAll(':scope > .range-block'))) {
        if (node.dataset.muiGrouped === 'true') continue;
        const groupId = classifySettingNode(node);
        if (!groupId) continue;

        let card = groupCards.get(groupId);
        const anchor = document.createComment(`mui-restore:${groupId}`);
        const originalParent = node.parentNode;
        const originalNextSibling = node.nextSibling;
        host.insertBefore(anchor, node);
        groupedEntries.push({ node, anchor, originalParent, originalNextSibling });
        node.dataset.muiGrouped = 'true';

        if (!card) {
          const definition = GROUP_DEFS.find((item) => item.id === groupId);
          if (!definition) continue;
          card = buildGroupCard(definition);
          host.insertBefore(card, anchor);
          groupCards.set(groupId, card);
        }
        card.querySelector('.mui-group-body')?.appendChild(node);
      }
      updateGroupCountsAndVisibility(host);
    }
  } finally {
    isGrouping = false;
  }
}

function teardownSettingsGrouping() {
  for (const entry of groupedEntries) {
    const { node, anchor, originalParent, originalNextSibling } = entry;
    if (!node) continue;
    node.removeAttribute('data-mui-grouped');
    if (anchor?.parentNode) {
      anchor.parentNode.insertBefore(node, anchor);
      anchor.remove();
    } else if (originalParent?.isConnected) {
      const reference = originalNextSibling?.parentNode === originalParent ? originalNextSibling : null;
      originalParent.insertBefore(node, reference);
    }
  }
  groupedEntries = [];
  document.querySelectorAll('.mui-group-card[data-mui-managed="true"]').forEach((card) => card.remove());
}

function setupGroupObserver() {
  if (groupObserver) groupObserver.disconnect();
  const target = document.getElementById('respective-ranges-and-temps') || document.getElementById('ai_response_configuration');
  if (!target) return;

  groupObserver = new MutationObserver(() => {
    if (isGrouping || !getSettings().enabled) return;
    clearTimeout(groupObserverTimer);
    groupObserverTimer = setTimeout(() => applySettingsGrouping(), 120);
  });
  groupObserver.observe(target, { childList: true, subtree: true });
}

/* ---------- Live Settings Filter Bars ---------- */
function attachSearchBar(container, itemSelector, placeholderText, onFilter) {
  if (!container || container.querySelector(':scope > .mui-search-wrap')) return;

  const wrap = document.createElement('div');
  wrap.className = 'mui-search-wrap';
  wrap.innerHTML = `
    <span class="fa-solid fa-magnifying-glass mui-search-icon" aria-hidden="true"></span>
    <input type="text" class="mui-search-input" placeholder="${placeholderText}" aria-label="${placeholderText}" />
    <button type="button" class="mui-search-clear" title="Clear filter" aria-label="Clear filter">
      <span class="fa-solid fa-xmark"></span>
    </button>
  `;

  const input = wrap.querySelector('.mui-search-input');
  const clearBtn = wrap.querySelector('.mui-search-clear');

  const applyFilter = () => {
    const query = input.value.trim().toLowerCase();
    clearBtn.classList.toggle('visible', query.length > 0);

    const items = container.querySelectorAll(itemSelector);
    for (const item of items) {
      if (!query) {
        item.classList.remove('mui-filter-hidden');
        continue;
      }
      const text = (item.textContent || '').toLowerCase();
      item.classList.toggle('mui-filter-hidden', !text.includes(query));
    }

    const settings = getSettings();
    container.querySelectorAll('.mui-group-card').forEach((card) => {
      const groupId = card.dataset.muiGroup;
      let collapsed;
      if (!query) {
        collapsed = Boolean(settings.collapsedGroups?.[groupId]);
      } else {
        const hasMatch = Boolean(card.querySelector('.mui-group-body > :not(.mui-filter-hidden)'));
        collapsed = !hasMatch;
      }
      card.classList.toggle('is-collapsed', collapsed);
      card.querySelector('.mui-group-header')?.setAttribute('aria-expanded', String(!collapsed));
    });

    updateGroupCountsAndVisibility(container);
    if (typeof onFilter === 'function') onFilter();
    scheduleOverlayPosition();
  };

  input.addEventListener('input', applyFilter);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && input.value) {
      input.value = '';
      applyFilter();
      input.blur();
    }
  });
  clearBtn.addEventListener('click', () => {
    input.value = '';
    applyFilter();
    input.focus();
  });

  container.prepend(wrap);
}

function updateSearchBars() {
  const settings = getSettings();

  if (!settings.enabled || !settings.showSearch) {
    document.querySelectorAll('.mui-search-wrap').forEach((el) => el.remove());
    document.querySelectorAll('.mui-filter-hidden').forEach((el) => el.classList.remove('mui-filter-hidden'));
    document.querySelectorAll('.mui-group-card[data-mui-managed="true"]').forEach((card) => {
      const collapsed = Boolean(settings.collapsedGroups?.[card.dataset.muiGroup]);
      card.classList.toggle('is-collapsed', collapsed);
      card.querySelector('.mui-group-header')?.setAttribute('aria-expanded', String(!collapsed));
    });
    updateGroupCountsAndVisibility(document);
    scheduleExtensionsBalance(30);
    scheduleOverlayPosition();
    return;
  }

  const aiConfig = document.getElementById('ai_response_configuration');
  if (aiConfig) {
    attachSearchBar(
      aiConfig,
      '.mui-group-body > *, #range_block > .range-block, [id^="range_block_"] > .range-block, [id^="range_block_"] > .inline-drawer, #ai_response_configuration > .inline-drawer, .range-block:has(#completion_prompt_manager)',
      'Filter sliders & prompts...'
    );
  }

  const userSettings = document.getElementById('user-settings-block');
  if (userSettings) {
    attachSearchBar(
      userSettings,
      '.inline-drawer, .range-block, .checkbox_label, .userSettingsInnerExpandable > div',
      'Filter user & UI settings...'
    );
  }

  const extPanel = document.getElementById('extensions_settings')?.parentElement;
  if (extPanel) {
    attachSearchBar(
      extPanel,
      '#extensions_settings > *, #extensions_settings2 > *',
      'Filter extensions...',
      () => scheduleExtensionsBalance(0)
    );
  }
}

/* ---------- Extension Settings Mounting ---------- */
function getFallbackSettingsHtml() {
  return `
    <div id="modern_ui_settings" class="modern-ui-ext-settings">
      <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>Modern UI Overhaul</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <div class="mui-settings-grid">
            <label class="checkbox_label">
              <input id="mui_enabled" type="checkbox" />
              <span>Enable Modern UI Layout</span>
            </label>
            <div class="mui-select-row">
              <label for="mui_material_style">Visual Material Style</label>
              <select id="mui_material_style" class="text_pole">
                <option value="liquid-glass">Liquid Glass (Frosted Blur, Specular Rims &amp; Pill Chrome)</option>
                <option value="solid-modern">Solid Modern (Matte, Zero Blur)</option>
              </select>
            </div>
            <div class="range-block" data-mui-glass-only="true">
              <div class="range-block-title"><span>Glass Blur Intensity</span></div>
              <div class="range-block-counter"><span id="mui_glass_blur_val">24</span>px</div>
              <div class="range-block-range"><input id="mui_glass_blur" type="range" min="6" max="40" step="1" value="24" /></div>
            </div>
            <div class="range-block" data-mui-glass-only="true">
              <div class="range-block-title"><span>Panel Tint Opacity</span></div>
              <div class="range-block-counter"><span id="mui_glass_opacity_val">82</span>%</div>
              <div class="range-block-range"><input id="mui_glass_opacity" type="range" min="45" max="96" step="1" value="82" /></div>
            </div>
            <label class="checkbox_label" data-mui-glass-only="true">
              <input id="mui_glass_input_bar" type="checkbox" />
              <span>Float chat composer bar as a Liquid Glass capsule</span>
            </label>
            <label class="checkbox_label" data-mui-glass-only="true">
              <input id="mui_glass_refraction" type="checkbox" />
              <span>Optical bevel edge refraction (Experimental — Chromium only)</span>
            </label>
            <label class="checkbox_label" data-mui-glass-only="true">
              <input id="mui_glass_specular" type="checkbox" />
              <span>Subtle pointer-reactive specular highlight</span>
            </label>
            <label class="checkbox_label">
              <input id="mui_hide_slider_tip" type="checkbox" />
              <span>Hide "Click slider numbers" banner</span>
            </label>
            <label class="checkbox_label">
              <input id="mui_show_search" type="checkbox" />
              <span>Show live filter search bar inside settings</span>
            </label>
            <div class="mui-select-row">
              <label for="mui_layout_mode">Desktop Presets &amp; Characters Panels</label>
              <select id="mui_layout_mode" class="text_pole">
                <option value="floating">Floating Sheet (Centered)</option>
                <option value="split">Docked Sidebars (Adaptive Split)</option>
              </select>
            </div>
            <div class="mui-select-row">
              <label>Floating Menu Size</label>
              <button id="mui_reset_float_size" type="button" class="menu_button">Reset Floating Menu Size</button>
            </div>
            <div class="range-block">
              <div class="range-block-title"><span>Docked Sidebar Width (px, Split mode only)</span></div>
              <div class="range-block-counter"><span id="mui_sidebar_width_val">420</span>px</div>
              <div class="range-block-range"><input id="mui_sidebar_width" type="range" min="340" max="560" step="10" value="420" /></div>
            </div>
            <div class="mui-select-row">
              <label for="mui_density">Settings Card Spacing</label>
              <select id="mui_density" class="text_pole">
                <option value="comfortable">Comfortable</option>
                <option value="compact">Compact</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    </div>`;
}

async function mountExtensionSettings() {
  if (document.getElementById('modern_ui_settings')) {
    bindSettingsControls();
    return true;
  }
  if (settingsMountPromise) return settingsMountPromise;

  const target = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
  if (!target) return false;

  settingsMountPromise = (async () => {
    let html = '';
    try {
      const extPath = decodeURIComponent(new URL('.', import.meta.url).pathname)
        .replace(/^.*\/scripts\/extensions\//, '')
        .replace(/\/$/, '');
      html = await getCtx().renderExtensionTemplateAsync(extPath, 'settings');
    } catch {
      html = '';
    }

    target.insertAdjacentHTML('beforeend', html || getFallbackSettingsHtml());
    bindSettingsControls();
    return Boolean(document.getElementById('modern_ui_settings'));
  })().finally(() => { settingsMountPromise = null; });
  return settingsMountPromise;
}

function setupSettingsMountObserver() {
  if (settingsMountObserver || !document.body) return;
  settingsMountObserver = new MutationObserver(async () => {
    if (document.getElementById('modern_ui_settings')) {
      settingsMountObserver.disconnect();
      settingsMountObserver = null;
      return;
    }
    const mounted = await mountExtensionSettings();
    if (mounted) {
      settingsMountObserver?.disconnect();
      settingsMountObserver = null;
      if (getSettings().enabled && lifecycleActive) {
        updateSearchBars();
        setupExtensionsColumns();
      }
    }
  });
  settingsMountObserver.observe(document.body, { childList: true, subtree: true });
}

function syncSidebarWidthControl() {
  const widthInput = document.getElementById('mui_sidebar_width');
  if (!widthInput) return;
  const splitAvailable = getSettings().layoutMode === 'split' && window.innerWidth > 900;
  widthInput.disabled = !splitAvailable;
  widthInput.closest('.range-block')?.classList.toggle('mui-control-disabled', !splitAvailable);
}

function syncGlassControlsVisibility() {
  const root = document.getElementById('modern_ui_settings');
  if (!root) return;
  const isGlass = getSettings().materialStyle === 'liquid-glass';
  root.querySelectorAll('[data-mui-glass-only="true"]').forEach((el) => {
    el.classList.toggle('mui-control-disabled', !isGlass);
    el.querySelectorAll('input, select').forEach((input) => {
      input.disabled = !isGlass;
    });
  });
}

function bindSettingsControls() {
  const settings = getSettings();
  const root = document.getElementById('modern_ui_settings');
  if (!root || root.dataset.muiBound === 'true') return;

  const elEnabled = root.querySelector('#mui_enabled');
  const elMaterial = root.querySelector('#mui_material_style');
  const elBlur = root.querySelector('#mui_glass_blur');
  const elBlurVal = root.querySelector('#mui_glass_blur_val');
  const elOpacity = root.querySelector('#mui_glass_opacity');
  const elOpacityVal = root.querySelector('#mui_glass_opacity_val');
  const elInputBar = root.querySelector('#mui_glass_input_bar');
  const elRefract = root.querySelector('#mui_glass_refraction');
  const elSpecular = root.querySelector('#mui_glass_specular');
  const elHideTip = root.querySelector('#mui_hide_slider_tip');
  const elShowSearch = root.querySelector('#mui_show_search');
  const elWidth = root.querySelector('#mui_sidebar_width');
  const elWidthVal = root.querySelector('#mui_sidebar_width_val');
  const elMode = root.querySelector('#mui_layout_mode');
  const elDensity = root.querySelector('#mui_density');
  const elResetSize = root.querySelector('#mui_reset_float_size');
  if (!elEnabled || !elHideTip || !elShowSearch || !elWidth || !elWidthVal || !elMode || !elDensity) return;

  root.dataset.muiBound = 'true';
  elEnabled.checked = Boolean(settings.enabled);
  if (elMaterial) elMaterial.value = settings.materialStyle;
  if (elBlur) elBlur.value = String(settings.glassBlur);
  if (elBlurVal) elBlurVal.textContent = String(settings.glassBlur);
  if (elOpacity) elOpacity.value = String(settings.glassOpacity);
  if (elOpacityVal) elOpacityVal.textContent = String(settings.glassOpacity);
  if (elInputBar) elInputBar.checked = Boolean(settings.glassInputBar);
  if (elRefract) elRefract.checked = Boolean(settings.glassRefraction);
  if (elSpecular) elSpecular.checked = Boolean(settings.glassSpecular);
  elHideTip.checked = Boolean(settings.hideSliderTip);
  elShowSearch.checked = Boolean(settings.showSearch);
  elWidth.value = String(settings.sidebarWidth);
  elWidthVal.textContent = String(settings.sidebarWidth);
  elMode.value = settings.layoutMode;
  elDensity.value = settings.density;

  syncSidebarWidthControl();
  syncGlassControlsVisibility();

  elEnabled.addEventListener('change', () => {
    settings.enabled = elEnabled.checked;
    saveSettings();
    if (settings.enabled) startEnhancements();
    else stopEnhancements();
  });

  elMaterial?.addEventListener('change', () => {
    settings.materialStyle = elMaterial.value;
    saveSettings();
    syncGlassControlsVisibility();
    syncLayoutState();
  });

  elBlur?.addEventListener('input', () => {
    settings.glassBlur = Number(elBlur.value);
    if (elBlurVal) elBlurVal.textContent = String(settings.glassBlur);
    syncLayoutState();
  });
  elBlur?.addEventListener('change', saveSettings);

  elOpacity?.addEventListener('input', () => {
    settings.glassOpacity = Number(elOpacity.value);
    if (elOpacityVal) elOpacityVal.textContent = String(settings.glassOpacity);
    syncLayoutState();
  });
  elOpacity?.addEventListener('change', saveSettings);

  elInputBar?.addEventListener('change', () => {
    settings.glassInputBar = elInputBar.checked;
    saveSettings();
    syncLayoutState();
  });

  elRefract?.addEventListener('change', () => {
    settings.glassRefraction = elRefract.checked;
    saveSettings();
    syncLayoutState();
  });

  elSpecular?.addEventListener('change', () => {
    settings.glassSpecular = elSpecular.checked;
    saveSettings();
    syncLayoutState();
  });

  elHideTip.addEventListener('change', () => {
    settings.hideSliderTip = elHideTip.checked;
    saveSettings();
    syncLayoutState();
  });

  elShowSearch.addEventListener('change', () => {
    settings.showSearch = elShowSearch.checked;
    saveSettings();
    updateSearchBars();
  });

  elWidth.addEventListener('input', () => {
    settings.sidebarWidth = Number(elWidth.value);
    elWidthVal.textContent = String(settings.sidebarWidth);
    syncLayoutState();
  });
  elWidth.addEventListener('change', saveSettings);

  elMode.addEventListener('change', () => {
    settings.layoutMode = elMode.value;
    saveSettings();
    syncSidebarWidthControl();
    syncLayoutState();
  });

  elDensity.addEventListener('change', () => {
    settings.density = elDensity.value;
    saveSettings();
    syncLayoutState();
  });

  elResetSize?.addEventListener('click', resetFloatingMenuSize);
}

/* ---------- Theme Color Picker Floating Popover Support ---------- */
function findToolCoolPopup(picker) {
  const sr = picker?.shadowRoot;
  if (!sr) return null;
  const direct =
    sr.querySelector('.popup') ||
    sr.querySelector('[class*="popup"]') ||
    sr.querySelector('[role="dialog"]');
  if (direct) return direct;

  for (const el of sr.querySelectorAll('div, section')) {
    const style = getComputedStyle(el);
    if (style.position !== 'absolute' && style.position !== 'fixed') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width >= 120 && rect.height >= 120) return el;
  }
  return null;
}

function isToolCoolPickerOpen(picker) {
  if (!picker) return false;
  if (picker.opened === true || picker.hasAttribute('opened')) return true;
  const popup = findToolCoolPopup(picker);
  if (!popup) return false;
  if (popup.classList.contains('is-opened') || popup.classList.contains('open')) return true;
  const style = getComputedStyle(popup);
  if (style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0') {
    const rect = popup.getBoundingClientRect();
    if (rect.width > 80 && rect.height > 80) return true;
  }
  return false;
}

function setImportantIfChanged(el, prop, value) {
  if (el.style.getPropertyValue(prop) !== value || el.style.getPropertyPriority(prop) !== 'important') {
    el.style.setProperty(prop, value, 'important');
  }
}

function restoreColorPickerPopup(picker) {
  if (!picker) return;
  picker.classList.remove('mui-picker-active');
  const snapshot = colorPickerStyleSnapshots.get(picker);
  if (snapshot?.popup) {
    isPositioningColorPicker = true;
    try {
      if (snapshot.cssText) snapshot.popup.style.cssText = snapshot.cssText;
      else snapshot.popup.removeAttribute('style');
    } finally {
      isPositioningColorPicker = false;
    }
  }
  colorPickerStyleSnapshots.delete(picker);
  if (activeColorPicker === picker) {
    activeColorPickerShadowObserver?.disconnect();
    activeColorPickerShadowObserver = null;
    activeColorPicker = null;
  }
}

function restoreAllColorPickerPopups() {
  for (const picker of Array.from(colorPickerStyleSnapshots.keys())) {
    restoreColorPickerPopup(picker);
  }
  document.querySelectorAll('#color-picker-block toolcool-color-picker.mui-picker-active').forEach((el) => {
    el.classList.remove('mui-picker-active');
  });
  document.getElementById('user-settings-block')?.classList.remove('mui-color-picker-fallback-open');
}

function positionColorPickerPopover(picker) {
  if (!picker || !isToolCoolPickerOpen(picker)) return;
  const popup = findToolCoolPopup(picker);
  const panel = document.getElementById('user-settings-block');

  if (!popup) {
    panel?.classList.add('mui-color-picker-fallback-open');
    picker.classList.add('mui-picker-active');
    return;
  }

  panel?.classList.remove('mui-color-picker-fallback-open');
  picker.classList.add('mui-picker-active');

  if (!colorPickerStyleSnapshots.has(picker)) {
    colorPickerStyleSnapshots.set(picker, {
      popup,
      cssText: popup.style.cssText || '',
    });
  }

  isPositioningColorPicker = true;
  try {
    setImportantIfChanged(popup, 'position', 'fixed');
    setImportantIfChanged(popup, 'z-index', '10050');
    setImportantIfChanged(popup, 'margin', '0');
    setImportantIfChanged(popup, 'transform', 'none');
    setImportantIfChanged(popup, 'right', 'auto');
    setImportantIfChanged(popup, 'bottom', 'auto');
    setImportantIfChanged(popup, 'max-width', 'calc(100vw - 24px)');
    setImportantIfChanged(popup, 'max-height', 'calc(100dvh - 24px)');
    setImportantIfChanged(popup, 'overflow', 'auto');

    const anchor = picker.getBoundingClientRect();
    const popRect = popup.getBoundingClientRect();
    const popW = Math.max(popRect.width, 224);
    const popH = Math.max(popRect.height, 260);
    const pad = 12;
    const topBarH = parseFloat(getComputedStyle(document.body).getPropertyValue('--topBarBlockSize')) || 58;

    let left = anchor.right + pad;
    if (left + popW > window.innerWidth - pad) {
      const leftCandidate = anchor.left - popW - pad;
      left = leftCandidate >= pad ? leftCandidate : anchor.left;
    }
    left = Math.max(pad, Math.min(Math.max(pad, window.innerWidth - popW - pad), left));

    let top = anchor.top - 12;
    const minTop = topBarH + 8;
    const maxTop = Math.max(minTop, window.innerHeight - popH - pad);
    top = Math.max(minTop, Math.min(maxTop, top));

    setImportantIfChanged(popup, 'left', `${Math.round(left)}px`);
    setImportantIfChanged(popup, 'top', `${Math.round(top)}px`);
  } finally {
    isPositioningColorPicker = false;
  }
}

function scheduleColorPickerReposition() {
  if (colorPickerRepositionRaf !== null) return;
  colorPickerRepositionRaf = requestAnimationFrame(() => {
    colorPickerRepositionRaf = null;
    if (activeColorPicker && isToolCoolPickerOpen(activeColorPicker)) {
      positionColorPickerPopover(activeColorPicker);
    } else if (activeColorPicker) {
      restoreColorPickerPopup(activeColorPicker);
    }
  });
}

function configureThemeColorPickers(root = document) {
  root.querySelectorAll?.('#color-picker-block toolcool-color-picker').forEach((picker) => {
    if (!themePickerOriginals.has(picker)) {
      themePickerOriginals.set(picker, {
        popupPosition: picker.getAttribute('popup-position'),
        ariaLabel: picker.getAttribute('aria-label'),
      });
    }
    if (picker.getAttribute('popup-position') !== 'left') picker.setAttribute('popup-position', 'left');
    if (!picker.getAttribute('aria-label')) {
      picker.setAttribute('aria-label', `${picker.id.replace(/-color-picker$/, '').replace(/-/g, ' ')} color`);
    }
  });
}

function restoreThemeColorPickers() {
  restoreAllColorPickerPopups();
  for (const [picker, original] of themePickerOriginals) {
    if (original.popupPosition === null) picker.removeAttribute('popup-position');
    else picker.setAttribute('popup-position', original.popupPosition);
    if (original.ariaLabel === null) picker.removeAttribute('aria-label');
    else picker.setAttribute('aria-label', original.ariaLabel);
  }
  themePickerOriginals.clear();
}

function eventTargetsColorPicker(event) {
  if (event.target?.closest?.('#color-picker-block toolcool-color-picker')) return true;
  if (typeof event.composedPath === 'function') {
    for (const node of event.composedPath()) {
      if (node?.matches?.('#color-picker-block toolcool-color-picker')) return true;
    }
  }
  return false;
}

function watchActivePickerShadow(picker) {
  activeColorPickerShadowObserver?.disconnect();
  activeColorPickerShadowObserver = null;
  if (!picker?.shadowRoot) return;

  activeColorPickerShadowObserver = new MutationObserver(() => {
    if (isPositioningColorPicker || !lifecycleActive || !getSettings().enabled) return;
    if (isToolCoolPickerOpen(picker)) {
      scheduleColorPickerReposition();
    } else {
      restoreColorPickerPopup(picker);
    }
  });
  activeColorPickerShadowObserver.observe(picker.shadowRoot, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'opened'],
  });
}

function syncThemeColorPopupState(preferredPicker = null) {
  const panel = document.getElementById('user-settings-block');
  if (!panel) return;
  if (!lifecycleActive || !getSettings().enabled) {
    restoreAllColorPickerPopups();
    return;
  }

  const pickers = Array.from(panel.querySelectorAll('#color-picker-block toolcool-color-picker'));
  let openPicker = null;
  if (preferredPicker && isToolCoolPickerOpen(preferredPicker)) {
    openPicker = preferredPicker;
  } else {
    openPicker = pickers.find((picker) => isToolCoolPickerOpen(picker)) || null;
  }

  if (!openPicker) {
    restoreAllColorPickerPopups();
    return;
  }

  for (const picker of pickers) {
    if (picker !== openPicker && (colorPickerStyleSnapshots.has(picker) || picker.classList.contains('mui-picker-active'))) {
      restoreColorPickerPopup(picker);
    }
  }

  if (activeColorPicker !== openPicker) {
    activeColorPicker = openPicker;
    watchActivePickerShadow(openPicker);
  }
  positionColorPickerPopover(openPicker);
  requestAnimationFrame(() => positionColorPickerPopover(openPicker));
}

function setupThemeColorPickerSupport() {
  configureThemeColorPickers();
  const panel = document.getElementById('user-settings-block');
  if (panel && !themePickerObserver) {
    themePickerObserver = new MutationObserver(() => {
      configureThemeColorPickers(panel);
      syncThemeColorPopupState();
    });
    themePickerObserver.observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ['opened'] });
  }
  if (!colorPickerClickHandler) {
    colorPickerClickHandler = (event) => {
      if (!eventTargetsColorPicker(event)) return;
      const picker =
        event.target?.closest?.('#color-picker-block toolcool-color-picker') ||
        event.composedPath?.().find((n) => n?.matches?.('#color-picker-block toolcool-color-picker')) ||
        null;
      requestAnimationFrame(() => syncThemeColorPopupState(picker));
      clearTimeout(colorPickerPollTimer);
      colorPickerPollTimer = setTimeout(() => syncThemeColorPopupState(picker), 80);
    };
    document.addEventListener('click', colorPickerClickHandler, true);
  }
  if (!colorPickerPointerHandler) {
    colorPickerPointerHandler = (event) => {
      if (eventTargetsColorPicker(event)) return;
      requestAnimationFrame(() => syncThemeColorPopupState());
      clearTimeout(colorPickerPollTimer);
      colorPickerPollTimer = setTimeout(() => syncThemeColorPopupState(), 60);
    };
    document.addEventListener('pointerdown', colorPickerPointerHandler, true);
  }
  if (!colorPickerKeyHandler) {
    colorPickerKeyHandler = (event) => {
      if (event.key === 'Escape') {
        requestAnimationFrame(() => syncThemeColorPopupState());
        clearTimeout(colorPickerPollTimer);
        colorPickerPollTimer = setTimeout(() => syncThemeColorPopupState(), 60);
      }
    };
    document.addEventListener('keydown', colorPickerKeyHandler, true);
  }
  if (!colorPickerScrollHandler) {
    colorPickerScrollHandler = () => {
      if (activeColorPicker) scheduleColorPickerReposition();
    };
    window.addEventListener('scroll', colorPickerScrollHandler, true);
  }
  if (!colorPickerResizeHandler) {
    colorPickerResizeHandler = () => {
      if (activeColorPicker) scheduleColorPickerReposition();
    };
    window.addEventListener('resize', colorPickerResizeHandler, { passive: true });
  }
}

async function init() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    await mountExtensionSettings();
    if (!document.getElementById('modern_ui_settings')) setupSettingsMountObserver();

    if (getSettings().enabled) startEnhancements();
    else {
      syncLayoutState();
      enhanceTopBarLabels();
      updateSearchBars();
    }
  })().finally(() => { initPromise = null; });
  return initPromise;
}

function startEnhancements() {
  if (!document.body) return;
  if (!resizeHandler) {
    resizeHandler = () => {
      syncLayoutState();
      syncSidebarWidthControl();
      scheduleOverlayPosition();
      const isDesktop = window.innerWidth > 900;
      if (lastExtDesktopMode !== isDesktop) {
        scheduleExtensionsBalance(40);
      }
    };
    window.addEventListener('resize', resizeHandler, { passive: true });
  }
  lifecycleActive = true;
  syncSidebarWidthControl();
  syncGlassControlsVisibility();
  mountGlassLayers();
  mountResizeOverlay();
  setupSpecularTracking();
  setupTopMenuToggleGuard();
  setupDrawerObserver();
  setupGroupObserver();
  enhanceTopBarLabels();
  syncLayoutState();
  applySettingsGrouping();
  updateSearchBars();
  setupExtensionsColumns();
  setupThemeColorPickerSupport();

  clearTimeout(groupObserverTimer);
  groupObserverTimer = setTimeout(() => {
    if (lifecycleActive && getSettings().enabled) {
      syncGlassTintRgb();
      applySettingsGrouping();
      configureThemeColorPickers();
      setupExtensionsColumns();
      scheduleOverlayPosition();
    }
  }, 800);
}

function stopEnhancements() {
  lifecycleActive = false;
  teardownSettingsGrouping();
  teardownTopMenuToggleGuard();
  teardownExtensionsColumns();
  teardownSpecularTracking();
  teardownGlassLayers();
  [drawerObserver, groupObserver, activeTargetObserver, themePickerObserver, settingsMountObserver, activeColorPickerShadowObserver, movingDivsContainerObserver, movingDivsPanelObserver]
    .forEach((observer) => observer?.disconnect());
  drawerObserver = groupObserver = activeTargetObserver = themePickerObserver = settingsMountObserver = activeColorPickerShadowObserver = movingDivsContainerObserver = movingDivsPanelObserver = null;
  clearTimeout(movingDivsTimer);
  movingDivsTimer = null;
  restoreThemeColorPickers();
  const sidebarWidthInput = document.getElementById('mui_sidebar_width');
  if (sidebarWidthInput) {
    sidebarWidthInput.disabled = false;
    sidebarWidthInput.closest('.range-block')?.classList.remove('mui-control-disabled');
  }
  clearTimeout(drawerObserverTimer);
  clearTimeout(groupObserverTimer);
  clearTimeout(colorPickerPollTimer);
  colorPickerPollTimer = null;
  if (overlayRafId !== null) cancelAnimationFrame(overlayRafId);
  overlayRafId = null;
  if (colorPickerRepositionRaf !== null) cancelAnimationFrame(colorPickerRepositionRaf);
  colorPickerRepositionRaf = null;
  if (resizeHandler) window.removeEventListener('resize', resizeHandler);
  resizeHandler = null;
  if (colorPickerPointerHandler) document.removeEventListener('pointerdown', colorPickerPointerHandler, true);
  if (colorPickerClickHandler) document.removeEventListener('click', colorPickerClickHandler, true);
  if (colorPickerKeyHandler) document.removeEventListener('keydown', colorPickerKeyHandler, true);
  if (colorPickerScrollHandler) window.removeEventListener('scroll', colorPickerScrollHandler, true);
  if (colorPickerResizeHandler) window.removeEventListener('resize', colorPickerResizeHandler);
  colorPickerPointerHandler = colorPickerClickHandler = colorPickerKeyHandler = null;
  colorPickerScrollHandler = colorPickerResizeHandler = null;
  document.querySelectorAll('#user-settings-block.mui-color-picker-fallback-open').forEach((el) => el.classList.remove('mui-color-picker-fallback-open'));

  document.getElementById('mui-resize-overlay')?.remove();
  resizeOverlayEl = null;
  activeResizeTarget = null;
  document.querySelectorAll('#top-settings-holder .mui-top-label').forEach((el) => el.remove());
  document.body.classList.remove(
    'modern-ui-enabled',
    'mui-style-liquid-glass',
    'mui-glass-input-bar',
    'mui-glass-refract-active',
    'mui-glass-specular',
    'mui-hide-slider-tip',
    'mui-mode-floating',
    'mui-mode-split',
    'mui-density-compact',
    'mui-tight-viewport',
    'mui-resizing'
  );
  [
    '--mui-sidebar-width',
    '--mui-sidebar-width-effective',
    '--mui-left-w',
    '--mui-right-w',
    '--mui-float-w',
    '--mui-float-h',
    '--mui-glass-blur',
    '--mui-glass-alpha',
    '--mui-glass-bar-alpha',
    '--mui-glass-rgb',
  ].forEach((prop) => document.body.style.removeProperty(prop));
  document.querySelectorAll('.mui-search-wrap').forEach((el) => el.remove());
  document.querySelectorAll('.mui-filter-hidden').forEach((el) => el.classList.remove('mui-filter-hidden'));
}

export function onEnable() {
  const settings = getSettings();
  settings.enabled = true;
  saveSettings();
  init().then(() => { if (!lifecycleActive && getSettings().enabled) startEnhancements(); });
}

export function onDisable() {
  const settings = getSettings();
  settings.enabled = false;
  saveSettings();
  stopEnhancements();
}

function handleChatChanged() {
  if (!lifecycleActive || !getSettings().enabled) return;
  clearTimeout(groupObserverTimer);
  groupObserverTimer = setTimeout(() => {
    syncGlassTintRgb();
    applySettingsGrouping();
    configureThemeColorPickers();
    scheduleOverlayPosition();
  }, 150);
}

(() => {
  const context = getCtx();
  const { eventSource, event_types } = context;
  appReadyHandler = () => { init(); };
  chatChangedHandler = handleChatChanged;

  if (document.getElementById('sheld')) init();
  eventSource.on(event_types.APP_READY, appReadyHandler);
  if (event_types.CHAT_CHANGED) eventSource.on(event_types.CHAT_CHANGED, chatChangedHandler);
})();