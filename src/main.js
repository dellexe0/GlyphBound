import { CoopSession } from './net/CoopSession.js';
import './style.css';
import { QUALITY, PerformanceMonitor } from './engine/Performance.js';
import { GameInputState, gameplayInputPolicy, isTextEntry, isGameKeyboardEvent } from './engine/InputState.js';
import { AudioScene } from './engine/AudioScene.js';
import { readSave, writeSave, restoreGame } from './rpg/SaveGame.js';
import { Campaign, QUESTS } from './rpg/Campaign.js';
import { renderContractBoard, contractTitle } from './ui/ContractBoard.js';
import { ArchiveDungeon } from './world/ArchiveDungeon.js';
import { WorldAtlas } from './ui/WorldAtlas.js';
import { PureAsciiEngine } from './engine/PureAsciiEngine.js';
import { WORLD_TILT_Y, LIFT_Z } from './engine/Ascii3DRasterizer.js';
import { ARCHETYPES, PASSIVE_TREE, CRAFT_MATERIALS, RUNE_PALETTE, formatItemMods } from './rpg/ArpgSystem.js';
import { WORLD_SIZE, WorldSketchMap } from './world/WorldSketchMap.js';
import { WorldEngine } from './world/WorldEngine.js';
import { renderCraftPreviewScene } from './entities/AsciiSprites.js';
import { RoomMultiplayer } from './net/RoomMultiplayer.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

function makeBar(val, max, w = 10) {
  const f = clamp(Math.round((val / Math.max(1, max)) * w), 0, w);
  return '[' + '|'.repeat(f) + '.'.repeat(w - f) + ']';
}

const canvas = document.getElementById('game-canvas');
const hudOverlay = document.getElementById('hud-overlay');
const minimapCanvas = document.getElementById('minimap-canvas');
const minimapCtx = minimapCanvas.getContext('2d');
const minimapBgCanvas = document.createElement('canvas');
minimapBgCanvas.width = minimapCanvas.width;
minimapBgCanvas.height = minimapCanvas.height;

const bossBarWrap = document.getElementById('boss-bar-wrap');
const bossNameEl = document.getElementById('boss-name-el');
const bossFillEl = document.getElementById('boss-fill-el');
const hudTitleEl = document.getElementById('hud-title');
const hudHpEl = document.getElementById('hud-hp');
const hudStaminaEl = document.getElementById('hud-stamina');
const hudXpEl = document.getElementById('hud-xp');
const hudCombatEl = document.getElementById('hud-combat');
const hudModeEl = document.getElementById('hud-mode');
const hudLocEl = document.getElementById('hud-loc');
const hudMetaEl = document.getElementById('hud-meta');
const bottomMetaEl = document.getElementById('bottom-meta-el');
const logLinesEl = document.getElementById('log-lines');
const toastBannerEl = document.getElementById('toast-banner');
const interactPromptEl = document.getElementById('interact-prompt');
const dialogueBoxEl = document.getElementById('dialogue-box');
const dialogueHeaderEl = document.getElementById('dialogue-header');
const dialogueTextEl = document.getElementById('dialogue-text');

const autoZoomCheckbox = document.getElementById('auto-zoom-checkbox');
const autoZoomLabel = document.getElementById('auto-zoom-label');

const craftModal = document.getElementById('craft-modal');
const craftSlotTabs = document.getElementById('craft-slot-tabs');
const runePaletteBar = document.getElementById('rune-palette-bar');
const matGrid = document.getElementById('mat-grid');
const craftInfoEl = document.getElementById('craft-info-el');
const socketedRunesList = document.getElementById('socketed-runes-list');
const craftPreviewCanvas = document.getElementById('craft-preview-canvas');
const craftRenderer = new PureAsciiEngine(craftPreviewCanvas);
craftRenderer.horizonGlow = 0.0;

const gearModal = document.getElementById('gear-modal');
const treeModal = document.getElementById('tree-modal');
const archetypeBar = document.getElementById('archetype-bar');
const statsSummaryEl = document.getElementById('stats-summary');
const equippedListEl = document.getElementById('equipped-list');
const backpackListEl = document.getElementById('backpack-list');
const treeHeaderEl = document.getElementById('tree-header');
const treeGridEl = document.getElementById('tree-grid');
const treeInfoEl = document.getElementById('tree-info');

const ascii = new PureAsciiEngine(canvas);

const cam = {
  x: 0,
  y: -50,
  zoom: 2.7,
  targetZoom: 2.7,
  glyphScale: 1.0,
  vw: window.innerWidth,
  vh: window.innerHeight
};

const startMenuOverlay = document.getElementById('start-menu-overlay');
const menuTitleEl = document.getElementById('menu-title-el');
const menuSubEl = document.getElementById('menu-sub-el');
const lblLangEl = document.getElementById('lbl-lang');
const lblClassEl = document.getElementById('lbl-class');
const lblDetailEl = document.getElementById('lbl-detail');
const lblWeatherEl = document.getElementById('lbl-weather');
const lblAutozoomEl = document.getElementById('lbl-autozoom');
const lblTouchEl = document.getElementById('lbl-touch');
const lblSeedEl = document.getElementById('lbl-seed');
const menuSeedInput = document.getElementById('menu-seed-input');
const menuRandSeedBtn = document.getElementById('menu-rand-seed-btn');
const menuStartBtn = document.getElementById('menu-start-btn');
const menuHintEl = document.getElementById('menu-hint-el');
const openMenuBtn = document.getElementById('open-menu-btn');
const mobileControlsEl = document.getElementById('mobile-controls');
const touchJoyZone = document.getElementById('touch-joy-zone');
const touchJoyKnob = document.getElementById('touch-joy-knob');
const lblMpEl = document.getElementById('lbl-mp');
const mpStatusEl = document.getElementById('mp-status-el');
const mpNameInput = document.getElementById('mp-name-input');
const mpCreateBtn = document.getElementById('mp-create-btn');
const mpCodeInput = document.getElementById('mp-code-input');
const mpJoinBtn = document.getElementById('mp-join-btn');
const mpCopyBtn = document.getElementById('mp-copy-btn');

const I18N = {
  ru: {
    menuTitle: 'GLYPHBOUND · КЛЯТВА ПЕПЛА',
    documentTitle: 'GLYPHBOUND — Клятва пепла',
    menuSub: 'Мир, сотканный из символов • Unicode ARPG • Живые патрули',
    lang: 'Язык / Language:',
    arch: 'Класс героя:',
    detail: 'Детализация ASCII:',
    weather: 'Погода на старте:',
    autozoom: 'Авто-зум:',
    touch: 'Сенсор (телефон):',
    touchModes: { auto: 'Авто', on: 'ВКЛ', off: 'ВЫКЛ' },
    mpLabel: 'Мультиплеер (код комнаты):',
    mpCreate: 'Создать',
    mpJoin: 'Войти',
    mpCopy: 'Ссылка',
    mpOffline: 'Оффлайн',
    mpNeedCode: 'Введите код комнаты!',
    seed: 'Сид мира:',
    rand: 'Случайный',
    enter: '[ ВОЙТИ В МИР ]',
    resume: '[ ПРОДОЛЖИТЬ ИГРУ ]',
    hint: 'WASD: Движение • Shift: Галоп • ЛКМ/1-4: Удары • Space: Рывок • F: Конь • G: Подзыв/отмена • E: Действие • Колесо: Зум',
    classes: { knight: 'Рыцарь', berserker: 'Берсерк', bulwark: 'Оплот', assassin: 'Ассасин' },
    details: { '3.5': 'Высокая', '4.0': 'Средняя', '4.7': 'Крупная' },
    weathers: { clear: 'Ясно', storm: 'Гроза', ashstorm: 'Пепельная буря' },
    on: 'ВКЛ',
    off: 'ВЫКЛ',
    btnCraft: '[K] Крафт',
    btnGear: '[C] Герой',
    btnTree: '[P] Древо',
    btnStorm: '[V] Гроза',
    btnMode: '[Tab] Бой',
    btnRealm: '[M] Сид',
    btnHud: '[H] HUD',
    btnMenu: 'Меню',
    sQ: 'Q Фляга',
    s1: '1 Удар',
    s2: '2 Парирование',
    parryDesc: 'Парирование мечом: оглушение, защита и очищение кровотечения',
    guardName: 'ЗАЩИТА',
    s3: '3 Рана',
    s4: '4 Ярость',
    sDash: '5 Рывок',
    sMount: '6 Конь',
    sTarget: '7 Цель',
    sCraft: '8 Крафт',
    sRain: '9 Гроза',
    sTree: '0 Древо'
  },
  en: {
    menuTitle: 'GLYPHBOUND · ASHEN VOW',
    documentTitle: 'GLYPHBOUND — Ashen Vow',
    menuSub: 'A world woven from glyphs • Unicode ARPG • Living patrols',
    lang: 'Language / Язык:',
    arch: 'Archetype:',
    detail: 'ASCII Detail:',
    weather: 'Weather:',
    autozoom: 'Auto Zoom:',
    touch: 'Touch Controls:',
    touchModes: { auto: 'Auto', on: 'ON', off: 'OFF' },
    mpLabel: 'Multiplayer (Room Code):',
    mpCreate: 'Create Room',
    mpJoin: 'Join',
    mpCopy: 'Copy Link',
    mpOffline: 'Offline',
    mpNeedCode: 'Enter room code!',
    seed: 'Realm Seed:',
    rand: 'Random',
    enter: '[ ENTER REALM ]',
    resume: '[ RESUME REALM ]',
    hint: 'WASD: Move • Shift: Sprint • LMB/1-4: Skills • Space: Dash • F: Mount • G: Call/cancel • E: Interact • Wheel: Zoom',
    classes: { knight: 'Knight', berserker: 'Berserker', bulwark: 'Bulwark', assassin: 'Assassin' },
    details: { '3.5': 'High', '4.0': 'Balanced', '4.7': 'Bold' },
    weathers: { clear: 'Clear Skies', storm: 'Storm', ashstorm: 'Ash Tempest' },
    on: 'ON',
    off: 'OFF',
    btnCraft: '[K] Craft',
    btnGear: '[C] Gear',
    btnTree: '[P] Tree',
    btnStorm: '[V] Storm',
    btnMode: '[Tab] Mode',
    btnRealm: '[M] Realm',
    btnHud: '[H] HUD',
    btnMenu: 'Menu',
    sQ: 'Q Flask',
    s1: '1 Cleave',
    s2: '2 Sword parry',
    parryDesc: 'Sword parry: stun, guard and bleed cleanse',
    guardName: 'GUARD',
    s3: '3 Rend',
    s4: '4 Blood',
    sDash: '5 Dash',
    sMount: '6 Mount',
    sTarget: '7 Target',
    sCraft: '8 Craft',
    sRain: '9 Storm',
    sTree: '0 Tree'
  }
};

