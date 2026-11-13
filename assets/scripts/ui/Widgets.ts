import { Color, EventTouch, Graphics, Label, Node, UITransform } from 'cc';

import type { WeaponId } from '../config/weapons';

export const ink = '#173258';
export const paper = '#fff9ec';
export const mint = '#a8defa';
export const gold = '#ffcf45';

export function uiNode(parent: Node, name: string, width = 0, height = 0, x = 0, y = 0) {
    const node = new Node(name);
    node.layer = parent.layer;
    parent.addChild(node);
    node.addComponent(UITransform).setContentSize(width, height);
    node.setPosition(x, y);
    return node;
}

export function label(parent: Node, name: string, value: string, size: number, x: number, y: number, color = paper, bold = false) {
    const text = uiNode(parent, name, 0, 0, x, y).addComponent(Label);
    text.fontSize = size;
    text.lineHeight = size + 7;
    text.isBold = bold;
    text.color = new Color(color);
    text.string = value;
    return text;
}

export function paint(g: Graphics, color: string, x: number, y: number, width: number, height: number, radius = 0) {
    if (width <= 0 || height <= 0) return;
    g.fillColor = new Color(color);
    if (radius) g.roundRect(x, y, width, height, radius);
    else g.rect(x, y, width, height);
    g.fill();
}

export class Control {
    readonly node: Node;
    readonly text: Label;
    private readonly shape: Graphics;
    private enabled = true;
    private style = '';
    private readonly face: Node;
    private touch: number | null = null;

    constructor(parent: Node, name: string, private width: number, private height: number, x: number, y: number, action: () => void, size = 23) {
        this.node = uiNode(parent, name, width, height, x, y);
        this.face = uiNode(this.node, 'Button face');
        this.shape = this.face.addComponent(Graphics);
        this.text = label(this.face, 'Label', '', size, 0, 0, paper, true);
        this.node.on(Node.EventType.TOUCH_START, (e: EventTouch) => {
            e.propagationStopped = true;
            if (this.enabled && this.touch === null && e.getID() !== null) {
                this.touch = e.getID();
                this.face.setPosition(0, -4);
            }
        });
        this.node.on(Node.EventType.TOUCH_END, (e: EventTouch) => {
            e.propagationStopped = true;
            if (e.getID() !== this.touch) return;
            this.touch = null;
            this.face.setPosition(0, 0);
            if (this.enabled) action();
        });
        this.node.on(Node.EventType.TOUCH_CANCEL, (e: EventTouch) => {
            if (e.getID() === this.touch) {
                this.touch = null;
                this.face.setPosition(0, 0);
            }
        });
    }

    weaponIcon(weapon: WeaponId) {
        this.text.node.setPosition(0, -14);
        const icon = uiNode(this.face, 'Weapon icon', 0, 0, 0, 13).addComponent(Graphics);
        const capsule = (color: string, x: number, y: number, w: number, h: number) =>
            paint(icon, color, x, y, w, h, h / 2);
        const dark = '#132b50';
        if (weapon === 'scatter') {
            for (const x of [-14, -4, 6]) {
                capsule(dark, x, -7, 8, 16);
                capsule('#ffca64', x + 1, -5, 6, 12);
            }
            return;
        }
        if (weapon === 'grenade') {
            capsule(dark, -10, -10, 20, 19);
            capsule('#64d49d', -8, -8, 16, 15);
            paint(icon, '#e8fff0', -4, 8, 8, 4, 2);
            paint(icon, '#a8f5c9', -5, 1, 10, 3, 1);
            return;
        }
        const heavy = weapon === 'heavy';
        const drill = weapon === 'drill';
        const width = heavy ? 32 : 27;
        capsule(dark, -width / 2, -8, width, 16);
        capsule(heavy ? '#ff7c5c' : drill ? '#98ddff' : '#ffcf45', 2 - width / 2, -6, width - 4, 12);
        paint(icon, '#fff7db', -width / 2 + 6, 2, width - 14, 3, 1);
        if (drill) {
            icon.fillColor = new Color('#edfaff');
            icon.moveTo(5, -5);
            icon.lineTo(16, 0);
            icon.lineTo(5, 5);
            icon.close();
            icon.fill();
        }
    }

    show(value: string, enabled = true, selected = false) {
        this.enabled = enabled;
        if (!enabled) {
            this.touch = null;
            this.face.setPosition(0, 0);
        }
        if (this.text.string !== value) this.text.string = value;
        const style = [enabled, selected].join(':');
        if (style === this.style) return;
        this.style = style;
        this.shape.clear();
        const { width, height } = this;
        const main = width >= 300 && selected;
        const rim = enabled ? selected ? '#fff3ab' : '#8fc5ff' : '#495e80';
        const face = enabled ? selected ? gold : '#3466ad' : '#263e61';
        const lip = enabled ? selected ? '#e69c26' : '#244a87' : '#203552';
        const radius = main ? 22 : 15;
        paint(this.shape, '#101e3d', -width / 2, -height / 2 - 6, width, height + 3, radius);
        paint(this.shape, rim, -width / 2, -height / 2, width, height, radius);
        paint(this.shape, lip, 2 - width / 2, 2 - height / 2, width - 4, height - 4, radius - 2);
        paint(this.shape, face, 3 - width / 2, 8 - height / 2, width - 6, height - 11, radius - 3);
        if (enabled) paint(this.shape, selected ? '#ffeca2' : '#5687c8', 12 - width / 2, height / 2 - 12, width - 24, 5, 3);
        this.text.color = new Color(enabled ? selected ? ink : paper : '#a5b9d9');
    }
}
