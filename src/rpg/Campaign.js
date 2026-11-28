import { CampContracts } from './CampContracts.js';

export const QUESTS = [
  { id: 'hearth', ru: 'Угли надежды', en: 'Embers of Hope', descRu: 'Отдохни у костра [E]', descEn: 'Rest at a campfire [E]', goal: 1, xp: 75, gold: 30 },
  { id: 'hunt', ru: 'Тени у дороги', en: 'Shadows on the Road', descRu: 'Победи трёх существ', descEn: 'Defeat three creatures', goal: 3, xp: 160, gold: 65 },
  { id: 'lore', ru: 'Забытые письмена', en: 'Forgotten Script', descRu: 'Прочитай древний том [?]', descEn: 'Read an ancient tome [?]', goal: 1, xp: 100, gold: 40 },
  { id: 'archive', ru: 'Затонувший архив', en: 'The Sunken Archive', descRu: 'Пройди разлом у первого костра', descEn: 'Clear the rift near the first campfire', goal: 1, xp: 300, gold: 150 }
];

export class Campaign {
  constructor(data = {}) {
    data = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    this.completed = new Set(Array.isArray(data.completed) ? data.completed.filter(id => QUESTS.some(q => q.id === id)) : []);
    this.rested = !!data.rested; this.archiveCleared = !!data.archiveCleared;
    this.contracts = new CampContracts(data.contracts);
  }
  serialize() { return { completed: [...this.completed], rested: this.rested, archiveCleared: this.archiveCleared, contracts: this.contracts.serialize() }; }
  progress(q, engine) { return q.id === 'hearth' ? +this.rested : q.id === 'hunt' ? engine.kills + (engine.surfaceKills || 0) : q.id === 'lore' ? engine.loreTomes.filter(t => t.read).length + (engine.surfaceLoreRead || 0) : +this.archiveCleared; }
  update(engine, notify) {
    this.contracts.advance(engine);
    for (const q of QUESTS) {
      if (this.completed.has(q.id)) continue;
      if (this.progress(q, engine) < q.goal) break;
      this.completed.add(q.id); engine.grantXp(q.xp); engine.build.gold += q.gold;
      notify(q);
    }
  }
  current() { return QUESTS.find(q => !this.completed.has(q.id)); }
}
