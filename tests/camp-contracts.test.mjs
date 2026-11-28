import test from 'node:test';
import assert from 'node:assert/strict';
import { CampContracts, campBoard } from '../src/rpg/CampContracts.js';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { Campaign } from '../src/rpg/Campaign.js';
import { captureGame, restoreGame } from '../src/rpg/SaveGame.js';

function setup(seed = 842109) {
  const engine = new WorldEngine(new WorldSketchMap(seed));
  Object.assign(engine, engine.campfires[0]);
  const book = new CampContracts();
  return { engine, book };
}
const choose = (book, engine, type) => { const offer = book.offers(engine).find(o => o.type === type); assert.ok(offer, type + ' offer missing'); assert.ok(book.accept(engine, offer.id)); return offer; };

test('camp offers are deterministic per seed and cycle and include safe exploration targets', () => {
  for (const seed of [1, 42, 842109]) {
    const { engine, book } = setup(seed), second = setup(seed);
    assert.deepEqual(book.offers(engine), second.book.offers(second.engine));
    assert.ok(campBoard(engine));
    const offers = book.offers(engine); assert.ok(offers.some(o => o.type === 'hunt')); assert.ok(offers.some(o => o.type === 'survey'));
    for (const id of offers.find(o => o.type === 'survey').targetIds) {
      const point = engine.worldMap.landmarks.find(p => p.id === id);
      assert.ok(point); assert.ok(!engine.enemies.some(e => e.isBoss && Math.hypot(e.homeX - point.x, e.homeY - point.y) < 290));
    }
  }
});

test('contracts can only be accepted from a real nearby board and one at a time', () => {
  const { engine, book } = setup(), id = book.offers(engine)[0].id;
  engine.x += 800;
  assert.equal(book.accept(engine, id), false); assert.equal(book.accept(engine, '__proto__'), false);
  Object.assign(engine, engine.campfires[0]); assert.ok(book.accept(engine, id));
  assert.equal(book.accept(engine, id), false); assert.deepEqual(book.offers(engine), []);
});

test('hunt progress starts at acceptance, remains monotonic and waits for manual turn-in', () => {
  const { engine, book } = setup(); engine.kills = 9;
  const contract = choose(book, engine, 'hunt'); book.advance(engine); assert.equal(book.active.progress, 0);
  const gold = engine.build.gold, xp = engine.build.xp;
  engine.kills += contract.goal; book.advance(engine);
  assert.ok(book.ready()); assert.equal(engine.build.gold, gold); assert.equal(engine.build.xp, xp);
  engine.kills = 0; book.advance(engine); assert.equal(book.active.progress, contract.goal);
});

test('unassisted patrol kills do not complete a personal hunt but real credited kills do', () => {
  const { engine, book } = setup(); choose(book, engine, 'hunt');
  const target = engine.enemies.find(e => !e.isBoss);
  target.hp = 0; engine._defeatEnemy(target, { npc: true }); book.advance(engine);
  assert.equal(book.active.progress, 0);
  target.alive = true; target.hp = 0; engine._defeatEnemy(target); book.advance(engine);
  assert.equal(book.active.progress, 1);
});

test('only the issuing camp pays once and a completed board rotates to a fresh contract ID', () => {
  const { engine, book } = setup(), contract = choose(book, engine, 'hunt');
  engine.kills += contract.goal; book.advance(engine);
  Object.assign(engine, engine.campfires[1]); assert.equal(book.claim(engine), null);
  Object.assign(engine, engine.campfires[0]); const gold = engine.build.gold;
  const result = book.claim(engine); assert.ok(result); assert.equal(engine.build.gold, gold + result.gold);
  assert.equal(book.completed, 1); assert.equal(book.active, null); assert.equal(book.claim(engine), null);
  assert.notEqual(book.offers(engine).find(o => o.type === 'hunt').id, contract.id);
});

test('survey requires visiting every chosen landmark on the surface and provides the next waypoint', () => {
  const { engine, book } = setup(), contract = choose(book, engine, 'survey');
  for (const [i, id] of contract.targetIds.entries()) {
    const point = engine.worldMap.landmarks.find(p => p.id === id); Object.assign(engine, { x: point.x, y: point.y });
    engine.sceneId = 'archive'; book.advance(engine); assert.equal(book.active.progress, i);
    engine.sceneId = 'surface'; book.advance(engine); book.advance(engine);
    assert.equal(book.active.progress, i + 1);
    if (i < contract.targetIds.length - 1) assert.notEqual(book.target(engine).id, id);
  }
  assert.ok(book.ready()); assert.equal(book.target(engine).id, contract.boardKey);
});

test('guardian contracts require their named boss and give one deterministic runic item', () => {
  const { engine, book } = setup(), contract = choose(book, engine, 'guardian');
  engine.defeatedBosses.add('another_boss'); book.advance(engine); assert.equal(book.active.progress, 0);
  engine.defeatedBosses.add(contract.bossId); book.advance(engine); assert.ok(book.ready());
  const before = engine.build.backpack.length, result = book.claim(engine);
  assert.equal(result.item.rarity, 'runic'); assert.equal(engine.build.backpack.length, before + 1);
  assert.equal(book.claim(engine), null);
});

test('old and malformed campaign data remain usable and active contracts survive save restoration', () => {
  for (const data of [null, [], 'bad', { active: null }, { active: { type: 'bad' } }, { cycles: { '__proto__': 12, bad: Infinity }, active: [] }]) {
    assert.equal(new CampContracts(data).active, null);
    assert.doesNotThrow(() => new Campaign(data));
  }
  const { engine } = setup(), campaign = new Campaign();
  const contract = choose(campaign.contracts, engine, 'hunt'); engine.kills = 2; campaign.contracts.advance(engine);
  const save = JSON.parse(JSON.stringify(captureGame(engine, campaign.serialize())));
  const restored = setup().engine; assert.ok(restoreGame(restored, save));
  const copy = new Campaign(save.campaign).contracts;
  assert.equal(copy.active.id, contract.id); assert.equal(copy.active.progress, 2);
  restored.kills = contract.goal; copy.advance(restored); assert.ok(copy.ready());
});

test('abandoning gives no reward, archive and foreign realms cannot issue or redeem surface contracts', () => {
  const { engine, book } = setup(), offer = choose(book, engine, 'hunt'); const gold = engine.build.gold;
  assert.ok(book.abandon()); assert.equal(engine.build.gold, gold); assert.equal(book.completed, 0);
  assert.ok(book.accept(engine, offer.id)); engine.kills += offer.goal;
  engine.worldMap.isDungeon = true; engine.sceneId = 'archive'; book.advance(engine);
  assert.ok(book.ready()); assert.equal(campBoard(engine), null); assert.equal(book.target(engine), null); assert.equal(book.claim(engine), null);
  engine.worldMap.isDungeon = false; engine.sceneId = 'surface'; engine.worldMap.seed++;
  assert.equal(book.claim(engine), null);
});
