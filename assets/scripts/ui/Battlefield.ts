import { Color, Graphics, Label, Node, resources, Sprite, SpriteFrame, Texture2D, UITransform } from 'cc';
import { createProjectiles, advanceProjectile, impactProjectiles } from '../combat/Ballistics';
import { jumpPreview } from '../combat/CharacterSystem';
import { WORLD_W, WORLD_H, CELL, DT } from '../config/balance';
import { blastProfile, projectileFuseDuration, terrainBlasts, WEAPONS } from '../config/weapons';
import { getMap, type MapId } from '../config/maps';
import type { MatchState } from '../core/MatchState';
import type { Projectile, Explosion, Shot } from '../core/types';
import { TerrainView } from '../terrain/TerrainView';
import { BattleCamera } from './BattleCamera';
import { WorldGraphics } from './WorldGraphics';
import { label, paint, uiNode } from './Widgets';

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: number; }
interface Ring { x: number; y: number; age: number; radius: number; color: number; }
interface Point { x: number; y: number; }

export class Battlefield {
    private readonly sky: Graphics;
    private readonly landscape: Sprite;
    private landscapeFrame: SpriteFrame | null = null;
    private readonly world: Node;
    private readonly graphics: WorldGraphics;
    private readonly terrain: TerrainView;
    private readonly cameraRig = new BattleCamera();
    private readonly openingLabels: Label[];

    get isOpening() { return this.cameraRig.isOpening; }
    private panning = false;
    private playerView: { phase: MatchState['phase']; active: number; elapsed: number } | null = null;
    get isPanning() { return this.panning; }
    private readonly trails = new Map<Projectile, Point[]>();
    private particles: Particle[] = [];
    private rings: Ring[] = [];
    private floating: { text: Label; x: number; y: number; life: number }[] = [];
    private lastImpact: Explosion | null = null;
    private match!: MatchState;
    private preview: Point[] = [];
    private previewKey = '';
    private shake = 0;
    private width = 540;
    private height = 960;
    private centerY = 0;
    private fieldHeight = 505;
    lowQuality = false;

    constructor(parent: Node) {
        this.sky = uiNode(parent, 'Mountain landscape').addComponent(Graphics);
        this.landscape = uiNode(parent, 'Painted sky').addComponent(Sprite);
        this.landscape.sizeMode = Sprite.SizeMode.CUSTOM;
        resources.load('art/toy-valley/texture', Texture2D, (error, texture) => {
            if (error || !parent.isValid) return;
            this.landscapeFrame = new SpriteFrame();
            this.landscapeFrame.texture = texture;
            this.landscape.spriteFrame = this.landscapeFrame;
            this.placeLandscape();
        });
        this.world = uiNode(parent, 'World');
        this.terrain = new TerrainView(this.world, WORLD_W / CELL, WORLD_H / CELL);
        this.graphics = new WorldGraphics(uiNode(this.world, 'Battle effects').addComponent(Graphics));
        this.openingLabels = ['玩家', '机器人'].map((name, id) => {
            const tag = label(this.world, 'Opening ' + name, name, 21, 0, 0, id === 0 ? '#a3eaff' : '#ffd0bd', true);
            tag.enableOutline = true;
            tag.outlineColor = new Color('#173258');
            tag.outlineWidth = 3;
            tag.node.active = false;
            return tag;
        });
    }

    reset(match: MatchState) {
        this.match = match;
        this.panning = false;
        this.playerView = null;
        const [player, opponent] = match.actors;
        this.cameraRig.startOpening(player.x, player.y, opponent.y);
        this.openingLabels.forEach((tag, id) => {
            tag.string = (id === 0 ? '玩家' : '机器人') + '\n' + match.terrain.positionNames[id];
        });
        this.lastImpact = null;
        this.previewKey = '';
        this.shake = 0;
        this.rings = [];
        this.particles = [];
        this.trails.clear();
        for (const item of this.floating) item.text.node.destroy();
        this.floating = [];
        this.terrain.sync(match.terrain);
        this.paintSky(match.map);
    }

    resize(width: number, height: number, centerY: number, fieldHeight: number) {
        this.width = width;
        this.height = height;
        this.centerY = centerY;
        this.fieldHeight = Math.max(240, fieldHeight);
        this.cameraRig.resize(width, this.fieldHeight);
        if (this.match) this.paintSky(this.match.map);
        this.placeLandscape();
    }

    fire() {
        this.lastImpact = null;
        this.trails.clear();
    }

