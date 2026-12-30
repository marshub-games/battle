/** Shared visual contract for the compact battle header and its controls. */
export const HUD_COLORS = {
    surface: '#122b3c', inset: '#0c2030', raised: '#203e51', edge: '#365568',
    text: '#f3f7fa', muted: '#b5c9d6', quiet: '#8eaaba',
    player: '#86e4d6', enemy: '#ffb49b', gold: '#ffdc88',
    danger: '#ffaaaa', trail: '#ffe4b4', shield: '#b7d7ff',
} as const;
export const HUD_LAYOUT = { width: 504, height: 144, extendedHeight: 216, controlsY: -178, fieldGap: 8 } as const;

export interface HudWindow {
    windowHeight: number;
    windowWidth: number;
    safeArea?: { top: number };
}

export function hudTop(height: number, safeTop: number, info?: HudWindow, menu?: { bottom: number; right?: number }) {
    // Native window coordinates are independent of the canvas render resolution.
    const scale = info && info.windowHeight > 0 ? height / info.windowHeight : 0;
    const valid = (n: number) => Number.isFinite(n) && n >= 0 && n < height / 4;
    const nativeTop = scale && info?.safeArea ? info.safeArea.top * scale : NaN;
    const inset = valid(nativeTop) ? nativeTop : valid(safeTop) ? safeTop : 0;
    // Some hosts return the menu rectangle in physical pixels, unlike windowHeight.
    const menuScale = menu?.right && info && info.windowWidth > 0 && menu.right > info.windowWidth * 1.2
        ? 540 / menu.right : scale;
    const bottom = menu ? menu.bottom * menuScale : 0;
    return height / 2 - Math.max(inset, valid(bottom) ? bottom : 0) - 4;
}
