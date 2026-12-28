import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const editor = process.env.COCOS_CREATOR_EXE ?? resolve(process.env.ProgramData ?? 'C:/ProgramData', 'cocos/editors/Creator/3.8.8/CocosCreator.exe');
const output = resolve(root, 'temp/mode-check'); mkdirSync(output, { recursive: true });
assert.equal(spawnSync(process.execPath, [resolve(dirname(editor), 'resources/app.asar.unpacked/node_modules/typescript/lib/tsc.js'),
    'assets/scripts/core/MatchState.ts', '--outDir', output, '--target', 'ES2020', '--module', 'commonjs', '--skipLibCheck'],
    { cwd: root, stdio: 'inherit', windowsHide: true }).status, 0);
const require = createRequire(import.meta.url);
const { MatchState } = require(resolve(output, 'core/MatchState.js'));
const { MODES, MODE_IDS, nextBattle, VEHICLE_IDS } = require(resolve(output, 'config/modes.js'));
const { MAPS } = require(resolve(output, 'config/maps.js'));
const { CELL, BODY_W, DT } = require(resolve(output, 'config/balance.js'));
const { supported, bodyOverlap } = require(resolve(output, 'terrain/TerrainGrid.js'));
const { stepActor } = require(resolve(output, 'combat/CharacterSystem.js'));
const { AimSolver, evaluateShot } = require(resolve(output, 'ai/AimSolver.js'));
const { teamOf } = require(resolve(output, 'core/types.js'));

let previous, modes = new Set(), maps = new Set();
for (let seed = 0; seed < 300; seed++) {
    const next = nextBattle(seed, previous?.mode, previous?.map);
    assert.notEqual(next.mode, previous?.mode); assert.notEqual(next.map, previous?.map);
    assert.deepEqual(next, nextBattle(seed, previous?.mode, previous?.map));
    modes.add(next.mode); maps.add(next.map); previous = next;
}
assert.equal(modes.size, MODE_IDS.length); assert.equal(maps.size, 6);
let layouts = 0;
for (const map of MAPS) {
    const seen = new Set();
    for (let seed = 0; seed < 64; seed++) {
        const match = new MatchState(map.id, 'normal', seed, 'squad');
        seen.add(match.terrain.layoutName);
        assert.equal(match.actors.length, 4);
        assert.equal(new Set(match.actors.map(a => a.x)).size, 4);
        for (const team of [0, 1]) assert.equal(new Set(match.team(team).map(a => a.vehicle)).size, 2);
        for (const actor of match.actors) {
            assert.equal(actor.energy, 45); assert.ok(VEHICLE_IDS.includes(actor.vehicle));
            assert.ok(supported(match.terrain, actor.x, actor.y) && !bodyOverlap(match.terrain, actor.x, actor.y));
            const before = { x: actor.x, y: actor.y, hp: actor.hp };
            for (let i = 0; i < 60; i++) stepActor(actor, match.terrain, DT);
            assert.deepEqual({ x: actor.x, y: actor.y, hp: actor.hp }, before, 'every squad spawn stays stable');
        }
    }
    assert.equal(seen.size, map.layouts.length); layouts += seen.size;
}
function flat(mode = 'squad') {
    const match = new MatchState('dunes', 'normal', 1729, mode);
    match.terrain.data.fill(0); match.terrain.data.fill(1, 600 / CELL * match.terrain.cols); match.terrain.originalSurface.fill(600);
    match.actors.forEach((a, i) => Object.assign(a, { x: [500, 2300, 800, 2600][i], y: 600, fallStart: 600 }));
    return match;
}
const shot = { weapon: 'shell', angle: 65, power: 50, direction: -1 };
function finish(match) {
    for (let tick = 0; tick < 2400 && ['flight', 'resolve'].includes(match.phase); tick++) { match.tick(); match.drainEvents(); }
    assert.ok(!['flight', 'resolve'].includes(match.phase), 'flight must end');
}
for (const first of [0, 2]) {
    const match = flat(); assert.ok(match.selectActor(first));
    match.paused = true; assert.equal(match.selectActor(0), false); match.paused = false;
    assert.equal(match.selectActor(1), false);
    const energy = match.actors.map(a => a.energy);
    assert.ok(match.fire(shot)); assert.equal(match.shotsRemaining, 1);
    assert.equal(match.selectActor(0), false); finish(match);
    assert.equal(match.active, 0); assert.equal(match.turn, 0); assert.equal(match.round, 1);
    assert.deepEqual(match.actors.map(a => a.energy), energy, 'no turn energy between opportunities');
    assert.equal(match.selectActor(first), false); assert.equal(match.playerActor.id, 2 - first); assert.ok(match.fire(shot));
    assert.equal(match.shotsRemaining, 0); assert.equal(match.fire(shot), false); finish(match);
    assert.equal(match.active, 1); assert.equal(match.turn, 1); assert.equal(match.shotsRemaining, 2);
    assert.equal(match.actors[1].energy, 75); assert.equal(match.actors[3].energy, 75);
    assert.deepEqual(match.shots.map(s => s.actor), [first, 2 - first]);
    assert.equal(match.accuracy.count(0), 2);
    assert.ok(match.lastTrajectories[2]);
}
const ads = flat(); ads.selectActor(2); ads.playerActor.energy = 0;
assert.ok(ads.claimAdShield()); assert.ok(ads.claimAdAmmo('airstrike'));
assert.equal(ads.actors[0].shield, 0); assert.equal(ads.actors[0].ammo.airstrike, 0);
assert.equal(ads.playerActor.shield, 35); assert.equal(ads.playerActor.energy, 0);
assert.ok(ads.fire({ ...shot, weapon: 'airstrike' })); finish(ads);
assert.equal(ads.selectActor(2), false); assert.equal(ads.playerActor.id, 0);
ads.selectActor(0); assert.ok(ads.canClaimAdShield);
for (const id of [1, 3]) {
    const bot = flat(); bot.active = 1; bot.phase = 'ai'; bot.selected[1] = id;
    bot.activeActor.energy = 100;
    for (const weapon of ['airstrike', 'napalm', 'drill']) {
        bot.activeActor.ammo[weapon] = 10;
        assert.equal(bot.claimAdAmmo(weapon), false); assert.equal(bot.canFire(weapon), false);
    }
    assert.equal(bot.claimAdShield(), false); assert.equal(bot.useEnergy('shield'), false);
}
// A friendly hit hurts the ally but never grants an enemy-hit reward.
const friendly = flat(); friendly.selectActor(2); friendly.fire(shot);
Object.assign(friendly.projectiles[0], { x: friendly.actors[0].x, y: 575, vx: 0, vy: 0, clearedOwner: true });
finish(friendly); assert.ok(friendly.actors[0].hp < 300);
assert.equal(friendly.hits[0], 0); assert.equal(friendly.accuracy.rate(0), 0);