let savedPrefs = {};
try {
  savedPrefs = JSON.parse(localStorage.getItem('ashen_ascii_prefs') || '{}') || {};
} catch {}

let currentLang = savedPrefs.lang === 'en' ? 'en' : 'ru';
let selectedArch = ARCHETYPES[savedPrefs.arch] ? savedPrefs.arch : 'knight';
let selectedWeather = savedPrefs.weather === 'storm' || savedPrefs.weather === 'ashstorm' ? savedPrefs.weather : 'clear';
let touchMode = savedPrefs.touchMode || 'auto';
let touchMoveX = 0;
let touchMoveY = 0;
let touchSprint = false;
let touchJoyId = null;
let menuOpen = true;
let hasEnteredOnce = false;

let worldMap = null;
let engine = null;
let baseSize = Number(savedPrefs.detail) || 4.0;
let autoZoom = savedPrefs.autoZoom !== undefined ? !!savedPrefs.autoZoom : autoZoomCheckbox.checked;
autoZoomCheckbox.checked = autoZoom;
let hudVisible = true;
let dialogueOpen = false;
let dialoguePages = [];
let dialogueIdx = 0;
let toastTimer = 0;

let craftYaw = 0.25;
let craftZoom = 1.4;
let craftDragging = false;
let craftLastX = 0;
let craftPointerId = null;
let inputSuspended = false;
let gameplayWasBlocked = true;

const inputState = new GameInputState();
const logs = [];
let savedGame = readSave();
let campaign = new Campaign(savedGame?.campaign);
const dungeon = new ArchiveDungeon();
const atlas = new WorldAtlas(hudOverlay, () => ({ engine, ru: currentLang === 'ru' }));
const sound = new AudioScene();

function resetGameplayInput() {
  inputState.clear();
  touchJoyId = null;
  touchMoveX = touchMoveY = 0;
  touchSprint = false;
  if (touchJoyKnob) touchJoyKnob.style.transform = 'translate(0px, 0px)';
  pinchDist0 = 0;
  const pointerId = craftPointerId;
  craftDragging = false;
  craftPointerId = null;
  if (pointerId !== null && craftPreviewCanvas.hasPointerCapture?.(pointerId)) craftPreviewCanvas.releasePointerCapture(pointerId);
  // Paused inertia or a half-finished dash must not move the hero after a panel closes.
  if (engine) {
    engine.currentSpeed = engine.vx = engine.vy = engine.dashTimer = 0;
    engine.isMoving = engine.isGalloping = false;
  }
}
sound.setEnabled(savedPrefs.sound !== false);
const perf = new PerformanceMonitor();
let qualityMode = ['auto', 'low', 'balanced', 'high'].includes(savedPrefs.quality) ? savedPrefs.quality : 'auto';
let lastHudFrame = 0, lastMapFrame = 0, lastMenuFrame = 0, lastSaveTime = 0;
let lastCpuMs = 0;
let savingEnabled = false;


function pushLog(msg) {
  logs.push(msg);
  if (logs.length > 4) logs.shift();
  logLinesEl.replaceChildren(...logs.map(message => {
    const line = document.createElement('div'); line.className = 'log-entry'; line.textContent = '> ' + message; return line;
  }));
}

function showToast(msg, dur = 3.0) {
  toastBannerEl.textContent = msg;
  toastBannerEl.style.display = 'block';
  toastTimer = dur;
}

function resizeAll() {
  cam.vw = window.innerWidth;
  cam.vh = window.innerHeight;
  ascii.resize(cam.vw, cam.vh);
}

function savePrefs() {
  try {
    localStorage.setItem(
      'ashen_ascii_prefs',
      JSON.stringify({
        lang: currentLang,
        arch: selectedArch,
        detail: baseSize,
        weather: selectedWeather,
        autoZoom,
        touchMode, quality: qualityMode, sound: sound.enabled
      })
    );
  } catch {}
}

function updateMobileControlsVisibility() {
  const isTouchDevice =
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const show = !menuOpen && (touchMode === 'on' || (touchMode === 'auto' && isTouchDevice));
  if (mobileControlsEl) mobileControlsEl.style.display = show ? 'block' : 'none';
}

function applyLocalization() {
  if (engine) engine.language = currentLang;
  const t = I18N[currentLang] || I18N.ru;
  document.title = t.documentTitle;
  menuTitleEl.textContent = t.menuTitle;
  menuSubEl.textContent = t.menuSub;
  lblLangEl.textContent = t.lang;
  lblClassEl.textContent = t.arch;
  lblDetailEl.textContent = t.detail;
  lblWeatherEl.textContent = t.weather;
  lblAutozoomEl.textContent = t.autozoom;
  if (lblTouchEl) lblTouchEl.textContent = t.touch;
  if (lblMpEl) lblMpEl.textContent = t.mpLabel;
  if (mpCreateBtn) mpCreateBtn.textContent = t.mpCreate;
  if (mpJoinBtn) mpJoinBtn.textContent = t.mpJoin;
  if (mpCopyBtn) mpCopyBtn.textContent = t.mpCopy;
  if (mpStatusEl && !multiplayer.roomCode) mpStatusEl.textContent = t.mpOffline;
  lblSeedEl.textContent = t.seed;
  menuRandSeedBtn.textContent = t.rand;
  menuStartBtn.textContent = hasEnteredOnce ? t.resume : t.enter;
  menuHintEl.textContent = t.hint;

  document.querySelectorAll('#menu-lang-seg button').forEach((b) => b.classList.toggle('active', b.dataset.lang === currentLang));
  document.querySelectorAll('#menu-class-seg button').forEach((b) => {
    b.textContent = t.classes[b.dataset.arch] || b.dataset.arch;
    b.classList.toggle('active', b.dataset.arch === selectedArch);
  });
  document.querySelectorAll('#menu-detail-seg button').forEach((b) => {
    b.textContent = t.details[b.dataset.detail] || b.dataset.detail;
    b.classList.toggle('active', Math.abs(Number(b.dataset.detail) - baseSize) < 0.05);
  });
  document.querySelectorAll('#menu-weather-seg button').forEach((b) => {
    b.textContent = t.weathers[b.dataset.weather] || b.dataset.weather;
    b.classList.toggle('active', b.dataset.weather === selectedWeather);
  });
  document.querySelectorAll('#menu-zoom-seg button').forEach((b) => {
    const isOn = b.dataset.zoom === '1';
    b.textContent = isOn ? t.on : t.off;
    b.classList.toggle('active', isOn === autoZoom);
  });
  document.querySelectorAll('#menu-touch-seg button').forEach((b) => {
    b.textContent = t.touchModes[b.dataset.touch] || b.dataset.touch;
    b.classList.toggle('active', b.dataset.touch === touchMode);
  });

  autoZoomLabel.textContent = autoZoom ? `[${t.on}]` : `[${t.off}]`;
  document.getElementById('craft-btn').textContent = t.btnCraft;
  document.getElementById('gear-btn').textContent = t.btnGear;
  document.getElementById('tree-btn').textContent = t.btnTree;
  document.getElementById('rain-btn').textContent = t.btnStorm;
  document.getElementById('mode-btn').textContent = t.btnMode;
  document.getElementById('new-map-btn').textContent = t.btnRealm;
  document.getElementById('hide-hud-btn').textContent = t.btnHud;
  openMenuBtn.textContent = t.btnMenu;

  const skillMap = { '1': t.s1, '2': t.s2, '3': t.s3, '4': t.s4, dash: t.sDash, mount: t.sMount, target: t.sTarget, craft: t.sCraft, rain: t.sRain, tree: t.sTree };
  document.querySelectorAll('.skill-slot').forEach((el) => {
    const sk = el.dataset.skill;
    if (skillMap[sk]) el.textContent = skillMap[sk];
    if (sk === '2') el.title = t.parryDesc;
  });
  const parryButton = document.querySelector('#touch-actions [data-tact="parry"]');
  if (parryButton) { parryButton.textContent = currentLang === 'ru' ? 'ПАРИР' : 'PARRY'; parryButton.title = t.parryDesc; }
}

function openStartMenu() {
  if (savingEnabled) saveProgress();
  menuOpen = true;
  resetGameplayInput();
  startMenuOverlay.style.display = 'flex';
  hudOverlay.style.display = 'none';
  updateMobileControlsVisibility();
  applyLocalization();
}

function enterRealmFromMenu() {
  resetGameplayInput();
  sound.unlock().catch(() => {});
  menuOpen = false;
  startMenuOverlay.style.display = 'none';
  hudOverlay.style.display = hudVisible ? 'block' : 'none';
  try {
    const reqSeed = Number(menuSeedInput.value) || 842109;
    const needRebuild = !hasEnteredOnce || !worldMap || worldMap.seed !== reqSeed || (engine && engine.build.archetypeId !== selectedArch);
    updateMobileControlsVisibility();
    if (needRebuild) {
      generateRealm(reqSeed, selectedArch);
    }
    if (engine) {
      engine.setWeatherMode(selectedWeather);
    }
    hasEnteredOnce = true;
    savingEnabled = true;
    applyLocalization();
    updateExtraUI();
    savePrefs();
  } catch (err) {
    console.error('enterRealmFromMenu error:', err);
  }
}

