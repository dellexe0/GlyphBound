// The knight's authored motion library. All positions are model-local: X forward,
// Y right, Z up. Hand Z is relative to the shoulder line; feet are additive to
// the existing planted-foot gait. No clip changes character proportions.
const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const finite = (v, fallback = 0) => Number.isFinite(v) ? v : fallback;
const smooth = t => { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
const angleDelta = (a, b) => ((b - a + Math.PI) % TAU + TAU) % TAU - Math.PI;
const vectors = ['root', 'torso', 'head', 'leftHand', 'rightHand', 'sword', 'leftFoot', 'rightFoot'];
const angles = new Set(['torso', 'head', 'sword']);

function basePose(mounted = false) {
  return { root: [0, 0, 0], torso: [0, 0, 0], head: [0, 0, 0],
    leftHand: [4, -7.2, -8.5], rightHand: [7.0067, 6.5422, -8.2],
    sword: mounted ? [1.2, -.327, 0] : [.8, -.168, 0],
    leftFoot: [0, 0, 0], rightFoot: [0, 0, 0], grip: 0, cape: 0 };
}
function copyPose(p) {
  return { ...Object.fromEntries(vectors.map(k => [k, [...p[k]]])), grip: p.grip, cape: p.cape };
}
function freezePose(p) {
  for (const k of vectors) Object.freeze(p[k]);
  return Object.freeze(p);
}

// Short authoring names keep the key sheets readable. Every key is a complete
// pose, so a wrist or root offset can never leak from a previously played clip.
const names = { r: 'root', t: 'torso', h: 'head', l: 'leftHand', a: 'rightHand',
  s: 'sword', lf: 'leftFoot', rf: 'rightFoot', g: 'grip', c: 'cape' };
const K = (time, values = {}) => ({ time, ...values });
const catalog = {};
function define(id, duration, group, label, frames, options = {}) {
  const mounted = options.mounted === true;
  const complete = frame => {
    const pose = basePose(mounted);
    for (const [key, value] of Object.entries(frame)) {
      if (key === 'time') continue;
      pose[names[key] || key] = Array.isArray(value) ? [...value] : value;
    }
    return Object.freeze({ time: frame.time, ...freezePose(pose) });
  };
  const keys = frames.map(complete);
  if (keys[0].time !== 0 || keys.at(-1).time !== 1) throw new Error(`Unclosed hero clip ${id}`);
  catalog[id] = Object.freeze({ id, duration, group, label, loop: false, mounted,
    priority: 20, ...options, keys: Object.freeze(keys) });
}

// Breathing, guarded breathing, and four different footfall/weight patterns.
define('idle', 3.8, 'locomotion', 'Спокойное дыхание', [K(0),
  K(.28, { t: [0, -.012, 0], h: [.025, -.015, 0], a: [7.1, 6.5, -8.03], c: .13 }),
  K(.57, { r: [0, 0, -.09], t: [.008, .007, 0], l: [4.08, -7.2, -8.58], c: -.06 }),
  K(.8, { h: [-.018, .012, 0], c: -.1 }), K(1)], { loop: true, priority: -10 });
define('combatIdle', 2.4, 'locomotion', 'Боевая стойка с длинным мечом', [
  K(0, { r: [-.35, 0, -.55], t: [-.12, .055, 0], a: [6.9, 2, -3.6], l: [4.9, -.5, -4.5], s: [.08, .56, -.08], g: 1 }),
  K(.35, { r: [-.24, .12, -.42], t: [-.08, .04, .012], h: [.045, 0, 0], a: [7.1, 2.1, -3.35], l: [5.2, -.4, -4.3], s: [.12, .59, -.06], g: 1, c: .13 }),
  K(.7, { r: [-.43, -.1, -.6], t: [-.15, .06, -.012], h: [-.035, .012, 0], a: [6.6, 1.9, -3.8], l: [4.8, -.6, -4.7], s: [.04, .53, -.1], g: 1, c: -.08 }),
  K(1, { r: [-.35, 0, -.55], t: [-.12, .055, 0], a: [6.9, 2, -3.6], l: [4.9, -.5, -4.5], s: [.08, .56, -.08], g: 1 })
], { loop: true, priority: -10 });
define('walk', 1.08, 'locomotion', 'Походный шаг', [K(0),
  K(.18, { r: [.1, -.19, -.23], t: [.055, .018, -.015], a: [7.6, 6.3, -7.6], l: [3.1, -7.2, -8.5], s: [.72, -.12, .03], c: .16 }),
  K(.5, { r: [0, .06, -.05], t: [-.018, .008, .008], a: [6.8, 6.5, -8.3], l: [4.4, -7.2, -8.3], c: -.05 }),
  K(.73, { r: [-.06, .22, -.27], t: [-.06, .022, .017], a: [6.3, 6.8, -8.4], l: [5.4, -7.1, -7.4], s: [.9, -.2, -.025], c: .2 }), K(1)
], { loop: true, priority: -10 });
define('run', .74, 'locomotion', 'Бег с удержанием клинка', [K(0),
  K(.17, { r: [.4, -.23, -.6], t: [.1, .1, -.025], a: [7.4, 4.2, -4.8], l: [1.5, -7.6, -5], s: [.6, .2, .08], c: .63 }),
  K(.42, { r: [.12, -.05, -.1], t: [.025, .07, -.008], a: [6.8, 4.5, -5.8], l: [3.2, -7.3, -6.5], s: [.8, .1, .04], c: .39 }),
  K(.68, { r: [.35, .26, -.66], t: [-.095, .105, .025], a: [5.7, 5.7, -6.1], l: [7, -5.7, -3.8], s: [1, .02, -.08], c: .76 }),
  K(.88, { r: [.1, .04, -.08], t: [-.03, .06, .008], a: [6.6, 5.8, -7.1], l: [5.2, -6.5, -6.3], c: .37 }), K(1)
], { loop: true, priority: -10 });
define('sprint', .57, 'locomotion', 'Стремительный спринт', [K(0),
  K(.13, { r: [.9, -.24, -.75], t: [.12, .17, -.035], h: [0, -.09, 0], a: [6.2, 4.7, -2.9], l: [-1, -7, -4], s: [.55, .34, .1], c: 1.08 }),
  K(.38, { r: [.6, -.06, -.2], t: [.035, .13, -.01], a: [5.3, 5.9, -4.9], l: [3, -7, -5.5], s: [.75, .17, .04], c: .82 }),
  K(.64, { r: [.85, .25, -.82], t: [-.12, .175, .035], h: [0, -.1, 0], a: [3.2, 7.4, -6.5], l: [7.8, -5.2, -1.8], s: [1.1, .07, -.1], c: 1.18 }),
  K(.86, { r: [.42, .05, -.16], t: [-.03, .12, .01], a: [5.1, 7, -7], l: [5.8, -6, -5.5], c: .68 }), K(1)
], { loop: true, priority: -10 });
define('start', .38, 'transition', 'Первый уверенный шаг', [K(0),
  K(.32, { r: [-.5, 0, -.58], t: [-.03, -.045, 0], a: [6, 6.8, -7], l: [5.1, -6.9, -6.5], s: [.9, .06, .02] }),
  K(.7, { r: [1.1, 0, -.3], t: [.05, .13, 0], a: [7.8, 5.4, -6], l: [2.6, -7.2, -7], c: .55 }), K(1)
], { priority: -5 });
define('stop', .48, 'transition', 'Торможение и перенос веса', [K(0),
  K(.26, { r: [1.25, 0, -1.2], t: [.025, -.1, 0], a: [7.9, 5.8, -6.3], l: [5.6, -7, -5.8], s: [.7, .16, 0], c: .72 }),
  K(.6, { r: [-.35, -.16, -.48], t: [-.04, .035, -.02], a: [6.3, 6.8, -7.2], l: [3.4, -7.1, -7.7], c: -.18 }), K(1)
], { priority: -5 });
define('turnLeft', .65, 'transition', 'Поворот с переступанием влево', [K(0),
  K(.24, { r: [-.2, -.48, -.3], t: [-.3, .02, -.035], h: [-.55, -.015, 0], a: [7.1, 5.7, -7.2], lf: [-.8, -.35, .8], s: [.48, -.1, .04] }),
  K(.6, { r: [.12, -.18, -.2], t: [-.2, .015, -.015], h: [-.3, 0, 0], rf: [.7, -.2, .55], c: .35 }), K(1)
], { priority: -5 });
define('turnRight', .65, 'transition', 'Поворот с переступанием вправо', [K(0),
  K(.24, { r: [-.2, .48, -.3], t: [.3, .02, .035], h: [.55, -.015, 0], a: [6.3, 7.3, -7.1], rf: [-.8, .35, .8], s: [1.14, -.1, -.04] }),
  K(.6, { r: [.12, .18, -.2], t: [.2, .015, .015], h: [.3, 0, 0], lf: [.7, .2, .55], c: .35 }), K(1)
], { priority: -5 });

// Ten unhurried vignettes: different joints, intent, holds, and timings.
define('idleLookAround', 3.5, 'ambient', 'Осмотреть горизонт', [K(0),
  K(.2, { t: [-.1, -.012, 0], h: [-.5, -.04, .015] }),
  K(.4, { t: [-.13, -.01, 0], h: [-.62, .01, 0] }),
  K(.72, { t: [.12, 0, .015], h: [.58, -.02, -.02], a: [6.9, 6.8, -8.2] }), K(1)
], { priority: -2 });
define('idleLookLeft', 2.5, 'ambient', 'Прислушаться слева', [K(0),
  K(.28, { h: [-.61, .03, -.05], t: [-.08, 0, -.018], l: [3.5, -7.5, -7.8] }),
  K(.68, { h: [-.67, .01, -.06], t: [-.12, 0, -.018], l: [3.3, -7.6, -7.6] }), K(1)
], { priority: -2 });
define('idleLookRight', 2.6, 'ambient', 'Проверить правый фланг', [K(0),
  K(.25, { h: [.63, -.025, .025], t: [.13, 0, .02], a: [6.7, 7.2, -7.8], s: [1.02, -.12, -.04] }),
  K(.63, { h: [.53, .035, .04], t: [.1, .015, .015], a: [6.5, 7.3, -7.6], s: [1.08, -.15, -.03] }), K(1)
], { priority: -2 });
define('idleLookUp', 3.1, 'ambient', 'Взглянуть на небо', [K(0),
  K(.27, { h: [-.08, -.36, .015], t: [0, -.065, 0], l: [4.7, -7.3, -7.4] }),
  K(.57, { h: [.18, -.4, -.015], t: [.025, -.07, 0], a: [6.7, 6.8, -8.1], c: .12 }),
  K(.8, { h: [.08, -.12, 0], t: [0, -.025, 0] }), K(1)
], { priority: -2 });
define('idleShoulderRoll', 2.7, 'ambient', 'Размять плечи', [K(0),
  K(.22, { r: [0, -.13, -.1], t: [-.08, -.065, -.06], h: [.08, .06, .04], l: [2.8, -8.8, -5.6], a: [6.2, 7.7, -6.3] }),
  K(.49, { t: [.075, .055, .07], h: [-.08, -.04, -.035], l: [4.8, -8.3, -6.2], a: [7.6, 6.7, -6.5], s: [.7, -.04, .1] }),
  K(.75, { t: [0, -.04, 0], l: [3.8, -7.8, -7], a: [6.6, 7.2, -7.2], c: .16 }), K(1)
], { priority: -2 });
define('idleSwordInspect', 4.2, 'ambient', 'Осмотреть кромку меча', [K(0),
  K(.2, { t: [-.1, .02, 0], h: [.19, .15, 0], a: [6, 2.4, -2.5], l: [4, -2, -4.2], s: [.13, .82, -.25], g: .65 }),
  K(.46, { t: [-.05, -.015, 0], h: [.06, -.06, -.06], a: [5.1, 2, -.6], l: [3.8, -.5, -2.5], s: [.18, 1.14, .25], g: .8 }),
  K(.7, { h: [.13, .06, .04], a: [5.7, 2.3, -1.8], l: [4.3, -1.1, -3.6], s: [.08, .66, -.22], g: .7 }), K(1)
], { priority: -2 });
define('idleGripAdjust', 2.3, 'ambient', 'Перехватить рукоять', [K(0),
  K(.23, { h: [.14, .17, 0], a: [6, 2.8, -6], l: [4.2, -.5, -6.4], s: [.38, .2, 0], g: .85 }),
  K(.43, { h: [.13, .16, 0], a: [6.1, 2.6, -5.6], l: [4.5, -.3, -6.2], s: [.3, .27, -.2], g: 1 }),
  K(.61, { a: [6.2, 3.1, -6.1], l: [4.1, -1.1, -6.5], s: [.39, .18, .15], g: .6 }), K(1)
], { priority: -2 });
define('idleCapeSettle', 2.85, 'ambient', 'Поправить плащ', [K(0),
  K(.24, { t: [.09, -.025, -.04], h: [-.25, .05, -.06], l: [-2.2, -5.9, -1.2], a: [6.8, 7, -7.6], c: .32 }),
  K(.5, { t: [.13, .025, .025], h: [-.32, .08, 0], l: [-3.6, -7.4, -3.8], c: .88 }),
  K(.74, { t: [.04, .015, 0], l: [1, -8.5, -6.8], c: -.3 }), K(1)
], { priority: -2 });
define('idleWeightShift', 3.6, 'ambient', 'Сменить опорную ногу', [K(0),
  K(.25, { r: [-.18, -.72, -.5], t: [.04, -.018, .06], h: [-.045, .02, -.055], a: [6.7, 6.9, -7.9], lf: [0, -.12, 0] }),
  K(.6, { r: [.1, .65, -.37], t: [-.035, .02, -.05], h: [.06, 0, .045], l: [4.5, -7.4, -8], rf: [0, .1, 0], c: .2 }), K(1)
], { priority: -2 });
define('idleBreathDeep', 3.9, 'ambient', 'Глубоко вдохнуть и выдохнуть', [K(0),
  K(.28, { t: [0, -.08, 0], h: [0, -.13, 0], l: [3.3, -8.8, -6.8], a: [6.6, 8.1, -6.6], s: [.96, -.1, .07], c: .32 }),
  K(.49, { t: [0, -.07, 0], h: [0, -.12, 0], l: [3.4, -8.7, -6.9], a: [6.6, 8, -6.7], c: .25 }),
  K(.78, { r: [0, 0, -.25], t: [.015, .045, 0], h: [0, .07, 0], l: [4.2, -7.1, -8.6], c: -.12 }), K(1)
], { priority: -2 });

// Each attack has an individual load, cutting plane, contact, and recovery.
// The hands lead the blade; the rib cage transfers weight with restrained torque.
define('attackSlashRight', .62, 'attack', 'Правый диагональный удар', [K(0),
  K(.24, { r: [-.5, -.1, -.65], t: [.42, -.05, .035], h: [-.1, 0, -.02], a: [2.4, 7.8, 3.8], l: [1.5, 1, 2], s: [1.52, .85, .4], g: 1, c: -.2 }),
  K(.48, { r: [1.25, -.3, -.85], t: [-.38, .12, -.07], a: [8.4, 1.6, -1.8], l: [5.9, -.8, -2.4], s: [-.43, -.24, -.42], g: 1, c: .9 }),
  K(.69, { r: [.4, -.22, -.5], t: [-.28, .07, -.03], a: [4.5, .8, -6.5], l: [3, -1.3, -6.8], s: [-.83, -.55, -.24], g: .9, c: .58 }), K(1)
], { priority: 40, hitPhase: .48 });
define('attackSlashLeft', .6, 'attack', 'Обратный диагональный удар', [K(0),
  K(.25, { r: [-.6, .15, -.7], t: [-.43, -.035, -.04], a: [4.5, .5, 3], l: [2.8, -2, 1.8], s: [-1.25, .7, -.5], g: 1, c: -.25 }),
  K(.49, { r: [1.1, .45, -.9], t: [.4, .13, .075], a: [8, 6.2, -1.4], l: [5.7, .7, -2.1], s: [1.4, -.27, .46], g: 1, c: .85 }),
  K(.72, { r: [.2, .2, -.45], t: [.26, .05, .025], a: [3.4, 8.1, -5.8], l: [2, .5, -5.8], s: [1.9, -.49, .25], g: .85, c: .51 }), K(1)
], { priority: 40, hitPhase: .49 });
define('attackOverhead', .86, 'attack', 'Вертикальный удар сверху', [K(0),
  K(.16, { r: [-.65, 0, -.5], t: [0, -.16, 0], h: [0, -.07, 0], a: [1.8, 3.5, 7], l: [1, -1.5, 5.2], s: [.02, 1.5, .06], g: 1, c: -.28 }),
  K(.32, { r: [1.6, 0, -1.5], t: [.025, .17, 0], h: [0, .13, 0], a: [8.3, 2.8, -3.2], l: [6, -.3, -4], s: [0, -.65, .03], g: 1, c: 1.1 }),
  K(.64, { r: [.55, 0, -1], t: [0, .11, 0], a: [4.7, 3.5, -7.6], l: [3.3, -.4, -7.2], s: [.06, -.94, 0], g: .95, c: .65 }), K(1)
], { priority: 40, hitPhase: .32 });
define('attackUppercut', .76, 'attack', 'Восходящий удар', [K(0),
  K(.18, { r: [-.5, -.15, -1.85], t: [.3, .13, -.06], a: [3.8, 7.6, -8.2], l: [2.5, .2, -7.1], s: [1.05, -.89, -.35], g: 1 }),
  K(.37, { r: [1.05, .2, -.12], t: [-.32, -.12, .045], a: [6, 2.5, 4.2], l: [3.6, -.9, 2.4], s: [-.12, 1.22, .28], g: 1, c: .9 }),
  K(.73, { r: [.35, .1, -.3], t: [-.18, -.065, .02], a: [3.5, 4.3, 5.9], l: [2.1, -.4, 4], s: [.16, 1.4, .14], g: .9, c: .4 }), K(1)
], { priority: 40, hitPhase: .37 });
define('attackThrust', .62, 'attack', 'Точный выпад остриём', [K(0),
  K(.23, { r: [-1, .1, -.75], t: [.28, -.045, 0], a: [1.8, 4.2, -.2], l: [.8, -.5, -1.8], s: [.03, .03, .2], g: 1 }),
  K(.46, { r: [2.2, -.1, -1.05], t: [-.16, .15, -.015], a: [9.1, 3.8, -1.3], l: [7.2, -.5, -2.2], s: [-.015, .015, .12], g: 1, c: .86 }),
  K(.65, { r: [.65, 0, -.7], t: [.04, .06, 0], a: [5.8, 3, -1.7], l: [4.2, -.5, -2.9], s: [.04, .11, .08], g: 1, c: .25 }), K(1)
], { priority: 40, hitPhase: .46 });
define('attackPommel', .52, 'attack', 'Короткий удар навершием', [K(0),
  K(.25, { r: [-.4, 0, -.6], t: [.25, -.035, 0], a: [3.4, 2.2, 1.8], l: [2.1, -1.3, .6], s: [2.9, .32, -.3], g: 1 }),
  K(.5, { r: [1.7, -.05, -1], t: [-.2, .12, -.025], a: [5.5, .6, 1.2], l: [5.5, -.7, .1], s: [3.08, .12, -.12], g: 1, c: .64 }),
  K(.7, { r: [.4, 0, -.55], t: [-.08, .04, 0], a: [5.5, 3, -.4], l: [3.3, -.8, -1.8], s: [2.3, .44, .1], g: .9 }), K(1)
], { priority: 40, hitPhase: .5 });
define('attackSpinningCut', 1.05, 'attack', 'Разворотный широкий срез', [K(0),
  K(.12, { r: [-.55, -.7, -.85], t: [-.56, -.035, -.1], h: [-.32, 0, -.035], a: [2, .2, 1.5], l: [1.2, -3.3, -.1], s: [-1.9, .22, -.45], g: 1, c: -.2 }),
  K(.27, { r: [.8, .65, -1.25], t: [.55, .1, .11], h: [.2, .03, .02], a: [5.8, 3.5, -.8], l: [4.4, 1.1, -1.8], s: [1.7, -.05, .48], g: 1, c: 1.35 }),
  K(.48, { r: [1.25, -.3, -.8], t: [-.48, .08, -.08], a: [7.6, 1.6, -3.4], l: [5.3, -1.4, -4.5], s: [-.92, -.28, -.3], g: 1, c: .9 }),
  K(.75, { r: [.2, -.15, -.45], t: [-.18, .035, 0], a: [4.6, 2.2, -6.3], l: [3, -1.2, -6.8], s: [-.38, -.4, -.1], g: .7, c: -.25 }), K(1)
], { priority: 40, hitPhase: .27, hitPhases: Object.freeze([.27, .48]) });
define('attackLowSweep', .91, 'attack', 'Низкий подсекающий срез', [K(0),
  K(.15, { r: [-.55, .2, -2.65], t: [.43, .15, .1], h: [-.14, -.1, -.035], a: [2.6, 8, -7.5], l: [1.8, .4, -6.8], s: [1.5, -.38, .55], g: 1 }),
  K(.31, { r: [1.45, -.65, -3.2], t: [-.42, .17, -.12], h: [.1, -.08, .04], a: [7.2, 1.5, -6.1], l: [4.7, -1, -6.6], s: [-.78, -.25, -.5], g: 1, c: 1.02 }),
  K(.66, { r: [.25, -.2, -1.65], t: [-.2, .11, -.045], a: [4.7, 1.5, -7], l: [3, -1.3, -7], s: [-.55, -.55, -.2], g: .8, c: .38 }), K(1)
], { priority: 40, hitPhase: .31 });
define('attackRiposte', .73, 'attack', 'Отвод клинка и ответный укол', [K(0),
  K(.12, { r: [-.85, 1.1, -.8], t: [.38, -.06, .075], a: [4.2, 6.8, 3.8], l: [3.2, -.1, 1], s: [1.25, .8, .45], g: 1 }),
  K(.25, { r: [-.3, .65, -.7], t: [-.08, .02, .04], a: [4.4, 1.2, .6], l: [2.3, -1.2, -.8], s: [-.3, .08, -.15], g: 1, c: .2 }),
  K(.4, { r: [2, -.7, -.95], t: [-.35, .14, -.07], a: [8.7, 1.3, -.7], l: [6.3, -1, -1.9], s: [-.15, .02, -.05], g: 1, c: .94 }),
  K(.7, { r: [.35, 0, -.5], t: [-.08, .035, 0], a: [5.8, 2.6, -2], l: [3.9, -1, -3.6], s: [.2, .3, 0], g: .8 }), K(1)
], { priority: 40, hitPhase: .4 });
define('attackHeavyCleave', 1.19, 'attack', 'Тяжёлый рубящий удар', [K(0),
  K(.1, { r: [-.9, .12, -1.25], t: [.42, -.16, .065], h: [-.12, -.08, -.025], a: [1, 5, 7.3], l: [.4, -1, 5.3], s: [1.1, 1.4, .4], g: 1, c: -.42 }),
  K(.16, { r: [-.7, .1, -1.1], t: [.4, -.14, .06], a: [1.5, 4.6, 7], l: [.7, -1, 5.1], s: [.95, 1.35, .35], g: 1 }),
  K(.25, { r: [1.9, -.4, -2.5], t: [-.45, .18, -.1], h: [.1, .1, .025], a: [7.1, 1.7, -6], l: [4.7, -1.2, -6.6], s: [-.6, -.9, -.4], g: 1, c: 1.4 }),
  K(.66, { r: [.55, -.25, -1.7], t: [-.2, .12, -.05], a: [4, 2.2, -8], l: [2.5, -1.1, -7.7], s: [-.32, -.75, -.2], g: 1, c: .65 }), K(1)
], { priority: 40, hitPhase: .25 });

define('parryHigh', .62, 'parry', 'Верхний отвод мечом', [K(0),
  K(.25, { r: [-.8, 0, -.9], t: [0, -.1, 0], h: [0, -.1, 0], a: [2.5, 3.4, 6.5], l: [1.3, -1.5, 4.5], s: [1.5, .28, .6], g: 1 }),
  K(.42, { r: [-1.3, .1, -1.4], t: [-.05, -.13, -.035], a: [1.7, 3.8, 5.8], l: [.6, -1.2, 3.8], s: [1.65, .35, .72], g: 1, c: .5 }),
  K(.7, { r: [-.35, 0, -.55], t: [-.1, .02, 0], a: [6, 2.6, -.8], l: [4.2, -.6, -2.3], s: [.25, .75, .1], g: 1 }), K(1)
], { priority: 60, hitPhase: .34, followUp: 'guardRecover' });
define('parryLow', .6, 'parry', 'Нижний отвод мечом', [K(0),
  K(.24, { r: [-.6, .2, -1.8], t: [.15, .13, .04], h: [-.08, .12, -.015], a: [6, .8, -7.6], l: [4, -.8, -7], s: [-.8, -.5, -.6], g: 1 }),
  K(.43, { r: [-1.1, .35, -2.2], t: [.24, .16, .075], a: [5, .5, -7.8], l: [3, -.5, -7.3], s: [-1.1, -.45, -.75], g: 1, c: .4 }),
  K(.72, { r: [-.25, .1, -.7], t: [.06, .04, .02], a: [6.4, 3, -3.6], l: [4.3, -.8, -4.5], s: [-.3, .45, -.2], g: 1 }), K(1)
], { priority: 60, hitPhase: .34, followUp: 'guardRecover' });
define('parryLeft', .58, 'parry', 'Левый отвод мечом', [K(0),
  K(.23, { r: [-.65, -.5, -.85], t: [-.26, .025, -.06], h: [-.24, 0, 0], a: [5.1, .3, .5], l: [2.8, -2.8, -.8], s: [-1.12, .8, -.62], g: 1 }),
  K(.42, { r: [-1.1, -.75, -1.1], t: [-.38, .05, -.09], a: [4.2, .1, .1], l: [2.2, -3, -1.4], s: [-1.4, .86, -.78], g: 1, c: .48 }),
  K(.72, { r: [-.3, -.2, -.5], t: [-.12, .02, -.02], a: [6, 2, -2], l: [4, -1.1, -3.5], s: [-.25, .65, -.2], g: 1 }), K(1)
], { priority: 60, hitPhase: .33, followUp: 'guardRecover' });
define('parryRight', .58, 'parry', 'Правый отвод мечом', [K(0),
  K(.23, { r: [-.65, .5, -.85], t: [.26, .025, .06], h: [.24, 0, 0], a: [4.9, 5.4, .6], l: [2.8, 1, -.9], s: [1.45, .82, .6], g: 1 }),
  K(.42, { r: [-1.1, .75, -1.1], t: [.38, .05, .09], a: [4, 5, .1], l: [2, 1.6, -1.3], s: [1.72, .88, .77], g: 1, c: .48 }),
  K(.72, { r: [-.3, .2, -.5], t: [.12, .02, .02], a: [6, 4.2, -2], l: [4, -.1, -3.5], s: [.55, .65, .2], g: 1 }), K(1)
], { priority: 60, hitPhase: .33, followUp: 'guardRecover' });
define('guardRecover', .52, 'guard', 'Собрать защитную стойку', [K(0),
  K(.3, { r: [-.35, 0, -.7], t: [-.13, .045, 0], h: [.02, -.025, 0], a: [6.3, 2.2, -2.4], l: [4.2, -.7, -3.9], s: [.04, .73, -.1], g: 1, c: -.15 }),
  K(.64, { r: [-.15, 0, -.35], t: [-.055, .025, 0], a: [6.9, 3.7, -4.6], l: [4.5, -2, -5.6], s: [.3, .4, -.05], g: .65 }), K(1)
], { priority: 30 });

define('hitFront', .66, 'reaction', 'Отшатнуться от фронтального удара', [K(0),
  K(.18, { r: [-1.7, .1, -1.3], t: [.04, -.17, .025], h: [.08, -.25, .035], a: [5.3, 7.6, -5.4], l: [2.4, -8.1, -4.7], s: [1.1, .18, .2], c: .73 }),
  K(.43, { r: [-1.2, -.15, -1.8], t: [-.07, .11, -.045], h: [-.1, .2, -.03], a: [6.1, 6.5, -6.4], l: [4.3, -6.7, -6.2], c: -.28 }), K(1)
], { priority: 70 });
define('hitBack', .7, 'reaction', 'Податься вперёд от удара в спину', [K(0),
  K(.2, { r: [1.8, -.1, -1.65], t: [-.07, .18, -.035], h: [.1, .27, -.04], a: [8.2, 5.9, -4.5], l: [7, -6, -4], s: [.55, -.35, -.13], c: 1.12 }),
  K(.48, { r: [.6, .2, -1.1], t: [.08, .065, .025], h: [-.15, .08, .035], a: [6.5, 7.6, -6.2], l: [4.6, -7, -6.4], c: .22 }), K(1)
], { priority: 70 });
define('hitLeft', .65, 'reaction', 'Принять удар слева', [K(0),
  K(.19, { r: [-.25, 1.65, -1.4], t: [.32, .045, .145], h: [.3, .05, .18], a: [4.5, 8.6, -4.5], l: [4.9, -4, -2.6], s: [1.45, .24, .32], c: .69 }),
  K(.45, { r: [.1, .8, -1.1], t: [-.1, .08, -.055], h: [-.12, .04, -.07], a: [6.6, 6.8, -6.3], l: [4.2, -6.4, -5.8], c: -.22 }), K(1)
], { priority: 70 });
define('hitRight', .65, 'reaction', 'Принять удар справа', [K(0),
  K(.19, { r: [-.25, -1.65, -1.4], t: [-.32, .045, -.145], h: [-.3, .05, -.18], a: [5.1, 2.5, -2.8], l: [2, -9.2, -4.3], s: [-.2, .37, -.32], c: .69 }),
  K(.45, { r: [.1, -.8, -1.1], t: [.1, .08, .055], h: [.12, .04, .07], a: [6.2, 5.7, -6.3], l: [3.1, -7.9, -5.8], c: -.22 }), K(1)
], { priority: 70 });
define('stagger', 1.15, 'reaction', 'Потерять и восстановить равновесие', [K(0),
  K(.17, { r: [-2, .9, -2.7], t: [.38, -.16, .13], h: [.27, -.24, .16], a: [3.3, 8.6, -4.3], l: [1, -9.5, -3.7], s: [1.8, -.5, .55], c: .92 }),
  K(.39, { r: [-1, -.85, -3.35], t: [-.3, .17, -.12], h: [-.24, .3, -.14], a: [5.6, 4.9, -7.5], l: [5.8, -6.1, -7.3], s: [.25, -.7, -.4], c: -.31 }),
  K(.65, { r: [.35, .25, -1.5], t: [.13, .08, .045], h: [.09, .09, .04], a: [6.1, 3.5, -3.7], l: [4, -.5, -5], s: [.1, .6, .1], g: .8, c: .4 }), K(1)
], { priority: 75 });
define('dodgeLeft', .64, 'evasion', 'Нырок и шаг влево', [K(0),
  K(.23, { r: [-.7, -.8, -2.3], t: [.15, .13, -.09], h: [-.15, -.1, .055], a: [3.2, 5.6, -4.2], l: [3, -4.4, -4.8], s: [1.5, .8, .25], g: .7 }),
  K(.51, { r: [-.15, -2.4, -3.65], t: [-.18, .17, -.14], h: [.1, -.15, .08], a: [2.1, 4.4, -3.9], l: [2, -4, -4.5], s: [1.8, .9, .35], g: .85, c: 1.04 }),
  K(.77, { r: [.25, -.9, -1.5], t: [-.08, .08, -.05], a: [4.2, 5.8, -5.4], l: [3.2, -5.6, -6], s: [1.2, .5, .1], c: .47 }), K(1)
], { priority: 55 });
define('dodgeRight', .64, 'evasion', 'Нырок и шаг вправо', [K(0),
  K(.23, { r: [-.7, .8, -2.3], t: [-.15, .13, .09], h: [.15, -.1, -.055], a: [3.8, 3.8, -4.2], l: [2.2, -6.8, -4.8], s: [-.6, .8, -.25], g: .7 }),
  K(.51, { r: [-.15, 2.4, -3.65], t: [.18, .17, .14], h: [-.1, -.15, -.08], a: [2.8, 2.9, -3.9], l: [1.2, -5.6, -4.5], s: [-.9, .9, -.35], g: .85, c: 1.04 }),
  K(.77, { r: [.25, .9, -1.5], t: [.08, .08, .05], a: [4.8, 4.7, -5.4], l: [3, -6.1, -6], s: [-.2, .5, -.1], c: .47 }), K(1)
], { priority: 55 });

define('dash', .56, 'ability', 'Рывок с клинком у бедра', [K(0),
  K(.22, { r: [-.9, 0, -2], t: [.18, -.08, 0], a: [1.1, 5.4, -4.2], l: [.5, -5.7, -3.8], s: [2.7, -.1, -.3], c: -.2 }),
  K(.5, { r: [2.4, 0, -2.4], t: [-.12, .18, 0], h: [0, -.15, 0], a: [2.4, 5.9, -4.7], l: [6.2, -5.4, -2.9], s: [2.5, -.14, .15], c: 1.5 }),
  K(.76, { r: [.9, 0, -1], t: [.035, .09, 0], a: [5.1, 5.6, -6.2], l: [4.8, -5.8, -5.3], s: [1.5, .1, .05], c: .8 }), K(1)
], { priority: 50 });
define('rend', 1.04, 'ability', 'Рассекающий двойной удар', [K(0),
  K(.2, { r: [-.8, .2, -1.6], t: [.5, -.09, .08], a: [1.4, 7, 5.5], l: [.7, .2, 3.6], s: [1.6, 1.1, .6], g: 1, c: -.3 }),
  K(.4, { r: [1.7, -.35, -2], t: [-.5, .17, -.12], a: [7.7, 1.4, -4.4], l: [5.2, -1.2, -5.4], s: [-.85, -.7, -.55], g: 1, c: 1.3 }),
  K(.57, { r: [.4, -.1, -1.5], t: [-.3, .09, -.05], a: [3.7, .2, -3.2], l: [2.3, -2.8, -4.2], s: [-1.5, -.18, -.3], g: 1 }),
  K(.72, { r: [1.4, .6, -1.2], t: [.48, -.06, .1], a: [7.2, 7.2, 1.4], l: [4.6, .8, -.2], s: [1.6, .45, .5], g: 1, c: 1.15 }), K(1)
], { priority: 50, hitPhase: .4, hitPhases: Object.freeze([.4, .72]) });
define('warcry', 1.8, 'ability', 'Боевой клич с поднятым мечом', [K(0),
  K(.2, { r: [-.25, 0, -1], t: [0, .07, 0], h: [0, .1, 0], a: [4, 5.5, -2], l: [2, -7.6, -3.4], s: [.55, .95, .2], c: -.2 }),
  K(.43, { r: [.15, 0, 0], t: [0, -.15, 0], h: [0, -.28, 0], a: [1.4, 4.5, 7.8], l: [.5, -8.8, .5], s: [.1, 1.48, .25], c: 1.2 }),
  K(.69, { t: [.06, -.13, .02], h: [.07, -.22, .02], a: [1.8, 4.8, 7.3], l: [1.2, -8.5, -.3], s: [.18, 1.4, .2], c: .65 }), K(1)
], { priority: 50 });
define('flask', 1.55, 'utility', 'Выпить из фляги левой рукой', [K(0),
  K(.18, { h: [-.08, .16, 0], l: [1.5, -3.7, -8.2], a: [5.5, 7.3, -7.6], s: [1.35, -.5, .1] }),
  K(.43, { t: [0, -.055, 0], h: [-.1, -.1, -.025], l: [4.1, -1.5, 6], a: [4.8, 7.7, -7.8], s: [1.5, -.65, .15] }),
  K(.64, { t: [0, -.075, 0], h: [-.08, -.19, -.02], l: [3.5, -1.3, 6.7], a: [4.8, 7.7, -7.8], s: [1.5, -.65, .15] }),
  K(.82, { h: [-.07, .13, 0], l: [2, -3.5, -7.6], a: [5.6, 7.3, -7.8], s: [1.2, -.4, .1] }), K(1)
], { priority: 50 });

define('loot', 1.12, 'utility', 'Присесть и поднять добычу', [K(0),
  K(.28, { r: [.6, -.4, -3.1], t: [-.15, .16, -.05], h: [-.2, .3, -.025], l: [6.8, -4.1, -8.1], a: [3.4, 7.8, -5.5], s: [1.8, -.6, .2] }),
  K(.5, { r: [1, -.6, -4.9], t: [-.2, .18, -.07], h: [-.18, .38, -.035], l: [7.6, -3.1, -8.3], a: [3, 8, -5], s: [1.95, -.6, .25], c: .55 }),
  K(.76, { r: [.2, -.15, -1.6], t: [-.08, .08, -.025], h: [-.12, .17, 0], l: [5.5, -3.2, -4.6], a: [5.3, 7, -6.7], s: [1.3, -.3, .1] }), K(1)
], { priority: 25 });
define('restKneel', 1.2, 'utility', 'Опуститься на колено', [K(0),
  K(.27, { r: [-.3, -.2, -2], t: [-.06, .13, -.025], h: [0, .16, 0], a: [5.3, 6.8, -6.6], l: [5.7, -4.8, -7.6], s: [1, -.85, .1] }),
  K(.57, { r: [-.55, -.35, -4.6], t: [-.08, .15, -.025], h: [-.04, .15, 0], a: [3.7, 5.9, -6.9], l: [5.8, -3.8, -8], s: [.7, -1.12, .06], c: .25 }),
  K(.73, { r: [-.55, -.35, -4.6], t: [-.08, .15, -.025], h: [-.04, .15, 0], a: [3.7, 5.9, -6.9], l: [5.8, -3.8, -8], s: [.7, -1.12, .06], c: .25 }), K(1)
], { priority: 25, handoffPhase: .66 });
const restHold = { r: [-.55, -.35, -4.6], t: [-.08, .15, -.025], h: [-.04, .15, 0], a: [3.7, 5.9, -6.9], l: [5.8, -3.8, -8], s: [.7, -1.12, .06], c: .25 };
define('restIdle', 4.5, 'rest', 'Отдых на колене с опорой на меч', [K(0, restHold),
  K(.3, { ...restHold, h: [-.16, .1, -.02], t: [-.07, .13, -.025], a: [3.8, 5.9, -6.7], c: .4 }),
  K(.65, { ...restHold, h: [.1, .2, .015], t: [-.09, .16, -.03], l: [5.7, -3.7, -8.2], c: .12 }), K(1, restHold)
], { loop: true, priority: -5 });
define('restRise', .85, 'utility', 'Подняться и расправить плечи', [K(0),
  K(.32, { r: [.65, .1, -.7], t: [.05, -.08, .02], h: [0, -.07, 0], a: [5.8, 5.2, -4.6], l: [4.7, -5.3, -5.5], s: [.5, .6, -.05], c: .55 }),
  K(.64, { r: [-.1, 0, -.1], t: [-.03, -.055, 0], h: [0, -.03, 0], a: [6.5, 6, -6.7], l: [3.8, -7.2, -6.7], c: -.1 }), K(1)
], { priority: 25 });
define('mount', 1.15, 'transition', 'Устроиться в седле', [K(0),
  K(.25, { r: [-.4, -.55, -.5], t: [-.15, .13, -.075], h: [-.15, .14, -.03], l: [5.2, -3.4, -5.2], a: [3, 7.1, -6.8], s: [1.6, -.5, .2], c: .65 }),
  K(.53, { r: [.55, .45, -.2], t: [.13, .08, .07], l: [5.8, -2.1, -4.2], a: [4.9, 6.1, -5.7], s: [1.3, -.3, .1], c: .9 }),
  K(.78, { r: [0, .1, -.55], t: [0, -.035, .025], l: [4.7, -3.6, -5.7], a: [6.1, 6, -7], c: .25 }), K(1)
], { priority: 80, mountedSafe: true });
define('dismount', 1.05, 'transition', 'Освободить седло и выпрямиться', [K(0),
  K(.24, { r: [.5, .4, -.3], t: [.17, .1, .065], h: [.2, .1, .03], l: [5.2, -2.6, -4.5], a: [3.5, 7.4, -6], s: [1.9, -.6, .25] }),
  K(.52, { r: [-.55, -.65, -.58], t: [-.16, .15, -.08], h: [-.13, .17, -.04], l: [5.8, -4.4, -5.5], a: [4.7, 7.2, -6.3], s: [1.6, -.4, .15], c: 1 }),
  K(.78, { r: [.15, -.15, -.3], t: [-.05, -.04, -.02], l: [4.5, -6.3, -6.4], a: [5.6, 6.9, -7.1], c: .4 }), K(1)
], { priority: 80, mountedSafe: true });

// Rider cycles counter the horse's four different rhythms. Legs stay in stirrups;
// these are seated pelvis/upper-body motions, never a second walking leg cycle.
define('mountedIdle', 3.6, 'locomotion', 'Спокойно держаться в седле', [K(0),
  K(.32, { r: [0, .06, -.08], t: [.012, -.016, .008], h: [-.035, -.015, 0], l: [4.7, -5.7, -7.2], a: [7, 6.6, -8], c: .1 }),
  K(.67, { r: [0, -.05, -.04], t: [-.01, .012, -.007], h: [.025, .01, 0], l: [4.4, -6.1, -7.6], c: -.07 }), K(1)
], { loop: true, mounted: true, priority: -10 });
define('mountedWalk', 1.25, 'locomotion', 'Шаг в седле', [K(0),
  K(.23, { r: [-.12, -.17, -.14], t: [.025, -.025, .025], h: [-.015, .025, -.015], l: [5.6, -3.8, -5.8], a: [6.7, 6.8, -7.7], s: [1.18, -.28, .025], c: .26 }),
  K(.5, { r: [.1, .02, -.04], t: [-.012, .018, 0], l: [5.8, -3.5, -5.5], a: [6.8, 6.6, -7.9], c: .12 }),
  K(.76, { r: [-.1, .17, -.16], t: [-.025, -.028, -.025], h: [.015, .025, .015], l: [5.6, -3.7, -5.9], a: [6.6, 6.5, -7.6], s: [1.22, -.29, -.025], c: .3 }), K(1)
], { loop: true, mounted: true, priority: -10 });
define('mountedTrot', .81, 'locomotion', 'Упругая посадка на рыси', [K(0),
  K(.18, { r: [.16, -.1, -.48], t: [.035, -.065, .016], h: [0, .05, -.01], l: [5.9, -3.3, -5.4], a: [6.3, 6.7, -6.7], s: [1.1, -.18, .06], c: .55 }),
  K(.4, { r: [-.06, 0, -.04], t: [0, .055, 0], h: [0, -.035, 0], l: [6.2, -3.2, -4.9], a: [6.5, 6.6, -7.2], c: .3 }),
  K(.68, { r: [.14, .1, -.5], t: [-.035, -.065, -.016], h: [0, .05, .01], l: [5.8, -3.4, -5.5], a: [6.2, 6.5, -6.6], s: [1.15, -.16, -.06], c: .6 }),
  K(.87, { r: [-.04, 0, -.05], t: [0, .05, 0], l: [6.1, -3.3, -5.1], a: [6.6, 6.6, -7.3], c: .25 }), K(1)
], { loop: true, mounted: true, priority: -10 });
define('mountedCanter', .65, 'locomotion', 'Трёхтактный кентер', [K(0),
  K(.2, { r: [.38, -.08, -.28], t: [.025, .11, -.014], h: [-.015, -.07, .01], l: [6.5, -3, -4.6], a: [6, 6.3, -6.1], s: [1.15, -.08, .04], c: .75 }),
  K(.48, { r: [-.3, .08, -.58], t: [-.025, -.07, .015], h: [.02, .045, -.01], l: [5.8, -3.4, -5.8], a: [5.7, 6.8, -6.6], s: [1.25, -.2, -.04], c: .91 }),
  K(.74, { r: [-.18, .02, -.17], t: [0, -.025, 0], l: [6.2, -3.1, -5], a: [6.2, 6.5, -7], c: .5 }), K(1)
], { loop: true, mounted: true, priority: -10 });
define('mountedGallop', .51, 'locomotion', 'Лёгкая посадка на полном галопе', [K(0),
  K(.16, { r: [.6, -.06, -.25], t: [.015, .16, -.015], h: [0, -.12, .01], l: [7.2, -2.7, -3.8], a: [5.3, 6.7, -4.8], s: [1.1, .15, .07], c: 1.35 }),
  K(.42, { r: [.05, .08, -.64], t: [-.02, .035, .015], h: [0, -.01, -.01], l: [6.8, -2.9, -4.4], a: [5.1, 7.1, -5.7], s: [1.3, .02, -.05], c: 1.45 }),
  K(.67, { r: [-.48, .01, -.38], t: [0, -.08, 0], h: [0, .065, 0], l: [5.9, -3.5, -5.8], a: [5.4, 7.2, -6.6], s: [1.38, -.19, -.03], c: .78 }),
  K(.84, { r: [-.1, -.04, -.05], t: [.01, .06, -.008], l: [6.4, -3.1, -4.9], a: [6.2, 6.8, -7.2], c: 1.05 }), K(1)
], { loop: true, mounted: true, priority: -10 });
define('mountedSlashRight', .73, 'attack', 'Правый кавалерийский удар', [K(0),
  K(.18, { r: [-.35, .18, -.25], t: [.44, -.06, .07], h: [-.15, .03, -.025], a: [1.6, 8, 4.8], l: [6.4, -3, -5.1], s: [1.6, .94, .45], c: -.2 }),
  K(.36, { r: [.55, -.4, -.5], t: [-.4, .14, -.1], h: [-.16, .1, -.03], a: [7.5, 2.1, -5.2], l: [6, -3.5, -5.8], s: [-.5, -.67, -.5], c: 1.1 }),
  K(.73, { r: [.2, -.15, -.25], t: [-.2, .065, -.035], a: [4.7, 2, -7.6], l: [5.8, -3.7, -6], s: [-.75, -.8, -.2], c: .55 }), K(1)
], { mounted: true, priority: 40, hitPhase: .36 });
define('mountedSlashLeft', .77, 'attack', 'Левый кавалерийский удар', [K(0),
  K(.18, { r: [-.3, -.22, -.25], t: [-.43, -.055, -.07], h: [-.3, .015, 0], a: [4.5, .3, 3.5], l: [6.1, -3.3, -5.3], s: [-1.15, .8, -.42] }),
  K(.36, { r: [.5, .4, -.5], t: [.42, .13, .1], h: [.2, .1, .025], a: [7.3, 7.5, -5.3], l: [5.9, -3.5, -5.8], s: [1.5, -.65, .5], c: 1.05 }),
  K(.74, { r: [.15, .15, -.25], t: [.21, .065, .035], a: [3.7, 8, -7], l: [5.7, -3.9, -6], s: [1.95, -.75, .22], c: .5 }), K(1)
], { mounted: true, priority: 40, hitPhase: .36 });
define('mountedOverhead', .94, 'attack', 'Рубящий удар из седла', [K(0),
  K(.14, { r: [-.3, .12, -.17], t: [.15, -.16, .025], h: [0, -.12, 0], a: [.9, 4.2, 7.6], l: [6, -3.7, -5.7], s: [.45, 1.46, .2] }),
  K(.3, { r: [.6, .2, -.65], t: [-.18, .17, .05], h: [0, .17, .02], a: [7.4, 4.2, -5.5], l: [6.4, -3.2, -5], s: [.13, -.92, -.25], c: 1.22 }),
  K(.78, { r: [.15, .08, -.3], t: [-.09, .08, .02], a: [4.3, 4.8, -8], l: [5.8, -3.9, -5.9], s: [.3, -1.1, -.1], c: .6 }), K(1)
], { mounted: true, priority: 40, hitPhase: .3 });
define('mountedThrust', .68, 'attack', 'Кавалерийский укол', [K(0),
  K(.2, { r: [-.4, .15, -.2], t: [.28, -.06, .02], a: [1.5, 5.1, -.3], l: [6.3, -3.1, -5.1], s: [.09, -.05, .15] }),
  K(.42, { r: [.75, -.18, -.48], t: [-.22, .16, -.035], h: [0, -.06, 0], a: [9.2, 4.2, -2.2], l: [6.6, -2.9, -4.9], s: [.01, -.14, .07], c: 1 }),
  K(.72, { r: [.15, 0, -.2], t: [-.08, .04, 0], a: [5.4, 4.6, -3.5], l: [6, -3.5, -5.6], s: [.35, .05, .02], c: .4 }), K(1)
], { mounted: true, priority: 40, hitPhase: .42 });
define('mountedParryLeft', .64, 'parry', 'Левый отвод в седле', [K(0),
  K(.25, { r: [-.4, -.35, -.3], t: [-.32, -.04, -.08], h: [-.28, .02, 0], a: [5.2, .3, 2.8], l: [6, -3.7, -5.7], s: [-1.15, .77, -.55] }),
  K(.43, { r: [-.6, -.5, -.55], t: [-.41, -.07, -.11], a: [4.1, .2, 2.1], l: [5.7, -4, -6], s: [-1.4, .87, -.7], c: .55 }),
  K(.72, { r: [-.15, -.1, -.2], t: [-.12, .02, -.025], a: [5.8, 2.7, -2.4], l: [6.2, -3.4, -5.4], s: [-.2, .6, -.18] }), K(1)
], { mounted: true, priority: 60, hitPhase: .34, followUp: 'guardRecover' });
define('mountedParryRight', .64, 'parry', 'Правый отвод в седле', [K(0),
  K(.25, { r: [-.4, .35, -.3], t: [.32, -.04, .08], h: [.28, .02, 0], a: [4.8, 8.6, 2.8], l: [6, -3.7, -5.7], s: [1.5, .77, .55] }),
  K(.43, { r: [-.6, .5, -.55], t: [.41, -.07, .11], a: [3.8, 9.1, 2.1], l: [5.7, -4, -6], s: [1.75, .87, .7], c: .55 }),
  K(.72, { r: [-.15, .1, -.2], t: [.12, .02, .025], a: [5.8, 5.4, -2.4], l: [6.2, -3.4, -5.4], s: [.75, .6, .18] }), K(1)
], { mounted: true, priority: 60, hitPhase: .34, followUp: 'guardRecover' });
define('mountedFlask', 1.65, 'utility', 'Выпить из фляги в седле', [K(0),
  K(.19, { r: [-.1, -.08, -.12], h: [-.1, .15, 0], l: [1.4, -3.5, -8.3], a: [4.8, 7.4, -7.5], s: [1.65, -.6, .12] }),
  K(.44, { r: [-.2, -.1, -.15], t: [0, -.07, -.015], h: [-.08, -.13, -.02], l: [4, -1.4, 6.2], a: [4.5, 7.7, -7.3], s: [1.75, -.65, .15] }),
  K(.66, { r: [-.2, -.1, -.15], t: [0, -.08, -.015], h: [-.08, -.2, -.02], l: [3.3, -1.2, 6.7], a: [4.5, 7.7, -7.3], s: [1.75, -.65, .15] }),
  K(.84, { h: [-.08, .12, 0], l: [2, -3.3, -7.7], a: [5.6, 7.1, -7.8], s: [1.5, -.5, .1] }), K(1)
], { mounted: true, priority: 50 });

export const HERO_ANIMATIONS = Object.freeze(catalog);

// Shape-preserving cubic Hermite interpolation. A channel's incoming/outgoing
// slopes are shared at each key (C1), but a local extremum has a zero slope, so
// there is no overshoot into the floor or beyond the knight's authored limits.
function slope(a, b, c, ta, tb, tc) {
  const left = (b - a) / (tb - ta), right = (c - b) / (tc - tb);
  if (left * right <= 0) return 0;
  const w1 = 2 * (tc - tb) + tb - ta, w2 = tc - tb + 2 * (tb - ta);
  return (w1 + w2) / (w1 / left + w2 / right);
}
const curves = new Map();
function compile(clip) {
  const times = clip.keys.map(k => k.time), channels = [];
  for (const key of [...vectors, 'grip', 'cape']) {
    const count = vectors.includes(key) ? 3 : 1;
    for (let axis = 0; axis < count; axis++) {
      const values = clip.keys.map(k => count === 1 ? k[key] : k[key][axis]);
      if (angles.has(key)) for (let i = 1; i < values.length; i++) values[i] = values[i - 1] + angleDelta(values[i - 1], values[i]);
      const last = values.length - 1, slopes = values.map((v, i) => i === 0 || i === last ? 0
        : slope(values[i - 1], v, values[i + 1], times[i - 1], times[i], times[i + 1]));
      if (clip.loop) {
        // The first/last key is the same pose; evaluate the periodic neighbours
        // rather than bringing every looping breathing/gait channel to a stop.
        slopes[0] = slopes[last] = slope(values[last - 1], values[0], values[1], times[last - 1] - 1, 0, times[1]);
      }
      channels.push({ key, axis, count, values, slopes });
    }
  }
  return { times, channels };
}

const mountedEquivalent = Object.freeze({ idle: 'mountedIdle', combatIdle: 'mountedIdle', walk: 'mountedWalk', run: 'mountedTrot', sprint: 'mountedGallop',
  attackSlashRight: 'mountedSlashRight', attackSlashLeft: 'mountedSlashLeft', attackOverhead: 'mountedOverhead', attackThrust: 'mountedThrust',
  parryLeft: 'mountedParryLeft', parryRight: 'mountedParryRight', parryHigh: 'mountedParryRight', parryLow: 'mountedParryLeft', flask: 'mountedFlask' });
const phaseLockedLoops = new Set(['walk', 'run', 'sprint', 'mountedWalk', 'mountedTrot', 'mountedCanter', 'mountedGallop']);
const movementTransitions = new Set(['start', 'stop', 'turnLeft', 'turnRight']);

export function sampleHeroAnimation(id = 'idle', normalizedProgress = 0, { mounted = false, gaitPhase } = {}) {
  const clip = HERO_ANIMATIONS[id] || HERO_ANIMATIONS.idle;
  const seated = mounted || clip.mounted;
  // VisualMotion owns the displacement-driven leg/horse clock. Only moving
  // cycles follow it; attacks, breathing and gestures keep simulation timing.
  const p = phaseLockedLoops.has(clip.id) && Number.isFinite(gaitPhase)
    ? ((gaitPhase / TAU) % 1 + 1) % 1 : clamp(finite(normalizedProgress), 0, 1);
  // Preserve exact authored endpoints (including the neutral sword direction).
  if (p === 0 || p === 1) {
    const result = copyPose(clip.keys[p === 0 ? 0 : clip.keys.length - 1]);
    return adaptMounted(result, clip, seated);
  }
  let curve = curves.get(clip.id);
  if (!curve) { curve = compile(clip); curves.set(clip.id, curve); }
  const { times, channels } = curve;
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < p) i++;
  const width = times[i + 1] - times[i], t = (p - times[i]) / width;
  const h00 = 2 * t ** 3 - 3 * t ** 2 + 1, h10 = t ** 3 - 2 * t ** 2 + t;
  const h01 = -2 * t ** 3 + 3 * t ** 2, h11 = t ** 3 - t ** 2;
  const result = basePose(clip.mounted);
  for (const c of channels) {
    const value = h00 * c.values[i] + h10 * width * c.slopes[i] + h01 * c.values[i + 1] + h11 * width * c.slopes[i + 1];
    if (c.count === 1) result[c.key] = value; else result[c.key][c.axis] = value;
  }
  return adaptMounted(result, clip, seated);
}

