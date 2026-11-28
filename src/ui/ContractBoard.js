import { campBoard } from '../rpg/CampContracts.js';

export function contractTitle(contract, ru) {
  return ({ hunt: ru ? 'Тени у тракта' : 'Shadows on the Trail', survey: ru ? 'Дальняя разведка' : 'Frontier Survey', guardian: ru ? 'Вызов хранителю' : 'Challenge a Guardian' })[contract.type];
}

export function contractDescription(contract, engine, ru, name = point => point.nameRu || point.name) {
  if (contract.type === 'hunt') return ru ? 'Победи ' + contract.goal + ' существ после принятия контракта.' : 'Defeat ' + contract.goal + ' creatures after accepting this contract.';
  if (contract.type === 'guardian') {
    const boss = engine.enemies.find(e => e.id === contract.bossId);
    return (ru ? 'Победи хранителя: ' : 'Defeat the guardian: ') + (boss?.name || contract.bossId) + (ru ? '. Подготовься к тяжёлому бою.' : '. Prepare for a difficult fight.');
  }
  const places = contract.targetIds.map(id => engine.worldMap.landmarks.find(p => p.id === id)).filter(Boolean).map(name);
  return (ru ? 'Посети отмеченные места: ' : 'Visit the marked places: ') + places.join(' → ');
}

export function renderContractBoard(parent, book, engine, { ru, name, onChange, onWaypoint }) {
  const board = document.createElement('section'); board.className = 'contract-board'; board.id = 'contract-board';
  const el = (tag, text, className) => { const node = document.createElement(tag); node.textContent = text; if (className) node.className = className; return node; };
  board.append(el('h3', ru ? 'КОНТРАКТЫ ЛАГЕРЕЙ' : 'CAMP CONTRACTS'));
  board.append(el('p', (ru ? 'Выполнено: ' : 'Completed: ') + book.completed + ' · ' + (ru ? 'Один активный контракт. Награду забирай у того же костра.' : 'One active contract. Collect the reward at the issuing camp.'), 'contract-note'));
  const action = (label, handler, id) => { const btn = el('button', label, 'ascii-btn'); btn.type = 'button'; btn.id = id; btn.onclick = handler; return btn; };
  const active = book.active;
  if (active) {
    const card = el('article', '', 'contract-card active'); card.dataset.contractId = active.id;
    card.append(el('strong', contractTitle(active, ru)));
    card.append(el('p', contractDescription(active, engine, ru, name)));
    card.append(el('div', (book.ready() ? ru ? '✓ Выполнено — вернись к выдавшему контракт костру' : '✓ Complete — return to the issuing camp' : (ru ? 'Прогресс: ' : 'Progress: ') + active.progress + ' / ' + active.goal), 'contract-status'));
    const payout = book.reward();
    card.append(el('p', (ru ? 'Награда: ' : 'Reward: ') + payout.xp + ' XP · ' + payout.gold + ' G' + (payout.item ? ru ? ' · руническая вещь' : ' · runic equipment' : ''), 'contract-note'));
    const buttons = el('div', '', 'contract-actions'), target = book.target(engine);
    const marker = action(ru ? 'Цель на карте' : 'Show target', () => onWaypoint(target), 'contract-waypoint'); marker.disabled = !target;
    const claim = action(ru ? 'Забрать награду' : 'Claim reward', () => { const result = book.claim(engine); if (result) onChange('claimed', result); }, 'contract-claim'); claim.disabled = !book.canClaim(engine);
    const abandon = action(ru ? 'Отказаться' : 'Abandon', () => { book.abandon(); onChange('abandoned'); }, 'contract-abandon');
    buttons.append(marker, claim, abandon); card.append(buttons); board.append(card);
  } else {
    const issuer = campBoard(engine);
    if (!issuer) board.append(el('p', ru ? 'Подойди к костру, чтобы выбрать контракт. Журнал открывается клавишей J.' : 'Approach a campfire to choose a contract. Open this journal with J.', 'contract-note'));
    else {
      board.append(el('p', (ru ? 'Доска: ' + issuer.nameRu : 'Board: ' + issuer.name), 'contract-status'));
      for (const offer of book.offers(engine)) {
        const card = el('article', '', 'contract-card contract-offer');
        card.append(el('strong', contractTitle(offer, ru)), el('p', contractDescription(offer, engine, ru, name)));
        const payout = book.reward(offer);
        card.append(el('div', payout.xp + ' XP · ' + payout.gold + ' G' + (payout.item ? ru ? ' · руническая вещь' : ' · runic equipment' : ''), 'contract-note'));
        const accept = action(ru ? 'Принять контракт' : 'Accept contract', () => { if (book.accept(engine, offer.id)) onChange('accepted', book.active); }, 'contract-accept-' + offer.type);
        const buttons = el('div', '', 'contract-actions'); buttons.append(accept); card.append(buttons); board.append(card);
      }
    }
  }
  parent.append(board);
}
