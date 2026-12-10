export type AssetKind = 'fonts' | 'themes' | 'languages';

export interface AppState {
  font: string;
  theme: string;
  lang: string;
  size: number;
  ligatures: boolean;
  italic: boolean;
}

export interface Catalog {
  fonts: string[];
  themes: string[];
  languages: string[];
}

export interface RepoIndex {
  fonts: string[];
  themes: string[];
  languages: string[];
}

export interface FontManifest {
  id: string;
  name: string;
  stack: string;
  cssUrl?: string | null;
  credits?: string;
}

export interface FontInstallInput {
  id?: string;
  name: string;
  cssUrl?: string | null;
  fontFaceCss?: string | null;
  installed?: boolean;
}

export interface FontSpec {
  id: string;
  name: string;
  stack: string;
  cssUrl: string | null;
  fontFaceCss?: string | null;
  installed?: boolean;
  userAdded?: boolean;
  credits?: string;
}

export interface LanguageManifest {
  id: string;
  label: string;
  shikiLang: string;
  sample: string;
  summary?: string;
}

export interface ThemeTokenColorSettings {
  foreground?: string;
  background?: string;
  fontStyle?: string;
}

export interface ThemeTokenColor {
  name?: string;
  scope?: string | readonly string[];
  settings?: ThemeTokenColorSettings;
}

export interface RawTheme {
  name?: string;
  type?: 'light' | 'dark';
  bg?: string;
  fg?: string;
  background?: string;
  foreground?: string;
  colors?: Record<string, string | null>;
  colorReplacements?: Record<string, string>;
  tokenColors?: ThemeTokenColor[];
  settings?: ThemeTokenColor[];
  [key: string]: unknown;
}

export interface ShikiNormalizedTheme extends RawTheme {
  name: string;
  type: 'light' | 'dark';
  bg: string;
  fg: string;
  settings: ThemeTokenColor[];
  displayName?: string;
}

export interface StoredCustomTheme {
  id: string;
  theme: RawTheme;
}

export interface ThemeAddedInfo {
  id: string;
  name?: string;
  type?: 'light' | 'dark';
}

export interface AddOptions {
  fresh?: boolean;
}

export interface ShikiHighlighter {
  loadLanguage(lang: string): Promise<void>;
  loadTheme(theme: RawTheme): Promise<void>;
  codeToHtml(code: string, options: { lang: string; theme: string }): string;
  getTheme(name: string): ShikiNormalizedTheme;
}

export interface ShikiModule {
  createHighlighter(options: {
    themes: string[];
    langs: string[];
    engine: unknown;
  }): Promise<ShikiHighlighter>;
  createJavaScriptRegexEngine(): unknown;
  bundledThemes: Record<string, unknown>;
}
