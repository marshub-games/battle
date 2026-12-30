import { BODY_H, ENERGY, GRAVITY, WORLD_W, clamp } from '../config/balance';
import { MODIFIERS, type ModifierId } from '../config/modes';
import { WEAPONS, WEAPON_IDS, blastProfile, type WeaponId } from '../config/weapons';
import { simulateShot, type ProjectileWorld } from '../combat/Ballistics';
import { evaluateShot } from '../ai/AimSolver';
import { SeededRandom } from './SeededRandom';
import { teamOf, type Actor, type ActorId, type Explosion, type Projectile, type Shot, type TeamId } from './types';
import type { MatchState } from './MatchState';
import { supported } from '../terrain/TerrainGrid';

export interface BattleObject {
    id: number; kind: 'core' | 'target' | 'beacon' | 'board' | 'supply' | 'barrel' | 'rock' | 'ball' | 'platform';
    x: number; y: number; radius: number; active: boolean;
    team?: TeamId; hp?: number; maxHp?: number; value?: number;
    vx?: number; vy?: number;
}
const REGULAR = WEAPON_IDS.filter(id => id !== 'shell' && !WEAPONS[id].adAmmo);
const compare = (a: number, b: number) => a === b ? 'draw' as const : a > b ? 'win' as const : 'lose' as const;

