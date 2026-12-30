import { Color, Label, Node } from 'cc';
import type { MatchState } from '../core/MatchState';
import { WorldGraphics } from './WorldGraphics';
import { label, uiNode } from './Widgets';

/** Draw objectives above terrain, using readable labels at every camera zoom. */
export class ModeScene {
    private root: Node;
    private labels = new Map<string, Label>();
    constructor(private parent: Node) { this.root = uiNode(parent, 'Mode objectives'); }
    reset() { this.root.destroy(); this.root = uiNode(this.parent, 'Mode objectives'); this.labels.clear(); }
    private text(key: string, value: string, x: number, y: number, zoom: number, tint = '#ffecae') {
        let l = this.labels.get(key);
        if (!l) {
            l = label(this.root, key, value, 16, 0, 0, tint, true); l.enableOutline = true;
            l.outlineColor = new Color('#10283b'); l.outlineWidth = 3; this.labels.set(key, l);
        }
        l.node.active = true; l.string = value; l.node.setPosition(x, -y); l.node.setScale(1 / zoom, 1 / zoom, 1);
    }
    render(g: WorldGraphics, m: MatchState, zoom: number) {
        for (const l of this.labels.values()) l.node.active = false;
        const r = m.variation;
        for (const o of r.objects) {
            if (!o.active) continue;
            const tint = o.team === 0 ? 0x74e4d5 : o.team === 1 ? 0xffb197 : 0xffdc83;
            if (o.kind !== 'platform') {
                g.fillStyle(0x10283b, .93); g.fillCircle(o.x, o.y, o.radius + 6);
                g.lineStyle(3 / zoom, tint, .9); g.strokeCircle(o.x, o.y, o.radius);
            }
            if (o.kind === 'target') {
                for (let i = 3; i > 0; i--) { g.fillStyle(i % 2 ? 0xffdc83 : 0xb74c4d); g.fillCircle(o.x, o.y, o.radius * i / 3); }
                this.text('object-' + o.id, o.value + 'pts', o.x, o.y - o.radius - 24 / zoom, zoom);
            } else if (o.kind === 'beacon') {
                g.lineStyle(8, tint); g.lineBetween(o.x, o.y - 30, o.x, o.y + 28);
                g.fillStyle(tint); g.fillTriangle(o.x, o.y - 30, o.x + 32, o.y - 13, o.x, o.y + 1);
                this.text('object-' + o.id, (o.team === undefined ? 'Neutral' : o.team === 0 ? 'Ally' : 'Enemy') + ' · ' + o.value , o.x, o.y - 34 - 22 / zoom, zoom);
            } else if (o.kind === 'core') {
                g.fillStyle(tint); g.fillRoundedRect(o.x - 24, o.y - 25, 48, 50, 9);
                g.fillStyle(0xffffff, .8); g.fillTriangle(o.x - 8, o.y + 10, o.x + 12, o.y, o.x - 8, o.y - 12);
                g.fillStyle(0x10283b); g.fillRect(o.x - 45, o.y + 46, 90, 9);
                g.fillStyle(tint); g.fillRect(o.x - 43, o.y + 48, 86 * o.hp! / o.maxHp!, 5);
                this.text('object-' + o.id, (o.team === 0 ? 'Ally Core ' : 'Enemy Core ') + o.hp, o.x, o.y - 50 - 18 / zoom, zoom);
            } else if (o.kind === 'board') {
                g.lineStyle(10, 0x7ce6e1); g.strokeCircle(o.x, o.y, o.radius - 8);
                g.lineStyle(5, 0x7ce6e1, .7);
                for (let i = -1; i <= 1; i++) g.lineBetween(o.x - 28, o.y + i * 22 - 10, o.x + 28, o.y + i * 22 + 10);
                this.text('object-' + o.id, 'Bounce +30%', o.x, o.y - o.radius - 20 / zoom, zoom);
            } else if (o.kind === 'ball') {
                g.fillStyle(0xfffcdf); g.fillCircle(o.x, o.y, o.radius - 3);
                g.fillStyle(0x19374c); g.fillCircle(o.x, o.y, 13);
                for (let i = 0; i < 5; i++) { const a = i * Math.PI * .4; g.fillCircle(o.x + Math.cos(a) * 28, o.y + Math.sin(a) * 28, 7); }
            } else if (o.kind === 'platform') {
                g.fillStyle(0xffc66d, .2); g.fillRect(o.x - 110, o.y - 16, 220, 32);
                this.text('object-' + o.id, 'R' + o.value + ' collapse', o.x, o.y - 20 / zoom, zoom);
            } else {
                g.fillStyle(o.kind === 'supply' ? 0x74e4d5 : o.kind === 'barrel' ? 0xff875b : 0xaac3d2);
                g.fillRoundedRect(o.x - o.radius * .7, o.y - o.radius * .7, o.radius * 1.4, o.radius * 1.4, 7);
                g.lineStyle(5, 0x10283b); g.lineBetween(o.x - 12, o.y, o.x + 12, o.y);
                if (o.kind === 'supply') g.lineBetween(o.x, o.y - 12, o.x, o.y + 12);
                this.text('object-' + o.id, o.kind === 'supply' ? 'Supply' : o.kind === 'barrel' ? 'Barrel' : 'Boulder', o.x, o.y - o.radius - 18 / zoom, zoom);
            }
        }
        if (m.mode === 'soccer') for (const team of [0, 1] as const) {
            const x = team ? 3020 : 180, direction = team ? 1 : -1;
            g.lineStyle(8, team ? 0xffb197 : 0x74e4d5);
            g.lineBetween(x, 680, x, 510); g.lineBetween(x, 510, x + direction * 100, 510);
            g.lineStyle(2, 0xffffff, .45);
            for (let i = 0; i <= 5; i++) g.lineBetween(x, 510 + i * 34, x + direction * 100, 510 + i * 34);
            this.text('goal-' + team, team ? 'Enemy goal' : 'Your goal', x, 510 - 22 / zoom, zoom);
        }
        if (m.phase === 'build') for (const [i, slot] of r.buildSlots().entries()) {
            if (r.built.has(i)) continue;
            g.fillStyle(0x74e4d5, .25); g.fillRect(slot.x - 22, slot.y - slot.height, 44, slot.height);
            this.text('slot-' + i, slot.name, slot.x, slot.y - slot.height - 20 / zoom, zoom);
        }
        if (m.mode === 'commander') for (const a of m.actors.slice(0, 2)) {
            if (a.hp <= 0) continue;
            const y = a.y - 65, x = a.x + 67;
            g.fillStyle(0x10283b); g.fillCircle(x, y, 35);
            g.fillStyle(0xffdc83); g.fillRect(x - 24, y, 48, 15);
            for (const dx of [-18, 0, 18]) g.fillTriangle(x + dx - 9, y + 4, x + dx, y - 17, x + dx + 9, y + 4);
        }
        if (m.mode === 'boss' && m.actors[1].hp > 0) {
            const a = m.actors[1];
            g.lineStyle(4, r.weak ? 0xffdc83 : 0xff875b, .85); g.strokeCircle(a.x, a.y - 30, r.weak ? 35 : 58);
            this.text('boss', r.weak ? 'Exposed ×1.5' : 'Boss armor', a.x, a.y - 120, zoom);
        }
    }
}
