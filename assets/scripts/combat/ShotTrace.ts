import type { ActorId, Explosion, Projectile, Shot } from '../core/types';

export interface TracePoint { x: number; y: number; }
export interface ProjectilePath {
    points: TracePoint[];
    impact: TracePoint | null;
}
export interface ShotTrace {
    actor: ActorId;
    shot: Shot;
    paths: ProjectilePath[];
}

/** Records the fixed-step live simulation, independently of rendering/frame rate. */
export class ShotTraceRecorder {
    readonly trace: ShotTrace;
    private projectiles = new Map<Projectile, { path: ProjectilePath; spacing: number }>();
    constructor(actor: ActorId, shot: Shot, projectiles: Projectile[]) {
        this.trace = { actor, shot: { ...shot }, paths: [] };
        projectiles.forEach(p => this.sample(p));
    }
    sample(p: Projectile, force = false, impact: Explosion | null = null) {
        let entry = this.projectiles.get(p);
        if (!entry) {
            const path: ProjectilePath = { points: [{ x: p.x, y: p.y }], impact: null };
            entry = { path, spacing: 16 };
            this.projectiles.set(p, entry);
            this.trace.paths.push(path);
        }
        const { path } = entry;
        const last = path.points[path.points.length - 1];
        const distance = Math.hypot(p.x - last.x, p.y - last.y);
        if (distance > .01 && (force || impact || !p.active || distance >= entry.spacing)) {
            path.points.push({ x: p.x, y: p.y });
            // Keep the launch and endpoint while bounding memory for long flights.
            if (path.points.length > 256) {
                path.points = path.points.filter((_, i, points) => i % 2 === 0 || i === points.length - 1);
                entry.spacing *= 2;
            }
        }
        if (impact) path.impact = { x: impact.x, y: impact.y };
    }
}
