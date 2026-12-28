import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const editor = process.env.COCOS_CREATOR_EXE ?? resolve(process.env.ProgramData ?? 'C:/ProgramData', 'cocos/editors/Creator/3.8.8/CocosCreator.exe');
const compiler = resolve(dirname(editor), 'resources/app.asar.unpacked/node_modules/typescript/lib/tsc.js');
const output = resolve(root, 'temp/ai-check');
mkdirSync(output, { recursive: true });
assert.equal(spawnSync(process.execPath, [compiler, 'assets/scripts/core/MatchState.ts', '--outDir', output,
    '--target', 'ES2020', '--module', 'commonjs', '--skipLibCheck'], { cwd: root, stdio: 'inherit', windowsHide: true }).status, 0);
const require = createRequire(import.meta.url);
const { MatchState } = require(resolve(output, 'core/MatchState.js'));
const { AdaptiveAccuracy } = require(resolve(output, 'ai/AdaptiveAccuracy.js'));
const { AimSolver, evaluateShot } = require(resolve(output, 'ai/AimSolver.js'));
const { SeededRandom } = require(resolve(output, 'core/SeededRandom.js'));
const { WEAPONS, WEAPON_IDS } = require(resolve(output, 'config/weapons.js'));
const { MAPS } = require(resolve(output, 'config/maps.js'));
const { CELL } = require(resolve(output, 'config/balance.js'));

function flat() {
    const match = new MatchState('dunes');
    match.terrain.data.fill(0);
    match.terrain.data.fill(1, 600 / CELL * match.terrain.cols);
    match.terrain.originalSurface.fill(600);
    match.actors.forEach((a, i) => Object.assign(a, { x: 400 + i * 600, y: 600, fallStart: 600, energy: 100 }));
    return match;
}
function solve(match, actor = 1, difficulty = 'normal') {
    const solver = new AimSolver(match.actors[actor], match.actors[1 - actor], match.terrain, difficulty);
    for (let i = 0; i < 1000 && !solver.done; i++) solver.work(4);
    assert.ok(solver.done && solver.evaluated <= 180, 'bounded solver');
    return solver;
}
function finish(match) {
    for (let tick = 0; tick < 2400 && ['flight', 'resolve'].includes(match.phase); tick++) {
        match.tick(); match.drainEvents();
    }
    assert.ok(!['flight', 'resolve'].includes(match.phase), 'shot must finish');
}

// Long-run matching, deterministic replay, cold start, and adaptation to improving/declining play.
for (const difficulty of ['normal', 'easy']) for (const rate of [0, .25, .5, .75, 1]) {
    let hits = 0, total = 0;
    for (let seed = 1; seed <= 80; seed++) {
        const accuracy = new AdaptiveAccuracy(), random = new SeededRandom(seed);
        for (let i = 0; i < 100; i++) {
            accuracy.record(0, i % 4 < rate * 4);
            const hit = accuracy.chooseHit(difficulty, random);
            accuracy.record(1, hit);
            if (i >= 12) { hits += Number(hit); total++; }
        }
    }
    assert.ok(Math.abs(hits / total - rate) < .065, `${difficulty}/${rate}: ${hits / total}`);
    console.log(`${difficulty}: player ${rate * 100}%, bot ${(hits / total * 100).toFixed(1)}% (seeded controller trials)`);
}
function changing(seed) {
    const accuracy = new AdaptiveAccuracy(), random = new SeededRandom(seed), result = [];
    for (const rate of [0, 1, 0]) {
        let hits = 0;
        for (let i = 0; i < 32; i++) {
            accuracy.record(0, !!rate);
            const hit = accuracy.chooseHit('normal', random); accuracy.record(1, hit);
            if (i >= 8) hits += Number(hit);
        }
        result.push(hits / 24);
    }
    assert.equal(accuracy.count(0), 8); assert.equal(accuracy.rate(0), 0);
    return result;
}
assert.deepEqual(changing(73), changing(73), 'same seed and history replay');
for (let seed = 1; seed <= 40; seed++) {
    const rates = changing(seed);
    assert.ok(rates[0] < .15 && rates[1] > .85 && rates[2] < .15, `adapts after window changes: ${rates}`);
}

