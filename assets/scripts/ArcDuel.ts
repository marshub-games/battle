import { _decorator, Color, Component, EventTouch, game, Game, Graphics, input, Input, KeyCode, Label, Node, resources, ResolutionPolicy, Sprite, SpriteFrame, sys, Texture2D, UITransform, view } from 'cc';
import { MatchState } from './core/MatchState';
import { Simulation } from './core/Simulation';
import type { Difficulty, EnergyAction, Shot } from './core/types';
import { ENERGY, JUMP, MAX_HP } from './config/balance';
import { getMap, MAPS, type MapId } from './config/maps';
import { AEGIS_SHIELD, isSelfDeploy, PULSE_DRAIN, WEAPONS, WEAPON_IDS, type WeaponId } from './config/weapons';
import { AimScales } from './ui/AimScales';
import { Battlefield } from './ui/Battlefield';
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
const WEAPONS_PER_PAGE = 5;
const WEAPON_PAGE_COUNT = Math.ceil(WEAPON_IDS.length / WEAPONS_PER_PAGE);

type Screen = 'home' | 'settings' | 'help' | 'battle' | 'pause' | 'result';

@ccclass('ArcDuel')
export class ArcDuel extends Component {
    private match!: MatchState;
    private readonly simulation = new Simulation();
    private screen: Screen = 'home';
    private map: MapId = 'valley';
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
    private topHud!: Node;
    private bottomHud!: Node;
    private aimScales!: AimScales;
    private overlay!: Node;
    private modal!: Node;
    private homeArt: Node | null = null;
    private homeFrame: SpriteFrame | null = null;
    private barGraphics!: Graphics;
    private readonly hpLabels: Label[] = [];
    private round!: Label;
    private status!: Label;
    private weaponDetail!: Label;
    private weaponPageIndicator!: Label;
    private weaponPage = 0;
    private weaponSwipe: { id: number; x: number; y: number; moved: boolean } | null = null;
    private direction!: Control;
    private fire!: Control;
    private weapons = new Map<WeaponId, Control>();
    private actions = new Map<EnergyAction, Control>();
    private lastHud = '';
    private initialized = false;

    onLoad() {
        view.setDesignResolutionSize(540, 960, ResolutionPolicy.FIXED_WIDTH);
        this.map = MAPS.find(map => map.id === readPreference('map', 'valley'))?.id ?? 'valley';
        this.difficulty = readPreference('difficulty', 'normal') === 'easy' ? 'easy' : 'normal';
        this.lowQuality = readPreference('quality', 'standard') === 'low';
        this.audio = new BattleAudio(this.node);
        this.battle = uiNode(this.node, 'Battle');
        this.battlefield = new Battlefield(this.battle);
        this.topHud = uiNode(this.battle, 'Top HUD');
        this.aimScales = new AimScales(this.battle, () => this.canAim ? this.aim : null, (axis, value) => {
            this.aim[axis] = value;
            this.updateAimScales();
        });
        this.bottomHud = uiNode(this.battle, 'Bottom HUD');
        this.overlay = uiNode(this.node, 'Overlay');
        this.createHud();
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
    }

    onDestroy() {
        game.off(Game.EVENT_HIDE, this.onHide, this);
        game.off(Game.EVENT_SHOW, this.onShow, this);
        view.off('canvas-resize', this.resize, this);
        input.off(Input.EventType.KEY_DOWN, this.onKey, this);
        this.battlefield?.destroy();
        this.homeFrame?.destroy();
    }

