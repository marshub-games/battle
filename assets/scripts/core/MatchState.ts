import { DT, WORLD_W, WORLD_H, BODY_W, BODY_H, CELL, ENERGY, AI_TIMING, JUMP, clamp } from '../config/balance';
import { blastProfile, terrainBlasts, WEAPONS, WEAPON_IDS, weaponEnergy, type WeaponId } from '../config/weapons';
import { getMap, type MapId } from '../config/maps';
import { MODES, VEHICLE_IDS, compatibleModifiers, type ModeId, type ModifierId } from '../config/modes';
import { ModeRuntime } from './ModeRuntime';
import { teamOf, type TeamId } from './types';
import { TerrainGrid, bodyOverlap, supported } from '../terrain/TerrainGrid';
import { createProjectiles, advanceProjectile, impactProjectiles } from '../combat/Ballistics';
import { criticalMultiplier, explosionDamage, shieldedDamage } from '../combat/DamageSystem';
import { ShotTraceRecorder, type ShotTrace } from '../combat/ShotTrace';
import { beginJump, stepActor, travelPosition } from '../combat/CharacterSystem';
import { AdaptiveAccuracy } from '../ai/AdaptiveAccuracy';
import { AimSolver } from '../ai/AimSolver';
import { TacticalPlanner } from '../ai/TacticalPlanner';
import { SeededRandom } from './SeededRandom';
import type { Actor, ActorId, DamageEvent, Difficulty, EnergyAction, Explosion, Phase, Projectile, Shot, JumpAim } from './types';

export type MatchEvent = { type: 'explosion'; explosion: Explosion } | { type: 'damage'; damage: DamageEvent }
    | { type: 'mode'; text: string; x: number; y: number }
    | { type: 'fire'; actor: ActorId; shot: Shot } | { type: 'turn' | 'over' }
    | { type: 'action'; action: EnergyAction; actor: ActorId; x: number }
    | { type: 'land'; actor: ActorId; x: number; impact: number }
    | { type: 'shield-hit' | 'energy'; x: number }
    | { type: 'weapon-effect'; kind: 'bounce' | 'stick' | 'cluster' | 'ignite' | 'airstrike'; weapon: WeaponId; x: number; y: number };
