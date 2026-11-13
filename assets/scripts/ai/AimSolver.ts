import { clamp, MAX_HP } from '../config/balance';
import { AEGIS_SHIELD, CORRODE_SHIELD, PULSE_DRAIN, REPAIR_HP, terrainBlasts, WEAPONS, WEAPON_IDS } from '../config/weapons';
import { simulateShot } from '../combat/Ballistics';
import { explosionDamage, shieldedDamage } from '../combat/DamageSystem';
import type { Actor, Shot, Difficulty } from '../core/types';
import { carvedView, supported, type TerrainGrid, type TerrainQuery } from '../terrain/TerrainGrid';

export function scoreShot(actor: Actor, target: Actor, terrain: TerrainGrid, shot: Shot) {
    if (shot.weapon === 'aegis') {
        const missing = AEGIS_SHIELD - actor.shield;
        return missing * (actor.hp < MAX_HP * .5 ? .38 : .22) - 7;
    }
    if (shot.weapon === 'repair') return Math.min(REPAIR_HP, MAX_HP - actor.hp) * .67 - 7;
    const explosions = simulateShot(actor, shot, terrain, actor.id === 0 ? [actor, target] : [target, actor]);
    let score = -WEAPONS[shot.weapon].energy * .18;
    let enemyShield = target.shield, ownShield = actor.shield, enemyHP = target.hp;
    if (!explosions.length) score -= 20;
    for (const e of explosions) {
        const enemyBlast = explosionDamage(e, target, terrain), ownBlast = explosionDamage(e, actor, terrain);
        if (enemyBlast > 0 && e.weapon === 'corrode') {
            const stripped = Math.min(CORRODE_SHIELD, enemyShield);
            enemyShield -= stripped;
            score += stripped * .55;
        }
        const enemy = shieldedDamage(enemyBlast, enemyShield), own = shieldedDamage(ownBlast, ownShield);
        enemyShield -= enemy.absorbed; ownShield -= own.absorbed;
        const damage = enemy.damage;
        score += damage + enemy.absorbed * .4 - own.damage * 1.8 - own.absorbed * .5;
        if (enemyHP > 0 && damage >= enemyHP) score += 50;
        enemyHP -= damage;
        if (damage > 0 && e.weapon === 'pulse') score += PULSE_DRAIN * .35;
        const view = terrainBlasts(e.weapon, e.x, e.y).reduce(
            (ground, blast) => carvedView(ground, blast.x, blast.y, blast.radius), terrain as TerrainQuery);
        if (!supported(view, target.x, target.y)) score += 6;
        if (!supported(view, actor.x, actor.y)) score -= 10;
        score -= Math.min(12, Math.abs(e.x - target.x) / 180);
    }
    return score;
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
        const angles = difficulty === 'easy' ? [28, 44, 60, 76] : [22, 36, 50, 64, 78];
        const powers = [40, 52, 64, 76, 88, 100];
        const direction = target.x > actor.x ? 1 : -1;
        const affordable = WEAPON_IDS.filter(weapon => actor.ammo[weapon] > 0 && actor.energy >= WEAPONS[weapon].energy);
        if (affordable.includes('aegis') && actor.shield < AEGIS_SHIELD) this.candidates.push({ weapon: 'aegis', angle: 45, power: 75, direction });
        if (affordable.includes('repair') && actor.hp < MAX_HP) this.candidates.push({ weapon: 'repair', angle: 45, power: 75, direction });
        const attacks = affordable.filter(weapon => WEAPONS[weapon].damage > 0);
        // Interleave weapon types so the search budget covers every affordable attack.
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
                if (WEAPONS[best.weapon].speed === 0) { this.done = true; break; }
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
