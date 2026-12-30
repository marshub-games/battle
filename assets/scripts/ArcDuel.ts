import { _decorator, Color, Component, EventTouch, game, Game, Graphics, input, Input, KeyCode, Label, Mask, Node, resources, ResolutionPolicy, ScrollView, Sprite, SpriteFrame, sys, Texture2D, UITransform, view } from 'cc';
import { MatchState } from './core/MatchState';
import { Simulation } from './core/Simulation';
import { Rewards } from './core/Rewards';
import { REWARDED_AD_UNIT_ID, REVIVE_AD_UNIT_ID, SHIELD_AD_UNIT_ID, WEAPON_AD_UNIT_ID } from './config/platform';
import type { Difficulty, EnergyAction, Shot } from './core/types';
import { ENERGY, JUMP } from './config/balance';
import { getMap } from './config/maps';
import { nextBattle, VEHICLES, MODIFIERS } from './config/modes';
import { teamOf, type ActorId } from './core/types';
import { WEAPONS, WEAPON_IDS, type WeaponId } from './config/weapons';
import { AimScales } from './ui/AimScales';
import { Battlefield } from './ui/Battlefield';
import { BattleStatusHud, battleHudHeight } from './ui/BattleStatusHud';
import { HUD_LAYOUT, HUD_COLORS, hudTop, type HudWindow } from './ui/BattleHudTheme';
import { BattleAudio, readPreference, savePreference } from './ui/BattleAudio';
import { Control, gold, ink, label, mint, paint, paper, uiNode } from './ui/Widgets';

const { ccclass } = _decorator;
declare const TTMinis: {
    game?: {
        getMenuButtonBoundingClientRect?(): { bottom: number; right?: number };
        getWindowInfo?(): HudWindow;
        getSystemInfoSync?(): HudWindow;
    };
} | undefined;

const INITIAL_SHOT: Shot = { weapon: 'shell', angle: 45, power: 75, direction: 1 };
const INITIAL_JUMP: Shot = { ...INITIAL_SHOT, angle: JUMP.angle, power: JUMP.power };
const WEAPON_VIEW_WIDTH = 464;
const WEAPON_BUTTON_WIDTH = 88;
const WEAPON_SPACING = 94;
const CONTROL_PANEL_HEIGHT = 240;
// Presentation order is independent of the AI's candidate evaluation order.
const WEAPON_BAR_IDS: readonly WeaponId[] = [
    'shell', 'grenade', 'cluster', 'scatter', 'sticky', 'ricochet', 'airstrike', 'napalm', 'drill',
];

type Screen = 'home' | 'settings' | 'help' | 'briefing' | 'battle' | 'pause' | 'result' | 'revive' | 'ammoWait';

@ccclass('ArcDuel')
export class ArcDuel extends Component {
    private match!: MatchState;
    private readonly simulation = new Simulation();
    private screen: Screen = 'home';
    private difficulty: Difficulty = 'normal';
    private lowQuality = false;
    private battlefield!: Battlefield;
    private audio!: BattleAudio;
    private shot = { ...INITIAL_SHOT };
    private jumpShot = { ...INITIAL_JUMP };
    private jumping = false;
    private hidden = false;
    private frameTime = 0;
    private width = 540;
    private height = 960;
    private top = 480;
    private bottom = -480;
    private battle!: Node;
    private cameraTouch!: Node;
    private cameraDrag: { id: number; x: number; y: number } | null = null;
    private topHud!: Node;
    private bottomHud!: Node;
    private aimScales!: AimScales;
    private overlay!: Node;
    private modal!: Node;
    private homeArt: Node | null = null;
    private homeFrame: SpriteFrame | null = null;
    private battleStatus!: BattleStatusHud;
    private weaponDetail!: Label;
    private weaponScroll!: ScrollView;
    private weaponScrollTrack!: Graphics;
    private readonly weaponScrollArrows = new Map<-1 | 1, Graphics>();
    private direction!: Control;
    private fire!: Control;
    private weapons = new Map<WeaponId, Control>();
    private actions = new Map<EnergyAction, Control>();
    private vehicleButtons = new Map<ActorId, Control>();
    private buildButtons: Control[] = [];
    private lastHud = '';
    private initialized = false;
    private rewards!: Rewards;
    private energyPack!: Control;
    private packHint!: Label;
    private adBusy = false;
    private ammoWaitSeconds = 0;
    private ammoCountdown!: Label;
    private reviveHint = '';
    private resultRecorded = false;
    private toastNode!: Node;
    private toastText!: Label;
    private toastTime = 0;

    onLoad() {
        view.setDesignResolutionSize(540, 960, ResolutionPolicy.FIXED_WIDTH);
        this.difficulty = readPreference('difficulty', 'normal') === 'easy' ? 'easy' : 'normal';
        this.lowQuality = readPreference('quality', 'standard') === 'low';
        this.rewards = new Rewards(sys.localStorage, undefined, () => {
            this.lastHud = '';
            if (this.initialized && this.screen === 'home') this.drawScreen();
        });
        this.audio = new BattleAudio(this.node);
        this.battle = uiNode(this.node, 'Battle');
        this.battlefield = new Battlefield(this.battle);
        this.createCameraTouch();
        this.topHud = uiNode(this.battle, 'Top HUD');
        this.aimScales = new AimScales(this.battle, () => this.canAim ? this.aim : null, (axis, value) => {
            this.aim[axis] = value;
            this.updateAimScales();
        });
        this.bottomHud = uiNode(this.battle, 'Bottom HUD');
        this.overlay = uiNode(this.node, 'Overlay');
        this.createHud();
        this.toastNode = uiNode(this.node, 'Reward notice', 480, 64);
        paint(this.toastNode.addComponent(Graphics), '#10213af2', -240, -32, 480, 64, 18);
        this.toastText = label(this.toastNode, 'Notice text', '', 18, 0, 0, paper, true);
        this.toastNode.active = false;
        resources.load('art/toy-duel/texture', Texture2D, (error, texture) => {
            if (error || !this.node.isValid) return;
            this.homeFrame = new SpriteFrame();
            this.homeFrame.texture = texture;
            this.applyHomeArt();
        });
        this.resize();
        game.on(Game.EVENT_HIDE, this.onHide, this);
        game.on(Game.EVENT_SHOW, this.onShow, this);
        view.on('canvas-resize', this.resize, this);
        input.on(Input.EventType.KEY_DOWN, this.onKey, this);
        this.show('home');
        this.initialized = true;
        void this.checkRewards();
    }

