import { BODY_W, BODY_H, CELL, DT, GRAVITY, WORLD_W, WORLD_H, clamp } from '../config/balance';
import { DRILL_DISTANCE, DRILL_SPEED, DRILL_RADIUS, WEAPONS } from '../config/weapons';
import type { Actor, Projectile, Shot, Explosion } from '../core/types';
import { bodyOverlap, circleSolid, supported, type TerrainQuery } from '../terrain/TerrainGrid';

export function actorHit(a: Actor, x: number, y: number, r = 0) {
    return a.hp > 0 && x >= a.x - BODY_W / 2 - r && x <= a.x + BODY_W / 2 + r && y >= a.y - BODY_H - r && y <= a.y + r;
}
export function createProjectiles(actor: Actor, shot: Shot): Projectile[] {
    const w = WEAPONS[shot.weapon];
    return [launchProjectile(actor, shot, w.speed)];
}

function launchProjectile(actor: Actor, shot: Shot, speedBonus: number): Projectile {
    const a = clamp(shot.angle, 5, 85) * Math.PI / 180;
    const speed = 150 + speedBonus * clamp(shot.power, 10, 100) / 100;
    return {
        x: actor.x + shot.direction * Math.cos(a) * 38, y: actor.y - 30 - Math.sin(a) * 38,
        vx: shot.direction * Math.cos(a) * speed, vy: -Math.sin(a) * speed,
        age: 0, weapon: shot.weapon, owner: actor.id, clearedOwner: false, bomblet: false, active: true,
    };
}
export function advanceProjectile(p: Projectile, t: TerrainQuery, actors: Actor[], dt = DT, drill?: (x: number, y: number, radius: number) => void): Explosion | null {
    if (!p.active) return null;
    p.age += dt;
    const explode = (direct?: 0 | 1): Explosion => { p.active = false; return { x: p.x, y: p.y, weapon: p.weapon, direct }; };
    if (p.age > 8 || p.x < -150 || p.x > WORLD_W + 150 || p.y > WORLD_H + 50 || p.y < -1800) { p.active = false; return null; }
    if (p.weapon === 'homing' && actors[1 - p.owner].hp > 0) {
        const target = actors[1 - p.owner];
        const targetAngle = Math.atan2(target.y - BODY_H / 2 - p.y, target.x - p.x);
        const currentAngle = Math.atan2(p.vy, p.vx);
        const delta = Math.atan2(Math.sin(targetAngle - currentAngle), Math.cos(targetAngle - currentAngle));
        const angle = currentAngle + delta * (1 - Math.exp(-8 * dt));
        const speed = Math.hypot(p.vx, p.vy);
        p.vx = Math.cos(angle) * speed;
        p.vy = Math.sin(angle) * speed;
    } else if (p.drillRemaining === undefined) {
        p.vy += GRAVITY * dt;
    }
    const travel = Math.hypot(p.vx, p.vy) * dt;
    const fraction = travel > 0 ? Math.min(1, (p.drillRemaining ?? travel) / travel) : 1;
    const dx = p.vx * dt * fraction, dy = p.vy * dt * fraction;
    const distance = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(distance / (CELL / 2)));
    for (let i = 0; i < steps; i++) {
        p.x += dx / steps; p.y += dy / steps;
        if (!actorHit(actors[p.owner], p.x, p.y, 7)) p.clearedOwner = true;
        for (const a of actors) {
            if ((a.id !== p.owner || p.clearedOwner) && actorHit(a, p.x, p.y, 5)) return explode(a.id);
        }
        if (p.drillRemaining !== undefined) {
            p.drillRemaining = Math.max(0, p.drillRemaining - distance / steps);
            drill?.(p.x, p.y, DRILL_RADIUS);
            if (p.drillRemaining < 1e-6) return explode();
            continue;
        }
        if (!circleSolid(t, p.x, p.y, 5)) continue;
        if (p.weapon !== 'drill') return explode();
        p.drillRemaining = DRILL_DISTANCE;
        const speed = Math.hypot(p.vx, p.vy) || 1;
        p.vx = p.vx / speed * DRILL_SPEED;
        p.vy = p.vy / speed * DRILL_SPEED;
        drill?.(p.x, p.y, DRILL_RADIUS);
        break;
    }
    return null;
}
export function blinkLanding(impact: Explosion, terrain: TerrainQuery, opponent: Actor) {
    // Prefer the closest supported landing with space for the tank and its opponent.
    let best: { x: number; y: number } | null = null;
    let bestDistance = 105;
    for (let x = Math.round(impact.x / CELL) * CELL - 96; x <= impact.x + 96; x += CELL) {
        if (x < BODY_W / 2 || x > WORLD_W - BODY_W / 2) continue;
        for (let y = Math.max(BODY_H, Math.floor((impact.y - 24) / CELL) * CELL); y <= impact.y + 72; y += CELL) {
            const distance = Math.hypot(x - impact.x, y - impact.y);
            if (distance >= bestDistance) continue;
            if (opponent.hp > 0 && Math.abs(x - opponent.x) < BODY_W && Math.abs(y - opponent.y) < BODY_H) continue;
            if (supported(terrain, x, y) && !bodyOverlap(terrain, x, y)) {
                best = { x, y };
                bestDistance = distance;
            }
        }
    }
    return best;
}

export function splitStarfall(projectile: Projectile): Projectile[] {
    if (!projectile.active || projectile.weapon !== 'starfall' || projectile.bomblet || projectile.vy < 0) return [];
    projectile.active = false;
    return [-125, 0, 125].map(offset => ({
        ...projectile, vx: projectile.vx + offset, vy: 28, active: true, bomblet: true,
    }));
}

export function simulateShot(actor: Actor, shot: Shot, terrain: TerrainQuery, actors: Actor[]) {
    const projectiles = createProjectiles(actor, shot);
    const explosions: Explosion[] = [];
    for (let tick = 0; tick < 481 && projectiles.some(p => p.active); tick++) {
        for (const p of projectiles.slice()) {
            if (!p.active) continue;
            const explosion = advanceProjectile(p, terrain, actors);
            if (explosion) explosions.push(explosion);
            else projectiles.push(...splitStarfall(p));
        }
    }
    return explosions;
}
