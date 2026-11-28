import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const root = resolve(process.argv[2]);
const { WorldSketchMap } = await import(pathToFileURL(resolve(root, 'src/world/WorldSketchMap.js')));
const { WorldEngine } = await import(pathToFileURL(resolve(root, 'src/world/WorldEngine.js')));
const map = new WorldSketchMap(842109);
let sceneMap = map;
if (process.argv[4]) {
  const { WorldSketchMap: Geometry } = await import(pathToFileURL(resolve(process.argv[4], 'src/world/WorldSketchMap.js')));
  sceneMap = new Geometry(842109);
  sceneMap.isRenderWater = WorldSketchMap.prototype.isRenderWater;
}
const engine = new WorldEngine(sceneMap);
const { PureAsciiEngine } = await import(pathToFileURL(resolve(root, 'src/engine/PureAsciiEngine.js')));
const renderer = { width: 1280, height: 720, count: 0, gl: { deleteBuffer() {}, deleteVertexArray() {} }, beginFrame() { this.count = 0; }, drawGlyph() { this.count++; }, drawText() {}, drawOccluder() {} };
if (PureAsciiEngine.prototype.setTerrain) renderer.setTerrain = PureAsciiEngine.prototype.setTerrain;
const cam = { x: engine.x, y: engine.y - 34, vw: 1280, vh: 720, zoom: 1.38, glyphScale: 1 };
engine.quality = process.argv[3] || 'high';
const coldStart = performance.now(); engine.render(renderer, cam, 0);
const coldMs = performance.now() - coldStart;
for (let i = 0; i < 60; i++) engine.render(renderer, cam, i / 60);
const times = [];
for (let i = 0; i < 120; i++) {
  engine.update(1 / 60, i / 60, { forward: 0, right: 0, sprint: false });
  const t = performance.now();
  engine.render(renderer, cam, i / 60);
  times.push(performance.now() - t);
}
times.sort((a, b) => a - b);
console.log(JSON.stringify({ note: 'CPU scene preparation only; GPU drawing and postprocessing excluded', root, quality: engine.quality, geometry: process.argv[4] || root, coldMs, medianMs: times[60], p95Ms: times[114], glyphCalls: renderer.count, terrainInstances: renderer.terrainCount || 0, trees: engine.trees.length, enemies: engine.enemies.length }, null, 2));
