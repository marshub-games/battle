import { WORLD_W, WORLD_H, VIEW_H, clamp } from '../config/balance';

// Camera pose uses world-center coordinates, independent of the scene transform.
export class BattleCamera {
    x = 0;
    y = 400;
    zoom = 1;
    width = 1280;
    height = 720;
    private goalX = 0;
    private goalY = 400;
    private flight = false;
    private get normalZoom() { return Math.max(this.width / (WORLD_W * .82), Math.min(this.width / 1050, this.height / VIEW_H)); }
    private get flightZoom() { return Math.max(this.normalZoom * .65, this.width / WORLD_W); }
    get viewWidth() { return this.width / this.zoom; }
    get viewHeight() { return this.height / this.zoom; }
    get left() { return this.x - this.viewWidth / 2; }
    resize(width: number, height: number) {
        this.width = width; this.height = height;
        this.zoom = this.flight ? this.flightZoom : this.normalZoom;
        this.constrain();
    }
    setFlight(active: boolean) { this.flight = active; }
    focusActor(x: number, footY: number, direction: number, instant = false) {
        this.target(x + this.viewWidth * .16 * direction, footY - this.viewHeight * .14, instant);
    }
    followProjectile(x: number, y: number, instant = false) {
        this.target(x, y + this.viewHeight * .04, instant);
    }
    private target(x: number, y: number, instant = false) {
        this.goalX = x; this.goalY = y; this.constrain();
        if (instant) { this.x = this.goalX; this.y = this.goalY; }
    }
    step(dt: number, locked = false, tracking = false) {
        if (!dt || locked) return;
        const goalZoom = this.flight ? this.flightZoom : this.normalZoom;
        this.zoom += (goalZoom - this.zoom) * (1 - Math.exp(-dt * 8));
        this.constrain();
        const blend = 1 - Math.exp(-dt * (tracking ? 18 : 6));
        this.x += (this.goalX - this.x) * blend;
        this.y += (this.goalY - this.y) * blend;
    }
    private constrain() {
        const half = this.viewWidth / 2;
        this.goalX = clamp(this.goalX, half, WORLD_W - half);
        this.x = clamp(this.x, half, WORLD_W - half);
        const minY = -1600 + this.viewHeight / 2, maxY = WORLD_H - this.viewHeight / 4;
        this.goalY = clamp(this.goalY, minY, maxY); this.y = clamp(this.y, minY, maxY);
    }
}
