import { BODY_W, BODY_H, CELL, ENERGY, clamp } from '../config/balance';
import { blastProfile } from '../config/weapons';
import { SeededRandom } from '../core/SeededRandom';
import type { Actor, Explosion } from '../core/types';
import type { TerrainQuery } from '../terrain/TerrainGrid';

export function shieldedDamage(amount: number, shield: number) {
    // Round absorption down so every positive blast still damages health.
    const absorbed = Math.min(shield, Math.floor(amount * ENERGY.shieldReduction));
    return { damage: amount - absorbed, absorbed };
}

export function criticalMultiplier(random: SeededRandom) {
    return random.next() < 0.44 ? random.between(1.5, 2) : 1;
}

export function explosionDamage(e: Explosion, actor: Actor, terrain: TerrainQuery) {
    if (actor.hp <= 0) return 0;
    const w = blastProfile(e);
    const tx = clamp(e.x, actor.x - BODY_W / 2, actor.x + BODY_W / 2);
    const ty = clamp(e.y, actor.y - BODY_H, actor.y);
    const distance = Math.hypot(tx - e.x, ty - e.y);
    if (distance >= w.radius) return 0;
    let blocked = false;
    if (e.direct !== actor.id) {
        const steps = Math.ceil(distance / CELL);
        // Ignore the first cell at the contact point, which may lie in the hit surface.
        for (let i = 2; i < steps; i++) {
            if (terrain.solid(e.x + (tx - e.x) * i / steps, e.y + (ty - e.y) * i / steps)) { blocked = true; break; }
        }
    }
    return Math.round(w.damage * (1 - distance / w.radius) * (blocked ? 0.5 : 1) + 1e-9);
}
