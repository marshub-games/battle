import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const editor = process.env.COCOS_CREATOR_EXE ?? resolve(process.env.ProgramData ?? 'C:/ProgramData', 'cocos/editors/Creator/3.8.8/CocosCreator.exe');
const tsRoot = resolve(dirname(editor), 'resources/app.asar.unpacked/node_modules/typescript/lib');
const output = resolve(root, 'temp/trajectory-check');
mkdirSync(output, { recursive: true });
assert.equal(spawnSync(process.execPath, [resolve(tsRoot, 'tsc.js'), 'assets/scripts/core/MatchState.ts', '--outDir', output,
    '--target', 'ES2020', '--module', 'commonjs', '--skipLibCheck'], { cwd: root, stdio: 'inherit', windowsHide: true }).status, 0);
const require = createRequire(import.meta.url);
const { MatchState } = require(resolve(output, 'core/MatchState.js'));
const { ShotTraceRecorder } = require(resolve(output, 'combat/ShotTrace.js'));
const { WEAPON_IDS, WEAPONS } = require(resolve(output, 'config/weapons.js'));
const { CELL } = require(resolve(output, 'config/balance.js'));
function flat() {
    const match = new MatchState('dunes');
    match.terrain.data.fill(0); match.terrain.data.fill(1, 600 / CELL * match.terrain.cols);
    match.terrain.originalSurface.fill(600);
    match.actors.forEach((a, i) => Object.assign(a, { x: 400 + 600 * i, y: 600, fallStart: 600, energy: 100 }));
    return match;
}
const pointKey = p => `${p.x}:${p.y}`;
const shell = { weapon: 'shell', angle: 45, power: 40, direction: 1 };
function flight(match) {
    for (let i = 0; i < 1800 && match.phase === 'flight'; i++) match.tick();
    assert.equal(match.phase, 'resolve');
}
for (const weapon of WEAPON_IDS) for (const direction of [-1, 1]) {
    const match = flat();
    if (WEAPONS[weapon].adAmmo) assert.ok(match.claimAdAmmo(weapon));
    assert.ok(match.fire({ ...shell, weapon, direction }));
    const recorded = new Map();
    const sample = () => match.projectiles.forEach(p => {
        if (!recorded.has(p)) recorded.set(p, new Set());
        recorded.get(p).add(pointKey(p));
    });
    sample();
    match.paused = true; match.tick(); assert.equal(match.lastTrajectories[0], null); match.paused = false;
    for (let i = 0; i < 1800 && match.phase === 'flight'; i++) {
        assert.equal(match.lastTrajectories[0], null, 'do not replace history before all child projectiles finish');
        match.tick(); sample();
    }
    assert.equal(match.phase, 'resolve');
    const trace = match.lastTrajectories[0];
    assert.equal(trace.actor, 0); assert.equal(trace.shot.weapon, weapon);
    assert.equal(trace.paths.length, recorded.size, 'separate paths for each projectile, never connect branches');
    const all = [...recorded.entries()];
    trace.paths.forEach((path, i) => {
        const [projectile, samples] = all[i];
        assert.ok(path.points.length > 1 && path.points.length <= 256);
        path.points.forEach(point => assert.ok(samples.has(pointKey(point)), 'every point is an actual physics position'));
        assert.equal(pointKey(path.points[0]), samples.values().next().value, 'preserve launch/child spawn');
        assert.equal(pointKey(path.points.at(-1)), pointKey(projectile), 'preserve final position');
        if (path.impact) assert.equal(pointKey(path.impact), pointKey(projectile));
    });
    const snapshot = JSON.stringify(trace);
    match.terrain.carve(800, 600, 300); match.actors[0].x += 80;
    for (let i = 0; i < 600 && match.phase === 'resolve'; i++) match.tick();
    assert.equal(JSON.stringify(match.lastTrajectories[0]), snapshot, 'terrain destruction/movement/turn change cannot alter history');
}
const match = flat(); match.fire(shell); flight(match);
const first = match.lastTrajectories[0];
for (let i = 0; i < 600 && match.phase === 'resolve'; i++) match.tick();
assert.ok(match.fire({ ...shell, direction: -1 })); flight(match);
assert.equal(match.lastTrajectories[0], first, 'bot must not overwrite player reference');
const botTrace = match.lastTrajectories[1];
for (let i = 0; i < 600 && match.phase === 'resolve'; i++) match.tick();
assert.equal(match.fire({ ...shell, angle: NaN }), false);
assert.equal(match.lastTrajectories[0], first, 'failed fire preserves history');
assert.ok(match.fire({ ...shell, angle: 65 }));
assert.equal(match.lastTrajectories[0], first, 'previous shot stays visible during new flight');
flight(match); assert.notEqual(match.lastTrajectories[0], first);
assert.equal(match.lastTrajectories[1], botTrace);
match.actors[0].hp = 0;
for (let i = 0; i < 600 && match.phase === 'resolve'; i++) match.tick();
const beforeRevive = match.lastTrajectories[0];
assert.ok(match.revivePlayer()); assert.equal(match.lastTrajectories[0], beforeRevive);
assert.deepEqual(new MatchState().lastTrajectories, [null, null]);

