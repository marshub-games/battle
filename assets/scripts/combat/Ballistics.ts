import { BODY_W, BODY_H, CELL, DT, GRAVITY, WORLD_W, WORLD_H, clamp } from '../config/balance';
import { DRILL_DISTANCE, DRILL_SPEED, DRILL_RADIUS, FLAME_INTERVAL, FLAME_PULSES, GRENADE_FUSE, RICOCHET_BOUNCES, STICKY_FUSE, terrainBlasts, WEAPONS } from '../config/weapons';
import type { Actor, ActorId, Projectile, Shot, Explosion } from '../core/types';
import { circleSolid, supported, type TerrainQuery } from '../terrain/TerrainGrid';
import { stepActor } from './CharacterSystem';

export function actorHit(a: Actor, x: number, y: number, r = 0) {
    return a.hp > 0 && x >= a.x - BODY_W / 2 - r && x <= a.x + BODY_W / 2 + r && y >= a.y - BODY_H - r && y <= a.y + r;
}
export function createProjectiles(actor: Actor, shot: Shot): Projectile[] {
    const spread = Math.min(7, Math.max(1, shot.angle - 1), Math.max(1, 89 - shot.angle));
    const offsets = shot.weapon === 'scatter' ? [-spread, 0, spread] : [0];
    return offsets.map(offset => launchProjectile(actor, { ...shot, angle: shot.angle + offset }, WEAPONS[shot.weapon].speed));
}

function launchProjectile(actor: Actor, shot: Shot, speedBonus: number): Projectile {
    const a = (shot.weapon === 'scatter' ? clamp(shot.angle, 1, 89) : clamp(shot.angle, 5, 85)) * Math.PI / 180;
    const speed = 150 + speedBonus * clamp(shot.power, 10, 100) / 100;
    return {
        x: actor.x + shot.direction * Math.cos(a) * 38, y: actor.y - 30 - Math.sin(a) * 38,
        vx: shot.direction * Math.cos(a) * speed, vy: -Math.sin(a) * speed,
        age: 0, weapon: shot.weapon, owner: actor.id, clearedOwner: false, active: true,
        fuse: shot.weapon === 'grenade' ? GRENADE_FUSE : undefined,
    };
}

function bounce(p: Projectile, t: TerrainQuery, previousX: number, previousY: number) {
    // Sample the actual destructible surface, including sloped walls and ceilings.
    let nx = 0, ny = 0;
    for (let i = 0; i < 16; i++) {
        const angle = i * Math.PI / 8, dx = Math.cos(angle), dy = Math.sin(angle);
        if (t.solid(p.x + dx * 8, p.y + dy * 8)) { nx -= dx; ny -= dy; }
    }
    let length = Math.hypot(nx, ny);
    if (length < .01) { nx = -p.vx; ny = -p.vy; length = Math.hypot(nx, ny) || 1; }
    nx /= length; ny /= length;
    const dot = p.vx * nx + p.vy * ny;
    const damping = p.weapon === 'grenade' ? .55 : .82;
    if (dot < 0) { p.vx -= 2 * dot * nx; p.vy -= 2 * dot * ny; }
    p.vx *= damping; p.vy *= damping;
    p.x = previousX; p.y = previousY;
    if (!circleSolid(t, previousX + nx * 3, previousY + ny * 3, 5)) { p.x += nx * 3; p.y += ny * 3; }
    p.bounces = (p.bounces ?? 0) + 1;
    if (p.weapon === 'grenade' && Math.hypot(p.vx, p.vy) < 45) { p.resting = true; p.vx = p.vy = 0; }
}