    onDestroy() {
        game.off(Game.EVENT_HIDE, this.onHide, this);
        game.off(Game.EVENT_SHOW, this.onShow, this);
        view.off('canvas-resize', this.resize, this);
        input.off(Input.EventType.KEY_DOWN, this.onKey, this);
        this.rewards?.dispose();
        this.battlefield?.destroy();
        this.homeFrame?.destroy();
    }

    update(dt: number) {
        if (!this.initialized) return;
        if (this.toastTime > 0) {
            this.toastTime = Math.max(0, this.toastTime - dt);
            this.toastNode.active = this.toastTime > 0;
        }
        if (this.screen === 'ammoWait' && !this.hidden) {
            this.ammoWaitSeconds = Math.max(0, this.ammoWaitSeconds - dt);
            this.ammoCountdown.string = Math.ceil(this.ammoWaitSeconds) + 's';
            if (this.ammoWaitSeconds === 0) this.finishAmmoWait();
            return;
        }
        if (this.adBusy || this.hidden) return;
        this.audio.step(dt, this.screen === 'battle' && this.match.actors.some(actor => actor.motion?.kind === 'walk'));
        if (this.screen !== 'battle') return;
        if (!this.battlefield.isOpening) {
            this.match.think(this.lowQuality ? 3 : 4);
            this.simulation.advance(this.match, dt * 1000);
        }
        for (const event of this.match.drainEvents()) {
            switch (event.type) {
                case 'mode': this.battlefield.flash(event.x, event.y, 50, 0xffdc83, event.text); this.lastHud = ''; break;
                case 'explosion': this.battlefield.burst(event.explosion); this.audio.play('explosion', WEAPONS[event.explosion.weapon].sound); break;
                case 'fire':
                    this.battlefield.fire(event.actor, event.shot);
                    this.audio.play('fire', WEAPONS[event.shot.weapon].sound);
                    break;
                case 'weapon-effect':
                    if (event.kind !== 'bounce') this.battlefield.flash(event.x, event.y, 60, WEAPONS[event.weapon].color,
                        { stick: 'Sticky armed', cluster: 'Cluster split', ignite: 'Fire zone', airstrike: 'Target locked' }[event.kind]);
                    this.audio.play(event.kind === 'bounce' || event.kind === 'cluster' ? 'bounce' : 'fire', WEAPONS[event.weapon].sound);
                    break;
                case 'damage':
                    this.battlefield.damage(event.damage.x, event.damage.y, event.damage.amount, event.damage.critical);
                    if (event.damage.cause !== 'fall') this.audio.play('hit');
                    break;
                case 'action': this.audio.play(event.action === 'left' || event.action === 'right' ? 'move' : event.action); break;
                case 'over':
                    if (this.match.canRevive) {
                        this.match.paused = true;
                        this.simulation.reset();
                        this.audio.setPaused(true);
                        this.reviveHint = '';
                        this.show('revive');
                    } else this.showResult();
                    break;
                default: this.audio.play(event.type);
            }
        }
        if (!this.canAim) this.aimScales.cancel();

        this.frameTime += dt;
        if (!this.lowQuality || this.frameTime >= 1 / 31) {
            this.battlefield.render(Math.min(this.frameTime, .05), this.aim, this.shot, this.jumping, this.aimScales.dragging);
            this.frameTime = 0;
        }
        this.refreshHud();
        this.battleStatus.step(dt);
    }

    private get canAim() {
        return this.screen === 'battle' && !this.adBusy && !this.hidden && !this.battlefield.isOpening && !this.battlefield.isPanning && this.match.phase === 'aim' && this.match.ready;
    }
    private get aim() { return this.jumping ? this.jumpShot : this.shot; }

    private startMatch() {
        const now = Date.now() >>> 0;
        const seed = this.match?.seed === now ? (now + 1) >>> 0 : now;
        const bag = readPreference('mode-bag', '').split(',').filter(Boolean);
        const next = nextBattle(seed, this.match?.mode ?? readPreference('last-mode', ''), this.match?.map ?? readPreference('last-map', ''), bag);
        this.match = new MatchState(next.map, this.difficulty, seed, next.mode, next.modifier);
        savePreference('mode-bag', next.bag.join(','));
        savePreference('last-mode', next.mode); savePreference('last-map', next.map);
        this.shot = { ...INITIAL_SHOT };
        this.weaponScroll.scrollToLeft();
        this.updateWeaponScrollHints();
        this.jumpShot = { ...INITIAL_JUMP };
        this.jumping = false;
        this.simulation.reset();
        this.frameTime = 0;
        this.lastHud = '';
        this.resultRecorded = false;
        this.reviveHint = '';
        this.battlefield.lowQuality = this.lowQuality;
        this.battlefield.reset(this.match);
        this.resize();
        this.battlefield.render(0, this.aim, this.shot, false, false);
        this.audio.setMode('battle');
        this.audio.setPaused(false);
        this.show('briefing');
        this.refreshHud();
    }

    private show(screen: Screen) {
        this.cancelCameraDrag();
        this.aimScales.cancel();
        this.cancelWeaponScroll();
        this.screen = screen;
        this.updateAimScales();
        this.battle.active = screen === 'battle' || screen === 'briefing' || screen === 'pause' || screen === 'result' || screen === 'revive' || screen === 'ammoWait';
        this.overlay.active = screen !== 'battle';
        if (this.overlay.active) this.drawScreen();
    }

    private home() {
        this.audio.setMode('menu');
        this.audio.setPaused(false);
        this.show('home');
        this.initialized = true;
    }

    private pause() {
        if (this.screen !== 'battle' || this.adBusy) return;
        this.match.paused = true;
        this.simulation.reset();
        this.audio.setPaused(true);
        this.battlefield.render(0, this.aim, this.shot, this.jumping, false);
        this.show('pause');
    }

    private resume() {
        if (this.hidden) return;
        this.match.paused = false;
        this.simulation.reset();
        this.audio.setPaused(false);
        this.show('battle');
    }

    private readonly onHide = () => {
        this.hidden = true;
        this.rewards.cancelCheck();
        this.cancelCameraDrag();
        this.aimScales.cancel();
        this.pause();
        this.audio.setPaused(true);
    };

