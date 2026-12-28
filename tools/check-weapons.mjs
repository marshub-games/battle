import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const editor = process.env.COCOS_CREATOR_EXE ?? resolve(process.env.ProgramData ?? 'C:/ProgramData', 'cocos/editors/Creator/3.8.8/CocosCreator.exe');
const compiler = resolve(dirname(editor), 'resources/app.asar.unpacked/node_modules/typescript/lib/tsc.js');
assert.ok(existsSync(compiler), 'Set COCOS_CREATOR_EXE to the installed Creator executable.');
const output = resolve(root, 'temp/weapon-check');
mkdirSync(output, { recursive: true });
const compile = spawnSync(process.execPath, [compiler, 'assets/scripts/core/MatchState.ts', '--outDir', output,
    '--target', 'ES2020', '--module', 'commonjs', '--skipLibCheck'], { cwd: root, stdio: 'inherit', windowsHide: true });
assert.equal(compile.status, 0);
const require = createRequire(import.meta.url);
const { MatchState } = require(resolve(output, 'core/MatchState.js'));
const { DT, CELL, WORLD_W, ENERGY } = require(resolve(output, 'config/balance.js'));
const { WEAPONS, WEAPON_IDS, blastProfile, terrainBlasts, weaponEnergy } = require(resolve(output, 'config/weapons.js'));
const { createProjectiles, advanceProjectile, impactProjectiles, simulateShot } = require(resolve(output, 'combat/Ballistics.js'));
const { criticalMultiplier, explosionDamage, shieldedDamage } = require(resolve(output, 'combat/DamageSystem.js'));
const { AimSolver, scoreShot } = require(resolve(output, 'ai/AimSolver.js'));
const { MAPS } = require(resolve(output, 'config/maps.js'));
const near = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-6, `${message}: ${a} != ${b}`);

function scene(reverse = false) {
    const match = new MatchState('dunes', 'normal', 1729);
    match.terrain.data.fill(0);
    match.terrain.data.fill(1, 600 / CELL * match.terrain.cols);
    match.terrain.originalSurface.fill(600);
    match.actors.forEach((a, i) => Object.assign(a, { x: (reverse ? 1 - i : i) * 600 + 400, y: 600,
        fallStart: 600, energy: 100, shield: 20, hp: 300, grounded: true, vy: 0, motion: null }));
    return match;
}
function projectile(weapon, overrides = {}) {
    return { weapon, x: 1600, y: 500, vx: 100, vy: 200, age: 0, active: true, owner: 0, clearedOwner: true, ...overrides };
}
function run(p, ground, actors, limit = 600) {
    const impacts = [];
    for (let tick = 0; tick < limit && p.active; tick++) {
        const e = advanceProjectile(p, ground, actors);
        if (e) impacts.push(e);
    }
    assert.ok(!p.active, `${p.weapon} failed to terminate`);
    return impacts;
}
const ground = { solid: (x, y) => x >= 0 && x < WORLD_W && y >= 600 };
const farActors = scene().actors;
const shot = { weapon: 'shell', angle: 45, power: 40, direction: 1 };

// Preserve ballistics; drill now starts empty and uses ad ammo with no player energy cost.
for (const [id, expected] of Object.entries({ shell: [30,60,120,Infinity,0,880], drill: [38,80,100,0,0,820] })) {
    assert.deepEqual(['damage','radius','crater','ammo','energy','speed'].map(key => WEAPONS[id][key]), expected);
}
const shell = createProjectiles(farActors[0], shot)[0];
near(shell.vx, (150 + 880 * .4) / Math.sqrt(2), 'normal shell velocity');
assert.equal(run(shell, ground, farActors).length, 1);
const drill = projectile('drill', { x: 1600, y: 500, vx: 0, vy: 400 });
let entry = null, end = null, drillDistance = 0;
for (let i = 0; i < 600 && drill.active; i++) {
    const before = drill.drillRemaining;
    const e = advanceProjectile(drill, ground, farActors, DT, (x, y, radius) => assert.equal(radius, 12));
    if (before === undefined && drill.drillRemaining !== undefined) entry = { x: drill.x, y: drill.y };
    if (before !== undefined) drillDistance += before - drill.drillRemaining;
    if (e) end = e;
}
assert.ok(entry && end); near(drillDistance, 240, 'drill underground distance');
near(end.y - entry.y, 240, 'drill path');

const spread = createProjectiles(farActors[0], { ...shot, weapon: 'scatter' });
assert.equal(spread.length, 3);
assert.ok(spread[0].vx > spread[1].vx && spread[1].vx > spread[2].vx);
const mirror = createProjectiles(farActors[0], { ...shot, weapon: 'scatter', direction: -1 });
spread.forEach((p, i) => { near(p.vx, -mirror[i].vx, 'scatter mirror'); near(p.vy, mirror[i].vy, 'scatter elevation'); });
for (const angle of [5, 85]) {
    const extreme = createProjectiles(farActors[0], { ...shot, angle, weapon: 'scatter' });
    assert.equal(new Set(extreme.map(p => p.vx)).size, 3, 'extreme aim must not overlap scatter pellets');
}