function generateRealm(seed = Math.floor(Math.random() * 900000) + 100000, arch = selectedArch) {
  resetGameplayInput();
  if (dungeon.active) { dungeon.active = false; dungeon.surface = null; }
  campaign = new Campaign();
  dialogueOpen = false;
  dialogueBoxEl.style.display = 'none';
  worldMap = new WorldSketchMap(seed);
  worldMap.renderMinimap(minimapBgCanvas.getContext('2d'), minimapBgCanvas.width, minimapBgCanvas.height);
  engine = new WorldEngine(worldMap, arch || (engine ? engine.build.archetypeId : 'knight'));
  engine.language = currentLang;
  engine.setWeatherMode(selectedWeather);
  engine.quality = qualityMode === 'auto' ? perf.level : qualityMode;
  if (menuSeedInput) menuSeedInput.value = String(seed);
  cam.x = engine.x;
  cam.y = engine.y - 34 - ((engine.z || 0) * LIFT_Z) / WORLD_TILT_Y;
  cam.zoom = 2.7;
  cam.targetZoom = 2.7;

  pushLog(currentLang === 'ru' ? `Вход в мир #${seed}` : `Entered Ash-Script Realm #${seed}`);
  showToast(currentLang === 'ru' ? `МИР #${seed} · РАСКОЛОТЫЙ ПОЛУМЕСЯЦ` : `REALM #${seed} · THE SHATTERED CRESCENT`);
  refreshPanels();
}

function openDialogue(title, pages) {
  resetGameplayInput();
  dialogueHeaderEl.textContent = title;
  dialoguePages = pages;
  dialogueIdx = 0;
  dialogueOpen = true;
  dialogueTextEl.textContent = pages[0] || '';
  dialogueBoxEl.style.display = 'block';
}

function handleInteract() {
  if (dialogueOpen) {
    dialogueIdx++;
    if (dialogueIdx >= dialoguePages.length) {
      dialogueOpen = false;
      dialogueBoxEl.style.display = 'none';
    } else {
      dialogueTextEl.textContent = dialoguePages[dialogueIdx] || '';
    }
    return;
  }

  const near = engine.getNearbyInteractable();
  const portal = dungeon.nearby(engine, currentLang === 'ru');
  if (portal && !['loot', 'grave'].includes(near?.type)) {
    if (multiplayer.roomCode && !multiplayer.isHost) { showToast(currentLang === 'ru' ? 'Разлом открывает хозяин комнаты' : 'The host opens the rift'); return; }
    if (dungeon.active) { switchWorld(dungeon.leave()); saveProgress(); }
    else { saveProgress(); switchWorld(dungeon.enter(engine)); }
    return;
  }
  if (!near) return;
  if (['loot', 'grave', 'chest', 'lore'].includes(near.type)) engine.triggerLootAnimation();
  if (engine.coopGuest && near.type === 'loot') { coop.command({ kind: 'take', item: near.target.item.id }); return; }
  if (engine.coopGuest && near.type === 'chest') { coop.command({ kind: 'chest', index: engine.chests.indexOf(near.target) }); return; }
  if (engine.coopGuest && near.type === 'lore') { coop.command({ kind: 'lore', index: engine.loreTomes.indexOf(near.target) }); openDialogue(near.target.title, near.target.pages); return; }

  if (near.type === 'grave') {
    const idx = engine.graveMarkers.indexOf(near.target);
    if (idx !== -1) engine.graveMarkers.splice(idx, 1);
    engine.build.gold += near.target.gold;
    pushLog(`Reclaimed Soul Echo: +${near.target.gold}g restored!`);
    showToast(`SOUL ECHO RECLAIMED (+${near.target.gold}G)`);
    refreshPanels();
  } else if (near.type === 'loot') {
    const idx = engine.lootDrops.indexOf(near.target);
    if (idx !== -1) engine.lootDrops.splice(idx, 1);
    engine.build.backpack.unshift(near.target.item);
    pushLog(`Looted: ${near.target.item.name} ([C] to equip)`);
    showToast(`LOOT: ${near.target.item.name.toUpperCase()}`);
    refreshPanels();
  } else if (near.type === 'boss_talk') {
    openDialogue(near.target.name.toUpperCase(), near.target.dialogue);
    if (!near.target.talkedOnce) {
      near.target.talkedOnce = true;
      engine.loreDiscovered++;
    }
  } else if (near.type === 'lore') {
    if (!near.target.read) {
      near.target.read = true;
      engine.loreDiscovered++;
      engine.coopXp += 45;
      if (engine.grantXp(45)) pushLog(`LEVEL UP -> Lv.${engine.build.level}! +1 Passive Point!`);
    }
    openDialogue(near.target.title, near.target.pages);
  } else if (near.type === 'chest' && !near.target.opened) {
    near.target.opened = true;
    engine.build.gold += near.target.gold;
    engine.coopGold += near.target.gold; engine.coopXp += near.target.xp;
    pushLog(`Opened Chest: +${near.target.gold}g, +${near.target.xp} XP`);
    if (engine.grantXp(near.target.xp)) showToast(`LEVEL UP! LV.${engine.build.level} (+1 PASSIVE POINT)`);
  } else if (near.type === 'campfire') {
    engine.triggerRestAnimation();
    engine.hp = engine.build.computed.maxHp;
    engine.stamina = engine.build.computed.maxStamina;
    engine.flasks = engine.build.computed.maxFlasks || 3;
    engine.playerBleedTimer = 0;
    engine.lastCampfire = { x: near.target.x, y: near.target.y };
    campaign.rested = true;
    saveProgress();
    pushLog('Rested by Campfire: Checkpoint bound, Full HP & Flasks refilled.');
    showToast('CAMPFIRE CHECKPOINT — HP & FLASKS FULL');
  }
}

function applyActionOutcome(res) {
  if (!res || !res.fired) return;
  if (res.xpGained > 0 && engine.grantXp(res.xpGained)) {
    showToast(`LEVEL UP -> LV.${engine.build.level}! (+1 PASSIVE POINT [P])`);
    pushLog(`LEVEL UP! +1 Passive Point ([P] Skill Tree)`);
    refreshPanels();
  }
  for (const m of res.messages || []) pushLog(m);
}

function refreshCraftUI() {
  if (!engine) return;
  const b = engine.build;
  const slots = ['Weapon', 'Helm', 'Shoulders', 'Chest', 'Gloves', 'Legs', 'Boots', 'Look'];
  craftSlotTabs.innerHTML = slots
    .map(
      (s) =>
        `<button class="ascii-btn ${b.craftFocusSlot === s ? 'active' : ''}" data-slot="${s}" type="button">${s}</button>`
    )
    .join('');
  craftSlotTabs.querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => {
      b.craftFocusSlot = btn.dataset.slot;
      refreshCraftUI();
    };
  });

  runePaletteBar.innerHTML = RUNE_PALETTE.map(
    (r) => `<button class="ascii-btn" style="flex:0 0 auto;padding:2px 8px;" data-rune="${r.ch}" title="${r.name}: ${r.desc}" type="button">${r.ch}</button>`
  ).join('');
  runePaletteBar.querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => {
      if (b.toggleSocketRune(btn.dataset.rune)) {
        engine.hp = Math.min(engine.hp, b.computed.maxHp);
        pushLog(`Socketed Rune [${btn.dataset.rune}]`);
        refreshPanels();
      } else {
        pushLog('All 8 Enchant slots full (click a socket below to remove one).');
      }
    };
  });

  matGrid.innerHTML = CRAFT_MATERIALS.map(
    (m) =>
      `<button class="mat-btn ${b.armorMaterialId === m.id ? 'active' : ''}" data-mat="${m.id}" type="button"><span style="color:${m.trim}">${m.code}</span> ${m.name}</button>`
  ).join('');
  matGrid.querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => {
      b.setArmorMaterial(btn.dataset.mat);
      engine.hp = Math.min(engine.hp, b.computed.maxHp);
      pushLog(`Forged Armor Material -> ${b.computed.armorMaterial.name}`);
      refreshPanels();
    };
  });

  const mat = b.computed.armorMaterial;
  craftInfoEl.textContent =
    `Slot  : ${b.craftFocusSlot}\n` +
    `Metal : ${mat.name} (${mat.code.trim() || 'raw'})\n` +
    `Runes : ${b.socketedRunes.length} / 8\n` +
    `DPS   : ${b.computed.dps}  ARM: ${b.computed.armor}\n` +
    `CRIT  : ${b.computed.critChance}%  EVA: ${b.computed.evasion}%`;

  socketedRunesList.innerHTML = '';
  for (let i = 0; i < 8; i++) {
    const ch = b.socketedRunes[i];
    const btn = document.createElement('button');
    btn.className = 'ascii-btn';
    btn.style.flex = '0 0 auto';
    btn.textContent = ch ? `[${ch}]` : '[.]';
    btn.title = ch ? `Click to remove Rune [${ch}]` : 'Empty Enchant Slot';
    if (ch) {
      btn.onclick = () => {
        b.removeRuneAt(i);
        refreshPanels();
      };
    }
    socketedRunesList.appendChild(btn);
  }
}

