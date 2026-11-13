export type WeaponId = 'shell' | 'aegis' | 'pulse' | 'quake' | 'starfall' | 'repair' | 'blink' | 'corrode' | 'ricochet';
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
    aegis: { name: '护盾弹', short: '护盾', description: '原地展开 55 点护盾', damage: 0, radius: 0, crater: 0, ammo: 3, energy: 25, speed: 0, color: 0x70e8ff, sound: 'shell' },
    pulse: { name: '断能弹', short: '断能', description: '命中后扣减敌方下回合 25 能量', damage: 12, radius: 110, crater: 26, ammo: 3, energy: 30, speed: 880, color: 0xbb8bff, sound: 'grenade' },
    quake: { name: '裂地弹', short: '裂地', description: '爆点下方再开一层裂坑', damage: 23, radius: 64, crater: 135, ammo: 2, energy: 40, speed: 850, color: 0xff9362, sound: 'drill' },
    repair: { name: '维修弹', short: '维修', description: '原地修复 38 点生命', damage: 0, radius: 0, crater: 0, ammo: 2, energy: 35, speed: 0, color: 0x83f5a6, sound: 'shell' },
    blink: { name: '相位弹', short: '相位', description: '传送到落点附近可站立处', damage: 0, radius: 0, crater: 0, ammo: 2, energy: 35, speed: 680, color: 0x72e3ec, sound: 'drill' },
    corrode: { name: '蚀盾弹', short: '蚀盾', description: '命中先消除最多 35 点护盾', damage: 18, radius: 90, crater: 65, ammo: 3, energy: 30, speed: 880, color: 0xc4f36b, sound: 'grenade' },
    ricochet: { name: '回旋弹', short: '回旋', description: '碰地反弹一次，再撞时爆炸', damage: 33, radius: 76, crater: 110, ammo: 3, energy: 35, speed: 880, color: 0xffadf1, sound: 'heavy' },
    starfall: { name: '星雨弹', short: '星雨', description: '在最高点分裂成三枚落弹', damage: 21, radius: 62, crater: 78, ammo: 2, energy: 50, speed: 950, color: 0xffd56c, sound: 'scatter' },
};

export const WEAPON_IDS: readonly WeaponId[] = [
    'shell', 'aegis', 'pulse', 'quake', 'starfall', 'repair', 'blink', 'corrode', 'ricochet',
];
export const REPAIR_HP = 38;
export const CORRODE_SHIELD = 35;

export function isSelfDeploy(weapon: WeaponId) {
    return weapon === 'aegis' || weapon === 'repair';
}
export const AEGIS_SHIELD = 55;
export const PULSE_DRAIN = 25;

export function terrainBlasts(weapon: WeaponId, x: number, y: number) {
    const radius = WEAPONS[weapon].crater;
    const surface = { x, y, radius };
    return weapon === 'quake' ? [surface, { x, y: y + 112, radius: 110 }] : [surface];
}
