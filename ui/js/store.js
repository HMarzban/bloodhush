/**
 * Canonical Reactive AppStateSnapshot Store
 * Synced 100% verbatim with Blood `packages/core_protocol/src/protocol.blood`.
 * Includes all 38 verified TinyASR `.tzf.gz` packs + 94+ explicit language/script/dialect variants + AsrConfig.
 */

import { BRAND } from "./brand.js";

export const HUD_PRESETS = [
  {
    id: "glass-pill",
    name: "Floating Glass Pill",
    footprint: "410 × 48 px",
    tagline: "Machined obsidian capsule with acoustic rim energy, two-pass preview, EOU bar, and profile pill.",
  },
  {
    id: "notch-island",
    name: "Dynamic Notch / Island",
    footprint: "468 × 46 px",
    tagline: "Bezel-hugging top-edge island with expandable live transcript tray and acoustic bottom hairline.",
  },
  {
    id: "kinetic-orb",
    name: "Kinetic Waveform Orb",
    footprint: "80 × 80 px",
    tagline: "Concentric polar acoustic orb with smooth Bezier FFT ring and hover/focus radial drawer.",
  },
  {
    id: "caption-bar",
    name: "Bottom Caption Bar",
    footprint: "710 × 78 px",
    tagline: "Studio broadcast two-line caption strip with finalized vs italic-tail hierarchy and EOU micro-bar.",
  },
  {
    id: "studio-dock",
    name: "Mini-Studio Dock",
    footprint: "464 × 188 px",
    tagline: "Proportioned pinned studio panel with precision spectrum strip and scrollable live transcript.",
  },
  {
    id: "stealth",
    name: "Stealth / Tray-Only",
    footprint: "0 × 0 px",
    tagline: "Zero floating overlay chrome — menu-bar tray pulse and subtle acoustic earcons only.",
  },
];

export const CUSTOM_HUD_STORAGE_KEY = "bloodhush.customHud";

export const CUSTOM_BASE_TO_PRESET = Object.freeze({
  pill: "glass-pill",
  island: "notch-island",
  orb: "kinetic-orb",
  bar: "caption-bar",
  dock: "studio-dock",
});

export const DEFAULT_CUSTOM_HUD = Object.freeze({
  version: 1,
  base: "pill",
  radius: 14,
  opacity: 0.92,
  blur: 18,
  border: "acoustic-glow",
  waveform: "bars",
  accentHue: 351,
  modules: Object.freeze({
    preview: true,
    eou: true,
    profile: true,
    lang: true,
    timer: true,
    actions: true,
  }),
});

const VALID_CUSTOM_BASES = new Set(["pill", "island", "orb", "bar", "dock"]);
const VALID_CUSTOM_BORDERS = new Set(["hairline", "acoustic-glow", "double", "none"]);
const VALID_CUSTOM_WAVEFORMS = new Set(["bars", "mirror", "orb", "stepped-vu", "minimal-dot"]);

export function sanitizeCustomHud(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const mods = src.modules && typeof src.modules === "object" ? src.modules : {};
  const clamp = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return {
    version: 1,
    base: VALID_CUSTOM_BASES.has(src.base) ? src.base : DEFAULT_CUSTOM_HUD.base,
    radius: Math.round(clamp(src.radius, 0, 32, DEFAULT_CUSTOM_HUD.radius)),
    opacity: Math.round(clamp(src.opacity, 0.55, 1, DEFAULT_CUSTOM_HUD.opacity) * 100) / 100,
    blur: Math.round(clamp(src.blur, 0, 32, DEFAULT_CUSTOM_HUD.blur)),
    border: VALID_CUSTOM_BORDERS.has(src.border) ? src.border : DEFAULT_CUSTOM_HUD.border,
    waveform: VALID_CUSTOM_WAVEFORMS.has(src.waveform) ? src.waveform : DEFAULT_CUSTOM_HUD.waveform,
    accentHue: Math.round(clamp(src.accentHue, 0, 360, DEFAULT_CUSTOM_HUD.accentHue)),
    modules: {
      preview: typeof mods.preview === "boolean" ? mods.preview : true,
      eou: typeof mods.eou === "boolean" ? mods.eou : true,
      profile: typeof mods.profile === "boolean" ? mods.profile : true,
      lang: typeof mods.lang === "boolean" ? mods.lang : true,
      timer: typeof mods.timer === "boolean" ? mods.timer : true,
      actions: typeof mods.actions === "boolean" ? mods.actions : true,
    },
  };
}

/* --------------------------------------------------------------------------
   Accent contrast resolver (WCAG 2.2 AA). Shared by the Studio accent, the Custom HUD and the hue
   swatches, so a swatch always shows exactly the colour that gets painted.
   -------------------------------------------------------------------------- */
