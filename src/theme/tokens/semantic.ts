/**
 * Semantic tokens (SAP Fiori "semantic tokens").
 *
 * Every colour a component may use, by role, for each brand in light and dark
 * mode. Components read these through useTheme().tokens or useThemedStyles();
 * they never use reference palettes or hex literals. See docs/STYLE_GUIDE.md.
 *
 * Neutrals, status colours, fields and shadows are SAP Horizon for both brands,
 * so status meaning is identical whichever brand a user picks. Only the brand
 * group changes between brands.
 */
import {
  horizon,
  horizonAvatar,
  horizonChart,
  orange,
  ink,
} from './reference';
import { BRANDS, getBrandPack } from '../brandPack';

/** 'orange' or the id of the brand pack this build carries (src/theme/brandPack.ts). */
export type Brand = string;
export type Mode = 'light' | 'dark';
/** Alias kept for the theme slice and hook. */
export type ThemeMode = Mode;

export { BRANDS };

export interface StatusTokens {
  /** Text and icons on surfaces (4.5:1). */
  text: string;
  /** Indicators, bars and icons that sit beside a text label (3:1). */
  element: string;
  /** Tinted container behind status text. */
  background: string;
  /** Border of a status container or an invalid field. */
  border: string;
}

export interface DocumentTintTokens {
  /** Fill of the title tab and the summary card. */
  background: string;
  /** Titles and figures on the fill (4.5:1). */
  text: string;
  /** Labels and second lines on the fill (4.5:1). */
  textSecondary: string;
  /** Bars, dots and marks on the fill (3:1). */
  accent: string;
  /** The unfilled part of a bar on the fill. */
  track: string;
}

export interface ShadowToken {
  shadowColor: string;
  shadowOffset: { width: number; height: number };
  shadowOpacity: number;
  shadowRadius: number;
  /** Android elevation. */
  elevation: number;
}

