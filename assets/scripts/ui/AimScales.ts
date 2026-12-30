import { Color, EventTouch, Graphics, Label, Node, UITransform } from 'cc';
import { clamp } from '../config/balance';
import type { Shot } from '../core/types';
import { gold, ink, label, paint, paper, uiNode } from './Widgets';

type AimAxis = 'angle' | 'power';
type Drag = { id: number; axis: AimAxis; position: number; value: number };

export class AimScales {
    readonly node: Node;
    private readonly angle: Node;
    private readonly power: Node;
    private readonly ticks: Graphics;
    private readonly angleHit: Node;
    private readonly powerHit: Node;
    private drag: Drag | null = null;
    private readonly angleMarker: Node;
    private readonly powerMarker: Node;
    private readonly angleValue: Label;
    private readonly powerValue: Label;
    private readonly angleTicks: Label[] = [];
    private readonly powerTicks: Label[] = [];
    private angleLength = 0;
    private powerLength = 0;

    constructor(parent: Node, private readonly getAim: () => Shot | null,
        private readonly change: (axis: AimAxis, value: number) => void) {
        this.node = uiNode(parent, 'Aim scales');
        this.angle = uiNode(this.node, 'Angle scale');
        this.power = uiNode(this.node, 'Power scale');
        this.ticks = this.node.addComponent(Graphics);
        this.angleMarker = this.marker(this.angle);
        this.powerMarker = this.marker(this.power);
        this.angleValue = this.caption(this.angle, '', 19);
        this.powerValue = this.caption(this.power, '', 19);
        for (const value of [80, 60, 40, 20]) this.angleTicks.push(this.caption(this.angle, value + '°', 15));
        for (const value of [10, 30, 50, 70, 90, 100]) this.powerTicks.push(this.caption(this.power, String(value), 15));
        this.angleHit = this.bindTouch(this.angle, 'angle');
        this.powerHit = this.bindTouch(this.power, 'power');
    }

    layout(width: number, bottom: number, top: number) {
        const left = -width / 2 + 29;
        const angleBase = bottom + 113;
        const powerBase = bottom + 32;
        this.angleLength = Math.max(70, Math.min(248, top - angleBase - 47));
        this.powerLength = Math.min(330, width - 138);
        this.angle.setPosition(left, angleBase);
        this.power.setPosition(-this.powerLength / 2, powerBase);
        this.angleValue.node.setPosition(30, this.angleLength + 27);
        this.powerValue.node.setPosition(this.powerLength / 2, 27);
        this.angleHit.setPosition(28, this.angleLength / 2 + 10);
        this.angleHit.getComponent(UITransform)!.setContentSize(104, this.angleLength + 68);
        this.powerHit.setPosition(this.powerLength / 2, 5);
        this.powerHit.getComponent(UITransform)!.setContentSize(this.powerLength + 52, 66);

        const g = this.ticks;
        g.clear();
        this.line(left - 1, angleBase, 2, this.angleLength);
        for (let value = 5; value <= 85; value += 5) {
            const major = value % 20 === 0;
            const y = this.anglePosition(value);
            this.line(left, angleBase + y - 1, major ? 12 : 5, 2);
            if (major) this.angleTicks[4 - value / 20].node.setPosition(31, y);
        }

        const powerLeft = -this.powerLength / 2;
        this.line(powerLeft, powerBase - 1, this.powerLength, 2);
        for (let value = 10; value <= 100; value += 5) {
            const major = value === 100 || value % 20 === 10;
            const x = this.powerPosition(value);
            const height = major ? 8 : 4;
            this.line(powerLeft + x - 1, powerBase, 2, height);
            if (major) {
                const index = value === 100 ? 5 : (value - 10) / 20;
                this.powerTicks[index].node.setPosition(x, -14);
            }
        }
    }

    get dragging() { return this.drag !== null; }

    cancel() { this.drag = null; }

    update(shot: Shot, visible: boolean, jumping: boolean) {
        this.node.active = visible;
        if (!visible) {
            this.cancel();
            return;
        }
        this.angleMarker.setPosition(0, this.anglePosition(shot.angle));
        this.powerMarker.setPosition(this.powerPosition(shot.power), 0);
        const angle = (jumping ? 'Jump ' : 'Angle ') + shot.angle + '°';
        const power = (jumping ? 'Jump ' : 'Power ') + shot.power + '%';
        if (angle !== this.angleValue.string) this.angleValue.string = angle;
        if (power !== this.powerValue.string) this.powerValue.string = power;
    }

    private bindTouch(parent: Node, axis: AimAxis) {
        const hit = uiNode(parent, 'Scale touch area');
        const vertical = axis === 'angle';
        const coordinate = (event: EventTouch) => {
            const point = event.getUILocation();
            return vertical ? point.y : point.x;
        };
        hit.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
            event.propagationStopped = true;
            const id = event.getID();
            const aim = this.getAim();
            if (id === null || !aim || this.drag) return;
            this.drag = { id, axis, position: coordinate(event), value: aim[axis] };
        });
        hit.on(Node.EventType.TOUCH_MOVE, (event: EventTouch) => {
            event.propagationStopped = true;
            const drag = this.drag;
            if (!drag || drag.axis !== axis || drag.id !== event.getID() || !this.getAim()) return;
            const units = vertical ? 80 / this.angleLength : 90 / this.powerLength;
            const value = Math.round(drag.value + (coordinate(event) - drag.position) * units);
            this.change(axis, vertical ? clamp(value, 5, 85) : clamp(value, 10, 100));
        });
        const end = (event: EventTouch) => {
            event.propagationStopped = true;
            if (this.drag?.axis === axis && this.drag.id === event.getID()) this.cancel();
        };
        hit.on(Node.EventType.TOUCH_END, end);
        hit.on(Node.EventType.TOUCH_CANCEL, end);
        return hit;
    }

    private anglePosition(value: number) { return this.angleLength * (value - 5) / 80; }
    private powerPosition(value: number) { return this.powerLength * (value - 10) / 90; }

    private caption(parent: Node, text: string, size: number) {
        const caption = label(parent, 'Scale label', text, size, 0, 0, paper, true);
        caption.enableOutline = true;
        caption.outlineColor = new Color(ink);
        caption.outlineWidth = 2;
        return caption;
    }

    private marker(parent: Node) {
        const marker = uiNode(parent, 'Scale marker');
        const g = marker.addComponent(Graphics);
        paint(g, ink, -7, -7, 14, 14, 7);
        paint(g, gold, -5, -5, 10, 10, 5);
        return marker;
    }

    private line(x: number, y: number, width: number, height: number) {
        paint(this.ticks, '#173258bb', x - 1, y - 1, width + 2, height + 2);
        paint(this.ticks, '#fff9ecdd', x, y, width, height);
    }
}
