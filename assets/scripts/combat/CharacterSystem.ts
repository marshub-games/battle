import { BODY_H, BODY_W, DT, GRAVITY, WORLD_H, WORLD_W, CELL, JUMP, clamp } from '../config/balance';
import type { Actor, JumpAim } from '../core/types';
import { supported, bodyOverlap, type TerrainQuery } from '../terrain/TerrainGrid';

export function beginJump(a: Actor, direction: 1 | -1, aim: JumpAim = JUMP) {
    const angle = clamp(aim.angle, 5, 85) * Math.PI / 180;
    const speed = JUMP.minSpeed + JUMP.powerSpeed * clamp(aim.power, 10, 100) / 100;
    a.fallStart = a.y; a.vy = -Math.sin(angle) * speed; a.grounded = false;
    a.motion = { kind: 'jump', direction, remaining: WORLD_W, elapsed: 0, speed: Math.cos(angle) * speed };
}

/** Simulate on a copy so the guide uses the same wall, ceiling and landing rules. */
export function jumpPreview(actor: Actor, terrain: TerrainQuery, direction: 1 | -1, aim: JumpAim) {
    const ghost: Actor = { ...actor, ammo: { ...actor.ammo }, motion: null };
    beginJump(ghost, direction, aim);
    const points = [{ x: ghost.x, y: ghost.y - BODY_H / 2 }];
    for (let tick = 0; tick < 360 && ghost.hp > 0 && !ghost.grounded; tick++) {
        stepActor(ghost, terrain);
        if (tick % 3 === 0 || ghost.grounded) points.push({ x: ghost.x, y: ghost.y - BODY_H / 2 });
    }
    return points;
}

/** Swept horizontal travel; small ground steps climb slopes without crossing walls. */
export function travelPosition(a: Actor, terrain: TerrainQuery, dx: number) {
    const x = a.x + dx;
    if (x < BODY_W / 2 || x > WORLD_W - BODY_W / 2) return null;
    for (let lift = 0; lift <= (a.grounded ? 12 : 0); lift += CELL) {
        if (!bodyOverlap(terrain, x, a.y - lift)) return { x, y: a.y - lift };
    }
    return null;
}

export function stepActor(a: Actor, terrain: TerrainQuery, dt = DT): number {
    if (a.hp <= 0) return 0;
    if (bodyOverlap(terrain, a.x, a.y)) {
        let fixed = false;
        for (let distance = CELL; distance <= 64 && !fixed; distance += CELL) {
            for (const [dx, dy] of [[0, -distance], [-distance, 0], [distance, 0]]) {
                const x = a.x + dx, y = a.y + dy;
                if (x < BODY_W / 2 || x > WORLD_W - BODY_W / 2 || y < BODY_H) continue;
                if (!bodyOverlap(terrain, x, y)) { a.x = x; a.y = y; a.fallStart = y; fixed = true; break; }
            }
        }
        if (!fixed) { const damage = a.hp; a.hp = 0; return damage; }
    }
    if (a.motion) {
        a.motion.elapsed += dt;
        const distance = Math.min(a.motion.remaining, (a.motion.kind === 'walk' ? 120 : a.motion.speed ?? 0) * dt);
        const steps = Math.max(1, Math.ceil(distance / 2));
        for (let i = 0; i < steps; i++) {
            const next = travelPosition(a, terrain, a.motion.direction * distance / steps);
            if (!next) { a.motion.remaining = 0; break; }
            a.x = next.x; a.y = next.y;
            a.motion.remaining = Math.max(0, a.motion.remaining - distance / steps);
            // A ledge loses support during the sweep, before another slope step is allowed.
            if (a.grounded && !supported(terrain, a.x, a.y)) { a.grounded = false; a.fallStart = a.y; }
        }
    }
    if (a.vy >= 0 && supported(terrain, a.x, a.y)) {
        a.grounded = true; a.vy = 0;
        if (a.motion && (a.motion.kind === 'jump' || a.motion.remaining < .001)) a.motion = null;
        return 0;
    }
    if (a.grounded) { a.fallStart = a.y; a.grounded = false; }
    a.vy += GRAVITY * dt;
    const move = a.vy * dt;
    const steps = Math.max(1, Math.ceil(Math.abs(move) / 2));
    for (let i = 0; i < steps; i++) {
        const next = a.y + move / steps;
        if (bodyOverlap(terrain, a.x, next) || (move >= 0 && supported(terrain, a.x, next))) {
            // Stay at the last clear position; substep precision prevents thin-floor tunneling.
            if (!bodyOverlap(terrain, a.x, next)) a.y = next;
            a.vy = 0;
            // A ceiling stops ascent, then gravity brings the tank back down.
            if (move < 0) { a.grounded = false; return 0; }
            a.grounded = true;
            if (a.motion && (a.motion.kind === 'jump' || a.motion.remaining < .001)) a.motion = null;
            const damage = Math.min(a.hp, 30, Math.max(0, Math.floor((a.y - a.fallStart - 80) / 10) * 2));
            a.hp -= damage; return damage;
        }
        a.y = next;
        if (a.y - BODY_H > WORLD_H) { const damage = a.hp; a.hp = 0; return damage; }
    }
    return 0;
}