// New objective modes have their own victory rules, covered by check-variations.mjs.
for (const mode of ['duel', 'squad', 'blitz']) {
    const match = flat(mode);
    assert.equal(match.actors.length, MODES[mode].tanks * 2);
    assert.equal(match.actors[0].hp, MODES[mode].hp);
    for (let n = 0; n < MODES[mode].shots; n++) { assert.ok(match.fire(shot)); finish(match); }
    assert.equal(match.active, 1); assert.equal(match.turn, 1);
    // Simultaneous elimination, partial squad loss, total wipe and half-health revival.
    if (mode === 'squad') {
        match.actors[0].hp = 0; match.tick(); assert.notEqual(match.phase, 'over');
    }
    match.team(0).forEach(a => a.hp = 0); match.tick();
    assert.equal(match.phase, 'over'); assert.equal(match.result, 'lose'); assert.ok(match.canRevive);
    assert.ok(match.revivePlayer()); assert.equal(match.living(0).length, 1);
    assert.equal(match.playerActor.hp, MODES[mode].hp / 2); assert.equal(match.shotsRemaining, mode === 'squad' ? 1 : MODES[mode].shots);
    match.team(0).forEach(a => a.hp = 0); match.tick(); assert.equal(match.canRevive, false);
    const draw = flat(mode); draw.actors.forEach(a => a.hp = 0); draw.tick(); assert.equal(draw.result, 'draw');
    const limited = flat(mode); limited.turn = MODES[mode].rounds * 2 - 1;
    limited.active = 1; limited.phase = 'resolve'; limited.shotsRemaining = 0;
    limited.actors[0].hp -= 1;
    for (let i = 0; i < 60 && limited.phase !== 'over'; i++) limited.tick();
    assert.equal(limited.result, 'lose'); assert.equal(limited.canRevive, false);
}
const survivor = flat(); survivor.actors[0].hp = 0; survivor.tick();
assert.equal(survivor.playerActor.id, 2); assert.equal(survivor.shotsRemaining, 1);
assert.equal(survivor.selectActor(0), false); assert.ok(survivor.fire(shot)); finish(survivor);
assert.equal(survivor.phase, 'ai'); assert.equal(survivor.active, 1);

// Both bot actors, all collision targets and branch simulation use the same full roster.
for (const map of MAPS) {
    const match = new MatchState(map.id, 'normal', 17, 'squad');
    for (const id of [1, 3]) {
        const actor = match.actors[id], target = match.actors[2];
        const solver = new AimSolver(actor, target, match.terrain, 'normal', match.actors);
        for (let i = 0; i < 1000 && !solver.done; i++) solver.work(4);
        assert.ok(solver.done);
        const chosen = solver.select(true, .5);
        const predicted = evaluateShot(actor, target, match.terrain, chosen, match.actors);
        const live = new MatchState(map.id, 'normal', 17, 'squad'); live.active = 1; live.phase = 'ai'; live.selected[1] = id;
        live.fire(chosen); finish(live);
        assert.equal(live.hits[1] > 0, predicted.hit, `${map.id}/${id}: full-roster prediction parity`);
    }
    match.fire(shot); finish(match); match.fire(shot); finish(match);
    const start = match.shots.length;
    for (let tick = 0; tick < 4000 && match.active === 1 && match.phase !== 'over'; tick++) { match.think(); match.tick(); match.drainEvents(); }
    assert.equal(match.active, 0, `${map.id}: bot must finish both opportunities`);
    assert.equal(match.shots.length - start, 2);
    assert.ok(match.shots.slice(start).every(s => teamOf(s.actor) === 1));
}
console.log(`PASS: 300 nonrepeating rotations; 384 safe squad spawns / ${layouts} layouts; selected/repeated shooters; team turns; energy/ads; ally damage; 3-mode win/draw/revive/limits; four-actor AI parity and six-map bot double shots.`);
