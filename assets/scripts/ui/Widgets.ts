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
        if (weapon === 'grenade') {
            capsule(dark, -12, -11, 24, 24);
            capsule('#91cb71', -9, -8, 18, 18);
            paint(icon, '#fff4d3', -5, 10, 10, 4, 1);
            icon.strokeColor = new Color(dark); icon.lineWidth = 2;
            icon.moveTo(0, 6); icon.lineTo(0, 0); icon.lineTo(5, -3); icon.stroke();
        } else if (weapon === 'cluster') {
            for (const [x, y] of [[0, 4], [-11, -3], [11, -3], [-6, -10], [6, -10]]) {
                capsule(dark, x - 5, y - 5, 10, 10);
                capsule('#f3b35f', x - 3, y - 3, 6, 6);
            }
        } else if (weapon === 'scatter') {
            for (const [x, y] of [[-12, -3], [0, 3], [12, -3]]) {
                capsule(dark, x - 4, y - 7, 8, 14);
                capsule('#83dcf4', x - 2, y - 5, 4, 10);
            }
        } else if (weapon === 'sticky') {
            paint(icon, dark, -13, -10, 26, 20, 6);
            paint(icon, '#e691e5', -10, -7, 20, 14, 4);
            for (const x of [-17, 13]) paint(icon, '#f5c4ef', x, -3, 4, 6, 1);
            paint(icon, '#fff1d2', -2, -3, 4, 6, 1);
        } else if (weapon === 'napalm') {
            icon.fillColor = new Color('#ff8651');
            icon.moveTo(-13, -10); icon.lineTo(-9, 6); icon.lineTo(-2, 0);
            icon.lineTo(4, 17); icon.lineTo(14, -10); icon.close(); icon.fill();
            icon.fillColor = new Color('#ffe38a');
            icon.moveTo(-5, -9); icon.lineTo(2, 6); icon.lineTo(7, -9); icon.close(); icon.fill();
        } else if (weapon === 'ricochet') {
            icon.strokeColor = new Color('#72e3c0'); icon.lineWidth = 3;
            icon.moveTo(-17, 9); icon.lineTo(-7, -8); icon.lineTo(3, 9); icon.lineTo(13, -8); icon.stroke();
            capsule(dark, 8, -12, 10, 10); capsule('#72e3c0', 10, -10, 6, 6);
        } else if (weapon === 'airstrike') {
            icon.strokeColor = new Color('#a5b8ff'); icon.lineWidth = 3;
            for (const x of [-12, 0, 12]) {
                icon.moveTo(x, 12); icon.lineTo(x, -7);
                icon.moveTo(x - 4, -2); icon.lineTo(x, -7); icon.lineTo(x + 4, -2);
            }
            icon.stroke();
            paint(icon, '#fff1d2', -19, -12, 38, 3, 1);
        } else if (weapon === 'drill') {
            capsule(dark, -14, -10, 28, 20);
            capsule('#d6adff', -11, -8, 22, 16);
            icon.strokeColor = new Color(dark);
            icon.lineWidth = 2;
            icon.moveTo(-6, 5); icon.lineTo(6, 5); icon.lineTo(0, -6); icon.close();
            icon.moveTo(-4, 1); icon.lineTo(4, 1);
            icon.stroke();
        } else {
            capsule(dark, -15, -8, 30, 16);
            capsule('#ffcf45', -13, -6, 26, 12);
            paint(icon, '#fff7db', -9, 2, 15, 3, 1);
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