function refreshPanels() {
  if (!engine) return;
  refreshCraftUI();

  const b = engine.build;
  const c = b.computed;

  archetypeBar.innerHTML = '';
  for (const arch of Object.values(ARCHETYPES)) {
    const btn = document.createElement('button');
    btn.className = `ascii-btn ${b.archetypeId === arch.id ? 'active' : ''}`;
    btn.textContent = `${arch.name} (M${arch.might}/A${arch.agility}/F${arch.fortitude})`;
    btn.onclick = () => {
      b.setArchetype(arch.id);
      engine.hp = Math.min(engine.hp, b.computed.maxHp);
      pushLog(`Respecialized Focus: ${arch.name} (Any gear still allowed)`);
      refreshPanels();
    };
    archetypeBar.appendChild(btn);
  }

  statsSummaryEl.textContent =
    `LEVEL     : ${b.level}   (Unspent Passives: ${b.passivePoints})\n` +
    `STATS     : Might ${b.might} | Agi ${b.agility} | Fort ${b.fortitude}\n` +
    `DAMAGE    : ${c.minDmg}-${c.maxDmg}   | DPS: ${c.dps}\n` +
    `CRIT      : ${c.critChance}% Chance / ${c.critMult}% Mult\n` +
    `ARMOR     : ${c.armor} (${c.armorReductionPct}% Phys Reduct)\n` +
    `BLOCK     : ${c.blockChance}%   | EVASION: ${c.evasion}%\n` +
    `SUSTAIN   : +${c.lifeOnHit} Leech | +${c.lifeOnKill} On-Kill`;

  equippedListEl.innerHTML = ['weapon', 'armor', 'offhand', 'ring']
    .map((slot) => {
      const it = b.equipment[slot];
      if (!it) return `<div class="gear-row">[${slot.toUpperCase()}] Empty</div>`;
      return `<div class="gear-row" style="border-color:rgb(${it.rgb.map((x) => Math.round(x * 200)).join(',')});"><strong>[${slot.toUpperCase()}] ${escapeHtml(it.name)}</strong><br><span style="color:#8ce99a;">${escapeHtml(formatItemMods(it))}</span></div>`;
    })
    .join('');

  backpackListEl.innerHTML = '';
  for (const it of b.backpack) {
    const btn = document.createElement('button');
    btn.className = 'gear-row';
    btn.innerHTML = `<strong>${escapeHtml(it.name)}</strong> <span style="color:#74c0fc;">[${it.slot}]</span><br><span style="color:#a9f5d0;">${escapeHtml(formatItemMods(it))}</span>`;
    btn.onclick = () => {
      const eq = b.equipFromBackpack(it.id);
      if (eq) {
        engine.hp = Math.min(engine.hp, b.computed.maxHp);
        pushLog(`Equipped ${eq.name} (${formatItemMods(eq)})`);
        refreshPanels();
      }
    };
    backpackListEl.appendChild(btn);
  }

  treeHeaderEl.textContent = `+== [PASSIVE SKILL TREE] — POINTS AVAILABLE: ${b.passivePoints} ==+`;
  treeGridEl.innerHTML = '';
  for (let r = 0; r < 4; r++) {
    for (let col = 0; col < 5; col++) {
      const node = PASSIVE_TREE.find((n) => n.row === r && n.col === col);
      if (!node) {
        treeGridEl.appendChild(document.createElement('div'));
        continue;
      }
      const unlocked = b.unlockedNodes.has(node.id);
      const avail = b.canUnlockNode(node.id);
      const btn = document.createElement('button');
      btn.className = `node-btn ${unlocked ? 'node-unlocked' : avail ? 'node-avail' : 'node-locked'}`;
      btn.innerHTML = `<div style="font-weight:bold;">${unlocked ? '[*]' : avail ? '[+]' : '[.]'} ${node.name}</div><div style="font-size:9px;">${node.branch}</div>`;
      btn.onmouseenter = () => {
        treeInfoEl.textContent = `${node.name} (${node.branch}): ${node.desc}${unlocked ? ' [UNLOCKED]' : avail ? ' [CLICK TO ALLOCATE]' : ' [Requires adjacent node]'}`;
      };
      btn.onclick = () => {
        if (b.unlockNode(node.id)) {
          engine.hp = Math.min(engine.hp, b.computed.maxHp);
          pushLog(`Passive Unlocked: ${node.name}!`);
          refreshPanels();
        }
      };
      treeGridEl.appendChild(btn);
    }
  }
}

function toggleModal(which) {
  resetGameplayInput();
  atlas.close();
  journalModal.style.display = 'none';
  const target = which === 'craft' ? craftModal : which === 'gear' ? gearModal : treeModal;
  const open = target.style.display !== 'block';
  craftModal.style.display = 'none';
  gearModal.style.display = 'none';
  treeModal.style.display = 'none';
  if (open) {
    target.style.display = 'block';
    refreshPanels();
  }
}

function gamePanelOpen() {
  return atlas.isOpen || [craftModal, gearModal, treeModal, journalModal].some(panel => panel.style.display === 'block');
}

function toggleAtlas() {
  craftModal.style.display = gearModal.style.display = treeModal.style.display = journalModal.style.display = 'none';
  resetGameplayInput();
  atlas.toggle();
}
minimapCanvas.style.cursor = 'pointer';
minimapCanvas.title = 'B · Карта мира / World atlas';
minimapCanvas.onclick = toggleAtlas;

function renderMinimap() {
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  minimapCtx.drawImage(minimapBgCanvas, 0, 0);
  const extent = worldMap.isDungeon ? 600 : WORLD_SIZE;
  const toMapX = (wx) => ((wx + extent * 0.5) / extent) * w;
  const toMapY = (wy) => ((wy + extent * 0.5) / extent) * h;

  minimapCtx.fillStyle = '#66d9e8';
  for (const t of engine.loreTomes) minimapCtx.fillRect(toMapX(t.x) - 1.5, toMapY(t.y) - 1.5, 3, 3);
  minimapCtx.fillStyle = '#ffd43b';
  for (const c of engine.chests) if (!c.opened) minimapCtx.fillRect(toMapX(c.x) - 1.5, toMapY(c.y) - 1.5, 3, 3);

  for (const e of engine.enemies) {
    if (!e.alive) continue;
    const bx = toMapX(e.x);
    const by = toMapY(e.y);
    minimapCtx.fillStyle =
      e.kind === 'spider_boss'
        ? '#b197fc'
        : e.kind === 'lich_boss'
          ? '#74c0fc'
          : e.kind === 'golem_boss'
            ? '#ffa94d'
            : e.isBoss
              ? '#ff3b3b'
              : '#ff922b';
    const sz = e.isBoss ? 5.5 : 2.5;
    minimapCtx.fillRect(bx - sz * 0.5, by - sz * 0.5, sz, sz);
    if (e.isBoss) {
      minimapCtx.strokeStyle = '#000000';
      minimapCtx.lineWidth = 1;
      minimapCtx.strokeRect(bx - sz * 0.5, by - sz * 0.5, sz, sz);
    }
  }
  if (!engine.isMounted) {
    minimapCtx.fillStyle = '#ffffff';
    minimapCtx.font = 'bold 9px monospace';
    minimapCtx.fillText('H', toMapX(engine.horseX) - 3, toMapY(engine.horseY) + 3);
  }
  minimapCtx.save();
  minimapCtx.translate(toMapX(engine.x), toMapY(engine.y));
  minimapCtx.rotate(Math.atan2(engine.dirY, engine.dirX) + Math.PI * 0.5);
  minimapCtx.fillStyle = '#ffffff';
  minimapCtx.beginPath();
  minimapCtx.moveTo(0, -4.5);
  minimapCtx.lineTo(3, 3.5);
  minimapCtx.lineTo(-3, 3.5);
  minimapCtx.closePath();
  minimapCtx.fill();
  minimapCtx.restore();
  atlas.update();
}

// Craft Turntable Canvas Controls (Download(1).mp4: RMB/Drag spin + wheel zoom!)
craftPreviewCanvas.style.touchAction = 'none';
craftPreviewCanvas.addEventListener('pointerdown', (e) => {
  if (craftPointerId !== null || (e.button !== 0 && e.button !== 2) || craftModal.style.display !== 'block') return;
  e.preventDefault();
  craftPointerId = e.pointerId;
  craftDragging = true;
  craftLastX = e.clientX;
  craftPreviewCanvas.setPointerCapture?.(e.pointerId);
});
const endCraftDrag = (e) => {
  if (e.pointerId !== craftPointerId) return;
  const pointerId = craftPointerId;
  craftPointerId = null;
  craftDragging = false;
  if (craftPreviewCanvas.hasPointerCapture?.(pointerId)) craftPreviewCanvas.releasePointerCapture(pointerId);
};
window.addEventListener('pointerup', endCraftDrag);
window.addEventListener('pointercancel', endCraftDrag);
craftPreviewCanvas.addEventListener('lostpointercapture', endCraftDrag);
craftPreviewCanvas.addEventListener('contextmenu', e => e.preventDefault());
craftPreviewCanvas.addEventListener('pointermove', (e) => {
  if (!craftDragging || e.pointerId !== craftPointerId) return;
  craftYaw += (e.clientX - craftLastX) * 0.025;
  craftLastX = e.clientX;
});
craftPreviewCanvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    craftZoom = clamp(craftZoom * (1 - e.deltaY * 0.0012), 0.7, 2.2);
  },
  { passive: false }
);

autoZoomCheckbox.addEventListener('change', () => {
  autoZoom = autoZoomCheckbox.checked;
  autoZoomLabel.textContent = autoZoom ? '[ON]' : '[OFF]';
});
document.getElementById('craft-btn').onclick = () => toggleModal('craft');
document.getElementById('gear-btn').onclick = () => toggleModal('gear');
document.getElementById('tree-btn').onclick = () => toggleModal('tree');
document.getElementById('close-craft-btn').onclick = () => (craftModal.style.display = 'none');
document.getElementById('close-gear-btn').onclick = () => (gearModal.style.display = 'none');
document.getElementById('close-tree-btn').onclick = () => (treeModal.style.display = 'none');
document.getElementById('rain-btn').onclick = () => pushLog(engine.toggleRainStorm());
document.getElementById('mode-btn').onclick = () => pushLog(engine.toggleCombatMode());
document.getElementById('new-map-btn').onclick = () => { saveProgress(); openStartMenu(); showToast(currentLang === 'ru' ? 'Выбери сид и нажми «Войти» для нового мира' : 'Choose a seed and enter a new realm'); };
document.getElementById('hide-hud-btn').onclick = () => {
  hudVisible = !hudVisible;
  hudOverlay.style.display = hudVisible ? 'block' : 'none';
};
openMenuBtn.onclick = () => openStartMenu();

