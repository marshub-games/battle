import { DT, MAX_ROUNDS, MAX_HP, WORLD_H, CELL, ENERGY, AI_TIMING, JUMP, clamp } from '../config/balance';
import { AEGIS_SHIELD, CORRODE_SHIELD, isSelfDeploy, PULSE_DRAIN, REPAIR_HP, terrainBlasts, WEAPONS, WEAPON_IDS, type WeaponId } from '../config/weapons';
import type { MapId } from '../config/maps';
import { TerrainGrid, SPAWN_X, bodyOverlap, supported } from '../terrain/TerrainGrid';
import { createProjectiles, advanceProjectile, blinkLanding, splitStarfall } from '../combat/Ballistics';
import { explosionDamage, shieldedDamage } from '../combat/DamageSystem';
import { beginJump, stepActor, travelPosition } from '../combat/CharacterSystem';
import { AimSolver } from '../ai/AimSolver';
import { TacticalPlanner } from '../ai/TacticalPlanner';
import { SeededRandom } from './SeededRandom';
import type { Actor, ActorId, DamageEvent, Difficulty, EnergyAction, Explosion, Phase, Projectile, Shot, JumpAim } from './types';

export type MatchEvent = { type: 'explosion'; explosion: Explosion } | { type: 'damage'; damage: DamageEvent }
    | { type: 'fire'; actor: ActorId; shot: Shot } | { type: 'turn' | 'over' }
    | { type: 'action'; action: EnergyAction; actor: ActorId; x: number }
    | { type: 'land'; actor: ActorId; x: number; impact: number }
    | { type: 'shield-hit' | 'energy' | 'ricochet-bounce'; x: number }
    | { type: 'shield-deploy' | 'pulse-hit' | 'starfall-split' | 'blink-failed' | 'blink'; x: number; y: number }
    | { type: 'repair' | 'corrode'; x: number; y: number; amount: number };