function adaptMounted(pose, clip, seated) {
  if (!seated) return pose;
  pose.leftFoot = [0, 0, 0]; pose.rightFoot = [0, 0, 0];
  if (!clip.mounted) {
    // Foot events (e.g. being hit, shouting, dashing) can happen on horseback.
    // Scale their pelvis motion, retaining each event's gesture and direction.
    pose.root = [pose.root[0] * .28, pose.root[1] * .28, pose.root[2] * .13];
    pose.torso = pose.torso.map(v => v * .8);
    pose.sword[0] = 1.2 + (pose.sword[0] - .8);
    pose.sword[1] = -.327 + (pose.sword[1] + .168);
  }
  return pose;
}

function blendPoses(from, to, amount) {
  const out = basePose(), a = smooth(amount);
  for (const key of vectors) for (let axis = 0; axis < 3; axis++) {
    const delta = angles.has(key) ? angleDelta(from[key][axis], to[key][axis]) : to[key][axis] - from[key][axis];
    out[key][axis] = from[key][axis] + delta * a;
  }
  out.grip = from.grip + (to.grip - from.grip) * a;
  out.cape = from.cape + (to.cape - from.cape) * a;
  return out;
}
function playbackPose(node, gaitPhase) {
  const clip = HERO_ANIMATIONS[node.id];
  const target = sampleHeroAnimation(node.id, clip.loop ? (node.time % clip.duration) / clip.duration : Math.min(1, node.time / clip.duration), { mounted: node.mounted, gaitPhase });
  return node.from ? blendPoses(playbackPose(node.from, gaitPhase), target, node.blendElapsed / node.blendDuration) : target;
}
function advancePlayback(node, dt) {
  const clip = HERO_ANIMATIONS[node.id];
  node.time = clip.loop ? (node.time + dt) % clip.duration : Math.min(clip.duration, node.time + dt);
  if (node.from) {
    advancePlayback(node.from, dt);
    node.blendElapsed += dt;
    if (node.blendElapsed >= node.blendDuration) node.from = null;
  }
}
const ambients = Object.freeze(['idleLookAround', 'idleLookLeft', 'idleLookRight', 'idleLookUp', 'idleShoulderRoll',
  'idleSwordInspect', 'idleGripAdjust', 'idleCapeSettle', 'idleWeightShift', 'idleBreathDeep']);

