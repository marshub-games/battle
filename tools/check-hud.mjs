import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const editor = process.env.COCOS_CREATOR_EXE ?? resolve(process.env.ProgramData ?? 'C:/ProgramData', 'cocos/editors/Creator/3.8.8/CocosCreator.exe');
const require = createRequire(import.meta.url);
const ts = require(resolve(dirname(editor), 'resources/app.asar.unpacked/node_modules/typescript/lib/typescript.js'));
const transpile = path => ts.transpileModule(readFileSync(resolve(root, path), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const balance = { exports: {} };
vm.runInNewContext(transpile('assets/scripts/config/balance.ts'), { exports: balance.exports });
const theme = { exports: {} };
vm.runInNewContext(transpile('assets/scripts/ui/BattleHudTheme.ts'), { exports: theme.exports });

const { hudTop } = theme.exports;
const phone = { windowWidth: 360, windowHeight: 800, safeArea: { top: 28 } };
// At DPR 3 with a 1x backing canvas the old inset was 60 * 3 / (360 / 540) + 12 = 282.
assert.equal(hudTop(1200, 126, phone, { bottom: 60, right: 352 }), 600 - 90 - 4);
assert.equal(hudTop(1200, 126, phone, { bottom: 180, right: 1080 }), 506);
assert.equal(hudTop(1200, 126, phone), 554);
assert.equal(hudTop(1200, 42, phone, { bottom: 800 }), 554);
assert.equal(hudTop(960, 30), 446);
assert.equal(hudTop(960, NaN), 476);
console.log('PASS: HUD follows the top safe area and menu on tall, high-DPI and fallback screens.');

function fixture(reduce = false) {
    const labels = [], drawings = [];
    class Graphic {
        clears = 0;
        clear() { this.clears++; }
        moveTo() {} lineTo() {} close() {} fill() {} stroke() {}
    }
    class Label {}
    Label.HorizontalAlign = { LEFT: 0, CENTER: 1, RIGHT: 2 };
    Label.VerticalAlign = { CENTER: 1 }; Label.Overflow = { SHRINK: 1 };
    const node = () => ({ addComponent() { const g = new Graphic(); drawings.push(g); return g; }, getComponent() { return { setContentSize() {} }; } });
    const mod = { exports: {} };
    vm.runInNewContext(transpile('assets/scripts/ui/BattleStatusHud.ts'), {
        exports: mod.exports,
        window: { matchMedia: () => ({ matches: reduce }) },
        require: id => id === '../config/balance' ? balance.exports : id === './BattleHudTheme' ? theme.exports : id === 'cc'
            ? { Color: class { constructor(value) { this.value = value; } }, Graphics: Graphic, Label }
            : { uiNode: node, label(parent, name, value) { const text = { name, string: value, node: node() }; labels.push(text); return text; },
                paint(g, color, x, y, w, h, r = 0) { assert.ok([x,y,w,h,r].every(Number.isFinite)); assert.ok(w >= 0 && h >= 0 && r >= 0); } },
    });
    const hud = new mod.exports.BattleStatusHud(node());
    const match = { round: 1, phase: 'aim', active: 0, actors: [0, 1].map(id => ({ id, hp: 300, energy: 45, shield: 0 })) };
    return { hud, match, labels, drawings, text: name => labels.filter(l => l.name === name).map(l => l.string) };
}
const f = fixture();
const update = (immediate = false) => f.hud.update(f.match, 'Your turn', 'Aim with the scales · Tap Fire', false, immediate);
update(); assert.deepEqual(f.text('Health value'), ['300', '300']); assert.deepEqual(f.text('Energy value'), ['Energy 45%']);
assert.equal(f.labels.find(l => l.name === 'Shield value').node.active, false, 'zero shield stays out of the header');
const clears = f.drawings.map(g => g.clears); f.hud.step(.016);
assert.deepEqual(f.drawings.map(g => g.clears), clears, 'idle HUD must not redraw meters each frame');
f.match.actors[0].hp = 70; f.match.actors[0].shield = 35; f.match.actors[0].energy = 0; update();
assert.equal(f.text('Health value')[0], '70'); assert.equal(f.text('Side detail')[0], 'Critical');
assert.equal(f.text('Shield value')[0], 'Shield 35'); assert.equal(f.text('Energy value')[0], 'Energy 0%');
assert.equal(f.labels.find(l => l.name === 'Shield value').node.active, true);
const card = f.hud.cards[0]; assert.ok(card.trail > card.hp);
f.hud.step(.05); f.match.actors[0].energy = 100; update();
assert.ok(card.trail > card.hp, 'an unrelated stat update must not erase the damage trail');
for (let i = 0; i < 6; i++) f.hud.step(.05);
assert.equal(card.trail, 70); assert.equal(f.text('Energy value')[0], 'Energy 100%');
f.match.actors[0].hp = 0; update(true);
assert.equal(card.trail, 0); assert.equal(f.text('Side detail')[0], 'Destroyed');
f.match.actors[0].hp = 150; update(); assert.equal(card.trail, 150); assert.equal(f.text('Health value')[0], '150');
f.match.active = 1; f.match.round = 31; update();
assert.equal(f.text('Round number')[0], '31 / 30');
const reduced = fixture(true);
reduced.hud.update(reduced.match, '', '', false, false); reduced.match.actors[0].hp = 1;
reduced.hud.update(reduced.match, '', '', false, false); assert.equal(reduced.hud.cards[0].trail, 1);
const squad = fixture();
squad.match.actors.push({ id: 2, hp: 180, maxHp: 300, energy: 20, shield: 35 }, { id: 3, hp: 0, maxHp: 300, energy: 0, shield: 0 });
squad.match.playerActor = squad.match.actors[2]; squad.match.botActor = squad.match.actors[1];
squad.hud.update(squad.match, 'Tank Teams · 2 left', '', false, true);
assert.deepEqual(squad.text('Health value'), ['480', '300']);
assert.deepEqual(squad.text('Maximum health'), ['/ 600', '/ 600']);
assert.deepEqual(squad.text('Team name'), ['Ally', 'Enemy']);
assert.deepEqual(squad.text('Side detail'), ['2/2 alive', '1/2 alive']);
assert.equal(squad.text('Energy value')[0], 'Energy 20%'); assert.equal(squad.text('Shield value')[0], 'Shield 35');
squad.match.playerActor = squad.match.actors[0]; squad.hud.update(squad.match, '', '', false, true);
assert.equal(squad.text('Energy value')[0], 'Energy 45%'); assert.equal(squad.text('Shield value')[0], '');
const blitz = fixture(); blitz.match.actors.forEach(a => { a.hp = 180; a.maxHp = 180; });
blitz.hud.update(blitz.match, '', '', false, true);
assert.deepEqual(blitz.text('Health value'), ['180', '180']); assert.deepEqual(blitz.text('Maximum health'), ['/ 180', '/ 180']);
console.log('PASS: exact HP/energy/shield labels, turn state, low health, death/revival, bounded damage trail, reduced motion and idle redraw suppression.');
console.log('PASS: squad total health/survivors, selected-tank resources and blitz maximum health.');
const points = fixture(); points.match.mode = 'score'; points.match.rules = { name: 'Damage Race', rounds: 8 };
points.match.variation = { scoreMode: true, scores: [-30, 60], shots: [2, 2], modifier: 'none' };
points.hud.update(points.match, 'Your turn', '', false, true);
assert.deepEqual(points.text('Health value'), ['-30', '60']);
assert.deepEqual(points.text('Maximum health'), ['pts', 'pts']);
assert.deepEqual(points.text('Side detail'), ['Shots 2/8', 'Shots 2/8']);
assert.equal(points.text('Round number')[0], '1 / 8');
const core = fixture(); core.match.mode = 'fortress';
core.match.variation = { scoreMode: false, core: team => ({ hp: team ? 180 : 72, maxHp: 180 }) };
core.hud.update(core.match, 'Your turn', '', false, true);
assert.deepEqual(core.text('Health value'), ['72', '180']);
assert.deepEqual(core.text('Team name'), ['Ally Core', 'Enemy Core']);
assert.deepEqual(core.text('Side detail'), ['Tank 300', 'Tank 300']);
console.log('PASS: negative scores, correct shot limits, core health versus tank health and conditional shield visibility.');
