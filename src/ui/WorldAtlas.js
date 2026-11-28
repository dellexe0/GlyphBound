import { WORLD_SIZE } from '../world/WorldSketchMap.js';

const RU_NAMES = { sanctuary: 'Лунная обитель', watchtower: 'Западная дозорная башня', darkwood: 'Роща шепчущих ив', hollow: 'Ущелье Сумеречной вдовы', lagoon: 'Зеркальная лагуна', harbor: 'Гавань бездны', gate: 'Затонувшие врата', bastion: 'Багровые нагорья', crypt: 'Костяной склеп', mesa: 'Базальтовое плато', wyrm: 'Пепельный венец', citadel: 'Бледная цитадель', obelisk: 'Багровые обелиски', elderwood: 'Лунный шпиль' };
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

export function atlasToWorld(u, v, extent, zoom, center) {
  return { x: center.x + (u - .5) * extent / zoom, y: center.y + (v - .5) * extent / zoom };
}

export function worldToAtlas(x, y, extent, zoom, center) {
  return { u: .5 + (x - center.x) * zoom / extent, v: .5 + (y - center.y) * zoom / extent };
}

export class WorldAtlas {
  constructor(parent, getState) {
    this.getState = getState;
    this.waypoint = null;
    this.map = null;
    this.zoom = 1;
    this.center = { x: 0, y: 0 };
    this.drag = null;
    this.suppressClick = false;
    this.modal = document.createElement('section');
    this.modal.id = 'atlas-modal';
    this.modal.className = 'modal-panel world-atlas';
    this.modal.setAttribute('role', 'dialog');
    this.modal.setAttribute('aria-modal', 'true');
    this.modal.setAttribute('aria-label', 'World atlas');
    this.modal.setAttribute('aria-labelledby', 'atlas-title');
    this.modal.innerHTML = '<div class="atlas-header"><div><div class="progress-kicker" id="atlas-kicker"></div><h2 id="atlas-title"></h2></div><button class="ascii-btn" id="atlas-close" type="button">×</button></div><div class="atlas-layout"><canvas id="atlas-canvas" width="760" height="760"></canvas><div class="atlas-sidebar"><p id="atlas-help"></p><div id="atlas-places"></div><button class="ascii-btn" id="atlas-clear" type="button"></button></div></div><div id="atlas-legend"></div>';
    parent.append(this.modal);
    this.canvas = this.modal.querySelector('canvas');
    this.canvas.style.touchAction = 'none';
    this.ctx = this.canvas.getContext('2d');
    this.base = document.createElement('canvas');
    this.base.width = this.base.height = 384;
    this.controls = document.createElement('div');
    this.controls.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:12px;';
    this.controls.innerHTML = '<button class="ascii-btn" data-atlas="out" type="button" style="flex:0 0 34px">−</button><span id="atlas-scale" style="min-width:40px;text-align:center;color:#dfcd9e;font-size:11px"></span><button class="ascii-btn" data-atlas="in" type="button" style="flex:0 0 34px">+</button><button class="ascii-btn" data-atlas="fit" type="button" style="flex:0 0 auto"></button><button class="ascii-btn" data-atlas="hero" type="button" style="flex:0 0 auto"></button>';
    this.modal.querySelector('.atlas-layout').before(this.controls);
    const places = this.modal.querySelector('#atlas-places');
    places.style.maxHeight = 'min(57vh, 580px)'; places.style.overflowY = 'auto';
    this.controls.querySelector('[data-atlas="out"]').onclick = () => this.setZoom(this.zoom / 1.4);
    this.controls.querySelector('[data-atlas="in"]').onclick = () => this.setZoom(this.zoom * 1.4);
    this.controls.querySelector('[data-atlas="fit"]').onclick = () => { this.center = { x: 0, y: 0 }; this.zoom = 1; this.update(); };
    this.controls.querySelector('[data-atlas="hero"]').onclick = () => { const e = this.getState().engine; this.zoom = 2.4; this.center = { x: e.x, y: e.y }; this.clampCenter(); this.update(); };
    this.nav = document.createElement('div');
    this.nav.className = 'waypoint-nav';
    parent.append(this.nav);
    this.modal.querySelector('#atlas-close').onclick = () => this.close();
    this.modal.querySelector('#atlas-clear').onclick = () => { this.waypoint = null; this.update(); };
    this.canvas.onclick = event => {
      if (this.suppressClick) { this.suppressClick = false; return; }
      const engine = this.getState().engine;
      if (engine.worldMap.isDungeon) return;
      const rect = this.canvas.getBoundingClientRect();
      const { x, y } = atlasToWorld((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, this.extent, this.zoom, this.center);
      let closest = null, distance = 290 / Math.sqrt(this.zoom);
      for (const p of engine.worldMap.landmarks || []) {
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < distance) { closest = p; distance = d; }
      }
      if (closest) this.select(closest);
    };
    this.canvas.addEventListener('wheel', event => {
      event.preventDefault();
      const r = this.canvas.getBoundingClientRect();
      this.setZoom(this.zoom * Math.exp(-event.deltaY * .0015), { u: (event.clientX - r.left) / r.width, v: (event.clientY - r.top) / r.height });
    }, { passive: false });
    this.canvas.onpointerdown = event => {
      if (event.button !== 0) return;
      this.drag = { x: event.clientX, y: event.clientY, center: { ...this.center }, moved: false };
      this.canvas.setPointerCapture?.(event.pointerId);
    };
    this.canvas.onpointermove = event => {
      if (!this.drag) return;
      const r = this.canvas.getBoundingClientRect(), dx = event.clientX - this.drag.x, dy = event.clientY - this.drag.y;
      this.drag.moved ||= Math.hypot(dx, dy) > 5;
      if (!this.drag.moved) return;
      this.center = { x: this.drag.center.x - dx / r.width * this.extent / this.zoom, y: this.drag.center.y - dy / r.height * this.extent / this.zoom };
      this.clampCenter(); this.update();
    };
    this.canvas.onpointerup = () => { this.suppressClick = !!this.drag?.moved; this.drag = null; };
    this.canvas.onpointercancel = () => { this.drag = null; };
  }
  get extent() { return this.getState().engine?.worldMap.isDungeon ? 600 : WORLD_SIZE; }
  clampCenter() {
    const limit = Math.max(0, this.extent * .5 - this.extent / this.zoom * .5);
    this.center.x = clamp(this.center.x, -limit, limit);
    this.center.y = clamp(this.center.y, -limit, limit);
  }
  setZoom(value, anchor = { u: .5, v: .5 }) {
    const before = atlasToWorld(anchor.u, anchor.v, this.extent, this.zoom, this.center);
    this.zoom = clamp(value, 1, 4);
    this.center = { x: before.x - (anchor.u - .5) * this.extent / this.zoom, y: before.y - (anchor.v - .5) * this.extent / this.zoom };
    this.clampCenter(); this.update();
  }
  get isOpen() { return this.modal.style.display === 'block'; }
  close() { this.modal.style.display = 'none'; }
  toggle() {
    if (this.isOpen) { this.close(); return; }
    this.modal.style.display = 'block';
    this.update();
  }
  select(place) {
    this.waypoint = place;
    this.update();
  }
  name(place, ru) {
    return ru ? (place.nameRu || RU_NAMES[place.id] || place.name) : place.name;
  }
  update() {
    const { engine, ru } = this.getState();
    if (!engine) return;
    const map = engine.worldMap;
    if (map !== this.map) {
      this.map = map;
      this.waypoint = null;
      this.zoom = 1; this.center = { x: 0, y: 0 };
      map.renderMinimap(this.base.getContext('2d'), this.base.width, this.base.height);
    }
    if (this.waypoint && !map.isDungeon) {
      const dx = this.waypoint.x - engine.x, dy = this.waypoint.y - engine.y;
      const distance = Math.round(Math.hypot(dx, dy));
      const directions = ru ? ['В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ', 'С', 'СВ'] : ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
      const dir = directions[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
      this.nav.textContent = distance < 65 ? '◇ ' + this.name(this.waypoint, ru) + (ru ? ' · Вы на месте' : ' · Arrived') : '◇ ' + this.name(this.waypoint, ru) + ' · ' + dir + ' · ' + distance + (ru ? ' шагов' : ' paces');
      this.nav.style.display = 'block';
    } else this.nav.style.display = 'none';
    if (!this.isOpen) return;
    this.modal.querySelector('#atlas-kicker').textContent = (ru ? 'КАРТОГРАФИЯ · МИР ' : 'CARTOGRAPHY · REALM ') + map.seed + ' · ' + this.extent + ' × ' + this.extent;
    this.modal.querySelector('#atlas-title').textContent = ru ? 'Расколотый полумесяц' : 'The Shattered Crescent';
    this.modal.querySelector('#atlas-close').setAttribute('aria-label', ru ? 'Закрыть карту' : 'Close map');
    this.modal.querySelector('#atlas-help').textContent = map.isDungeon ? (ru ? 'Архив: разлом для возвращения находится на юге.' : 'Archive: the return rift lies to the south.') : (ru ? 'Выберите место: метка покажет направление. Колесо — масштаб, перетаскивание — обзор. Золотые линии — дороги.' : 'Choose a destination to track its bearing. Scroll to zoom, drag to explore. Gold lines mark roads.');
    this.controls.querySelector('[data-atlas="fit"]').textContent = ru ? 'Весь мир' : 'Fit world';
    this.controls.querySelector('[data-atlas="hero"]').textContent = ru ? '◎ Герой' : '◎ Hero';
    this.controls.querySelector('#atlas-scale').textContent = this.zoom.toFixed(1) + '×';
    this.modal.querySelector('#atlas-clear').textContent = ru ? 'Убрать метку' : 'Clear waypoint';
    this.modal.querySelector('#atlas-legend').textContent = ru ? '◆ Убежище   ◇ Место силы   ● Костёр   × Хранитель   ▲ Вы   ·   B / Esc — закрыть' : '◆ Sanctuary   ◇ Landmark   ● Campfire   × Guardian   ▲ You   ·   B / Esc to close';
    const places = this.modal.querySelector('#atlas-places');
    const signature = [map.seed, map.isDungeon, ru, this.waypoint?.id].join(':');
    if (places.dataset.state !== signature) {
      places.dataset.state = signature;
      places.replaceChildren();
      for (const [i, p] of (map.landmarks || []).entries()) {
        const b = document.createElement('button'); b.type = 'button';
        b.className = 'atlas-place' + (this.waypoint?.id === p.id ? ' active' : '');
        b.textContent = String(i + 1).padStart(2, '0') + '  ' + this.name(p, ru);
        b.onclick = () => this.select(p); places.append(b);
      }
    }
    const c = this.ctx, w = this.canvas.width, extent = this.extent;
    const sx = x => worldToAtlas(x, this.center.y, extent, this.zoom, this.center).u * w;
    const sy = y => worldToAtlas(this.center.x, y, extent, this.zoom, this.center).v * w;
    c.clearRect(0, 0, w, w); c.imageSmoothingEnabled = true;
    const crop = this.base.width / this.zoom;
    c.drawImage(this.base, (this.center.x / extent + .5) * this.base.width - crop * .5, (this.center.y / extent + .5) * this.base.height - crop * .5, crop, crop, 0, 0, w, w);
    if (!map.isDungeon) {
      c.strokeStyle = '#d4b777bb'; c.lineWidth = 1.2; c.beginPath();
      for (const s of map.roadSegments || []) { c.moveTo(sx(s[0]), sy(s[1])); c.lineTo(sx(s[2]), sy(s[3])); }
      c.stroke();
    }
    c.strokeStyle = '#8fb8b319'; c.lineWidth = 1;
    for (let p = 76; p < w; p += 76) { c.beginPath(); c.moveTo(p, 0); c.lineTo(p, w); c.moveTo(0, p); c.lineTo(w, p); c.stroke(); }
    c.textAlign = 'center'; c.font = '12px monospace'; c.fillStyle = '#cad7cc'; c.fillText(ru ? 'С' : 'N', w / 2, 19);
    for (const [i, p] of (map.landmarks || []).entries()) {
      const x = sx(p.x), y = sy(p.y);
      c.fillStyle = '#081216e8'; c.beginPath(); c.arc(x, y, 10, 0, Math.PI * 2); c.fill();
      c.strokeStyle = this.waypoint?.id === p.id ? '#f9d99b' : '#aac0b28c'; c.stroke();
      c.fillStyle = '#e7d5a5'; c.fillText(String(i + 1), x, y + 4);
    }
    for (const f of engine.campfires) { c.fillStyle = '#f2ae64'; c.beginPath(); c.arc(sx(f.x), sy(f.y), 2.5, 0, Math.PI * 2); c.fill(); }
    for (const e of engine.enemies) if (e.isBoss) { c.fillStyle = engine.defeatedBosses.has(e.id) ? '#819483' : '#e48a86'; c.fillText(engine.defeatedBosses.has(e.id) ? '✓' : '×', sx(e.homeX) + 12, sy(e.homeY) - 8); }
    if (this.waypoint) {
      c.strokeStyle = '#f4d397'; c.setLineDash([4, 7]); c.beginPath();
      c.moveTo(sx(engine.x), sy(engine.y)); c.lineTo(sx(this.waypoint.x), sy(this.waypoint.y)); c.stroke(); c.setLineDash([]);
      c.beginPath(); c.arc(sx(this.waypoint.x), sy(this.waypoint.y), 16, 0, Math.PI * 2); c.stroke();
    }
    c.save(); c.translate(sx(engine.x), sy(engine.y)); c.rotate(engine.yaw + Math.PI * .5);
    c.fillStyle = '#fff4ca'; c.strokeStyle = '#091012'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, -8); c.lineTo(5, 6); c.lineTo(0, 3); c.lineTo(-5, 6); c.closePath(); c.fill(); c.stroke(); c.restore();
  }
}
