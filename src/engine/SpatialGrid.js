// Render-only broad phase. Every overlapping cell stores the original caster.
export class SpatialGrid {
  constructor(size = 96) { this.size = size; this.cells = new Map(); }
  insert(item, rx = item.rx ?? item.r, ry = item.ry ?? item.r) {
    const s = this.size;
    for (let y = Math.floor((item.y - ry) / s); y <= Math.floor((item.y + ry) / s); y++) {
      for (let x = Math.floor((item.x - rx) / s); x <= Math.floor((item.x + rx) / s); x++) {
        const key = x + y * 1024;
        let cell = this.cells.get(key);
        if (!cell) this.cells.set(key, cell = []);
        cell.push(item);
      }
    }
  }
  at(x, y) { return this.cells.get(Math.floor(x / this.size) + Math.floor(y / this.size) * 1024) || EMPTY; }
}
const EMPTY = Object.freeze([]);
