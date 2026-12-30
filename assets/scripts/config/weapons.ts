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
    shell: { name: 'Standard Shell', short: 'Shell', description: 'Explodes on impact · Unlimited ammo', damage: 30, radius: 60, crater: 120, ammo: Infinity, energy: 0, speed: 880, color: 0xf9c85a, sound: 'shell' },
    grenade: { name: 'Timed Grenade', short: 'Grenade', description: 'Bounces · 4s fuse · Explodes on direct hits', damage: 42, radius: 90, crater: 100, ammo: 3, energy: 25, speed: 780, color: 0x91cb71, sound: 'grenade' },
    cluster: { name: 'Cluster Bomb', short: 'Cluster', description: 'Splits into 5 bombs on impact', damage: 8, radius: 50, crater: 30, ammo: 2, energy: 40, speed: 880, color: 0xf3b35f, sound: 'scatter' },
    scatter: { name: 'Triple Shot', short: 'Spread', description: 'Fires 3 shells in a fan', damage: 16, radius: 48, crater: 52, ammo: 3, energy: 35, speed: 880, color: 0x83dcf4, sound: 'scatter' },
    sticky: { name: 'Sticky Bomb', short: 'Sticky', description: 'Sticks to tanks or terrain, then explodes', damage: 48, radius: 95, crater: 145, ammo: 3, energy: 35, speed: 840, color: 0xe691e5, sound: 'heavy' },
    napalm: { name: 'Napalm', short: 'Napalm', description: '5 fireballs · Burns 3 times', damage: 8, radius: 55, crater: 20, ammo: 0, energy: 0, adAmmo: 1, speed: 880, color: 0xff8651, sound: 'grenade' },
    ricochet: { name: 'Ricochet', short: 'Ricochet', description: 'Bounces twice · Explodes on direct hits', damage: 36, radius: 65, crater: 85, ammo: 3, energy: 30, speed: 920, color: 0x72e3c0, sound: 'shell' },
    airstrike: { name: 'Airstrike Beacon', short: 'Airstrike', description: 'Drops 5 bombs on the marked spot', damage: 22, radius: 65, crater: 68, ammo: 0, energy: 0, adAmmo: 1, speed: 880, color: 0xa5b8ff, sound: 'scatter' },
    drill: { name: 'Drill Bomb', short: 'Drill', description: 'Burrows 240 units · Explodes on direct hits', damage: 38, radius: 80, crater: 100, ammo: 0, energy: 0, adAmmo: 1, speed: 820, color: 0xd6adff, sound: 'drill' },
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