    update(dt: number) {
        if (!this.initialized) return;
        this.audio.step(dt, this.screen === 'battle' && this.match.actors.some(actor => actor.motion?.kind === 'walk'));
        if (this.screen !== 'battle') return;
        if (!this.battlefield.isOpening) {
            this.match.think(this.lowQuality ? 3 : 4);
            this.simulation.advance(this.match, dt * 1000);
        }
        for (const event of this.match.drainEvents()) {
            switch (event.type) {
                case 'explosion': this.battlefield.burst(event.explosion); this.audio.play('explosion', WEAPONS[event.explosion.weapon].sound); break;
                case 'fire':
                    this.battlefield.fire();
                    if (!isSelfDeploy(event.shot.weapon)) this.audio.play('fire', WEAPONS[event.shot.weapon].sound);
                    break;
                case 'shield-deploy': this.battlefield.flash(event.x, event.y, 80, 0x70e8ff, '+' + AEGIS_SHIELD + ' 护盾', true); this.audio.play('shield'); break;
                case 'pulse-hit': this.battlefield.flash(event.x, event.y, 92, 0xbb8bff, '下回合 −' + PULSE_DRAIN + ' 能量'); this.audio.play('shield-hit'); break;
                case 'repair': this.battlefield.flash(event.x, event.y, 72, 0x83f5a6, '+' + event.amount + ' 生命', true); this.audio.play('energy'); break;
                case 'blink': this.battlefield.flash(event.x, event.y, 80, 0x72e3ec, '相位传送', true); this.audio.play('drill'); break;
                case 'blink-failed': this.battlefield.flash(event.x, event.y, 60, 0x72e3ec, '没有安全落点', true); break;
                case 'corrode': this.battlefield.flash(event.x, event.y, 82, 0xc4f36b, '−' + event.amount + ' 护盾'); this.audio.play('shield-hit'); break;
                case 'ricochet-bounce': this.audio.play('bounce'); break;
                case 'starfall-split': this.battlefield.flash(event.x, event.y, 66, 0xffd56c); this.audio.play('bounce'); break;
                case 'damage':
                    this.battlefield.damage(event.damage.x, event.damage.y, event.damage.amount);
                    if (event.damage.cause !== 'fall') this.audio.play('hit');
                    break;
                case 'action': this.audio.play(event.action === 'left' || event.action === 'right' ? 'move' : event.action); break;
                case 'over':
                    this.recordResult();
                    this.audio.setMode('result');
                    this.audio.play(this.match.result ?? 'draw');
                    this.show('result');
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
    }

    private get canAim() {
        return this.screen === 'battle' && !this.battlefield.isOpening && this.match.phase === 'aim' && this.match.ready;
    }
    private get aim() { return this.jumping ? this.jumpShot : this.shot; }

    private startMatch() {
        const now = Date.now() >>> 0;
        const seed = this.match?.seed === now ? (now + 1) >>> 0 : now;
        this.match = new MatchState(this.map, this.difficulty, seed);
        this.shot = { ...INITIAL_SHOT };
        this.setWeaponPage(0);
        this.jumpShot = { ...INITIAL_JUMP };
        this.jumping = false;
        this.simulation.reset();
        this.frameTime = 0;
        this.lastHud = '';
        this.battlefield.lowQuality = this.lowQuality;
        this.battlefield.reset(this.match);
        this.battlefield.render(0, this.aim, this.shot, false, false);
        this.audio.setMode('battle');
        this.audio.setPaused(false);
        this.show('battle');
        this.refreshHud();
    }

    private show(screen: Screen) {
        this.aimScales.cancel();
        this.cancelWeaponSwipe();
        this.screen = screen;
        this.updateAimScales();
        this.battle.active = screen === 'battle' || screen === 'pause' || screen === 'result';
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
        if (this.screen !== 'battle') return;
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
        this.aimScales.cancel();
        this.pause();
        this.audio.setPaused(true);
    };

    private readonly onShow = () => {
        this.hidden = false;
        this.resize();
        if (this.screen !== 'pause') this.audio.setPaused(false);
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
        } else {
            this.match.fire(this.shot);
        }
        this.refreshHud();
    }

    private createHud() {
        this.barGraphics = uiNode(this.topHud, 'Health and energy').addComponent(Graphics);
        label(this.topHud, 'Player', '玩家', 19, -196, -21, '#a3eaff', true);
        label(this.topHud, 'Robot', '机器人', 19, 126, -21, '#ffd0bd', true);
        this.hpLabels.push(
            label(this.topHud, 'Player HP', '', 18, -115, -21, paper, true),
            label(this.topHud, 'Robot HP', '', 18, 209, -21, paper, true),
        );
        this.round = label(this.topHud, 'Round', '第 01 轮', 19, 0, -34, ink, true);
        this.status = label(this.topHud, 'Turn', '', 22, 0, -105, ink, true);
        this.button(this.topHud, '暂停', 106, 50, -203, -105, () => this.pause(), false, 20);

        const panel = uiNode(this.bottomHud, 'Control background').addComponent(Graphics);
        paint(panel, '#112444', -270, -150, 540, 389, 28);
        paint(panel, '#5276a9', -267, -141, 534, 376, 24);
        paint(panel, '#203d65', -265, -145, 530, 376, 23);
        paint(panel, '#152c4c', -252, 85, 504, 90, 20);
        paint(panel, '#45658e', -245, 165, 490, 2, 1);
        this.weaponDetail = label(this.bottomHud, 'Selected ammunition', '', 18, 0, 215, mint, true);
        this.weaponPageIndicator = label(this.bottomHud, 'Weapon page', '', 14, 0, 186, paper, true);
        const weaponStrip = uiNode(this.bottomHud, 'Weapon strip', 504, 90, 0, 130);
        this.bindWeaponSwipe(weaponStrip);
        for (const [index, weapon] of WEAPON_IDS.entries()) {
            const button = this.button(weaponStrip, WEAPONS[weapon].short, 92, 70, -200 + (index % WEAPONS_PER_PAGE) * 100, 0, () => {
                if (!this.canAim || this.aimScales.dragging ) return;
                this.shot.weapon = weapon;
                this.jumping = false;
                this.updateAimScales();
                this.audio.play('select');
                this.refreshHud();
            }, false, 20);
            button.weaponIcon(weapon);
            this.weapons.set(weapon, button);
        }
        this.setWeaponPage(0);
        this.direction = this.button(this.bottomHud, '朝右', 93, 65, -198, 46, () => {
            if (!this.canAim || this.aimScales.dragging) return;
            this.aim.direction = this.aim.direction === 1 ? -1 : 1;
            this.refreshHud();
        }, false, 21);
        const actions = [
            ['left', '← 10', 85, -100],
            ['right', '10 →', 85, -2],
            ['shield', '盾 40', 85, 96],
            ['jump', '跳 15', 85, 194],
        ] as const;
        for (const [action, value, width, x] of actions) {
            this.actions.set(action, this.button(this.bottomHud, value, width, 65, x, 46, () => {
                if (!this.canAim || this.aimScales.dragging) return;
                if (action === 'jump') {
                    if (this.jumping || this.match.canUse('jump')) this.jumping = !this.jumping;
                } else this.match.useEnergy(action, this.aim.direction);
                this.refreshHud();
            }, false, 20));
        }
        this.fire = this.button(this.bottomHud, '发射', 422, 70, 0, -32, () => this.confirm(), true, 31);
    }

    private setWeaponPage(page: number) {
        this.weaponPage = Math.max(0, Math.min(WEAPON_PAGE_COUNT - 1, page));
        this.weaponPageIndicator.string = '‹  左右滑动  ' + (this.weaponPage + 1) + ' / ' + WEAPON_PAGE_COUNT + '  ›';
        for (const [index, weapon] of WEAPON_IDS.entries()) {
            this.weapons.get(weapon)!.node.active = Math.floor(index / WEAPONS_PER_PAGE) === this.weaponPage;
        }
    }

    private cancelWeaponSwipe() {
        this.weaponSwipe = null;
        for (const button of this.weapons.values()) button.cancelPress();
    }

    private bindWeaponSwipe(strip: Node) {
        const start = (event: EventTouch) => {
            if (this.screen !== 'battle' || this.aimScales.dragging || this.weaponSwipe) return;
            const id = event.getID();
            if (id === null) return;
            const point = event.getUILocation();
            this.weaponSwipe = { id, x: point.x, y: point.y, moved: false };
        };
        const move = (event: EventTouch) => {
            const swipe = this.weaponSwipe;
            if (!swipe || swipe.id !== event.getID() || swipe.moved) return;
            const point = event.getUILocation();
            if (Math.hypot(point.x - swipe.x, point.y - swipe.y) < 14) return;
            swipe.moved = true;
            for (const button of this.weapons.values()) button.cancelPress();
        };
        const end = (event: EventTouch) => {
            const swipe = this.weaponSwipe;
            if (!swipe || swipe.id !== event.getID()) return;
            const point = event.getUILocation();
            const dx = point.x - swipe.x, dy = point.y - swipe.y;
            if (swipe.moved || Math.hypot(dx, dy) >= 14) {
                this.cancelWeaponSwipe();
                if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy)) {
                    this.setWeaponPage(this.weaponPage + (dx < 0 ? 1 : -1));
                }
            } else this.weaponSwipe = null;
        };
        for (const capture of [true, false]) {
            strip.on(Node.EventType.TOUCH_START, start, this, capture);
            strip.on(Node.EventType.TOUCH_MOVE, move, this, capture);
            strip.on(Node.EventType.TOUCH_END, end, this, capture);
            strip.on(Node.EventType.TOUCH_CANCEL, (event: EventTouch) => {
                if (this.weaponSwipe?.id !== event.getID()) return;
                if (event.touch) end(event);
                else this.cancelWeaponSwipe();
            }, this, capture);
        }
    }

    private updateAimScales() {
        this.aimScales.update(this.aim, this.canAim && (this.jumping || !isSelfDeploy(this.shot.weapon)), this.jumping);
    }

    private refreshHud() {
        this.updateAimScales();
        const match = this.match;
        const player = match.actors[0];
        const ready = this.canAim && !this.aimScales.dragging;
        const signature = [this.battlefield.isOpening, match.phase, match.aiStage, match.round, match.active, this.aimScales.dragging, ready, this.jumping, this.shot.weapon, this.aim.direction,
            ...match.actors.map(actor => [actor.hp, actor.energy, actor.shield, actor.grounded, actor.motion?.kind, actor.moved, actor.jumped, actor.shieldBought].join(','))].join(':');
        if (signature === this.lastHud) return;
        this.lastHud = signature;
        this.round.string = '第 ' + String(match.round).padStart(2, '0') + ' 轮';
        const motion = match.actors[match.active].motion;
        this.status.string = this.battlefield.isOpening ? '查看战场'
            : motion ? (match.active ? '机器人' : '') + (motion.kind === 'jump' ? '跳跃中' : '移动中')
            : match.phase === 'aim' ? this.jumping ? '跳跃瞄准' : '你的回合'
            : match.phase === 'ai' ? { idle: '机器人回合', observe: '机器人观察', position: '机器人选位', adjust: '机器人瞄准', hold: '机器人瞄准' }[match.aiStage]
            : match.phase === 'flight' ? '炮弹飞行' : match.phase === 'resolve' ? '爆炸结算' : '对局结束';
        const g = this.barGraphics;
        g.clear();
        paint(g, '#234d77', -63, -59, 126, 46, 19);
        paint(g, '#fff3d5', -63, -54, 126, 44, 19);
        paint(g, '#234d77', -101, -128, 202, 46, 18);
        paint(g, match.active === 0 ? '#effbff' : '#fff1e6', -101, -123, 202, 42, 18);
        for (const actor of match.actors) {
            const x = actor.id === 0 ? -256 : 74;
            const friendly = actor.id === 0;
            paint(g, '#132744', x, -77, 182, 76, 18);
            paint(g, friendly ? '#53ccef' : '#ff997e', x, -73, 182, 74, 18);
            paint(g, '#203d65', x + 2, -71, 178, 70, 16);
            paint(g, '#101e38', x + 12, -50, 158, 13, 6);
            const hpWidth = 158 * actor.hp / MAX_HP;
            paint(g, friendly ? '#37c9ed' : '#ff795f', x + 12, -50, hpWidth, 13, 6);
            paint(g, friendly ? '#a6f1ff' : '#ffc2ad', x + 13, -42, hpWidth - 2, 3, 2);
            paint(g, '#101e38', x + 12, -63, 158, 6, 3);
            paint(g, gold, x + 12, -63, 158 * actor.energy / ENERGY.max, 6, 3);
            this.hpLabels[actor.id].string = String(actor.hp);
        }
        const selected = WEAPONS[this.shot.weapon];
        this.weaponDetail.string = this.jumping ? '拖动刻度瞄准，点击确认跳跃'
            : selected.name + ' · ' + selected.description;
        for (const weapon of WEAPON_IDS) {
            const info = WEAPONS[weapon];
            const count = player.ammo[weapon];
            const button = this.weapons.get(weapon)!;
            button.show(info.short + (info.energy ? ' ' + info.energy : ' ∞'), ready, weapon === this.shot.weapon && !this.jumping);
            button.weaponStock(count, player.energy >= info.energy);
        }
        this.direction.show(this.aim.direction === 1 ? '朝右 ›' : '‹ 朝左', ready && (this.jumping || !isSelfDeploy(this.shot.weapon)));
        this.actions.get('left')!.show('← 10', ready && match.canUse('left'));
        this.actions.get('right')!.show('10 →', ready && match.canUse('right'));
        this.actions.get('shield')!.show('盾 40', ready && match.canUse('shield'), player.shield > 0);
        this.actions.get('jump')!.show('跳 15', ready && (this.jumping || match.canUse('jump')), this.jumping);
        const shortfall = selected.energy - player.energy;
        const fireText = player.ammo[this.shot.weapon] === 0 ? '弹药已用完'
            : shortfall > 0 ? '还缺 ' + shortfall + ' 能量'
            : this.shot.weapon === 'aegis' ? player.shield >= AEGIS_SHIELD ? '护盾已满' : '部署护盾'
            : this.shot.weapon === 'repair' ? player.hp >= MAX_HP ? '生命已满' : '维修 · 35 能量'
            : selected.energy ? '发射 · ' + selected.energy + ' 能量' : '发射';
        this.fire.show(this.jumping ? '确认跳跃' : fireText,
            ready && (this.jumping ? match.canUse('jump') : match.canFire(this.shot.weapon)), true);
    }

    private readonly resize = () => {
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
        this.cancelWeaponSwipe();
        const topOfField = this.top - 143;
        const bottomOfField = this.bottom + 312;
        this.aimScales.layout(this.width, bottomOfField, topOfField);
        this.topHud.setPosition(0, this.top);
        this.bottomHud.setPosition(0, this.bottom + 76);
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
            const menu = this.bottom + 137;
            paint(foreground, '#203d65', -270, -this.height / 2 - 3, 540, menu + this.height / 2 + 91, 25);
            this.button(this.modal, '开始游戏', 446, 84, 0, menu + 20, () => this.startMatch(), true, 32);
            this.button(this.modal, '设置', 446, 72, 0, menu - 82, () => this.show('settings'), false, 25);
            return;
        }
        paint(g, this.battle.active ? '#10213ac9' : '#203d65', -this.width / 2, -this.height / 2, this.width, this.height);
        const panelHeight = this.screen === 'settings' ? 730 : this.screen === 'help' ? 600 : this.screen === 'pause' ? 560 : 424;
        paint(g, '#101e3d', -246, -panelHeight / 2 - 8, 492, panelHeight + 8, 29);
        paint(g, '#8bc5f5', -246, -panelHeight / 2, 492, panelHeight, 27);
        paint(g, '#26466f', -243, 3 - panelHeight / 2, 486, panelHeight - 6, 24);
        const heading = (value: string) => label(this.modal, 'Heading', value, 42, 0, panelHeight / 2 - 68, paper, true);
        if (this.screen === 'settings') {
            heading('设置');
            label(this.modal, 'Map label', '地图', 23, -174, 244, mint, true);
            for (const [index, map] of MAPS.entries()) {
                this.button(this.modal, map.name, 137, 56, -145 + index % 3 * 145, 194 - Math.floor(index / 3) * 67, () => {
                    this.map = map.id;
                    savePreference('map', map.id);
                    this.drawScreen();
                }, this.map === map.id, 21);
            }
            label(this.modal, 'Map description', getMap(this.map).subtitle, 18, 0, 83, mint);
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
            this.button(this.modal, '玩法说明', 422, 65, 0, -164, () => this.show('help'));
            this.button(this.modal, '返回首页', 422, 67, 0, -260, () => this.home(), true);
        } else if (this.screen === 'help') {
            heading('玩法说明');
            const lines = [
                '拖动左侧刻度，单独调整角度。',
                '拖动下方刻度，单独调整力度。',
                '普通弹免费，特殊弹消耗能量。',
                '命中 +15 能量，每次换回合 +30。',
                '护盾弹原地部署，也会结束回合。',
                '跳跃需先瞄准，再点「确认跳跃」。',
                '爆炸破坏地形，高处掉落会受伤。',
            ];
            lines.forEach((line, index) => label(this.modal, 'Rule ' + (index + 1), line, 23, 0, 158 - index * 48));
            this.button(this.modal, '返回设置', 422, 67, 0, -225, () => this.show('settings'), true);
        } else if (this.screen === 'pause') {
            heading('战斗暂停');
            label(this.modal, 'Current map', getMap(this.match.map).name, 22, 0, 157, mint);
            this.button(this.modal, '继续对决', 396, 65, 0, 85, () => this.resume(), true);
            const soundText = () => this.audio.enabled ? '声音 · 开启' : '声音 · 关闭';
            const sound = this.button(this.modal, soundText(), 396, 58, 0, 9, () => {
                this.audio.toggle();
                sound.show(soundText());
            });
            this.button(this.modal, '重生成地图', 396, 58, 0, -66, () => this.startMatch());
            label(this.modal, 'Regenerate hint', '保留地图主题，生成新布局并重新开局', 19, 0, -117, mint);
            this.button(this.modal, '返回首页', 396, 58, 0, -180, () => this.home());
        } else if (this.screen === 'result') {
            const match = this.match;
            heading(match.result === 'win' ? '胜利' : match.result === 'lose' ? '战败' : '平局');
            const seconds = Math.floor(match.elapsed);
            label(this.modal, 'Match summary', match.round + ' 轮  ·  ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + '  ·  剩余 ' + match.actors[0].hp + ' HP', 24, 0, 75, mint);
            this.button(this.modal, '再来一局', 396, 68, 0, -10, () => this.startMatch(), true);
            this.button(this.modal, '返回首页', 396, 65, 0, -102, () => this.home());
        }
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
            const playerShots = match.shots.filter(shot => shot.actor === 0);
            past.push({ map: match.map, seed: match.seed, difficulty: match.difficulty, result: match.result,
                seconds: Math.round(match.elapsed), rounds: match.round, shots: match.shots.length, hits: match.hits,
                playerShots: playerShots.length,
                weaponUse: Object.fromEntries(WEAPON_IDS.map(weapon => [weapon, playerShots.filter(shot => shot.shot.weapon === weapon).length])) });
            savePreference('stats', JSON.stringify(past.slice(-50)));
        } catch { /* Statistics are optional. */ }
    }
}