// Stress bounded sampling without losing the launch or terminal impact.
const projectile = { ...shell, x: 0, y: 0, active: true };
const recorder = new ShotTraceRecorder(0, shell, [projectile]);
for (let i = 1; i <= 10000; i++) { projectile.x = i * 20; recorder.sample(projectile); }
projectile.x += 1; projectile.active = false; recorder.sample(projectile, true, { x: projectile.x, y: 0 });
const path = recorder.trace.paths[0];
assert.ok(path.points.length <= 256); assert.equal(path.points[0].x, 0);
assert.equal(path.points.at(-1).x, projectile.x);

// Exercise actual Cocos drawing code with a command-recording graphics surface.
const ts = require(resolve(tsRoot, 'typescript.js'));
function loadUI(file, dependencies) {
    const mod = { exports: {} };
    vm.runInNewContext(ts.transpileModule(readFileSync(resolve(root, file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText, { exports: mod.exports, require: id => dependencies[id] ?? {} });
    return mod.exports;
}
const { WorldGraphics } = loadUI('assets/scripts/ui/WorldGraphics.ts', { cc: { Color: class {} } });
const { Battlefield } = loadUI('assets/scripts/ui/Battlefield.ts', { '../core/types': require(resolve(output, 'core/types.js')) });
const commands = [], strokes = [];
const graphics = new WorldGraphics({
    moveTo(x, y) { commands.push(['move', x, y]); }, lineTo(x, y) { commands.push(['line', x, y]); },
    stroke() { strokes.push(this.lineWidth); }, circle(x, y, r) { commands.push(['circle', x, y, r]); }, fill() {},
});
graphics.lineStyle(2, 0xffffff);
graphics.dashedPath([{ x: 0, y: 10 }, { x: 4, y: 10 }, { x: 20, y: 10 }], 6, 5);
assert.deepEqual(commands, [['move',0,-10],['line',4,-10],['move',4,-10],['line',6,-10],['move',11,-10],['line',17,-10]]);
assert.equal(strokes.length, 1, 'batch dashed segments into one stroke per path');
const field = Object.create(Battlefield.prototype);
field.graphics = graphics; field.match = match; field.cameraRig = { zoom: 1 };
for (const active of [0, 1]) for (const zoom of [.5, 1, 1.5]) for (const lowQuality of [true, false]) {
    field.match.active = active; field.cameraRig.zoom = zoom; field.lowQuality = lowQuality;
    commands.length = 0; strokes.length = 0;
    field.drawPreviousTrajectory();
    assert.ok(commands.length > 0 && commands.every(c => c.slice(1).every(Number.isFinite)));
    const impacts = match.lastTrajectories[active].paths.filter(p => p.impact);
    const rings = commands.filter(c => c[0] === 'circle' && c[3] === 6 / zoom);
    assert.equal(rings.length, impacts.length, 'visible impact rings at all camera zooms and quality levels');
    impacts.forEach((p, i) => assert.deepEqual(rings[i].slice(1), [p.impact.x, -p.impact.y, 6 / zoom]));
}
field.match = new MatchState(); commands.length = 0; field.drawPreviousTrajectory();
assert.equal(commands.length, 0, 'no invented reference before the first attack');
console.log('PASS: 18 live weapon/direction traces, child paths, exact endpoints, pause, per-side history, replacement, movement/terrain, revival/reset, bounded memory and dashed rendering at three zooms.');
