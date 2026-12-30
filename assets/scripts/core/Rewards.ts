const COOLDOWN = 14 * 24 * 60 * 60 * 1000;
export type AdResult = 'rewarded' | 'incomplete' | 'unavailable' | 'unconfigured' | 'failed' | 'busy' | 'storage-error';
type Close = (result?: { isEnded?: boolean }) => void;
type Failure = (error?: unknown) => void;
interface Options { success: (result?: { canReceiveReward?: boolean; rewardScene?: string }) => void; fail: Failure }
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
    getRevisitMissionReward?(options: Options): void;
    createRewardedVideoAd?(options: { adUnitId: string }): RewardedAd;
}
export interface RewardStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
interface SavedRewards { packs: number; shortcut: boolean; sidebar: boolean; sidebarAt?: number }
const KEY = 'arc-duel:rewards-v1';

export function miniHost(): MiniHost | undefined {
    const root = globalThis as typeof globalThis & { TTMinis?: { game?: MiniHost }; tt?: MiniHost };
    return root.TTMinis?.game ?? root.tt;
}

export class Rewards {
    private saved: SavedRewards = { packs: 1, shortcut: false, sidebar: false };
    private pending?: () => void;
    private cancelAd: (() => void) | null = null;
    private disposed = false;
    private storageFailed = false;
    constructor(private storage: RewardStorage, private host = miniHost(), private changed: () => void = () => {}) {
        try {
            const raw = storage.getItem(KEY);
            if (raw) {
                const data = JSON.parse(raw) as Partial<SavedRewards>;
                this.saved = {
                    packs: Number.isSafeInteger(data.packs) && data.packs! >= 0 ? data.packs! : 0,
                    shortcut: data.shortcut === true, sidebar: data.sidebar === true,
                    sidebarAt: Number.isSafeInteger(data.sidebarAt) ? data.sidebarAt : undefined,
                };
                if (this.saved.sidebar && !this.saved.sidebarAt) {
                    // Legacy receipts had no date. Start the first cooldown at migration.
                    this.saved.sidebarAt = Date.now();
                    try { storage.setItem(KEY, JSON.stringify(this.saved)); }
                    catch { /* Retry with the next inventory write. */ }
                }
            }
        } catch {
            this.saved.packs = 0;
            this.storageFailed = true;
        }
    }
    get packs() { return this.saved.packs; }
    private capable(name: keyof MiniHost) {
        try { return typeof this.host?.[name] === 'function' && (!this.host.canIUse || this.host.canIUse(name)); }
        catch { return false; }
    }
    private save(next: SavedRewards) {
        if (this.disposed || this.storageFailed) return false;
        try { this.storage.setItem(KEY, JSON.stringify(next)); }
        catch { return false; }
        this.saved = next;
        this.changed();
        return true;
    }
    consumePack() { return this.packs > 0 && this.save({ ...this.saved, packs: this.packs - 1 }); }
    cancelCheck() { this.pending?.(); }
    checkRevisit(notify: (result: 'claimed' | 'storage-error') => void) {
        if (this.disposed || this.pending || this.storageFailed || !this.host?.canIUse || !this.capable('getRevisitMissionReward')) return;
        const finish = () => {
            if (this.pending !== finish) return false;
            clearTimeout(timer);
            this.pending = undefined;
            return true;
        };
        const timer = setTimeout(finish, 10000);
        this.pending = finish;
        try {
            this.host.getRevisitMissionReward!({
                fail: finish,
                success: result => {
                    if (!finish() || result?.canReceiveReward !== true) return;
                    const next = { ...this.saved, packs: this.packs + 1 };
                    if (result.rewardScene === 'ADD_TO_DESKTOP') {
                        if (next.shortcut) return;
                        next.shortcut = true;
                    } else if (result.rewardScene === 'REVISIT_EDUCATION') {
                        const now = Date.now();
                        if (next.sidebar && now - next.sidebarAt! < COOLDOWN) return;
                        next.sidebar = true;
                        next.sidebarAt = now;
                    } else return;
                    notify(this.save(next) ? 'claimed' : 'storage-error');
                },
            });
        } catch { finish(); }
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
    dispose() { this.disposed = true; this.cancelCheck(); this.cancelAd?.(); }
}
