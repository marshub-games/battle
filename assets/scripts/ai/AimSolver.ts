import { clamp } from '../config/balance';
import { blastProfile, terrainBlasts, WEAPONS, WEAPON_IDS } from '../config/weapons';
import { simulateShot } from '../combat/Ballistics';
import { explosionDamage, shieldedDamage } from '../combat/DamageSystem';
import type { Actor, Shot, Difficulty } from '../core/types';
import { carvedView, supported, type TerrainGrid, type TerrainQuery } from '../terrain/TerrainGrid';

export function scoreShot(actor: Actor, target: Actor, terrain: TerrainGrid, shot: Shot) {
    let score = -WEAPONS[shot.weapon].energy * .18;
    let detonations = 0;
    simulateShot(actor, shot, terrain, actor.id === 0 ? [actor, target] : [target, actor], (e, ground, ghosts) => {
        if (!blastProfile(e).radius) return;
        detonations++;
        const enemyActor = ghosts[target.id], ownActor = ghosts[actor.id];
        const enemy = shieldedDamage(explosionDamage(e, enemyActor, ground), enemyActor.shield);
        const own = shieldedDamage(explosionDamage(e, ownActor, ground), ownActor.shield);
        score += Math.min(enemyActor.hp, enemy.damage) + enemy.absorbed * .4 - Math.min(ownActor.hp, own.damage) * 1.8 - own.absorbed * .5;
        if (enemyActor.hp > 0 && enemy.damage >= enemyActor.hp) score += 50;
        if (ownActor.hp > 0 && own.damage >= ownActor.hp) score -= 90;
        enemyActor.shield -= enemy.absorbed; ownActor.shield -= own.absorbed;
        enemyActor.hp = Math.max(0, enemyActor.hp - enemy.damage);
        ownActor.hp = Math.max(0, ownActor.hp - own.damage);
        const view = terrainBlasts(e).reduce(
            (before, blast) => carvedView(before, blast.x, blast.y, blast.radius), ground as TerrainQuery);
        if (supported(ground, enemyActor.x, enemyActor.y) && !supported(view, enemyActor.x, enemyActor.y)) score += 6;
        if (supported(ground, ownActor.x, ownActor.y) && !supported(view, ownActor.x, ownActor.y)) score -= 10;
        score -= Math.min(3, Math.abs(e.x - enemyActor.x) / 500);
    });
    return score - (detonations ? 0 : 20);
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
    readonly terrainVersion: number;
    constructor(private actor: Actor, private target: Actor, private terrain: TerrainGrid, difficulty: Difficulty) {
        this.terrainVersion = terrain.version;
        const angles = difficulty === 'easy' ? [44, 68, 28] : [50, 70, 30, 80, 20];
        const powers = [76, 100, 52];
        const direction = target.x > actor.x ? 1 : -1;
        const attacks = WEAPON_IDS.filter(weapon => actor.ammo[weapon] > 0 && actor.energy >= WEAPONS[weapon].energy);
        // High/low arcs and every weapon are interleaved before the refinement budget.
        for (const angle of angles) for (const power of powers) for (const weapon of attacks) {
            this.candidates.push({ weapon, angle, power, direction });
        }
        this.best.direction = direction;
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
            const score = scoreShot(this.actor, this.target, this.terrain, shot);
            this.evaluated++;
            if (score > this.bestScore) { this.bestScore = score; this.best = shot; }
        } while (performance.now() - start < budgetMs && this.evaluated < 180);
        this.cpuMs += performance.now() - start;
        if (this.cpuMs >= 200 || this.evaluated >= 180) this.done = true;
    }
}
