import { Color, Graphics, Label, Node, resources, Sprite, SpriteFrame, Texture2D, UITransform } from 'cc';
import { createProjectiles, advanceProjectile, impactProjectiles } from '../combat/Ballistics';
import { jumpPreview } from '../combat/CharacterSystem';
import { WORLD_W, WORLD_H, CELL, DT } from '../config/balance';
import { blastProfile, projectileFuseDuration, terrainBlasts, WEAPONS } from '../config/weapons';
import { getMap, type MapId } from '../config/maps';
import type { MatchState } from '../core/MatchState';
import { teamOf, type ActorId, type Projectile, type Explosion, type Shot } from '../core/types';
import { VEHICLES, type VehicleId } from '../config/modes';
import { TerrainView } from '../terrain/TerrainView';
import { BattleCamera } from './BattleCamera';
import { WorldGraphics } from './WorldGraphics';
import { ModeScene } from './ModeScene';
import { label, paint, uiNode } from './Widgets';

const weaponEffects = {
    shell:    { shape: 'spark', spread: .30, speed: 270, gravity: 260, size: 5, life: .30 },
    grenade:  { shape: 'smoke', spread: .65, speed: 115, gravity: -60, size: 12, life: .58 },
    cluster:  { shape: 'shard', spread: .85, speed: 190, gravity: 310, size: 7, life: .48 },
    scatter:  { shape: 'pellet', spread: 1.0, speed: 320, gravity: 120, size: 3, life: .22 },
    sticky:   { shape: 'drop', spread: .46, speed: 110, gravity: 250, size: 8, life: .52 },
    napalm:   { shape: 'ember', spread: .55, speed: 145, gravity: -240, size: 9, life: .62 },
    ricochet: { shape: 'spark', spread: .14, speed: 460, gravity: 35, size: 3, life: .38 },
    airstrike:{ shape: 'ring', spread: .20, speed: 160, gravity: -30, size: 10, life: .45 },
    drill:    { shape: 'chip', spread: .48, speed: 220, gravity: 420, size: 5, life: .43 },
} as const;
type Effect = typeof weaponEffects[Shot['weapon']];
interface Particle { effect: Effect; x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: number; }
interface Ring { x: number; y: number; age: number; radius: number; color: number; }
interface Point { x: number; y: number; }

// Local outline coordinates point right, in units of the on-screen projectile radius.
const shellOutlines: Record<Shot['weapon'] | 'fragment' | 'strike', number[]> = {
    shell: [-1.3,-.65, .5,-.65, 1.65,0, .5,.65, -1.3,.65],
    grenade: [-1.15,-.4, -.7,-1, .55,-1, .95,-.55, 1.45,-.55, 1.45,.45, .95,.45, .45,1, -.7,.95, -1.15,.4],
    cluster: [-1.55,-.75, -.8,-1.05, .8,-1.05, 1.55,-.45, 1.55,.45, .8,1.05, -.8,1.05, -1.55,.75],
    fragment: [-.8,-.55, 1.05,0, -.8,.55, -.5,0],
    scatter: [-.7,0, -.4,-.58, .35,-.58, .7,0, .35,.58, -.4,.58],
    sticky: [-1.4,0, -.58,-.4, -.25,-1, .55,-1.1, 1.12,-.52, 1.12,.52, .55,1.1, -.25,1, -.58,.4],
    napalm: [-1.55,-.42, -1.05,-.42, -.8,-.88, .65,-.88, 1.25,-.45, 1.25,.45, .65,.88, -.8,.88, -1.05,.42, -1.55,.42],
    ricochet: [-1.5,0, 0,-1, 1.5,0, 0,1],
    airstrike: [-1.5,-.45, -.55,-.45, -.55,-.95, .85,-.95, 1.25,-.45, 1.25,.45, .85,.95, -.55,.95, -.55,.45, -1.5,.45],
    strike: [-1.65,-1.1, -.65,-.52, .65,-.52, 1.7,0, .65,.52, -.65,.52, -1.65,1.1, -1.35,0],
    drill: [-1.55,-.85, -.55,-.85, 1.95,0, -.55,.85, -1.55,.85],
};

