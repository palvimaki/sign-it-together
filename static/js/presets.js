// Curated paper themes, inks, and occasion presets for Sign It Together

export const PAPER_THEMES = {
  cream: {
    id: 'cream',
    bg: '#FAF8F3',
    frame: '#DDD5C7',
    divider: '#D1C8B8',
    heading: '#26231F',
    subtitle: '#6A6258',
    body: '#3D3832',
    placeholder: 'rgba(128, 119, 106, 0.48)',
    isDark: false,
    defaultInk: '#1D232A',
  },
  linen: {
    id: 'linen',
    bg: '#FFFFFF',
    frame: '#E2E4E8',
    divider: '#D5D8DE',
    heading: '#1D2228',
    subtitle: '#646B75',
    body: '#363C44',
    placeholder: 'rgba(100, 107, 117, 0.45)',
    isDark: false,
    defaultInk: '#1B3252',
  },
  sage: {
    id: 'sage',
    bg: '#F3F6F2',
    frame: '#CED9CE',
    divider: '#BFCDBE',
    heading: '#1F3027',
    subtitle: '#54685D',
    body: '#32443A',
    placeholder: 'rgba(84, 104, 93, 0.45)',
    isDark: false,
    defaultInk: '#1E3A2F',
  },
  blush: {
    id: 'blush',
    bg: '#FBF5F2',
    frame: '#E6D6CF',
    divider: '#D9C5BC',
    heading: '#352623',
    subtitle: '#7A615B',
    body: '#4D3B37',
    placeholder: 'rgba(122, 97, 91, 0.45)',
    isDark: false,
    defaultInk: '#4B3626',
  },
};

export const INKS = [
  { hex: '#1D232A', key: 'ink.graphite' },
  { hex: '#1B3252', key: 'ink.navy' },
  { hex: '#1E3A2F', key: 'ink.forest' },
  { hex: '#4B3626', key: 'ink.sepia' },
];

export const OCCASIONS = [
  { id: 'farewell', icon: '🌿', theme: 'sage', bodyItalic: false, accent: '#2d3e38' },
  { id: 'birthday', icon: '✨', theme: 'blush', bodyItalic: false, accent: '#8c4a3c' },
  { id: 'wedding', icon: '🕊️', theme: 'cream', bodyItalic: true, accent: '#7c6b58' },
  { id: 'thankyou', icon: '💛', theme: 'linen', bodyItalic: false, accent: '#2c4a6b' },
  { id: 'sympathy', icon: '🕯️', theme: 'cream', bodyItalic: true, accent: '#4f4a43' },
  { id: 'blank', icon: '✒️', theme: 'linen', bodyItalic: false, accent: '#2d3e38' },
];

export const TEXT_SCALES = {
  small: 0.86,
  normal: 1.0,
  large: 1.15,
};

export function getTheme(id) {
  return PAPER_THEMES[id] || PAPER_THEMES.cream;
}