    beginPan() {
        if (!this.match || this.isOpening || this.match.phase === 'over' || this.panning) return false;
        this.panning = true;
        this.playerView = null;
        return true;
    }

    pan(dx: number, dy: number) {
        if (this.panning) this.cameraRig.pan(dx, dy);
    }

    endPan() {
        if (!this.panning) return;
        this.panning = false;
        this.playerView = { phase: this.match.phase, active: this.match.active, elapsed: 0 };
    }

    burst(e: Explosion) {
        this.lastImpact = e;
        const w = WEAPONS[e.weapon];
        const profile = blastProfile(e);
        for (const blast of terrainBlasts(e)) {
            this.flash(blast.x, blast.y, this.match.terrain.craterRadius(blast.x, blast.y, blast.radius), w.color);
        }
        if (!profile.crater) this.flash(e.x, e.y, profile.radius, w.color);
        const strength = profile.crater ? this.match.terrain.craterRadius(e.x, e.y, profile.crater) / profile.crater : .25;
        if (!this.lowQuality && e.stage !== 'flame') this.shake = .16;
        for (let i = 0; i < Math.max(4, Math.round((this.lowQuality ? 8 : 22) * strength)); i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = (70 + Math.random() * 200) * Math.sqrt(strength);
            const life = .35 + Math.random() * .55;
            this.particles.push({ x: e.x, y: e.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 70, life, max: life, size: 5 + Math.random() * 10, color: i % 3 ? 0xff9550 : 0xffe690 });
        }
    }

    flash(x: number, y: number, radius: number, color: number, message?: string, focus = false) {
        this.rings.push({ x, y, age: 0, radius, color });
        if (message) this.floatText(x, y - 50, message);
        if (focus) this.lastImpact = { x, y, weapon: 'shell' };
    }

    damage(x: number, y: number, amount: number) {
        this.floatText(x, y, '−' + amount);
    }

    private floatText(x: number, y: number, value: string) {
        const text = label(this.world, 'Combat feedback', value, 24, x, -y, '#fff1cb', true);
        text.enableOutline = true;
        text.outlineColor = new Color('#785339');
        text.outlineWidth = 2;
        this.floating.push({ text, x, y, life: 1.4 });
    }

