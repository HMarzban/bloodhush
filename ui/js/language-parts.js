/* A text in several languages: a list of parts { lang, rtl, text, raw }, joined by one space. Shared by the window and the
   floating display. */
import { escapeHtml, store } from "./store.js";

/** Drops a model-version note ("(v2 …)") from a language name; dialect and script notes stay. */
export function langName(o) {
  return o.labelEn.replace(/\s*\(v\d[^)]*\)/i, "");
}

/** "Spanish" for "es". */
export function nameOfLang(code) {
  const o = store.getState().languageOptions.find((l) => l.code === code);
  return o ? langName(o) : String(code || "").toUpperCase();
}

/** The languages of a text, in the order in which they were first spoken. */
export function langsOf({ parts, lang }) {
  const codes = [...new Set((parts || []).filter((p) => p.text).map((p) => p.lang))];
  return codes.length ? codes : lang ? [lang] : [];
}

/** "EN", "EN, ES", "EN, ES +2" */
export function langMark(codes) {
  const shown = codes.slice(0, 2).map((c) => c.toUpperCase()).join(", ");
  return codes.length > 2 ? `${shown} +${codes.length - 2}` : shown;
}

export const langNames = (codes) => codes.map(nameOfLang).join(", ");

/** Parts of the same direction flow on in one paragraph. */
function paragraphs(parts) {
  const out = [];
  for (const p of parts) {
    const rtl = Boolean(p.rtl);
    if (out.at(-1)?.rtl === rtl) out.at(-1).parts.push(p);
    else out.push({ rtl, parts: [p] });
  }
  return out;
}

const runHtml = (p) => `<span lang="${escapeHtml(p.lang)}">${p.html ?? escapeHtml(p.text)}</span>`;

/** A new line where the direction changes, and nowhere else. Every part says its language, for the voice of a screen reader. */
export function partsHtml(parts) {
  return paragraphs(parts)
    .map((g) => `<div class="lang-line" dir="${g.rtl ? "rtl" : "ltr"}">${g.parts.map(runHtml).join(" ")}</div>`)
    .join("");
}

/** For a display with one line: the newest words of one direction, or with `first` the beginning of the text. */
export function oneLine(parts, first = false) {
  const g = paragraphs(parts).at(first ? 0 : -1);
  return { dir: g.rtl ? "rtl" : "ltr", html: g.parts.map(runHtml).join(" ") };
}

/** What makes the newest language news: shown in the display until the next dictation. */
export function languageNews({ dictation: d, models }) {
  if (d.unopenedLang) return `${nameOfLang(d.unopenedLang)} could not be opened. The text goes on in ${nameOfLang(d.detectedLang)}.`;
  if (missingLang({ dictation: d, models })) return `Sounds like ${nameOfLang(d.lidSuggestion.lang)}, which is not installed.`;
  if (d.explainedLang) return `Heard ${nameOfLang(d.explainedLang)}. The last words are written again.`;
  return "";
}

/** True when a language was heard whose model is not on this computer. */
export function missingLang({ dictation, models }) {
  const sug = dictation.lidSuggestion;
  if (!sug?.lang) return false;
  const pack = models.packs.find((p) => p.id === sug.packId);
  return Boolean(pack) && pack.status !== "installed";
}
