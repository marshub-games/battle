import { MAPS, type MapId } from './maps';
import { SeededRandom } from '../core/SeededRandom';

export const MODES = {
    duel: { name: 'Classic Duel', brief: 'Destroy the enemy tank. One shot per turn.', tanks: 1, shots: 1, hp: 300, energy: 30, rounds: 30 },
    squad: { name: 'Tank Teams', brief: 'Two tanks each. Pick who fires first. One shot each.', tanks: 2, shots: 2, hp: 300, energy: 30, rounds: 30 },
    blitz: { name: 'Blitz', brief: 'One tank each. 180 HP and two shots per turn.', tanks: 1, shots: 2, hp: 180, energy: 45, rounds: 15 },
    arsenal: { name: 'Arms Race', brief: 'Both sides get the same random ammo. Wipe them out.', tanks: 1, shots: 1, hp: 240, energy: 40, rounds: 20 },
    commander: { name: 'Commander', brief: 'Destroy the crowned tank. One shot per unit per turn.', tanks: 2, shots: 2, hp: 240, energy: 30, rounds: 20 },
    score: { name: 'Damage Race', brief: '8 shots each. Self-hits cost points. No knockouts.', tanks: 1, shots: 1, hp: 300, energy: 40, rounds: 8 },
    boss: { name: 'Boss Siege', brief: 'Two tanks vs. the boss. Weak spot opens on even rounds.', tanks: 2, shots: 2, hp: 240, energy: 35, rounds: 20 },
    fortress: { name: 'Fortress', brief: 'Destroy the enemy core or wipe out their team.', tanks: 1, shots: 1, hp: 240, energy: 35, rounds: 24 },
    specialists: { name: 'Specialists', brief: 'One shot per unit per turn. Eliminate the other team.', tanks: 2, shots: 2, hp: 240, energy: 40, rounds: 20 },
    targets: { name: 'Target Rush', brief: '6 shots each. Targets are worth 1, 2 or 3 points.', tanks: 1, shots: 1, hp: 300, energy: 40, rounds: 6 },
    rebound: { name: 'Ricochet', brief: 'Bounce pads boost damage by 30%. Destroy the enemy.', tanks: 1, shots: 1, hp: 240, energy: 35, rounds: 20 },
    salvage: { name: 'Spoils of War', brief: 'Steal up to 2 rounds per kill. Eliminate the enemy.', tanks: 2, shots: 2, hp: 220, energy: 35, rounds: 20 },
    fortify: { name: 'Fortify', brief: 'Place two barriers, then destroy the enemy.', tanks: 1, shots: 1, hp: 240, energy: 35, rounds: 20 },
    soccer: { name: 'Tank Soccer', brief: 'Shoot the ball into their goal. First to 3 wins.', tanks: 1, shots: 1, hp: 300, energy: 35, rounds: 16 },
    beacons: { name: 'Beacon Rush', brief: 'Hit beacons to claim them. Score each round for 6 rounds.', tanks: 1, shots: 1, hp: 300, energy: 35, rounds: 6 },
} as const;
export type ModeId = keyof typeof MODES;
export const MODE_IDS = Object.keys(MODES) as ModeId[];

export const MODIFIERS = {
    none: { name: 'Standard', brief: '' },
    supplies: { name: 'Supply Drop', brief: 'Hit a crate for 15 energy and 1 regular shot.' },
    hazards: { name: 'Chain Reaction', brief: 'Barrels and boulders trigger chain reactions.' },
    layered: { name: 'High Ground', brief: 'Elevation changes your firing angle.' },
    weakpoints: { name: 'Weak Spots', brief: 'Hit weak spots on even rounds for 50% more damage.' },
    collapse: { name: 'Shifting Terrain', brief: 'The center breaks away in rounds 3 and 5.' },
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
    tank: { name: 'Battle Tank', short: 'Tank' },
    rocket: { name: 'Rocket Truck', short: 'Rocket' },
    siege: { name: 'Heavy Artillery', short: 'Howitzer' },
} as const;
export type VehicleId = keyof typeof VEHICLES;
export const VEHICLE_IDS = Object.keys(VEHICLES) as VehicleId[];