    render(dt: number, shot: Shot, barrel: Shot, jumping: boolean, aiming: boolean) {
        const match = this.match;
        const rig = this.cameraRig;
        const phase = match.phase;
        if (rig.isOpening) {
            rig.stepOpening(dt);
        } else {
            this.followAction(shot, dt, aiming);
        }
        this.positionOpeningLabels();
        this.shake = Math.max(0, this.shake - dt);
        const shake = this.shake > 0 ? Math.sin(match.elapsed * 150) * 2 : 0;
        this.world.setPosition(-rig.x * rig.zoom + shake, this.centerY + rig.y * rig.zoom + shake);
        this.world.setScale(rig.zoom, rig.zoom, 1);
        this.terrain.sync(match.terrain);

        const g = this.graphics;
        g.clear();
        const actor = match.actors[match.active];
        if (!rig.isOpening && (phase === 'aim' || phase === 'ai') && !actor.motion) {
            const aim = phase === 'aim' ? shot : match.aiShot;
            const jumpGuide = phase === 'aim' && jumping;
            const key = [phase, jumpGuide, aim.weapon, aim.angle, aim.power, aim.direction, actor.x, actor.y, match.terrain.version].join(':');
            if (key !== this.previewKey) {
                this.previewKey = key;
                this.preview = jumpGuide ? jumpPreview(actor, match.terrain, aim.direction, aim) : this.trajectoryPreview(actor.id, aim, phase === 'ai' ? 60 : 39);
            }
            const tint = jumpGuide ? 0xe99b1d : phase === 'ai' ? 0xf05a48 : 0x2368b0;
            this.preview.forEach((p, i) => {
                const alpha = .94 - i / this.preview.length * .65;
                g.fillStyle(0xfffaf0, alpha);
                g.fillCircle(p.x, p.y, 4.4 / rig.zoom);
                g.fillStyle(tint, alpha);
                g.fillCircle(p.x, p.y, 2.8 / rig.zoom);
            });
            if (jumpGuide && this.preview.length) {
                const landing = this.preview[this.preview.length - 1];
                g.lineStyle(2 / rig.zoom, tint, .8);
                g.strokeCircle(landing.x, landing.y, 11 / rig.zoom);
            }
            g.lineStyle(2 / rig.zoom, tint, .28);
            g.strokeCircle(actor.x, actor.y - 28, 53);
        }
        for (const tank of match.actors) {
            const aim = tank.id === 0 ? barrel : match.aiShot;
            this.tank(tank.x, tank.y, tank.id, aim.angle, aim.direction, tank.hp > 0);
            if (tank.id === match.active && tank.hp > 0 && (phase === 'aim' || phase === 'ai')) {
                const bob = Math.sin(match.elapsed * 5) * 3;
                const y = tank.y - 87 + bob;
                g.fillStyle(0x18355a);
                g.fillTriangle(tank.x - 15, y - 6, tank.x + 15, y - 6, tank.x, y + 12);
                g.fillStyle(tank.id === 0 ? 0x87efff : 0xffb191);
                g.fillTriangle(tank.x - 10, y - 3, tank.x + 10, y - 3, tank.x, y + 8);
            }
            if (tank.shield > 0 && tank.hp > 0) {
                g.fillStyle(0x82d4ed, .17);
                g.fillCircle(tank.x, tank.y - 29, 55);
                g.lineStyle(2.5 / rig.zoom, 0x5eaec9, .4 + tank.shield / 70);
                g.strokeCircle(tank.x, tank.y - 29, 55);
            }
        }
        for (const p of match.projectiles) {
            if (!p.active) continue;
            let trail = this.trails.get(p);
            if (!trail) { trail = []; this.trails.set(p, trail); }
            if (dt > 0) {
                trail.push({ x: p.x, y: p.y });
                if (trail.length > 22) trail.shift();
            }
            trail.forEach((point, i) => {
                if (i % 2 !== 0) return;
                const progress = (i + 1) / trail.length;
                g.fillStyle(0xffe6a0, progress * .78);
                g.fillCircle(point.x, point.y, (1.6 + progress * 3) / rig.zoom);
            });
            const radius = Math.max(8, 4 / rig.zoom);
            if (p.stage === 'flame') {
                const size = radius * (1.5 + Math.sin(match.elapsed * 18 + p.x) * .25);
                g.fillStyle(0xff6a35, .7);
                g.fillTriangle(p.x - size, p.y + 4, p.x, p.y - size * 2, p.x + size, p.y + 4);
                g.fillStyle(0xffe38a);
                g.fillTriangle(p.x - size * .45, p.y + 2, p.x, p.y - size * 1.3, p.x + size * .45, p.y + 2);
                continue;
            }
            if (p.stage === 'strike') {
                g.fillStyle(WEAPONS[p.weapon].color);
                g.fillTriangle(p.x - radius, p.y - radius * 2, p.x + radius, p.y - radius * 2, p.x, p.y + radius * 2);
            }
            g.fillStyle(0xffd463, .45);
            g.fillCircle(p.x, p.y, radius * 1.55);
            g.fillStyle(0x19345d);
            g.fillCircle(p.x, p.y, radius);
            g.fillStyle(WEAPONS[p.weapon].color);
            g.fillCircle(p.x, p.y, radius * .75);
            g.fillStyle(0xfff8dc);
            g.fillCircle(p.x - radius * .22, p.y - radius * .24, radius * .24);
            if (p.fuse !== undefined) {
                const width = 28 / rig.zoom, y = p.y - radius * 2;
                g.fillStyle(0x19345d); g.fillRect(p.x - width / 2, y, width, 4 / rig.zoom);
                g.fillStyle(p.weapon === 'sticky' ? 0xf5adf3 : 0xffe38a);
                g.fillRect(p.x - width / 2, y, width * Math.min(1, p.fuse / projectileFuseDuration(p)), 4 / rig.zoom);
            }
        }
        for (const ring of this.rings) {
            ring.age += dt;
            const t = Math.min(1, ring.age / .55);
            const expand = 1 - (1 - t) ** 3;
            g.fillStyle(ring.color, (1 - t) * .55);
            g.fillCircle(ring.x, ring.y, ring.radius * expand);
            g.fillStyle(0xfff6bd, Math.max(0, 1 - t * 2));
            g.fillCircle(ring.x, ring.y, ring.radius * expand * .64);
            g.lineStyle((4 - t * 3) / rig.zoom, 0xfff8da, 1 - t);
            g.strokeCircle(ring.x, ring.y, ring.radius * expand);
        }
        this.rings = this.rings.filter(ring => ring.age < .55);
        for (const p of this.particles) {
            p.life -= dt;
            p.vy += 350 * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            g.fillStyle(p.color, p.life / p.max);
            g.fillCircle(p.x, p.y, p.size * (.45 + .55 * p.life / p.max));
        }
        this.particles = this.particles.filter(p => p.life > 0);
        for (const item of this.floating) {
            item.life -= dt;
            item.y -= dt * 42;
            item.text.node.setPosition(item.x, -item.y);
            item.text.node.setScale(1 / rig.zoom, 1 / rig.zoom, 1);
            if (item.life <= 0) item.text.node.destroy();
        }
        this.floating = this.floating.filter(item => item.life > 0);
    }