function hslToRgb(h, s, l) {
  const sat = s / 100;
  const lig = l / 100;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return 255 * (lig - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const WHITE = [255, 255, 255];
const NEAR_BLACK = [10, 10, 10];
const AA_TARGET = 4.6; // 4.5:1 plus headroom for 8-bit rounding

/**
 * Resolve a hue into a fill, an on-fill ink and a text ink that all pass AA.
 * `isLight` selects the paper ramp; the island HUD always passes false because it stays obsidian.
 */
export function resolveAccent(hue, sat, lightness, isLight) {
  const h = Number.isFinite(Number(hue)) ? Math.max(0, Math.min(360, Math.round(Number(hue)))) : 351;
  const s = Math.max(30, Math.min(95, Math.round(sat)));
  let l = isLight
    ? Math.max(28, Math.min(44, Math.round(lightness)))
    : Math.max(46, Math.min(62, Math.round(lightness)));

  // Darken until one of the two inks reads on the fill
  while (l > 20 && Math.max(contrastRatio(hslToRgb(h, s, l), WHITE), contrastRatio(hslToRgb(h, s, l), NEAR_BLACK)) < AA_TARGET) l--;
  const fill = hslToRgb(h, s, l);
  const onAccent = contrastRatio(fill, WHITE) >= AA_TARGET ? "#ffffff" : "#0a0a0a";

  // Text ink is checked on the least favourable surface: subtle background tinted by the accent itself
  const base = isLight ? [230, 225, 214] : [28, 28, 28];
  const tint = isLight ? 0.08 : 0.14;
  const worst = base.map((v, i) => fill[i] * tint + v * (1 - tint));
  let inkL = isLight ? 40 : 62;
  while (inkL > 8 && inkL < 92 && contrastRatio(hslToRgb(h, s, inkL), worst) < AA_TARGET) inkL += isLight ? -1 : 1;

  const hoverShift = onAccent === "#ffffff" ? "-6%" : "6%";
  return { h, s, l, onAccent, hoverShift, fill: `hsl(${h} ${s}% ${l}%)`, ink: `hsl(${h} ${s}% ${inkL}%)` };
}

/** Custom HUD accents use a fixed saturation/lightness ramp; only the hue is user-controlled. */
export function resolveCustomHudAccent(hue, isLight) {
  return resolveAccent(hue, 76, isLight ? 40 : 50, isLight);
}

/** Every value `ui.theme` may hold. "system" follows the OS; "light" is the only light-polarity theme. */
const THEMES = new Set(["system", "light", "dark", "oled", "blood", "cyberpunk"]);

/** Saturation/lightness the Studio hue slider requests (then clamped by resolveAccent). */
export const STUDIO_HUE_SL = Object.freeze({ s: 78, l: 52 });

export function exportCustomHudJson(config) {
  return JSON.stringify(sanitizeCustomHud(config), null, 2);
}

export function loadCustomHudState() {
  try {
    const raw = window.localStorage?.getItem(CUSTOM_HUD_STORAGE_KEY);
    if (!raw) return { enabled: false, config: sanitizeCustomHud(DEFAULT_CUSTOM_HUD) };
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "config" in parsed) {
      return { enabled: Boolean(parsed.enabled), config: sanitizeCustomHud(parsed.config) };
    }
    return { enabled: true, config: sanitizeCustomHud(parsed) };
  } catch {
    return { enabled: false, config: sanitizeCustomHud(DEFAULT_CUSTOM_HUD) };
  }
}

export function saveCustomHudState(customHud) {
  try {
    const clean = { enabled: Boolean(customHud?.enabled), config: sanitizeCustomHud(customHud?.config) };
    window.localStorage?.setItem(CUSTOM_HUD_STORAGE_KEY, JSON.stringify(clean));
  } catch { /* storage unavailable */ }
}

export const PACK_REGIONS = [
  { id: "all", label: "All" },
  { id: "installed", label: "Installed" },
  { id: "europe", label: "Europe" },
  { id: "mena", label: "MENA & RTL" },
  { id: "east_se_asia", label: "East & SE Asia" },
  { id: "south_africa", label: "South Asia & Africa" },
  { id: "central_asia", label: "Central Asia & Caucasus" },
];

const PACK_REGION_MAP = {
  "en-ru-uk": "europe",
  "en-es-it-pt": "europe",
  "fr-de": "europe",
  "nl-sv-no-da-is-af": "europe",
  "pl-cs-sk": "europe",
  "bg-sr-hr-bs-sl-mk": "europe",
  "hu-fi-et": "europe",
  "ro-sq": "europe",
  "lt-lv": "europe",
  el: "europe",
  be: "europe",
  "tr-az": "mena",
  ar: "mena",
  he: "mena",
  fa: "mena",
  "en-fa": "mena",
  ku: "mena",
  "ka-hy": "central_asia",
  uz: "central_asia",
  "kk-ky": "central_asia",
  "tt-ba": "central_asia",
  tg: "central_asia",
  tk: "central_asia",
  mn: "central_asia",
  zh: "east_se_asia",
  yue: "east_se_asia",
  ja: "east_se_asia",
  ko: "east_se_asia",
  vi: "east_se_asia",
  "id-ms": "east_se_asia",
  "th-lo": "east_se_asia",
  "en-km": "east_se_asia",
  my: "east_se_asia",
  "hi-mr-ur": "south_africa",
  bn: "south_africa",
  "gu-bn-pa-si-or-as": "south_africa",
  "ta-te-kn-ml": "south_africa",
  am: "south_africa",
};

export function getPackRegion(pack) {
  if (!pack) return "europe";
  if (PACK_REGION_MAP[pack.id]) return PACK_REGION_MAP[pack.id];
  return pack.rtl ? "mena" : "europe";
}

export const ACCENT_PRESETS = [
  { id: "ember",   name: "Blood Crimson", hex: "#dc1f3a" },
  { id: "crimson", name: "Bright Scarlet", hex: "#f43f5e" },
  { id: "cobalt",  name: "Signal Cobalt", hex: "#2d7ff9" },
  { id: "amber",   name: "Warm Paper",    hex: "#d1bc8c" },
  { id: "emerald", name: "Signal Mint",   hex: "#1e9e6e" },
  { id: "violet",  name: "Iris Violet",   hex: "#7c3aed" },
];

export const CORE_MODELS = [
  {
    id: "silero_vad",
    filename: "silero_vad.onnx.gz",
    name: "Speech Detection",
    purpose: "Hears where speech begins and ends. Always needed",
    sizeBytes: 1936861,
    sha256: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
  },
  {
    id: "tinylid",
    filename: "tinylid.bin.gz",
    name: "Language Detection",
    purpose: "Finds out which language is spoken",
    sizeBytes: 3877996,
    sha256: "40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876",
  },
  {
    id: "tinypar",
    filename: "tinypar.tpar.gz",
    name: "Punctuation",
    purpose: "Adds punctuation and paragraphs",
    sizeBytes: 714826,
    sha256: "cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50",
  },
];

export const TINYASR_PACKS = [
  { id: "en-ru-uk", filename: "en-ru-uk.tzf.gz", sizeBytes: 33400935, languages: ["en", "ru", "uk"], nameEn: "English, Russian, Ukrainian", nameNative: "English · Русский · Українська", rtl: false, sha256: "5215d4e6c90b9c11", status: "installed", pinnedInRam: true, sha256Verified: true, legacy: false },
  { id: "en-es-it-pt", filename: "en-es-it-pt.tzf.gz", sizeBytes: 32201841, languages: ["es", "it", "pt", "en"], nameEn: "Spanish, Italian, Portuguese (+EN)", nameNative: "Español · Italiano · Português", rtl: false, sha256: "7f2dcfcf16abd076", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "fr-de", filename: "fr-de.tzf.gz", sizeBytes: 32274593, languages: ["fr", "de"], nameEn: "French, German", nameNative: "Français · Deutsch", rtl: false, sha256: "bad824503ae2250a", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "nl-sv-no-da-is-af", filename: "nl-sv-no-da-is-af.tzf.gz", sizeBytes: 38278216, languages: ["nl", "sv", "no-Bokmål", "no-Nynorsk", "da", "is", "af"], nameEn: "Dutch, Swedish, Norwegian (Bokmål/Nynorsk), Danish, Icelandic, Afrikaans", nameNative: "Nederlands · Svenska · Norsk · Dansk · Íslenska", rtl: false, sha256: "f3953e13b986071c", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "pl-cs-sk", filename: "pl-cs-sk.tzf.gz", sizeBytes: 31813763, languages: ["pl", "cs", "sk"], nameEn: "Polish, Czech, Slovak", nameNative: "Polski · Čeština · Slovenčina", rtl: false, sha256: "66ecf9a7b787e9dc", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "bg-sr-hr-bs-sl-mk", filename: "bg-sr-hr-bs-sl-mk.tzf.gz", sizeBytes: 36792910, languages: ["bg", "sr", "sr_latn", "hr", "bs", "sl", "mk"], nameEn: "Bulgarian, Serbian (Cyrl/Latn), Croatian, Bosnian, Slovenian, Macedonian", nameNative: "Български · Српски · Hrvatski · Slovenščina", rtl: false, sha256: "5a0818f8129b4ca0", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "hu-fi-et", filename: "hu-fi-et.tzf.gz", sizeBytes: 37774766, languages: ["hu", "fi", "et"], nameEn: "Hungarian, Finnish, Estonian", nameNative: "Magyar · Suomi · Eesti", rtl: false, sha256: "1a9748a89206e1dd", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "ro-sq", filename: "ro-sq.tzf.gz", sizeBytes: 36809390, languages: ["ro", "sq"], nameEn: "Romanian, Albanian", nameNative: "Română · Shqip", rtl: false, sha256: "3ded1e7a2330cf38", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "lt-lv", filename: "lt-lv.tzf.gz", sizeBytes: 36807639, languages: ["lt", "lv"], nameEn: "Lithuanian, Latvian", nameNative: "Lietuvių · Latviešu", rtl: false, sha256: "908d833e27a77289", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "el", filename: "el.tzf.gz", sizeBytes: 35845004, languages: ["el"], nameEn: "Greek", nameNative: "Ελληνικά", rtl: false, sha256: "d3f8672c1908d2bc", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "be", filename: "be.tzf.gz", sizeBytes: 36771925, languages: ["be"], nameEn: "Belarusian", nameNative: "Беларуская", rtl: false, sha256: "550c75a2e67f7d9a", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "tr-az", filename: "tr-az.tzf.gz", sizeBytes: 31313496, languages: ["tr", "az"], nameEn: "Turkish, Azerbaijani", nameNative: "Türkçe · Azərbaycan", rtl: false, sha256: "8c24de3262e4615c", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "ar", filename: "ar.tzf.gz", sizeBytes: 31288180, languages: ["ar", "ar-EG", "ar-Levantine", "ar-Gulf", "ar-IQ", "ar-MA", "ar-DZ", "ar-TN", "ar-LY", "ar-SD", "ar-YE", "ar-MR"], nameEn: "Arabic (MSA + 11 Regional Dialects)", nameNative: "العربية (فصحى · مصري · شامي · خليجي…)", rtl: true, sha256: "ab77dcb6a17fd2b4", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "he", filename: "he.tzf.gz", sizeBytes: 37799563, languages: ["he"], nameEn: "Hebrew", nameNative: "עברית", rtl: true, sha256: "dcda824d137c6908", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "fa", filename: "fa.tzf.gz", sizeBytes: 35815690, languages: ["fa"], nameEn: "Persian (Zapformer v2, ZWNJ-preserving)", nameNative: "فارسی", rtl: true, sha256: "88dce8f9af55e337", status: "installed", pinnedInRam: false, sha256Verified: true, legacy: false },
  { id: "en-fa", filename: "en-fa.tzf.gz", sizeBytes: 30111631, languages: ["en", "fa"], nameEn: "English + Persian (Legacy v1)", nameNative: "English · فارسی (نسخه ۱)", rtl: true, sha256: "026ec5da9f9eede7", status: "available", pinnedInRam: false, sha256Verified: false, legacy: true },
  { id: "ku", filename: "ku.tzf.gz", sizeBytes: 36787158, languages: ["ku-Kurmanji", "ku-Sorani"], nameEn: "Kurdish (Kurmanji & Sorani)", nameNative: "Kurdî (Kurmancî) · کوردی (سۆرانی)", rtl: true, sha256: "142e1985f19571e7", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "ka-hy", filename: "ka-hy.tzf.gz", sizeBytes: 36813389, languages: ["ka", "hy"], nameEn: "Georgian, Armenian", nameNative: "ქართული · Հայերեն", rtl: false, sha256: "28977ea8f4dae349", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "uz", filename: "uz.tzf.gz", sizeBytes: 34192838, languages: ["uz-Latn", "uz-Latin-Russian", "uz-Cyrl"], nameEn: "Uzbek (Latin, Latin-Russian, Cyrillic)", nameNative: "Oʻzbek · Ўзбек", rtl: false, sha256: "28593eb4d9490707", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "kk-ky", filename: "kk-ky.tzf.gz", sizeBytes: 37766858, languages: ["kk", "ky"], nameEn: "Kazakh, Kyrgyz", nameNative: "Қазақша · Кыргызча", rtl: false, sha256: "9af0bc3bb49824d7", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "tt-ba", filename: "tt-ba.tzf.gz", sizeBytes: 37754681, languages: ["tt", "ba"], nameEn: "Tatar, Bashkir", nameNative: "Татарча · Башҡортса", rtl: false, sha256: "3417ec872ce7cd9f", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "tg", filename: "tg.tzf.gz", sizeBytes: 36742394, languages: ["tg"], nameEn: "Tajik", nameNative: "Тоҷикӣ", rtl: false, sha256: "362f72d70df36b7c", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "tk", filename: "tk.tzf.gz", sizeBytes: 36778359, languages: ["tk"], nameEn: "Turkmen", nameNative: "Türkmençe", rtl: false, sha256: "17c8a03f92f6a80f", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "mn", filename: "mn.tzf.gz", sizeBytes: 36715471, languages: ["mn"], nameEn: "Mongolian", nameNative: "Монгол", rtl: false, sha256: "4ad0c074a4996f2e", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "zh", filename: "zh.tzf.gz", sizeBytes: 37248428, languages: ["zh-Hans", "zh-Hant"], nameEn: "Chinese (Simplified & Traditional)", nameNative: "中文 (简体 / 繁體)", rtl: false, sha256: "533cd1ccf30fc6f4", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "yue", filename: "yue.tzf.gz", sizeBytes: 39728127, languages: ["yue"], nameEn: "Cantonese", nameNative: "粵語", rtl: false, sha256: "8e7cce5aed5c5469", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "ja", filename: "ja.tzf.gz", sizeBytes: 38764152, languages: ["ja", "ja-Hira", "ja-Kana"], nameEn: "Japanese (Kanji, Hiragana, Katakana)", nameNative: "日本語 (漢字 · ひらがな · カタカナ)", rtl: false, sha256: "a45ae9ceefd835f4", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "ko", filename: "ko.tzf.gz", sizeBytes: 37771646, languages: ["ko"], nameEn: "Korean", nameNative: "한국어", rtl: false, sha256: "90628502ceb88b0d", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "vi", filename: "vi.tzf.gz", sizeBytes: 36794068, languages: ["vi"], nameEn: "Vietnamese", nameNative: "Tiếng Việt", rtl: false, sha256: "57435cb0ccc03aab", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "id-ms", filename: "id-ms.tzf.gz", sizeBytes: 31307736, languages: ["id", "ms"], nameEn: "Indonesian, Malay", nameNative: "Bahasa Indonesia · Melayu", rtl: false, sha256: "5f4dc3a9a59b4ffb", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "th-lo", filename: "th-lo.tzf.gz", sizeBytes: 36804870, languages: ["th", "lo"], nameEn: "Thai, Lao", nameNative: "ไทย · ລາວ", rtl: false, sha256: "0293cfe94a3a344c", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "en-km", filename: "en-km.tzf.gz", sizeBytes: 30127841, languages: ["km", "en"], nameEn: "Khmer (+EN)", nameNative: "ភាសាខ្មែរ", rtl: false, sha256: "3c967ecf85208ef8", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "my", filename: "my.tzf.gz", sizeBytes: 35838550, languages: ["my"], nameEn: "Burmese", nameNative: "မြန်မာဘာသာ", rtl: false, sha256: "d0deec7b8c745e5f", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "hi-mr-ur", filename: "hi-mr-ur.tzf.gz", sizeBytes: 31845582, languages: ["hi", "hi-Deva", "mr", "mr-Deva", "ur"], nameEn: "Hindi (Roman/Deva), Marathi (Roman/Deva), Urdu", nameNative: "हिन्दी · मराठी · اردو", rtl: true, sha256: "e3e961db0dfb0fc7", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "bn", filename: "bn.tzf.gz", sizeBytes: 35834382, languages: ["bn"], nameEn: "Bengali (Dedicated High-Accuracy)", nameNative: "বাংলা", rtl: false, sha256: "acf676cdf33b9707", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "gu-bn-pa-si-or-as", filename: "gu-bn-pa-si-or-as.tzf.gz", sizeBytes: 38290793, languages: ["gu", "bn", "pa", "si", "or", "as"], nameEn: "Gujarati, Bengali, Punjabi, Sinhala, Odia, Assamese", nameNative: "ગુજરાતી · ਪੰਜਾਬੀ · සිංහල · ଓଡ଼ିଆ", rtl: false, sha256: "5199fb8981ed0197", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "ta-te-kn-ml", filename: "ta-te-kn-ml.tzf.gz", sizeBytes: 38749394, languages: ["ta", "te", "kn", "ml"], nameEn: "Tamil, Telugu, Kannada, Malayalam", nameNative: "தமிழ் · తెలుగు · ಕನ್ನಡ · മലയാളം", rtl: false, sha256: "650a602c38c3472f", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
  { id: "am", filename: "am.tzf.gz", sizeBytes: 36730123, languages: ["am"], nameEn: "Amharic", nameNative: "አማርኛ", rtl: false, sha256: "51a75b6df8bdc1b1", status: "available", pinnedInRam: false, sha256Verified: false, legacy: false },
];

const LANG_META = {
  en: ["English", "English", false, false],
  ru: ["Russian", "Русский", false, false],
  uk: ["Ukrainian", "Українська", false, false],
  es: ["Spanish", "Español", false, false],
  it: ["Italian", "Italiano", false, false],
  pt: ["Portuguese", "Português", false, false],
  fr: ["French", "Français", false, false],
  de: ["German", "Deutsch", false, false],
  nl: ["Dutch", "Nederlands", false, false],
  sv: ["Swedish", "Svenska", false, false],
  "no-Bokmål": ["Norwegian (Bokmål)", "Norsk Bokmål", false, true],
  "no-Nynorsk": ["Norwegian (Nynorsk)", "Norsk Nynorsk", false, true],
  da: ["Danish", "Dansk", false, false],
  is: ["Icelandic", "Íslenska", false, false],
  af: ["Afrikaans", "Afrikaans", false, false],
  pl: ["Polish", "Polski", false, false],
  cs: ["Czech", "Čeština", false, false],
  sk: ["Slovak", "Slovenčina", false, false],
  bg: ["Bulgarian", "Български", false, false],
  sr: ["Serbian (Cyrillic)", "Српски", false, false],
  sr_latn: ["Serbian (Latin)", "Srpski (Latinica)", false, true],
  hr: ["Croatian", "Hrvatski", false, false],
  bs: ["Bosnian", "Bosanski", false, false],
  sl: ["Slovenian", "Slovenščina", false, false],
  mk: ["Macedonian", "Македонски", false, false],
  hu: ["Hungarian", "Magyar", false, false],
  fi: ["Finnish", "Suomi", false, false],
  et: ["Estonian", "Eesti", false, false],
  ro: ["Romanian", "Română", false, false],
  sq: ["Albanian", "Shqip", false, false],
  lt: ["Lithuanian", "Lietuvių", false, false],
  lv: ["Latvian", "Latviešu", false, false],
  el: ["Greek", "Ελληνικά", false, false],
  be: ["Belarusian", "Беларуская", false, false],
  tr: ["Turkish", "Türkçe", false, false],
  az: ["Azerbaijani", "Azərbaycan", false, false],
  ar: ["Arabic (MSA)", "العربية الفصحى", true, false],
  "ar-EG": ["Arabic (Egyptian)", "العربية المصرية", true, true],
  "ar-Levantine": ["Arabic (Levantine)", "العربية الشامية", true, true],
  "ar-Gulf": ["Arabic (Gulf)", "العربية الخليجية", true, true],
  "ar-IQ": ["Arabic (Iraqi)", "العربية العراقية", true, true],
  "ar-MA": ["Arabic (Moroccan)", "الدارجة المغربية", true, true],
  "ar-DZ": ["Arabic (Algerian)", "الدارجة الجزائرية", true, true],
  "ar-TN": ["Arabic (Tunisian)", "التونسية", true, true],
  "ar-LY": ["Arabic (Libyan)", "الليبية", true, true],
  "ar-SD": ["Arabic (Sudanese)", "السودانية", true, true],
  "ar-YE": ["Arabic (Yemeni)", "اليمنية", true, true],
  "ar-MR": ["Arabic (Mauritanian)", "الحسانية", true, true],
  he: ["Hebrew", "עברית", true, false],
  fa: ["Persian (v2 ZWNJ)", "فارسی", true, false],
  "ku-Kurmanji": ["Kurdish (Kurmanji)", "Kurdî (Kurmancî)", false, true],
  "ku-Sorani": ["Kurdish (Sorani)", "کوردی (سۆرانی)", true, true],
  ka: ["Georgian", "ქართული", false, false],
  hy: ["Armenian", "Հայերեն", false, false],
  "uz-Latn": ["Uzbek (Latin)", "Oʻzbek (Lotin)", false, true],
  "uz-Latin-Russian": ["Uzbek (Latin + Russian)", "Oʻzbek (Lotin-Rus)", false, true],
  "uz-Cyrl": ["Uzbek (Cyrillic)", "Ўзбек (Кирилл)", false, true],
  kk: ["Kazakh", "Қазақша", false, false],
  ky: ["Kyrgyz", "Кыргызча", false, false],
  tt: ["Tatar", "Татарча", false, false],
  ba: ["Bashkir", "Башҡортса", false, false],
  tg: ["Tajik", "Тоҷикӣ", false, false],
  tk: ["Turkmen", "Türkmençe", false, false],
  mn: ["Mongolian", "Монгол", false, false],
  "zh-Hans": ["Chinese (Simplified)", "中文 (简体)", false, true],
  "zh-Hant": ["Chinese (Traditional)", "中文 (繁體)", false, true],
  yue: ["Cantonese", "粵語", false, false],
  ja: ["Japanese (Standard)", "日本語", false, false],
  "ja-Hira": ["Japanese (Hiragana)", "日本語 (ひらがな)", false, true],
  "ja-Kana": ["Japanese (Katakana)", "日本語 (カタカナ)", false, true],
  ko: ["Korean", "한국어", false, false],
  vi: ["Vietnamese", "Tiếng Việt", false, false],
  id: ["Indonesian", "Bahasa Indonesia", false, false],
  ms: ["Malay", "Bahasa Melayu", false, false],
  th: ["Thai", "ไทย", false, false],
  lo: ["Lao", "ລາວ", false, false],
  km: ["Khmer", "ភាសាខ្មែរ", false, false],
  my: ["Burmese", "မြန်မာဘာသာ", false, false],
  hi: ["Hindi", "हिन्दी", false, false],
  "hi-Deva": ["Hindi (Devanagari)", "हिन्दी (देवनागरी)", false, true],
  mr: ["Marathi", "मराठी", false, false],
  "mr-Deva": ["Marathi (Devanagari)", "मराठी (देवनागरी)", false, true],
  ur: ["Urdu", "اردو", true, false],
  bn: ["Bengali", "বাংলা", false, false],
  gu: ["Gujarati", "ગુજરાતી", false, false],
  pa: ["Punjabi", "ਪੰਜਾਬੀ", false, false],
  si: ["Sinhala", "සිංහල", false, false],
  or: ["Odia", "ଓଡ଼ିଆ", false, false],
  as: ["Assamese", "অসমীয়া", false, false],
  ta: ["Tamil", "தமிழ்", false, false],
  te: ["Telugu", "తెలుగు", false, false],
  kn: ["Kannada", "ಕನ್ನಡ", false, false],
  ml: ["Malayalam", "മലയാളം", false, false],
  am: ["Amharic", "አማርኛ", false, false],
};

/**
 * Built-in fallback matching Blood `core_models.all_language_options()` (all 75 languages + 94 explicit codes).
 */
export function buildDefaultLanguageOptions() {
  const seen = new Set();
  const list = [];
  for (const pack of TINYASR_PACKS) {
    if (pack.legacy) continue;
    for (const code of pack.languages) {
      if (seen.has(code)) continue;
      seen.add(code);
      const [labelEn, labelNative, rtl, isVariant] = LANG_META[code] || [code, code, pack.rtl, code.includes("-") || code.includes("_")];
      list.push({ code, labelEn, labelNative, packId: pack.id, rtl, isVariant });
    }
  }
  return list;
}

export const DEFAULT_LANGUAGE_OPTIONS = buildDefaultLanguageOptions();

export const DEFAULT_PROFILES = [
  {
    id: "code", name: "Code / IDE", icon: "code", badgeLabel: "Code",
    matchApps: ["com.microsoft.VSCode", "Cursor", "JetBrains", "Xcode", "Zed", "Neovim"],
    cleanup: { removeFillers: true, selfCorrection: true, smartPunctuation: false, autoParagraph: false, spokenCommands: true, asciiQuotesOnly: true, noTrailingPeriod: true, spokenPunctuationEnabled: false },
    injectionMode: "auto", rewriteModeId: null,
  },
  {
    id: "terminal", name: "Terminal / CLI", icon: "terminal", badgeLabel: "Term",
    matchApps: ["Terminal", "iTerm2", "Ghostty", "Warp", "WindowsTerminal", "Alacritty", "Kitty"],
    cleanup: { removeFillers: true, selfCorrection: true, smartPunctuation: false, autoParagraph: false, spokenCommands: false, asciiQuotesOnly: true, noTrailingPeriod: true, spokenPunctuationEnabled: false },
    injectionMode: "terminal_paste", rewriteModeId: null,
  },
  {
    id: "chat", name: "Chat / Messaging", icon: "chat", badgeLabel: "Chat",
    matchApps: ["Slack", "Discord", "Telegram", "Messages", "WhatsApp", "Teams"],
    cleanup: { removeFillers: true, selfCorrection: true, smartPunctuation: true, autoParagraph: false, spokenCommands: true, asciiQuotesOnly: false, noTrailingPeriod: true, spokenPunctuationEnabled: false },
    injectionMode: "clipboard_paste", rewriteModeId: null,
  },
  {
    id: "email", name: "Email / Docs", icon: "mail", badgeLabel: "Mail",
    matchApps: ["Mail", "Outlook", "Thunderbird", "Notion", "Obsidian", "Gmail"],
    cleanup: { removeFillers: true, selfCorrection: true, smartPunctuation: true, autoParagraph: true, spokenCommands: true, asciiQuotesOnly: false, noTrailingPeriod: false, spokenPunctuationEnabled: false },
    injectionMode: "clipboard_paste", rewriteModeId: null,
  },
  {
    id: "meetings", name: "Meetings / Notes", icon: "users", badgeLabel: "Meet",
    matchApps: ["Zoom", "Google Meet", "Microsoft Teams", "Slack Huddle"],
    cleanup: { removeFillers: true, selfCorrection: false, smartPunctuation: true, autoParagraph: true, spokenCommands: false, asciiQuotesOnly: false, noTrailingPeriod: false, spokenPunctuationEnabled: false },
    injectionMode: "none", rewriteModeId: null,
  },
  {
    id: "raw", name: "Raw / Verbatim", icon: "file-text", badgeLabel: "Raw",
    matchApps: [],
    cleanup: { removeFillers: false, selfCorrection: false, smartPunctuation: false, autoParagraph: false, spokenCommands: false, asciiQuotesOnly: false, noTrailingPeriod: false, spokenPunctuationEnabled: false },
    injectionMode: "clipboard_paste", rewriteModeId: null,
  },
];

export const DEFAULT_SHORTCUTS = [
  { actionId: "dictate.primary",   label: "Dictate", scope: "global", mode: "hybrid", keys: ["AltRight"], displayLabel: "Right ⌥", holdThresholdMs: 220, doubleTapWindowMs: 320, enabled: true },
  { actionId: "dictate.toggle",    label: "Hands-Free Dictation Toggle",   scope: "global", mode: "toggle", keys: ["AltLeft", "ShiftLeft", "KeyD"], displayLabel: "⌥ + ⇧ + D", enabled: true },
  { actionId: "dictate.command",   label: "Command / Rewrite Selection",   scope: "global", mode: "chord",  keys: ["AltLeft", "ShiftLeft", "Space"], displayLabel: "⌥ + ⇧ + Space", enabled: true },
  { actionId: "dictate.send",      label: "Commit & Press Return",         scope: "active", mode: "chord",  keys: ["AltLeft", "Enter"], displayLabel: "⌥ + Return", enabled: true },
  { actionId: "dictate.cancel",    label: "Cancel & Discard Utterance",    scope: "active", mode: "chord",  keys: ["Escape"], displayLabel: "Esc", enabled: true },
  { actionId: "profile.switcher",  label: "Switch Profile",scope: "global", mode: "chord",  keys: ["AltLeft", "KeyM"], displayLabel: "⌥ + M", enabled: true },
  { actionId: "ui.cycle_preset",   label: "Live-Switch HUD Preset",        scope: "global", mode: "chord",  keys: ["AltLeft", "ShiftLeft", "KeyU"], displayLabel: "⌥ + ⇧ + U", enabled: true },
  { actionId: "history.paste_last",label: "Paste Last Transcript",         scope: "global", mode: "chord",  keys: ["AltLeft", "ShiftLeft", "KeyV"], displayLabel: "⌥ + ⇧ + V", enabled: true },
  { actionId: "meeting.toggle",    label: "Start / Stop Meeting Mode",     scope: "global", mode: "toggle", keys: ["AltLeft", "ShiftLeft", "KeyR"], displayLabel: "⌥ + ⇧ + R", enabled: true },
  { actionId: "studio.toggle",     label: "Show / Hide Studio",            scope: "global", mode: "toggle", keys: ["AltLeft", "ShiftLeft", "KeyS"], displayLabel: "⌥ + ⇧ + S", enabled: true },
  { actionId: "dictate.flipLanguage", label: "Flip Active Language",       scope: "global", mode: "chord",  keys: ["AltLeft", "ShiftLeft", "KeyL"], displayLabel: "⌥ + ⇧ + L", enabled: true },
];

export function detectBrowserPlatform() {
  const native = document.documentElement.dataset.nativePlatform;
  if (native) return native === "linux" ? "linux_x11" : native;
  const ua = (navigator.userAgent || "").toLowerCase();
  if (ua.includes("win")) return "windows";
  if (ua.includes("linux")) return "linux_x11";
  return "macos";
}

/**
 * Assemble TinyASR words respecting `word.join === true` (no preceding space for CJK, Khmer, `\n`/`\n\n`).
 */
export function joinTinyAsrWords(words) {
  if (!Array.isArray(words) || !words.length) return "";
  let out = "";
  for (const w of words) {
    const t = w?.text ?? "";
    if (!t) continue;
    if (out.length === 0 || w.join || out.endsWith("\n")) out += t;
    else out += " " + t;
  }
  return out;
}

export function createInitialState() {
  const platform = detectBrowserPlatform();
  return {
    schemaVersion: "1.0.0",
    connectionMode: "connecting",
    openElsewhere: false, // another page of the browser gets the events of the app
    platform,
    supportedMediaExtensions: platform === "macos"
      ? ["wav", "mp3", "m4a", "aac", "flac", "alac", "aiff", "caf", "mp4", "mov"]
      : ["wav"],
    nativeEarcons: true, // until the app says that the page has to play them
    // Who hears the key: "raw" this app, "desktop_hold" and "desktop_toggle" the desktop, "desktop_setup" nobody until the
    // person agrees, "none" nobody, "" not known yet
    keyMode: platform === "macos" ? "raw" : "",
    keyLabel: "", // what the desktop calls its key
    hasPasted: false,
    onboardingCompleted: true,
    showOnboarding: false,
    hudVisible: false,
    activeRoute: "capture",
    captureTab: "scratchpad",
    permissions: {
      microphone: "granted",
      accessibility: "granted",
      inputMonitoring: "granted",
      systemAudio: "not_determined",
    },
    ui: {
      preset: "glass-pill",
      theme: "dark",
      accent: BRAND.defaultAccent,
      customAccentHsl: { h: 351, s: 75, l: 49 },
      density: "comfortable",
      motion: "system",
      transparency: true,
      hudShowLivePreview: true,
      hudPositionMode: "auto_edge",
      earconsEnabled: true,
      earconsVolume: 0.65,
      uiLocale: "en",
      uiDirection: "ltr",
      clipboardRestoreMs: 300,
      keepOnClipboard: false,
      micPolicy: "prefer_non_bluetooth",
      launchAtLogin: false,
      secondaryLanguage: "",
    },
    customHud: loadCustomHudState(),
    asr: {
      beam: 4,
      lowCpu: false,
      threads: 0, // 0 = auto P-cores
      enableTinypar: true,
      enableTinylid: true,
      followLanguage: true,
      lidCandidates: [], // empty = all installed packs
      contextScore: 1.3,
      contextDescription: "",
      eouAutoCommit: false,
      eouThreshold: 0.85,
    },
    dictation: {
      phase: "idle",
      sessionId: null,
      elapsedMs: 0,
      interimText: "",
      openText: "",
      tailText: "",
      finalText: "",
      parts: [], // the same text by language: { lang, rtl, text }. Empty for one language
      eouProb: null,
      vadProb: 0,
      detectedLang: null, // null: nothing was heard yet
      detectedLangRtl: false,
      activeLangSetting: "auto",
      activeProfileId: "code",
      pinnedProfileId: null,
      activeForegroundApp: { id: "com.microsoft.VSCode", name: "VS Code" },
      clipboardOnlyNotice: null,
      lastError: null,
      lidSuggestion: null,
      turnedTo: null, // the language that the text went on in
      explainedLang: null, // the first change ever is explained for a moment
      unopenedLang: null,
      micConnecting: false,
      meetingMode: false,
      words: [],
      transcriptId: "", // where the last text is in History
    },
    shortcuts: structuredClone(DEFAULT_SHORTCUTS),
    profiles: structuredClone(DEFAULT_PROFILES),
    rewriteConfig: {
      enabled: false,
      endpoint: "http://127.0.0.1:11434/v1",
      model: "llama3.2:3b",
      systemPrompt: "Fix grammar and formatting concisely while preserving exact technical identifiers.",
    },
    models: {
      core: {
        sileroVad: "installed",
        tinyLid: "installed",
        tinyPar: "installed",
      },
      packs: structuredClone(TINYASR_PACKS),
      loadedInfo: [],
      totalDiskBytes: 33400935 + 35815690 + 1936861 + 3877996 + 714826,
      activeRamBytes: 46 * 1024 * 1024,
    },
    languageOptions: structuredClone(DEFAULT_LANGUAGE_OPTIONS),
    audio: {
      selectedMicId: "default",
      effectiveMicId: "default",
      micPolicy: "prefer_non_bluetooth",
      micDevices: [
        { id: "default", name: "System Default Microphone", isDefault: true, isBluetooth: false },
      ],
      noMicrophone: false,
      systemAudioSupported: true,
      systemAudioEnabled: false,
    },
    fileJobs: [],
    dataNotice: "",
    keyNews: false,
    profileNotice: null,
    shortcutsTaken: [],
    history: [],
    dictionary: [],
    snippets: [],
    toasts: [],
  };
}

/** Made-up content for the sample mode of ipc.js. Never part of the state the app starts with. */
function sampleContent() {
  return {
    history: [
      {
        id: "tr-001",
        createdAtMs: Date.now() - 1000 * 60 * 14,
        durationMs: 8400,
        source: "mic",
        profileId: "code",
        lang: "en",
        rtl: false,
        wordCount: 19,
        starred: true,
        rawText: "um refactor the audio ring buffer to use lock free spsc writes and keep tiny a s r weights quantized",
        cleanedText: "Refactor the audio ring buffer to use lock-free SPSC writes and keep TinyASR weights quantized",
        segments: [
          { startMs: 120, endMs: 3900, text: "Refactor the audio ring buffer to use lock-free SPSC writes" },
          { startMs: 4100, endMs: 8200, text: "and keep TinyASR weights quantized" },
        ],
        words: [
          { text: "Refactor", startMs: 120, endMs: 560, join: false },
          { text: "the", startMs: 580, endMs: 740, join: false },
          { text: "audio", startMs: 760, endMs: 1120, join: false },
          { text: "ring", startMs: 1140, endMs: 1460, join: false },
          { text: "buffer", startMs: 1480, endMs: 1920, join: false },
          { text: "TinyASR", startMs: 6100, endMs: 6900, join: false },
          { text: "quantized", startMs: 7300, endMs: 8200, join: false },
        ],
      },
      {
        id: "tr-002",
        createdAtMs: Date.now() - 1000 * 60 * 75,
        durationMs: 6100,
        source: "mic",
        profileId: "email",
        lang: "fa",
        rtl: true,
        wordCount: 15,
        starred: false,
        rawText: "سلام نسخه آفلاین با مدل ۳۵ مگابایتی آماده تست روی مک و لینوکس است",
        cleanedText: "سلام، نسخهٔ آفلاین با مدل ۳۵ مگابایتی آمادهٔ تست روی مک و لینوکس است.",
        segments: [{ startMs: 0, endMs: 6000, text: "سلام، نسخهٔ آفلاین با مدل ۳۵ مگابایتی آمادهٔ تست روی مک و لینوکس است." }],
        words: [],
      },
    ],
    dictionary: [
      { id: "d-1", spoken: "tiny a s r", replacement: "TinyASR", scopeProfileId: "all", caseSensitive: false, wholeWord: true },
      { id: "d-2", spoken: "blood lang", replacement: "Blood", scopeProfileId: "all", caseSensitive: false, wholeWord: true },
      { id: "d-3", spoken: "s p s c", replacement: "SPSC", scopeProfileId: "code", caseSensitive: false, wholeWord: true },
    ],
    snippets: [
      { id: "s-1", trigger: "daily standup", template: "Yesterday:\n- \n\nToday ({{date}}):\n- \n\nBlockers:\n- None", enabled: true },
      { id: "s-2", trigger: "insert offline badge", template: "Transcribed 100% locally via TinyASR + Blood (zero cloud).", enabled: true },
    ],
  };
}

function normalizePack(p) {
  return {
    ...p,
    filename: p.filename || p.file || `${p.id}.tzf.gz`,
    languages: Array.isArray(p.languages) ? p.languages : (p.langs || []),
  };
}

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function normalizeRecord(r) {
  const durationMs = typeof r.durationMs === "number" ? r.durationMs : Math.round((r.durationSec || 0) * 1000);
  const createdAtMs = typeof r.createdAtMs === "number" ? r.createdAtMs : (r.createdAt ? Date.parse(r.createdAt) : Date.now());
  return { ...r, durationMs, createdAtMs, words: Array.isArray(r.words) ? r.words : [], parts: Array.isArray(r.parts) ? r.parts : [], segments: Array.isArray(r.segments) ? r.segments : [] };
}

class LedeStore {
  constructor() {
    this.state = createInitialState();
    this.listeners = new Set();
    this.spectrumListeners = new Set();
    this.keyEventListeners = new Set();
    this._hydrated = false;
    /** The dictation this page shows had ended before the page was there: after a crash it was loaded again. */
    this.openedOnResult = false;
    this._sentCustom = [];
    this._uiHold = null;
    this._uiHoldTimer = 0;
    this._customHoldUntil = 0;
    this._uiPending = new Map();
    this._uiPendingSeq = 0;
    this._customChannel = "BroadcastChannel" in window ? new BroadcastChannel("bloodhush-sync") : null;
    this._setupMediaListeners();
    this._setupStorageListener();
  }

  _setupStorageListener() {
    window.addEventListener?.("storage", (ev) => {
      if (ev.key === CUSTOM_HUD_STORAGE_KEY) {
        this.applyCustomHudSync(loadCustomHudState());
      }
    });
  }

  applyCustomHudSync(payload) {
    if (!payload || typeof payload !== "object") return;
    // Drop our own BroadcastChannel or backend IPC echoes right after a local edit/drag in this window.
    const now = Date.now();
    if (now < this._customHoldUntil) return;
    const key = JSON.stringify(payload);
    this._sentCustom = this._sentCustom.filter((e) => now - e.ts < 1000);
    const own = this._sentCustom.findIndex((e) => e.key === key);
    if (own >= 0) {
      this._sentCustom.splice(own, 1);
      return;
    }
    this.update((s) => {
      s.customHud = {
        enabled: typeof payload.enabled === "boolean" ? payload.enabled : s.customHud.enabled,
        config: sanitizeCustomHud(payload.config || payload),
      };
      saveCustomHudState(s.customHud);
    });
  }

  setCustomHud(patch, { enabled, broadcast = true } = {}) {
    this._customHoldUntil = Date.now() + 450;
    this.update((s) => {
      const nextCfg = sanitizeCustomHud({
        ...s.customHud.config,
        ...(patch || {}),
        modules: {
          ...s.customHud.config.modules,
          ...(patch?.modules || {}),
        },
      });
      s.customHud = {
        enabled: typeof enabled === "boolean" ? enabled : s.customHud.enabled,
        config: nextCfg,
      };
      saveCustomHudState(s.customHud);
    });
    if (broadcast) {
      try {
        if (this._customChannel) {
          this._sentCustom = [...this._sentCustom.slice(-63), { key: JSON.stringify(this.state.customHud), ts: Date.now() }];
        }
        this._customChannel?.postMessage({
          method: "ui.custom_hud_changed",
          params: this.state.customHud,
        });
      } catch { /* ignore */ }
    }
    return this.state.customHud;
  }

  resetCustomHud() {
    return this.setCustomHud(DEFAULT_CUSTOM_HUD, { enabled: true });
  }

  importCustomHudJson(jsonText) {
    const parsed = JSON.parse(String(jsonText || "").trim());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected a JSON object");
    }
    const cfg = sanitizeCustomHud(parsed.config || parsed);
    return this.setCustomHud(cfg, { enabled: true });
  }

  getState() {
    return this.state;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onSpectrum(fn) {
    this.spectrumListeners.add(fn);
    return () => this.spectrumListeners.delete(fn);
  }

  onKeyEvent(fn) {
    this.keyEventListeners.add(fn);
    return () => this.keyEventListeners.delete(fn);
  }

  emitSpectrum(frame) {
    if (frame && typeof frame.vad === "number") {
      this.state.dictation.vadProb = frame.vad / 255;
    }
    for (const fn of this.spectrumListeners) fn(frame);
  }

  emitKeyEvent(ev) {
    for (const fn of this.keyEventListeners) fn(ev);
  }

  update(mutator) {
    mutator(this.state);
    if (this._uiHold) Object.assign(this.state.ui, this._uiHold);
    for (const [k, entry] of this._uiPending) this.state.ui[k] = entry.value;
    this.applyDomPreferences();
    for (const fn of this.listeners) fn(this.state);
  }

  /**
   * Pin one or more UI preference keys while their RPC is in flight so rapid clicks never flicker
   * backwards when an earlier `ui.preferences_changed` echo arrives out of order.
   */
  beginUiPref(patch) {
    const seq = ++this._uiPendingSeq;
    for (const [k, v] of Object.entries(patch || {})) {
      this._uiPending.set(k, { value: v, seq });
    }
    this.update((s) => Object.assign(s.ui, patch));
    return seq;
  }

  endUiPref(keys, seq) {
    for (const k of keys || []) {
      const cur = this._uiPending.get(k);
      if (cur && cur.seq === seq) this._uiPending.delete(k);
    }
  }

  mergeUiPrefsFromServer(uiPatch) {
    if (!uiPatch || typeof uiPatch !== "object") return;
    this.update((s) => {
      for (const [k, v] of Object.entries(uiPatch)) {
        if (this._uiPending.has(k)) continue;
        s.ui[k] = v;
      }
    });
  }

  /**
   * Apply a UI preference now and keep it for a moment. While a fader moves, a live backend is still
   * echoing `ui.preferences_changed` for older positions; those must not rewind the value under the pointer.
   */
  holdUi(patch) {
    this._uiHold = { ...this._uiHold, ...patch };
    clearTimeout(this._uiHoldTimer);
    this._uiHoldTimer = setTimeout(() => { this._uiHold = null; }, 600);
    this.update(() => {});
  }

  /** Drop any hold, for a deliberate change made through another control. */
  releaseUiHold() {
    clearTimeout(this._uiHoldTimer);
    this._uiHold = null;
  }

  /** Sample mode only (ipc.js): fill the page with made-up content; the Studio labels it. */
  useSampleData() {
    this.update((s) => Object.assign(s, sampleContent(), { connectionMode: "demo" }));
  }

  mergeSnapshot(snapshot, { skipDictation = false, initial = false } = {}) {
    if (!snapshot || typeof snapshot !== "object") return;
    this.update((s) => {
      const isInitial = initial || !this._hydrated;
      this._hydrated = true;
      if (snapshot.platform) s.platform = snapshot.platform;
      if (Array.isArray(snapshot.supportedMediaExtensions) && snapshot.supportedMediaExtensions.length) {
        s.supportedMediaExtensions = snapshot.supportedMediaExtensions;
      }
      if (typeof snapshot.nativeEarcons === "boolean") {
        s.nativeEarcons = snapshot.nativeEarcons;
      }
      if (typeof snapshot.keyMode === "string") {
        s.keyMode = snapshot.keyMode;
        s.keyLabel = snapshot.keyLabel || "";
      }
      if (typeof snapshot.hasPasted === "boolean") s.hasPasted = snapshot.hasPasted;
      if (typeof snapshot.onboardingCompleted === "boolean") {
        s.onboardingCompleted = snapshot.onboardingCompleted;
        if (isInitial && !snapshot.onboardingCompleted) s.showOnboarding = true;
      }
      if (typeof snapshot.hudVisible === "boolean") {
        s.hudVisible = snapshot.hudVisible;
      }
      if (snapshot.permissions) Object.assign(s.permissions, snapshot.permissions);
      if (snapshot.ui) {
        for (const [k, v] of Object.entries(snapshot.ui)) {
          if (this._uiPending.has(k)) continue;
          s.ui[k] = v;
        }
        if (typeof s.ui.clipboardRestoreMs !== "number" || !Number.isFinite(s.ui.clipboardRestoreMs)) s.ui.clipboardRestoreMs = 300;
      }
      if (snapshot.customHud && typeof snapshot.customHud === "object") {
        s.customHud = {
          enabled: Boolean(snapshot.customHud.enabled),
          config: sanitizeCustomHud(snapshot.customHud.config || snapshot.customHud),
        };
        saveCustomHudState(s.customHud);
      }
      if (snapshot.rewriteConfig && typeof snapshot.rewriteConfig === "object") {
        Object.assign(s.rewriteConfig, snapshot.rewriteConfig);
      }
      if (snapshot.asr) Object.assign(s.asr, snapshot.asr);
      if (snapshot.dictation) {
        if (!skipDictation) {
          Object.assign(s.dictation, snapshot.dictation);
          if (!("pinnedProfileId" in snapshot.dictation)) s.dictation.pinnedProfileId = null;
          if (!("lidSuggestion" in snapshot.dictation)) s.dictation.lidSuggestion = null;
          if (!("detectedLang" in snapshot.dictation)) s.dictation.detectedLang = null;
          if (!("parts" in snapshot.dictation)) s.dictation.parts = [];
          if (!("clipboardOnlyNotice" in snapshot.dictation)) s.dictation.clipboardOnlyNotice = null;
          if (isInitial) this.openedOnResult = snapshot.dictation.phase === "committed";
        } else {
          // Merge non-streaming dictation config fields without clobbering active partial/final text
          const d = snapshot.dictation;
          if (d.activeLangSetting !== undefined) s.dictation.activeLangSetting = d.activeLangSetting;
          if (d.activeProfileId !== undefined) s.dictation.activeProfileId = d.activeProfileId;
          s.dictation.pinnedProfileId = d.pinnedProfileId ?? null;
          if ("lidSuggestion" in d) s.dictation.lidSuggestion = d.lidSuggestion ?? null;
          if (typeof d.micConnecting === "boolean") s.dictation.micConnecting = d.micConnecting;
          if (s.dictation.phase === "idle") {
            if (d.detectedLang !== undefined) s.dictation.detectedLang = d.detectedLang;
            if (typeof d.detectedLangRtl === "boolean") s.dictation.detectedLangRtl = d.detectedLangRtl;
          }
        }
      }
      if (Array.isArray(snapshot.shortcuts) && snapshot.shortcuts.length) {
        // Backend bindings carry keys/mode only; restore display label + scope from the built-in table
        s.shortcuts = snapshot.shortcuts.map((sc) => {
          const def = DEFAULT_SHORTCUTS.find((d) => d.actionId === sc.actionId);
          return { ...sc, label: sc.label || def?.label || sc.actionId, scope: sc.scope || def?.scope || "global" };
        });
      }
      if (Array.isArray(snapshot.dictionary)) s.dictionary = snapshot.dictionary;
      if (Array.isArray(snapshot.snippets)) s.snippets = snapshot.snippets;
      if (Array.isArray(snapshot.profiles) && snapshot.profiles.length) {
        s.profiles = snapshot.profiles.map(({ spokenPunctuationEnabled: legacySpokenPunct, ...p }) => ({
          ...p,
          cleanup: {
            ...p.cleanup,
            spokenPunctuationEnabled: Boolean(p.cleanup?.spokenPunctuationEnabled ?? legacySpokenPunct ?? false),
          },
        }));
      }
      if (Array.isArray(snapshot.languageOptions) && snapshot.languageOptions.length) {
        s.languageOptions = snapshot.languageOptions;
      }
      if (snapshot.models) {
        if (snapshot.models.core) Object.assign(s.models.core, snapshot.models.core);
        if (Array.isArray(snapshot.models.packs) && snapshot.models.packs.length) {
          s.models.packs = snapshot.models.packs.map(normalizePack);
        }
        if (typeof snapshot.models.totalDiskBytes === "number") s.models.totalDiskBytes = snapshot.models.totalDiskBytes;
        if (typeof snapshot.models.activeRamBytes === "number") s.models.activeRamBytes = snapshot.models.activeRamBytes;
      }
      if (snapshot.audio) {
        const { micDevices, ...audio } = snapshot.audio;
        Object.assign(s.audio, audio);
        // The app lists them only after its window is drawn
        if (micDevices?.length) s.audio.micDevices = micDevices;
        if (typeof snapshot.audio.effectiveMicId === "string" && snapshot.audio.effectiveMicId) {
          s.audio.effectiveMicId = snapshot.audio.effectiveMicId;
        }
        if (typeof snapshot.audio.micPolicy === "string" && snapshot.audio.micPolicy) {
          s.audio.micPolicy = snapshot.audio.micPolicy;
          if (!snapshot.ui || snapshot.ui.micPolicy === undefined) s.ui.micPolicy = snapshot.audio.micPolicy;
        }
      }
      if (typeof snapshot.dataNotice === "string") s.dataNotice = snapshot.dataNotice;
      if (typeof snapshot.keyNews === "boolean") s.keyNews = snapshot.keyNews;
      if (Array.isArray(snapshot.shortcutsTaken)) s.shortcutsTaken = snapshot.shortcutsTaken;
      if (Array.isArray(snapshot.history)) s.history = snapshot.history.map(normalizeRecord);
    });
  }

  /** The key for "Switch Profile" was pressed: the display says for a moment which one is on. */
  tellProfile({ profileId, automatic }) {
    const name = profileLabel(this.state, profileId);
    const text = automatic ? `Profile: Automatic · ${name}` : `Profile: ${name}`;
    clearTimeout(this.profileTimer);
    this.profileTimer = setTimeout(() => this.update((s) => { s.profileNotice = null; }), 2500);
    this.update((s) => { s.profileNotice = { text, icon: s.profiles.find((p) => p.id === profileId)?.icon || "sliders" }; });
  }

  /** `action` is `{ label, run }`: a button, and more time to reach it. */
  pushToast(message, kind = "info", action = null) {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this.update((s) => { s.toasts = [...s.toasts.slice(-3), { id, message, kind, action }]; });
    setTimeout(() => {
      this.update((s) => { s.toasts = s.toasts.filter((t) => t.id !== id); });
    }, action ? 10000 : kind === "error" ? 8000 : 3200);
  }

  isReducedMotion() {
    const m = this.state.ui.motion;
    if (m === "reduced" || m === "none") return true;
    if (m === "full") return false;
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /** The theme actually painted: "light", "dark", "oled", "blood" or "cyberpunk". */
  resolveEffectiveTheme() {
    const pref = this.state.ui.theme;
    if (pref === "system") {
      const dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
      return dark ? "dark" : "light";
    }
    return THEMES.has(pref) ? pref : "dark";
  }

  applyDomPreferences() {
    // Until the settings are known the page keeps the look it came with: the window may have given it the theme it had last
    if (!this._hydrated && ["connecting", "native"].includes(this.state.connectionMode)) return;
    const root = document.documentElement;
    const { ui } = this.state;
    const effectiveTheme = this.resolveEffectiveTheme();
    const setAttr = (k, v) => { if (root.getAttribute(k) !== v) root.setAttribute(k, v); };
    const setProp = (k, v) => { if (root.style.getPropertyValue(k) !== v) root.style.setProperty(k, v); };
    const rmProp = (k) => { if (root.style.getPropertyValue(k) !== "") root.style.removeProperty(k); };
    setAttr("data-theme", effectiveTheme);
    setAttr("data-accent", ui.accent || BRAND.defaultAccent);
    setAttr("data-density", ui.density || "comfortable");
    setAttr("data-motion", ui.motion || "system");
    setAttr("data-transparency", ui.transparency ? "on" : "off");
    setAttr("dir", ui.uiDirection || "ltr");
    setAttr("lang", ui.uiLocale || "en");

    if (ui.accent === "custom" && ui.customAccentHsl) {
      const { h, s, l } = ui.customAccentHsl;
      const acc = resolveAccent(h, s, l, effectiveTheme === "light");
      setProp("--accent-h", String(acc.h));
      setProp("--accent-s", `${acc.s}%`);
      setProp("--accent-l", `${acc.l}%`);
      setProp("--color-accent-ink", acc.ink);
      setProp("--color-on-accent", acc.onAccent);
      setProp("--accent-hover-shift", acc.hoverShift);
    } else {
      rmProp("--accent-h");
      rmProp("--accent-s");
      rmProp("--accent-l");
      rmProp("--color-accent-ink");
      rmProp("--color-on-accent");
      rmProp("--accent-hover-shift");
    }
  }

  _setupMediaListeners() {
    if (!window.matchMedia) return;
    const mqTheme = window.matchMedia("(prefers-color-scheme: dark)");
    const mqMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      this.applyDomPreferences();
      for (const fn of this.listeners) fn(this.state);
    };
    mqTheme.addEventListener?.("change", sync);
    mqMotion.addEventListener?.("change", sync);
  }
}

export const store = new LedeStore();

/**
 * Drawing anew replaces the button under the pointer, and a button that is replaced between press and release gets no
 * click. So whoever is about to draw asks `holds()` first; `draw` is called after the click when something had to wait.
 */
export function holdWhilePressed(draw) {
  let held = false;
  let wanted = false;
  let timer = 0;
  const after = (ms) => { clearTimeout(timer); timer = setTimeout(end, ms); };
  function end() {
    clearTimeout(timer);
    held = false;
    if (!wanted) return;
    wanted = false;
    draw();
  }
  const on = {
    pointerdown(ev) {
      if (!(ev.target instanceof Element) || !ev.target.closest("button, a, label, summary, [role='button']")) return;
      held = true;
      after(5000); // a release that never comes, as when the window is taken away
    },
    pointerup() { if (held) after(40); }, // the click follows at once, or not at all
    click() {
      if (!held) return;
      held = false; // what the click itself changes is drawn at once
      after(0);
    },
    pointercancel: end,
    blur(ev) { if (ev.target === window) end(); },
  };
  for (const [type, fn] of Object.entries(on)) window.addEventListener(type, fn, true);
  return {
    holds() { wanted = held; return held; },
    stop() {
      clearTimeout(timer);
      for (const [type, fn] of Object.entries(on)) window.removeEventListener(type, fn, true);
    },
  };
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const mib = bytes / (1024 * 1024);
  if (mib >= 1) return `${mib.toFixed(1)} MiB`;
  const kib = bytes / 1024;
  return `${kib.toFixed(0)} KiB`;
}

export function formatSpeed(bytesPerSec) {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "";
  const mbps = bytesPerSec / (1024 * 1024);
  if (mbps >= 1) return `${mbps.toFixed(1)} MB/s`;
  const kbps = bytesPerSec / 1024;
  return `${kbps.toFixed(0)} KB/s`;
}

export function formatTimer(ms) {
  const sec = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** "chosen_apps" is macOS 27.3 with "Choose Apps": allowed, in the apps on its list. */
export const isAllowed = (status) => ["granted", "chosen_apps", "not_required", "not_applicable"].includes(status);

/** Whether a key starts a dictation while another app is in front. */
export const keyWorks = (state) => desktopHasKey(state) || (state.keyMode === "raw" && isAllowed(state.permissions?.inputMonitoring));

/** The desktop hears the key and tells the app, as on Wayland. */
export const desktopHasKey = (state) => state.keyMode === "desktop_hold" || state.keyMode === "desktop_toggle";

/** Where the mark of the app is while no window is open. */
export const trayName = (state) => (state.platform === "macos" ? "Menu Bar" : "Tray");

const PROFILE_LABELS = {
  code: "Code",
  terminal: "Terminal",
  chat: "Chat",
  email: "Email",
  meetings: "Meetings",
  raw: "Raw",
};

/** Catalog names carry technical notes in parentheses; tooltips and search keep the full detail. */
export const plainName = (name) => String(name || "").replace(/\s*\([^)]*\)/g, "").trim();

export const profileLabel = (state, id) => PROFILE_LABELS[id] || plainName(state.profiles.find((p) => p.id === id)?.name) || id;

export function getActiveProfile(state) {
  const id = state.dictation.pinnedProfileId || state.dictation.activeProfileId || "code";
  return state.profiles.find((p) => p.id === id) || state.profiles[0];
}
