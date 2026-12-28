import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const editor = process.env.COCOS_CREATOR_EXE ?? resolve(process.env.ProgramData ?? 'C:/ProgramData', 'cocos/editors/Creator/3.8.8/CocosCreator.exe');
const output = resolve(root, 'temp/variation-check'); mkdirSync(output, { recursive: true });
assert.equal(spawnSync(process.execPath, [resolve(dirname(editor), 'resources/app.asar.unpacked/node_modules/typescript/lib/tsc.js'),
    'assets/scripts/core/MatchState.ts', '--outDir', output, '--target', 'ES2020', '--module', 'commonjs', '--skipLibCheck'],
    { cwd: root, stdio: 'inherit', windowsHide: true }).status, 0);
const require = createRequire(import.meta.url);
const { MatchState } = require(resolve(output, 'core/MatchState.js'));
const { MODE_IDS, MODIFIERS, compatibleMaps, compatibleModifiers, nextBattle } = require(resolve(output, 'config/modes.js'));
const { supported, bodyOverlap } = require(resolve(output, 'terrain/TerrainGrid.js'));
const { WEAPON_IDS, WEAPONS } = require(resolve(output, 'config/weapons.js'));
const { advanceProjectile } = require(resolve(output, 'combat/Ballistics.js'));
const shot = { weapon: 'shell', angle: 65, power: 65, direction: 1 };
const make = (mode, modifier = 'none', seed = 33) => new MatchState(compatibleMaps(mode)[0], 'normal', seed, mode, modifier);
function finish(m) {
    for (let t = 0; t < 2400 && ['flight', 'resolve'].includes(m.phase); t++) { m.tick(); m.drainEvents(); }
    assert.ok(!['flight', 'resolve'].includes(m.phase), `${m.mode}: attack resolves`);
}
function inject(m, x, y, changes = {}) {
    assert.ok(m.fire({ ...shot, direction: m.active ? -1 : 1 }));
    Object.assign(m.projectiles[0], { x, y, vx: 0, vy: 0, clearedOwner: true }, changes);
    finish(m);
}
function bot(m) {
    const before = m.shots.length;
    for (let t = 0; t < 16000 && m.active === 1 && m.phase !== 'over'; t++) { m.think(1); m.tick(); m.drainEvents(); }
    assert.ok(m.active === 0 || m.phase === 'over', `${m.mode}: bot must finish its turn`);
    assert.ok(m.shots.length > before, `${m.mode}: bot must actually fire`);
}
let previous, remaining, seen = new Set();
for (let i = 0; i < MODE_IDS.length * 4; i++) {
    const next = nextBattle(i + 1, previous?.mode, previous?.map, remaining);
    assert.notEqual(next.mode, previous?.mode); assert.notEqual(next.map, previous?.map);
    assert.ok(compatibleMaps(next.mode).includes(next.map)); assert.ok(compatibleModifiers(next.mode).includes(next.modifier));
    assert.ok(!seen.has(next.mode), 'shuffle bag cannot repeat until exhausted'); seen.add(next.mode);
    if (!next.bag.length) { assert.equal(seen.size, 15); seen.clear(); }
    previous = next; remaining = next.bag;
}
assert.ok(!Object.keys(MODIFIERS).some(id => /gravity/i.test(id)));
let setups = 0;
for (const mode of MODE_IDS) for (const modifier of compatibleModifiers(mode)) for (const seed of [3, 17, 59]) {
    const m = make(mode, modifier, seed); setups++;
    for (const a of m.actors) {
        assert.equal(a.energy, 45); assert.ok(supported(m.terrain, a.x, a.y) && !bodyOverlap(m.terrain, a.x, a.y), `${mode}/${modifier}/${seed}: safe spawn`);
        for (const weapon of WEAPON_IDS.filter(id => WEAPONS[id].adAmmo)) assert.equal(a.ammo[weapon], 0);
    }
    const botActor = m.actors[1]; m.active = 1; m.phase = 'ai'; botActor.energy = 100;
    for (const id of ['airstrike', 'napalm', 'drill']) { botActor.ammo[id] = 1; assert.equal(m.canFire(id), false); }
    assert.equal(m.claimAdShield(), false);
}
console.log(`PASS: 4 shuffle bags, no low gravity, ${setups} mode/modifier spawns and player-only ads`);