document.querySelectorAll('#menu-lang-seg button').forEach((b) => {
  b.onclick = () => {
    currentLang = b.dataset.lang;
    applyLocalization();
    savePrefs();
  };
});
document.querySelectorAll('#menu-class-seg button').forEach((b) => {
  b.onclick = () => {
    selectedArch = b.dataset.arch;
    applyLocalization();
    savePrefs();
  };
});
document.querySelectorAll('#menu-detail-seg button').forEach((b) => {
  b.onclick = () => {
    baseSize = Number(b.dataset.detail) || 4.0;
    applyLocalization();
    savePrefs();
  };
});
document.querySelectorAll('#menu-weather-seg button').forEach((b) => {
  b.onclick = () => {
    selectedWeather = b.dataset.weather;
    if (engine) engine.setWeatherMode(selectedWeather);
    applyLocalization();
    savePrefs();
  };
});
document.querySelectorAll('#menu-zoom-seg button').forEach((b) => {
  b.onclick = () => {
    autoZoom = b.dataset.zoom === '1';
    autoZoomCheckbox.checked = autoZoom;
    applyLocalization();
    savePrefs();
  };
});
document.querySelectorAll('#menu-touch-seg button').forEach((b) => {
  b.onclick = () => {
    touchMode = b.dataset.touch || 'auto';
    applyLocalization();
    updateMobileControlsVisibility();
    savePrefs();
  };
});

// Mobile Virtual Joystick + Touch Action Buttons
if (touchJoyZone && touchJoyKnob) {
  const maxR = 42;
  const updateJoyFromPoint = (clientX, clientY) => {
    const rect = touchJoyZone.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    touchJoyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    const norm = Math.min(1, dist / maxR);
    touchMoveX = dist > 6 ? dx / maxR : 0;
    touchMoveY = dist > 6 ? dy / maxR : 0;
    touchSprint = norm > 0.78;
  };
  const resetJoy = () => {
    touchJoyId = null;
    touchMoveX = 0;
    touchMoveY = 0;
    touchSprint = false;
    touchJoyKnob.style.transform = 'translate(0px, 0px)';
  };

  touchJoyZone.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (inputSuspended || menuOpen || dialogueOpen || gamePanelOpen()) { resetJoy(); return; }
    if (touchJoyId !== null) return;
    const t = e.changedTouches[0];
    touchJoyId = t.identifier;
    updateJoyFromPoint(t.clientX, t.clientY);
  }, { passive: false });
  touchJoyZone.addEventListener('touchmove', (e) => {
    e.preventDefault();
    if (inputSuspended || menuOpen || dialogueOpen || gamePanelOpen()) { resetJoy(); return; }
    for (const t of e.changedTouches) {
      if (t.identifier === touchJoyId) {
        updateJoyFromPoint(t.clientX, t.clientY);
        break;
      }
    }
  }, { passive: false });
  touchJoyZone.addEventListener('touchend', (e) => {
    for (const t of e.changedTouches) if (t.identifier === touchJoyId) resetJoy();
  });
  touchJoyZone.addEventListener('touchcancel', resetJoy);
}

document.querySelectorAll('#touch-actions .touch-btn').forEach((btn) => {
  const triggerTouchAct = (e) => {
    e.preventDefault();
    if (!engine || inputSuspended || document.hidden || menuOpen || gamePanelOpen()) return;
    const act = btn.dataset.tact;
    if (dialogueOpen && act !== 'use') return;
    if (act === 'atk') applyActionOutcome(engine.triggerCleave());
    else if (act === 'parry') applyActionOutcome(engine.triggerShieldBash());
    else if (act === 'rend') applyActionOutcome(engine.triggerRend());
    else if (act === 'blood') applyActionOutcome(engine.triggerBloodthirst());
    else if (act === 'dash') engine.triggerDash();
    else if (act === 'flask') applyActionOutcome(engine.useHealingFlask());
    else if (act === 'mount') pushLog(engine.toggleMount());
    else if (act === 'use') handleInteract();
  };
  btn.addEventListener('pointerdown', e => { if (e.button === 0) triggerTouchAct(e); });
  // Native keyboard activation has no preceding pointerdown; compatibility
  // clicks from mouse/touch do and must not fire the action twice.
  btn.addEventListener('click', e => { if (e.detail === 0) triggerTouchAct(e); });
  btn.addEventListener('contextmenu', e => e.preventDefault());
});
const multiplayer = new RoomMultiplayer({
  onStatus: (state, code, count = 1) => {
    if (!mpStatusEl) return;
    const t = I18N[currentLang] || I18N.ru;
    if (state === 'connecting') mpStatusEl.textContent = `... ${code}`;
    else if (state === 'host') mpStatusEl.textContent = `HOST: ${code} (${count})`;
    else if (state === 'guest') mpStatusEl.textContent = `ROOM: ${code} (${count})`;
    else if (state === 'empty_code') mpStatusEl.textContent = t.mpNeedCode;
    else if (state === 'error') mpStatusEl.textContent = `ERR: ${code}`;
    else mpStatusEl.textContent = t.mpOffline;
    if (mpCopyBtn) mpCopyBtn.style.display = code && (state === 'host' || state === 'connecting') ? 'inline-block' : 'none';
  },
  onRealmSync: (seed) => {
    saveProgress();
    menuSeedInput.value = String(seed);
    generateRealm(seed, selectedArch);
  },
  onToast: (msg) => showToast(msg, 3.2)
});

const coop = new CoopSession(multiplayer, () => engine, scene => {
  if (scene === 'archive' && !dungeon.active) switchWorld(dungeon.enter(engine));
  else if (scene === 'surface' && dungeon.active) switchWorld(dungeon.leave());
}, () => campaign, message => { showToast(message); refreshPanels(); });

function copyRoomInviteLink(code) {
  if (!code) return;
  const u = new URL(window.location.href);
  u.searchParams.set('room', code);
  const urlStr = u.toString();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(urlStr).catch(() => {});
  }
  showToast(currentLang === 'ru' ? `Код ${code} создан! Ссылка скопирована` : `Room ${code} created! Link copied`, 3.5);
}

if (mpCreateBtn) {
  let lastCreate = 0;
  const onCreate = (e) => {
    e.preventDefault();
    if (performance.now() - lastCreate < 350) return;
    lastCreate = performance.now();
    const seed = Number(menuSeedInput.value) || 842109;
    const code = multiplayer.createRoom(seed, mpNameInput ? mpNameInput.value : 'Knight');
    if (mpCodeInput) mpCodeInput.value = code;
    copyRoomInviteLink(code);
  };
  mpCreateBtn.addEventListener('click', onCreate);
  mpCreateBtn.addEventListener('touchend', onCreate, { passive: false });
}
if (mpJoinBtn) {
  let lastJoin = 0;
  const onJoin = (e) => {
    e.preventDefault();
    if (performance.now() - lastJoin < 350) return;
    lastJoin = performance.now();
    const code = mpCodeInput ? mpCodeInput.value : '';
    const ok = multiplayer.joinRoom(code, mpNameInput ? mpNameInput.value : 'Knight');
    if (!ok && mpCodeInput) mpCodeInput.focus();
  };
  mpJoinBtn.addEventListener('click', onJoin);
  mpJoinBtn.addEventListener('touchend', onJoin, { passive: false });
}
if (mpCopyBtn) {
  mpCopyBtn.onclick = () => copyRoomInviteLink(multiplayer.roomCode || (mpCodeInput ? mpCodeInput.value : ''));
}

// Auto-join if opened via ?room=CODE invite link!
try {
  const urlRoom = new URLSearchParams(window.location.search).get('room');
  if (urlRoom && mpCodeInput) {
    const cleanRoom = urlRoom.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanRoom.length >= 3) {
      mpCodeInput.value = cleanRoom;
      setTimeout(() => multiplayer.joinRoom(cleanRoom, mpNameInput ? mpNameInput.value : 'Knight'), 150);
    }
  }
} catch {}

// 2-Finger Pinch-to-Zoom for Phones on Game Canvas
let pinchDist0 = 0;
let pinchZoom0 = 1.38;
canvas.addEventListener('touchstart', (e) => {
  if (inputSuspended || menuOpen || dialogueOpen || gamePanelOpen()) { pinchDist0 = 0; return; }
  if (e.touches.length === 2) {
    pinchDist0 = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY) || 1;
    pinchZoom0 = cam.targetZoom;
  }
}, { passive: true });
canvas.addEventListener('touchmove', (e) => {
  if (inputSuspended || menuOpen || dialogueOpen || gamePanelOpen()) { pinchDist0 = 0; return; }
  if (e.touches.length === 2 && pinchDist0 > 0) {
    const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    cam.targetZoom = clamp(pinchZoom0 * (d / pinchDist0), 0.52, 3.0);
  }
}, { passive: true });
canvas.addEventListener('touchend', () => { pinchDist0 = 0; });
canvas.addEventListener('touchcancel', () => { pinchDist0 = 0; });

menuRandSeedBtn.onclick = () => {
  menuSeedInput.value = String(Math.floor(Math.random() * 900000) + 100000);
};
menuStartBtn.addEventListener('click', (e) => {
  e.preventDefault();
  enterRealmFromMenu();
});
menuStartBtn.addEventListener('touchend', (e) => {
  e.preventDefault();
  enterRealmFromMenu();
}, { passive: false });

document.querySelectorAll('.skill-slot').forEach((el) => {
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    if (inputSuspended || document.hidden || menuOpen || dialogueOpen || gamePanelOpen()) return;
    const s = el.dataset.skill;
    if (s === 'flask') applyActionOutcome(engine.useHealingFlask());
    else if (s === '1') applyActionOutcome(engine.triggerCleave());
    else if (s === '2') applyActionOutcome(engine.triggerShieldBash());
    else if (s === '3') applyActionOutcome(engine.triggerRend());
    else if (s === '4') applyActionOutcome(engine.triggerBloodthirst());
    else if (s === 'dash') engine.triggerDash();
    else if (s === 'mount') pushLog(engine.toggleMount());
    else if (s === 'target') {
      const t = engine.cycleTabTarget();
      if (t) pushLog(`Locked Target: ${t.name} (Lv.${t.lv})`);
    } else if (s === 'craft') toggleModal('craft');
    else if (s === 'rain') pushLog(engine.toggleRainStorm());
    else if (s === 'tree') toggleModal('tree');
  });
});

