import { BODY_W, BODY_H, CELL, DT, GRAVITY, WORLD_W, WORLD_H, clamp } from '../config/balance';
import { WEAPONS } from '../config/weapons';
import type { Actor, Projectile, Shot, Explosion } from '../core/types';
import { circleSolid, type TerrainQuery } from '../terrain/TerrainGrid';

export function actorHit(a: Actor, x: number, y: number, r = 0) {
    return a.hp > 0 && x >= a.x - BODY_W / 2 - r && x <= a.x + BODY_W / 2 + r && y >= a.y - BODY_H - r && y <= a.y + r;
}
export function createProjectiles(actor: Actor, shot: Shot): Projectile[] {
    const w = WEAPONS[shot.weapon];
    return (w.spread ? [-w.spread, 0, w.spread] : [0]).map(offset => {
        const a = clamp(shot.angle + offset, 5, 85) * Math.PI / 180;
        const speed = 150 + w.speed * clamp(shot.power, 10, 100) / 100;
        return { x: actor.x + shot.direction * Math.cos(a) * 38, y: actor.y - 30 - Math.sin(a) * 38, vx: shot.direction * Math.cos(a) * speed, vy: -Math.sin(a) * speed, age: 0, weapon: shot.weapon, owner: actor.id, clearedOwner: false, resting: false, drilled: -1, active: true };
    });
}
export function advanceProjectile(p: Projectile, t: TerrainQuery, actors: Actor[], dt = DT): Explosion | null {
    if (!p.active) return null;
    p.age += dt;
    const w = WEAPONS[p.weapon];
    const explode = (direct?: 0 | 1): Explosion => { p.active = false; return { x: p.x, y: p.y, weapon: p.weapon, direct }; };
    if (w.fuse && p.age >= w.fuse) return explode();
    if (p.age > 8 || p.x < -150 || p.x > WORLD_W + 150 || p.y > WORLD_H + 50 || p.y < -1800) { p.active = false; return null; }
    if (p.resting) return null;
    p.vy += GRAVITY * dt;
    const dx = p.vx * dt, dy = p.vy * dt;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (CELL / 2)));
    for (let i = 0; i < steps; i++) {
        const oldX = p.x, oldY = p.y;
        p.x += dx / steps; p.y += dy / steps;
        if (!actorHit(actors[p.owner], p.x, p.y, 7)) p.clearedOwner = true;
        for (const a of actors) {
            if ((a.id !== p.owner || p.clearedOwner) && actorHit(a, p.x, p.y, 5)) return explode(a.id);
        }
        const collision = circleSolid(t, p.x, p.y, 5);
        if (w.penetration && (collision || p.drilled >= 0)) {
            p.drilled = Math.max(0, p.drilled) + Math.hypot(dx / steps, dy / steps);
            if (p.drilled >= w.penetration) return explode();
            continue;
        }
        if (!collision) continue;
        if (!w.fuse) return explode();
        // Sample occupancy around contact to estimate an outward surface normal.
        let nx = 0, ny = 0;
        for (let j = 0; j < 16; j++) {
            const a = j * Math.PI / 8, sx = Math.cos(a), sy = Math.sin(a);
            if (t.solid(p.x + sx * 10, p.y + sy * 10)) { nx -= sx; ny -= sy; }
        }
        const length = Math.hypot(nx, ny);
        if (length < 0.1) { nx = -dx; ny = -dy; }
        const len = Math.hypot(nx, ny) || 1; nx /= len; ny /= len;
        const dot = p.vx * nx + p.vy * ny;
        p.vx = (p.vx - 1.55 * Math.min(0, dot) * nx) * 0.8;
        p.vy = (p.vy - 1.55 * Math.min(0, dot) * ny) * 0.8;
        p.x = oldX; p.y = oldY;
        if (Math.hypot(p.vx, p.vy) < 42) { p.resting = true; p.vx = p.vy = 0; }
        break;
    }
    return null;
}
export function simulateShot(actor: Actor, shot: Shot, terrain: TerrainQuery, actors: Actor[]) {
    const projectiles = createProjectiles(actor, shot);
    const explosions: Explosion[] = [];
    for (let tick = 0; tick < 481 && projectiles.some(p => p.active); tick++) {
        for (const p of projectiles) {
            const explosion = advanceProjectile(p, terrain, actors);
            if (explosion) explosions.push(explosion);
        }
    }
    return explosions;
}
