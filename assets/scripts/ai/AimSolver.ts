import { BODY_H, GRAVITY, clamp } from '../config/balance';
import { blastProfile, terrainBlasts, WEAPONS, WEAPON_IDS, weaponEnergy } from '../config/weapons';
import { simulateShot, type ProjectileWorld } from '../combat/Ballistics';
import { explosionDamage, shieldedDamage } from '../combat/DamageSystem';
import { teamOf, type Actor, type Shot, type Difficulty, type Projectile } from '../core/types';
import { carvedView, supported, type TerrainGrid, type TerrainQuery } from '../terrain/TerrainGrid';

export function evaluateShot(actor: Actor, target: Actor, terrain: TerrainGrid, shot: Shot, roster: Actor[] = [actor, target].sort((a, b) => a.id - b.id), world?: ProjectileWorld, configure?: (p: Projectile) => void) {
    let score = -weaponEnergy(shot.weapon, actor.id) * .18;
    let detonations = 0;
    let hit = false, distance = Infinity, selfHarm = 0;
    simulateShot(actor, shot, terrain, roster.map(a => a.id === actor.id ? actor : a), (e, ground, ghosts) => {
        if (!blastProfile(e).radius) return;
        detonations++;
        for (const ghost of ghosts) {
            const enemy = teamOf(ghost.id) !== teamOf(actor.id);
            const damage = shieldedDamage(explosionDamage(e, ghost, ground), ghost.shield);
            if (enemy) {
                hit ||= damage.damage > 0 || damage.absorbed > 0;
                distance = Math.min(distance, Math.hypot(e.x - ghost.x, e.y - ghost.y + BODY_H / 2));
                score += Math.min(ghost.hp, damage.damage) + damage.absorbed * .4;
                if (ghost.hp > 0 && damage.damage >= ghost.hp) score += 50;
            } else {
                selfHarm += damage.damage + damage.absorbed;
                score -= Math.min(ghost.hp, damage.damage) * 1.8 + damage.absorbed * .5;
                if (ghost.hp > 0 && damage.damage >= ghost.hp) score -= 90;
            }
            ghost.shield -= damage.absorbed; ghost.hp = Math.max(0, ghost.hp - damage.damage);
            const view = terrainBlasts(e).reduce(
                (before, blast) => carvedView(before, blast.x, blast.y, blast.radius), ground as TerrainQuery);
            if (supported(ground, ghost.x, ghost.y) && !supported(view, ghost.x, ghost.y)) {
                if (enemy) score += 6;
                else { score -= 10; selfHarm += 10; }
            }
        }
        score -= Math.min(3, Math.abs(e.x - target.x) / 500);
    }, world, configure);
    return { score: score - (detonations ? 0 : 20), hit, distance, selfHarm };
}

export function scoreShot(actor: Actor, target: Actor, terrain: TerrainGrid, shot: Shot, roster: Actor[] = [actor, target].sort((a, b) => a.id - b.id)) {
    return evaluateShot(actor, target, terrain, shot, roster).score;
}

export class AimSolver {
    best: Shot = { weapon: 'shell', angle: 45, power: 75, direction: -1 };
    bestScore = -Infinity;
    done = false;
    evaluated = 0;
    cpuMs = 0;
    private candidates: Shot[] = [];
    private index = 0;
    private refined = false;
    private hits: { shot: Shot; rank: number; harm: number }[] = [];
    private misses: { shot: Shot; rank: number; harm: number }[] = [];
    readonly terrainVersion: number;
    constructor(private actor: Actor, private target: Actor, private terrain: TerrainGrid, difficulty: Difficulty, private roster: Actor[] = [actor, target].sort((a, b) => a.id - b.id),
        private evaluate?: (shot: Shot) => ReturnType<typeof evaluateShot>) {
        this.terrainVersion = terrain.version;
        const angles = difficulty === 'easy' ? [44, 68, 28] : [50, 70, 30, 80, 20];
        const powers = [76, 100, 52];
        const direction = target.x > actor.x ? 1 : -1;
        const attacks = WEAPON_IDS.filter(weapon => !(teamOf(actor.id) === 1 && WEAPONS[weapon].adAmmo)
            && actor.ammo[weapon] > 0 && actor.energy >= weaponEnergy(weapon, actor.id));
        // Analytic arcs seed the search; every seed still goes through real collision simulation.
        if (attacks.includes('shell')) for (const angle of angles) {
            const radians = angle * Math.PI / 180, cosine = Math.cos(radians);
            const dx = Math.abs(target.x - actor.x) - cosine * 38;
            const rise = actor.y - 30 - Math.sin(radians) * 38 - (target.y - BODY_H / 2);
            const denominator = 2 * cosine * cosine * (dx * Math.tan(radians) - rise);
            if (dx <= 0 || denominator <= 0) continue;
            const power = (Math.sqrt(GRAVITY * dx * dx / denominator) - 150) / WEAPONS.shell.speed * 100;
            for (const offset of [0, -8, 8]) this.candidates.push({ weapon: 'shell', angle, power: clamp(power + offset, 10, 100), direction });
        }
        // High/low arcs and every weapon are interleaved before the refinement budget.
        for (const angle of angles) for (const power of powers) for (const weapon of attacks) {
            this.candidates.push({ weapon, angle, power, direction });
        }
        this.best.direction = direction;
    }
    select(wantHit: boolean, variation: number): Shot {
        const preferred = wantHit ? this.hits : this.misses;
        const choices = preferred.length ? preferred : wantHit ? this.misses : this.hits;
        if (!choices.length) return { ...this.best };
        // Never trade a safe trajectory for a self-damaging one just for variety.
        const safe = choices.filter(candidate => candidate.harm === choices[0].harm).slice(0, 3);
        return { ...safe[Math.min(safe.length - 1, Math.floor(clamp(variation, 0, 1) * safe.length))].shot };
    }
    work(budgetMs = 4) {
        if (this.done) return;
        const start = performance.now();
        do {
            if (this.index >= this.candidates.length) {
                if (this.refined) { this.done = true; break; }
                this.refined = true;
                const best = { ...this.best };
                for (const da of [-6, -3, 0, 3, 6]) for (const dp of [-6, -3, 0, 3, 6]) this.candidates.push({ ...best, angle: clamp(best.angle + da, 5, 85), power: clamp(best.power + dp, 10, 100) });
            }
            const shot = this.candidates[this.index++];
            const result = this.evaluate ? this.evaluate(shot) : evaluateShot(this.actor, this.target, this.terrain, shot, this.roster);
            const { score } = result;
            const choices = result.hit ? this.hits : this.misses;
            if (!choices.some(c => c.shot.weapon === shot.weapon && c.shot.angle === shot.angle && c.shot.power === shot.power)) {
                choices.push({ shot, harm: result.selfHarm, rank: result.hit ? score : -result.distance - weaponEnergy(shot.weapon, this.actor.id) });
                choices.sort((a, b) => a.harm - b.harm || b.rank - a.rank);
                choices.length = Math.min(6, choices.length);
            }
            this.evaluated++;
            if (score > this.bestScore) { this.bestScore = score; this.best = shot; }
        } while (performance.now() - start < budgetMs && this.evaluated < 180);
        this.cpuMs += performance.now() - start;
        if (this.cpuMs >= 200 || this.evaluated >= 180) this.done = true;
    }
}
