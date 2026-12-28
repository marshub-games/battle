import { _decorator, Color, Component, EventTouch, game, Game, Graphics, input, Input, KeyCode, Label, Mask, Node, resources, ResolutionPolicy, ScrollView, Sprite, SpriteFrame, sys, Texture2D, UITransform, view } from 'cc';
import { MatchState } from './core/MatchState';
import { Simulation } from './core/Simulation';
import { Rewards, type Mission, type MissionResult } from './core/Rewards';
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
import { HUD_LAYOUT, HUD_COLORS } from './ui/BattleHudTheme';
import { BattleAudio, readPreference, savePreference } from './ui/BattleAudio';
import { Control, gold, ink, label, mint, paint, paper, uiNode } from './ui/Widgets';

const { ccclass } = _decorator;
declare const TTMinis: {
    game?: {
        getMenuButtonBoundingClientRect?(): { bottom: number };
        getWindowInfo?(): { pixelRatio: number };
        getSystemInfoSync?(): { pixelRatio: number };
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

type Screen = 'home' | 'settings' | 'help' | 'briefing' | 'battle' | 'pause' | 'result' | 'reward' | 'revive' | 'ammoWait';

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
    private rewardMission: Mission = 'shortcut';
    private missionBusy = false;
    private missionHint = '';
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
            if (this.initialized && (this.screen === 'home' || this.screen === 'reward')) this.drawScreen();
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
            this.ammoCountdown.string = Math.ceil(this.ammoWaitSeconds) + ' 秒';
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
                        { stick: '黏附 · 即将引爆', cluster: '集束散开', ignite: '燃烧区域', airstrike: '空袭锁定' }[event.kind]);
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
        const pause = this.button(this.topHud, '暂停', 56, 40, 218, -22, () => this.pause(), false, 18);
        pause.hudStyle();
        for (let index = 0; index < 3; index++) {
            const control = this.button(this.topHud, ['后侧掩体', '前侧掩体', '远端掩体'][index], 148, 48, -160 + index * 160, HUD_LAYOUT.controlsY, () => {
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
        label(this.bottomHud, 'Loadout title', '弹药 / 补给', 15, -195, 216, '#71e4d0', true);
        label(this.bottomHud, 'Weapon scroll hint', '左右滑动选择 ›', 13, 188, 216, '#9cb5c5');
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
        const shield = this.button(content, '护盾', WEAPON_BUTTON_WIDTH, 70, shieldX, 0, () => { void this.watchShieldAd(); }, false, 20);
        shield.dockStyle(); shield.shieldIcon();
        this.actions.set('shield', shield);
        this.weaponScroll.scrollToLeft();
        this.updateWeaponScrollHints();
        this.direction = this.button(this.bottomHud, '朝右 ›', 68, 64, -218, 36, () => {
            if (!this.canAim || this.aimScales.dragging) return;
            this.aim.direction = this.aim.direction === 1 ? -1 : 1;
            this.refreshHud();
        }, false, 17);
        this.direction.dockStyle();
        const jump = this.button(this.bottomHud, '跳跃\n15 能量', 68, 64, -142, 36, () => {
            if (!this.canAim || this.aimScales.dragging) return;
            if (this.jumping || this.match.canUse('jump')) this.jumping = !this.jumping;
            this.refreshHud();
        }, false, 16);
        jump.dockStyle(); this.actions.set('jump', jump);
        this.energyPack = this.button(this.bottomHud, '能量补给', 104, 64, -48, 36, () => { void this.useEnergyPack(); }, false, 17);
        this.energyPack.dockStyle();
        this.energyPack.text.node.setPosition(0, 10);
        this.packHint = label(this.energyPack.node, 'Energy pack stock', '', 12, 0, -14, '#ffe39b', true);
        this.fire = this.button(this.bottomHud, '发射', 240, 64, 132, 36, () => this.confirm(), true, 24);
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
            control.show(match.variation.built.has(i) ? '已部署' : ['后侧掩体', '前侧掩体', '远端掩体'][i],
                this.screen === 'battle' && !this.battlefield.isOpening && !match.variation.built.has(i));
        });
        const motion = match.activeActor.motion;
        let status = this.adBusy ? '广告播放中' : this.battlefield.isOpening ? '战场预览'
            : motion ? (match.active ? '机器人' : '') + (motion.kind === 'jump' ? '跳跃中' : '移动中')
            : match.phase === 'build' ? '部署掩体 ' + match.variation.built.size + '/2' : match.phase === 'aim' ? this.jumping ? '跳跃瞄准' : '我方行动'
            : match.phase === 'ai' ? '敌方瞄准'
            : match.phase === 'flight' ? '炮弹飞行' : match.phase === 'resolve' ? '爆炸结算' : '对局结束';
        if (!this.adBusy && !this.battlefield.isOpening && (match.phase === 'aim' || match.phase === 'ai') && match.rules.shots > 1) status += ' · ' + match.shotsRemaining + ' 发';
        this.battleStatus.update(match, status, '', this.battlefield.isOpening, this.lowQuality);
        for (const [id, control] of this.vehicleButtons) {
            const actor = match.actors[id];
            control.node.active = match.team(0).length > 1;
            if (actor) control.show((id / 2 + 1) + '号 ' + VEHICLES[actor.vehicle].short + ' · ' + (actor.hp <= 0 ? '已击毁' : !match.variation.canShoot(actor) ? '已发射' : actor.hp),
                ready && actor.hp > 0 && match.variation.canShoot(actor), player.id === id);
        }
        const selected = WEAPONS[this.shot.weapon];
        this.weaponDetail.string = this.jumping ? '拖动刻度瞄准，点击确认跳跃'
            : selected.name + (selected.adAmmo ? (WEAPON_AD_UNIT_ID ? ' · 广告 +1 次' : ' · 等待 60 秒 +1 次') + ' · 不耗能' : '') + ' · ' + selected.description;
        for (const weapon of WEAPON_IDS) {
            const info = WEAPONS[weapon];
            const count = player.ammo[weapon];
            const button = this.weapons.get(weapon)!;
            button.show(info.short + (info.adAmmo ? '' : info.energy ? ' ' + info.energy : ' ∞'), ready, weapon === this.shot.weapon && !this.jumping);
            button.weaponStock(count, player.energy >= info.energy);
        }
        this.direction.show(this.aim.direction === 1 ? '朝右 ›' : '‹ 朝左', ready);
        this.actions.get('shield')!.show('护盾', ready && match.canClaimAdShield, player.shield > 0);
        this.actions.get('jump')!.show(this.jumping ? '取消\n跳跃' : '跳跃\n15 能量', ready && (this.jumping || match.canUse('jump')), this.jumping);
        this.energyPack.show('能量补给', ready && match.canRefillEnergy);
        this.packHint.string = this.adBusy ? '广告加载中'
            : this.rewards.packs > 0 ? '补满能量 ×' + this.rewards.packs : '看广告补满';
        const shortfall = selected.energy - player.energy;
        const needsAdAmmo = !!selected.adAmmo && player.ammo[this.shot.weapon] === 0;
        const fireText = needsAdAmmo ? (WEAPON_AD_UNIT_ID ? '看广告' : '等待 60 秒') + ' · ' + selected.short + ' +' + selected.adAmmo + ' 次'
            : player.ammo[this.shot.weapon] === 0 ? '弹药已用完'
            : shortfall > 0 ? '还缺 ' + shortfall + ' 能量'
            : selected.energy ? '发射 · ' + selected.energy + ' 能量'
            : selected.adAmmo ? '发射 · 剩余 ' + player.ammo[this.shot.weapon] + ' 次' : '发射';
        this.fire.show(this.jumping ? '确认跳跃' : fireText,
            ready && (this.jumping ? match.canUse('jump') : match.canFire(this.shot.weapon) || match.canClaimAdAmmo(this.shot.weapon)), true);
    }

    private readonly resize = () => {
        this.cancelCameraDrag();
        const size = view.getVisibleSize();
        const safe = sys.getSafeAreaRect(false);
        let capsuleInset = 0;
        try {
            const host = typeof TTMinis !== 'undefined' ? TTMinis?.game : undefined;
            const bounds = host?.getMenuButtonBoundingClientRect?.();
            const pixelRatio = (host?.getWindowInfo?.() ?? host?.getSystemInfoSync?.())?.pixelRatio ?? 1;
            if (bounds && Number.isFinite(bounds.bottom)) capsuleInset = bounds.bottom * pixelRatio / view.getScaleY();
        } catch { /* Earlier TikTok runtimes use the device safe area. */ }
        this.width = size.width;
        this.height = size.height;
        this.top = Math.min(size.height / 2 - capsuleInset, safe.y + safe.height - size.height / 2) - 12;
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
            const title = label(this.modal, 'Title', '弧线行动', 65, 0, titleY + 15, '#fff4d2', true);
            title.enableOutline = true;
            title.outlineColor = new Color('#132b50');
            title.outlineWidth = 3;
            label(this.modal, 'English title', 'ARC DUEL', 22, 0, titleY - 43, mint, true);
            label(this.modal, 'Mode rotation', '15 种玩法轮换 · 每局全新战场', 18, 0, titleY - 92, '#fff4d2', true);
            const rewardY = this.bottom + 295;
            const missions: Mission[] = ['shortcut', 'sidebar'];
            for (const [index, mission] of missions.entries()) {
                // Browser preview shows the guide; unsupported native capabilities stay hidden.
                if (this.rewards.native && !this.rewards.supports(mission)) continue;
                const claimed = this.rewards.claimed(mission);
                const name = mission === 'shortcut' ? '添加首页奖励' : '返回侧边栏奖励';
                const button = this.button(this.modal, name, 216, 83, -115 + 230 * index, rewardY, () => {
                    this.rewardMission = mission;
                    this.missionHint = '';
                    this.show('reward');
                }, false, 21);
                button.text.node.setPosition(0, 13);
                button.show(name, !claimed);
                label(button.node, 'Mission reward', claimed ? '已领取' : '能量大礼包 ×1', 17, 0, -17, claimed ? mint : '#ffe39b', true);
                if (!claimed) {
                    const dot = uiNode(button.node, 'Unclaimed reward').addComponent(Graphics);
                    dot.fillColor = new Color('#ff786c');
                    dot.circle(92, 30, 6); dot.fill();
                }
            }
            paint(foreground, '#172e53ed', -143, rewardY - 78, 286, 31, 14);
            label(this.modal, 'Energy pack inventory', '能量大礼包库存  ' + this.rewards.packs, 17, 0, rewardY - 62, mint);
            const menu = this.bottom + 137;
            paint(foreground, '#203d65', -270, -this.height / 2 - 3, 540, menu + this.height / 2 + 91, 25);
            this.button(this.modal, '开始游戏', 446, 84, 0, menu + 20, () => this.startMatch(), true, 32);
            this.button(this.modal, '设置', 446, 72, 0, menu - 82, () => this.show('settings'), false, 25);
            return;
        }
        paint(g, this.battle.active ? '#10213ac9' : '#203d65', -this.width / 2, -this.height / 2, this.width, this.height);
        const panelHeight = this.screen === 'settings' ? 530 : this.screen === 'help' ? 600 : this.screen === 'pause' ? 560 : this.screen === 'reward' ? 590 : this.screen === 'revive' ? 500 : 424;
        paint(g, '#101e3d', -246, -panelHeight / 2 - 8, 492, panelHeight + 8, 29);
        paint(g, '#8bc5f5', -246, -panelHeight / 2, 492, panelHeight, 27);
        paint(g, '#26466f', -243, 3 - panelHeight / 2, 486, panelHeight - 6, 24);
        const heading = (value: string) => label(this.modal, 'Heading', value, 42, 0, panelHeight / 2 - 68, paper, true);
        if (this.screen === 'ammoWait') {
            heading('领取武器弹药');
            const weapon = WEAPONS[this.shot.weapon];
            label(this.modal, 'Ammo reward', weapon.name + ' · 倒计时结束后获得 ' + weapon.adAmmo + ' 次', 22, 0, 61, paper);
            this.ammoCountdown = label(this.modal, 'Countdown', Math.ceil(this.ammoWaitSeconds) + ' 秒', 48, 0, -12, mint, true);
            this.button(this.modal, '取消领取', 320, 64, 0, -125, () => this.finishAmmoWait());
            return;
        }
        if (this.screen === 'reward') {
            const mission = this.rewardMission;
            const shortcut = mission === 'shortcut';
            const claimed = this.rewards.claimed(mission);
            heading(shortcut ? '添加首页奖励' : '返回侧边栏奖励');
            label(this.modal, 'Reward gift', '完成引导 · 领取能量大礼包 ×1', 24, 0, 161, '#ffe39b', true);
            const steps = shortcut ? ['1. 点击下方按钮，将游戏添加到手机首页。', '2. 按平台提示完成，并从首页打开游戏。', '3. 返回这里确认奖励，每项仅可领取一次。']
                : ['1. 点击下方按钮，查看侧边栏入口。', '2. 从 TikTok 个人页侧边栏重新进入游戏。', '3. 返回这里确认奖励，每项仅可领取一次。'];
            steps.forEach((step, index) => label(this.modal, 'Reward step ' + index, step, 19, 0, 102 - index * 39, paper));
            label(this.modal, 'Mission feedback', claimed ? '奖励已入库，可在战斗中补满能量'
                : this.missionHint || (this.rewards.supports(mission) ? '完成后会自动检查，也可点击「确认领取」'
                    : '请在支持此功能的 TikTok 客户端内操作'), 18, 0, -44, mint);
            const begin = this.button(this.modal, shortcut ? '前往添加首页' : '前往侧边栏', 408, 60, 0, -102,
                () => { void this.beginMission(); }, true, 23);
            begin.show(shortcut ? '前往添加首页' : '前往侧边栏', !claimed && !this.missionBusy && this.rewards.supports(mission), true);
            const claim = this.button(this.modal, '确认领取', 408, 56, 0, -173,
                () => { void this.claimMission(); }, false, 22);
            claim.show(claimed ? '已领取' : this.missionBusy ? '正在确认…' : '确认领取', !claimed && !this.missionBusy && this.rewards.supports(mission));
            this.button(this.modal, '返回首页', 408, 55, 0, -242, () => this.home(), false, 22);
        } else if (this.screen === 'settings') {
            heading('设置');
            label(this.modal, 'Random match hint', '地图与玩法随机轮换，每局都有新变化', 19, 0, 143, mint);
            label(this.modal, 'Difficulty label', '机器人难度', 21, -153, 47, mint, true);
            for (const [index, level] of (['easy', 'normal'] as const).entries()) {
                this.button(this.modal, level === 'easy' ? '简单' : '普通', 204, 62, -109 + 218 * index, 3, () => {
                    this.difficulty = level;
                    savePreference('difficulty', level);
                    this.drawScreen();
                }, this.difficulty === level);
            }
            this.button(this.modal, this.audio.enabled ? '声音开' : '声音关', 204, 63, -109, -77, () => {
                this.audio.toggle();
                this.drawScreen();
            });
            this.button(this.modal, this.lowQuality ? '省电画质' : '标准画质', 204, 63, 109, -77, () => {
                this.lowQuality = !this.lowQuality;
                savePreference('quality', this.lowQuality ? 'low' : 'standard');
                this.drawScreen();
            });
            this.button(this.modal, '玩法说明', 422, 58, 0, -145, () => this.show('help'));
            this.button(this.modal, '返回首页', 422, 67, 0, -205, () => this.home(), true);
        } else if (this.screen === 'help') {
            heading('玩法说明');
            const lines = [
                '拖动战场空白处查看，松手回到我方。',
                '拖动左侧刻度，单独调整角度。',
                '拖动下方刻度，单独调整力度。',
                WEAPON_AD_UNIT_ID ? '空袭、燃烧、钻地：看广告获次数。' : '空袭、燃烧、钻地：等待 60 秒获 1 次。',
                '双车：任选一台先发，每车每回合一发。',
                '护盾看广告获得，每车每回合一次。',
                '极速：180 生命、两发，每回合 +45 能量。',
                '每局轮换玩法、地图与载具外观。',
                '爆炸破坏地形，高处掉落会受伤。',
            ];
            lines.forEach((line, index) => label(this.modal, 'Rule ' + (index + 1), line, 23, 0, 166 - index * 39));
            this.button(this.modal, '返回设置', 422, 67, 0, -225, () => this.show('settings'), true);
        } else if (this.screen === 'pause') {
            heading('战斗暂停');
            label(this.modal, 'Current map', this.match.rules.name + ' · ' + getMap(this.match.map).name, 20, 0, 157, mint);
            const rule = label(this.modal, 'Paused mode rule', this.match.rules.brief, 19, 0, 116, paper);
            rule.overflow = Label.Overflow.SHRINK; rule.node.getComponent(UITransform)!.setContentSize(440, 30);
            const variation = MODIFIERS[this.match.variation.modifier];
            const detail = label(this.modal, 'Paused variation', variation.brief || this.match.variation.status, 18, 0, 82, HUD_COLORS.muted);
            detail.overflow = Label.Overflow.SHRINK; detail.node.getComponent(UITransform)!.setContentSize(440, 28);
            label(this.modal, 'Opponent resources', '敌方当前车辆 · 能量 ' + this.match.botActor.energy + '% · 护盾 ' + this.match.botActor.shield, 17, 0, 46, HUD_COLORS.muted);
            this.button(this.modal, '继续对决', 396, 56, 0, -14, () => this.resume(), true);
            const soundText = () => this.audio.enabled ? '声音 · 开启' : '声音 · 关闭';
            const sound = this.button(this.modal, soundText(), 396, 52, 0, -82, () => {
                this.audio.toggle();
                sound.show(soundText());
            });
            this.button(this.modal, '随机新对局', 396, 52, 0, -150, () => this.startMatch());
            this.button(this.modal, '返回首页', 396, 52, 0, -218, () => this.home());
        } else if (this.screen === 'revive') {
            heading('再战一次');
            label(this.modal, 'Revive health', '恢复 ' + Math.ceil(this.match.playerActor.maxHp / 2) + ' / ' + this.match.playerActor.maxHp + ' 生命', 32, 0, 105, '#ffe39b', true);
            label(this.modal, 'Revive offer', '完整观看广告，半血复活一台我方载具', 22, 0, 52, paper);
            const hint = label(this.modal, 'Revive feedback', this.reviveHint || '复活后回到你的回合，每局限一次', 18, 0, -1, mint);
            hint.overflow = Label.Overflow.SHRINK;
            hint.node.getComponent(UITransform)!.setContentSize(432, 46);
            const watch = this.button(this.modal, '观看广告复活', 396, 68, 0, -80, () => { void this.watchReviveAd(); }, true, 26);
            watch.show(this.adBusy ? '广告播放中…' : '观看广告复活', !this.adBusy && this.match.canRevive, true);
            const decline = this.button(this.modal, '结束本局', 396, 58, 0, -162, () => {
                if (!this.adBusy) this.showResult();
            }, false, 23);
            decline.show('结束本局', !this.adBusy);
            label(this.modal, 'Revive ad rule', '提前关闭广告将无法复活', 17, 0, -213, mint);
        } else if (this.screen === 'briefing') {
            const match = this.match;
            heading(match.rules.name);
            label(this.modal, 'Victory objective', '本局目标', 20, 0, 100, gold, true);
            const rule = label(this.modal, 'Mode rules', match.rules.brief.split(' · ').join('\n'), 23, 0, 25, paper, true);
            rule.lineHeight = 36;
            const extra = MODIFIERS[match.variation.modifier];
            label(this.modal, 'Battle variation', extra.name, 22, 0, -75, mint, true);
            const detail = label(this.modal, 'Variation rules', extra.brief || (match.mode === 'soccer' ? '炮击大球推向敌方球门，坦克不受伤害' : match.mode === 'fortify' ? '先选两处掩体，部署完成后自动开战' : '拖动空白查看全场，松手回到我方'), 17, 0, -111, paper);
            detail.overflow = Label.Overflow.SHRINK; detail.node.getComponent(UITransform)!.setContentSize(440, 30);
            this.button(this.modal, match.mode === 'fortify' ? '开始部署' : '开始战斗', 396, 68, 0, -166, () => { this.show('battle'); this.lastHud = ''; this.refreshHud(); }, true);
        } else if (this.screen === 'result') {
            const match = this.match;
            heading(match.result === 'win' ? '胜利' : match.result === 'lose' ? '战败' : '平局');
            const seconds = Math.floor(match.elapsed);
            label(this.modal, 'Match summary', match.round + ' 轮  ·  ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + '  ·  ' + (match.variation.scoreMode ? '比分 ' + match.variation.scores.join(' : ') : '剩余 ' + match.teamHealth(0) + ' HP'), 22, 0, 75, mint);
            label(this.modal, 'Result mode', match.rules.name + ' · ' + match.variation.modifierName, 18, 0, 126, paper);
            this.button(this.modal, '再来一局', 396, 68, 0, -10, () => this.startMatch(), true);
            this.button(this.modal, '返回首页', 396, 65, 0, -102, () => this.home());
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
            this.notice('复活成功，恢复 ' + Math.ceil(match.playerActor.maxHp / 2) + ' 生命');
            this.refreshHud();
            return;
        }
        this.reviveHint = result === 'rewarded' ? '当前无法复活，请结束本局'
            : { incomplete: '需完整观看广告才能复活，可重试或结束本局',
                unconfigured: '复活广告暂未开放，请选择结束本局', unavailable: '当前环境暂不支持广告，可结束本局',
                failed: '广告暂不可用，请重试或结束本局', busy: '广告正在播放中，请稍后重试',
                'storage-error': '奖励处理失败，请重试或结束本局' }[result];
        this.drawScreen();
    }

    private async checkRewards() {
        for (const mission of ['shortcut', 'sidebar'] as const) {
            const result = await this.rewards.check(mission);
            if (result === 'claimed') this.notice('领取成功，能量大礼包 +1');
        }
    }

    private missionFeedback(result: MissionResult) {
        return { claimed: '领取成功，能量大礼包 +1', already: '这项奖励已经领取过了',
            ineligible: '请先完成引导，并从对应入口重新进入游戏', unavailable: '当前客户端暂不支持此功能',
            failed: '暂时无法确认，请稍后重试', 'storage-error': '本地保存失败，请稍后重试' }[result];
    }

    private async beginMission() {
        if (this.missionBusy) return;
        const mission = this.rewardMission;
        this.missionBusy = true;
        this.drawScreen();
        const started = await this.rewards.start(mission);
        const result = started ? await this.rewards.check(mission) : 'failed';
        this.missionBusy = false;
        this.missionHint = result === 'ineligible' ? '请从对应入口重新进入游戏，再确认领取' : this.missionFeedback(result);
        if (this.node.isValid && this.screen === 'reward' && this.rewardMission === mission) this.drawScreen();
    }

    private async claimMission() {
        if (this.missionBusy) return;
        const mission = this.rewardMission;
        this.missionBusy = true;
        this.drawScreen();
        const result = await this.rewards.check(mission);
        this.missionBusy = false;
        this.missionHint = this.missionFeedback(result);
        if (this.node.isValid && this.screen === 'reward' && this.rewardMission === mission) this.drawScreen();
    }

    private consumeEnergyPack() {
        if (!this.canAim || !this.match.canRefillEnergy || !this.rewards.consumePack()) return false;
        const amount = this.match.refillEnergy();
        const player = this.match.playerActor;
        this.battlefield.flash(player.x, player.y, 90, 0xffd56c, '+' + amount + ' 能量', true);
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
        if (granted) this.notice(WEAPONS[weapon].name + ' +' + WEAPONS[weapon].adAmmo + ' 次，点击发射使用');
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
        if (result === 'rewarded') this.notice(granted ? WEAPONS[weapon].name + ' +' + WEAPONS[weapon].adAmmo + ' 次，点击发射使用' : '当前无法领取弹药');
        else this.notice({ incomplete: '完整观看广告后才能获得弹药次数', unconfigured: '弹药广告暂未开放',
            unavailable: '当前环境暂不支持广告', failed: '暂无可用广告，请稍后重试', busy: '广告正在播放中',
            'storage-error': '奖励处理失败，请稍后重试' }[result]);
        this.lastHud = '';
        this.refreshHud();
    }

    private async watchShieldAd() {
        if (!this.canAim || this.aimScales.dragging || !this.match.canClaimAdShield) return;
        if (!SHIELD_AD_UNIT_ID) { this.notice('护盾广告暂未开放，请稍后再来'); return; }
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
        if (result === 'rewarded') this.notice(granted ? '已获得 ' + ENERGY.shieldHP + ' 点护盾，不消耗能量' : '当前无法领取护盾');
        else this.notice({ incomplete: '完整观看广告后才能获得护盾', unconfigured: '护盾广告暂未开放',
            unavailable: '当前环境暂不支持广告', failed: '暂无可用广告，请稍后重试', busy: '广告正在播放中',
            'storage-error': '奖励处理失败，请稍后重试' }[result]);
        this.lastHud = '';
        this.refreshHud();
    }

    private async useEnergyPack() {
        if (!this.canAim || this.aimScales.dragging || !this.match.canRefillEnergy) return;
        if (this.rewards.packs > 0) {
            if (!this.consumeEnergyPack()) this.notice('本地保存失败，礼包未消耗');
            return;
        }
        if (!REWARDED_AD_UNIT_ID) { this.notice('广告暂未开放，请稍后再来'); return; }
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
            this.notice(used ? '能量已补满，继续对决！' : '能量大礼包已入库');
        } else this.notice({ incomplete: '完整观看广告后才能领取礼包', unconfigured: '广告暂未开放，请稍后再来',
            unavailable: '当前环境暂不支持广告', failed: '暂无可用广告，请稍后重试', busy: '广告正在播放中',
            'storage-error': '奖励保存失败，请稍后重试' }[result]);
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