// Actual live shots verify the probability controller + solver + damage pipeline together.
const flatSolver = solve(flat());
for (const rate of [0, .25, .5, .75, 1]) {
    const accuracy = new AdaptiveAccuracy(), random = new SeededRandom(650 + rate * 100);
    let hits = 0;
    for (let i = 0; i < 120; i++) {
        accuracy.record(0, i % 4 < rate * 4);
        const wantHit = accuracy.chooseHit('normal', random);
        const shot = flatSolver.select(wantHit, random.next());
        const match = flat(); match.active = 1; match.phase = 'ai';
        assert.ok(match.fire(shot)); finish(match);
        const hit = match.hits[1] > 0;
        assert.equal(hit, wantHit, 'chosen flat-ground trajectory must have the intended live result');
        assert.equal(match.accuracy.count(1), 1);
        assert.equal(match.accuracy.rate(1), Number(hit));
        accuracy.record(1, hit); hits += Number(hit);
    }
    assert.ok(Math.abs(hits / 120 - rate) < .10, `live rate mismatch ${rate}: ${hits / 120}`);
    console.log(`Live physics: player ${rate * 100}%, bot ${(hits / 120 * 100).toFixed(1)}% / 120 shots`);
}

// Every authored layout: high/low ground, cover, and both difficulty settings.
let layouts = 0, availableHits = 0, maxCpu = 0;
for (const map of MAPS) {
    const seeds = new Map();
    for (let seed = 0; seed < 64 && seeds.size < map.layouts.length; seed++) {
        const match = new MatchState(map.id, 'normal', seed);
        seeds.set(match.terrain.layoutName, seed);
    }
    assert.equal(seeds.size, map.layouts.length);
    for (const seed of seeds.values()) for (const difficulty of ['normal', 'easy']) {
        const base = new MatchState(map.id, difficulty, seed);
        base.actors[1].energy = 100;
        // Even corrupted/injected inventory cannot enter the solver's allowed weapon set.
        for (const weapon of WEAPON_IDS) if (WEAPONS[weapon].adAmmo) base.actors[1].ammo[weapon] = 99;
        const solver = solve(base, 1, difficulty); maxCpu = Math.max(maxCpu, solver.cpuMs);
        for (const wantHit of [false, true]) for (const variation of [0, .5, .99]) {
            const shot = solver.select(wantHit, variation);
            assert.ok(!WEAPONS[shot.weapon].adAmmo);
            const predicted = evaluateShot(base.actors[1], base.actors[0], base.terrain, shot);
            if (!wantHit) assert.equal(predicted.hit, false, `${map.id}: a safe miss must be available`);
            if (wantHit && variation === 0 && predicted.hit) availableHits++;
            const live = new MatchState(map.id, difficulty, seed);
            live.actors[1].energy = 100; live.active = 1; live.phase = 'ai';
            assert.ok(live.fire(shot)); finish(live);
            assert.equal(live.hits[1] > 0, predicted.hit, `${map.id}: live selection parity`);
        }
        layouts++;
    }
}
assert.ok(availableHits >= layouts * .85, `hit search coverage ${availableHits}/${layouts}`);
console.log(`PASS: ${layouts} layout/difficulty cases; ${availableHits} found hit routes; maximum solver CPU ${maxCpu.toFixed(1)} ms.`);

// Match lifecycle and multi-projectile accounting (including player-only ad ammo).
for (const weapon of WEAPON_IDS) {
    const match = flat();
    if (WEAPONS[weapon].adAmmo) match.claimAdAmmo(weapon);
    const shot = { weapon, direction: 1, angle: 45, power: 40 };
    assert.ok(match.fire(shot)); assert.equal(match.accuracy.count(0), 0, 'do not count unresolved shots');
    match.paused = true; match.tick(); assert.equal(match.accuracy.count(0), 0);
    match.paused = false; finish(match);
    assert.equal(match.accuracy.count(0), 1, `${weapon}: only one result per launch`);
    assert.equal(match.accuracy.rate(0), match.hits[0]);
}
const death = flat(); death.actors[0].hp = 0; death.phase = 'resolve'; finish(death);
assert.equal(death.accuracy.count(0), 0, 'death without firing is not a miss');
death.accuracy.record(0, true); assert.ok(death.revivePlayer());
assert.equal(death.accuracy.rate(0), 1, 'revive preserves current-match history');
assert.equal(new MatchState().accuracy.count(0), 0, 'new match resets history');

// Exercise normal bot turn entry and low HP behavior, not just direct fire helpers.
for (const map of MAPS) {
    const match = new MatchState(map.id); match.active = 1; match.phase = 'ai'; match.actors[1].hp = 80;
    match.accuracy.record(0, true);
    for (let tick = 0; tick < 3000 && match.phase !== 'aim' && match.phase !== 'over'; tick++) {
        match.think(); match.tick(); match.drainEvents();
        assert.equal(match.actors[1].shield, 0, 'low HP/hit reaction must not grant a shield');
    }
    assert.ok(match.phase === 'aim' || match.phase === 'over', `${map.id}: bot stuck`);
    for (const { shot } of match.shots) assert.ok(!WEAPONS[shot.weapon].adAmmo);
    assert.equal(match.accuracy.count(1), match.shots.length);
}
console.log('PASS: adaptive rates, changing skill, live trajectories, ad exclusion, completed-shot accounting, pause, revival, reset and six-map bot turns.');
