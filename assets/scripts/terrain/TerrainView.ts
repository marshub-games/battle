import { Node, Sprite, SpriteFrame, Texture2D, UITransform } from 'cc';
import { CELL } from '../config/balance';
import { hardnessAtDepth, TerrainMaterial, type TerrainGrid } from './TerrainGrid';

const coverColors = {
    [TerrainMaterial.Wood]: [163, 105, 66],
    [TerrainMaterial.Leaves]: [78, 166, 69],
    [TerrainMaterial.Stone]: [146, 134, 173],
    [TerrainMaterial.Brick]: [165, 178, 203],
} as const;
import { uiNode } from '../ui/Widgets';

const DEEP_ROCK = [43, 53, 78] as const;

export class TerrainView {
    private readonly node: Node;
    private readonly layerShade: Float32Array;
    private readonly texture = new Texture2D();
    private readonly frame = new SpriteFrame();
    private readonly pixels: Uint8Array;
    private grid: TerrainGrid | null = null;

    constructor(parent: Node, cols: number, rows: number) {
        this.node = uiNode(parent, 'Terrain');
        this.node.getComponent(UITransform)!.setAnchorPoint(0, 1);
        this.pixels = new Uint8Array(cols * rows * 4);
        this.layerShade = Float32Array.from({ length: rows }, (_, row) => (hardnessAtDepth(row * CELL) - 1) / 7);
        this.texture.reset({ width: cols, height: rows, format: Texture2D.PixelFormat.RGBA8888 });
        this.texture.setFilters(Texture2D.Filter.LINEAR, Texture2D.Filter.LINEAR);
        this.frame.texture = this.texture;
        const sprite = this.node.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.spriteFrame = this.frame;
        this.node.getComponent(UITransform)!.setContentSize(cols * CELL, rows * CELL);
    }

    sync(grid: TerrainGrid) {
        const { cols, rows, dirty } = grid;
        if (this.grid === grid && !dirty) return;
        const full = this.grid !== grid;
        this.grid = grid;
        const x0 = full ? 0 : Math.max(0, Math.floor(dirty!.x / CELL) - 1);
        const y0 = full ? 0 : Math.max(0, Math.floor(dirty!.y / CELL) - 1);
        const x1 = full ? cols : Math.min(cols, Math.ceil((dirty!.x + dirty!.w) / CELL) + 1);
        const y1 = full ? rows : Math.min(rows, Math.ceil((dirty!.y + dirty!.h) / CELL) + 3);
        for (let row = y0; row < y1; row++) {
            for (let col = x0; col < x1; col++) {
                const cell = row * cols + col;
                const index = cell * 4;
                const material = grid.data[cell] as TerrainMaterial;
                if (material === TerrainMaterial.Air) {
                    this.pixels[index + 3] = 0;
                    continue;
                }
                if (material !== TerrainMaterial.Soil) {
                    const color = coverColors[material];
                    const rim = row === 0 || !grid.data[cell - cols];
                    const seam = material === TerrainMaterial.Brick &&
                        (row % 5 === 0 || (col + Math.floor(row / 5) * 4) % 9 === 0);
                    const light = rim ? 36 : seam ? -26 : Math.sin(col * .29 + row * .14) * 12;
                    for (let channel = 0; channel < 3; channel++) this.pixels[index + channel] = color[channel] + light;
                    this.pixels[index + 3] = 255;
                    continue;
                }
                const depth = grid.depth(col * CELL, row * CELL);
                const surface = depth < 28 && (row < 3 || !grid.data[cell - cols * 3]);
                const top = row === 0 || !grid.data[cell - cols];
                const underside = row < rows - 1 && !grid.data[cell + cols];
                const bands = Math.sin((row + Math.sin(col * .058) * 3) * .31) * 5;
                const flecks = (row * 13 + col * 7) % 89 === 0 ? 12 : 0;
                const depthShade = this.layerShade[Math.floor(depth / CELL)];
                const base = grid.mapPalette;
                const light = surface ? top ? 29 : 0 : top ? 22 : underside ? -30 : bands + flecks;
                for (let channel = 0; channel < 3; channel++) {
                    const tint = surface ? base[channel] : base[channel + 3] + (DEEP_ROCK[channel] - base[channel + 3]) * depthShade;
                    this.pixels[index + channel] = Math.max(0, Math.min(255, tint + light));
                }
                this.pixels[index + 3] = 255;
            }
        }
        this.texture.uploadData(this.pixels);
        grid.dirty = null;
    }

    destroy() {
        this.frame.destroy();
        this.texture.destroy();
    }
}
