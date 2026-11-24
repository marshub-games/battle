import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const editor = process.env.COCOS_CREATOR_EXE ?? resolve(process.env.ProgramData ?? 'C:/ProgramData', 'cocos/editors/Creator/3.8.8/CocosCreator.exe');
const compiler = resolve(dirname(editor), 'resources/app.asar.unpacked/node_modules/typescript/lib/tsc.js');
assert.ok(existsSync(compiler), 'Set COCOS_CREATOR_EXE to the installed Creator executable.');
const output = resolve(root, 'temp/map-check');
mkdirSync(output, { recursive: true });
const compile = spawnSync(process.execPath, [compiler, 'assets/scripts/core/MatchState.ts', '--outDir', output,
    '--target', 'ES2020', '--module', 'commonjs', '--skipLibCheck'], { cwd: root, stdio: 'inherit', windowsHide: true });
assert.equal(compile.status, 0, 'Compile the actual simulation before checking maps.');
const require = createRequire(import.meta.url);
const { MAPS } = require(resolve(output, 'config/maps.js'));
const { MatchState } = require(resolve(output, 'core/MatchState.js'));
const { BODY_H, BODY_W, WORLD_W, CELL, DT } = require(resolve(output, 'config/balance.js'));
const { TerrainGrid, bodyOverlap, supported } = require(resolve(output, 'terrain/TerrainGrid.js'));
const { beginJump, stepActor } = require(resolve(output, 'combat/CharacterSystem.js'));
const { walkCandidate } = require(resolve(output, 'ai/TacticalPlanner.js'));
const { simulateShot } = require(resolve(output, 'combat/Ballistics.js'));

const previews = [];
let checked = 0;
for (const map of MAPS) {
    assert.equal(map.points[0][0], 0);
    assert.equal(map.points.at(-1)[0], WORLD_W);
    for (let i = 1; i < map.points.length; i++) assert.ok(map.points[i][0] > map.points[i - 1][0]);
    const names = new Set(map.positions.map(([name]) => name));
    assert.equal(names.size, map.positions.length);
    for (const layout of map.layouts) {
        assert.ok(layout.spawns[1] > layout.spawns[0]);
        for (const x of layout.spawns) assert.ok(map.positions.some(position => position[1] === x), map.id + ': unregistered spawn');
    }
    const examples = new Map();
    for (let seed = 0; seed < 64; seed++) {
        const match = new MatchState(map.id, 'normal', seed);
        const terrain = match.terrain;
        examples.set(terrain.layoutName, match);
        for (const [name, x] of map.positions) {
            const y = terrain.spawnY(x);
            assert.ok(y > BODY_H && y < 1200, `${map.id}/${name}: unexpected landing height ${y}`);
            assert.ok(!bodyOverlap(terrain, x, y) && supported(terrain, x, y));
            // A usable shelf must fit the entire tank with headroom and support at both tracks.
            for (const dx of [-BODY_W / 2 + 4, BODY_W / 2 - 4]) assert.ok(terrain.solid(x + dx, y + CELL), `${map.id}/${name}: narrow shelf`);
            assert.ok(!bodyOverlap(terrain, x, y - 40), `${map.id}/${name}: no headroom`);
        }
        for (const actor of match.actors) {
            const ghost = { ...actor, ammo: { ...actor.ammo } };
            for (let tick = 0; tick < 120; tick++) stepActor(ghost, terrain, DT);
            assert.equal(ghost.hp, actor.hp, `${map.id}: spawn falls or takes damage`);
            assert.ok(ghost.grounded && Math.abs(ghost.y - actor.y) < CELL);
            assert.ok([-1, 1].some(direction => walkCandidate(actor, match.actors[1 - actor.id], terrain, direction, 1)),
                `${map.id}/${terrain.layoutName}: no safe 80-unit walk from spawn`);
        }
        checked++;
    }
    assert.equal(examples.size, map.layouts.length, `${map.id}: some layouts never selected`);
    const repeated = new TerrainGrid(map.id, 1729);
    const identical = new TerrainGrid(map.id, 1729);
    assert.deepEqual(repeated.spawnX, identical.spawnX);
    assert.deepEqual(repeated.data, identical.data, 'same seed must reproduce terrain');
    assert.notDeepEqual(repeated.data, new TerrainGrid(map.id, 1730).data, 'regeneration must vary terrain detail');

    for (const match of examples.values()) {
        const solutions = [];
        for (const actor of match.actors) {
            const target = match.actors[1 - actor.id];
            let hit = null;
            // Search real collisions, not a free-space range estimate.
            for (let angle = 20; angle <= 80 && !hit; angle += 2) {
                for (let power = 40; power <= 100; power += 2) {
                    const shot = { weapon: 'shell', angle, power, direction: actor.id === 0 ? 1 : -1 };
                    if (simulateShot(actor, shot, match.terrain, match.actors).some(e => e.direct === target.id)) { hit = shot; break; }
                }
            }
            assert.ok(hit, `${map.id}/${match.terrain.layoutName}: actor ${actor.id} cannot hit opponent with a normal shell`);
            solutions.push(`${hit.angle}deg/${hit.power}%`);
        }
        console.log(`${map.id} / ${match.terrain.layoutName}: ${match.terrain.spawnX.join(' vs ')}; shell solutions ${solutions.join(' | ')}`);
    }
    const terrain = repeated;
    const cellsBefore = terrain.data.reduce((count, cell) => count + Number(cell !== 0), 0);
    const spawnY = terrain.spawnY(terrain.spawnX[0]);
    assert.ok(terrain.carve(terrain.spawnX[0], spawnY + 20, 120) > 0);
    assert.ok(terrain.data.reduce((count, cell) => count + Number(cell !== 0), 0) < cellsBefore);

    // Stone pillars are positioned within the existing aimed jump's range.
    if (map.id === 'grove') {
        const grid = new TerrainGrid(map.id, 1729);
        const source = new MatchState(map.id).actors[0];
        for (const [from, to] of [[680,1000],[1000,1280],[1280,1600],[2520,2200],[2200,1920],[1920,1600]]) {
            let landed = false;
            for (let angle = 30; angle <= 80 && !landed; angle += 5) for (let power = 60; power <= 100 && !landed; power += 5) {
                const actor = { ...source, x: from, y: grid.spawnY(from), hp: 300, motion: null, grounded: true, vy: 0 };
                beginJump(actor, to > from ? 1 : -1, { angle, power });
                for (let tick = 0; tick < 240 && !actor.grounded && actor.hp > 0; tick++) stepActor(actor, grid);
                landed = actor.grounded && actor.hp === 300 && Math.abs(actor.x - to) < 75 && Math.abs(actor.y - grid.spawnY(to)) < CELL;
            }
            assert.ok(landed, `grove: jump ${from} -> ${to} not reachable`);
        }
    }
    const previewGrid = new TerrainGrid(map.id, 1729);
    const previewRows = 330;
    previews.push({ ...map, cols: previewGrid.cols, rows: previewRows,
        data: Buffer.from(previewGrid.data.subarray(0, previewRows * previewGrid.cols)).toString('base64'),
        positions: map.positions.map(([name, x]) => ({ name, x, y: previewGrid.spawnY(x) })),
        spawnX: previewGrid.spawnX, layoutName: previewGrid.layoutName });
}
writeFileSync(resolve(output, 'previews.json'), JSON.stringify(previews));
console.log(`PASS: ${checked} seeded matches, every authored layout, stable spawns, walk exits, two-way firing solutions, destructibility and pillar jumps.`);