export interface ProjectileWorld {
    ignoreActors?: boolean;
    step(p: Projectile, previousX: number, previousY: number): 'bounce' | 'impact' | undefined;
}
export function advanceProjectile(p: Projectile, t: TerrainQuery, actors: Actor[], dt = DT, drill?: (x: number, y: number, radius: number) => void, world?: ProjectileWorld): Explosion | null {
    if (!p.active) return null;
    p.age += dt;
    const impact = (direct?: ActorId): Explosion => ({ x: p.x, y: p.y, weapon: p.weapon, stage: p.stage, direct,
        objectHit: p.objectHit, damageScale: (p.damageScale ?? 1) * (p.boardBounce ? 1.3 : 1), craterScale: p.craterScale });
    const explode = (direct?: ActorId): Explosion => { p.active = false; return impact(direct); };
    if ((p.age > 8 && p.fuse === undefined) || p.x < -150 || p.x > WORLD_W + 150 || p.y > WORLD_H + 50 || p.y < -1800) { p.active = false; return null; }
    if (p.attached) {
        const actor = actors[p.attached.actor];
        p.x = actor.x + p.attached.dx; p.y = actor.y + p.attached.dy;
    }
    if (p.fuse !== undefined) {
        p.fuse = Math.max(0, p.fuse - dt);
        if (p.fuse <= 1e-6) {
            if (p.stage === 'flame') {
                p.pulses = (p.pulses ?? FLAME_PULSES) - 1;
                p.active = p.pulses > 0;
                p.fuse = FLAME_INTERVAL;
                return impact();
            }
            return explode(p.attached?.actor);
        }
    }
    if (p.attached) return null;
    if (p.resting) {
        if (circleSolid(t, p.x, p.y, 8)) return null;
        p.resting = false; // If the support is destroyed, the payload falls too.
    }
    if (p.drillRemaining === undefined) p.vy += GRAVITY * dt;
    const travel = Math.hypot(p.vx, p.vy) * dt;
    const fraction = travel > 0 ? Math.min(1, (p.drillRemaining ?? travel) / travel) : 1;
    const dx = p.vx * dt * fraction, dy = p.vy * dt * fraction;
    const distance = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(distance / (CELL / 2)));
    for (let i = 0; i < steps; i++) {
        const previousX = p.x, previousY = p.y;
        p.x += dx / steps; p.y += dy / steps;
        const interaction = world?.step(p, previousX, previousY);
        if (interaction === 'impact') return explode();
        if (interaction === 'bounce') return null;
        if (!actorHit(actors[p.owner], p.x, p.y, 7)) p.clearedOwner = true;
        if (p.stage !== 'flame' && !world?.ignoreActors) for (const a of actors) {
            if ((a.id !== p.owner || p.clearedOwner) && actorHit(a, p.x, p.y, 5)) {
                if (p.weapon !== 'sticky') return explode(a.id);
                p.attached = { actor: a.id, dx: p.x - a.x, dy: p.y - a.y };
                p.fuse = STICKY_FUSE; p.vx = p.vy = 0;
                return null;
            }
        }
        if (p.drillRemaining !== undefined) {
            p.drillRemaining = Math.max(0, p.drillRemaining - distance / steps);
            drill?.(p.x, p.y, DRILL_RADIUS);
            if (p.drillRemaining < 1e-6) return explode();
            continue;
        }
        if (!circleSolid(t, p.x, p.y, 5)) continue;
        if (p.weapon === 'grenade' || (p.weapon === 'ricochet' && (p.bounces ?? 0) < RICOCHET_BOUNCES)) {
            bounce(p, t, previousX, previousY);
            return null;
        }
        if (p.weapon === 'sticky' || p.stage === 'flame') {
            p.x = previousX; p.y = previousY; p.vx = p.vy = 0; p.resting = true;
            p.fuse ??= p.stage === 'flame' ? FLAME_INTERVAL : STICKY_FUSE;
            return null;
        }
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

/** The live game, previews and AI share the same secondary-projectile rules. */
export function impactProjectiles(p: Projectile, e: Explosion): Projectile[] {
    if (p.stage) return [];
    const child = (x: number, y: number, vx: number, vy: number, stage: Projectile['stage']): Projectile => ({
        x, y, vx, vy, stage, age: 0, weapon: p.weapon, owner: p.owner, clearedOwner: true, active: true,
        damageScale: p.damageScale, craterScale: p.craterScale, boardBounce: p.boardBounce,
    });
    const speed = Math.hypot(p.vx, p.vy) || 1;
    // Scatter from the air side of the contact so fragments do not start inside walls.
    const x = e.x - p.vx / speed * 12, y = e.y - p.vy / speed * 12;
    if (p.weapon === 'cluster') {
        return [-2, -1, 0, 1, 2].map(i => child(x, y, i * 110 + p.vx * .12, -260 + Math.abs(i) * 25, 'fragment'));
    }
    if (p.weapon === 'napalm') {
        return [-2, -1, 0, 1, 2].map(i => ({ ...child(x, y, i * 100, -90, 'flame'), pulses: FLAME_PULSES }));
    }
    if (p.weapon === 'airstrike') {
        // All bombs enter above the authored surface; overhead terrain can intercept them.
        const top = Math.max(-1600, Math.min(-240, e.y - 700));
        return [-2, -1, 0, 1, 2].map(i => child(clamp(e.x + i * 72, 12, WORLD_W - 12), top - Math.abs(i) * 45, 0, 300, 'strike'));
    }
    return [];
}

/** Sparse private carve overlay avoids mutating the battlefield during AI evaluation. */
function simulationTerrain(base: TerrainQuery) {
    const cleared = new Set<number>();
    const cols = WORLD_W / CELL;
    return {
        hardness: base.hardness?.bind(base), craterRadius: base.craterRadius?.bind(base),
        solid: (x: number, y: number) => base.solid(x, y) && !cleared.has(Math.floor(y / CELL) * cols + Math.floor(x / CELL)),
        carve(x: number, y: number, radius: number, raw = false) {
            const r = raw ? radius : base.craterRadius?.(x, y, radius) ?? radius;
            for (let row = Math.max(0, Math.floor((y - r) / CELL)); row <= Math.min(WORLD_H / CELL - 1, Math.ceil((y + r) / CELL)); row++) {
                for (let col = Math.max(0, Math.floor((x - r) / CELL)); col <= Math.min(cols - 1, Math.ceil((x + r) / CELL)); col++) {
                    if ((col * CELL + CELL / 2 - x) ** 2 + (row * CELL + CELL / 2 - y) ** 2 <= r * r) cleared.add(row * cols + col);
                }
            }
        },
    };
}

export function simulateShot(actor: Actor, shot: Shot, terrain: TerrainQuery, actors: Actor[],
    onExplosion?: (e: Explosion, ground: TerrainQuery, simulatedActors: Actor[]) => void, world?: ProjectileWorld,
    configure?: (p: Projectile) => void) {
    const ground = simulationTerrain(terrain);
    const ghosts = actors.map(a => ({ ...a, ammo: { ...a.ammo }, motion: a.motion ? { ...a.motion } : null }));
    const projectiles = createProjectiles(ghosts[actor.id], shot);
    projectiles.forEach(p => configure?.(p));
    const explosions: Explosion[] = [];
    for (let tick = 0; tick < 1200 && projectiles.some(p => p.active); tick++) {
        const spawned: Projectile[] = [];
        for (const p of projectiles) {
            if (!p.active) continue;
            const explosion = advanceProjectile(p, ground, ghosts, DT, (x, y, r) => ground.carve(x, y, r, true), world);
            if (!explosion) continue;
            spawned.push(...impactProjectiles(p, explosion));
            explosions.push(explosion);
            onExplosion?.(explosion, ground, ghosts);
            for (const blast of terrainBlasts(explosion)) ground.carve(blast.x, blast.y, blast.radius);
        }
        projectiles.push(...spawned);
        for (const ghost of ghosts) if (!ghost.grounded || ghost.motion || !supported(ground, ghost.x, ghost.y)) stepActor(ghost, ground);
    }
    return explosions;
}
