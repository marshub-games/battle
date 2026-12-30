import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENTRY = `// TikTok runtime bridge. Load it before the generated Cocos ByteDance adapter.
(function () {
    const root = typeof globalThis === 'object' ? globalThis : GameGlobal;
    const gameGlobal = typeof GameGlobal === 'object' ? GameGlobal : root;
    const host = typeof TTMinis === 'object' && TTMinis.game ? TTMinis.game : root.tt;
    if (!host) throw new Error('Arc Duel requires the TikTok mini game runtime.');
    if (typeof GameGlobal === 'undefined') root.GameGlobal = gameGlobal;
    if (typeof tt === 'undefined') root.tt = host;
    if (!gameGlobal.tt) gameGlobal.tt = root.tt || host;
    if (!root.TTWebAssembly && root.WebAssembly) root.TTWebAssembly = root.WebAssembly;
    require('./game.cocos.js');
})();
`;

export function packageTikTok(projectRoot, appId) {
    const build = resolve(projectRoot, 'build');
    const source = resolve(build, 'bytedance-mini-game');
    const output = resolve(build, 'tiktok-minigame');
    const expected = ['game.js', 'game.json', 'project.config.json', 'web-adapter.js', 'engine-adapter.js', 'src/settings.json'];
    for (const file of expected) if (!existsSync(resolve(source, file))) throw new Error('Missing Cocos output: ' + file);
    const read = (folder, file) => JSON.parse(readFileSync(resolve(folder, file), 'utf8'));
    appId = appId?.trim() || read(projectRoot, 'build-config/bytedance-mini-game.json').packages['bytedance-mini-game'].appid;
    const game = read(source, 'game.json');
    if (game.plugins && Object.keys(game.plugins).length) throw new Error('Build with the bundled Cocos engine before packaging.');
    const staging = mkdtempSync(resolve(build, 'tiktok-staging-'));
    const write = (file, value) => writeFileSync(resolve(staging, file), JSON.stringify(value, null, 2) + '\n');
    try {
        cpSync(source, staging, { recursive: true });
        const subpackages = game.subpackages ?? game.subPackages ?? [];
        const settings = read(staging, 'src/settings.json');
        const resourceSource = resolve(staging, 'assets/resources');
        if (existsSync(resolve(resourceSource, 'index.js'))) {
            const resourceRoot = 'subpackages/resources/';
            mkdirSync(resolve(staging, 'subpackages'), { recursive: true });
            renameSync(resourceSource, resolve(staging, resourceRoot));
            writeFileSync(resolve(staging, resourceRoot, 'game.js'), "require('./index.js');\n");
            subpackages.push({ name: 'resources', root: resourceRoot, main: 'game.js' });
            settings.assets.subpackages = [...new Set([...(settings.assets.subpackages ?? []), 'resources'])];
            write('src/settings.json', settings);
        }
        delete game.subPackages;
        write('game.json', { ...game, deviceOrientation: 'portrait', showStatusBar: false, subpackages });
        const config = { projectname: 'arc-duel', compileType: 'game' };
        if (appId) config.appid = appId;
        write('project.config.json', config);
        renameSync(resolve(staging, 'game.js'), resolve(staging, 'game.cocos.js'));
        writeFileSync(resolve(staging, 'game.js'), ENTRY);
        const parts = subpackages.map(part => part.root.replace(/\/$/, '') + '/');
        const sizes = Object.fromEntries(['main', ...parts].map(part => [part, 0]));
        const size = folder => {
            for (const item of readdirSync(folder, { withFileTypes: true })) {
                const path = resolve(folder, item.name);
                if (item.isDirectory()) size(path);
                else {
                    const name = relative(staging, path).replaceAll('\\', '/');
                    const part = parts.find(prefix => name.startsWith(prefix)) ?? 'main';
                    sizes[part] += statSync(path).size;
                }
            }
        };
        size(staging);
        const total = Object.values(sizes).reduce((sum, bytes) => sum + bytes, 0);
        const limited = ['main', ...parts.filter((_, index) => subpackages[index].independent)];
        for (const part of limited) {
            if (sizes[part] > 4 * 1024 ** 2) throw new Error(part + ' exceeds 4 MiB (' + sizes[part] + ' bytes).');
        }
        if (total > 30 * 1024 ** 2) throw new Error('The TikTok package exceeds 30 MiB.');
        if (existsSync(output)) {
            const old = resolve(mkdtempSync(resolve(build, 'tiktok-backup-')), 'package');
            renameSync(output, old);
            try { renameSync(staging, output); }
            catch (error) { renameSync(old, output); throw error; }
            finally { rmSync(dirname(old), { recursive: true, force: true }); }
        } else renameSync(staging, output);
        console.log(JSON.stringify({ output, sizes, total, appIdConfigured: !!appId }, null, 2));
        return output;
    } finally {
        rmSync(staging, { recursive: true, force: true });
    }
}

const script = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === script) packageTikTok(resolve(dirname(script), '..'), process.env.TIKTOK_APP_ID);
