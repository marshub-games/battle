import { CELL, WORLD_W, WORLD_H, ORIGINAL_WORLD_H, UNDERGROUND_DEPTH_SCALE, BODY_W, BODY_H } from '../config/balance';
import { getMap, type Cover, type MapId } from '../config/maps';
import { SeededRandom } from '../core/SeededRandom';

export const enum TerrainMaterial { Air, Soil, Wood, Leaves, Stone, Brick }

export interface TerrainQuery {
    solid(x: number, y: number): boolean;
    craterRadius?(x: number, y: number, radius: number): number;
    hardness?(x: number, y: number): number;
}

export function hardnessAtDepth(depth: number) {
    return 1 + 7 * (1 - Math.exp(-Math.max(0, depth - 60) / 1500));
}
export interface DirtyRect { x: number; y: number; w: number; h: number; }
export class TerrainGrid implements TerrainQuery {
    readonly cols = WORLD_W / CELL;
    readonly rows = WORLD_H / CELL;
    readonly data = new Uint8Array(this.cols * this.rows);
    private readonly originalSurface = new Float32Array(this.cols);
    readonly mapPalette: readonly number[];
    readonly spawnX: readonly [number, number];
    readonly layoutName: string;
    readonly positionNames: readonly [string, string];
    version = 0;
    dirty: DirtyRect | null = null;
    constructor(mapId: MapId = 'valley', seed = 1729) {
        const map = getMap(mapId);
        const random = new SeededRandom(seed);
        const layoutRandom = new SeededRandom(seed ^ 0x51ed270b);
        const layout = map.layouts[Math.floor(layoutRandom.next() * map.layouts.length)];
        this.spawnX = layout.spawns;
        this.layoutName = layout.name;
        this.positionNames = layout.spawns.map(x => map.positions.find(position => position[1] === x)![0]) as [string, string];
        this.mapPalette = map.palette;
        const offsets = map.points.map(([x]) => {
            const distance = Math.min(...map.positions.map(([, positionX]) => Math.abs(positionX - x)));
            return random.between(-map.roughness, map.roughness) * Math.min(1, Math.max(0, (distance - 180) / 160));
        });
        for (let col = 0; col < this.cols; col++) {
            const x = col * CELL;
            const index = map.points.findIndex(p => p[0] >= x);
            const b = map.points[Math.max(1, index)];
            const a = map.points[Math.max(0, index - 1)];
            const t = (x - a[0]) / (b[0] - a[0]);
            const low = a[1] + offsets[Math.max(0, index - 1)];
            const high = b[1] + offsets[Math.max(1, index)];
            const y = low + (high - low) * (1 - Math.cos(t * Math.PI)) / 2;
            this.originalSurface[col] = y;
            const surfaceRow = Math.ceil(y / CELL);
            const originalRows = ORIGINAL_WORLD_H / CELL - surfaceRow;
            const bottom = surfaceRow + originalRows * UNDERGROUND_DEPTH_SCALE;
            const masonryDepth = map.masonry?.find(([left, width]) => x >= left && x < left + width)?.[2] ?? 0;
            for (let row = surfaceRow; row < bottom; row++) {
                this.data[row * this.cols + col] = (row - surfaceRow) * CELL < masonryDepth ? TerrainMaterial.Brick : TerrainMaterial.Soil;
            }
        }
        for (const [center, depth, rx, ry] of map.caves) {
            // Keep narrow pillars intact and the two forts' caves mirrored.
            const x = center + (map.id === 'forts' ? 0 : random.between(-12, 12));
            const y = depth + (map.id === 'forts' ? 0 : random.between(-10, 10));
            for (let row = Math.max(0, Math.floor((y - ry) / CELL)); row < Math.min(this.rows, Math.ceil((y + ry) / CELL)); row++) {
                for (let col = Math.max(0, Math.floor((x - rx) / CELL)); col < Math.min(this.cols, Math.ceil((x + rx) / CELL)); col++) {
                    if (((col * CELL + CELL / 2 - x) / rx) ** 2 + ((row * CELL + CELL / 2 - y) / ry) ** 2 <= 1) this.data[row * this.cols + col] = 0;
                }
            }
        }
        // A shared offset on symmetric forts keeps their cover fair across seeds.
        const fortOffset = random.between(-8, 8);
        for (const [kind, x, width, height] of map.cover) {
            const offset = map.id === 'forts' ? fortOffset * (x < WORLD_W / 2 ? 1 : -1) : random.between(-10, 10);
            const scale = map.id === 'forts' ? 1 : random.between(.94, 1.06);
            this.placeCover(kind, x + offset, width * scale, height * scale);
        }
        this.dirty = { x: 0, y: 0, w: WORLD_W, h: WORLD_H };
    }
    private placeCover(kind: Cover[0], x: number, width: number, height: number) {
        const ground = this.originalSurface[Math.floor(x / CELL)];
        const left = Math.max(0, Math.floor((x - width / 2) / CELL));
        const right = Math.min(this.cols, Math.ceil((x + width / 2) / CELL));
        for (let col = left; col < right; col++) {
            const columnGround = this.originalSurface[col];
            const across = Math.abs((col + .5) * CELL - x) / (width / 2);
            if (across > 1) continue;
            for (let row = Math.floor((ground - height) / CELL); row * CELL < Math.max(ground, columnGround) + CELL; row++) {
                const index = row * this.cols + col;
                if (this.data[index]) continue;
                const up = (ground - (row + .5) * CELL) / height;
                let material = TerrainMaterial.Air;
                if (kind === 'tree' || kind === 'pine') {
                    if (across < .19 && up < .64) material = TerrainMaterial.Wood;
                    if (kind === 'tree' && across ** 2 + ((up - .67) / .33) ** 2 <= 1) material = TerrainMaterial.Leaves;
                    if (kind === 'pine' && up > .23) {
                        const tier = Math.min(2, Math.floor((up - .23) / .25));
                        const spread = (1 - tier * .24) * (1 - ((up - .23) - tier * .25) / .33);
                        if (across < spread) material = TerrainMaterial.Leaves;
                    }
                } else if (kind === 'rock') {
                    if (up <= Math.sqrt(1 - across ** 2) * (.93 + Math.sin(col * .23) * .06)) material = TerrainMaterial.Stone;
                } else if (up <= (across < .27 || across > .63 ? 1 : .77)) {
                    material = TerrainMaterial.Brick;
                }
                if (material) this.data[index] = material;
            }
        }
    }

