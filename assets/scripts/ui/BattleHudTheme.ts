/** Shared visual contract for the compact battle header and its controls. */
export const HUD_COLORS = {
    surface: '#122b3c', inset: '#0c2030', raised: '#203e51', edge: '#365568',
    text: '#f3f7fa', muted: '#b5c9d6', quiet: '#8eaaba',
    player: '#86e4d6', enemy: '#ffb49b', gold: '#ffdc88',
    danger: '#ffaaaa', trail: '#ffe4b4', shield: '#b7d7ff',
} as const;
export const HUD_LAYOUT = { width: 504, height: 144, extendedHeight: 216, controlsY: -178, fieldGap: 8 } as const;