export class MatchState {
    terrain: TerrainGrid;
    actors: Actor[];
    private selected: [ActorId, ActorId] = [0, 1];
    shotsRemaining: number;
    projectiles: Projectile[] = [];
    readonly lastTrajectories: (ShotTrace | null)[] = [];
    private trajectoryRecorder: ShotTraceRecorder | null = null;
    phase: Phase = 'aim';
    active: TeamId = 0;
    paused = false;
    turn = 0;
    elapsed = 0;
    result: 'win' | 'lose' | 'draw' | null = null;
    events: MatchEvent[] = [];
    shots: { tick: number; actor: ActorId; shot: Shot }[] = [];
    ticks = 0;
    hits: [number, number] = [0, 0];
    private hitThisShot = false;
    readonly accuracy = new AdaptiveAccuracy();
    private pendingShot: ActorId | null = null;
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
    get aiStage() { return this.phase === 'ai' ? this.aiState : 'idle'; }
    get aiEvaluated() { return { positions: this.aiPlanner?.evaluated ?? 0, shots: this.solver?.evaluated ?? 0 }; }
    private resolveTime = 0;
    private random: SeededRandom;
    private revived = false;
    private revivePosition: { x: number; y: number } | null = null;
    private turnLimit: number;
    readonly variation: ModeRuntime;
    constructor(public map: MapId = 'valley', public difficulty: Difficulty = 'normal', public seed = 1729, public mode: ModeId = 'duel', modifier: ModifierId = 'none') {
        this.turnLimit = this.rules.rounds * 2;
        this.shotsRemaining = this.rules.shots;
        this.random = new SeededRandom(seed);
        this.terrain = new TerrainGrid(map, seed);
        const spawns = [...this.terrain.spawnX];
        if (this.rules.tanks === 2) for (const team of [0, 1] as const) {
            const candidates = getMap(map).positions.map(([, x]) => x)
                .filter(x => (team === 0 ? x < WORLD_W / 2 : x > WORLD_W / 2) && !spawns.includes(x))
                .filter(x => { const y = this.terrain.spawnY(x); return supported(this.terrain, x, y) && !bodyOverlap(this.terrain, x, y); })
                .sort((a, b) => Math.abs(a - spawns[team]) - Math.abs(b - spawns[team]));
            if (!candidates.length) throw new Error('No safe squad spawn: ' + map);
            spawns.push(candidates[0]);
        }
        if (mode === 'boss') spawns.length = 3;
        const vehicleOffset = Math.floor(this.random.next() * VEHICLE_IDS.length);
        this.actors = spawns.map((x, id) => {
            const y = this.terrain.spawnY(x);
            return { id: id as ActorId, x, y, hp: this.rules.hp, maxHp: this.rules.hp,
                vehicle: VEHICLE_IDS[(vehicleOffset + Math.floor(id / 2) + id % 2) % VEHICLE_IDS.length],
                vy: 0, fallStart: y, grounded: true, energy: ENERGY.initial, shield: 0, moved: 0, jumped: false,
                shieldBought: false, motion: null, ammo: Object.fromEntries(WEAPON_IDS.map(k => [k, WEAPONS[k].ammo])) as Actor['ammo'] };
        });
        this.lastTrajectories.push(...this.actors.map(() => null));
        this.variation = new ModeRuntime(this, compatibleModifiers(mode).includes(modifier) ? modifier : 'none');
        this.variation.initialize();
    }
    get rules() { return MODES[this.mode]; }
    team(team: TeamId) { return this.actors.filter(actor => teamOf(actor.id) === team); }
    living(team: TeamId) { return this.team(team).filter(actor => actor.hp > 0); }
    teamHealth(team: TeamId) { return this.team(team).reduce((sum, actor) => sum + actor.hp, 0); }
    get playerActor() { return this.actors[this.selected[0]]; }
    get botActor() { return this.actors[this.selected[1]]; }
    get activeActor() { return this.actors[this.selected[this.active]]; }
    get shotsPerSide() { return this.rules.tanks === 2 ? this.living(this.active).length : this.rules.shots; }
    get targetActor() {
        const source = this.activeActor;
        return this.living(this.active === 0 ? 1 : 0).sort((a, b) => Math.abs(a.x - source.x) - Math.abs(b.x - source.x))[0]
            ?? this.actors[this.active === 0 ? 1 : 0];
    }
    selectActor(id: ActorId) {
        const actor = this.actors[id];
        if (!actor || this.active !== 0 || this.phase !== 'aim' || !this.ready || teamOf(id) !== 0 || actor.hp <= 0 || !this.variation.canShoot(actor)) return false;
        this.selected[0] = id;
        return true;
    }