export class MatchState {
    terrain: TerrainGrid;
    actors: [Actor, Actor];
    projectiles: Projectile[] = [];
    phase: Phase = 'aim';
    active: ActorId = 0;
    paused = false;
    turn = 0;
    elapsed = 0;
    result: 'win' | 'lose' | 'draw' | null = null;
    events: MatchEvent[] = [];
    shots: { tick: number; actor: ActorId; shot: Shot }[] = [];
    ticks = 0;
    hits: [number, number] = [0, 0];
    private hitThisShot = false;
    solver: AimSolver | null = null;
    aiShot: Shot = { weapon: 'shell', angle: 45, power: 75, direction: -1 };
    private aiTime = 0;
    private aiTacticsChosen = false;
    private aiMovesRemaining = 0;
    private aiMoveDirection: 1 | -1 = -1;
    private aiAimTime = 0;
    private aiAimStart: Shot = { weapon: 'shell', angle: 45, power: 75, direction: -1 };
    private aiTargetShot: Shot | null = null;
    private aiPlanner: TacticalPlanner | null = null;
    private aiState: 'observe' | 'position' | 'adjust' | 'hold' = 'observe';
    private lastPlayerHit = false;
    get aiStage() { return this.phase === 'ai' ? this.aiState : 'idle'; }
    get aiEvaluated() { return { positions: this.aiPlanner?.evaluated ?? 0, shots: this.solver?.evaluated ?? 0 }; }
    private resolveTime = 0;
    private random: SeededRandom;
    constructor(public map: MapId = 'valley', public difficulty: Difficulty = 'normal', public seed = 1729) {
        this.random = new SeededRandom(seed);
        this.terrain = new TerrainGrid(map, seed);
        this.actors = [0, 1].map(id => {
            const x = SPAWN_X[id];
            const y = this.terrain.spawnY(x);
            return { id: id as ActorId, x, y, hp: MAX_HP, vy: 0, fallStart: y, grounded: true, energy: 0, energyDrain: 0, shield: 0, moved: 0, jumped: false, shieldBought: false, motion: null, ammo: Object.fromEntries(WEAPON_IDS.map(k => [k, WEAPONS[k].ammo])) as Actor['ammo'] };
        }) as [Actor, Actor];
    }
    get round() { return Math.min(MAX_ROUNDS, this.phase === 'over' ? Math.max(1, Math.ceil(this.turn / 2)) : Math.floor(this.turn / 2) + 1); }
    get ready() {
        const a = this.actors[this.active];
        return !this.paused && (this.phase === 'aim' || this.phase === 'ai') && a.hp > 0 && a.grounded && !a.motion;
    }
    canUse(action: EnergyAction, direction: 1 | -1 = 1) {
        if (!this.ready) return false;
        const a = this.actors[this.active];
        if (action === 'shield') return a.energy >= ENERGY.shieldCost && !a.shieldBought && a.shield < ENERGY.shieldHP;
        if (action === 'jump') return a.energy >= ENERGY.jumpCost && !a.jumped && !bodyOverlap(this.terrain, a.x, a.y - 2);
        const dir = action === 'left' ? -1 : action === 'right' ? 1 : direction;
        return a.energy >= ENERGY.moveCost && a.moved < ENERGY.moveLimit && travelPosition(a, this.terrain, dir * 2) !== null;
    }
    useEnergy(action: EnergyAction, direction: 1 | -1 = 1, aim: JumpAim = JUMP) {
        if (!this.canUse(action, direction)) return false;
        if (action === 'jump' && (!Number.isFinite(aim.angle) || !Number.isFinite(aim.power))) return false;
        const a = this.actors[this.active];
        if (action === 'shield') {
            a.energy -= ENERGY.shieldCost; a.shield = ENERGY.shieldHP; a.shieldBought = true;
        } else if (action === 'jump') {
            a.energy -= ENERGY.jumpCost; a.jumped = true;
            beginJump(a, direction === -1 ? -1 : 1, aim);
        } else {
            a.energy -= ENERGY.moveCost; a.moved += ENERGY.moveDistance;
            a.motion = { kind: 'walk', direction: action === 'left' ? -1 : 1, remaining: ENERGY.moveDistance, elapsed: 0 };
        }
        this.events.push({ type: 'action', action, actor: a.id, x: a.x });
        this.solver = null;
        return true;
    }
    canFire(weapon: WeaponId) {
        const actor = this.actors[this.active];
        return this.ready && Object.prototype.hasOwnProperty.call(WEAPONS, weapon) && actor.ammo[weapon] > 0 &&
            actor.energy >= WEAPONS[weapon].energy && (weapon !== 'aegis' || actor.shield < AEGIS_SHIELD) &&
            (weapon !== 'repair' || actor.hp < MAX_HP);
    }
    fire(shot: Shot) {
        if (!this.canFire(shot.weapon) || !Number.isFinite(shot.angle) || !Number.isFinite(shot.power)) return false;
        const actor = this.actors[this.active];
        const safe: Shot = { ...shot, angle: clamp(shot.angle, 5, 85), power: clamp(shot.power, 10, 100), direction: shot.direction === -1 ? -1 : 1 };
        actor.energy -= WEAPONS[safe.weapon].energy;
        if (Number.isFinite(actor.ammo[safe.weapon])) actor.ammo[safe.weapon]--;
        this.projectiles = createProjectiles(actor, safe);
        this.hitThisShot = false;
        if (actor.id === 0) this.lastPlayerHit = false;
        this.shots.push({ tick: this.ticks, actor: actor.id, shot: safe });
        this.solver = null;
        this.events.push({ type: 'fire', actor: actor.id, shot: safe });
        if (isSelfDeploy(safe.weapon)) {
            this.phase = 'resolve';
            this.resolveTime = 0;
            if (safe.weapon === 'aegis') {
                actor.shield = AEGIS_SHIELD;
                this.events.push({ type: 'shield-deploy', x: actor.x, y: actor.y - 34 });
            } else {
                const amount = Math.min(REPAIR_HP, MAX_HP - actor.hp);
                actor.hp += amount;
                this.events.push({ type: 'repair', x: actor.x, y: actor.y - 34, amount });
            }
        } else {
            this.phase = 'flight';
        }
        return true;
    }
    think(budget = 4) {
        if (this.phase === 'ai' && this.ready) {
            if (!this.aiTacticsChosen) {
                if (this.actors[1].hp <= MAX_HP * .7) this.useEnergy('shield');
                this.aiPlanner ??= new TacticalPlanner(this.actors[1], this.actors[0], this.terrain);
                this.aiPlanner.work(budget);
            } else if (!this.aiMovesRemaining && !this.aiTargetShot) {
                if (this.lastPlayerHit) this.useEnergy('shield');
                this.solver ??= new AimSolver(this.actors[1], this.actors[0], this.terrain, this.difficulty);
                this.solver.work(budget);
            }
        }
    }
    tick(dt = DT) {
        if (this.paused || this.phase === 'over') return;
        this.elapsed += dt; this.ticks++;
        if (this.phase === 'ai') {
            this.aiTime += dt;
            if (this.ready) {
                if (!this.aiTacticsChosen && this.aiPlanner?.done && this.aiTime >= AI_TIMING.observe) {
                    this.aiTacticsChosen = true;
                    this.aiMovesRemaining = this.aiPlanner.best.moves;
                    this.aiMoveDirection = this.aiPlanner.best.direction;
                }
                if (this.aiTacticsChosen && this.aiMovesRemaining) {
                    this.aiState = 'position';
                    if (this.useEnergy(this.aiMoveDirection === -1 ? 'left' : 'right')) this.aiMovesRemaining--;
                    else this.aiMovesRemaining = 0;
                } else if (!this.aiTargetShot && this.solver?.done) {
                    const error = this.difficulty === 'easy' ? 5 : 1.4;
                    this.aiTargetShot = { ...this.solver.best, angle: clamp(this.solver.best.angle + this.random.between(-error, error), 5, 85), power: clamp(this.solver.best.power + this.random.between(-error, error), 10, 100) };
                    this.aiAimStart = { ...this.aiShot };
                    this.aiShot.weapon = this.aiTargetShot.weapon; this.aiShot.direction = this.aiTargetShot.direction;
                    this.aiAimTime = 0; this.aiState = 'adjust';
                } else if (this.aiTargetShot) {
                    this.aiAimTime += dt;
                    const t = clamp(this.aiAimTime / AI_TIMING.adjust, 0, 1), blend = t * t * (3 - 2 * t);
                    this.aiShot.angle = clamp(this.aiAimStart.angle + (this.aiTargetShot.angle - this.aiAimStart.angle) * blend + Math.sin(t * Math.PI * 2) * 6 * (1 - t), 5, 85);
                    this.aiShot.power = this.aiAimStart.power + (this.aiTargetShot.power - this.aiAimStart.power) * blend;
                    if (t === 1) this.aiState = 'hold';
                    if (this.aiAimTime >= AI_TIMING.adjust + AI_TIMING.hold && !this.fire(this.aiTargetShot)) {
                        this.fire({ ...this.aiTargetShot, weapon: 'shell' });
                    }
                } else {
                    this.aiShot.angle = 45 + Math.sin(this.aiTime * 2.4) * 12;
                    this.aiShot.power = 65 + Math.sin(this.aiTime * 1.6) * 10;
                }
            }
        } else if (this.phase === 'flight') {
            const spawned: Projectile[] = [];
            for (const p of this.projectiles) {
                if (!p.active) continue;
                const hadBounced = p.bounced;
                const e = advanceProjectile(p, this.terrain, this.actors, dt);
                if (!hadBounced && p.bounced) this.events.push({ type: 'ricochet-bounce', x: p.x });
                if (!e) {
                    if (p.weapon === 'blink' && !p.active) {
                        const owner = this.actors[p.owner];
                        this.events.push({ type: 'blink-failed', x: owner.x, y: owner.y - 34 });
                    }
                    const bomblets = splitStarfall(p);
                    if (bomblets.length) {
                        spawned.push(...bomblets);
                        this.events.push({ type: 'starfall-split', x: p.x, y: p.y });
                    }
                    continue;
                }
                if (e.weapon === 'blink') {
                    const owner = this.actors[p.owner];
                    const landing = blinkLanding(e, this.terrain, this.actors[1 - p.owner]);
                    if (owner.hp > 0 && landing) {
                        Object.assign(owner, landing, { vy: 0, fallStart: landing.y, grounded: true, motion: null });
                        this.events.push({ type: 'blink', x: owner.x, y: owner.y - 34 });
                    } else this.events.push({ type: 'blink-failed', x: owner.x, y: owner.y - 34 });
                    continue;
                }
                // All damage uses the pre-carve terrain; each projectile explodes only once.
                for (const actor of this.actors) {
                    const damage = explosionDamage(e, actor, this.terrain);
                    if (damage > 0 && actor.id !== p.owner && !this.hitThisShot) {
                        if (p.owner === 0) this.lastPlayerHit = true;
                        this.hits[p.owner]++; this.hitThisShot = true;
                        const owner = this.actors[p.owner], energy = Math.min(ENERGY.max, owner.energy + ENERGY.perHit);
                        if (energy > owner.energy) this.events.push({ type: 'energy', x: owner.x });
                        owner.energy = energy;
                    }
                    if (damage > 0 && actor.id !== p.owner && e.weapon === 'pulse') {
                        actor.energyDrain = PULSE_DRAIN;
                        this.events.push({ type: 'pulse-hit', x: actor.x, y: actor.y - 34 });
                    }
                    if (damage > 0 && actor.id !== p.owner && e.weapon === 'corrode' && actor.shield > 0) {
                        const amount = Math.min(CORRODE_SHIELD, actor.shield);
                        actor.shield -= amount;
                        this.events.push({ type: 'corrode', x: actor.x, y: actor.y - 34, amount });
                    }
                    this.hurt(actor, damage);
                }
                for (const blast of terrainBlasts(e.weapon, e.x, e.y)) {
                    this.terrain.carve(blast.x, blast.y, blast.radius);
                }
                this.events.push({ type: 'explosion', explosion: e });
            }
            this.projectiles.push(...spawned);
            if (this.projectiles.every(p => !p.active)) { this.phase = 'resolve'; this.resolveTime = 0; }
        }
        if (this.phase === 'flight' || this.phase === 'resolve' || this.actors.some(a => a.motion || !a.grounded)) {
            for (const actor of this.actors) {
                const wasGrounded = actor.grounded, impact = Math.abs(actor.vy);
                const amount = stepActor(actor, this.terrain, dt);
                if (!wasGrounded && actor.grounded && actor.hp > 0) this.events.push({ type: 'land', actor: actor.id, x: actor.x, impact });
                if (amount) this.events.push({ type: 'damage', damage: { actor: actor.id, amount, x: actor.x, y: actor.y - 65, cause: 'fall' } });
            }
            if (this.actors.some(a => a.motion && a.motion.elapsed > 6)) this.recoverLanding();
            if ((this.phase === 'aim' || this.phase === 'ai') && this.actors.some(a => a.hp === 0)) this.endTurn();
        }
        if (this.phase === 'resolve') {
            this.resolveTime += dt;
            if (this.resolveTime > 6) this.recoverLanding();
            if (this.resolveTime >= 0.7 && this.actors.every(a => a.hp === 0 || a.grounded)) this.endTurn();
        }
    }
    private hurt(actor: Actor, amount: number) {
        const reduced = shieldedDamage(amount, actor.shield);
        actor.shield -= reduced.absorbed;
        if (reduced.absorbed > 0) this.events.push({ type: 'shield-hit', x: actor.x });
        const damage = Math.min(actor.hp, reduced.damage);
        if (!damage) return;
        actor.hp -= damage;
        this.events.push({ type: 'damage', damage: { actor: actor.id, amount: damage, x: actor.x, y: actor.y - 65, cause: 'blast' } });
    }
    private recoverLanding() {
        for (const a of this.actors) if (a.hp > 0 && !a.grounded) {
            let found = false;
            for (let y = a.y; y < WORLD_H; y += CELL) {
                if (!bodyOverlap(this.terrain, a.x, y) && supported(this.terrain, a.x, y)) {
                    a.y = y; a.vy = 0; a.grounded = true; a.motion = null; found = true; break;
                }
            }
            if (!found) {
                const amount = a.hp; a.hp = 0; a.motion = null;
                this.events.push({ type: 'damage', damage: { actor: a.id, amount, x: a.x, y: a.y - 65, cause: 'fall' } });
            }
        }
    }
    private endTurn() {
        const [player, bot] = this.actors;
        this.turn++;
        if (!player.hp || !bot.hp || this.turn >= MAX_ROUNDS * 2) {
            this.result = player.hp === bot.hp ? 'draw' : player.hp > bot.hp ? 'win' : 'lose';
            this.phase = 'over'; this.events.push({ type: 'over' }); return;
        }
        this.active = this.active === 0 ? 1 : 0;
        this.phase = this.active === 0 ? 'aim' : 'ai';
        const a = this.actors[this.active];
        a.energy = Math.max(0, Math.min(ENERGY.max, a.energy + ENERGY.perTurn) - a.energyDrain);
        a.energyDrain = 0;
        a.moved = 0; a.jumped = false; a.shieldBought = false;
        if (this.phase === 'ai') {
            this.aiTime = 0; this.aiAimTime = 0; this.aiTacticsChosen = false; this.aiMovesRemaining = 0;
            this.aiState = 'observe'; this.aiTargetShot = null; this.aiPlanner = null; this.solver = null;
            this.aiShot.direction = player.x > bot.x ? 1 : -1;
            if (this.terrain.depth(bot.x, bot.y) > 100) this.useEnergy('jump', this.aiShot.direction);
            if (bot.hp <= MAX_HP * .7) this.useEnergy('shield');
        }
        this.projectiles = [];
        this.events.push({ type: 'turn' });
    }
    drainEvents() { const events = this.events; this.events = []; return events; }
}
