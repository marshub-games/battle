import { MAPS, type MapId } from './maps';
import { SeededRandom } from '../core/SeededRandom';

export const MODES = {
    duel: { name: '经典对决', brief: '消灭敌车获胜 · 每回合 1 发', tanks: 1, shots: 1, hp: 300, energy: 30, rounds: 30 },
    squad: { name: '双车团战', brief: '双方各 2 台 · 自选先手车 · 每车 1 发', tanks: 2, shots: 2, hp: 300, energy: 30, rounds: 30 },
    blitz: { name: '极速突击', brief: '双方各 1 台 · 180 生命 · 每回合 2 发', tanks: 1, shots: 2, hp: 180, energy: 45, rounds: 15 },
    arsenal: { name: '随机军火战', brief: '每轮双方同款随机弹药 · 消灭敌车', tanks: 1, shots: 1, hp: 240, energy: 40, rounds: 20 },
    commander: { name: '指挥车保卫战', brief: '击毁皇冠指挥车获胜 · 每车每回合 1 发', tanks: 2, shots: 2, hp: 240, energy: 30, rounds: 20 },
    score: { name: '火力积分赛', brief: '各射 8 发比伤害 · 自伤扣分 · 不淘汰', tanks: 1, shots: 1, hp: 300, energy: 40, rounds: 8 },
    boss: { name: '巨兽围攻战', brief: '双车围攻巨兽 · 偶数轮弱点暴露', tanks: 2, shots: 2, hp: 240, energy: 35, rounds: 20 },
    fortress: { name: '要塞核心战', brief: '摧毁敌方核心或消灭敌车获胜', tanks: 1, shots: 1, hp: 240, energy: 35, rounds: 24 },
    specialists: { name: '兵种协同战', brief: '每车每回合 1 发 · 协同消灭敌队', tanks: 2, shots: 2, hp: 240, energy: 40, rounds: 20 },
    targets: { name: '靶场争夺赛', brief: '各射 6 发 · 打靶得 1 / 2 / 3 分', tanks: 1, shots: 1, hp: 300, energy: 40, rounds: 6 },
    rebound: { name: '弹射大师赛', brief: '经过反弹板伤害 +30% · 消灭敌车', tanks: 1, shots: 1, hp: 240, energy: 35, rounds: 20 },
    salvage: { name: '战利品争夺战', brief: '击毁敌车夺取最多 2 发弹药 · 歼灭敌队', tanks: 2, shots: 2, hp: 220, energy: 35, rounds: 20 },
    fortify: { name: '战前筑垒战', brief: '先选 2 处掩体 · 再消灭敌车', tanks: 1, shots: 1, hp: 240, energy: 35, rounds: 20 },
    soccer: { name: '炮弹足球', brief: '炮击推球入对方球门 · 先入 3 球获胜', tanks: 1, shots: 1, hp: 300, energy: 35, rounds: 16 },
    beacons: { name: '信标争夺战', brief: '命中占点 · 每轮据点计分 · 6 轮决胜', tanks: 1, shots: 1, hp: 300, energy: 35, rounds: 6 },
} as const;
export type ModeId = keyof typeof MODES;
export const MODE_IDS = Object.keys(MODES) as ModeId[];

export const MODIFIERS = {
    none: { name: '标准战场', brief: '' },
    supplies: { name: '补给争夺', brief: '击中补给：能量 +15、常规弹药 +1' },
    hazards: { name: '爆破机关', brief: '油桶与悬石可触发连锁爆破' },
    layered: { name: '分层阵地', brief: '高低阵地改变射击角度' },
    weakpoints: { name: '弱点窗口', brief: '偶数轮弱点伤害 +50%' },
    collapse: { name: '地形演变', brief: '第 3 / 5 轮中央平台局部坍塌' },
} as const;
export type ModifierId = keyof typeof MODIFIERS;
export function compatibleMaps(mode: ModeId): MapId[] {
    if (mode === 'fortress' || mode === 'fortify') return ['forts', 'mesa'];
    if (mode === 'rebound') return ['grove', 'mesa'];
    if (mode === 'soccer' || mode === 'targets') return ['dunes', 'valley'];
    return MAPS.map(map => map.id);
}
export function compatibleModifiers(mode: ModeId): ModifierId[] {
    if (['soccer', 'targets', 'beacons', 'fortify'].includes(mode)) return ['none'];
    if (mode === 'boss' || mode === 'fortress') return ['none', 'weakpoints', 'supplies', 'hazards'];
    if (mode === 'score') return ['none', 'supplies'];
    return ['none', 'supplies', 'hazards', 'layered', 'collapse'];
}
/** Persist the remaining bag, so closing the app cannot reset rotation. */
export function nextBattle(seed: number, previousMode?: string, previousMap?: string, remaining?: readonly string[]) {
    const random = new SeededRandom(seed ^ 0x36c24f19);
    // Cocos' loose Babel spread assumes arrays; Array.from also handles Set correctly.
    let bag = Array.from(new Set(remaining ?? [])).filter((id): id is ModeId => MODE_IDS.includes(id as ModeId));
    if (!bag.length) {
        bag = [...MODE_IDS];
        for (let i = bag.length - 1; i > 0; i--) {
            const j = Math.floor(random.next() * (i + 1));
            [bag[i], bag[j]] = [bag[j], bag[i]];
        }
    }
    if (bag[0] === previousMode && bag.length > 1) [bag[0], bag[1]] = [bag[1], bag[0]];
    const mode = bag.shift()!;
    const maps = compatibleMaps(mode).filter(map => map !== previousMap);
    const modifiers = compatibleModifiers(mode);
    return { mode, map: maps[Math.floor(random.next() * maps.length)], bag,
        modifier: modifiers[Math.floor(random.next() * modifiers.length)] };
}

export const VEHICLES = {
    tank: { name: '履带坦克', short: '坦克' },
    rocket: { name: '车载火箭车', short: '火箭车' },
    siege: { name: '重型自行炮', short: '自行炮' },
} as const;
export type VehicleId = keyof typeof VEHICLES;
export const VEHICLE_IDS = Object.keys(VEHICLES) as VehicleId[];
