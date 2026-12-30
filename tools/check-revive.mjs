import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const editor = process.env.COCOS_CREATOR_EXE ?? resolve(process.env.ProgramData ?? 'C:/ProgramData', 'cocos/editors/Creator/3.8.8/CocosCreator.exe');
const compiler = resolve(dirname(editor), 'resources/app.asar.unpacked/node_modules/typescript/lib/tsc.js');
assert.ok(existsSync(compiler), 'Set COCOS_CREATOR_EXE to the installed Creator executable.');
const output = resolve(root, 'temp/revive-check');
mkdirSync(output, { recursive: true });
const compile = spawnSync(process.execPath, [compiler, 'assets/scripts/core/MatchState.ts', 'assets/scripts/core/Rewards.ts', '--outDir', output,
    '--target', 'ES2020', '--module', 'commonjs', '--skipLibCheck'], { cwd: root, stdio: 'inherit', windowsHide: true });
assert.equal(compile.status, 0);
const require = createRequire(import.meta.url);
const { MatchState } = require(resolve(output, 'core/MatchState.js'));
const balance = require(resolve(output, 'config/balance.js'));
const { MAPS } = require(resolve(output, 'config/maps.js'));
const weaponConfig = require(resolve(output, 'config/weapons.js'));
const { bodyOverlap, supported } = require(resolve(output, 'terrain/TerrainGrid.js'));
const { MAX_HP, MAX_ROUNDS, WORLD_H, BODY_W } = balance;

function defeat(match = new MatchState()) {
    match.actors[0].hp = 0;
    match.phase = 'resolve';
    for (let i = 0; i < 60 && match.phase !== 'over'; i++) match.tick();
    assert.equal(match.phase, 'over');
    assert.equal(match.result, 'lose');
    return match;
}
for (const map of MAPS) {
    const match = defeat(new MatchState(map.id, 'normal', 1729));
    assert.equal(match.canRevive, true);
    const ammo = { ...match.actors[0].ammo }, energy = match.actors[0].energy;
    assert.equal(match.revivePlayer(), true);
    assert.equal(match.actors[0].hp, MAX_HP / 2);
    assert.equal(match.active, 0); assert.equal(match.phase, 'aim'); assert.equal(match.result, null);
    assert.equal(match.projectiles.length, 0);
    assert.equal(match.actors[0].energy, energy); assert.deepEqual(match.actors[0].ammo, ammo);
    assert.ok(match.events.every(e => e.type !== 'over'));
    for (let i = 0; i < 120; i++) match.tick();
    assert.equal(match.actors[0].hp, MAX_HP / 2, `${map.id}: safe revival should not cause fall damage`);
    defeat(match); assert.equal(match.canRevive, false); assert.equal(match.revivePlayer(), false);
}
const fallen = new MatchState('grove');
fallen.actors[0].y = WORLD_H + 100;
fallen.actors[0].grounded = false;
defeat(fallen);
assert.ok(fallen.revivePlayer());
assert.ok(supported(fallen.terrain, fallen.actors[0].x, fallen.actors[0].y));
assert.ok(!bodyOverlap(fallen.terrain, fallen.actors[0].x, fallen.actors[0].y));
const occupied = new MatchState();
occupied.actors[0].x = occupied.actors[1].x; occupied.actors[0].y = occupied.actors[1].y;
defeat(occupied); assert.ok(occupied.revivePlayer());
assert.ok(Math.abs(occupied.actors[0].x - occupied.actors[1].x) >= BODY_W);
const declined = defeat(); declined.declineRevive(); assert.equal(declined.revivePlayer(), false);
const alive = new MatchState(); assert.equal(alive.revivePlayer(), false);
for (const hp of [[0, 0], [100, 0], [100, 150]]) {
    const match = new MatchState(); match.actors.forEach((a, i) => a.hp = hp[i]);
    match.turn = MAX_ROUNDS * 2 - 1; match.shotsRemaining = 0; match.phase = 'resolve';
    for (let i = 0; i < 60 && match.phase !== 'over'; i++) match.tick();
    assert.equal(match.canRevive, false, 'draw, victory and round-limit loss are not deaths eligible for revival');
}
const lastTurn = new MatchState(); lastTurn.turn = MAX_ROUNDS * 2 - 1;
defeat(lastTurn); assert.ok(lastTurn.revivePlayer());
assert.ok(lastTurn.fire({ weapon: 'shell', angle: 45, power: 100, direction: -1 }));
for (let i = 0; i < 1800 && ['flight', 'resolve'].includes(lastTurn.phase); i++) lastTurn.tick();
assert.equal(lastTurn.phase, 'ai', 'a final-round revival must allow a complete round');
console.log('PASS: half health, six maps, one revive per match, falls, occupied ground, decline, eligibility and final-round continuation.');

