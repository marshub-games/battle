import { Color, Graphics, Label, Node, UITransform } from 'cc';
import { ENERGY, MAX_HP, clamp } from '../config/balance';
import type { MatchState } from '../core/MatchState';
import { HUD_COLORS as C, HUD_LAYOUT as L } from './BattleHudTheme';
import { label, paint, uiNode } from './Widgets';

export function battleHudHeight(match?: MatchState) {
    return match && (match.actors.filter(a => a.id % 2 === 0).length > 1 || match.mode === 'fortify') ? L.extendedHeight : L.height;
}

interface SideDisplay {
    x: number; name: Label; health: Label; maximum: Label; detail: Label; graphics: Graphics;
    hp: number; maxHp: number; trail: number; from: number; elapsed: number; scoring: boolean;
}

/** A single scoreboard surface. Only changing combat information is persistent. */
export class BattleStatusHud {
    private readonly cards: SideDisplay[] = [];
    private readonly frame: Graphics;
    private readonly mode: Label;
    private readonly round: Label;
    private readonly status: Label;
    private readonly energy: Label;
    private readonly shield: Label;
    private match: MatchState | null = null;
    private frameKey = '';
    private readonly reducedMotion = typeof window !== 'undefined'
        && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    constructor(parent: Node) {
        this.frame = uiNode(parent, 'Battle header surface').addComponent(Graphics);
        this.mode = this.text(parent, 'Battle mode', '', 20, -232, -22, 260, C.text);
        this.round = this.text(parent, 'Round number', '', 16, 65, -22, 108, C.muted, Label.HorizontalAlign.RIGHT);
        this.text(parent, 'Versus caption', 'VS', 14, -18, -81, 36, C.quiet, Label.HorizontalAlign.CENTER);
        for (const team of [0, 1]) {
            const x = team === 0 ? -232 : 32;
            const node = uiNode(parent, team === 0 ? 'Player score' : 'Opponent score');
            const graphics = uiNode(node, 'Health rail').addComponent(Graphics);
            const name = this.text(node, 'Team name', team ? 'Enemy' : 'Ally', 17, x, -54, 112, team ? C.enemy : C.player);
            const detail = this.text(node, 'Side detail', '', 15, x + 112, -54, 88, C.muted, Label.HorizontalAlign.RIGHT);
            const health = this.text(node, 'Health value', '', 32, x, -80, 100, C.text);
            health.fontFamily = 'DIN Alternate, Bahnschrift, sans-serif';
            const maximum = this.text(node, 'Maximum health', '', 16, x + 108, -83, 92, C.muted, Label.HorizontalAlign.RIGHT);
            this.cards.push({ x, name, detail, health, maximum, graphics, hp: MAX_HP, maxHp: MAX_HP,
                trail: MAX_HP, from: MAX_HP, elapsed: 1, scoring: false });
        }
        this.status = this.text(parent, 'Turn status', '', 18, -220, -124, 240, C.player);
        this.energy = this.text(parent, 'Energy value', '', 17, 24, -124, 114, C.gold, Label.HorizontalAlign.RIGHT);
        this.shield = this.text(parent, 'Shield value', '', 17, 146, -124, 86, C.shield, Label.HorizontalAlign.RIGHT);
    }