    private readonly onShow = () => {
        this.hidden = false;
        this.resize();
        if (this.screen !== 'pause' && this.screen !== 'revive' && !this.adBusy) this.audio.setPaused(false);
        void this.checkRewards();
    };

    private readonly onKey = ({ keyCode }: { keyCode: KeyCode }) => {
        if (keyCode === KeyCode.ESCAPE) {
            if (this.screen === 'battle') this.pause();
            else if (this.screen === 'pause') this.resume();
        }
        if (keyCode === KeyCode.SPACE && this.screen === 'battle') {
            this.audio.unlock();
            this.confirm();
        }
    };

    private confirm() {
        if (!this.canAim || this.aimScales.dragging) return;
        if (this.jumping) {
            if (this.match.useEnergy('jump', this.aim.direction, this.aim)) this.jumping = false;
        } else if (this.match.canClaimAdAmmo(this.shot.weapon)) {
            void this.watchWeaponAd(this.shot.weapon);
        } else {
            this.match.fire(this.shot);
        }
        this.refreshHud();
    }

    private chooseVehicle(id: ActorId) {
        if (!this.canAim || this.aimScales.dragging || !this.match.selectActor(id)) return;
        this.jumping = false;
        this.shot.direction = this.match.targetActor.x >= this.match.playerActor.x ? 1 : -1;
        this.battlefield.focusPlayer(this.shot.direction);
        this.lastHud = ''; this.refreshHud();
    }

