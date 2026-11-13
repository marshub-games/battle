import { AudioClip, AudioSource, Node, resources, sys } from 'cc';

export function readPreference(key: string, fallback: string) {
    try { return sys.localStorage.getItem('arc-duel:' + key) ?? fallback; } catch { return fallback; }
}

export function savePreference(key: string, value: string) {
    try { sys.localStorage.setItem('arc-duel:' + key, value); } catch { /* Storage is optional. */ }
}

export class BattleAudio {
    enabled = readPreference('sound', 'on') !== 'off';
    private readonly music: AudioSource;
    private readonly effects: AudioSource[];
    private readonly clips = new Map<string, AudioClip>();
    private readonly lastPlayed = new Map<string, number>();
    private unlocked = false;
    private paused = false;
    private mode: 'menu' | 'battle' | 'result' = 'menu';
    private duck = 0;
    private walking = 0;
    private nextEffect = 0;

    constructor(parent: Node) {
        this.music = parent.addComponent(AudioSource);
        this.music.loop = true;
        this.effects = Array.from({ length: 5 }, () => parent.addComponent(AudioSource));
        resources.load('audio/valley-theme', AudioClip, (error, clip) => {
            if (!error && parent.isValid) {
                this.music.clip = clip;
                this.sync();
            }
        });
        resources.loadDir('audio/fx', AudioClip, (error, clips) => {
            if (!error && parent.isValid) for (const clip of clips) this.clips.set(clip.name, clip);
        });
    }

    unlock() { this.unlocked = true; this.sync(); }
    setPaused(paused: boolean) {
        this.paused = paused;
        if (paused) this.stopEffects();
        this.sync();
    }
    setMode(mode: 'menu' | 'battle' | 'result') {
        this.mode = mode;
        this.duck = 0;
        this.sync();
    }
    toggle() {
        this.enabled = !this.enabled;
        savePreference('sound', this.enabled ? 'on' : 'off');
        if (!this.enabled) this.stopEffects();
        this.sync();
    }
    play(kind: string, weapon?: string) {
        if (!this.enabled || !this.unlocked || this.paused) return;
        const clip = (weapon && this.clips.get(kind + '-' + weapon)) || this.clips.get(kind);
        if (!clip) return;
        const now = Date.now();
        if (now - (this.lastPlayed.get(kind) ?? 0) < 65) return;
        this.lastPlayed.set(kind, now);
        const voice = this.effects.find(effect => !effect.playing) ?? this.effects[this.nextEffect++ % this.effects.length];
        voice.stop();
        voice.clip = clip;
        voice.volume = .82;
        voice.play();
        if (kind === 'fire' || kind === 'explosion') this.duck = .52;
    }
    step(dt: number, walking: boolean) {
        this.duck = Math.max(0, this.duck - dt);
        this.music.volume = (this.mode === 'battle' ? .44 : .28) * (1 - this.duck);
        this.walking = walking ? this.walking + dt : 0;
        if (this.walking >= .18) {
            this.walking %= .18;
            this.play('move');
        }
    }
    private stopEffects() {
        for (const effect of this.effects) effect.stop();
    }
    private sync() {
        if (!this.music.clip) return;
        if (this.enabled && this.unlocked && !this.paused) {
            if (!this.music.playing) this.music.play();
        } else if (this.music.playing) this.music.pause();
    }
}