    solid(x: number, y: number) {
        if (x < 0 || x >= WORLD_W || y < 0 || y >= WORLD_H) return false;
        return this.data[(y / CELL | 0) * this.cols + (x / CELL | 0)] !== TerrainMaterial.Air;
    }
    circleSolid(x: number, y: number, r: number) {
        return circleSolid(this, x, y, r);
    }
    /** Depth is measured from the immutable surface, including after repeated digging. */
    depth(x: number, y: number) {
        const col = Math.max(0, Math.min(this.cols - 1, Math.floor(x / CELL)));
        return Math.max(0, y - this.originalSurface[col]);
    }
    hardness(x: number, y: number) {
        return hardnessAtDepth(this.depth(x, y));
    }
    craterRadius(x: number, y: number, radius: number) {
        return radius / this.hardness(x, y);
    }
    carve(x: number, y: number, radius: number) {
        radius = this.craterRadius(x, y, radius);
        const x0 = Math.max(0, Math.floor((x - radius) / CELL));
        const y0 = Math.max(0, Math.floor((y - radius) / CELL));
        const x1 = Math.min(this.cols - 1, Math.ceil((x + radius) / CELL));
        const y1 = Math.min(this.rows - 1, Math.ceil((y + radius) / CELL));
        let changed = 0;
        for (let row = y0; row <= y1; row++) for (let col = x0; col <= x1; col++) {
            if ((col * CELL + CELL / 2 - x) ** 2 + (row * CELL + CELL / 2 - y) ** 2 <= radius ** 2) {
                const i = row * this.cols + col;
                if (this.data[i]) changed++;
                this.data[i] = TerrainMaterial.Air;
            }
        }
        if (changed) {
            this.version++;
            const rect = { x: x0 * CELL, y: y0 * CELL, w: (x1 - x0 + 1) * CELL, h: (y1 - y0 + 1) * CELL };
            const d = this.dirty;
            this.dirty = d ? { x: Math.min(d.x, rect.x), y: Math.min(d.y, rect.y), w: Math.max(d.x + d.w, rect.x + rect.w) - Math.min(d.x, rect.x), h: Math.max(d.y + d.h, rect.y + rect.h) - Math.min(d.y, rect.y) } : rect;
        }
        return changed;
    }
    /** Mode geometry shares the terrain collision grid and dirty upload. */
    fillRect(x: number, y: number, width: number, height: number, material: TerrainMaterial = TerrainMaterial.Brick) {
        const left = Math.max(0, Math.floor(x / CELL)), right = Math.min(this.cols, Math.ceil((x + width) / CELL));
        const top = Math.max(0, Math.floor(y / CELL)), bottom = Math.min(this.rows, Math.ceil((y + height) / CELL));
        for (let row = top; row < bottom; row++) this.data.fill(material, row * this.cols + left, row * this.cols + right);
        this.version++; this.dirty = { x: 0, y: 0, w: WORLD_W, h: WORLD_H };
    }
    arena(surface = 680) {
        this.data.fill(0); this.data.fill(TerrainMaterial.Soil, surface / CELL * this.cols);
        this.originalSurface.fill(surface);
        this.version++; this.dirty = { x: 0, y: 0, w: WORLD_W, h: WORLD_H };
    }
    spawnY(x: number) {
        for (let y = BODY_H; y < WORLD_H; y += CELL) if (supported(this, x, y) && !bodyOverlap(this, x, y)) return y;
        throw new Error('No valid spawn point on this map');
    }
}
export function circleSolid(terrain: TerrainQuery, x: number, y: number, r: number) {
    if (terrain.solid(x, y)) return true;
    for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        if (terrain.solid(x + Math.cos(a) * r, y + Math.sin(a) * r)) return true;
    }
    return false;
}
export function supported(t: TerrainQuery, x: number, footY: number) {
    for (let dx = -BODY_W / 2 + 2; dx < BODY_W / 2; dx += CELL) if (t.solid(x + dx, footY + 1)) return true;
    return false;
}
export function bodyOverlap(t: TerrainQuery, x: number, footY: number) {
    for (let dy = -BODY_H; dy < 0; dy += CELL) for (let dx = -BODY_W / 2 + 2; dx < BODY_W / 2; dx += CELL) {
        if (t.solid(x + dx, footY + dy)) return true;
    }
    return false;
}
// A read-only local carve overlay for AI support prediction.
export function carvedView(t: TerrainQuery, x: number, y: number, r: number): TerrainQuery {
    r = t.craterRadius?.(x, y, r) ?? r;
    return { craterRadius: t.craterRadius?.bind(t), solid: (px, py) => (Math.floor(px / CELL) * CELL + CELL / 2 - x) ** 2 + (Math.floor(py / CELL) * CELL + CELL / 2 - y) ** 2 > r * r && t.solid(px, py) };
}