window.addEventListener('keydown', (e) => {
  // Keep the explicit save binding available in menu fields; Ctrl+F5 and other
  // browser shortcuts retain their native behaviour.
  if (e.code === 'F5' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    if (!e.repeat && !inputSuspended && !document.hidden) saveProgress(true);
    return;
  }
  if (!isGameKeyboardEvent(e)) { resetGameplayInput(); return; }
  if (inputSuspended || document.hidden) return;
  if ((e.code === 'Enter' || e.code === 'Space') && e.target.closest?.('button, [role="button"]')) return;
  if (e.repeat) {
    if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    return;
  }
  if (menuOpen) {
    if (e.code === 'Escape' && hasEnteredOnce) enterRealmFromMenu();
    else if (e.code === 'Enter') enterRealmFromMenu();
    return;
  }
  if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (gamePanelOpen() && !['Escape', 'KeyB', 'KeyJ', 'KeyK', 'KeyC', 'KeyP'].includes(e.code)) return;
  if (dialogueOpen && !['Escape', 'KeyE', 'KeyJ'].includes(e.code)) return;
  if (e.code === 'F2') { document.body.classList.toggle('expanded-hud'); return; }
  if (e.code === 'KeyJ') { toggleJournal(); return; }
  if (e.code === 'KeyB') { toggleAtlas(); return; }
  if (e.code === 'Escape') {
    resetGameplayInput();
    atlas.close();
    journalModal.style.display = 'none';
    craftModal.style.display = 'none';
    gearModal.style.display = 'none';
    treeModal.style.display = 'none';
    dialogueOpen = false;
    dialogueBoxEl.style.display = 'none';
  } else if (e.code === 'KeyK' || e.code === 'Digit8') {
    toggleModal('craft');
  } else if (e.code === 'KeyC') {
    toggleModal('gear');
  } else if (e.code === 'KeyP' || e.code === 'Digit0') {
    toggleModal('tree');
  } else if (e.code === 'KeyV' || e.code === 'Digit9') {
    pushLog(engine.toggleRainStorm());
  } else if (e.code === 'Tab') {
    pushLog(engine.toggleCombatMode());
  } else if (e.code === 'KeyT' || e.code === 'Digit7') {
    const t = engine.cycleTabTarget();
    if (t) pushLog(`Locked Target: ${t.name} (Lv.${t.lv} HP:${Math.round(t.hp)})`);
  } else if (e.code === 'KeyE') {
    handleInteract();
  } else if (e.code === 'KeyF' || e.code === 'Digit6') {
    pushLog(engine.toggleMount());
  } else if (e.code === 'KeyG') {
    pushLog(engine.callHorse());
  } else if (e.code === 'KeyQ') {
    applyActionOutcome(engine.useHealingFlask());
  } else if (e.code === 'Digit1') {
    applyActionOutcome(engine.triggerCleave());
  } else if (e.code === 'Digit2') {
    applyActionOutcome(engine.triggerShieldBash());
  } else if (e.code === 'Digit3') {
    applyActionOutcome(engine.triggerRend());
  } else if (e.code === 'Digit4') {
    applyActionOutcome(engine.triggerBloodthirst());
  } else if (e.code === 'Space' || e.code === 'Digit5') {
    engine.triggerDash();
  } else if (e.code === 'KeyM') {
    saveProgress(); openStartMenu();
  } else if (e.code === 'KeyH') {
    hudVisible = !hudVisible;
    hudOverlay.style.display = hudVisible ? 'block' : 'none';
  }

  inputState.press(e);
});

window.addEventListener('keyup', (e) => inputState.release(e.code));
window.addEventListener('blur', () => { inputSuspended = true; resetGameplayInput(); });
window.addEventListener('focus', () => { inputSuspended = false; resetGameplayInput(); lastTime = performance.now(); });
window.addEventListener('pointercancel', resetGameplayInput);
document.addEventListener('focusin', e => { if (isTextEntry(e.target)) resetGameplayInput(); });

canvas.addEventListener('mousedown', (e) => {
  if (isTextEntry(document.activeElement)) document.activeElement.blur();
  if (inputSuspended || document.hidden || e.ctrlKey || e.altKey || e.metaKey || menuOpen || dialogueOpen || gamePanelOpen()) return;
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const wx = (sx - cam.vw * 0.5) / cam.zoom + cam.x;
  const wy = (sy - cam.vh * 0.5) / (cam.zoom * WORLD_TILT_Y) + (engine.z || 0) * (LIFT_Z / WORLD_TILT_Y) + cam.y;

  if (e.button === 0) {
    engine.selectTargetAtWorld(wx, wy);
    if (engine.combatMode === 'action') {
      const dx = wx - engine.x;
      const dy = wy - engine.y;
      const d = Math.hypot(dx, dy) || 1;
      engine.yaw = Math.atan2(dy, dx);
      engine.dirX = dx / d;
      engine.dirY = dy / d;
      engine.facing = Math.abs(engine.dirX) > Math.abs(engine.dirY) ? (engine.dirX > 0 ? 'right' : 'left') : engine.dirY > 0 ? 'down' : 'up';
    }
    applyActionOutcome(engine.triggerCleave());
  } else if (e.button === 2) {
    applyActionOutcome(engine.triggerShieldBash());
  }
});

window.addEventListener(
  'wheel',
  (e) => {
    if (inputSuspended || menuOpen || dialogueOpen || gamePanelOpen() || e.target !== canvas) return;
    e.preventDefault();
    cam.targetZoom = clamp(cam.targetZoom * (1 - e.deltaY * 0.0011), 0.52, 3.0);
  },
  { passive: false }
);
window.addEventListener('resize', resizeAll);


const qualityRow = document.createElement('div'); qualityRow.className = 'menu-row';
qualityRow.innerHTML = '<span id="quality-label"></span><div class="menu-seg" id="quality-options"></div>';
menuStartBtn.before(qualityRow);
const extras = document.createElement('div'); extras.className = 'btn-row';
extras.innerHTML = '<button class="ascii-btn" id="leave-room" type="button"></button><button class="ascii-btn" id="sound-toggle" type="button"></button><button class="ascii-btn" id="resume-save" type="button"></button><button class="ascii-btn" id="save-game" type="button"></button>';
menuStartBtn.before(extras);
const saveStatus = document.createElement('div'); saveStatus.className = 'save-line'; menuStartBtn.after(saveStatus);
const performanceLine = document.createElement('div'); performanceLine.className = 'performance-line'; performanceLine.id = 'performance-line'; document.getElementById('controls-panel').append(performanceLine);
const questPanel = document.createElement('div'); questPanel.className = 'progress-panel'; questPanel.id = 'quest-panel'; hudOverlay.append(questPanel);
const journalModal = document.createElement('div'); journalModal.className = 'modal-panel'; journalModal.id = 'journal-modal'; hudOverlay.append(journalModal);