// Fake only the platform and its clock: never grant a production reward without an ad.
const timers = new Map();
const rewardsModule = { exports: {} };
vm.runInNewContext(readFileSync(resolve(output, 'core/Rewards.js'), 'utf8'), {
    exports: rewardsModule.exports,
    setTimeout(fn, ms) { assert.equal(ms, 60000); const key = Symbol(); timers.set(key, fn); return key; },
    clearTimeout(key) { timers.delete(key); },
});
const { Rewards } = rewardsModule.exports;
{
    let now = 100000, timeout, raw, blocked = false;
    const exports = {};
    vm.runInNewContext(readFileSync(resolve(output, 'core/Rewards.js'), 'utf8'), {
        exports, Date: { now: () => now }, setTimeout(fn) { timeout = fn; }, clearTimeout() {},
    });
    const requests = [], notices = [];
    const storage = { getItem: () => raw, setItem(key, value) { if (blocked) throw Error(); raw = value; } };
    const host = { canIUse: name => name === 'getRevisitMissionReward', getRevisitMissionReward: opts => requests.push(opts) };
    let wallet = new exports.Rewards(storage, host);
    const check = () => wallet.checkRevisit(value => notices.push(value));
    const grant = (rewardScene = 'ADD_TO_DESKTOP', canReceiveReward = true) => {
        check(); requests.at(-1).success({ rewardScene, canReceiveReward });
    };
    new exports.Rewards(storage, { ...host, canIUse: () => false }).checkRevisit(check);
    check(); check(); assert.equal(requests.length, 1);
    wallet.cancelCheck(); check(); requests[0].success({ canReceiveReward: true, rewardScene: 'ADD_TO_DESKTOP' });
    timeout(); requests[1].success({ canReceiveReward: true, rewardScene: 'ADD_TO_DESKTOP' });
    grant('unknown'); grant('ADD_TO_DESKTOP', 1); assert.equal(raw, undefined);
    blocked = true; grant(); assert.equal(wallet.packs, 1);
    blocked = false; grant(); requests.at(-1).success({ canReceiveReward: true, rewardScene: 'REVISIT_EDUCATION' });
    wallet = new exports.Rewards(storage, host); grant(); grant('REVISIT_EDUCATION'); grant('REVISIT_EDUCATION');
    assert.deepEqual(notices, ['storage-error', 'claimed', 'claimed']); assert.equal(wallet.packs, 3);
    raw = JSON.stringify({ packs: 7, sidebar: true, shortcut: true });
    wallet = new exports.Rewards(storage, host); grant();
    now += 14 * 86400000 - 1;
    wallet = new exports.Rewards(storage, host); grant('REVISIT_EDUCATION'); assert.equal(wallet.packs, 7);
    now++; grant('REVISIT_EDUCATION'); assert.equal(wallet.packs, 8);
    raw = null; wallet = new exports.Rewards(storage, host); check(); wallet.dispose();
    requests.at(-1).success({ canReceiveReward: true, rewardScene: 'ADD_TO_DESKTOP' }); assert.equal(raw, null);
    console.log('PASS: native revisit eligibility, deduplication, cancellation, timeout, persistence and legacy cooldown.');
}
function rewardFixture(show = () => Promise.resolve(), storageFails = false) {
    let close, error, destroyed = 0, writes = 0, shows = 0;
    const ad = { onClose(fn) { close = fn; }, onError(fn) { error = fn; },
        offClose(fn) { assert.equal(fn, close); }, offError(fn) { assert.equal(fn, error); },
        destroy() { destroyed++; }, show() { shows++; return show(); } };
    const storage = { getItem: () => null, setItem() { writes++; if (storageFails) throw new Error('disk'); } };
    const rewards = new Rewards(storage, { createRewardedVideoAd: () => ad });
    return { rewards, close: value => close(value), fail: () => error(), get destroyed() { return destroyed; },
        get writes() { return writes; }, get shows() { return shows; } };
}
for (const value of [{ isEnded: false }, undefined, {}]) {
    const f = rewardFixture(), promise = f.rewards.watchAd('test-revive', 'revive');
    f.close(value); assert.equal(await promise, 'incomplete'); assert.equal(f.writes, 0);
}
const success = rewardFixture(undefined, true);
const completed = success.rewards.watchAd('test-revive', 'revive');
assert.equal(await success.rewards.watchAd('test-revive', 'revive'), 'busy');
success.close({ isEnded: true }); success.close({ isEnded: true }); success.fail();
assert.equal(await completed, 'rewarded'); assert.equal(success.rewards.packs, 1);
assert.equal(success.writes, 0); assert.equal(success.destroyed, 1);
const energy = rewardFixture(); const energyAd = energy.rewards.watchAd('test-energy');
energy.close({ isEnded: true }); assert.equal(await energyAd, 'rewarded'); assert.equal(energy.rewards.packs, 2);
for (const fail of [() => { throw new Error('show failed'); }, () => Promise.reject(new Error('show failed'))]) {
    const f = rewardFixture(fail); assert.equal(await f.rewards.watchAd('test-revive', 'revive'), 'failed');
}
const error = rewardFixture(); const errorAd = error.rewards.watchAd('test-revive', 'revive'); error.fail();
assert.equal(await errorAd, 'failed');
const timed = rewardFixture(() => new Promise(() => {}));
const timedAd = timed.rewards.watchAd('test-revive', 'revive');
for (const fn of [...timers.values()]) fn();
assert.equal(await timedAd, 'failed'); timed.close({ isEnded: true }); assert.equal(timed.writes, 0);
const disposed = rewardFixture(); const disposedAd = disposed.rewards.watchAd('test-revive', 'revive');
disposed.rewards.dispose(); disposed.close({ isEnded: true }); assert.equal(await disposedAd, 'failed');
const unavailable = new Rewards({ getItem: () => null, setItem() {} }, {});
assert.equal(await unavailable.watchAd('', 'revive'), 'unconfigured');
assert.equal(await unavailable.watchAd('test', 'revive'), 'unavailable');
assert.equal(timers.size, 0, 'all ad timeouts must be removed');
console.log('PASS: completed-only reward, early close, unsupported/missing IDs, duplicate callbacks, errors, timeout, disposal and unchanged energy-pack ads.');

