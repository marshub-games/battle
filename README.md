# 弧线行动 · Arc Duel

Cocos Creator 3.8.8 竖屏回合制炮击游戏。提供六种可破坏地图、五种炮弹、两档机器人难度，以及能量、移动、护盾和跳跃规则。

## 运行

1. 在 Cocos Dashboard 添加本目录，用 Creator 3.8.8 打开。
2. 打开 `assets/scenes/Main.scene`，点击编辑器顶部的运行按钮。浏览器预览可使用手机竖屏模拟。
3. 上下拖动左侧刻度调整角度，左右拖动下方刻度调整力度。松手保存瞄准，点击底部按钮发射。要跳跃，先点「跳 15」进入瞄准，再确认。桌面预览可用空格确认、Esc 暂停或继续。

如果工程在迁移前已经打开，保存手头修改后关闭该工程，再用 Creator 3.8.8 重新打开。旧的预览会话可能继续使用迁移前的引擎模块和分辨率。重新打开后从编辑器启动浏览器预览。如果仍在 `Battlefield` 初始化时报 `Type must be non-nil`，在「项目设置 → 功能裁剪」确认 Graphics 已开启，再用「开发者 → 缓存 → 清除代码缓存」刷新预览。

设计分辨率为 540 × 960。操作区和状态栏避开平台安全区。原来的炮弹轮盘改为五个常驻按钮，便于在竖屏查看余弹和点选。

## 弹药与能量

普通炮弹无限供应，发射不消耗能量。八种特殊弹共用移动、跳跃和护盾动作使用的能量池，成功发射时同时扣除能量和一发弹药。下方弹药栏左右滑动翻页，点按选中。

| 弹药 | 能量 | 库存 | 效果 |
| --- | ---: | ---: | --- |
| 护盾弹 | 25 | 3 | 原地展开 55 点护盾，部署后结束回合 |
| 断能弹 | 30 | 3 | 命中敌方后，扣除对手下回合 25 点能量 |
| 裂地弹 | 40 | 2 | 爆点下方额外形成裂坑，削弱支撑 |
| 星雨弹 | 50 | 2 | 弹道最高点分裂为三枚落弹，扩大打击范围 |
| 维修弹 | 35 | 2 | 原地恢复最多 38 点生命，满血时不可发射 |
| 相位弹 | 35 | 2 | 传送到落点附近的安全位置，找不到安全落点时留在原地 |
| 蚀盾弹 | 30 | 3 | 命中敌方时先消除最多 35 点护盾，再计算伤害 |
| 回旋弹 | 35 | 3 | 接触地形时反弹一次，之后碰撞爆炸，直击坦克立即爆炸 |

## 地图

首页「设置」可选择薄荷山谷、落日高台、起伏沙丘、松针密林、双堡对垒或糖果石林。树木、岩块和堡垒会挡弹、削弱受遮挡的爆炸伤害，并可被炮击破坏。对局中点「暂停 → 重生成地图」可保留当前地图主题，重新生成坡面、洞穴和掩体并从第一回合开局。

## 构建

需要 Node.js 和 Cocos Creator 3.8.8。若编辑器安装在其他位置，设置环境变量 `COCOS_CREATOR_EXE` 为可执行文件的绝对路径。

```powershell
npm.cmd run build:web
npm.cmd run build:tiktok
```

网页预览位于 `build/web-mobile`。TikTok 构建以 Cocos 的抖音小游戏平台为基础，随后生成独立的 `build/tiktok-minigame`。打包工具写入 TikTok 原生入口，配置竖屏，把音频和插画放到普通分包，并检查包体大小。编辑器内构建抖音小游戏后也可单独运行 `npm.cmd run package:tiktok`。

在 TikTok Developer Portal 创建小游戏后，设置 `TIKTOK_APP_ID` 为该项目的真实应用 ID，运行 `npm.cmd run package:tiktok` 重新生成配置。随后在 TikTok DevTool 导入 `build/tiktok-minigame`，或在该目录运行 `ttmg dev` 并按提示输入 Client Key。

当前玩法为本地单机，战绩和偏好使用 Cocos 本地存储。公开发布前需要在实际 TikTok 应用中完成启动、资源、触控和音频验收，并按该应用的提审要求接入相应平台能力。

[TikTok Cocos 集成指南](https://developers.tiktok.com/docs/en/build-mini-games-with-cocos) · [TikTok 调试指南](https://developers.tiktok.com/docs/zh-Hans/debug-your-mini-game)

## 代码

- `assets/scripts/core`、`combat`、`terrain/TerrainGrid.ts`、`ai` 保存原有固定步长模拟、碰撞和机器人决策。
- `assets/scripts/ArcDuel.ts` 管理场景、触控和竖屏界面，`ui/Battlefield.ts` 管理镜头与战斗反馈。
- `assets/resources` 收录本地插画、配乐和战斗音效。可用 `python tools/render-fx.py .` 重新生成音效。
