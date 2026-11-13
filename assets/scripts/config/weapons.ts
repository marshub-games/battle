export type WeaponId = 'shell' | 'heavy' | 'grenade' | 'scatter' | 'drill';
export interface Weapon {
    id: WeaponId; name: string; tag: string; description: string;
    damage: number; radius: number; crater: number; ammo: number;
    speed: number; color: number; fuse?: number; spread?: number; penetration?: number;
}
export const WEAPONS: Record<WeaponId, Weapon> = {
    shell: { id: 'shell', name: '普通炮弹', tag: '稳定直击', description: '接触即爆炸 · 弹药无限', damage: 30, radius: 60, crater: 120, ammo: Infinity, speed: 880, color: 0xf9c85a },
    heavy: { id: 'heavy', name: '重型炮弹', tag: '破坏支撑', description: '大弹坑 · 低初速 · 3 发', damage: 42, radius: 80, crater: 168, ammo: 3, speed: 790, color: 0xf27c53 },
    grenade: { id: 'grenade', name: '弹跳手雷', tag: '弹跳越障', description: '触地反弹 · 2.5 秒引信 · 3 发', damage: 35, radius: 70, crater: 130, ammo: 3, speed: 850, color: 0x72ad88, fuse: 2.5 },
    scatter: { id: 'scatter', name: '三连散弹', tag: '覆盖攻击', description: '三个角度同时发射 · 2 发', damage: 18, radius: 42, crater: 72, ammo: 2, speed: 880, color: 0xe8b346, spread: 6 },
    drill: { id: 'drill', name: '钻地弹', tag: '穿透掩体', description: '入土后钻进 70 单位再爆炸 · 2 发', damage: 32, radius: 75, crater: 145, ammo: 2, speed: 820, color: 0x739fc5, penetration: 70 },
};
export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];