    get round() { return Math.min(Math.ceil(this.turnLimit / 2), this.phase === 'over' ? Math.max(1, Math.ceil(this.turn / 2)) : Math.floor(this.turn / 2) + 1); }
    get canRevive() {
        return this.phase === 'over' && !this.revived && this.result === 'lose' && this.revivePosition !== null;
    }
    declineRevive() { this.revivePosition = null; }
    revivePlayer() {
        if (!this.canRevive) return false;
        const position = this.revivePosition!;
        this.revivePosition = null;
        this.revived = true;
        const player = this.playerActor;
        Object.assign(player, position, { hp: Math.ceil(player.maxHp / 2), shield: 0, vy: 0, fallStart: position.y,
            grounded: true, motion: null, moved: 0, jumped: false, shieldBought: false });
        this.active = 0;
        this.shotsRemaining = this.shotsPerSide;
        this.variation.startSide();
        // Revival grants a fresh player turn, even after a self-inflicted death.
        this.turn += this.turn % 2;
        this.turnLimit = Math.max(this.turnLimit, this.turn + 2);
        this.phase = 'aim'; this.result = null; this.paused = false;
        this.projectiles = []; this.events = []; this.resolveTime = 0;
        this.solver = null; this.aiPlanner = null; this.aiTargetShot = null;
        this.events.push({ type: 'turn' });
        return true;
    }
    private findRevivePosition() {
        const player = this.playerActor;
        const safe = (x: number, y: number) => x >= BODY_W / 2 && x <= WORLD_W - BODY_W / 2
            && y >= BODY_H && y < WORLD_H - CELL
            && !this.actors.some(other => other.id !== player.id && other.hp > 0 && Math.abs(x - other.x) < BODY_W + CELL && Math.abs(y - other.y) < BODY_H + CELL)
            && supported(this.terrain, x, y) && !bodyOverlap(this.terrain, x, y);
        if (safe(player.x, player.y)) return { x: player.x, y: player.y };
        // Prefer nearby exposed ground; a destroyed column falls back to another safe column.
        const origin = clamp(Math.round(player.x / CELL) * CELL, BODY_W / 2, WORLD_W - BODY_W / 2);
        for (let distance = 0; distance < WORLD_W; distance += BODY_W) {
            for (const x of distance ? [origin - distance, origin + distance] : [origin]) {
                if (x < BODY_W / 2 || x > WORLD_W - BODY_W / 2) continue;
                for (let y = BODY_H; y < WORLD_H - CELL; y += CELL) {
                    if (safe(x, y)) return { x, y };
                }
            }
        }
        return null;
    }
    get ready() {
        const a = this.activeActor;
        return !this.paused && (this.phase === 'aim' || this.phase === 'ai') && this.shotsRemaining > 0 && a.hp > 0 && this.actors.every(actor => actor.hp <= 0 || (actor.grounded && !actor.motion));
    }
    get canRefillEnergy() {
        return this.active === 0 && this.phase === 'aim' && this.ready && this.playerActor.energy < ENERGY.max;
    }
    refillEnergy() {
        if (!this.canRefillEnergy) return 0;
        const amount = ENERGY.max - this.playerActor.energy;
        this.playerActor.energy = ENERGY.max;
        return amount;
    }
    get canClaimAdShield() {
        const player = this.playerActor;
        return !this.variation.scoreMode && this.active === 0 && this.phase === 'aim' && this.ready && !player.shieldBought && player.shield < ENERGY.shieldHP;
    }
    // Called only after the controller receives a completed rewarded-ad result.
    claimAdShield() {
        if (!this.canClaimAdShield) return false;
        const player = this.playerActor;
        player.shield = ENERGY.shieldHP; player.shieldBought = true;
        this.events.push({ type: 'action', action: 'shield', actor: player.id, x: player.x });
        return true;
    }
    canUse(action: EnergyAction, direction: 1 | -1 = 1) {
        if (!this.ready || this.variation.scoreMode) return false;
        const a = this.activeActor;
        if (action === 'shield') return false;
        if (action === 'jump') return a.energy >= ENERGY.jumpCost && !a.jumped && !bodyOverlap(this.terrain, a.x, a.y - 2);
        const dir = action === 'left' ? -1 : action === 'right' ? 1 : direction;
        return a.energy >= ENERGY.moveCost && a.moved < ENERGY.moveLimit && travelPosition(a, this.terrain, dir * 2) !== null;
    }
    useEnergy(action: EnergyAction, direction: 1 | -1 = 1, aim: JumpAim = JUMP) {
        if (!this.canUse(action, direction)) return false;
        if (action === 'jump' && (!Number.isFinite(aim.angle) || !Number.isFinite(aim.power))) return false;
        const a = this.activeActor;
        if (action === 'jump') {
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
    canClaimAdAmmo(weapon: WeaponId) {
        return this.active === 0 && this.phase === 'aim' && this.ready && !!WEAPONS[weapon]?.adAmmo && this.playerActor.ammo[weapon] === 0;
    }
    // Only the completed-ad callback grants ammunition; claiming never fires a shot.
    claimAdAmmo(weapon: WeaponId) {
        if (!this.canClaimAdAmmo(weapon)) return false;
        this.playerActor.ammo[weapon] += WEAPONS[weapon].adAmmo!;
        return true;
    }
    canFire(weapon: WeaponId) {
        const actor = this.activeActor;
        return this.ready && this.variation.canShoot(actor) && Object.prototype.hasOwnProperty.call(WEAPONS, weapon) && actor.ammo[weapon] > 0 &&
            !(teamOf(actor.id) === 1 && WEAPONS[weapon].adAmmo) &&
            actor.energy >= weaponEnergy(weapon, actor.id);
    }
    fire(shot: Shot) {
        if (!this.canFire(shot.weapon) || !Number.isFinite(shot.angle) || !Number.isFinite(shot.power)) return false;
        const actor = this.activeActor;
        const safe: Shot = { ...shot, angle: clamp(shot.angle, 5, 85), power: clamp(shot.power, 10, 100), direction: shot.direction === -1 ? -1 : 1 };
        actor.energy -= weaponEnergy(safe.weapon, actor.id);
        if (Number.isFinite(actor.ammo[safe.weapon])) actor.ammo[safe.weapon]--;
        this.shotsRemaining--;
        this.projectiles = createProjectiles(actor, safe);
        this.projectiles.forEach(this.variation.configure);
        this.variation.beginShot(actor);
        this.trajectoryRecorder = new ShotTraceRecorder(actor.id, safe, this.projectiles);
        this.hitThisShot = false;
        this.pendingShot = actor.id;
        this.shots.push({ tick: this.ticks, actor: actor.id, shot: safe });
        this.solver = null;
        this.events.push({ type: 'fire', actor: actor.id, shot: safe });
        this.phase = 'flight';
        return true;
    }
    think(budget = 4) {
        if (this.phase === 'ai' && this.ready) {
            if (!this.aiTacticsChosen) {
                if (this.mode !== 'duel' && this.mode !== 'squad' && this.mode !== 'blitz') {
                    this.aiTacticsChosen = true; this.aiMovesRemaining = 0;
                    return;
                }
                this.aiPlanner ??= new TacticalPlanner(this.botActor, this.targetActor, this.terrain, this.actors);
                this.aiPlanner.work(budget);
            } else if (!this.aiMovesRemaining && !this.aiTargetShot) {
                this.solver ??= new AimSolver(this.botActor, this.variation.aiTarget(), this.terrain, this.difficulty, this.actors,
                    (this.mode === 'duel' || this.mode === 'squad' || this.mode === 'blitz') && this.variation.modifier === 'none' ? undefined : shot => this.variation.evaluate(shot));
                this.solver.work(budget);
            }
        }
    }
    tick(dt = DT) {
        if (this.paused || this.phase === 'over' || this.phase === 'build') return;
        this.elapsed += dt; this.ticks++;
        this.variation.tick(dt);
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
                    this.aiTargetShot = this.solver.select(this.accuracy.chooseHit(this.difficulty, this.random), this.random.next());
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
                const bounces = p.bounces ?? 0, stuck = p.resting || !!p.attached;
                const e = advanceProjectile(p, this.terrain, this.actors, dt, (x, y, radius) => {
                    if (!this.variation.scoreMode) this.terrain.carve(x, y, radius * this.terrain.hardness(x, y));
                }, this.variation.world);
                this.trajectoryRecorder?.sample(p, (p.bounces ?? 0) > bounces || (!stuck && !!(p.resting || p.attached)), e);
                if ((p.bounces ?? 0) > bounces) this.events.push({ type: 'weapon-effect', kind: 'bounce', weapon: p.weapon, x: p.x, y: p.y });
                if (p.weapon === 'sticky' && !stuck && (p.resting || p.attached)) this.events.push({ type: 'weapon-effect', kind: 'stick', weapon: p.weapon, x: p.x, y: p.y });
                if (!e) {
                    continue;
                }
                const children = impactProjectiles(p, e);
                children.forEach(child => this.trajectoryRecorder?.sample(child));
                spawned.push(...children);
                if (children.length) {
                    const kind = p.weapon === 'airstrike' ? 'airstrike' : p.weapon === 'napalm' ? 'ignite' : 'cluster';
                    this.events.push({ type: 'weapon-effect', kind, weapon: p.weapon, x: e.x, y: e.y });
                }
                this.resolveExplosion(e, p);
            }
            this.projectiles.push(...spawned);
            if (this.projectiles.every(p => !p.active)) {
                if (this.trajectoryRecorder) {
                    const trace = this.trajectoryRecorder.trace;
                    this.lastTrajectories[trace.actor] = trace;
                    this.trajectoryRecorder = null;
                }
                this.phase = 'resolve'; this.resolveTime = 0;
            }
        }
        if (this.phase === 'flight' || this.phase === 'resolve' || this.actors.some(a => a.motion || !a.grounded)) {
            for (const actor of this.actors) {
                const previousHP = actor.hp;
                const wasGrounded = actor.grounded, impact = Math.abs(actor.vy);
                const amount = stepActor(actor, this.terrain, dt);
                if (this.variation.scoreMode) actor.hp = previousHP;
                else if (previousHP > 0 && actor.hp <= 0 && this.pendingShot !== null) this.variation.killed(actor, this.pendingShot);
                if (!wasGrounded && actor.grounded && actor.hp > 0) this.events.push({ type: 'land', actor: actor.id, x: actor.x, impact });
                if (amount) this.events.push({ type: 'damage', damage: { actor: actor.id, amount, x: actor.x, y: actor.y - 65, cause: 'fall' } });
            }
            if (this.actors.some(a => a.motion && a.motion.elapsed > 6)) this.recoverLanding();
        }
        if ((this.phase === 'aim' || this.phase === 'ai') && (this.activeActor.hp === 0 || !this.teamHealth(0) || !this.teamHealth(1) || this.variation.outcome())) this.endTurn();
        if (this.phase === 'resolve') {
            this.resolveTime += dt;
            if (this.resolveTime > 6) this.recoverLanding();
            if (this.resolveTime >= 0.7 && !this.variation.settling && this.actors.every(a => a.hp === 0 || a.grounded)) this.endTurn();
        }
    }
    registerHit(id: ActorId) {
        if (this.hitThisShot) return;
        this.hits[teamOf(id)]++; this.hitThisShot = true;
        const owner = this.actors[id], energy = Math.min(ENERGY.max, owner.energy + ENERGY.perHit);
        if (energy > owner.energy) this.events.push({ type: 'energy', x: owner.x });
        owner.energy = energy;
    }
    private resolveExplosion(initial: Explosion, projectile: Projectile) {
        const queue = [initial];
        for (let i = 0; i < queue.length; i++) {
            const e = queue[i];
            queue.push(...this.variation.explode(e, projectile));
            if (!this.variation.objectiveOnly) for (const actor of this.actors) {
                const base = explosionDamage(e, actor, this.terrain);
                const enemyHit = base > 0 && teamOf(actor.id) !== teamOf(projectile.owner);
                const multiplier = enemyHit ? criticalMultiplier(this.random) : 1;
                const damage = Math.round(base * multiplier * this.variation.damageMultiplier(actor));
                const critical = multiplier > 1;
                if (damage > 0 && teamOf(actor.id) !== teamOf(projectile.owner)) this.registerHit(projectile.owner);
                this.hurt(actor, damage, projectile.owner, critical);
            }
            if (!this.variation.scoreMode) for (const blast of terrainBlasts(e)) this.terrain.carve(blast.x, blast.y, blast.radius);
            if (blastProfile(e).radius > 0) this.events.push({ type: 'explosion', explosion: e });
        }
    }
    private hurt(actor: Actor, amount: number, owner: ActorId, critical = false) {
        const reduced = shieldedDamage(amount, actor.shield);
        actor.shield -= reduced.absorbed;
        if (reduced.absorbed > 0) this.events.push({ type: 'shield-hit', x: actor.x });
        const damage = Math.min(actor.hp, reduced.damage);
        if (!damage) return;
        this.variation.damaged(actor, damage, owner);
        if (!this.variation.scoreMode) actor.hp -= damage;
        if (actor.hp === 0) this.variation.killed(actor, owner);
        this.events.push({ type: 'damage', damage: { actor: actor.id, amount: damage, x: actor.x, y: actor.y - 65, cause: 'blast', critical } });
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
    private prepareAi() {
        const living = this.living(1).filter(a => this.variation.canShoot(a));
        if (living.length) this.selected[1] = living[Math.floor(this.random.next() * living.length)].id;
        this.aiTime = 0; this.aiAimTime = 0; this.aiTacticsChosen = false; this.aiMovesRemaining = 0;
        this.aiState = 'observe'; this.aiTargetShot = null; this.aiPlanner = null; this.solver = null;
        const bot = this.botActor;
        this.aiShot.direction = this.targetActor.x > bot.x ? 1 : -1;
        if (!this.variation.scoreMode && this.terrain.depth(bot.x, bot.y) > 100) this.useEnergy('jump', this.aiShot.direction);
    }
    private endTurn() {
        if (this.pendingShot !== null) {
            this.accuracy.record(teamOf(this.pendingShot), this.hitThisShot);
            this.pendingShot = null;
        }
        const playerHP = this.teamHealth(0), botHP = this.teamHealth(1);
        const available = this.living(this.active).filter(a => this.variation.canShoot(a));
        if (this.rules.tanks === 2) this.shotsRemaining = Math.min(this.shotsRemaining, available.length);
        const sideFinished = this.shotsRemaining === 0 || !available.length;
        if (sideFinished) this.variation.endSide(this.active);
        if (sideFinished || !playerHP || !botHP) this.turn++;
        const modeResult = this.variation.outcome(this.turn >= this.turnLimit);
        if (!playerHP || !botHP || modeResult) {
            this.result = modeResult ?? (playerHP === botHP ? 'draw' : playerHP > botHP ? 'win' : 'lose');
            const coreDestroyed = this.mode === 'fortress' && (!this.variation.core(0)?.hp || !this.variation.core(1)?.hp);
            const commanderLost = this.mode === 'commander' && this.actors[0].hp === 0 && this.actors[1].hp > 0;
            if (commanderLost) this.selected[0] = 0;
            this.revivePosition = !this.revived && !this.variation.scoreMode && !coreDestroyed && this.result === 'lose'
                && (playerHP === 0 || commanderLost) && botHP > 0 ? this.findRevivePosition() : null;
            this.phase = 'over'; this.events.push({ type: 'over' }); return;
        }
        if (sideFinished) {
            this.active = this.active === 0 ? 1 : 0;
            this.variation.startSide();
            this.shotsRemaining = this.shotsPerSide;
            for (const a of this.living(this.active)) {
                a.energy = Math.min(ENERGY.max, a.energy + this.rules.energy);
                a.moved = 0; a.jumped = false; a.shieldBought = false;
            }
        }
        if (this.activeActor.hp <= 0 || !this.variation.canShoot(this.activeActor)) this.selected[this.active] = this.living(this.active).find(a => this.variation.canShoot(a))!.id;
        this.phase = this.active === 0 ? 'aim' : 'ai';
        this.projectiles = [];
        if (this.phase === 'ai') this.prepareAi();
        this.events.push({ type: 'turn' });
    }
    drainEvents() { const events = this.events; this.events = []; return events; }
}