const grenade = projectile('grenade', { fuse: 4 });
const grenadeHits = run(grenade, ground, farActors);
assert.equal(grenadeHits.length, 1);
near(grenade.age, 4, 'grenade fuse'); assert.ok(grenade.bounces > 0);
const ricochet = projectile('ricochet');
assert.equal(run(ricochet, ground, farActors).length, 1);
assert.equal(ricochet.bounces, 2);
for (const fixture of [
    { solid: (x, y) => x >= 500, p: { x: 480, y: 300, vx: 300, vy: 0 }, axis: 'vx', sign: -1 },
    { solid: (x, y) => y <= 200, p: { x: 1600, y: 220, vx: 0, vy: -300 }, axis: 'vy', sign: 1 },
    { solid: (x, y) => y >= 600 + (x - 1600) * .5, p: { x: 1600, y: 580, vx: 200, vy: 400 }, axis: 'vy', sign: -1 },
]) {
    const p = projectile('ricochet', fixture.p);
    for (let i = 0; i < 60 && !p.bounces; i++) advanceProjectile(p, fixture, farActors);
    assert.equal(p.bounces, 1); assert.ok(p[fixture.axis] * fixture.sign > 0, 'reflection normal');
}

const sticky = projectile('sticky');
let attachedAge;
for (let i = 0; i < 120 && !sticky.resting; i++) advanceProjectile(sticky, ground, farActors);
assert.ok(sticky.resting); attachedAge = sticky.age;
const anchor = { x: sticky.x, y: sticky.y };
const stickyHits = run(sticky, ground, farActors);
assert.equal(stickyHits.length, 1);
near(sticky.age - attachedAge, 1.1, 'sticky contact fuse');
near(stickyHits[0].x, anchor.x, 'sticky stays anchored');
const attached = projectile('sticky', { x: 940, y: 570, vx: 500, vy: 0 });
const mobileActors = scene().actors;
for (let i = 0; i < 30 && !attached.attached; i++) advanceProjectile(attached, ground, mobileActors);
assert.equal(attached.attached?.actor, 1);
mobileActors[1].x += 100;
advanceProjectile(attached, ground, mobileActors);
near(attached.x, mobileActors[1].x + attached.attached.dx, 'sticky follows moving actor');
assert.equal(run(attached, ground, mobileActors)[0].direct, 1);
const lateSticky = projectile('sticky', { age: 7.9, y: 594, resting: true, fuse: 1.1, vx: 0, vy: 0 });
assert.equal(run(lateSticky, ground, farActors).length, 1, 'a late attachment must finish its fuse');

const cluster = projectile('cluster', { x: 1600, y: 595 });
const clusterImpact = { x: 1600, y: 595, weapon: 'cluster' };
const fragments = impactProjectiles(cluster, clusterImpact);
assert.equal(fragments.length, 5);
assert.ok(fragments.every(p => p.stage === 'fragment'));
for (const fragment of fragments) {
    const e = run(fragment, ground, farActors)[0];
    assert.ok(e); assert.equal(blastProfile(e).damage, 14);
    assert.equal(impactProjectiles(fragment, e).length, 0, 'clusters must not recursively split');
}
const fire = projectile('napalm', { stage: 'flame', x: 1600, y: 594, vx: 0, vy: 0, pulses: 3 });
const burns = run(fire, ground, farActors);
assert.equal(burns.length, 3);
for (const burn of burns) { assert.equal(blastProfile(burn).damage, 7); assert.equal(terrainBlasts(burn).length, 0); }
const marker = { x: 1600, y: 595, weapon: 'airstrike' };
assert.equal(explosionDamage(marker, { ...farActors[1], x: 1600 }, ground), 0);
const bombs = impactProjectiles(projectile('airstrike'), marker);
assert.equal(bombs.length, 5);
const roof = { solid: (x, y) => y >= 600 || (y >= 200 && y <= 240) };
for (const bomb of bombs) {
    const e = run(bomb, roof, farActors)[0];
    assert.ok(e.y < 200, 'airstrike must hit overhead cover before tanks');
    assert.equal(blastProfile(e).damage, 22);
}