function setQuality(level) {
  const resolved = level === 'auto' ? perf.level : level;
  ascii.setQuality(resolved); if (engine) engine.quality = resolved;
}
function updateExtraUI() {
  const ru = currentLang === 'ru';
  document.getElementById('quality-label').textContent = ru ? 'Производительность:' : 'Graphics quality:';
  const opts = document.getElementById('quality-options'); opts.replaceChildren();
  for (const [mode, label] of [['auto', ru ? 'Авто' : 'Auto'], ['low', ru ? 'Быстро' : 'Fast'], ['balanced', ru ? 'Баланс' : 'Balanced'], ['high', ru ? 'Красиво' : 'High']]) {
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'ascii-btn' + (mode === qualityMode ? ' active' : ''); btn.textContent = label;
    btn.onclick = () => { qualityMode = mode; setQuality(mode); savePrefs(); updateExtraUI(); }; opts.append(btn);
  }
  const leaveBtn = document.getElementById('leave-room'); leaveBtn.textContent = ru ? 'Выйти из комнаты' : 'Leave room'; leaveBtn.onclick = () => { multiplayer.disconnect(); engine.coopGuest = false; showToast(ru ? 'Комната отключена' : 'Room disconnected'); };
  const soundBtn = document.getElementById('sound-toggle'); soundBtn.textContent = (ru ? 'Звук: ' : 'Sound: ') + (sound.enabled ? 'ON' : 'OFF');
  soundBtn.onclick = () => { sound.setEnabled(!sound.enabled); if (sound.enabled) sound.unlock().catch(() => {}); savePrefs(); updateExtraUI(); };
  const resumeBtn = document.getElementById('resume-save'); resumeBtn.textContent = ru ? 'Загрузить сохранение' : 'Load saved game'; resumeBtn.disabled = !savedGame;
  resumeBtn.onclick = loadProgress;
  const saveBtn = document.getElementById('save-game'); saveBtn.textContent = ru ? 'Сохранить [F5]' : 'Save [F5]'; saveBtn.onclick = () => saveProgress(true);
  updateQuestUI();
}
function saveProgress(announce = false) {
  if (!engine || !savingEnabled) return false;
  const source = dungeon.active ? { ...dungeon.surface, ...dungeon.persistenceState() } : engine;
  const ok = writeSave(source, campaign.serialize());
  if (ok) { savedGame = readSave(); saveStatus.textContent = currentLang === 'ru' ? 'Прогресс сохранён · ' + new Date().toLocaleTimeString('ru-RU') : 'Progress saved · ' + new Date().toLocaleTimeString('en-GB'); }
  else saveStatus.textContent = currentLang === 'ru' ? 'Сохранение недоступно: проверь место в браузере' : 'Save unavailable: check browser storage';
  if (announce) showToast(ok ? currentLang === 'ru' ? 'ПРОГРЕСС СОХРАНЁН' : 'PROGRESS SAVED' : currentLang === 'ru' ? 'НЕ УДАЛОСЬ СОХРАНИТЬ' : 'SAVE FAILED');
  return ok;
}
function switchWorld(next) {
  engine = next; engine.language = currentLang; engine.resetHeroAnimation(); worldMap = next.worldMap; engine.quality = qualityMode === 'auto' ? perf.level : qualityMode;
  worldMap.renderMinimap(minimapBgCanvas.getContext('2d'), minimapBgCanvas.width, minimapBgCanvas.height);
  cam.x = engine.x; cam.y = engine.y - 34 - ((engine.z || 0) * LIFT_Z) / WORLD_TILT_Y;
  dialogueOpen = false; dialogueBoxEl.style.display = 'none'; resetGameplayInput(); refreshPanels();
}
function loadProgress() {
  if (!savedGame || multiplayer.roomCode) { showToast(currentLang === 'ru' ? 'Для загрузки выйди из сетевой комнаты' : 'Leave the room before loading'); return; }
  const data = savedGame;
  selectedArch = data.build.archetypeId; menuSeedInput.value = String(data.seed); generateRealm(data.seed, selectedArch);
  restoreGame(engine, data); campaign = new Campaign(data.campaign); switchWorld(engine);
  hasEnteredOnce = true; savingEnabled = true; enterRealmFromMenu();
  showToast(currentLang === 'ru' ? 'СОХРАНЕНИЕ ЗАГРУЖЕНО' : 'SAVED GAME LOADED');
}
function journalStateKey() {
  const active = campaign.contracts.active;
  const camp = engine.campfires.findIndex(f => Math.hypot(f.x - engine.x, f.y - engine.y) <= 110);
  return [currentLang, engine.worldMap.seed, engine.sceneId, engine.build.level, camp, campaign.completed.size,
    campaign.contracts.completed, active?.id, active?.progress].join(':');
}
function updateQuestUI() {
  if (!engine) return;
  const ru = currentLang === 'ru', q = campaign.current();
  const count = q ? Math.min(q.goal, campaign.progress(q, engine)) : 1;
  const contract = campaign.contracts.active;
  const horse = engine.getHorseStatus?.();
  const signature = [ru, q?.id, count, dungeon.active, dungeon.wave, dungeon.completed, contract?.id, contract?.progress, campaign.contracts.completed, horse?.state, Math.floor((horse?.distance || 0) / 25), journalStateKey()].join(':');
  if (questPanel.dataset.state === signature) return;
  questPanel.dataset.state = signature;
  questPanel.replaceChildren();
  const kicker = document.createElement('div'); kicker.className = 'progress-kicker'; kicker.textContent = dungeon.active ? (ru ? 'ЗАТОНУВШИЙ АРХИВ' : 'THE SUNKEN ARCHIVE') : (ru ? 'ПУТЬ СТРАННИКА' : 'THE WANDERER’S PATH');
  const title = document.createElement('div'); title.className = 'progress-name'; title.textContent = dungeon.active ? (dungeon.completed ? ru ? 'Архив освобождён' : 'Archive cleared' : (ru ? 'Волна ' : 'Wave ') + Math.max(1, dungeon.wave) + ' / 3') : q ? (ru ? q.ru : q.en) : (ru ? 'Путь пройден' : 'Journey complete');
  const desc = document.createElement('div'); desc.className = 'progress-desc'; desc.textContent = dungeon.active ? (ru ? 'Вернуться можно через разлом на юге' : 'Return through the southern rift') : q ? (ru ? q.descRu : q.descEn) + ' · ' + count + '/' + q.goal : (ru ? 'Исследуй архипелаг и победи его хранителей' : 'Explore the archipelago and challenge its guardians');
  const meter = document.createElement('div'); meter.className = 'progress-meter'; const fill = document.createElement('div'); fill.className = 'progress-fill'; fill.style.width = (q ? count / q.goal * 100 : 100) + '%'; meter.append(fill);
  const link = document.createElement('button'); link.className = 'small-link'; link.textContent = ru ? '[J] Журнал странника' : '[J] Wanderer’s journal'; link.onclick = toggleJournal;
  questPanel.append(kicker, title, desc, meter, link);
  if (contract) {
    const tracker = document.createElement('button'); tracker.className = 'small-link contract-tracker'; tracker.type = 'button';
    tracker.textContent = (campaign.contracts.ready() ? '✓ ' : '◇ ') + contractTitle(contract, ru) + ' · ' + contract.progress + '/' + contract.goal;
    tracker.onclick = toggleJournal; questPanel.append(tracker);
  }
  const horseLabels = ru
    ? { planning: 'Жеребец ищет путь', coming: 'Жеребец идёт', ready: '[F/6] В седло', blocked: 'Путь жеребцу перекрыт · [G] повторить', waiting: 'Жеребец ждёт у прохода', out_of_range: 'Жеребец далеко — подойди ближе' }
    : { planning: 'Stallion is finding a route', coming: 'Stallion is coming', ready: '[F/6] Mount up', blocked: 'Horse route blocked · [G] retry', waiting: 'Stallion is waiting at a passage', out_of_range: 'Stallion is too far — move closer' };
  if (horseLabels[horse?.state]) {
    const line = document.createElement('div'); line.className = 'horse-call-status'; line.id = 'horse-call-status';
    line.textContent = horseLabels[horse.state] + (horse.calling ? ' · ' + Math.round(horse.distance) + (ru ? ' м · G: отмена' : ' m · G: cancel') : '');
    questPanel.append(line);
  }
  if (journalModal.style.display === 'block' && journalModal.dataset.state !== journalStateKey()) renderJournalContents();
}
function renderJournalContents() {
  const ru = currentLang === 'ru';
  journalModal.dataset.state = journalStateKey();
  journalModal.replaceChildren(); const head = document.createElement('div'); head.className = 'modal-head'; head.textContent = ru ? 'ЖУРНАЛ СТРАННИКА' : 'WANDERER’S JOURNAL';
  const close = document.createElement('button'); close.className = 'ascii-btn'; close.textContent = '×'; close.onclick = () => journalModal.style.display = 'none'; head.append(close); journalModal.append(head);
  for (const q of QUESTS) { const row = document.createElement('div'); row.className = 'journal-entry' + (campaign.completed.has(q.id) ? ' done' : ''); row.textContent = (campaign.completed.has(q.id) ? '[✓] ' : '[ ] ') + (ru ? q.ru + ' — ' + q.descRu : q.en + ' — ' + q.descEn) + ' · ' + q.xp + ' XP / ' + q.gold + ' G'; journalModal.append(row); }
  renderContractBoard(journalModal, campaign.contracts, engine, {
    ru, name: point => atlas.name(point, ru),
    onChange(event, result) {
      if (event === 'claimed') { sound.sound('reward'); showToast((ru ? 'КОНТРАКТ ВЫПОЛНЕН: +' : 'CONTRACT COMPLETE: +') + result.xp + ' XP · +' + result.gold + ' G'); refreshPanels(); }
      else showToast(event === 'accepted' ? ru ? 'КОНТРАКТ ПРИНЯТ' : 'CONTRACT ACCEPTED' : ru ? 'КОНТРАКТ ОТМЕНЁН' : 'CONTRACT ABANDONED');
      saveProgress(); renderJournalContents(); updateQuestUI();
    },
    onWaypoint(target) { if (target) { toggleAtlas(); atlas.select(target); } }
  });
}
function toggleJournal() {
  atlas.close();
  if (journalModal.style.display === 'block') { journalModal.style.display = 'none'; return; }
  craftModal.style.display = gearModal.style.display = treeModal.style.display = 'none';
  renderJournalContents();
  journalModal.style.display = 'block';
}
document.querySelectorAll('#menu-lang-seg button').forEach(b => b.addEventListener('click', updateExtraUI));
window.addEventListener('pagehide', () => saveProgress());
document.addEventListener('visibilitychange', () => {
  inputSuspended = document.hidden || !document.hasFocus();
  resetGameplayInput();
  lastTime = performance.now();
  if (document.hidden) saveProgress();
});
setQuality(qualityMode);

resizeAll();
generateRealm(savedGame?.seed || Number(menuSeedInput.value) || 842109, savedGame?.build.archetypeId || selectedArch);
if (savedGame) {
  const data = savedGame; restoreGame(engine, data); campaign = new Campaign(data.campaign); selectedArch = engine.build.archetypeId;
  switchWorld(engine); hasEnteredOnce = true;
}
openStartMenu(); updateExtraUI();


let lastTime = performance.now();
let elapsed = 0;