/** Mode state is independent of Cocos. Live shots, previews and AI share object collision. */
export class ModeRuntime {
    readonly objects: BattleObject[] = [];
    readonly scores: [number, number] = [0, 0];
    readonly shots: [number, number] = [0, 0];
    readonly usedActors = new Set<ActorId>();
    readonly built = new Set<number>();
    private readonly random: SeededRandom;
    private readonly touched = new Set<number>();
    private goalPending = false;
    private ballTime = 0;
    private lastRound = 0;
    private nextObject = 0;
    constructor(private readonly match: MatchState, public readonly modifier: ModifierId) {
        this.random = new SeededRandom(match.seed ^ 0x71ab36);
    }
    get mode() { return this.match.mode; }
    get scoreMode() { return ['score', 'targets', 'soccer', 'beacons'].includes(this.mode); }
    get objectiveOnly() { return ['targets', 'soccer', 'beacons'].includes(this.mode); }
    get weak() { return this.match.round % 2 === 0; }
    get modifierName() { return MODIFIERS[this.modifier].name; }
    get status() {
        if (this.match.phase === 'build') return `Place cover ${this.built.size}/2 · Battle starts automatically`;
        if (this.scoreMode) return `Ally ${this.scores[0]} : ${this.scores[1]} Enemy · ${this.mode === 'soccer' ? 'First to 3' : 'R' + this.match.round + '/' + this.match.rules.rounds}`;
        if (this.mode === 'fortress') return `Core ${this.core(0)?.hp ?? 0} : ${this.core(1)?.hp ?? 0} · ${this.modifier === 'weakpoints' && this.weak ? 'Exposed' : 'Destroy their core'}`;
        if (this.mode === 'boss') return this.weak ? 'Boss exposed · +50% damage' : 'Boss armored · Exposed next round';
        if (this.mode === 'commander') return 'Destroy the crowned tank. Guards can cover it.';
        if (this.mode === 'specialists') return 'Tank: precision · Rockets: spread · Artillery: terrain';
        return MODIFIERS[this.modifier].brief || this.match.rules.brief;
    }
    private add(kind: BattleObject['kind'], x: number, y: number, radius: number, extra: Partial<BattleObject> = {}) {
        const item: BattleObject = { id: this.nextObject++, kind, x, y, radius, active: true, ...extra };
        this.objects.push(item); return item;
    }
    private say(text: string, x = this.match.activeActor.x, y = this.match.activeActor.y - 100) {
        this.match.events.push({ type: 'mode', text, x, y });
    }
    core(team: TeamId) { return this.objects.find(o => o.kind === 'core' && o.team === team); }
    initialize() {
        const m = this.match;
        if (this.mode === 'soccer' || this.mode === 'targets') {
            m.terrain.arena();
            m.actors.forEach(a => Object.assign(a, { x: teamOf(a.id) === 0 ? 480 : 2720, y: 680, fallStart: 680 }));
        }
        if (this.mode === 'commander') for (const a of m.actors.slice(0, 2)) a.hp = a.maxHp = 300;
        if (this.mode === 'boss') {
            m.actors[1].hp = m.actors[1].maxHp = 560; m.actors[1].vehicle = 'siege';
        }
        if (this.mode === 'specialists') {
            const offset = Math.floor(this.random.next() * 3);
            for (const a of m.actors) {
                a.vehicle = (['tank', 'rocket', 'siege'] as const)[(offset + Math.floor(a.id / 2)) % 3];
                for (const id of REGULAR) a.ammo[id] = 0;
                const loadout: Record<Actor['vehicle'], WeaponId[]> = { tank: ['ricochet', 'grenade'], rocket: ['scatter', 'cluster'], siege: ['sticky', 'grenade'] };
                for (const id of loadout[a.vehicle]) a.ammo[id] = 6;
            }
        }
        if (this.mode === 'salvage') for (const a of m.actors) {
            for (const id of REGULAR) a.ammo[id] = 0;
            for (let i = 0; i < 2; i++) a.ammo[REGULAR[Math.floor(this.random.next() * REGULAR.length)]] += 2;
        }
        if (this.mode === 'fortress') for (const team of [0, 1] as const) {
            const a = m.actors[team], direction = team === 0 ? 1 : -1;
            const x = clamp(a.x - direction * 230, 100, WORLD_W - 100), y = m.terrain.spawnY(x);
            this.add('core', x, y - 36, 36, { team, hp: 180, maxHp: 180 });
            const wx = x + direction * 95, wy = m.terrain.spawnY(wx);
            m.terrain.fillRect(wx - 20, wy - 112, 40, 116);
        }
        if (this.mode === 'targets') this.createTargets();
        if (this.mode === 'beacons') for (const [i, x] of [1150, 1600, 2050].entries()) this.add('beacon', x, m.terrain.spawnY(x) - 115, 34, { value: i + 1 });
        if (this.mode === 'rebound') for (const x of [1000, 2200]) this.add('board', x, Math.min(m.terrain.spawnY(x) - 180, 200), 76);
        if (this.mode === 'soccer') this.add('ball', WORLD_W / 2, 642, 38, { vx: 0, vy: 0 });
        if (this.mode === 'fortify') m.phase = 'build';
        if (this.modifier === 'layered') for (const a of m.actors) {
            const height = Math.floor(a.id / 2) ? 64 : 144;
            m.terrain.fillRect(a.x - 80, a.y - height, 160, height + 4);
            a.y -= height; a.fallStart = a.y;
        }
        if (this.modifier === 'supplies') for (const x of [1300, 1900]) this.add('supply', x, m.terrain.spawnY(x) - 130, 28);
        if (this.modifier === 'hazards') for (const [i, x] of [1280, 1460, 1740, 1920].entries()) {
            this.add(i % 2 ? 'rock' : 'barrel', x, m.terrain.spawnY(x) - (i % 2 ? 180 : 30), i % 2 ? 34 : 26);
        }
        if (this.modifier === 'collapse') {
            const y = Math.min(m.terrain.spawnY(1440), m.terrain.spawnY(1760)) - 100;
            m.terrain.fillRect(1380, y, 440, 32);
            this.add('platform', 1490, y + 16, 110, { value: 3 });
            this.add('platform', 1710, y + 16, 110, { value: 5 });
        }
        this.startRound();
    }
    buildSlots(team: TeamId = 0) {
        const a = this.match.actors[team], direction = team === 0 ? 1 : -1;
        return [-150, 150, 300].map((offset, i) => {
            const x = clamp(a.x + direction * offset, 60, WORLD_W - 60);
            return { x, y: this.match.terrain.spawnY(x), height: i === 2 ? 152 : 112, name: ['Rear', 'Front', 'Far'][i] };
        });
    }
    placeCover(index: number) {
        const m = this.match;
        if (m.phase !== 'build' || m.paused || !Number.isInteger(index) || index < 0 || index > 2 || this.built.has(index)) return false;
        const slot = this.buildSlots()[index];
        m.terrain.fillRect(slot.x - 22, slot.y - slot.height, 44, slot.height + 4);
        this.built.add(index); this.say(slot.name + ' cover placed', slot.x, slot.y - slot.height);
        if (this.built.size === 2) {
            const choices = [0, 1, 2], skip = Math.floor(this.random.next() * 3);
            for (const i of choices.filter(i => i !== skip)) {
                const s = this.buildSlots(1)[i]; m.terrain.fillRect(s.x - 22, s.y - s.height, 44, s.height + 4);
            }
            m.phase = 'aim'; m.events.push({ type: 'turn' });
        }
        return true;
    }
    private createTargets() {
        // Same targets for both sides of a round; scored targets return for the next shooter.
        for (const o of this.objects.filter(o => o.kind === 'target')) o.active = false;
        for (const [x, y, radius, value] of [[1100, 350, 52, 1], [1350, 430, 40, 2], [1600, 230, 30, 3], [1850, 430, 40, 2], [2100, 350, 52, 1]]) {
            this.add('target', x, y, radius, { value });
        }
    }
    startRound() {
        const m = this.match;
        if (this.lastRound === m.round) return;
        this.lastRound = m.round;
        if (this.mode === 'arsenal') {
            const pool = [...REGULAR];
            const first = pool.splice(Math.floor(this.random.next() * pool.length), 1)[0];
            const second = pool[Math.floor(this.random.next() * pool.length)];
            for (const a of m.actors) { for (const id of REGULAR) a.ammo[id] = 0; a.ammo[first] = a.ammo[second] = 1; }
            this.say('Loadout: ' + WEAPONS[first].short + ' + ' + WEAPONS[second].short);
        }
        if (this.modifier === 'supplies' && m.round % 2 === 1) for (const o of this.objects) if (o.kind === 'supply') o.active = true;
        if (this.modifier === 'collapse') for (const o of this.objects) if (o.kind === 'platform' && o.active && m.round >= o.value!) {
            o.active = false; m.terrain.fillRect(o.x - 110, o.y - 16, 220, 36, 0);
            for (const a of m.actors) if (a.hp > 0 && !supported(m.terrain, a.x, a.y)) a.grounded = false;
            this.say('Platform collapse', o.x, o.y);
        }
    }
    startSide() {
        this.usedActors.clear(); this.startRound();
        if (this.mode === 'targets') for (const o of this.objects) if (o.kind === 'target') o.active = true;
    }
    beginShot(actor: Actor) { this.usedActors.add(actor.id); this.shots[teamOf(actor.id)]++; this.touched.clear(); this.ballTime = 0; }
    canShoot(actor: Actor) { return this.match.rules.tanks === 1 || !this.usedActors.has(actor.id); }
    configure = (p: Projectile) => {
        if (this.scoreMode) p.craterScale = 0;
        const a = this.match.actors[p.owner];
        if (this.mode === 'specialists') {
            p.damageScale = a.vehicle === 'tank' && p.weapon === 'shell' ? 1.25 : 1;
            p.craterScale = a.vehicle === 'siege' ? 1.5 : 1;
        }
    };
    get world(): ProjectileWorld {
        return { ignoreActors: this.objectiveOnly, step: (p, previousX, previousY) => {
            for (const o of this.objects) {
                if (!o.active || o.kind === 'platform' || Math.hypot(p.x - o.x, p.y - o.y) > o.radius + 5) continue;
                if (o.kind !== 'board') { p.objectHit = o.id; return 'impact'; }
                if ((p.boardCooldown ?? 0) > p.age) continue;
                let nx = previousX - o.x, ny = previousY - o.y;
                const length = Math.hypot(nx, ny) || 1; nx /= length; ny /= length;
                const dot = p.vx * nx + p.vy * ny;
                if (dot >= 0) continue;
                p.vx -= 2 * dot * nx; p.vy -= 2 * dot * ny;
                p.x = o.x + nx * (o.radius + 7); p.y = o.y + ny * (o.radius + 7);
                p.boardBounce = true; p.boardCooldown = p.age + .15; p.bounces = (p.bounces ?? 0) + 1;
                return 'bounce';
            }
            return undefined;
        } };
    }
    explode(e: Explosion, p: Projectile): Explosion[] {
        const extra: Explosion[] = [], m = this.match, team = teamOf(p.owner);
        for (const o of this.objects) {
            if (!o.active || o.kind === 'board' || o.kind === 'platform') continue;
            const direct = e.objectHit === o.id;
            const distance = Math.hypot(e.x - o.x, e.y - o.y);
            const blast = blastProfile(e);
            if (!direct && (blast.damage <= 0 || distance > blast.radius + o.radius)) continue;
            if (o.kind === 'core') {
                const damage = Math.max(0, Math.round(blast.damage * (direct ? 1 : .65) * (this.modifier === 'weakpoints' && this.weak ? 1.5 : 1)));
                o.hp = Math.max(0, o.hp! - damage);
                if (o.hp === 0) o.active = false;
                if (damage && o.team !== team) m.registerHit(p.owner);
                if (damage) this.say('Core −' + damage, o.x, o.y - 55);
            } else if (o.kind === 'ball' && !this.goalPending) {
                const dx = direct ? p.vx : o.x - e.x;
                const direction = dx < 0 ? -1 : 1;
                o.vx = direction * clamp(Math.abs(p.vx) * 1.8 + 300, 400, 1500); o.vy = -120;
                if (direction === (team === 0 ? 1 : -1)) m.registerHit(p.owner);
            } else if (o.kind === 'target' && direct && !this.touched.has(o.id)) {
                this.touched.add(o.id); o.active = false; this.scores[team] += o.value!;
                m.registerHit(p.owner); this.say('Hit +' + o.value, o.x, o.y);
            } else if (o.kind === 'beacon' && direct && o.team !== team) {
                o.team = team; m.registerHit(p.owner); this.say(team === 0 ? 'Captured!' : 'Enemy capture', o.x, o.y - 50);
            } else if (o.kind === 'supply') {
                o.active = false;
                const a = m.actors[p.owner], id = REGULAR[Math.floor(this.random.next() * REGULAR.length)];
                a.energy = Math.min(ENERGY.max, a.energy + 15); a.ammo[id] = Math.min(9, a.ammo[id] + 1);
                this.say('Supply +15 · ' + WEAPONS[id].short + '+1', o.x, o.y);
            } else if (o.kind === 'barrel' || o.kind === 'rock') {
                o.active = false;
                const y = o.kind === 'rock' ? m.terrain.spawnY(o.x) - 12 : o.y;
                extra.push({ x: o.x, y, weapon: 'sticky', damageScale: 1.2, craterScale: 1.25 });
                this.say(o.kind === 'rock' ? 'Rockfall' : 'Barrel blast', o.x, y);
            }
        }
        return extra;
    }
    damageMultiplier(actor: Actor) { return this.mode === 'boss' && actor.id === 1 && this.weak ? 1.5 : 1; }
    damaged(actor: Actor, damage: number, owner: ActorId) {
        if (this.mode === 'score') this.scores[teamOf(owner)] += teamOf(actor.id) === teamOf(owner) ? -damage : damage;
    }
    killed(actor: Actor, owner: ActorId) {
        if (this.mode !== 'salvage' || teamOf(actor.id) === teamOf(owner)) return;
        const winner = this.match.actors[owner]; let remaining = 2;
        for (const id of REGULAR) {
            const amount = Math.min(remaining, actor.ammo[id]);
            winner.ammo[id] += amount; actor.ammo[id] -= amount; remaining -= amount;
        }
        this.say('Ammo stolen +' + (2 - remaining), winner.x, winner.y - 100);
    }
    tick(dt: number) {
        const ball = this.objects.find(o => o.kind === 'ball');
        if (!ball || this.goalPending || (!ball.vx && !ball.vy)) return;
        this.ballTime += dt;
        ball.x += ball.vx! * dt; ball.y += ball.vy! * dt; ball.vy! += GRAVITY * dt;
        if (ball.y >= 642) { ball.y = 642; ball.vy = Math.abs(ball.vy!) > 45 ? -ball.vy! * .28 : 0; }
        ball.vx! *= Math.exp(-.65 * dt);
        if (ball.x <= 180 || ball.x >= WORLD_W - 180) {
            const team: TeamId = ball.x <= 180 ? 1 : 0;
            this.scores[team]++; this.goalPending = true; ball.vx = ball.vy = 0;
            this.say(team === 0 ? 'You scored!' : 'Enemy scored!', ball.x, ball.y - 70);
        }
        if (Math.abs(ball.vx!) < 12 || this.ballTime >= 8) { ball.vx = 0; ball.vy = 0; ball.y = 642; }
    }
    get settling() { const ball = this.objects.find(o => o.kind === 'ball'); return !!ball && (!!ball.vx || !!ball.vy); }
    endSide(team: TeamId) {
        if (this.mode === 'beacons' && team === 1) {
            for (const o of this.objects) if (o.kind === 'beacon' && o.team !== undefined) this.scores[o.team]++;
            this.say('Beacon score ' + this.scores.join(' : '));
        }
        if (this.goalPending) {
            const ball = this.objects.find(o => o.kind === 'ball')!;
            ball.x = WORLD_W / 2; ball.y = 642; this.goalPending = false;
        }
    }
    outcome(timeout = false): MatchState['result'] {
        const m = this.match;
        if (this.mode === 'commander' && (m.actors[0].hp <= 0 || m.actors[1].hp <= 0)) return compare(m.actors[0].hp > 0 ? 1 : 0, m.actors[1].hp > 0 ? 1 : 0);
        if (this.mode === 'fortress') {
            const playerAlive = this.core(0)!.hp! > 0 && m.teamHealth(0) > 0;
            const enemyAlive = this.core(1)!.hp! > 0 && m.teamHealth(1) > 0;
            if (!playerAlive || !enemyAlive) return compare(playerAlive ? 1 : 0, enemyAlive ? 1 : 0);
        }
        if (this.mode === 'soccer' && Math.max(...this.scores) >= 3) return compare(...this.scores);
        if (!timeout) return null;
        if (this.scoreMode) return compare(...this.scores);
        if (this.mode === 'fortress') return compare(this.core(0)!.hp!, this.core(1)!.hp!);
        if (this.mode === 'boss') return compare(m.teamHealth(0) / m.team(0).reduce((n, a) => n + a.maxHp, 0), m.teamHealth(1) / 560);
        return compare(m.teamHealth(0), m.teamHealth(1));
    }
    aiTarget(): Actor {
        const m = this.match;
        let object: BattleObject | undefined;
        if (this.mode === 'fortress') object = this.core(0);
        if (this.objectiveOnly) object = this.objects.filter(o => o.active && ['target', 'ball', 'beacon'].includes(o.kind) && (o.kind !== 'beacon' || o.team !== 1))
            .sort((a, b) => Math.abs(a.x - m.botActor.x) - Math.abs(b.x - m.botActor.x))[0];
        if (object) return { ...m.playerActor, x: object.x, y: object.y + BODY_H / 2 };
        return this.mode === 'commander' ? m.actors[0] : m.targetActor;
    }
    evaluate(shot: Shot) {
        const m = this.match, target = this.aiTarget();
        if (!this.objectiveOnly && this.mode !== 'fortress') return evaluateShot(m.botActor, target, m.terrain, shot, m.actors, this.world, this.configure);
        let score = 0, distance = Infinity, hit = false;
        const seen = new Set<number>();
        const candidates = this.objects.filter(o => o.active && (o.kind === 'core' ? o.team === 0 : ['target', 'ball', 'beacon'].includes(o.kind)) && (o.kind !== 'beacon' || o.team !== 1));
        simulateShot(m.botActor, shot, m.terrain, m.actors, e => {
            for (const o of candidates) {
                const d = Math.hypot(e.x - o.x, e.y - o.y); distance = Math.min(distance, d);
                if (seen.has(o.id)) continue;
                if (e.objectHit === o.id || (o.kind === 'core' && d < o.radius + blastProfile(e).radius && blastProfile(e).damage > 0)) {
                    seen.add(o.id); hit = true; score += o.kind === 'target' ? o.value! * 30 : 60;
                }
            }
        }, this.world, this.configure);
        return { score: score - Math.min(30, distance / 100), hit, distance, selfHarm: 0 };
    }
}