    private createCameraTouch() {
        // Below HUD/scales: only touches starting in the battlefield reach this node.
        this.cameraTouch = uiNode(this.battle, 'Battlefield camera touch');
        this.cameraTouch.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
            event.propagationStopped = true;
            const id = event.getID();
            if (id === null || this.cameraDrag || this.screen !== 'battle' || this.adBusy || this.hidden
                || this.aimScales.dragging || !this.battlefield.beginPan()) return;
            const point = event.getUILocation();
            this.cameraDrag = { id, x: point.x, y: point.y };
        });
        this.cameraTouch.on(Node.EventType.TOUCH_MOVE, (event: EventTouch) => {
            event.propagationStopped = true;
            const drag = this.cameraDrag;
            if (!drag || drag.id !== event.getID()) return;
            const point = event.getUILocation();
            this.battlefield.pan(point.x - drag.x, point.y - drag.y);
            drag.x = point.x;
            drag.y = point.y;
        });
        const end = (event: EventTouch) => {
            event.propagationStopped = true;
            if (this.cameraDrag?.id === event.getID()) this.cancelCameraDrag();
        };
        this.cameraTouch.on(Node.EventType.TOUCH_END, end);
        this.cameraTouch.on(Node.EventType.TOUCH_CANCEL, end);
    }

    private cancelCameraDrag() {
        this.cameraDrag = null;
        this.battlefield.endPan();
    }

    private createHud() {
        this.battleStatus = new BattleStatusHud(this.topHud);
        const pause = this.button(this.topHud, 'Pause', 56, 40, 218, -22, () => this.pause(), false, 18);
        pause.hudStyle();
        for (let index = 0; index < 3; index++) {
            const control = this.button(this.topHud, ['Rear cover', 'Front cover', 'Far cover'][index], 148, 48, -160 + index * 160, HUD_LAYOUT.controlsY, () => {
                if (this.screen !== 'battle' || this.battlefield.isOpening) return;
                if (this.match.variation.placeCover(index)) { this.lastHud = ''; this.refreshHud(); }
            }, false, 20);
            control.hudStyle(); control.node.active = false; this.buildButtons.push(control);
        }
        for (const [index, id] of ([0, 2] as ActorId[]).entries()) {
            const control = this.button(this.topHud, '', 224, 48, -118 + index * 236, HUD_LAYOUT.controlsY, () => this.chooseVehicle(id), false, 20);
            control.hudStyle(); control.node.active = false;
            this.vehicleButtons.set(id, control);
        }

        const panel = uiNode(this.bottomHud, 'Control background').addComponent(Graphics);
        paint(panel, '#0c2134', -270, -15, 540, 253, 26);
        paint(panel, '#466b80', -258, 234, 516, 2, 1);
        paint(panel, '#71e4d0', -28, 234, 56, 3, 1);
        paint(panel, '#102b40', -252, 78, 504, 94, 16);
        label(this.bottomHud, 'Loadout title', 'Loadout', 15, -195, 216, '#71e4d0', true);
        label(this.bottomHud, 'Weapon scroll hint', 'Swipe to select ›', 13, 188, 216, '#9cb5c5');
        this.weaponDetail = label(this.bottomHud, 'Selected ammunition', '', 16, 0, 190, mint, true);
        this.weaponDetail.overflow = Label.Overflow.SHRINK;
        this.weaponDetail.node.getComponent(UITransform)!.setContentSize(496, 28);
        const weaponStrip = uiNode(this.bottomHud, 'Weapon scroll', WEAPON_VIEW_WIDTH, 90, 0, 124);
        const viewport = uiNode(weaponStrip, 'Weapon viewport', WEAPON_VIEW_WIDTH, 90);
        viewport.addComponent(Mask);
        const contentWidth = Math.max(WEAPON_VIEW_WIDTH, (WEAPON_BAR_IDS.length + 1) * WEAPON_SPACING - 6);
        const content = uiNode(viewport, 'Weapon content', contentWidth, 90, (contentWidth - WEAPON_VIEW_WIDTH) / 2);
        this.weaponScroll = weaponStrip.addComponent(ScrollView);
        this.weaponScroll.content = content;
        this.weaponScroll.horizontal = true;
        this.weaponScroll.vertical = false;
        this.weaponScroll.elastic = false;
        // Keep the last card under the finger when releasing, so the shield stays easy to tap.
        this.weaponScroll.inertia = false;
        this.weaponScroll.cancelInnerEvents = true;
        this.weaponScrollTrack = uiNode(this.bottomHud, 'Weapon scroll track', WEAPON_VIEW_WIDTH, 4, 0, 77).addComponent(Graphics);
        weaponStrip.on(ScrollView.EventType.SCROLLING, this.updateWeaponScrollHints, this);
        for (const direction of [-1, 1] as const) {
            const arrow = uiNode(this.bottomHud, direction < 0 ? 'Scroll left hint' : 'Scroll right hint',
                0, 0, direction * 241, 124).addComponent(Graphics);
            this.weaponScrollArrows.set(direction, arrow);
        }
        for (const [index, weapon] of WEAPON_BAR_IDS.entries()) {
            const x = -contentWidth / 2 + WEAPON_BUTTON_WIDTH / 2 + index * WEAPON_SPACING;
            const button = this.button(content, WEAPONS[weapon].short, WEAPON_BUTTON_WIDTH, 70, x, 0, () => {
                if (!this.canAim || this.aimScales.dragging ) return;
                this.shot.weapon = weapon;
                this.jumping = false;
                this.updateAimScales();
                this.audio.play('select');
                this.refreshHud();
            }, false, 20);
            button.dockStyle();
            button.weaponIcon(weapon);
            this.weapons.set(weapon, button);
        }
        const shieldX = -contentWidth / 2 + WEAPON_BUTTON_WIDTH / 2 + WEAPON_BAR_IDS.length * WEAPON_SPACING;
        const shield = this.button(content, 'Shield', WEAPON_BUTTON_WIDTH, 70, shieldX, 0, () => { void this.watchShieldAd(); }, false, 20);
        shield.dockStyle(); shield.shieldIcon();
        this.actions.set('shield', shield);
        this.weaponScroll.scrollToLeft();
        this.updateWeaponScrollHints();
        this.direction = this.button(this.bottomHud, 'Right ›', 68, 64, -218, 36, () => {
            if (!this.canAim || this.aimScales.dragging) return;
            this.aim.direction = this.aim.direction === 1 ? -1 : 1;
            this.refreshHud();
        }, false, 17);
        this.direction.dockStyle();
        const jump = this.button(this.bottomHud, 'Jump\n15 energy', 68, 64, -142, 36, () => {
            if (!this.canAim || this.aimScales.dragging) return;
            if (this.jumping || this.match.canUse('jump')) this.jumping = !this.jumping;
            this.refreshHud();
        }, false, 16);
        jump.dockStyle(); this.actions.set('jump', jump);
        this.energyPack = this.button(this.bottomHud, 'Energy', 104, 64, -48, 36, () => { void this.useEnergyPack(); }, false, 17);
        this.energyPack.dockStyle();
        this.energyPack.text.node.setPosition(0, 10);
        this.packHint = label(this.energyPack.node, 'Energy pack stock', '', 12, 0, -14, '#ffe39b', true);
        this.fire = this.button(this.bottomHud, 'Fire', 240, 64, 132, 36, () => this.confirm(), true, 24);
        this.fire.dockStyle(true);
    }

    private updateWeaponScrollHints() {
        const contentWidth = this.weaponScroll.content!.getComponent(UITransform)!.width;
        const maxOffset = Math.max(0, contentWidth - WEAPON_VIEW_WIDTH);
        const offset = Math.max(0, Math.min(maxOffset, -this.weaponScroll.getScrollOffset().x));
        for (const [direction, arrow] of this.weaponScrollArrows) {
            const canScroll = direction < 0 ? offset > 1 : offset < maxOffset - 1;
            arrow.clear();
            arrow.lineWidth = 3;
            arrow.strokeColor = new Color(canScroll ? mint : '#5276a9');
            arrow.moveTo(-3 * direction, 6);
            arrow.lineTo(3 * direction, 0);
            arrow.lineTo(-3 * direction, -6);
            arrow.stroke();
        }
        const thumbWidth = WEAPON_VIEW_WIDTH * WEAPON_VIEW_WIDTH / contentWidth;
        const thumbX = -WEAPON_VIEW_WIDTH / 2 + (maxOffset ? offset / maxOffset : 0) * (WEAPON_VIEW_WIDTH - thumbWidth);
        this.weaponScrollTrack.clear();
        paint(this.weaponScrollTrack, '#45658e', -WEAPON_VIEW_WIDTH / 2, -2, WEAPON_VIEW_WIDTH, 4, 2);
        paint(this.weaponScrollTrack, mint, thumbX, -2, thumbWidth, 4, 2);
    }

    private cancelWeaponScroll() {
        this.weaponScroll.stopAutoScroll();
        for (const button of this.weapons.values()) button.cancelPress();
        this.actions.get('shield')?.cancelPress();
    }

    private updateAimScales() {
        this.aimScales.update(this.aim, this.canAim, this.jumping);
    }

    private refreshHud() {
        this.updateAimScales();
        const match = this.match;
        const player = match.playerActor;
        const ready = this.canAim && !this.aimScales.dragging;
        const signature = [match.variation.status, match.variation.built.size, this.rewards.packs, this.adBusy, this.battlefield.isOpening, match.phase, match.aiStage, match.round, match.active, player.id, match.shotsRemaining, this.aimScales.dragging, ready, this.jumping, this.shot.weapon, this.aim.direction,
            ...WEAPON_BAR_IDS.map(weapon => player.ammo[weapon]),
            ...match.actors.map(actor => [actor.hp, actor.energy, actor.shield, actor.grounded, actor.motion?.kind, actor.moved, actor.jumped, actor.shieldBought].join(','))].join(':');
        if (signature === this.lastHud) return;
        this.lastHud = signature;
        this.buildButtons.forEach((control, i) => {
            control.node.active = match.phase === 'build';
            control.show(match.variation.built.has(i) ? 'Placed' : ['Rear cover', 'Front cover', 'Far cover'][i],
                this.screen === 'battle' && !this.battlefield.isOpening && !match.variation.built.has(i));
        });
        const motion = match.activeActor.motion;
        let status = this.adBusy ? 'Ad playing' : this.battlefield.isOpening ? 'Preview'
            : motion ? (match.active ? 'Bot: ' : '') + (motion.kind === 'jump' ? 'Jumping' : 'Moving')
            : match.phase === 'build' ? 'Cover ' + match.variation.built.size + '/2' : match.phase === 'aim' ? this.jumping ? 'Aim jump' : 'Your turn'
            : match.phase === 'ai' ? 'Bot aiming'
            : match.phase === 'flight' ? 'In flight' : match.phase === 'resolve' ? 'Impact' : 'Game over';
        if (!this.adBusy && !this.battlefield.isOpening && (match.phase === 'aim' || match.phase === 'ai') && match.rules.shots > 1) status += ' · ' + match.shotsRemaining + ' left';
        this.battleStatus.update(match, status, '', this.battlefield.isOpening, this.lowQuality);
        for (const [id, control] of this.vehicleButtons) {
            const actor = match.actors[id];
            control.node.active = match.team(0).length > 1;
            if (actor) control.show((id / 2 + 1) + ' ' + VEHICLES[actor.vehicle].short + ' · ' + (actor.hp <= 0 ? 'Destroyed' : !match.variation.canShoot(actor) ? 'Fired' : actor.hp),
                ready && actor.hp > 0 && match.variation.canShoot(actor), player.id === id);
        }
        const selected = WEAPONS[this.shot.weapon];
        this.weaponDetail.string = this.jumping ? 'Aim with the scales, then tap Jump.'
            : selected.name + (selected.adAmmo ? (WEAPON_AD_UNIT_ID ? ' · Ad: +1' : ' · 60s: +1') + ' · Free shot' : '') + ' · ' + selected.description;
        for (const weapon of WEAPON_IDS) {
            const info = WEAPONS[weapon];
            const count = player.ammo[weapon];
            const button = this.weapons.get(weapon)!;
            button.show(info.short + (info.adAmmo ? '' : info.energy ? ' ' + info.energy : ' ∞'), ready, weapon === this.shot.weapon && !this.jumping);
            button.weaponStock(count, player.energy >= info.energy);
        }
        this.direction.show(this.aim.direction === 1 ? 'Right ›' : '‹ Left', ready);
        this.actions.get('shield')!.show('Shield', ready && match.canClaimAdShield, player.shield > 0);
        this.actions.get('jump')!.show(this.jumping ? 'Cancel\njump' : 'Jump\n15 energy', ready && (this.jumping || match.canUse('jump')), this.jumping);
        this.energyPack.show('Energy', ready && match.canRefillEnergy);
        this.packHint.string = this.adBusy ? 'Loading ad'
            : this.rewards.packs > 0 ? 'Refill ×' + this.rewards.packs : 'Watch ad';
        const shortfall = selected.energy - player.energy;
        const needsAdAmmo = !!selected.adAmmo && player.ammo[this.shot.weapon] === 0;
        const fireText = needsAdAmmo ? (WEAPON_AD_UNIT_ID ? 'Watch ad' : 'Wait 60s') + ' · ' + selected.short + ' +' + selected.adAmmo
            : player.ammo[this.shot.weapon] === 0 ? 'Out of ammo'
            : shortfall > 0 ? 'Need ' + shortfall + ' energy'
            : selected.energy ? 'Fire · ' + selected.energy + ' energy'
            : selected.adAmmo ? 'Fire · Ammo: ' + player.ammo[this.shot.weapon] : 'Fire';
        this.fire.show(this.jumping ? 'Jump' : fireText,
            ready && (this.jumping ? match.canUse('jump') : match.canFire(this.shot.weapon) || match.canClaimAdAmmo(this.shot.weapon)), true);
    }

    private readonly resize = () => {
        this.cancelCameraDrag();
        const size = view.getVisibleSize();
        const safe = sys.getSafeAreaRect(false);
        const host = typeof TTMinis !== 'undefined' ? TTMinis?.game : undefined;
        let info: HudWindow | undefined;
        let bounds: { bottom: number; right?: number } | undefined;
        try { info = host?.getWindowInfo?.(); } catch { /* Try legacy window metrics below. */ }
        if (!info?.windowHeight) {
            try { info = host?.getSystemInfoSync?.(); } catch { /* Use Cocos safe area. */ }
        }
        try { bounds = host?.getMenuButtonBoundingClientRect?.(); } catch { /* No capsule. */ }
        this.width = size.width;
        this.height = size.height;
        this.top = hudTop(size.height, size.height - safe.y - safe.height, info, bounds);
        this.bottom = Math.max(-size.height / 2, safe.y - size.height / 2) + 15;
        // The platform safe area can be unavailable during an initial resize.
        if (this.top - this.bottom < 550) {
            this.top = size.height / 2 - 14;
            this.bottom = -size.height / 2 + 15;
        }
        this.aimScales.cancel();
        this.cancelWeaponScroll();
        const topOfField = this.top - battleHudHeight(this.match) - HUD_LAYOUT.fieldGap;
        const bottomOfField = this.bottom + CONTROL_PANEL_HEIGHT;
        this.cameraTouch.setPosition(0, (topOfField + bottomOfField) / 2);
        this.cameraTouch.getComponent(UITransform)!.setContentSize(this.width, Math.max(0, topOfField - bottomOfField));
        this.aimScales.layout(this.width, bottomOfField, topOfField);
        this.toastNode.setPosition(0, bottomOfField + 100);
        this.topHud.setPosition(0, this.top);
        this.bottomHud.setPosition(0, this.bottom);
        this.battlefield.resize(this.width, this.height, (topOfField + bottomOfField) / 2, topOfField - bottomOfField);
        if (this.match && this.battle.active) this.battlefield.render(0, this.aim, this.shot, this.jumping, false);
        if (this.modal && this.overlay.active) this.drawScreen();
    };

    private button(parent: Node, value: string, width: number, height: number, x: number, y: number, action: () => void, primary = false, size = 25) {
        const control = new Control(parent, value, width, height, x, y, () => {
            this.audio.unlock();
            this.audio.play('ui');
            action();
        }, size);
        control.show(value, true, primary);
        return control;
    }

    private drawScreen() {
        this.modal?.destroy();
        this.homeArt = null;
        this.modal = uiNode(this.overlay, this.screen, this.width, this.height);
        this.modal.on(Node.EventType.TOUCH_START, (event: EventTouch) => { event.propagationStopped = true; });
        const g = this.modal.addComponent(Graphics);
        if (this.screen === 'home') {
            paint(g, '#172f53', -this.width / 2, -this.height / 2, this.width, this.height);
            this.homeArt = uiNode(this.modal, 'Home illustration', 540, this.height * .68, 0, 0);
            this.applyHomeArt();
            const foreground = uiNode(this.modal, 'Home controls').addComponent(Graphics);
            const titleY = this.top - 132;
            paint(foreground, '#172e53', -216, titleY - 70, 432, 132, 27);
            paint(foreground, '#8fc9f6', -216, titleY - 64, 432, 132, 27);
            paint(foreground, '#203d65', -213, titleY - 61, 426, 126, 24);
            const title = label(this.modal, 'Title', 'ARC DUEL', 65, 0, titleY, '#fff4d2', true);
            title.enableOutline = true;
            title.outlineColor = new Color('#132b50');
            title.outlineWidth = 3;
            label(this.modal, 'Mode rotation', '15 modes · A new battlefield every match', 18, 0, titleY - 92, '#fff4d2', true);
            const rewardY = this.bottom + 295;
            paint(foreground, '#172e53ed', -143, rewardY - 78, 286, 31, 14);
            label(this.modal, 'Energy pack inventory', 'Energy packs: ' + this.rewards.packs, 17, 0, rewardY - 62, mint);
            const menu = this.bottom + 137;
            paint(foreground, '#203d65', -270, -this.height / 2 - 3, 540, menu + this.height / 2 + 91, 25);
            this.button(this.modal, 'Play', 446, 84, 0, menu + 20, () => this.startMatch(), true, 32);
            this.button(this.modal, 'Settings', 446, 72, 0, menu - 82, () => this.show('settings'), false, 25);
            return;
        }
        paint(g, this.battle.active ? '#10213ac9' : '#203d65', -this.width / 2, -this.height / 2, this.width, this.height);
        const panelHeight = this.screen === 'settings' ? 530 : this.screen === 'help' ? 600 : this.screen === 'pause' ? 560 : this.screen === 'revive' ? 500 : 424;
        paint(g, '#101e3d', -246, -panelHeight / 2 - 8, 492, panelHeight + 8, 29);
        paint(g, '#8bc5f5', -246, -panelHeight / 2, 492, panelHeight, 27);
        paint(g, '#26466f', -243, 3 - panelHeight / 2, 486, panelHeight - 6, 24);
        const heading = (value: string) => label(this.modal, 'Heading', value, 42, 0, panelHeight / 2 - 68, paper, true);
        if (this.screen === 'ammoWait') {
            heading('Get Ammo');
            const weapon = WEAPONS[this.shot.weapon];
            label(this.modal, 'Ammo reward', weapon.name + ' +' + weapon.adAmmo + ' when ready', 22, 0, 61, paper);
            this.ammoCountdown = label(this.modal, 'Countdown', Math.ceil(this.ammoWaitSeconds) + 's', 48, 0, -12, mint, true);
            this.button(this.modal, 'Cancel', 320, 64, 0, -125, () => this.finishAmmoWait());
            return;
        }
        if (this.screen === 'settings') {
            heading('Settings');
            label(this.modal, 'Random match hint', 'Maps and modes change each match.', 19, 0, 143, mint);
            label(this.modal, 'Difficulty label', 'Bot difficulty', 21, -153, 47, mint, true);
            for (const [index, level] of (['easy', 'normal'] as const).entries()) {
                this.button(this.modal, level === 'easy' ? 'Easy' : 'Normal', 204, 62, -109 + 218 * index, 3, () => {
                    this.difficulty = level;
                    savePreference('difficulty', level);
                    this.drawScreen();
                }, this.difficulty === level);
            }
            this.button(this.modal, this.audio.enabled ? 'Sound on' : 'Sound off', 204, 63, -109, -77, () => {
                this.audio.toggle();
                this.drawScreen();
            });
            this.button(this.modal, this.lowQuality ? 'Power saver' : 'Standard', 204, 63, 109, -77, () => {
                this.lowQuality = !this.lowQuality;
                savePreference('quality', this.lowQuality ? 'low' : 'standard');
                this.drawScreen();
            });
            this.button(this.modal, 'How to Play', 422, 58, 0, -145, () => this.show('help'));
            this.button(this.modal, 'Home', 422, 67, 0, -205, () => this.home(), true);
        } else if (this.screen === 'help') {
            heading('How to Play');
            const lines = [
                'Drag to pan. Release to return to your tank.',
                'Use the left scale to adjust the angle.',
                'Use the bottom scale to adjust power.',
                WEAPON_AD_UNIT_ID ? 'Watch ads for Airstrike, Napalm or Drill ammo.' : 'Wait 60s for an Airstrike, Napalm or Drill shot.',
                'Teams: pick either tank first. Each fires once.',
                'Watch an ad for a shield once per tank per turn.',
                'Blitz: 180 HP, 2 shots and +45 energy per turn.',
                'Modes, maps and vehicle skins rotate.',
                'Blasts break terrain. Long falls deal damage.',
            ];
            lines.forEach((line, index) => {
                const text = label(this.modal, 'Rule ' + (index + 1), line, 19, 0, 166 - index * 39);
                text.overflow = Label.Overflow.SHRINK;
                text.node.getComponent(UITransform)!.setContentSize(440, 34);
            });
            this.button(this.modal, 'Back to Settings', 422, 67, 0, -225, () => this.show('settings'), true);
        } else if (this.screen === 'pause') {
            heading('Paused');
            label(this.modal, 'Current map', this.match.rules.name + ' · ' + getMap(this.match.map).name, 20, 0, 157, mint);
            const rule = label(this.modal, 'Paused mode rule', this.match.rules.brief, 19, 0, 116, paper);
            rule.overflow = Label.Overflow.SHRINK; rule.node.getComponent(UITransform)!.setContentSize(440, 30);
            const variation = MODIFIERS[this.match.variation.modifier];
            const detail = label(this.modal, 'Paused variation', variation.brief || this.match.variation.status, 18, 0, 82, HUD_COLORS.muted);
            detail.overflow = Label.Overflow.SHRINK; detail.node.getComponent(UITransform)!.setContentSize(440, 28);
            label(this.modal, 'Opponent resources', 'Enemy energy ' + this.match.botActor.energy + '% · Shield ' + this.match.botActor.shield, 17, 0, 46, HUD_COLORS.muted);
            this.button(this.modal, 'Resume', 396, 56, 0, -14, () => this.resume(), true);
            const soundText = () => this.audio.enabled ? 'Sound: On' : 'Sound: Off';
            const sound = this.button(this.modal, soundText(), 396, 52, 0, -82, () => {
                this.audio.toggle();
                sound.show(soundText());
            });
            this.button(this.modal, 'New Match', 396, 52, 0, -150, () => this.startMatch());
            this.button(this.modal, 'Home', 396, 52, 0, -218, () => this.home());
        } else if (this.screen === 'revive') {
            heading('Rematch');
            label(this.modal, 'Revive health', 'Restore ' + Math.ceil(this.match.playerActor.maxHp / 2) + ' / ' + this.match.playerActor.maxHp + ' HP', 32, 0, 105, '#ffe39b', true);
            label(this.modal, 'Revive offer', 'Watch a full ad to revive at half HP.', 22, 0, 52, paper);
            const hint = label(this.modal, 'Revive feedback', this.reviveHint || 'Your turn resumes. One revive per match.', 18, 0, -1, mint);
            hint.overflow = Label.Overflow.SHRINK;
            hint.node.getComponent(UITransform)!.setContentSize(432, 46);
            const watch = this.button(this.modal, 'Watch Ad to Revive', 396, 68, 0, -80, () => { void this.watchReviveAd(); }, true, 26);
            watch.show(this.adBusy ? 'Playing ad…' : 'Watch Ad to Revive', !this.adBusy && this.match.canRevive, true);
            const decline = this.button(this.modal, 'End Match', 396, 58, 0, -162, () => {
                if (!this.adBusy) this.showResult();
            }, false, 23);
            decline.show('End Match', !this.adBusy);
            label(this.modal, 'Revive ad rule', 'Close the ad early and you lose the revive.', 17, 0, -213, mint);
        } else if (this.screen === 'briefing') {
            const match = this.match;
            heading(match.rules.name);
            label(this.modal, 'Victory objective', 'Objective', 20, 0, 100, gold, true);
            const rule = label(this.modal, 'Mode rules', match.rules.brief, 23, 0, 25, paper, true);
            rule.lineHeight = 32;
            rule.overflow = Label.Overflow.SHRINK;
            rule.node.getComponent(UITransform)!.setContentSize(440, 104);
            const extra = MODIFIERS[match.variation.modifier];
            label(this.modal, 'Battle variation', extra.name, 22, 0, -75, mint, true);
            const detail = label(this.modal, 'Variation rules', extra.brief || (match.mode === 'soccer' ? 'Shoot the ball into their goal. Tanks take no damage.' : match.mode === 'fortify' ? 'Place two barriers to start the battle.' : 'Drag to pan. Release to return to your tank.'), 17, 0, -111, paper);
            detail.overflow = Label.Overflow.SHRINK; detail.node.getComponent(UITransform)!.setContentSize(440, 30);
            this.button(this.modal, match.mode === 'fortify' ? 'Place Cover' : 'Start Battle', 396, 68, 0, -166, () => { this.show('battle'); this.lastHud = ''; this.refreshHud(); }, true);
        } else if (this.screen === 'result') {
            const match = this.match;
            heading(match.result === 'win' ? 'Victory' : match.result === 'lose' ? 'Defeat' : 'Draw');
            const seconds = Math.floor(match.elapsed);
            label(this.modal, 'Match summary', 'Round ' + match.round + '  ·  ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + '  ·  ' + (match.variation.scoreMode ? 'Score ' + match.variation.scores.join(' : ') : match.teamHealth(0) + ' HP left'), 22, 0, 75, mint);
            label(this.modal, 'Result mode', match.rules.name + ' · ' + match.variation.modifierName, 18, 0, 126, paper);
            this.button(this.modal, 'Play Again', 396, 68, 0, -10, () => this.startMatch(), true);
            this.button(this.modal, 'Home', 396, 65, 0, -102, () => this.home());
        }
    }

    private notice(message: string) {
        if (!this.node.isValid) return;
        this.toastText.string = message;
        this.toastTime = 3.5;
        this.toastNode.active = true;
    }

    private showResult() {
        if (this.adBusy || this.match.phase !== 'over') return;
        this.match.declineRevive();
        if (!this.resultRecorded) {
            this.recordResult();
            this.resultRecorded = true;
            this.audio.setMode('result');
            this.audio.setPaused(this.hidden);
            this.audio.play(this.match.result ?? 'draw');
        }
        this.show('result');
    }

    private async watchReviveAd() {
        if (this.screen !== 'revive' || this.adBusy || this.hidden || !this.match.canRevive) return;
        const match = this.match;
        this.adBusy = true;
        this.reviveHint = '';
        match.paused = true;
        this.simulation.reset();
        this.audio.setPaused(true);
        this.drawScreen();
        const result = await this.rewards.watchAd(REVIVE_AD_UNIT_ID, 'revive');
        if (!this.node.isValid) return;
        this.adBusy = false;
        if (this.match !== match || this.screen !== 'revive') return;
        if (result === 'rewarded' && match.revivePlayer()) {
            this.jumping = false;
            this.simulation.reset(); this.frameTime = 0; this.lastHud = '';
            this.shot.direction = match.targetActor.x >= match.playerActor.x ? 1 : -1;
            this.show('battle');
            this.battlefield.focusPlayer(this.shot.direction);
            this.battlefield.render(0, this.aim, this.shot, false, false);
            this.audio.setMode('battle');
            if (this.hidden) this.pause();
            this.audio.setPaused(this.hidden || match.paused);
            this.notice('Revived with ' + Math.ceil(match.playerActor.maxHp / 2) + ' HP');
            this.refreshHud();
            return;
        }
        this.reviveHint = result === 'rewarded' ? 'Cannot revive now. End the match.'
            : { incomplete: 'Finish the ad to revive. Retry or end the match.',
                unconfigured: 'No revive ad available. End the match.', unavailable: 'Ads not supported. End the match.',
                failed: 'Ad unavailable. Retry or end the match.', busy: 'Ad already playing. Try again later.',
                'storage-error': 'Revive failed. Retry or end the match.' }[result];
        this.drawScreen();
    }

    private checkRewards() {
        if (this.hidden) return;
        this.rewards.checkRevisit(result => {
            this.notice(result === 'claimed' ? 'Energy pack +1' : 'Save failed. Pack not added.');
        });
    }

    private consumeEnergyPack() {
        if (!this.canAim || !this.match.canRefillEnergy || !this.rewards.consumePack()) return false;
        const amount = this.match.refillEnergy();
        const player = this.match.playerActor;
        this.battlefield.flash(player.x, player.y, 90, 0xffd56c, '+' + amount + ' energy', true);
        this.audio.play('energy');
        this.lastHud = '';
        this.refreshHud();
        return true;
    }

    private finishAmmoWait() {
        if (this.screen !== 'ammoWait') return;
        const weapon = this.shot.weapon;
        this.match.paused = false;
        const granted = this.ammoWaitSeconds === 0 && this.match.claimAdAmmo(weapon);
        this.show('battle');
        this.simulation.reset();
        this.audio.setPaused(false);
        this.lastHud = '';
        this.refreshHud();
        if (granted) this.notice(WEAPONS[weapon].name + ' +' + WEAPONS[weapon].adAmmo + ' · Tap Fire to use');
    }

    private async watchWeaponAd(weapon: WeaponId) {
        if (!this.canAim || this.aimScales.dragging || this.jumping || !this.match.canClaimAdAmmo(weapon)) return;
        if (!WEAPON_AD_UNIT_ID) {
            this.ammoWaitSeconds = 60;
            this.match.paused = true;
            this.simulation.reset();
            this.audio.setPaused(true);
            this.show('ammoWait');
            return;
        }
        const match = this.match;
        this.adBusy = true;
        this.cancelCameraDrag();
        match.paused = true;
        this.aimScales.cancel();
        this.cancelWeaponScroll();
        this.simulation.reset();
        this.audio.setPaused(true);
        this.refreshHud();
        const result = await this.rewards.watchAd(WEAPON_AD_UNIT_ID, 'ammo');
        if (!this.node.isValid) return;
        this.adBusy = false;
        if (this.match !== match || this.screen !== 'battle') return;
        match.paused = false;
        this.simulation.reset();
        const granted = result === 'rewarded' && match.claimAdAmmo(weapon);
        if (this.hidden) this.pause();
        this.audio.setPaused(this.hidden || match.paused);
        if (result === 'rewarded') this.notice(granted ? WEAPONS[weapon].name + ' +' + WEAPONS[weapon].adAmmo + ' · Tap Fire to use' : 'Cannot collect ammo now.');
        else this.notice({ incomplete: 'Finish the ad to get ammo.', unconfigured: 'Ammo ads unavailable.',
            unavailable: 'Ads are not supported here.', failed: 'No ads available. Try again later.', busy: 'Ad already playing.',
            'storage-error': 'Reward failed. Try again later.' }[result]);
        this.lastHud = '';
        this.refreshHud();
    }

    private async watchShieldAd() {
        if (!this.canAim || this.aimScales.dragging || !this.match.canClaimAdShield) return;
        if (!SHIELD_AD_UNIT_ID) { this.notice('Shield ads unavailable. Try again later.'); return; }
        const match = this.match;
        this.adBusy = true;
        this.cancelCameraDrag();
        match.paused = true;
        this.aimScales.cancel();
        this.cancelWeaponScroll();
        this.simulation.reset();
        this.audio.setPaused(true);
        this.refreshHud();
        const result = await this.rewards.watchAd(SHIELD_AD_UNIT_ID, 'shield');
        if (!this.node.isValid) return;
        this.adBusy = false;
        if (this.match !== match || this.screen !== 'battle') return;
        match.paused = false;
        this.simulation.reset();
        const granted = result === 'rewarded' && match.claimAdShield();
        if (this.hidden) this.pause();
        this.audio.setPaused(this.hidden || match.paused);
        if (result === 'rewarded') this.notice(granted ? '+' + ENERGY.shieldHP + ' shield · No energy used' : 'Cannot activate shield now.');
        else this.notice({ incomplete: 'Finish the ad to get a shield.', unconfigured: 'Shield ads unavailable.',
            unavailable: 'Ads are not supported here.', failed: 'No ads available. Try again later.', busy: 'Ad already playing.',
            'storage-error': 'Reward failed. Try again later.' }[result]);
        this.lastHud = '';
        this.refreshHud();
    }

    private async useEnergyPack() {
        if (!this.canAim || this.aimScales.dragging || !this.match.canRefillEnergy) return;
        if (this.rewards.packs > 0) {
            if (!this.consumeEnergyPack()) this.notice('Save failed. Pack not used.');
            return;
        }
        if (!REWARDED_AD_UNIT_ID) { this.notice('Ads unavailable. Try again later.'); return; }
        const match = this.match;
        this.adBusy = true;
        this.cancelCameraDrag();
        match.paused = true;
        this.aimScales.cancel();
        this.cancelWeaponScroll();
        this.simulation.reset();
        this.audio.setPaused(true);
        this.refreshHud();
        const result = await this.rewards.watchAd(REWARDED_AD_UNIT_ID);
        if (!this.node.isValid) return;
        this.adBusy = false;
        match.paused = false;
        this.simulation.reset();
        if (this.hidden) this.pause();
        this.audio.setPaused(this.hidden || this.screen === 'pause');
        if (result === 'rewarded') {
            const used = this.match === match && this.consumeEnergyPack();
            this.notice(used ? 'Energy refilled!' : 'Energy pack added.');
        } else this.notice({ incomplete: 'Finish the ad to get an energy pack.', unconfigured: 'Ads unavailable. Try again later.',
            unavailable: 'Ads are not supported here.', failed: 'No ads available. Try again later.', busy: 'Ad already playing.',
            'storage-error': 'Could not save reward. Try again later.' }[result]);
        this.lastHud = '';
        this.refreshHud();
    }

    private applyHomeArt() {
        if (!this.homeArt || !this.homeFrame) return;
        const node = this.homeArt;
        if (node.getComponent(Sprite)) return;
        const sprite = node.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.spriteFrame = this.homeFrame;
        const rect = this.homeFrame.rect;
        const height = Math.max(this.height - 150, this.width * rect.height / rect.width);
        node.getComponent(UITransform)!.setContentSize(height * rect.width / rect.height, height);
        node.setPosition(0, (this.height - height) / 2);
    }

    private recordResult() {
        try {
            const match = this.match;
            const past = JSON.parse(readPreference('stats', '[]')) as unknown[];
            const playerShots = match.shots.filter(shot => teamOf(shot.actor) === 0);
            past.push({ mode: match.mode, modifier: match.variation.modifier, scores: [...match.variation.scores], map: match.map, seed: match.seed, difficulty: match.difficulty, result: match.result,
                seconds: Math.round(match.elapsed), rounds: match.round, shots: match.shots.length, hits: match.hits,
                playerShots: playerShots.length,
                weaponUse: Object.fromEntries(WEAPON_IDS.map(weapon => [weapon, playerShots.filter(shot => shot.shot.weapon === weapon).length])) });
            savePreference('stats', JSON.stringify(past.slice(-50)));
        } catch { /* Statistics are optional. */ }
    }
}
