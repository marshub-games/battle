export type Mission = 'shortcut' | 'sidebar';
export type MissionResult = 'claimed' | 'already' | 'ineligible' | 'unavailable' | 'failed' | 'storage-error';
export type AdResult = 'rewarded' | 'incomplete' | 'unavailable' | 'unconfigured' | 'failed' | 'busy' | 'storage-error';
type Close = (result?: { isEnded?: boolean }) => void;
type Failure = (error?: unknown) => void;
interface Options { success?: (result?: { canReceiveReward?: boolean }) => void; fail?: Failure }
interface RewardedAd {
    show(): Promise<void> | void;
    onClose(callback: Close): void;
    offClose?(callback: Close): void;
    onError(callback: Failure): void;
    offError?(callback: Failure): void;
    destroy?(): void;
}
export interface MiniHost {
    canIUse?(name: string): boolean;
    addShortcut?(options: Options): void;
    getShortcutMissionReward?(options: Options): void;
    startEntranceMission?(options: Options): void;
    getEntranceMissionReward?(options: Options): void;
    createRewardedVideoAd?(options: { adUnitId: string }): RewardedAd;
}
export interface RewardStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
interface SavedRewards { packs: number; shortcut: boolean; sidebar: boolean }
const KEY = 'arc-duel:rewards-v1';

export function miniHost(): MiniHost | undefined {
    const root = globalThis as typeof globalThis & { TTMinis?: { game?: MiniHost }; tt?: MiniHost };
    return root.TTMinis?.game ?? root.tt;
}

export class Rewards {
    private saved: SavedRewards = { packs: 1, shortcut: false, sidebar: false };
    private readonly checking = new Map<Mission, Promise<MissionResult>>();
    private cancelAd: (() => void) | null = null;
    private disposed = false;
    constructor(private storage: RewardStorage, private host = miniHost(), private changed: () => void = () => {}) {
        try {
            const raw = storage.getItem(KEY);
            if (raw) {
                const data = JSON.parse(raw) as Partial<SavedRewards>;
                this.saved = {
                    packs: Number.isSafeInteger(data.packs) && data.packs! >= 0 ? data.packs! : 0,
                    shortcut: data.shortcut === true, sidebar: data.sidebar === true,
                };
            }
        } catch { this.saved = { packs: 0, shortcut: false, sidebar: false }; }
    }
    get packs() { return this.saved.packs; }
    claimed(mission: Mission) { return this.saved[mission]; }
    get native() { return !!this.host; }
    supports(mission: Mission) {
        return (mission === 'shortcut' ? ['addShortcut', 'getShortcutMissionReward']
            : ['startEntranceMission', 'getEntranceMissionReward']).every(name => this.capable(name as keyof MiniHost));
    }
    private capable(name: keyof MiniHost) {
        try { return typeof this.host?.[name] === 'function' && (!this.host.canIUse || this.host.canIUse(name)); }
        catch { return false; }
    }
    private save(next: SavedRewards) {
        if (this.disposed) return false;
        try { this.storage.setItem(KEY, JSON.stringify(next)); }
        catch { return false; }
        this.saved = next;
        this.changed();
        return true;
    }
    consumePack() { return this.packs > 0 && this.save({ ...this.saved, packs: this.packs - 1 }); }
    private call(method: 'addShortcut' | 'startEntranceMission' | 'getShortcutMissionReward' | 'getEntranceMissionReward') {
        return new Promise<{ canReceiveReward?: boolean } | null>(resolve => {
            let settled = false;
            const finish = (value: { canReceiveReward?: boolean } | null) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(value);
            };
            const timer = setTimeout(() => finish(null), 10000);
            try { this.host![method]!({ success: result => finish(result ?? {}), fail: () => finish(null) }); }
            catch { finish(null); }
        });
    }
    async start(mission: Mission) {
        if (!this.supports(mission)) return false;
        return !!await this.call(mission === 'shortcut' ? 'addShortcut' : 'startEntranceMission');
    }
    check(mission: Mission): Promise<MissionResult> {
        if (this.claimed(mission)) return Promise.resolve('already');
        if (!this.supports(mission)) return Promise.resolve('unavailable');
        const pending = this.checking.get(mission);
        if (pending) return pending;
        const request = this.call(mission === 'shortcut' ? 'getShortcutMissionReward' : 'getEntranceMissionReward').then(result => {
            if (!result || this.disposed) return 'failed' as const;
            if (result.canReceiveReward !== true) return 'ineligible' as const;
            if (this.claimed(mission)) return 'already' as const;
            // Inventory and the once-only flag are saved together before notifying the UI.
            return this.save({ ...this.saved, packs: this.packs + 1, [mission]: true }) ? 'claimed' as const : 'storage-error' as const;
        }).finally(() => this.checking.delete(mission));
        this.checking.set(mission, request);
        return request;
    }
    watchAd(adUnitId: string, reward: 'energy' | 'revive' | 'shield' | 'ammo' = 'energy'): Promise<AdResult> {
        if (this.cancelAd) return Promise.resolve('busy');
        if (!adUnitId.trim()) return Promise.resolve('unconfigured');
        if (!this.capable('createRewardedVideoAd') || this.disposed) return Promise.resolve('unavailable');
        return new Promise(resolve => {
            let ad: RewardedAd | undefined;
            let settled = false;
            const finish = (result: AdResult) => {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);
                this.cancelAd = null;
                try { ad?.offClose?.(close); ad?.offError?.(error); ad?.destroy?.(); } catch { /* Some runtimes manage instance cleanup. */ }
                resolve(result);
            };
            const close: Close = result => {
                if (settled) return;
                if (result?.isEnded !== true) { finish('incomplete'); return; }
                if (reward !== 'energy') { finish('rewarded'); return; }
                finish(this.save({ ...this.saved, packs: this.packs + 1 }) ? 'rewarded' : 'storage-error');
            };
            const error: Failure = () => finish('failed');
            const timeout = setTimeout(() => finish('failed'), 60000);
            this.cancelAd = () => finish('failed');
            try {
                ad = this.host!.createRewardedVideoAd!({ adUnitId });
                ad.onClose(close);
                ad.onError(error);
                if (!settled) Promise.resolve(ad.show()).catch(error);
            } catch { finish('failed'); }
        });
    }
    dispose() { this.disposed = true; this.cancelAd?.(); }
}
