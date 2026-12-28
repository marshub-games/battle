import { Color, Graphics } from 'cc';

export class WorldGraphics {
    private fill = new Color();
    private stroke = new Color();
    private width = 1;

    constructor(private readonly g: Graphics) {}

    clear() { this.g.clear(); }
    fillStyle(rgb: number, alpha = 1) { this.fill = color(rgb, alpha); }
    lineStyle(width: number, rgb: number, alpha = 1) {
        this.width = width;
        this.stroke = color(rgb, alpha);
    }
    fillCircle(x: number, y: number, radius: number) {
        this.g.circle(x, -y, radius);
        this.paint();
    }
    strokeCircle(x: number, y: number, radius: number) {
        if (this.width <= 0 || radius <= 0) return;
        this.g.circle(x, -y, radius);
        this.outline();
    }
    fillEllipse(x: number, y: number, width: number, height: number) {
        this.g.ellipse(x, -y, width / 2, height / 2);
        this.paint();
    }
    fillRect(x: number, y: number, width: number, height: number) {
        this.g.rect(x, -y - height, width, height);
        this.paint();
    }
    fillRoundedRect(x: number, y: number, width: number, height: number, radius: number) {
        this.g.roundRect(x, -y - height, width, height, radius);
        this.paint();
    }
    fillTriangle(x: number, y: number, x2: number, y2: number, x3: number, y3: number) {
        this.g.moveTo(x, -y);
        this.g.lineTo(x2, -y2);
        this.g.lineTo(x3, -y3);
        this.g.close();
        this.paint();
    }
    fillOutline(points: readonly number[], x: number, y: number, dx: number, dy: number) {
        for (let i = 0; i < points.length; i += 2) {
            const forward = points[i], side = points[i + 1];
            const px = x + dx * forward - dy * side;
            const py = -(y + dy * forward + dx * side);
            if (i === 0) this.g.moveTo(px, py);
            else this.g.lineTo(px, py);
        }
        this.g.close();
        this.paint();
    }
    lineBetween(x: number, y: number, x2: number, y2: number) {
        this.g.moveTo(x, -y);
        this.g.lineTo(x2, -y2);
        this.outline();
    }
    dashedPath(points: readonly { x: number; y: number }[], dash: number, gap: number) {
        if (points.length < 2 || dash <= 0 || gap <= 0) return;
        let drawing = true, remaining = dash;
        for (let i = 1; i < points.length; i++) {
            const from = points[i - 1], to = points[i];
            const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
            for (let offset = 0; offset < length;) {
                const step = Math.min(remaining, length - offset);
                if (drawing) {
                    this.g.moveTo(from.x + dx * offset / length, -from.y - dy * offset / length);
                    this.g.lineTo(from.x + dx * (offset + step) / length, -from.y - dy * (offset + step) / length);
                }
                offset += step; remaining -= step;
                if (remaining < .0001) { drawing = !drawing; remaining = drawing ? dash : gap; }
            }
        }
        this.outline();
    }
    private paint() {
        this.g.fillColor = this.fill;
        this.g.fill();
    }
    private outline() {
        this.g.lineWidth = this.width;
        this.g.strokeColor = this.stroke;
        this.g.stroke();
    }
}

function color(rgb: number, alpha: number) {
    return new Color(rgb >> 16, (rgb >> 8) & 255, rgb & 255, Math.round(255 * Math.max(0, Math.min(1, alpha))));
}