    update(match: MatchState, status: string, _guidance: string, opening: boolean, immediate: boolean) {
        const fresh = this.match !== match;
        this.match = match;
        this.mode.string = match.rules?.name ?? 'Classic Duel';
        this.round.string = `${match.round} / ${match.rules?.rounds ?? 30}`;
        const active = opening || match.phase === 'over' || match.phase === 'build' ? -1 : match.active;
        const accent = active === 1 ? C.enemy : C.player;
        this.status.string = status;
        this.status.color = new Color(active === -1 ? C.muted : accent);
        const player = match.playerActor ?? match.actors[0];
        this.energy.string = 'Energy ' + Math.round(clamp(player.energy, 0, ENERGY.max)) + '%';
        this.shield.string = player.shield > 0 ? 'Shield ' + player.shield : '';
        this.shield.node.active = player.shield > 0;
        // One frame draw per change of match/phase, never per animation frame.
        const frameKey = [battleHudHeight(match), active].join(':');
        if (fresh || frameKey !== this.frameKey) {
            this.frameKey = frameKey;
            this.drawFrame(battleHudHeight(match), active);
        }
        for (const team of [0, 1] as const) {
            const members = match.actors.filter(a => a.id % 2 === team), card = this.cards[team];
            const core = match.mode === 'fortress' ? match.variation.core(team) : undefined;
            card.scoring = !!match.variation?.scoreMode;
            card.maxHp = core?.maxHp ?? members.reduce((n, a) => n + (a.maxHp ?? MAX_HP), 0);
            const raw = card.scoring ? match.variation.scores[team] : core?.hp ?? members.reduce((n, a) => n + clamp(a.hp, 0, a.maxHp ?? MAX_HP), 0);
            const hp = Math.max(0, raw);
            if (card.scoring) card.maxHp = match.mode === 'soccer' ? 3 : Math.max(10, ...match.variation.scores);
            card.name.string = (team ? 'Enemy' : 'Ally') + (core ? ' Core' : card.scoring ? ' Score' : '');
            card.detail.string = core ? 'Tank ' + members.reduce((n, a) => n + a.hp, 0)
                : !card.scoring && hp === 0 ? 'Destroyed' : !card.scoring && hp <= card.maxHp * .25 ? 'Critical'
                : members.length > 1 ? members.filter(a => a.hp > 0).length + '/' + members.length + ' alive' : '';
            if (match.mode === 'boss' && team === 1) card.detail.string = match.variation.weak ? 'Exposed' : 'Armored';
            if (match.mode === 'fortress' && match.variation.modifier === 'weakpoints' && match.variation.weak) card.detail.string = 'Exposed';
            if (match.mode === 'beacons') card.detail.string = match.variation.objects.filter(o => o.kind === 'beacon' && o.team === team).length + '/3 held';
            if (match.mode === 'targets' || match.mode === 'score') card.detail.string = 'Shots ' + match.variation.shots[team] + '/' + match.rules.rounds;
            if (team === 1 && match.variation?.modifier === 'collapse' && match.round <= 5 && !card.detail.string) {
                card.detail.string = match.round < 3 ? 'Fall: R3' : 'Fall: R5';
            }
            card.detail.color = new Color(!card.scoring && hp <= card.maxHp * .25 ? C.danger : C.muted);
            card.maximum.string = card.scoring ? match.mode === 'soccer' ? '/ 3 goals' : 'pts' : '/ ' + card.maxHp;
            card.health.string = String(raw);
            card.health.color = new Color(!card.scoring && hp > 0 && hp <= card.maxHp * .25 ? C.danger : C.text);
            if (fresh || immediate || this.reducedMotion || hp > card.hp || card.scoring) {
                card.trail = hp; card.elapsed = 1;
            } else if (hp !== card.hp) { card.from = card.trail; card.elapsed = 0; }
            card.hp = hp;
            this.drawRail(card, team);
        }
    }

    step(dt: number) {
        for (const [team, card] of this.cards.entries()) {
            if (card.trail <= card.hp) continue;
            card.elapsed += Math.max(0, Math.min(dt, .05));
            const t = clamp((card.elapsed - .06) / .24, 0, 1);
            card.trail = card.hp + (card.from - card.hp) * (1 - t) ** 2;
            this.drawRail(card, team);
        }
    }

    private drawFrame(height: number, active: number) {
        const g = this.frame;
        g.clear();
        paint(g, C.inset, -252, -height - 3, 504, height, 18);
        paint(g, C.surface, -252, -height, 504, height, 18);
        paint(g, C.edge, -232, -40, 404, 1);
        if (height > L.height) paint(g, C.edge, -232, -144, 464, 1);
        // Small directional marker and label identify the acting side without bright card outlines.
        g.fillColor = new Color(active === 1 ? C.enemy : active === 0 ? C.player : C.muted);
        g.moveTo(-234, -119); g.lineTo(-228, -124); g.lineTo(-234, -129); g.close(); g.fill();
    }

    private drawRail(card: SideDisplay, team: number) {
        const g = card.graphics, x = card.x;
        g.clear();
        // Scores are numbers, not simulated health; there is no misleading HP bar.
        if (card.scoring) {
            paint(g, C.edge, x, -103, 200, 1);
            return;
        }
        paint(g, C.inset, x, -106, 200, 7, 3);
        const width = 200 * clamp(card.hp / card.maxHp, 0, 1), trail = 200 * clamp(card.trail / card.maxHp, 0, 1);
        if (trail > width) paint(g, C.trail, x, -106, trail, 7, Math.min(3, trail / 2));
        if (width) paint(g, card.hp <= card.maxHp * .25 ? C.danger : team === 0 ? C.player : C.enemy, x, -106, width, 7, Math.min(3, width / 2));
    }

    private text(parent: Node, name: string, value: string, size: number, x: number, y: number,
        width: number, color: string, align = Label.HorizontalAlign.LEFT) {
        const text = label(parent, name, value, size, x + width / 2, y, color, true);
        text.lineHeight = size + 4; text.horizontalAlign = align; text.verticalAlign = Label.VerticalAlign.CENTER;
        text.overflow = Label.Overflow.SHRINK;
        text.node.getComponent(UITransform)!.setContentSize(width, size + 8);
        return text;
    }
}
