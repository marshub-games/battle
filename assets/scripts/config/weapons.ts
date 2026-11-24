export type WeaponId = 'shell' | 'pulse' | 'quake' | 'starfall' | 'blink' | 'corrode' | 'heavy' | 'homing' | 'drill';
export interface Weapon {
    name: string;
    short: string;
    description: string;
    damage: number;
    radius: number;
    crater: number;
    ammo: number;
    energy: number;
    speed: number;
    color: number;
    sound: string;
}

export const WEAPONS: Record<WeaponId, Weapon> = {
    shell: { name: '普通炮弹', short: '普通', description: '碰撞爆炸 · 无限弹药', damage: 30, radius: 60, crater: 120, ammo: Infinity, energy: 0, speed: 880, color: 0xf9c85a, sound: 'shell' },
    homing: { name: '追踪炮弹', short: '追踪', description: '低伤害 · 飞行中自动追踪敌人', damage: 15, radius: 55, crater: 45, ammo: 3, energy: 30, speed: 720, color: 0x79edc3, sound: 'shell' },
    drill: { name: '钻地炸弹', short: '钻地', description: '沿触地方向钻进 240 距离再爆炸 · 碰人即爆', damage: 38, radius: 80, crater: 100, ammo: 3, energy: 40, speed: 820, color: 0xd6adff, sound: 'drill' },
    heavy: { name: '重型炮弹', short: '重型', description: '高伤害 · 初速低、射程短 · 爆炸伤及双方', damage: 55, radius: 85, crater: 130, ammo: 3, energy: 35, speed: 650, color: 0xf59b58, sound: 'heavy' },
    pulse: { name: '断能弹', short: '断能', description: '命中后扣减敌方下回合 25 能量', damage: 12, radius: 110, crater: 26, ammo: 3, energy: 30, speed: 880, color: 0xbb8bff, sound: 'grenade' },
    quake: { name: '裂地弹', short: '裂地', description: '爆点下方再开一层裂坑', damage: 23, radius: 64, crater: 135, ammo: 2, energy: 40, speed: 850, color: 0xff9362, sound: 'drill' },
    blink: { name: '相位弹', short: '相位', description: '传送到落点附近可站立处', damage: 0, radius: 0, crater: 0, ammo: 2, energy: 35, speed: 680, color: 0x72e3ec, sound: 'drill' },
    corrode: { name: '蚀盾弹', short: '蚀盾', description: '命中先消除最多 35 点护盾', damage: 18, radius: 90, crater: 65, ammo: 3, energy: 30, speed: 880, color: 0xc4f36b, sound: 'grenade' },
    starfall: { name: '星雨弹', short: '星雨', description: '在最高点分裂成三枚落弹', damage: 21, radius: 62, crater: 78, ammo: 2, energy: 50, speed: 950, color: 0xffd56c, sound: 'scatter' },
};

export const WEAPON_IDS: readonly WeaponId[] = [
    'shell', 'pulse', 'quake', 'starfall', 'blink', 'corrode', 'heavy', 'homing', 'drill',
];
export const CORRODE_SHIELD = 35;

export const PULSE_DRAIN = 25;

export function terrainBlasts(weapon: WeaponId, x: number, y: number) {
    const radius = WEAPONS[weapon].crater;
    const surface = { x, y, radius };
    return weapon === 'quake' ? [surface, { x, y: y + 112, radius: 110 }] : [surface];
}

export const DRILL_DISTANCE = 240;
export const DRILL_SPEED = 300;
export const DRILL_RADIUS = 12;
