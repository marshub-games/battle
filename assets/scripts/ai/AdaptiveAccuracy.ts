import { clamp } from '../config/balance';
import type { TeamId, Difficulty } from '../core/types';
import type { SeededRandom } from '../core/SeededRandom';

/** One outcome per completed launch, including all of its secondary projectiles. */
export class AdaptiveAccuracy {
    private recent: [boolean[], boolean[]] = [[], []];
    record(actor: TeamId, hit: boolean) {
        const shots = this.recent[actor];
        shots.push(hit);
        if (shots.length > 8) shots.shift();
    }
    count(actor: TeamId) { return this.recent[actor].length; }
    rate(actor: TeamId) {
        const shots = this.recent[actor];
        return shots.length ? shots.filter(Boolean).length / shots.length : 0;
    }
    chooseHit(difficulty: Difficulty, random: SeededRandom) {
        const count = this.count(0);
        // A gentle opening prior fades completely after four player shots.
        const prior = Math.max(0, 4 - count) / 2;
        const playerRate = (this.rate(0) * count + .35 * prior) / (count + prior);
        const target = clamp(playerRate + random.between(-.06, .06) - (difficulty === 'easy' ? .03 : 0), 0, .96);
        // Correct using actual results, including trajectories blocked by changed terrain.
        const botCount = this.count(1);
        const botRate = (this.rate(1) * botCount + target * 2) / (botCount + 2);
        const probability = clamp(target + (target - botRate) * .7, 0, 1);
        return random.next() < probability;
    }
}