const arsenal = make('arsenal');
assert.deepEqual(arsenal.actors[0].ammo, arsenal.actors[1].ammo);
assert.equal(WEAPON_IDS.filter(id => id !== 'shell' && arsenal.actors[0].ammo[id] > 0).length, 2);
arsenal.actors[0].ammo.drill = 1;
arsenal.turn = 2; arsenal.variation.startRound(); assert.equal(arsenal.actors[0].ammo.drill, 1, 'owned ad stock survives rerolls');

const command = make('commander'); command.actors[0].hp = 0; command.tick();
assert.equal(command.result, 'lose'); assert.ok(command.canRevive); assert.equal(command.playerActor.id, 0);
assert.ok(command.revivePlayer()); assert.equal(command.actors[0].hp, 150); assert.equal(command.actors[2].hp, 240);
command.actors[0].hp = 0; command.tick(); assert.equal(command.canRevive, false);
const commandWin = make('commander'); commandWin.actors[1].hp = 0; commandWin.tick(); assert.equal(commandWin.result, 'win');

const points = make('score');
const groundBefore = points.terrain.data.slice();
inject(points, points.actors[1].x, points.actors[1].y - 24);
assert.ok(points.variation.scores[0] > 0); assert.equal(points.actors[1].hp, 300);
assert.deepEqual(points.terrain.data, groundBefore); assert.equal(points.canRevive, false);
const self = make('score'); inject(self, self.actors[0].x, self.actors[0].y - 24); assert.ok(self.variation.scores[0] < 0);

const boss = make('boss'); assert.equal(boss.actors.length, 3); assert.equal(boss.actors[1].hp, 560);
boss.turn = 2; assert.equal(boss.variation.damageMultiplier(boss.actors[1]), 1.5);
boss.active = 1; assert.equal(boss.shotsPerSide, 1);
const fortress = make('fortress'); fortress.variation.core(0).hp = 0; fortress.tick();
assert.equal(fortress.result, 'lose'); assert.equal(fortress.canRevive, false, 'core destruction cannot be revived');
const lastTank = make('fortress'); lastTank.turn = lastTank.rules.rounds * 2; lastTank.actors[1].hp = 0; lastTank.tick();
assert.equal(lastTank.result, 'win', 'elimination takes precedence over timeout core scores');
const coreHit = make('fortress', 'weakpoints'); coreHit.turn = 2;
const core = coreHit.variation.core(1); inject(coreHit, core.x, core.y);
assert.ok(core.hp < 180); assert.ok(coreHit.hits[0] > 0);

const roles = make('specialists');
assert.ok(roles.selectActor(2)); inject(roles, -145, 0, { vx: -400 });
assert.equal(roles.active, 0); assert.equal(roles.playerActor.id, 0); assert.equal(roles.selectActor(2), false);
inject(roles, -145, 0, { vx: -400 }); assert.equal(roles.active, 1); bot(roles);
assert.equal(new Set(roles.shots.filter(s => s.actor % 2).map(s => s.actor)).size, 2);

const targets = make('targets'); const target = targets.variation.objects.find(o => o.kind === 'target' && o.value === 3);
inject(targets, target.x, target.y); assert.equal(targets.variation.scores[0], 3); assert.equal(targets.hits[0], 1);
assert.ok(target.active, 'same target restored for opponent');
const beacon = make('beacons'), flag = beacon.variation.objects[0];
inject(beacon, flag.x, flag.y); assert.equal(flag.team, 0); assert.deepEqual(beacon.variation.scores, [0, 0]);
inject(beacon, -145, 0, { vx: -400 }); assert.equal(beacon.variation.scores[0], 1, 'score once both sides played');
inject(beacon, -145, 0, { vx: -400 }); inject(beacon, flag.x, flag.y);
assert.equal(flag.team, 1); assert.equal(beacon.variation.scores[1], 1);

