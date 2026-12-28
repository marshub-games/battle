import type { WeaponId } from '../config/weapons';
import type { VehicleId } from '../config/modes';
export type TeamId = 0 | 1;
export type ActorId = 0 | 1 | 2 | 3;
export const teamOf = (id: ActorId): TeamId => id % 2 as TeamId;
export type Difficulty = 'easy' | 'normal';
export interface Actor {
    id: ActorId; x: number; y: number; hp: number; vy: number;
    maxHp: number; vehicle: VehicleId;
    fallStart: number; grounded: boolean; ammo: Record<WeaponId, number>;
    energy: number; shield: number; moved: number; jumped: boolean; shieldBought: boolean;
    motion: { kind: 'walk' | 'jump'; direction: 1 | -1; remaining: number; elapsed: number; speed?: number } | null;
}
export type EnergyAction = 'shield' | 'left' | 'right' | 'jump';
export interface Shot { weapon: WeaponId; angle: number; power: number; direction: 1 | -1; }
export type JumpAim = Pick<Shot, 'angle' | 'power'>;
export interface Projectile {
    x: number; y: number; vx: number; vy: number; age: number;
    weapon: WeaponId; owner: ActorId; clearedOwner: boolean;
    drillRemaining?: number; active: boolean;
    stage?: 'fragment' | 'flame' | 'strike';
    bounces?: number; fuse?: number; resting?: boolean; pulses?: number;
    attached?: { actor: ActorId; dx: number; dy: number };
    objectHit?: number; boardBounce?: boolean; boardCooldown?: number;
    damageScale?: number; craterScale?: number;
}
export interface Explosion { x: number; y: number; weapon: WeaponId; direct?: ActorId; stage?: Projectile['stage']; objectHit?: number; damageScale?: number; craterScale?: number; }
export type Phase = 'build' | 'aim' | 'ai' | 'flight' | 'resolve' | 'over';
export interface DamageEvent { actor: ActorId; amount: number; x: number; y: number; critical?: boolean; cause?: 'blast' | 'fall'; }