    private followAction(shot: Shot, dt: number, aiming: boolean) {
        const { phase } = this.match;
        const rig = this.cameraRig;
        const match = this.match;
        if (this.panning) return;
        if (this.playerView) {
            this.playerView.elapsed += dt;
            // Finish returning before resuming automatic tracking on a new action.
            if (this.playerView.elapsed < .65 || (this.playerView.phase === phase && this.playerView.active === match.active)) {
                const player = match.actors[0];
                rig.setFlight(false);
                rig.focusActor(player.x, player.y, shot.direction);
                rig.step(dt, aiming);
                return;
            }
            this.playerView = null;
        }
        rig.setFlight(phase === 'flight' || phase === 'resolve');
        if (phase === 'flight') {
            const projectiles = match.projectiles.filter(p => p.active);
            const projectile = projectiles[Math.floor(projectiles.length / 2)];
            if (projectile) rig.followProjectile(projectile.x, projectile.y);
        } else if (phase === 'resolve' && this.lastImpact) {
            rig.followProjectile(this.lastImpact.x, this.lastImpact.y);
        } else if (!aiming && phase !== 'over') {
            const actor = match.actors[match.active];
            rig.focusActor(actor.x, actor.y, match.active === 0 ? shot.direction : match.aiShot.direction);
        }
        rig.step(dt, aiming, phase === 'flight');
    }

    private positionOpeningLabels() {
        const rig = this.cameraRig;
        for (const actor of this.match.actors) {
            const tag = this.openingLabels[actor.id].node;
            tag.active = rig.showingOverview;
            if (!tag.active) continue;
            tag.setPosition(actor.x, -actor.y + 74 + 18 / rig.zoom);
            tag.setScale(1 / rig.zoom, 1 / rig.zoom, 1);
        }
    }

    destroy() {
        this.landscapeFrame?.destroy();
        this.terrain.destroy();
    }

    private placeLandscape() {
        const rect = this.landscapeFrame?.rect;
        if (!rect) return;
        const height = Math.max(this.height * .79, this.width * rect.height / rect.width);
        this.landscape.node.getComponent(UITransform)!.setContentSize(height * rect.width / rect.height, height);
        this.landscape.node.setPosition(0, (this.height - height) / 2);
    }

