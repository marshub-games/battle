import { DT } from '../config/balance';
import type { MatchState } from './MatchState';

export class Simulation {
    private accumulator = 0;
    reset() { this.accumulator = 0; }
    advance(match: MatchState, deltaMs: number) {
        if (match.paused) { this.reset(); return; }
        this.accumulator += Math.min(deltaMs / 1000, 0.1);
        let steps = 0;
        while (this.accumulator >= DT && steps < 6) {
            match.tick(); this.accumulator -= DT; steps++;
        }
    }
}