function loop(now) {
  requestAnimationFrame(loop);
  const modalOpen = gamePanelOpen();
  const inputPolicy = gameplayInputPolicy({ hidden: document.hidden, blurred: inputSuspended, menu: menuOpen, panel: modalOpen, dialogue: dialogueOpen, editing: isTextEntry(document.activeElement), room: !!multiplayer.roomCode });
  if (inputPolicy.blocked && !gameplayWasBlocked) resetGameplayInput();
  gameplayWasBlocked = inputPolicy.blocked;
  if (inputPolicy.background && inputPolicy.paused) { lastTime = now; return; }
  const paused = inputPolicy.paused;
  if (paused && now - lastMenuFrame < (menuOpen ? 200 : 33)) { lastTime = now; return; }
  lastMenuFrame = now;
  const cpuStart = performance.now();
  const frameInterval = now - lastTime;
  const dt = paused ? 0 : Math.max(0, Math.min(frameInterval / 1000, 0.05));
  lastTime = now;
  elapsed += dt;

  const { forward, right, sprint } = inputState.movement({ blocked: inputPolicy.blocked, touchX: touchMoveX, touchY: touchMoveY, touchSprint });

  const res = paused ? { xpGained: 0, messages: [] } : engine.update(dt, elapsed, { forward, right, sprint });
  if (res.xpGained > 0 && engine.grantXp(res.xpGained)) {
    showToast(`LEVEL UP! LV.${engine.build.level} (+1 PASSIVE POINT [P])`);
    refreshPanels();
  }
  for (const m of res.messages) pushLog(m);

  if (engine.hp <= 0) {
    const lost = engine.handlePlayerDeath();
    pushLog(`Fell in battle! Revived at Campfire (${lost > 0 ? `dropped ${lost}g Soul Echo` : '65% HP'}).`);
    showToast('FALLEN — REVIVED AT CAMPFIRE CHECKPOINT');
  }

  cam.zoom = lerp(cam.zoom, cam.targetZoom, Math.min(1, dt * 10));
  const shakeX = engine.shakeIntensity > 0 ? Math.sin(elapsed * 48) * engine.shakeIntensity : 0;
  const shakeY = engine.shakeIntensity > 0 ? Math.cos(elapsed * 54) * engine.shakeIntensity * 0.8 : 0;
  const targetCamY = engine.y - 34 - ((engine.z || 0) * LIFT_Z) / WORLD_TILT_Y;
  cam.x = lerp(cam.x, engine.x + (engine.vx || 0) * 0.12, Math.min(1, dt * 6.5)) + shakeX;
  cam.y = lerp(cam.y, targetCamY + (engine.vy || 0) * 0.12, Math.min(1, dt * 6.5)) + shakeY;

  const autoBoost = autoZoom && cam.zoom > 1.38 ? lerp(1.0, 1.3, clamp((cam.zoom - 1.38) / (3.0 - 1.38), 0, 1)) : 1.0;
  const zoomOutScale = cam.zoom < 1.0 ? lerp(1.22, 1.0, clamp((cam.zoom - 0.52) / 0.48, 0, 1)) : 1.0;
  cam.glyphScale = clamp((baseSize / 4.0) * autoBoost * zoomOutScale, 0.72, 1.35);

  // Sync multiplayer peers at ~18Hz
  if (engine) {
    engine.remotePlayers = multiplayer.tick(now, {
      x: engine.x,
      y: engine.y,
      z: engine.z || 0,
      yaw: engine.yaw || 0,
      facing: engine.facing || 'right',
      mounted: engine.isMounted,
      heroAnimation: engine.heroAnimator.state(),
      moving: engine.isMoving,
      slash: engine.slashTimer > 0 ? 1 - engine.slashTimer / engine.slashDuration : 0,
      swordFx: engine.build.computed.swordFx,
      armorId: engine.build.armorMaterialId,
      armorHex: engine.build.computed.armorMaterial?.hex || '#74c0fc',
      lv: engine.build.level,
      hp: engine.hp,
      scene: engine.sceneId || 'surface',
      stats: Object.fromEntries(['minDmg', 'maxDmg', 'critChance', 'critMult', 'executePct', 'stunBonus', 'bleedChance'].map(key => [key, engine.build.computed[key] || 0]))
    });
  }

  sound.update(engine, elapsed, paused);
  if (!paused) {
    dungeon.update(dt, campaign, (event, wave) => { sound.sound('reward'); showToast(event === 'complete' ? currentLang === 'ru' ? 'АРХИВ ОСВОБОЖДЁН · РЕЛИКВИЯ В РЮКЗАКЕ' : 'ARCHIVE CLEARED · RELIC IN BACKPACK' : (currentLang === 'ru' ? 'ВОЛНА ' : 'WAVE ') + wave + ' / 3'); });
    campaign.update(engine, q => { sound.sound('reward'); showToast((currentLang === 'ru' ? 'ЗАДАНИЕ ВЫПОЛНЕНО: ' + q.ru : 'QUEST COMPLETE: ' + q.en) + ' +' + q.xp + ' XP'); refreshPanels(); saveProgress(); });
  }
  if (now - lastSaveTime >= 15000 && savingEnabled && !paused) { saveProgress(); lastSaveTime = now; }
  coop.tick(now);
  if (engine.coopGuest && dungeon.active) { dungeon.wave = engine.dungeonWave || 1; dungeon.completed = !!engine.dungeonCompleted; }
  // Pure ASCII scene and portal
  engine.render(ascii, cam, elapsed);
  dungeon.render(ascii, cam, elapsed, engine);
  ascii.render();

  if (craftModal.style.display === 'block') {
    if (!craftDragging) craftYaw += Math.min(frameInterval / 1000, 0.05) * 0.45;
    renderCraftPreviewScene(craftRenderer, 460, 300, craftYaw, craftZoom, engine.build, elapsed);
    craftRenderer.render();
  }

  if (hudVisible && now - lastHudFrame >= 100) {
    lastHudFrame = now;
    const b = engine.build;
    const c = b.computed;
    const archName = ARCHETYPES[b.archetypeId].name.toUpperCase();
    const mTag = engine.inWater ? 'WADING' : engine.isMounted ? 'MOUNTED' : 'FOOT';
    const cbtTag = engine.combatTimer > 0 ? 'COMBAT' : 'REST';
    const shStr = engine.guardShield > 0 ? ` +${Math.round(engine.guardShield)} ${I18N[currentLang].guardName}` : '';
    const wndStr = engine.playerBleedTimer > 0 ? ' [BLEED!]' : engine.hp / c.maxHp < 0.3 ? ' [CRIT HP!]' : '';
    hudTitleEl.textContent = `LV.${b.level} ${archName} · ${mTag}/${cbtTag}`;
    hudHpEl.textContent = `HP      ${makeBar(engine.hp, c.maxHp)} ${String(Math.round(engine.hp)).padStart(3)}/${c.maxHp}${shStr}${wndStr}`;
    hudStaminaEl.textContent = `STAMINA ${makeBar(engine.stamina, c.maxStamina)} ${String(Math.round(engine.stamina)).padStart(3)}/${c.maxStamina}`;
    hudXpEl.textContent = `XP      ${makeBar(b.xp, b.xpToNext)} ${String(b.xp).padStart(3)}/${b.xpToNext}`;
    hudCombatEl.textContent = `DPS:${c.dps} CRIT:${c.critChance}% ARM:${c.armor} BLK:${c.blockChance}% FLK:${engine.flasks}/${c.maxFlasks || 3}`;

    const tgt = engine.getLockedTarget();
    const tgtStr = tgt ? `${tgt.name.slice(0, 14)}(${Math.round(tgt.hp)}/${tgt.maxHp})` : 'NONE';
    hudModeEl.textContent = `COMBAT:[${engine.combatMode.toUpperCase()}] | TGT:${tgtStr}`;
    hudLocEl.textContent = `ZONE: ${worldMap.getBiomeName(engine.x, engine.y)}`;
    const totalLore = engine.loreTomes.length + engine.enemies.filter((e) => e.isBoss && e.dialogue).length;
    hudMetaEl.textContent = `+-- LORE:${engine.loreDiscovered}/${totalLore}  GOLD:${b.gold}  PASSIVES:${b.passivePoints} --+`;
    bottomMetaEl.textContent = `LV ${b.level} - ${b.xp} / ${b.xpToNext} XP | HP: ${Math.round(engine.hp)}/${c.maxHp} | FLASKS: ${engine.flasks}/${c.maxFlasks || 3} | METAL: ${c.armorMaterial.name}`;
    const flaskEl = document.getElementById('flask-slot-el');
    if (flaskEl) {
      const flkPrefix = currentLang === 'ru' ? 'Q Фляга' : 'Q Flask';
      flaskEl.textContent = `${flkPrefix} ${engine.flasks}/${c.maxFlasks || 3}`;
      flaskEl.classList.toggle('cd', engine.flaskCooldown > 0 || engine.flasks <= 0);
    }

    // Top-Center Boss Healthbar (Dusk Widow / Warden / Cinderbone Lich / Colossus Gorrath / Vaelgorath!)
    const activeBoss =
      (tgt && tgt.isBoss ? tgt : null) ||
      engine.enemies.find((e) => e.alive && e.isBoss && Math.hypot(e.x - engine.x, e.y - engine.y) < 320);
    if (activeBoss) {
      bossBarWrap.style.display = 'block';
      const phaseLabel = currentLang === 'ru' ? 'ФАЗА' : 'PHASE';
      bossNameEl.textContent = `${activeBoss.name} • Lv ${activeBoss.lv} · ${phaseLabel} ${activeBoss.bossPhase || 1}/3`;
      bossFillEl.style.width = `${clamp((activeBoss.hp / activeBoss.maxHp) * 100, 0, 100)}%`;
    } else {
      bossBarWrap.style.display = 'none';
    }

    document.querySelector('[data-skill="2"]').classList.toggle('cd', engine.bashCooldown > 0);
    document.querySelector('[data-skill="3"]').classList.toggle('cd', engine.rendCooldown > 0);
    document.querySelector('[data-skill="4"]').classList.toggle('cd', engine.bloodCooldown > 0);
    document.querySelector('[data-skill="dash"]').classList.toggle('cd', engine.dashCooldown > 0);

    const tbParry = document.querySelector('#touch-actions [data-tact="parry"]');
    const tbRend  = document.querySelector('#touch-actions [data-tact="rend"]');
    const tbBlood = document.querySelector('#touch-actions [data-tact="blood"]');
    const tbDash  = document.querySelector('#touch-actions [data-tact="dash"]');
    const tbFlask = document.querySelector('#touch-actions [data-tact="flask"]');
    if (tbParry) tbParry.classList.toggle('cd', engine.bashCooldown > 0);
    if (tbRend)  tbRend.classList.toggle('cd', engine.rendCooldown > 0);
    if (tbBlood) tbBlood.classList.toggle('cd', engine.bloodCooldown > 0);
    if (tbDash)  tbDash.classList.toggle('cd', engine.dashCooldown > 0);
    if (tbFlask) tbFlask.classList.toggle('cd', engine.flaskCooldown > 0 || engine.flasks <= 0);

    if (now - lastMapFrame >= 200) { renderMinimap(); lastMapFrame = now; }
    updateQuestUI();
    performanceLine.textContent = Math.round(1000 / perf.frameMs) + ' FPS · ' + (qualityMode === 'auto' ? 'AUTO / ' : '') + engine.quality.toUpperCase() + ' · ' + (ascii.normalCount + ascii.glowCount + (ascii.terrainCount || 0)).toLocaleString() + (currentLang === 'ru' ? ' симв.' : ' glyphs');

    const near = !dialogueOpen ? (dungeon.nearby(engine, currentLang === 'ru') || engine.getNearbyInteractable()) : null;
    if (near) {
      interactPromptEl.textContent = near.label;
      interactPromptEl.style.display = 'block';
    } else {
      interactPromptEl.style.display = 'none';
    }
  }

  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) toastBannerEl.style.display = 'none';
  }
  lastCpuMs = performance.now() - cpuStart;
  if (!paused && perf.sample(frameInterval, lastCpuMs, now, qualityMode === 'auto')) setQuality('auto');
}

requestAnimationFrame(loop);