    private paintSky(map: MapId) {
        const g = this.sky;
        g.clear();
        const colors = getMap(map).backdrop;
        // The painted valley is specific to this biome; others use their own silhouettes.
        this.landscape.node.active = map === 'valley';
        this.landscape.color = new Color(getMap(map).sky);
        const width = this.width + 4;
        const height = this.height + 4;
        paint(g, colors[0], -width / 2, -height / 2, width, height);
        paint(g, colors[1], -width / 2, -height / 2, width, height * .61);
        g.fillColor = new Color('#f8efc1');
        g.circle(width * .24, height * .25, map === 'mesa' ? 64 : 44);
        g.fill();
        for (let layer = 0; layer < 3; layer++) {
            g.fillColor = new Color(colors[layer + 2]);
            g.moveTo(-width / 2, -height / 2);
            for (let i = 0; i <= 48; i++) {
                const t = i / 48;
                const baseline = height * (.1 - layer * .08);
                const y = map === 'mesa' ? baseline + Math.floor(Math.sin(t * 18 + layer) * 2) * 28
                    : map === 'dunes' ? baseline + Math.sin(t * 9 + layer * 1.8) * (34 + layer * 9)
                    : baseline + Math.sin(t * 11 + layer * 1.1) * (45 + layer * 8) + Math.cos(t * 21 + layer) * 20;
                g.lineTo(width * (t - .5), y);
            }
            g.lineTo(width / 2, -height / 2);
            g.close();
            g.fill();
            if (map === 'forest') {
                for (let i = 0; i < 13; i++) {
                    const x = width * (i / 12 - .5) + layer * 11;
                    const y = height * (.08 - layer * .08);
                    const size = 54 + (i * 37 + layer * 23) % 70;
                    g.moveTo(x - size * .28, y); g.lineTo(x, y + size); g.lineTo(x + size * .28, y); g.close(); g.fill();
                    g.rect(x - 4, y - 40, 8, 50); g.fill();
                }
            } else if (map === 'forts') {
                for (const side of [-1, 1]) {
                    const x = side * width * .3 + layer * 13;
                    const y = height * (.06 - layer * .08);
                    g.rect(x - 51, y - 50, 102, 90); g.rect(x - 63, y - 50, 30, 127); g.rect(x + 33, y - 50, 30, 127);
                    for (let i = 0; i < 7; i++) g.rect(x - 63 + i * 19, y + (i < 2 || i > 4 ? 77 : 40), 10, 12);
                    g.fill();
                }
            } else if (map === 'grove') {
                for (let i = 0; i < 8; i++) {
                    const x = width * (i / 7 - .5) + layer * 19;
                    const y = height * (.03 - layer * .08);
                    const size = 65 + (i * 43 + layer * 29) % 85;
                    g.roundRect(x - 17, y - 50, 34, size + 50, 15); g.fill();
                }
            }
        }
    }
    private trajectoryPreview(id: 0 | 1, shot: Shot, ticks: number) {
        const points: { x: number; y: number }[] = [];
        const projectiles = createProjectiles(this.match.actors[id], shot);
        for (let i = 0; i < ticks && projectiles.some(p => p.active); i++) {
            const children: Projectile[] = [];
            for (const p of projectiles) {
                if (!p.active) continue;
                const impact = advanceProjectile(p, this.match.terrain, this.match.actors, DT);
                if (impact) children.push(...impactProjectiles(p, impact));
                if (i % 3 === 0) points.push({ x: p.x, y: p.y });
            }
            projectiles.push(...children);
        }
        return points;
    }
    private tank(x: number, y: number, id: number, angle: number, direction: number, alive: boolean) {
        const g = this.graphics;
        const player = id === 0;
        const shell = player ? 0x259aee : 0xff704e;
        const light = player ? 0x8be6ff : 0xffc096;
        const shade = player ? 0x1769b6 : 0xc84d38;
        const dark = 0x172c4d;
        const alpha = alive ? 1 : .38;
        const box = (color: number, dx: number, dy: number, w: number, h: number, r: number) => {
            g.fillStyle(color, alpha);
            g.fillRoundedRect(x + dx, y + dy, w, h, r);
        };
        g.fillStyle(dark, .22 * alpha);
        g.fillEllipse(x, y + 2, 94, 17);
        box(dark, -43, -24, 86, 24, 12);
        box(0x3a5777, -38, -21, 76, 16, 8);
        for (let i = -28; i <= 28; i += 14) {
            g.fillStyle(dark, alpha);
            g.fillCircle(x + i, y - 12, 6);
            g.fillStyle(0x92afc4, alpha);
            g.fillCircle(x + i, y - 12, 4);
        }
        box(dark, -40, -43, 80, 26, 11);
        box(shade, -37, -40, 74, 21, 9);
        box(shell, -37, -40, 74, 15, 8);
        box(light, -31, -38, 62, 4, 2);
        box(dark, -29, -63, 58, 26, 13);
        box(shell, -26, -60, 52, 21, 10);
        box(light, -19, -59, 38, 5, 2);
        box(dark, -16, -51, 31, 11, 5);
        for (const dx of [-9, 7]) box(player ? 0xd5faff : 0xffedbf, dx, -48, 5, 5, 2);
        box(0xfff0aa, direction * 30 - 4, -33, 8, 6, 3);

        const radians = angle * Math.PI / 180;
        const dx = direction * Math.cos(radians);
        const dy = -Math.sin(radians);
        const tipX = x + dx * 40;
        const tipY = y - 31 + dy * 40;
        g.lineStyle(14, dark, alpha);
        g.lineBetween(x + dx * 10, y - 31 + dy * 10, tipX, tipY);
        g.lineStyle(8, light, alpha);
        g.lineBetween(x + dx * 12, y - 32 + dy * 12, tipX, tipY - 1);
        g.fillStyle(dark, alpha);
        g.fillCircle(tipX, tipY, 7);
        g.fillStyle(light, alpha);
        g.fillCircle(tipX, tipY - 1, 3);
        g.fillStyle(shade, alpha);
        g.fillCircle(x + dx * 9, y - 30 + dy * 9, 7);
    }
}
