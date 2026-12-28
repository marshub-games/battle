import { BODY_W, DT, ENERGY } from '../config/balance';
import { stepActor } from '../combat/CharacterSystem';
import type { Actor, Shot } from '../core/types';
import { bodyOverlap, supported, type TerrainGrid, type TerrainQuery } from '../terrain/TerrainGrid';
import { scoreShot } from './AimSolver';

export interface PositionPlan { actor: Actor; direction: 1 | -1; moves: number; cover: number; score: number; }

/** Nearby terrain between this tank and its opponent protects parts of its body. */
export function coverAt(actor: Actor, target: Actor, terrain: TerrainQuery) {
    const direction = target.x > actor.x ? 1 : -1;
    const range = Math.min(180, Math.abs(target.x - actor.x) - BODY_W);
    let cover = 0;
    for (const height of [42, 26, 10]) {
        for (let distance = BODY_W / 2 + 4; distance <= range; distance += 8) {
            if (terrain.solid(actor.x + direction * distance, actor.y - height)) {
                cover += (1 - distance / 200) * 10 / 3; break;
            }
        }
    }
    return cover;
}

/** Uses the real walking/falling physics on a copy; rejects hazardous or blocked routes. */
export function walkCandidate(actor: Actor, target: Actor, terrain: TerrainGrid, direction: 1 | -1, moves: number) {
    const ghost: Actor = { ...actor, ammo: { ...actor.ammo }, motion: null };
    for (let move = 0; move < moves; move++) {
        const startX = ghost.x;
        ghost.motion = { kind: 'walk', direction, remaining: ENERGY.moveDistance, elapsed: 0 };
        for (let tick = 0; tick < 300 && ghost.motion && ghost.hp > 0; tick++) stepActor(ghost, terrain, DT);
        if (ghost.motion || !ghost.grounded || ghost.hp < actor.hp || Math.abs(ghost.x - startX) < 24) return null;
        if (bodyOverlap(terrain, ghost.x, ghost.y) || !supported(terrain, ghost.x, ghost.y)) return null;
        if (Math.abs(ghost.x - target.x) < BODY_W + 8) return null;
    }
    return ghost;
}

export class TacticalPlanner {
    done = false;
    evaluated = 0;
    cpuMs = 0;
    best: PositionPlan;
    readonly positions: PositionPlan[];
    private queue: { position: PositionPlan; shot: Shot }[] = [];
    private scores = new Map<PositionPlan, number>();
    private index = 0;
    private coverWeight: number;
    constructor(actor: Actor, private target: Actor, private terrain: TerrainGrid, private roster: Actor[] = [actor, target].sort((a, b) => a.id - b.id)) {
        this.coverWeight = actor.hp <= actor.maxHp * .7 ? 4 : 2.8;
        const make = (candidate: Actor, direction: 1 | -1, moves: number): PositionPlan => {
            const cover = coverAt(candidate, target, terrain);
            return { actor: candidate, direction, moves, cover, score: -Infinity };
        };
        this.positions = [make({ ...actor, ammo: { ...actor.ammo }, motion: null }, 1, 0)];
        const limit = Math.min(Math.floor(actor.energy / ENERGY.moveCost), Math.floor((ENERGY.moveLimit - actor.moved) / ENERGY.moveDistance));
        for (let moves = 1; moves <= limit; moves++) for (const direction of [-1, 1] as const) {
            const ghost = walkCandidate(actor, target, terrain, direction, moves);
            if (ghost && !roster.some(other => other.id !== actor.id && other.hp > 0 && Math.abs(other.x - ghost.x) < BODY_W + 8 && Math.abs(other.y - ghost.y) < BODY_W)) this.positions.push(make(ghost, direction, moves));
        }
        this.best = this.positions[0];
        for (const position of this.positions) this.scores.set(position, -Infinity);
        // Interleaved evaluation gives both directions equal search time under the CPU cap.
        for (const angle of [25, 40, 55, 70]) for (const power of [55, 70, 85, 100]) for (const position of this.positions) {
            this.queue.push({ position, shot: { weapon: 'shell', angle, power, direction: target.x > position.actor.x ? 1 : -1 } });
        }
    }
    work(budget = 4) {
        if (this.done) return;
        const start = performance.now();
        do {
            const candidate = this.queue[this.index++];
            const score = scoreShot(candidate.position.actor, this.target, this.terrain, candidate.shot, this.roster);
            const old = this.scores.get(candidate.position)!;
            if (score > old) {
                candidate.position.score = candidate.position.cover * this.coverWeight - candidate.position.moves * 2 + score;
                this.scores.set(candidate.position, score);
            }
            this.evaluated++;
        } while (this.index < this.queue.length && performance.now() - start < budget);
        this.cpuMs += performance.now() - start;
        if (this.index >= this.queue.length || this.cpuMs >= 100) {
            this.done = true;
            const current = this.positions[0];
            this.best = this.positions.reduce((best, next) => next.score > best.score ? next : best, current);
            if (this.best.score < current.score + 3) this.best = current;
        }
    }
}