export interface ThemeTokens {
  brandName: Brand;
  mode: Mode;
  background: {
    /** Screen background behind content (sapBackgroundColor). */
    base: string;
    /** Grouped list background, settings-style screens. */
    grouped: string;
    /** Shell: app bar and tab bar container. */
    shell: string;
  };
  surface: {
    /** Cards, list rows, sections (sapGroup_ContentBackground). */
    card: string;
    cardPressed: string;
    cardActive: string;
    /** Selected row (sapList_SelectionBackgroundColor). */
    selected: string;
    field: string;
    fieldReadOnly: string;
    /** Bottom sheets, dialogs, popovers. */
    sheet: string;
    header: string;
    tabBar: string;
    /** Inverse surface for snackbars and tooltips; pair with text.inverse. */
    inverse: string;
  };
  text: {
    primary: string;
    /** Labels, secondary lines, placeholders (sapContent_LabelColor). */
    secondary: string;
    placeholder: string;
    disabled: string;
    /** Text on an inverse (dark-in-light / light-in-dark) surface. */
    inverse: string;
    /** Required-field asterisk. */
    required: string;
  };
  icon: {
    primary: string;
    secondary: string;
  };
  border: {
    divider: string;
    separator: string;
    field: string;
    fieldFocus: string;
    button: string;
  };
  brand: {
    /** Primary button and emphasized fills. */
    fill: string;
    /** Text and icons on brand.fill. */
    onFill: string;
    fillPressed: string;
    /** Brand-coloured text, links, icons, selected tabs (4.5:1 on surfaces). */
    tint: string;
    /** Tinted backgrounds: selected chips, highlights. */
    subtle: string;
    subtleStrong: string;
    /** Secondary brand colour: decoration and borders only. */
    secondary: string;
    /** Text/icon variant of the secondary colour (4.5:1). */
    secondaryText: string;
  };
  /**
   * Brand mark (logo area on sign-in and lock screens). A pack may set its own colours,
   * for example a white panel in dark mode so a logo colour stays as designed.
   */
  brandMark: {
    panel: string;
    wordmark: string;
    rule: string;
    caption: string;
  };
  /** Filled destructive button (Fiori "Reject"/negative emphasized button). */
  destructive: {
    fill: string;
    onFill: string;
    fillPressed: string;
  };
  status: {
    negative: StatusTokens;
    critical: StatusTokens;
    positive: StatusTokens;
    informative: StatusTokens;
    neutral: StatusTokens;
  };
  /** Card colour of a document's details screen, by document type. Never a status. */
  documentTint: {
    grn: DocumentTintTokens;
    dispatch: DocumentTintTokens;
    invoice: DocumentTintTokens;
  };
  /** Switches, sliders and similar controls. */
  control: {
    /** Switch thumb and slider knob. */
    thumb: string;
    /** Switch track when off (3:1 on surfaces). Track on is brand.fill. */
    trackOff: string;
  };
  interaction: {
    /** Keyboard/accessibility focus ring. */
    focus: string;
    focusWidth: number;
    /** Overlay drawn over a pressed element. */
    pressedOverlay: string;
    /** Opacity of disabled controls (sapContent_DisabledOpacity). */
    disabledOpacity: number;
  };
  overlay: {
    /** Dimming behind dialogs and sheets. */
    scrim: string;
    /** Text and icons on images and brand headers. */
    onImage: string;
    /** Translucent button background on brand headers. */
    onBrandSubtle: string;
    /** Full-screen photo viewer backdrop (the one place pure black is used). */
    imageBackdrop: string;
  };
  /**
   * Tables (style guide §13.7). A shadow does not show on the dark page, so a table card has an
   * outline, and its heading row is lighter than the rows in dark mode, not darker.
   */
  table: {
    /** 1 dp line around a table card and around a table inside an open row. */
    outline: string;
    /** Heading row fill and its text (4.5:1). */
    headerFill: string;
    headerText: string;
    /** Between body rows. */
    divider: string;
    /** Under the heading row, above the totals row, and under an open row's details. */
    separator: string;
    /**
     * An open row and its details, and other sections set into a table card (the invoice form's
     * group pricing). Text and icons keep 4.5:1 on it; the dark heading fill is too light for labels.
     */
    insetFill: string;
    /**
     * The name of a group above its lines: the customer's band in the one-line views (WH-673). Not the opened line's
     * tint, the heading fill or a status background; the same for every brand. `text.primary` keeps 4.5:1 on it.
     */
    groupFill: string;
    /** The bar at the start of an open row and its details, and the open row's chevron. */
    accent: string;
  };
  /** Elevation levels 0-4 (Fiori: 0 headers, 1 raised rows, 2 cards, 3 toasts/menus, 4 popovers/sheets). */
  shadow: [ShadowToken, ShadowToken, ShadowToken, ShadowToken, ShadowToken];
  chart: readonly string[];
  avatar: readonly string[];
  /** Status bar icon style for this mode. */
  statusBarStyle: 'dark-content' | 'light-content';
}

function shadows(mode: Mode): ThemeTokens['shadow'] {
  const color = mode === 'light' ? horizon.light.shadowColor : horizon.dark.shadowColor;
  const k = mode === 'light' ? 1 : 2; // dark surfaces need stronger shadows to separate
  const level = (y: number, radius: number, opacity: number, elevation: number): ShadowToken => ({
    shadowColor: color,
    shadowOffset: { width: 0, height: y },
    shadowOpacity: Math.min(opacity * k, 0.6),
    shadowRadius: radius,
    elevation,
  });
  return [
    level(0, 0, 0, 0),
    level(1, 2, 0.12, 1),
    level(2, 6, 0.16, 3),
    level(6, 16, 0.2, 8),
    level(10, 30, 0.25, 16),
  ];
}

function brandGroup(brand: Brand, mode: Mode): ThemeTokens['brand'] {
  if (brand === 'orange') {
    return mode === 'light'
      ? {
          fill: orange[600],
          onFill: ink,
          fillPressed: orange[700],
          tint: orange[800],
          subtle: orange[50],
          subtleStrong: orange[200],
          secondary: orange.secondary,
          secondaryText: orange[900],
        }
      : {
          fill: orange[500],
          onFill: ink,
          fillPressed: orange[600],
          tint: orange[500],
          subtle: orange.darkSubtle,
          subtleStrong: orange.darkSubtleStrong,
          secondary: orange.secondary,
          secondaryText: orange.secondary,
        };
  }
  const pack = getBrandPack(brand);
  // A brand this build does not have reads as Orange.
  if (!pack) return brandGroup('orange', mode);
  const { fill, onFill, fillPressed, tint, subtle, subtleStrong, secondary, secondaryText } = pack[mode];
  return { fill, onFill, fillPressed, tint, subtle, subtleStrong, secondary, secondaryText };
}