const bounce = make('rebound'), board = bounce.variation.objects[0];
const p = { x: board.x - board.radius - 6, y: board.y, vx: 300, vy: 0, weapon: 'shell', owner: 0, active: true, age: 0, clearedOwner: true };
advanceProjectile(p, bounce.terrain, bounce.actors, 1 / 60, undefined, bounce.variation.world);
assert.ok(p.boardBounce); assert.ok(p.vx < 0);

const loot = make('salvage'), enemy = loot.actors[1];
for (const id of WEAPON_IDS) if (id !== 'shell') enemy.ammo[id] = 0;
enemy.ammo.scatter = 2; enemy.ammo.drill = 3; enemy.hp = 1;
const before = loot.actors[0].ammo.scatter; inject(loot, enemy.x, enemy.y - 24);
assert.equal(loot.actors[0].ammo.scatter, before + 2); assert.equal(loot.actors[0].ammo.drill, 0);
const build = make('fortify'); assert.equal(build.phase, 'build'); assert.equal(build.fire(shot), false);
assert.equal(build.variation.placeCover(8), false); assert.ok(build.variation.placeCover(0));
assert.equal(build.variation.placeCover(0), false); assert.ok(build.variation.placeCover(1)); assert.equal(build.phase, 'aim');
assert.ok(build.fire(shot)); finish(build);

const football = make('soccer'), ball = football.variation.objects[0];
ball.x = 2990; inject(football, ball.x - 10, ball.y, { vx: 800 });
assert.equal(football.variation.scores[0], 1); assert.equal(ball.x, 1600); assert.equal(football.actors[0].hp, 300);
football.variation.scores[0] = 3; football.tick(); assert.equal(football.result, 'win');

const supplies = make('duel', 'supplies'), box = supplies.variation.objects.find(o => o.kind === 'supply');
inject(supplies, box.x, box.y); assert.equal(supplies.actors[0].energy, 60); assert.equal(box.active, false);
const hazard = make('duel', 'hazards'), barrel = hazard.variation.objects.find(o => o.kind === 'barrel');
const version = hazard.terrain.version; inject(hazard, barrel.x, barrel.y); assert.equal(barrel.active, false); assert.ok(hazard.terrain.version > version);
const collapse = make('squad', 'collapse'); const platforms = collapse.variation.objects.filter(o => o.kind === 'platform');
collapse.turn = 4; collapse.variation.startRound(); assert.equal(platforms[0].active, false); assert.equal(platforms[1].active, true);
collapse.turn = 8; collapse.variation.startRound(); assert.equal(platforms[1].active, false);
console.log('PASS: unique objectives, shared arsenal, commanders/revive, scores, boss, cores, roles, targets, beacons, boards, loot, build, football and modifiers');

// Exercise actual AI / projectile / turn transitions for every mode, not just isolated rules.
for (const mode of MODE_IDS) {
    const m = make(mode);
    if (mode === 'fortify') { m.variation.placeCover(0); m.variation.placeCover(1); }
    while (m.active === 0 && m.phase !== 'over') { inject(m, -145, 0, { vx: -400 }); }
    bot(m);
    assert.ok(m.shots.some(s => s.actor % 2 === 1));
    for (const a of m.team(1)) { assert.equal(a.shield, 0); for (const id of ['airstrike', 'napalm', 'drill']) assert.equal(a.ammo[id], 0); }
    console.log(`PASS: ${mode} playable player and AI turns`);
}
for (const mode of ['score', 'targets', 'beacons', 'soccer']) {
    const m = make(mode); let shots = 0;
    while (m.phase !== 'over' && shots < 40) { inject(m, -145, 0, { vx: -400 }); shots++; }
    assert.equal(m.result, 'draw'); assert.equal(m.canRevive, false);
    assert.equal(shots, m.rules.rounds * 2); assert.equal(m.variation.shots[0], m.variation.shots[1]);
}
console.log('PASS: full scoring matches end with equal opportunities and no revive; all 15 modes verified');
