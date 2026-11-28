// Painter order is shared by scenery, creatures, riders and the local hero.
export class WorldRenderQueue {
  constructor() { this.items = []; this.labels = []; }
  add(y, emit) { this.items.push({ y, emit, index: this.items.length }); }
  label(...args) { this.labels.push(args); }
  flush(renderer) {
    this.items.sort((a, b) => a.y - b.y || a.index - b.index);
    renderer.drawingWorldObjects = true;
    try { for (const item of this.items) item.emit(); }
    finally { renderer.drawingWorldObjects = false; delete renderer.queueWorldObject; }
    for (const args of this.labels) renderer.drawText(...args);
    this.items.length = this.labels.length = 0;
  }
}