// Exercise the actual controller flow with rendering/audio replaced by recording stubs.
const ts = require(resolve(dirname(compiler), 'typescript.js'));
const uiModule = { exports: {} };
const uiSource = ts.transpileModule(readFileSync(resolve(root, 'assets/scripts/ArcDuel.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, experimentalDecorators: true },
}).outputText;
vm.runInNewContext(uiSource, { exports: uiModule.exports, require: id => ({
    cc: { _decorator: { ccclass: () => cls => cls }, Component: class {} },
    './core/Simulation': { Simulation: class { reset() {} } }, './config/balance': balance,
    './config/platform': { REVIVE_AD_UNIT_ID: 'test-revive', SHIELD_AD_UNIT_ID: 'test-shield', WEAPON_AD_UNIT_ID: 'test-ammo' },
    './config/weapons': weaponConfig,
}[id] ?? {}) });
function controller(purpose = 'revive') {
    const app = new uiModule.exports.ArcDuel();
    let finish, records = 0, draws = 0, calls = 0;
    Object.assign(app, {
        node: { isValid: true }, match: purpose === 'revive' ? defeat() : new MatchState(), screen: purpose === 'revive' ? 'revive' : 'battle', battle: {}, overlay: {},
        aimScales: { cancel() {}, update() {} }, weaponScroll: { stopAutoScroll() {} },
        battlefield: { isOpening: false, isPanning: false, endPan() {}, focusPlayer() {}, render() {} },
        audio: { setMode() {}, setPaused() {}, play() {} },
        rewards: { cancelCheck() { this.cancelled = true; },
            watchAd(id, reward) { assert.equal(id, 'test-' + purpose); assert.equal(reward, purpose); calls++; return new Promise(resolve => finish = resolve); } },
        drawScreen() { draws++; }, refreshHud() {}, notice() {}, recordResult() { records++; },
    });
    return { app, finish: value => finish(value), get records() { return records; }, get draws() { return draws; }, get calls() { return calls; } };
}
const flow = controller(); const flowAd = flow.app.watchReviveAd();
await flow.app.watchReviveAd(); flow.app.showResult();
assert.equal(flow.calls, 1); assert.equal(flow.records, 0); assert.equal(flow.app.match.paused, true);
flow.finish('rewarded'); await flowAd;
assert.equal(flow.app.screen, 'battle'); assert.equal(flow.app.match.actors[0].hp, 150); assert.equal(flow.records, 0);
defeat(flow.app.match); flow.app.showResult(); flow.app.showResult(); assert.equal(flow.records, 1);
const background = controller(); const backgroundAd = background.app.watchReviveAd(); background.app.onHide();
assert.equal(background.app.rewards.cancelled, true);
background.finish('rewarded'); await backgroundAd;
assert.equal(background.app.screen, 'pause'); assert.equal(background.app.match.paused, true);
assert.equal(background.app.match.actors[0].hp, 150);
for (const result of ['incomplete', 'failed', 'unavailable', 'unconfigured']) {
    const f = controller(); const pending = f.app.watchReviveAd(); f.finish(result); await pending;
    assert.equal(f.app.screen, 'revive'); assert.equal(f.app.match.actors[0].hp, 0);
    assert.equal(f.app.adBusy, false); assert.ok(f.app.reviveHint);
    f.app.showResult(); assert.equal(f.app.screen, 'result'); assert.equal(f.records, 1);
}
const stale = controller(); const staleAd = stale.app.watchReviveAd(); stale.app.match = new MatchState();
stale.finish('rewarded'); await staleAd; assert.equal(stale.app.match.actors[0].hp, MAX_HP);
const gone = controller(); const goneAd = gone.app.watchReviveAd(); gone.app.node.isValid = false;
gone.finish('rewarded'); await goneAd; assert.equal(gone.app.match.actors[0].hp, 0);
console.log('PASS: controller retry/decline, repeat taps, deferred one-time results, background pause, stale match and destroyed scene.');

const shieldMatch = new MatchState();
assert.deepEqual(shieldMatch.actors.map(actor => actor.energy), [45, 45]);
shieldMatch.actors[0].energy = 0;
assert.equal(shieldMatch.actors[0].energy, 0);
assert.equal(shieldMatch.canClaimAdShield, true, 'zero energy must not block an ad shield');
assert.equal(shieldMatch.useEnergy('shield'), false, 'the old action cannot bypass the ad');
assert.equal(shieldMatch.claimAdShield(), true);
assert.equal(shieldMatch.actors[0].shield, balance.ENERGY.shieldHP);
assert.equal(shieldMatch.actors[0].energy, 0);
assert.equal(shieldMatch.turn, 0); assert.equal(shieldMatch.phase, 'aim');
shieldMatch.actors[0].shield = 5;
assert.equal(shieldMatch.claimAdShield(), false, 'one shield claim per turn');
shieldMatch.actors[0].shieldBought = false;
assert.equal(shieldMatch.claimAdShield(), true, 'a later turn can refill a damaged shield');
shieldMatch.actors[0].shieldBought = false;
assert.equal(shieldMatch.canClaimAdShield, false, 'full shield cannot be claimed again');
for (const setup of [m => m.paused = true, m => m.phase = 'flight', m => m.actors[0].hp = 0,
    m => m.actors[0].grounded = false, m => { m.active = 1; m.phase = 'ai'; }]) {
    const m = new MatchState(); setup(m); assert.equal(m.claimAdShield(), false);
}
const bot = new MatchState(); bot.active = 1; bot.phase = 'ai'; bot.actors[1].energy = 50;
assert.equal(bot.useEnergy('shield'), false); assert.equal(bot.actors[1].energy, 50);
assert.equal(bot.actors[1].shield, 0); assert.equal(bot.claimAdShield(), false);

for (const value of [{ isEnded: true }, { isEnded: false }, undefined]) {
    const f = rewardFixture(undefined, true), pending = f.rewards.watchAd('test-shield', 'shield');
    f.close(value); f.close({ isEnded: true });
    assert.equal(await pending, value?.isEnded === true ? 'rewarded' : 'incomplete');
    assert.equal(f.writes, 0); assert.equal(f.rewards.packs, 1);
}
const shieldFlow = controller('shield');
const shieldAd = shieldFlow.app.watchShieldAd();
await shieldFlow.app.watchShieldAd();
assert.equal(shieldFlow.calls, 1); assert.equal(shieldFlow.app.match.paused, true);
shieldFlow.finish('rewarded'); await shieldAd;
assert.equal(shieldFlow.app.match.actors[0].shield, 35);
assert.equal(shieldFlow.app.match.actors[0].energy, 45);
assert.equal(shieldFlow.app.match.paused, false);
await shieldFlow.app.watchShieldAd(); assert.equal(shieldFlow.calls, 1);
for (const result of ['incomplete', 'failed', 'unconfigured', 'unavailable']) {
    const f = controller('shield'), pending = f.app.watchShieldAd(); f.finish(result); await pending;
    assert.equal(f.app.match.actors[0].shield, 0); assert.equal(f.app.match.actors[0].shieldBought, false);
    assert.equal(f.app.match.paused, false); assert.equal(f.app.adBusy, false);
    const retry = f.app.watchShieldAd(); f.finish('rewarded'); await retry;
    assert.equal(f.app.match.actors[0].shield, 35);
}
const shieldHidden = controller('shield'), hiddenAd = shieldHidden.app.watchShieldAd();
shieldHidden.app.onHide(); shieldHidden.finish('rewarded'); await hiddenAd;
assert.equal(shieldHidden.app.match.actors[0].shield, 35);
assert.equal(shieldHidden.app.screen, 'pause'); assert.equal(shieldHidden.app.match.paused, true);
for (const destroy of [false, true]) {
    const f = controller('shield'), pending = f.app.watchShieldAd();
    if (destroy) f.app.node.isValid = false;
    else f.app.match = new MatchState();
    f.finish('rewarded'); await pending; assert.equal(f.app.match.actors[0].shield, 0);
}
console.log('PASS: zero-energy ad shields, no direct purchase, turn/full-shield limits, bot shields prohibited, completed-only reward, retries, repeat taps, background pause and stale callbacks.');

for (const weapon of ['airstrike', 'napalm', 'drill']) {
    const match = new MatchState(), shot = { weapon, angle: 45, power: 60, direction: 1 };
    match.actors[0].energy = 0;
    assert.equal(match.actors[0].ammo[weapon], 0);
    assert.equal(match.fire(shot), false, 'ad ammo cannot fire before reward');
    assert.equal(match.claimAdAmmo('shell'), false);
    assert.equal(match.claimAdAmmo(weapon), true);
    assert.equal(match.claimAdAmmo(weapon), false, 'cannot double grant while ammo remains');
    assert.equal(match.actors[0].ammo[weapon], 1);
    assert.equal(match.fire(shot), true, 'rewarded ammo must fire at zero energy');
    assert.equal(match.actors[0].ammo[weapon], 0); assert.equal(match.actors[0].energy, 0);
    assert.equal(match.claimAdAmmo(weapon), false, 'cannot claim in flight');
    match.phase = 'aim'; match.projectiles = []; match.shotsRemaining = 1;
    assert.equal(match.claimAdAmmo(weapon), true, 'can replenish after spending the charge');
    const bot = new MatchState(); bot.active = 1; bot.phase = 'ai';
    assert.equal(bot.actors[1].ammo[weapon], 0);
    assert.equal(bot.claimAdAmmo(weapon), false);
    bot.actors[1].energy = 100; bot.actors[1].ammo[weapon] = 3;
    assert.equal(bot.fire(shot), false, 'even injected ad ammo must be unavailable to bots');
    assert.equal(bot.actors[1].energy, 100); assert.equal(bot.actors[1].ammo[weapon], 3);

    const f = controller('ammo'); f.app.shot.weapon = weapon;
    const ad = f.app.watchWeaponAd(weapon); await f.app.watchWeaponAd(weapon);
    assert.equal(f.calls, 1); assert.equal(f.app.match.paused, true);
    f.finish('rewarded'); await ad;
    assert.equal(f.app.match.actors[0].ammo[weapon], 1);
    assert.equal(f.app.match.projectiles.length, 0, 'reward does not auto-fire');
    assert.equal(f.app.match.turn, 0); assert.equal(f.app.match.actors[0].energy, 45);
    f.app.confirm(); assert.equal(f.app.match.actors[0].ammo[weapon], 0);
    assert.equal(f.app.match.phase, 'flight');
}
for (const value of [{ isEnded: true }, { isEnded: false }, undefined]) {
    const f = rewardFixture(undefined, true), pending = f.rewards.watchAd('test-ammo', 'ammo');
    f.close(value); f.close({ isEnded: true });
    assert.equal(await pending, value?.isEnded === true ? 'rewarded' : 'incomplete');
    assert.equal(f.writes, 0); assert.equal(f.rewards.packs, 1);
}
for (const result of ['incomplete', 'failed', 'unconfigured', 'unavailable']) {
    const f = controller('ammo'), pending = f.app.watchWeaponAd('airstrike'); f.finish(result); await pending;
    assert.equal(f.app.match.actors[0].ammo.airstrike, 0);
    assert.equal(f.app.match.paused, false); assert.equal(f.app.adBusy, false);
    const retry = f.app.watchWeaponAd('airstrike'); f.finish('rewarded'); await retry;
    assert.equal(f.app.match.actors[0].ammo.airstrike, 1);
}
const ammoHidden = controller('ammo'), ammoHiddenAd = ammoHidden.app.watchWeaponAd('drill');
ammoHidden.app.onHide(); ammoHidden.finish('rewarded'); await ammoHiddenAd;
assert.equal(ammoHidden.app.match.actors[0].ammo.drill, 1);
assert.equal(ammoHidden.app.screen, 'pause'); assert.equal(ammoHidden.app.match.paused, true);
for (const destroy of [false, true]) {
    const f = controller('ammo'), pending = f.app.watchWeaponAd('napalm');
    if (destroy) f.app.node.isValid = false;
    else f.app.match = new MatchState();
    f.finish('rewarded'); await pending; assert.equal(f.app.match.actors[0].ammo.napalm, 0);
}
const selectedAmmo = controller('ammo'), selectedAd = selectedAmmo.app.watchWeaponAd('napalm');
selectedAmmo.app.shot.weapon = 'drill'; selectedAmmo.finish('rewarded'); await selectedAd;
assert.equal(selectedAmmo.app.match.actors[0].ammo.napalm, 1);
assert.equal(selectedAmmo.app.match.actors[0].ammo.drill, 0, 'reward belongs to the requested weapon');
console.log('PASS: three ad weapons start empty, completed ads grant one shot, zero-energy firing, no auto-fire, refill/retry, bot ad weapons prohibited, background pause and stale callbacks.');
