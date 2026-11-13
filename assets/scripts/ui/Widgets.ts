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
            if (this.touch === null || e.getID() !== this.touch) return;
            this.cancelPress();
            if (this.enabled) action();
        });
        this.node.on(Node.EventType.TOUCH_CANCEL, (e: EventTouch) => {
            if (e.getID() === this.touch) {
                this.cancelPress();
            }
        });
    }

    cancelPress() {
        this.touch = null;
        this.face.setPosition(0, 0);
    }

    private stock: Label | null = null;

    weaponStock(count: number, affordable: boolean) {
        if (!this.stock) return;
        const value = Number.isFinite(count) ? String(count) : '';
        if (this.stock.string !== value) this.stock.string = value;
        const color = count === 0 || !affordable ? '#ffb49e' : '#fff9ec';
        this.stock.color = new Color(color);
    }

    weaponIcon(weapon: WeaponId) {
        this.text.node.setPosition(0, -14);
        const icon = uiNode(this.face, 'Weapon icon', 0, 0, 0, 13).addComponent(Graphics);
        const capsule = (color: string, x: number, y: number, w: number, h: number) =>
            paint(icon, color, x, y, w, h, h / 2);
        const dark = '#132b50';
        this.stock = label(this.face, 'Remaining ammunition', '', 15, 32, 15, paper, true);
        this.stock.enableOutline = true;
        this.stock.outlineColor = new Color(dark);
        this.stock.outlineWidth = 2;
        if (weapon === 'aegis') {
            icon.fillColor = new Color(dark);
            icon.moveTo(-11, 9); icon.lineTo(11, 9); icon.lineTo(8, -3);
            icon.lineTo(0, -11); icon.lineTo(-8, -3); icon.close(); icon.fill();
            icon.fillColor = new Color('#70e8ff');
            icon.moveTo(-8, 6); icon.lineTo(8, 6); icon.lineTo(6, -2);
            icon.lineTo(0, -8); icon.lineTo(-6, -2); icon.close(); icon.fill();
        } else if (weapon === 'pulse') {
            capsule(dark, -13, -9, 26, 18);
            capsule('#bb8bff', -10, -7, 20, 14);
            icon.strokeColor = new Color('#fff2fe');
            icon.lineWidth = 2;
            icon.moveTo(-8, -1); icon.lineTo(-3, -1); icon.lineTo(0, 4);
            icon.lineTo(3, -4); icon.lineTo(7, -1); icon.stroke();
        } else if (weapon === 'repair' || weapon === 'blink' || weapon === 'corrode' || weapon === 'ricochet') {
            const tint = { repair: '#83f5a6', blink: '#72e3ec', corrode: '#c4f36b', ricochet: '#ffadf1' }[weapon];
            capsule(dark, -14, -10, 28, 20);
            capsule(tint, -11, -8, 22, 16);
            icon.strokeColor = new Color(dark);
            icon.lineWidth = 2;
            if (weapon === 'repair') {
                icon.moveTo(-5, 0); icon.lineTo(5, 0);
                icon.moveTo(0, -5); icon.lineTo(0, 5);
            } else if (weapon === 'blink') {
                icon.ellipse(0, 0, 6, 4);
                icon.moveTo(1, 0); icon.lineTo(9, 0);
            } else if (weapon === 'corrode') {
                icon.moveTo(-5, 3); icon.lineTo(0, -4); icon.lineTo(5, 3);
                icon.moveTo(-1, 4); icon.lineTo(1, 1);
            } else {
                icon.moveTo(-7, 3); icon.lineTo(-1, -4); icon.lineTo(7, 4);
                icon.moveTo(2, 4); icon.lineTo(7, 4); icon.lineTo(7, -1);
            }
            icon.stroke();
        } else if (weapon === 'starfall') {
            for (const [x, y] of [[-10, 0], [0, 4], [10, 0]]) {
                capsule(dark, x - 4, y - 7, 8, 14);
                capsule('#ffd56c', x - 2, y - 5, 4, 10);
            }
        } else {
            capsule(dark, -15, -8, 30, 16);
            capsule(weapon === 'quake' ? '#ff9362' : '#ffcf45', -13, -6, 26, 12);
            if (weapon === 'quake') {
                icon.strokeColor = new Color(dark);
                icon.lineWidth = 2;
                icon.moveTo(1, 6); icon.lineTo(-4, 0); icon.lineTo(3, 0); icon.lineTo(-1, -6); icon.stroke();
            } else paint(icon, '#fff7db', -9, 2, 15, 3, 1);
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