/** Build the complete token set for one brand and mode. */
export function buildTokens(brand: Brand, mode: Mode): ThemeTokens {
  const h = mode === 'light' ? horizon.light : horizon.dark;
  const light = mode === 'light';
  return {
    brandName: brand,
    mode,
    background: { base: h.background, grouped: light ? '#F2F2F7' : h.background, shell: h.shell },
    surface: {
      card: h.surface,
      cardPressed: h.surfaceHover,
      cardActive: h.surfaceActive,
      selected: h.selection,
      field: h.field,
      fieldReadOnly: h.fieldReadOnly,
      sheet: h.surface,
      header: h.surface,
      tabBar: h.surface,
      inverse: h.text,
    },
    text: {
      primary: h.text,
      secondary: h.label,
      placeholder: h.label,
      disabled: h.disabledText,
      inverse: h.contrastText,
      required: h.required,
    },
    icon: { primary: h.text, secondary: h.iconNonInteractive },
    border: {
      divider: h.divider,
      separator: h.toolbarSeparator,
      field: h.fieldBorder,
      fieldFocus: h.focus,
      button: h.buttonBorder,
    },
    brand: { ...brandGroup(brand, mode) },
    brandMark:
      getBrandPack(brand)?.[mode].mark ?? {
        panel: 'transparent',
        wordmark: brandGroup(brand, mode).tint,
        rule: brandGroup(brand, mode).secondary,
        caption: brandGroup(brand, mode).secondaryText,
      },
    // Horizon's element red (#F53232) gives white text only 3.9:1, so the filled
    // button uses the negative text colour in light mode and dark ink on red in dark mode.
    destructive: light
      ? { fill: h.negative.text, onFill: '#FFFFFF', fillPressed: '#8A0606' }
      : { fill: h.negative.text, onFill: ink, fillPressed: '#FF8A8A' },
    status: {
      negative: { ...h.negative },
      critical: { ...h.critical },
      positive: { ...h.positive },
      informative: { ...h.informative },
      neutral: { ...h.neutral },
    },
    documentTint: {
      grn: { ...h.document.grn },
      dispatch: { ...h.document.dispatch },
      invoice: { ...h.document.invoice },
    },
    control: {
      thumb: '#FFFFFF',
      trackOff: light ? '#788FA6' : '#8396A8',
    },
    interaction: {
      focus: h.focus,
      focusWidth: 2,
      pressedOverlay: light ? 'rgba(19,30,41,0.08)' : 'rgba(245,246,247,0.12)',
      disabledOpacity: 0.4,
    },
    overlay: {
      scrim: h.blockLayer,
      onImage: '#FFFFFF',
      onBrandSubtle: light ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.12)',
      imageBackdrop: '#000000',
    },
    // Dark: #4A5868 is 2.2:1 on the card and 2.5:1 on the page; Horizon's divider (#2E3742)
    // is 1.3:1 and could not be seen. The label grey is only 4.1:1 on the heading fill.
    table: light
      ? {
          outline: h.divider,
          headerFill: h.shell,
          headerText: h.label,
          divider: h.divider,
          separator: h.toolbarSeparator,
          // Not the page colour (#F5F6F7): an open panel in a white card must not read as a hole.
          insetFill: '#F0F3F6',
          groupFill: '#DCE8F5',
          accent: brandGroup(brand, mode).tint,
        }
      : {
          outline: '#4A5868',
          headerFill: h.surfaceActive,
          headerText: h.neutral.text,
          divider: h.toolbarSeparator,
          separator: '#4A5868',
          insetFill: h.fieldReadOnly,
          groupFill: '#22384F',
          accent: brandGroup(brand, mode).tint,
        },
    shadow: shadows(mode),
    chart: light ? horizonChart.light : horizonChart.dark,
    avatar: light ? horizonAvatar.light : horizonAvatar.dark,
    statusBarStyle: light ? 'dark-content' : 'light-content',
  };
}

const cache = new Map<string, ThemeTokens>();
/** Memoised buildTokens: the same object for the same brand and mode. */
export function getTokens(brand: Brand, mode: Mode): ThemeTokens {
  const key = `${brand}:${mode}`;
  let tokens = cache.get(key);
  if (!tokens) {
    tokens = buildTokens(brand, mode);
    cache.set(key, tokens);
  }
  return tokens;
}