export class Battlefield {
    private readonly sky: Graphics;
    private readonly landscape: Sprite;
    private landscapeFrame: SpriteFrame | null = null;
    private readonly world: Node;
    private readonly graphics: WorldGraphics;
    private readonly terrain: TerrainView;
    private readonly cameraRig = new BattleCamera();
    private readonly openingLabels: Label[];
    private readonly modeScene: ModeScene;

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
        this.modeScene = new ModeScene(this.world);
        this.openingLabels = [0, 1, 2, 3].map(id => {
            const name = (id % 2 === 0 ? 'Ally ' : 'Enemy ') + (Math.floor(id / 2) + 1);
            const tag = label(this.world, 'Opening ' + name, name, 17, 0, 0, id % 2 === 0 ? '#a3eaff' : '#ffd0bd', true);
            tag.enableOutline = true;
            tag.outlineColor = new Color('#173258');
            tag.outlineWidth = 3;
            tag.node.active = false;
            return tag;
        });
    }

    reset(match: MatchState) {
        this.match = match;
        this.modeScene.reset();
        this.panning = false;
        this.playerView = null;
        const [player, opponent] = match.actors;
        this.cameraRig.startOpening(player.x, player.y, opponent.y);
        this.openingLabels.forEach((tag, id) => {
            const actor = match.actors[id];
            tag.node.active = false;
            tag.string = actor ? (id % 2 === 0 ? 'Ally ' : 'Enemy ') + (Math.floor(id / 2) + 1) + '\n' + VEHICLES[actor.vehicle].short : '';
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

    fire(id: ActorId, shot: Shot) {
        const actor = this.match.actors[id];
        const muzzle = createProjectiles(actor, shot)[0];
        const angle = Math.atan2(muzzle.vy, muzzle.vx);
        this.emitParticles(shot.weapon, muzzle.x, muzzle.y, angle, 1);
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

    focusPlayer(direction: number) {
        this.panning = false; this.playerView = null;
        this.lastImpact = null; this.shake = 0; this.previewKey = '';
        this.trails.clear();
        this.cameraRig.setFlight(false);
        this.cameraRig.resize(this.width, this.fieldHeight);
        const player = this.match.playerActor;
        this.cameraRig.focusActor(player.x, player.y, direction, true);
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
        this.emitParticles(e.weapon, e.x, e.y, null, strength);
    }

    private emitParticles(weapon: Shot['weapon'], x: number, y: number, heading: number | null, strength: number) {
        const effect = weaponEffects[weapon];
        const count = Math.max(4, Math.round((this.lowQuality ? 7 : 18) * strength));
        for (let i = 0; i < count; i++) {
            const angle = heading === null ? Math.random() * Math.PI * 2 : heading + (Math.random() * 2 - 1) * effect.spread;
            const speed = effect.speed * (.4 + Math.random()) * Math.sqrt(strength);
            const life = effect.life * (.7 + Math.random() * .6);
            this.particles.push({ effect, x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
                life, max: life, size: effect.size * (.6 + Math.random() * .8), color: i % 4 ? WEAPONS[weapon].color : 0xffedce });
        }
    }

    flash(x: number, y: number, radius: number, color: number, message?: string, focus = false) {
        this.rings.push({ x, y, age: 0, radius, color });
        if (message) this.floatText(x, y - 50, message);
        if (focus) this.lastImpact = { x, y, weapon: 'shell' };
    }

    damage(x: number, y: number, amount: number, critical = false) {
        this.floatText(x, y, (critical ? 'Crit −' : '−') + amount, critical);
    }

    private floatText(x: number, y: number, value: string, critical = false) {
        const text = label(this.world, 'Combat feedback', value, critical ? 34 : 24, x, -y, critical ? '#ffbc38' : '#fff1cb', true);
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
        this.modeScene.render(g, match, rig.zoom);
        if (!rig.isOpening) this.drawPreviousTrajectory();
        const actor = match.activeActor;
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
            const aim = tank.id === match.playerActor.id ? barrel : tank.id === match.botActor.id ? match.aiShot
                : match.lastTrajectories[tank.id]?.shot ?? { angle: 45, direction: teamOf(tank.id) === 0 ? 1 : -1 };
            this.tank(tank.x, tank.y, tank.id, aim.angle, aim.direction, tank.hp > 0, tank.vehicle);
            if (match.actors.length > 2) {
                g.fillStyle(0x173258, .85); g.fillRoundedRect(tank.x - 28 / rig.zoom, tank.y - 82, 56 / rig.zoom, 6 / rig.zoom, 2 / rig.zoom);
                g.fillStyle(teamOf(tank.id) === 0 ? 0x71e4d0 : 0xffaa88);
                g.fillRect(tank.x - 26 / rig.zoom, tank.y - 81, 52 / rig.zoom * tank.hp / tank.maxHp, 4 / rig.zoom);
            }
            if (tank.id === match.activeActor.id && tank.hp > 0 && (phase === 'aim' || phase === 'ai')) {
                const bob = Math.sin(match.elapsed * 5) * 3;
                const y = tank.y - 87 + bob;
                g.fillStyle(0x18355a);
                g.fillTriangle(tank.x - 15, y - 6, tank.x + 15, y - 6, tank.x, y + 12);
                g.fillStyle(teamOf(tank.id) === 0 ? 0x87efff : 0xffb191);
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
            const model = p.stage === 'strike' || p.stage === 'fragment' ? p.stage : p.weapon;
            const angle = Math.atan2(p.vy, p.vx);
            const dx = radius * Math.cos(angle), dy = radius * Math.sin(angle);
            g.fillStyle(0x19345d);
            g.fillOutline(shellOutlines[model], p.x, p.y, dx, dy);
            g.fillStyle(WEAPONS[p.weapon].color);
            g.fillOutline(shellOutlines[model], p.x, p.y, dx * .79, dy * .79);
            g.fillStyle(0xfff8dc);
            g.fillCircle(p.x + .28 * dy, p.y - .28 * dx, radius * .18);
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
            if (p.life <= 0) continue;
            p.vy += p.effect.gravity * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            g.fillStyle(p.color, p.life / p.max);
            const size = p.size * (.45 + .55 * p.life / p.max);
            switch (p.effect.shape) {
                case 'spark':
                    g.lineStyle(size, p.color, p.life / p.max);
                    g.lineBetween(p.x, p.y, p.x - p.vx * .045, p.y - p.vy * .045);
                    break;
                case 'ring':
                    g.lineStyle(2, p.color, p.life / p.max);
                    g.strokeCircle(p.x, p.y, p.size * (2 - p.life / p.max));
                    break;
                case 'shard': g.fillTriangle(p.x, p.y - size, p.x + size, p.y + size, p.x - size, p.y); break;
                case 'chip': g.fillRect(p.x, p.y, size * 2, size); break;
                case 'drop': g.fillEllipse(p.x, p.y, size * 1.5, size * 2.4); break;
                case 'ember': g.fillTriangle(p.x, p.y - size * 2, p.x - size, p.y + size, p.x + size, p.y + size); break;
                case 'smoke': g.fillCircle(p.x, p.y, p.size * (2 - p.life / p.max)); break;
                case 'pellet': g.fillCircle(p.x, p.y, size); break;
            }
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

    private drawPreviousTrajectory() {
        const trace = this.match.lastTrajectories[this.match.activeActor.id];
        if (!trace) return;
        const g = this.graphics, zoom = this.cameraRig.zoom;
        const tint = teamOf(trace.actor) === 0 ? 0x287dab : 0xc46d4b;
        const dash = (this.lowQuality ? 9 : 6) / zoom, gap = 5 / zoom;
        for (const path of trace.paths) {
            if (!this.lowQuality) {
                g.lineStyle(4 / zoom, 0x173258, .14);
                g.dashedPath(path.points, dash, gap);
            }
            g.lineStyle(2 / zoom, tint, .52);
            g.dashedPath(path.points, dash, gap);
            if (path.impact) {
                g.lineStyle(2 / zoom, tint, .65);
                g.strokeCircle(path.impact.x, path.impact.y, 6 / zoom);
                g.fillStyle(0xfffaf0, .65);
                g.fillCircle(path.impact.x, path.impact.y, 2 / zoom);
            }
        }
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
                const player = match.playerActor;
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
        } else if (phase === 'resolve' && match.variation.settling) {
            const ball = match.variation.objects.find(o => o.kind === 'ball')!;
            rig.followProjectile(ball.x, ball.y);
        } else if (phase === 'resolve' && this.lastImpact) {
            rig.followProjectile(this.lastImpact.x, this.lastImpact.y);
        } else if (!aiming && phase !== 'over') {
            const actor = match.activeActor;
            const objectives = phase === 'build' ? match.variation.buildSlots().map(s => ({ x: s.x, y: s.y - s.height / 2 }))
                : match.variation.objectiveOnly ? match.variation.objects.filter(o => o.active && ['ball', 'target', 'beacon'].includes(o.kind)) : [];
            if (objectives.length) {
                const points = [{ x: actor.x, y: actor.y }, ...objectives];
                rig.frameBounds(Math.min(...points.map(p => p.x)), Math.min(...points.map(p => p.y)), Math.max(...points.map(p => p.x)), Math.max(...points.map(p => p.y)));
            } else rig.focusActor(actor.x, actor.y, match.active === 0 ? shot.direction : match.aiShot.direction);
        }
        rig.step(dt, aiming, phase === 'flight');
    }

    private positionOpeningLabels() {
        const rig = this.cameraRig;
        for (const actor of this.match.actors) {
            const tag = this.openingLabels[actor.id].node;
            tag.active = rig.showingOverview || this.match.actors.length > 2;
            if (!tag.active) continue;
            tag.setPosition(actor.x, -actor.y + 106 + 18 / rig.zoom);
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
    private trajectoryPreview(id: ActorId, shot: Shot, ticks: number) {
        const points: { x: number; y: number }[] = [];
        const projectiles = createProjectiles(this.match.actors[id], shot);
        projectiles.forEach(this.match.variation.configure);
        for (let i = 0; i < ticks && projectiles.some(p => p.active); i++) {
            const children: Projectile[] = [];
            for (const p of projectiles) {
                if (!p.active) continue;
                const impact = advanceProjectile(p, this.match.terrain, this.match.actors, DT, undefined, this.match.variation.world);
                if (impact) children.push(...impactProjectiles(p, impact));
                if (i % 3 === 0) points.push({ x: p.x, y: p.y });
            }
            projectiles.push(...children);
        }
        return points;
    }
    private tank(x: number, y: number, id: ActorId, angle: number, direction: number, alive: boolean, vehicle: VehicleId) {
        const g = this.graphics;
        const player = teamOf(id) === 0;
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
        if (vehicle === 'rocket') {
            // Six-wheel truck silhouette with a separate cab and tilting three-tube launcher.
            box(dark, -48, -28, 96, 20, 5); box(shade, -45, -27, 90, 12, 3);
            box(dark, direction > 0 ? 18 : -46, -54, 28, 28, 6);
            box(shell, direction > 0 ? 20 : -44, -52, 24, 25, 4);
            box(0xc4f4ff, direction > 0 ? 28 : -42, -48, 13, 11, 2);
            box(light, -43, -29, 86, 4, 1);
            for (const dx of [-32, -10, 30]) {
                g.fillStyle(dark, alpha); g.fillCircle(x + direction * dx, y - 10, 11);
                g.fillStyle(0x7f9db3, alpha); g.fillCircle(x + direction * dx, y - 10, 6);
                g.fillStyle(dark, alpha); g.fillCircle(x + direction * dx, y - 10, 2);
            }
            const a = angle * Math.PI / 180, dx = direction * Math.cos(a), dy = -Math.sin(a);
            box(dark, -15, -39, 30, 11, 4);
            for (const offset of [-7, 0, 7]) {
                const px = -dy * offset, py = dx * offset;
                g.lineStyle(10, dark, alpha); g.lineBetween(x - dx * 23 + px, y - 31 - dy * 23 + py, x + dx * 39 + px, y - 31 + dy * 39 + py);
                g.lineStyle(6, offset === 0 ? light : shell, alpha); g.lineBetween(x - dx * 20 + px, y - 31 - dy * 20 + py, x + dx * 37 + px, y - 31 + dy * 37 + py);
                g.fillStyle(0xffd46f, alpha); g.fillCircle(x + dx * 39 + px, y - 31 + dy * 39 + py, 2.5);
            }
            return;
        }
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
        if (vehicle === 'siege') {
            box(dark, -35, -65, 70, 30, 4); box(shade, -32, -62, 64, 25, 3);
            box(shell, -32, -62, 64, 14, 3); box(light, -28, -60, 56, 4, 1);
            for (const dx of [-22, -8, 6, 20]) box(dark, dx, -52, 7, 11, 1);
            box(dark, -43, -35, 86, 9, 2);
        } else {
        box(dark, -29, -63, 58, 26, 13);
        box(shell, -26, -60, 52, 21, 10);
        box(light, -19, -59, 38, 5, 2);
        box(dark, -16, -51, 31, 11, 5);
        for (const dx of [-9, 7]) box(player ? 0xd5faff : 0xffedbf, dx, -48, 5, 5, 2);
        }
        box(0xfff0aa, direction * 30 - 4, -33, 8, 6, 3);

        const radians = angle * Math.PI / 180;
        const dx = direction * Math.cos(radians);
        const dy = -Math.sin(radians);
        const tipX = x + dx * 40;
        const tipY = y - 31 + dy * 40;
        g.lineStyle(vehicle === 'siege' ? 18 : 14, dark, alpha);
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
