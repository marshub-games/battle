import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageTikTok } from './package-tiktok.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const platform = process.argv[2];
if (platform !== 'web-mobile' && platform !== 'bytedance-mini-game') {
    throw new Error('Usage: node tools/build.mjs web-mobile|bytedance-mini-game');
}
const project = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
const version = project.creator.version;
const editor = process.env.COCOS_CREATOR_EXE ?? resolve(process.env.ProgramData ?? 'C:/ProgramData', 'cocos/editors/Creator', version, 'CocosCreator.exe');
if (!existsSync(editor)) throw new Error('Set COCOS_CREATOR_EXE to the Cocos Creator ' + version + ' executable.');
const config = resolve(root, 'build-config', platform + '.json');
const entry = resolve(root, 'build', platform, platform === 'web-mobile' ? 'index.html' : 'game.js');
const before = existsSync(entry) ? statSync(entry).mtimeMs : -1;
const result = spawnSync(editor, ['--project', root, '--build', 'configPath=' + config], {
    cwd: root, stdio: 'inherit', windowsHide: true,
});
if (result.error) throw result.error;
if (![0, 36].includes(result.status) || !existsSync(entry) || statSync(entry).mtimeMs === before) {
    throw new Error('Cocos build did not produce a fresh entry (exit ' + result.status + ').');
}
if (platform === 'bytedance-mini-game') packageTikTok(root, process.env.TIKTOK_APP_ID);