// Advance once from the simulation update, never from either normal/reflection
// rendering. sample() is deliberately pure and returns fresh, mutable arrays.
export class HeroAnimator {
  constructor() {
    this._node = { id: 'idle', time: 0, mounted: false, from: null, blendDuration: .18, blendElapsed: .18 };
    this._context = { mounted: false, moving: false, speed: 0, turnRate: 0, combat: false, gallopBlend: 0, resting: false };
    this._priority = -10;
    this._wasMoving = false;
    this._ambientIndex = 0;
    this._idleClock = 0;
    this._ambientDelay = 7.2;
    this._turnCooldown = 0;
    this._restHeld = false;
  }
  get id() { return this._node.id; }
  get time() { return this._node.time; }
  get progress() { return clamp(this.time / HERO_ANIMATIONS[this.id].duration, 0, 1); }
  state() {
    return { id: this.id, time: this.time, progress: this.progress,
      blend: this._node.from ? smooth(this._node.blendElapsed / this._node.blendDuration) : 1 };
  }
  serialize() {
    const state = this.state(), from = this._node.from;
    return from ? { ...state, from: from.id, fromTime: from.time, mounted: this._context.mounted } : { ...state, mounted: this._context.mounted };
  }
  play(id, { restart = true, priority } = {}) {
    if (!Object.hasOwn(HERO_ANIMATIONS, id)) return false;
    if (this._context.mounted && mountedEquivalent[id]) id = mountedEquivalent[id];
    const clip = HERO_ANIMATIONS[id];
    const requested = Number.isFinite(priority) ? priority : clip.priority;
    if (id === this.id && !restart) return false;
    if (this._locked() && requested < this._priority) return false;
    this._switch(id, requested);
    this._idleClock = 0;
    if (id === 'restIdle') this._restHeld = true;
    return true;
  }
  sample({ gaitPhase } = {}) { return playbackPose(this._node, gaitPhase); }
  _locked() {
    const clip = HERO_ANIMATIONS[this.id];
    return !clip.loop && this.time < clip.duration - 1e-9;
  }
  _switch(id, priority = HERO_ANIMATIONS[id].priority) {
    const clip = HERO_ANIMATIONS[id];
    const duration = clip.group === 'attack' || clip.group === 'reaction' || clip.group === 'parry' ? .12 : clip.group === 'utility' || clip.group === 'rest' ? .22 : .18;
    // Retain and advance the outgoing animation throughout the fade. Freezing
    // it here would discard its velocity and visibly hitch at each combo join.
    this._node = { id, time: 0, mounted: !!this._context.mounted, from: this._node,
      blendDuration: duration, blendElapsed: 0 };
    this._priority = priority;
  }
  _locomotion() {
    const c = this._context;
    if (!c.moving) return c.mounted ? 'mountedIdle' : c.combat ? 'combatIdle' : 'idle';
    const speed = finite(c.speed), n = speed > 1 ? speed / (c.mounted ? 225 : 160) : speed;
    if (c.mounted) {
      if (c.gallopBlend >= .68 || n >= .9) return 'mountedGallop';
      if (c.gallopBlend >= .18 || n >= .73) return 'mountedCanter';
      return n >= .39 ? 'mountedTrot' : 'mountedWalk';
    }
    return n >= .86 ? 'sprint' : n >= .48 ? 'run' : 'walk';
  }
  _finish() {
    const clip = HERO_ANIMATIONS[this.id], c = this._context;
    if (this.id === 'restKneel' && c.resting && !c.mounted && !c.moving) {
      this._restHeld = true; this._switch('restIdle', -5); return;
    }
    if (clip.group === 'parry') { this._switch('guardRecover', 30); return; }
    if (clip.group === 'ambient') {
      this._idleClock = 0;
      this._ambientDelay = 7.2 + (this._ambientIndex * 1.37) % 4.8;
    }
    this._switch(this._locomotion(), -10);
  }
  update(dt, context = {}) {
    dt = Math.max(0, finite(dt));
    const previousMounted = this._context.mounted;
    this._context = { ...this._context, ...context };
    const c = this._context;
    c.mounted = !!c.mounted; c.moving = !!c.moving; c.resting = !!c.resting;
    // Changing mount state adapts an in-flight event as well as its outgoing
    // fade, so a stale on-foot duck can never pull rider feet out of stirrups.
    if (previousMounted !== c.mounted) {
      const setMode = node => { node.mounted = c.mounted; if (node.from) setMode(node.from); };
      setMode(this._node);
    }
    const clip = HERO_ANIMATIONS[this.id];
    // Short movement taps may reverse before a start/stop/turn has finished.
    // Retarget those low-priority transitions immediately, retaining their
    // advancing outgoing playback for the same smooth fade as any other join.
    if (movementTransitions.has(this.id) && this._priority <= -5 && c.moving !== this._wasMoving) {
      this._switch(c.mounted ? this._locomotion() : c.moving ? 'start' : 'stop', -5);
    }
    if (clip.group === 'ambient' && (c.moving || c.combat || c.mounted || c.resting)) this._switch(this._locomotion(), -10);
    if (!this._locked()) {
      if (this.id === 'restIdle' && (!c.resting || c.mounted || c.moving)) {
        this._restHeld = false; this._switch('restRise', 25);
      } else if (c.resting && !c.mounted && !c.moving && this.id !== 'restIdle') {
        this._switch('restKneel', 25);
      } else if (this.id !== 'restIdle') {
        if (!c.mounted && c.moving !== this._wasMoving) this._switch(c.moving ? 'start' : 'stop', -5);
        else if (!c.mounted && !c.moving && Math.abs(finite(c.turnRate)) > .3 && this._turnCooldown <= 0) {
          this._switch(c.turnRate < 0 ? 'turnLeft' : 'turnRight', -5); this._turnCooldown = 1.65;
        } else {
          const target = this._locomotion();
          if (target !== this.id) this._switch(target, -10);
        }
      }
    }
    this._wasMoving = c.moving;
    let remaining = dt, safety = 0;
    while (remaining > 1e-10 && safety++ < 1024) {
      const current = HERO_ANIMATIONS[this.id];
      const restingHandoff = this.id === 'restKneel' && c.resting && !c.moving && !c.mounted;
      const end = restingHandoff ? current.duration * current.handoffPhase : current.duration;
      const ambientEligible = this.id === 'idle' && !c.moving && !c.combat && !c.mounted && !c.resting;
      let step = current.loop ? remaining : Math.min(remaining, Math.max(0, end - this.time));
      if (ambientEligible) step = Math.min(step, Math.max(0, this._ambientDelay - this._idleClock));
      if (step > 1e-10) {
        advancePlayback(this._node, step);
        this._turnCooldown = Math.max(0, this._turnCooldown - step);
        if (ambientEligible) this._idleClock += step;
        else if (current.group !== 'ambient') this._idleClock = 0;
        remaining -= step;
      }
      if (!current.loop && this.time >= end - 1e-9) this._finish();
      else if (ambientEligible && this._idleClock >= this._ambientDelay - 1e-9) {
        this._switch(ambients[this._ambientIndex++ % ambients.length], -2); this._idleClock = 0;
      } else if (step <= 1e-10) break;
    }
    return this.state();
  }
}
