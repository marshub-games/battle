import type { Explosion, Projectile } from '../core/types';

export type WeaponId = 'shell' | 'grenade' | 'cluster' | 'scatter' | 'sticky' | 'napalm' | 'ricochet' | 'airstrike' | 'drill';
export interface Weapon {
    name: string;
    short: string;
    description: string;
    damage: number;
    radius: number;
    crater: number;
    ammo: number;
    energy: number;
    adAmmo?: number;
    speed: number;
    color: number;
    sound: string;
}

export const WEAPONS: Record<WeaponId, Weapon> = {
    shell: { name: '普通炮弹', short: '普通', description: '碰撞爆炸 · 无限弹药', damage: 30, radius: 60, crater: 120, ammo: Infinity, energy: 0, speed: 880, color: 0xf9c85a, sound: 'shell' },
    grenade: { name: '定时榴弹', short: '榴弹', description: '触地反弹 · 4 秒引爆 · 碰人即爆', damage: 42, radius: 90, crater: 100, ammo: 3, energy: 25, speed: 780, color: 0x91cb71, sound: 'grenade' },
    cluster: { name: '集束炸弹', short: '集束', description: '碰撞后散出 5 枚小炸弹', damage: 8, radius: 50, crater: 30, ammo: 2, energy: 40, speed: 880, color: 0xf3b35f, sound: 'scatter' },
    scatter: { name: '三叉散射弹', short: '散射', description: '同时射出 3 弹 · 扇面覆盖', damage: 16, radius: 48, crater: 52, ammo: 3, energy: 35, speed: 880, color: 0x83dcf4, sound: 'scatter' },
    sticky: { name: '黏附炸弹', short: '黏附', description: '粘住地形或坦克 · 延时爆破', damage: 48, radius: 95, crater: 145, ammo: 3, energy: 35, speed: 840, color: 0xe691e5, sound: 'heavy' },
    napalm: { name: '燃烧弹', short: '燃烧', description: '散出 5 团火焰 · 落地灼烧 3 次', damage: 8, radius: 55, crater: 20, ammo: 0, energy: 0, adAmmo: 1, speed: 880, color: 0xff8651, sound: 'grenade' },
    ricochet: { name: '跳弹', short: '跳弹', description: '反弹 2 次后触地炸 · 碰人即爆', damage: 36, radius: 65, crater: 85, ammo: 3, energy: 30, speed: 920, color: 0x72e3c0, sound: 'shell' },
    airstrike: { name: '信标空袭弹', short: '空袭', description: '信标命中后 · 从顶部投下 5 弹', damage: 22, radius: 65, crater: 68, ammo: 0, energy: 0, adAmmo: 1, speed: 880, color: 0xa5b8ff, sound: 'scatter' },
    drill: { name: '钻地炸弹', short: '钻地', description: '沿触地方向钻进 240 距离再爆炸 · 碰人即爆', damage: 38, radius: 80, crater: 100, ammo: 0, energy: 0, adAmmo: 1, speed: 820, color: 0xd6adff, sound: 'drill' },
};

// Ad ammunition is player-only; all allowed shots use the listed energy cost.
export function weaponEnergy(weapon: WeaponId, _actor: number) {
    return WEAPONS[weapon].energy;
}

export const WEAPON_IDS: readonly WeaponId[] = [
    'shell', 'grenade', 'cluster', 'scatter', 'sticky', 'napalm', 'ricochet', 'airstrike', 'drill',
];
export const GRENADE_FUSE = 4;
export const STICKY_FUSE = 1.1;
export const FLAME_INTERVAL = .7;
export const FLAME_PULSES = 3;
export const RICOCHET_BOUNCES = 2;

/** Parent payloads and secondary projectiles have separate damage/terrain budgets. */
export function blastProfile(impact: Pick<Explosion, 'weapon' | 'stage' | 'damageScale' | 'craterScale'>) {
    const w = WEAPONS[impact.weapon];
    if (impact.weapon === 'airstrike' && impact.stage !== 'strike') return { damage: 0, radius: 0, crater: 0 };
    const base = impact.stage === 'fragment' ? { damage: 14, radius: 50, crater: 48 }
        : impact.stage === 'flame' ? { damage: 7, radius: 46, crater: 0 } : { damage: w.damage, radius: w.radius, crater: w.crater };
    return { ...base, damage: base.damage * (impact.damageScale ?? 1), crater: base.crater * (impact.craterScale ?? 1) };
}

export function terrainBlasts(impact: Explosion) {
    const radius = blastProfile(impact).crater;
    return radius > 0 ? [{ x: impact.x, y: impact.y, radius }] : [];
}

export function projectileFuseDuration(p: Projectile) {
    return p.stage === 'flame' ? FLAME_INTERVAL : p.weapon === 'sticky' ? STICKY_FUSE : GRENADE_FUSE;
}

export const DRILL_DISTANCE = 240;
export const DRILL_SPEED = 300;
export const DRILL_RADIUS = 12;
