import { clamp } from '../config/balance';
import type { Shot } from '../core/types';

export function dragAim(start: Shot, dx: number, dy: number, width: number, height: number): Shot {
    return {
        ...start,
        angle: clamp(Math.round(start.angle - dy * 80 / Math.min(180, height * .45)), 5, 85),
        power: clamp(Math.round(start.power + dx * start.direction * 90 / Math.min(280, width * .35)), 10, 100),
    };
}