// Compare all live explosions and damage with the AI simulator, in both directions.
for (const weapon of WEAPON_IDS) for (const reverse of [false, true]) {
    const match = scene(reverse);
    if (WEAPONS[weapon].adAmmo) assert.ok(match.claimAdAmmo(weapon));
    const fireShot = { ...shot, weapon, direction: reverse ? -1 : 1 };
    const beforeData = match.terrain.data.slice();
    const beforeActors = structuredClone(match.actors);
    const predictionRandom = new match.random.constructor(match.random.seed);
    let predictedActors;
    const predicted = simulateShot(match.actors[0], fireShot, match.terrain, match.actors, (e, t, actors) => {
        for (const a of actors) {
            const base = explosionDamage(e, a, t);
            const scale = base > 0 && a.id % 2 === 1 ? criticalMultiplier(predictionRandom) : 1;
            const hit = shieldedDamage(Math.round(base * scale), a.shield);
            a.shield -= hit.absorbed; a.hp = Math.max(0, a.hp - hit.damage);
        }
        predictedActors = actors;
    }).filter(e => blastProfile(e).radius > 0);
    assert.deepEqual(match.terrain.data, beforeData, 'prediction must not carve real ground');
    assert.deepEqual(match.actors, beforeActors, 'prediction must not move or damage real actors');
    const ammo = match.actors[0].ammo[weapon];
    assert.ok(match.fire(fireShot));
    assert.equal(match.actors[0].energy, 100 - WEAPONS[weapon].energy);
    assert.equal(match.actors[0].ammo[weapon], ammo === Infinity ? Infinity : ammo - 1);
    assert.equal(match.fire(fireShot), false, 'cannot fire twice in one flight');
    const live = []; let energyEvents = 0;
    for (let tick = 0; tick < 1000 && match.phase === 'flight'; tick++) {
        match.tick();
        for (const event of match.drainEvents()) {
            if (event.type === 'explosion') live.push(event.explosion);
            if (event.type === 'energy') energyEvents++;
        }
    }
    assert.equal(match.phase, 'resolve', `${weapon}: flight must await all child projectiles then finish`);
    assert.equal(live.length, predicted.length, `${weapon}: live/predicted explosion count`);
    live.forEach((e, i) => {
        assert.equal(e.stage, predicted[i].stage);
        near(e.x, predicted[i].x, `${weapon}: impact x`); near(e.y, predicted[i].y, `${weapon}: impact y`);
    });
    if (predictedActors) for (const a of match.actors) {
        assert.equal(a.hp, predictedActors[a.id].hp, `${weapon}: live/predicted HP`);
        assert.equal(a.shield, predictedActors[a.id].shield, `${weapon}: live/predicted shield`);
    }
    assert.ok(energyEvents <= 1 && match.hits[0] <= 1, 'one reward per shot, including fire pulses and clusters');
    const expectedEnergy = Math.min(ENERGY.max, 100 - WEAPONS[weapon].energy + (match.hits[0] ? ENERGY.perHit : 0));
    assert.equal(match.actors[0].energy, expectedEnergy);
    for (let i = 0; i < 600 && match.phase === 'resolve'; i++) match.tick();
    assert.ok(match.phase === 'ai' || match.phase === 'over', `${weapon}: resolution must finish`);
    console.log(`${weapon} ${reverse ? 'left' : 'right'}: ${live.length} detonations; live/AI agree`);
}
const aiMatch = scene();
for (const weapon of WEAPON_IDS) assert.ok(Number.isFinite(scoreShot(aiMatch.actors[1], aiMatch.actors[0], aiMatch.terrain, { ...shot, weapon, direction: -1 })));
const solver = new AimSolver(aiMatch.actors[1], aiMatch.actors[0], aiMatch.terrain, 'normal');
for (let i = 0; i < 1000 && !solver.done; i++) solver.work(4);
assert.ok(solver.done && Number.isFinite(solver.bestScore));
assert.ok(aiMatch.actors[1].energy >= weaponEnergy(solver.best.weapon, 1));
console.log(`AI evaluated ${solver.evaluated} candidates in ${solver.cpuMs.toFixed(1)} ms, selected ${solver.best.weapon}.`);
let mapShots = 0;
for (const map of MAPS) for (const weapon of WEAPON_IDS) for (const seed of [17, 1729]) {
    const match = new MatchState(map.id, 'normal', seed);
    match.actors[0].energy = 100;
    if (WEAPONS[weapon].adAmmo) assert.ok(match.claimAdAmmo(weapon));
    assert.ok(match.fire({ weapon, angle: seed === 17 ? 35 : 70, power: 90, direction: 1 }));
    for (let tick = 0; tick < 1800 && (match.phase === 'flight' || match.phase === 'resolve'); tick++) {
        match.tick();
        assert.ok(match.projectiles.length <= 6, 'bounded secondary projectile count');
        for (const p of match.projectiles) assert.ok(Number.isFinite(p.x + p.y + p.vx + p.vy));
        for (const a of match.actors) assert.ok(a.hp >= 0 && a.energy >= 0 && Number.isFinite(a.x + a.y));
        match.drainEvents();
    }
    assert.ok(match.phase === 'ai' || match.phase === 'over', `${map.id}/${weapon}: stuck turn`);
    mapShots++;
}
console.log(`PASS: ${mapShots} live shots across all six authored maps, including high/low arcs and terrain destruction.`);
console.log('PASS: preserved weapons, ricochets, fuses, attached targets, split limits, burn pulses, overhead cover, 18 live/AI parity scenarios, ammo/energy, turn completion and AI selection.');
