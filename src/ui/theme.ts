import type { TextStyle } from 'react-native';
import { currentPalette, themedStyles, useTheme as useUpstreamTheme, type Palette as Base } from '../../upstream/src/theme';
export { themedStyles };

export const typography = {
  title: { fontSize: 22, fontWeight: '700' },
  body: { fontSize: 14 },
  caption: { fontSize: 12 },
  metric: { fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
} satisfies Record<string, TextStyle>;

export const spacing = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;
export const radius = { s: 8, m: 12, l: 16, full: 999 } as const;

type Aliases = 'card' | 'muted' | 'faint' | 'primary' | 'primaryText' | 'danger';
export type Palette = Base & Record<Aliases,string>;
function adapt(p: Base): Palette {
  return {...p, card:p.surface, muted:p.textDim, faint:p.textFaint,
    primary:p.accent, primaryText:p.accent, danger:p.bad};
}
// 旧业务页的模块级样式读取同一份上游主题。
export const colors = new Proxy({} as Palette, {
  get(_, key: keyof Palette) { return adapt(currentPalette())[key]; },
});
export function useTheme() {
  const state = useUpstreamTheme();
  return {...state, colors:adapt(state.colors), spacing, radius};
}
export function cardStyle() {
  return { backgroundColor: colors.surface, borderRadius: radius.l, borderWidth: 1, borderColor: colors.border };
}

