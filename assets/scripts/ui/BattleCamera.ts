import { WORLD_W, WORLD_H, ORIGINAL_WORLD_H, VIEW_H, clamp } from '../config/balance';

const OVERVIEW_HOLD = 1.15;
const FOCUS_DURATION = .95;

interface Opening {
    elapsed: number;
    centerY: number;
    playerX: number;
    playerY: number;
}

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
    private framingZoom: number | null = null;
    private opening: Opening | null = null;

    get isOpening() { return this.opening !== null; }
    get showingOverview() { return this.opening !== null && this.opening.elapsed <= OVERVIEW_HOLD; }
    private get normalZoom() { return Math.max(this.width / (WORLD_W * .82), Math.min(this.width / 1050, this.height / VIEW_H)); }
    private get flightZoom() { return Math.max(this.normalZoom * .65, this.width / WORLD_W); }
    get viewWidth() { return this.width / this.zoom; }
    get viewHeight() { return this.height / this.zoom; }
    get left() { return this.x - this.viewWidth / 2; }
    resize(width: number, height: number) {
        this.width = width; this.height = height;
        if (this.opening) {
            this.applyOpening(this.opening);
            return;
        }
        this.zoom = this.flight ? this.flightZoom : this.normalZoom;
        this.constrain();
    }
    startOpening(playerX: number, playerY: number, opponentY: number) {
        this.flight = false;
        this.framingZoom = null;
        const midpoint = (playerY + opponentY) / 2;
        this.opening = { elapsed: 0, centerY: midpoint + (ORIGINAL_WORLD_H - midpoint) * .30, playerX, playerY };
        this.applyOpening(this.opening);
    }

    stepOpening(dt: number) {
        const opening = this.opening;
        if (!opening) return;
        opening.elapsed += dt;
        this.applyOpening(opening);
        if (opening.elapsed >= OVERVIEW_HOLD + FOCUS_DURATION) this.opening = null;
    }

    private applyOpening(opening: Opening) {
        const t = clamp((opening.elapsed - OVERVIEW_HOLD) / FOCUS_DURATION, 0, 1);
        const blend = t * t * (3 - 2 * t);
        const wideZoom = this.width / WORLD_W;
        const normalZoom = this.normalZoom;
        this.zoom = wideZoom + (normalZoom - wideZoom) * blend;
        const normalWidth = this.width / normalZoom;
        const focusX = clamp(opening.playerX + normalWidth * .16, normalWidth / 2, WORLD_W - normalWidth / 2);
        const focusY = opening.playerY - this.height / normalZoom * .14;
        this.goalX = this.x = WORLD_W / 2 + (focusX - WORLD_W / 2) * blend;
        this.goalY = this.y = opening.centerY + (focusY - opening.centerY) * blend;
        this.constrain();
    }

    setFlight(active: boolean) { this.flight = active; if (active) this.framingZoom = null; }
    /** Keep the shooter and interactive objectives visible together in objective modes. */
    frameBounds(left: number, top: number, right: number, bottom: number) {
        this.framingZoom = Math.min(this.normalZoom, this.width / (right - left + 340), this.height / (bottom - top + 240));
        this.target((left + right) / 2, (top + bottom) / 2 - this.height / this.framingZoom * .1, false);
    }
    pan(dx: number, dy: number) {
        // UI Y points up; world Y points down. Pan at twice the touch distance.
        this.target(this.x - dx * 2 / this.zoom, this.y + dy * 2 / this.zoom, true);
    }
    focusActor(x: number, footY: number, direction: number, instant = false) {
        this.framingZoom = null;
        this.target(x + this.viewWidth * .16 * direction, footY - this.viewHeight * .14, instant);
    }
    followProjectile(x: number, y: number, instant = false) {
        this.framingZoom = null;
        this.target(x, y + this.viewHeight * .04, instant);
    }
    private target(x: number, y: number, instant = false) {
        this.goalX = x; this.goalY = y; this.constrain();
        if (instant) { this.x = this.goalX; this.y = this.goalY; }
    }
    step(dt: number, locked = false, tracking = false) {
        if (!dt || locked) return;
        const goalZoom = this.framingZoom ?? (this.flight ? this.flightZoom : this.normalZoom);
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
