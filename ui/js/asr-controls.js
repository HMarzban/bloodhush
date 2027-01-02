/**
 * Shared UI fragments + speech-engine controls.
 *
 * Pure HTML-string renderers + delegated wiring, shared by Studio (views.js) and the HUD (presets.js):
 *   - range slider, searchable language picker, collapsed word timestamps, detected-language pill
 *   - engine settings (AsrConfig via asr.setConfig), shown inside Languages > Advanced
 * Explanations belong in `title` tooltips, never in visible copy. What a control does now is no explanation.
 */

import { icon } from "./icons.js";
import { store, escapeHtml, resolveAccent, resolveCustomHudAccent, STUDIO_HUE_SL } from "./store.js";
import { rpc, mutate, failText } from "./ipc.js";
import { langMark, langName, langNames, langsOf, nameOfLang } from "./language-parts.js";

export { escapeHtml };

/* ==========================================================================
   Range slider: one renderer + one in-place sync shared by every view
   ========================================================================== */
const RANGE_FORMATS = {
  int: (v) => String(v),
  px: (v) => `${v} px`,
  pct: (v) => `${v}%`,
  deg: (v) => `${v}°`,
  ms: (v) => `${v} ms`,
  score: (v) => Number(v).toFixed(2),
  threads: (v) => (Number(v) === 0 ? "Auto" : String(v)),
};

/** Thumb position as a CSS percentage, clamped to 0%-100% for any min/max. */
export function rangePct(value, min, max) {
  const span = Number(max) - Number(min);
  const pct = span > 0 ? ((Number(value) - Number(min)) / span) * 100 : 0;
  return `${Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0)).toFixed(2)}%`;
}

/** The colour a hue really paints after contrast clamping ("hud" = Custom HUD, "studio" = Studio accent). */
function hueFill(kind, hue, sl = STUDIO_HUE_SL) {
  const isLight = store.resolveEffectiveTheme() === "light";
  if (kind === "hud") {
    const onIsland = store.getState().customHud.config.base === "island";
    return resolveCustomHudAccent(hue, isLight && !onIsland).fill;
  }
  return resolveAccent(hue, sl.s, sl.l, isLight).fill;
}

/**
 * `hint` becomes the field's tooltip.
 * @param {{ id: string, label: string, value: number, min: number, max: number, step?: number, format?: string,
 *           data?: Record<string, string>, hue?: "" | "hud" | "studio", hueSl?: { s: number, l: number }, hint?: string }} o
 */
export function rangeField({ id, label, value, min, max, step = 1, format = "int", data = {}, hue = "", hueSl, hint = "" }) {
  const text = (RANGE_FORMATS[format] || RANGE_FORMATS.int)(value);
  const fill = hue ? hueFill(hue, value, hueSl) : "";
  const hooks = Object.entries(data).map(([k, v]) => `data-${k}="${escapeHtml(v)}"`).join(" ");
  const hueStyle = hue ? `--range-ink:${fill}` : "";
  return `
    <div class="range-field" ${hint ? `title="${escapeHtml(hint)}"` : ""}>
      <div class="range-head">
        <label class="ui-prose" for="${escapeHtml(id)}">${escapeHtml(label)}</label>
        <span class="range-readout mono ltr-isolate">
          ${hue ? `<span class="hue-chip" data-hue-chip="${escapeHtml(id)}" style="--hue-now:${fill}" aria-hidden="true"></span>` : ""}
          <span data-range-readout="${escapeHtml(id)}">${escapeHtml(text)}</span>
        </span>
      </div>
      <input type="range" id="${escapeHtml(id)}" class="${hue ? "range-hue" : ""}" min="${Number(min)}" max="${Number(max)}" step="${Number(step)}" value="${Number(value)}"
        style="--range-pct:${rangePct(value, min, max)};${hueStyle}" data-range-format="${escapeHtml(format)}" ${hue ? `data-range-hue="${escapeHtml(hue)}"` : ""} aria-valuetext="${escapeHtml(text)}" ${hooks} />
    </div>
  `;
}

/** Repaint one fader in place (fill, readout, swatch, aria) without re-rendering the view around it. */
export function syncRange(input) {
  const { rangeFormat = "int", rangeHue = "" } = input.dataset;
  const text = (RANGE_FORMATS[rangeFormat] || RANGE_FORMATS.int)(input.value);
  input.style.setProperty("--range-pct", rangePct(input.value, input.min || 0, input.max || 100));
  input.setAttribute("aria-valuetext", text);
  const field = input.closest(".range-field");
  const readout = field?.querySelector("[data-range-readout]");
  if (readout) readout.textContent = text;
  if (rangeHue) {
    const fill = hueFill(rangeHue, Number(input.value));
    input.style.setProperty("--range-ink", fill);
    field?.querySelector("[data-hue-chip]")?.style.setProperty("--hue-now", fill);
  }
}

/* ==========================================================================
   Searchable language picker
   ========================================================================== */
export function matchLanguage(opt, q) {
  if (!q) return true;
  const hay = `${opt.code} ${opt.labelEn} ${opt.labelNative} ${opt.packId} ${opt.rtl ? "rtl" : ""} ${opt.isVariant ? "variant dialect script" : ""}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((t) => hay.includes(t));
}

export function languageLabel(state, code) {
  if (!code || code === "auto") return "Auto-Detect";
  const o = state.languageOptions.find((l) => l.code === code);
  return o ? `${o.labelEn} (${o.code})` : code;
}

/** Searchable list panel shared by Studio pickers and the HUD language chip. */
export function renderLanguagePanel(state, { scope, query, value, includeAuto = true, search = true }) {
  const matches = state.languageOptions.filter((o) => matchLanguage(o, query));
  const here = new Set(state.models.packs.filter((p) => p.status === "installed").map((p) => p.id));
  if (!search) {
    // A long list without a search begins with what can be used now
    matches.sort((a, b) => here.has(b.packId) - here.has(a.packId));
  }
  const showAuto = includeAuto && matchLanguage({ code: "auto", labelEn: "auto detect", labelNative: "", packId: "", rtl: false }, query);
  return `
        <div class="lang-picker-panel" role="dialog" aria-label="Choose language">
          ${search ? `<input type="search" class="input" id="lang-search-${escapeHtml(scope)}" data-lang-search="${escapeHtml(scope)}" placeholder="Search languages…" value="${escapeHtml(query)}" aria-label="Search languages" autocomplete="off" />` : ""}
          <div class="lang-picker-list" data-keep-scroll="lang-${escapeHtml(scope)}-${escapeHtml(query)}" role="listbox" aria-label="Languages">
            ${showAuto ? `
              <button type="button" class="lang-option-btn" role="option" aria-selected="${value === "auto"}" data-lang-pick="auto" data-lang-scope="${escapeHtml(scope)}">
                <span class="ui-prose">Auto-Detect</span>
              </button>` : ""}
            ${matches.map((o) => `
              <button type="button" class="lang-option-btn" role="option" aria-selected="${value === o.code}" data-lang-pick="${escapeHtml(o.code)}" data-lang-scope="${escapeHtml(scope)}" title="${escapeHtml(o.packId)}">
                <span class="col" style="gap:0;min-inline-size:0">
                  <span class="truncate ui-prose">${escapeHtml(langName(o))}</span>
                  <span class="truncate muted bidi-text" dir="auto">${escapeHtml(o.labelNative)}</span>
                </span>
                <span class="col" style="gap:0;flex-shrink:0;align-items:flex-end">
                  <span class="row" style="gap:4px">
                    ${o.rtl ? `<span class="badge">RTL</span>` : ""}
                    <span class="mono muted ltr-isolate">${escapeHtml(o.code)}</span>
                  </span>
                  ${here.has(o.packId) ? "" : `<span class="muted ui-prose">Not installed</span>`}
                </span>
              </button>`).join("")}
            ${!showAuto && !matches.length ? `<div class="text-xs muted ui-prose">No matches</div>` : ""}
          </div>
        </div>
  `;
}

export function renderLanguagePicker(state, { scope, query, open, value, includeAuto = true }) {
  const current = value === "auto" ? null : state.languageOptions.find((o) => o.code === value);
  return `
    <div class="lang-picker" data-lang-scope="${escapeHtml(scope)}">
      <button type="button" class="btn lang-pill" data-lang-toggle="${escapeHtml(scope)}" aria-expanded="${Boolean(open)}" aria-haspopup="dialog" title="Language">
        ${icon("globe", { size: 13 })}
        <span class="bidi-text">${value === "auto" ? "Auto-Detect" : escapeHtml(current ? langName(current) : value)}</span>
        ${current?.rtl ? `<span class="badge">RTL</span>` : ""}
      </button>
      ${open ? renderLanguagePanel(state, { scope, query, value, includeAuto }) : ""}
    </div>
  `;
}

export function wireLanguagePickers(root, ui, { onPick, rerender }) {
  root.querySelectorAll("[data-lang-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const scope = btn.dataset.langToggle;
      ui.langOpen = ui.langOpen === scope ? null : scope;
      ui.langQuery = "";
      rerender();
    });
  });
  root.querySelectorAll("[data-lang-search]").forEach((input) => {
    input.addEventListener("input", () => {
      ui.langQuery = input.value;
      rerender();
    });
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") { ui.langOpen = null; rerender(); }
    });
  });
  root.querySelectorAll(".lang-picker-panel").forEach((panel) => panel.addEventListener("keydown", (ev) => {
    const options = [...panel.querySelectorAll("[data-lang-pick]")];
    const at = options.indexOf(document.activeElement);
    const list = getComputedStyle(panel.querySelector(".lang-picker-list"));
    const inRow = list.gridTemplateColumns.split(" ").length;
    const forward = list.direction === "rtl" ? -1 : 1;
    const step = at < 0 ? { ArrowDown: 1 }[ev.key] : { ArrowDown: inRow, ArrowUp: -inRow, ArrowRight: forward, ArrowLeft: -forward }[ev.key];
    if (!step) return;
    ev.preventDefault();
    const next = at + step;
    (next < 0 ? panel.querySelector("[data-lang-search]") : options[Math.min(next, options.length - 1)])?.focus();
  }));
  root.querySelectorAll("[data-lang-pick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const code = btn.dataset.langPick;
      const scope = btn.dataset.langScope;
      ui.langOpen = null;
      ui.langQuery = "";
      onPick(scope, code);
      rerender();
    });
  });
  const open = ui.langOpen;
  if (open) {
    const input = root.querySelector(`#lang-search-${CSS.escape(open)}`);
    if (input && document.activeElement !== input) {
      input.focus({ preventScroll: true });
      const n = input.value.length;
      try { input.setSelectionRange(n, n); } catch { /* ignore */ }
    }
  }
}

/* ==========================================================================
   Word timestamps, detected language, two-pass text
   ========================================================================== */
export function fmtSec(ms) {
  return `${(Math.max(0, ms || 0) / 1000).toFixed(2)}s`;
}

/** Collapsed "Timestamps N" disclosure. `id` must be unique per view: open state is carried across renders by id. */
export function renderWordChips(words, { id = "word-timestamps", limit = 400 } = {}) {
  if (!Array.isArray(words) || !words.length) return "";
  return `
    <details class="disclosure-compact" id="${escapeHtml(id)}">
      <summary>Timestamps <span class="mono muted ltr-isolate">${words.length}</span> ${icon("chevron-down", { size: 13, className: "disclosure-chevron" })}</summary>
      <div class="disclosure-body">
        <div class="word-chips bidi-text" dir="auto" data-keep-scroll="${escapeHtml(id)}">
          ${words.slice(0, limit).map((w) => {
            const start = typeof w.startMs === "number" ? w.startMs : Math.round((w.start || 0) * 1000);
            const end = typeof w.endMs === "number" ? w.endMs : Math.round((w.end || 0) * 1000);
            const range = `${fmtSec(start)}–${fmtSec(end)}`;
            return `<button type="button" class="word-chip" data-copy-word="${escapeHtml(`${w.text} [${range}]`)}" title="${escapeHtml(range)}"><span>${escapeHtml(w.text)}</span><span class="word-chip-ts mono">${fmtSec(start)}</span></button>`;
          }).join("")}
          ${words.length > limit ? `<span class="text-xs muted ltr-isolate">+${words.length - limit}</span>` : ""}
        </div>
      </div>
    </details>
  `;
}

/** Copy from the page, and say "copied" only when it was. Resolves to whether it was. */
export async function copyText(text, done = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    store.pushToast(done, "success");
    return true;
  } catch {
    store.pushToast("Could not copy. Select the text and copy it by hand.", "error");
    return false;
  }
}

export function wireWordChips(root) {
  root.querySelectorAll("[data-copy-word]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.copyWord || "";
      copyText(val, `Copied ${val}`);
    });
  });
}

/** The language that is written now; in a finished text all of them. Empty until the first one is found, if none was chosen. */
export function shownLangs(d) {
  const lang = d.detectedLang || (d.activeLangSetting === "auto" ? null : d.activeLangSetting);
  return langsOf({ parts: d.phase === "committed" ? d.parts : null, lang });
}

export function lidPill(dictation) {
  const codes = shownLangs(dictation);
  const title = codes.length ? `Language: ${langNames(codes)}` : "The language is not known yet";
  return `<span class="lid-pill mono" title="${escapeHtml(title)}">${escapeHtml(langMark(codes) || "AUTO")}</span>`;
}

/**
 * Compose what the user sees while dictating: committed `finalText` + current crisp `openText`
 * + volatile `tailText`, de-duplicating when the backend echoes the same words in several fields.
 */
export function liveText(d) {
  const committed = d.finalText || "";
  const open = d.openText || "";
  let tail = d.tailText || (open ? "" : d.interimText || "");
  let body = committed;
  if (open) {
    if (!committed || open.startsWith(committed)) body = open;
    else if (committed === open || committed.endsWith(open)) body = committed;
    else body = `${committed} ${open}`;
  }
  if (tail && body) {
    if (body.endsWith(tail)) tail = "";
    else if (tail.startsWith(body)) tail = tail.slice(body.length).trim();
  }
  return { body, tail, full: [body, tail].filter(Boolean).join(" ").trim() };
}

/**
 * The same text as parts, when more than one language was spoken: `mark(settled, newest)` gives the HTML of the part
 * that is still being written. Empty for a text in one language.
 */
export function liveParts(d, mark) {
  if ((d.parts?.length || 0) < 2) return [];
  const { body, tail } = liveText(d);
  const settled = d.finalText || "";
  const open = body.startsWith(settled) ? body.slice(settled.length).trim() : "";
  const last = d.parts.at(-1);
  const text = [last.text, open].filter(Boolean).join(" ");
  return [...d.parts.slice(0, -1), { ...last, text, html: mark(text, tail) }].filter((p) => p.text || p.html);
}

/** Reset every live dictation field (Clear button). */
export function clearLiveText(s) {
  s.dictation.finalText = "";
  s.dictation.interimText = "";
  s.dictation.openText = "";
  s.dictation.tailText = "";
  s.dictation.parts = [];
  s.dictation.words = [];
  s.dictation.transcriptId = "";
  s.dictation.eouProb = null;
  s.dictation.elapsedMs = 0;
}

/* ==========================================================================
   Engine settings (AsrConfig via asr.setConfig), rendered inside Languages > Advanced
   ========================================================================== */
function asrSwitch(id, checked, label, title, disabled = false) {
  return `
    <div class="inset-row" title="${escapeHtml(title)}">
      <label class="ui-prose" for="${id}">${label}</label>
      <button type="button" role="switch" class="switch" id="${id}" aria-checked="${Boolean(checked)}" data-asr-switch${disabled ? " disabled" : ""}></button>
    </div>
  `;
}

export function renderAsrControls(state) {
  const a = state.asr;
  const loaded = state.models.loadedInfo || [];
  const vadReady = state.models.core?.sileroVad === "installed";

  return `
    <div class="col">
      <div class="asr-grid">
        ${rangeField({
          id: "asr-beam", label: "Accuracy", value: a.beam, min: 1, max: 4, data: { "asr-range": "beam" },
          hint: "1 is fastest, 4 is most accurate",
        })}
        ${rangeField({
          id: "asr-threads", label: "Processor Threads", value: a.threads, min: 0, max: 16, format: "threads", data: { "asr-range": "threads" },
          hint: "Auto uses the performance cores",
        })}
      </div>

      <div class="inset-group">
        ${asrSwitch("asr-lowcpu", a.lowCpu, "Save Power", "Uses less of the processor, for battery and long meetings")}
        ${asrSwitch("asr-tinylid", a.enableTinylid, "Detect the Language", "Detects the spoken language")}
        ${asrSwitch("asr-follow", a.enableTinylid && a.followLanguage, "Follow Language Changes", "When you go on in another language, the text follows. Looks only among the Languages to Detect.", !a.enableTinylid)}
        ${asrSwitch("asr-tinypar", a.enableTinypar, "Add Punctuation", "Adds punctuation, casing and paragraphs")}
        <div class="inset-row" title="Hears where speech begins and ends">
          <span class="ui-prose">Speech Detection</span>
          <span class="badge ${vadReady ? "badge-success" : "badge-warning"}">${vadReady ? "Ready" : "Missing"}</span>
        </div>
      </div>

      ${rangeField({
        id: "asr-ctx-score", label: "Context Bias", value: a.contextScore, min: 0, max: 3, step: 0.05,
        format: "score", data: { "asr-range": "contextScore" }, hint: "How strongly vocabulary and context terms are favoured",
      })}
      <div class="field-label">
        <label class="ui-prose" for="asr-ctx-desc">Context Terms</label>
        <textarea class="textarea" id="asr-ctx-desc" rows="2" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Kubernetes, GraphQL, …" data-asr-text="contextDescription">${escapeHtml(a.contextDescription || "")}</textarea>
      </div>

      ${loaded.length ? `
        <div>
          <h3 class="group-label ui-prose">Loaded Models</h3>
          <div class="inset-group">
            ${loaded.map((l) => `
              <div class="inset-row" title="${escapeHtml((l.modelLangs || []).join(", "))}">
                <span class="mono text-xs ltr-isolate">${escapeHtml(l.packId)}</span>
                <span class="mono text-xs muted ltr-isolate">${Number(l.chunkMs) || 0} ms</span>
              </div>
            `).join("")}
          </div>
        </div>
      ` : ""}

      <div class="row-wrap">
        <button type="button" class="btn btn-sm" data-asr-inspect title="List models in memory">${icon("cpu", { size: 13 })} Inspect</button>
        <button type="button" class="btn btn-sm btn-ghost" data-asr-reset title="Restore engine defaults">${icon("rotate-ccw", { size: 13 })} Reset</button>
      </div>
    </div>
  `;
}

export const ASR_DEFAULTS = Object.freeze({
  beam: 4, lowCpu: false, threads: 0, enableTinypar: true, enableTinylid: true, followLanguage: true,
  lidCandidates: [], contextScore: 1.3, contextDescription: "",
});

/** Set the dictation language (Studio + HUD): optimistic local update, awaited RPC, backend re-sync. */
export function setDictationLanguage(code) {
  return mutate("dictation.setLanguage", { lang: code }, {
    optimistic: (s) => {
      s.dictation.activeLangSetting = code;
      if (code !== "auto") {
        const o = s.languageOptions.find((l) => l.code === code);
        s.dictation.detectedLang = code;
        s.dictation.detectedLangRtl = Boolean(o?.rtl);
      }
    },
  });
}

function pushAsr(patch) {
  store.update((s) => { Object.assign(s.asr, patch); });
  rpc("asr.setConfig", { ...store.getState().asr }).catch(() => {});
}

/** From now on this language may be detected too. */
export function addLidLanguage(code) {
  pushAsr({ lidCandidates: [...new Set([...store.getState().asr.lidCandidates, code])] });
}

/**
 * The installed languages that can be told apart, by name. "Arabic" stands for its dialects and "Serbian" for both its
 * scripts; where only variants exist (Chinese, Kurdish), each has its own button and its full name.
 */
function detectableLanguages(state) {
  const installed = new Set(state.models.packs.filter((p) => p.status === "installed").map((p) => p.id));
  const base = (o) => o.code.split(/[-_]/)[0];
  const plain = new Set(state.languageOptions.filter((o) => !o.isVariant).map(base));
  const folded = new Set(state.languageOptions.filter((o) => o.isVariant).map(base));
  return state.languageOptions
    .filter((o) => installed.has(o.packId) && !(o.isVariant && plain.has(base(o))))
    .map((o) => ({ code: o.code, name: !o.isVariant && folded.has(o.code) ? langName(o).replace(/\s*\(.*\)$/, "") : langName(o) }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

/** What the row of buttons means now. All of them off would otherwise look like "nothing is detected". */
function detectNote(state, langs, chosen) {
  const fixed = state.dictation.activeLangSetting || "auto";
  if (fixed !== "auto") return `Auto-Detect is off: ${nameOfLang(fixed)} is written.`;
  if (!state.asr.enableTinylid) return "Detection is turned off under Advanced, Engine.";
  if (state.models.core.tinyLid !== "installed") return "The model that detects languages is not installed. It is under Advanced, Core Engines.";
  if (langs.length < 2) return langs.length ? `Only ${langs[0].name} is installed.` : "No language is installed yet.";
  return chosen ? "Only the chosen languages are detected." : "None chosen: all of them are detected. Choose the ones you speak for fewer mistakes.";
}

/** Which languages Auto-Detect looks for. One model often writes several, and few people speak all of them. */
export function renderLanguagesToDetect(state, { query, open }) {
  const langs = detectableLanguages(state);
  // A chosen language whose model was deleted does not count (lid_candidates_csv)
  const chosen = new Set(state.asr.lidCandidates.filter((c) => langs.some((l) => l.code === c)));
  const setting = state.dictation.activeLangSetting || "auto";
  const off = setting !== "auto" || !state.asr.enableTinylid || state.models.core.tinyLid !== "installed";
  return `
    <section class="languages-detect">
      <div class="row-between">
        <h2 class="group-label ui-prose" id="lid-langs">Languages to Detect</h2>
        <div class="row">
          ${chosen.size && !off ? `<button type="button" class="btn btn-sm btn-ghost" data-lid-clear>Clear</button>` : ""}
          ${renderLanguagePicker(state, { scope: "models", query, open, value: setting })}
        </div>
      </div>
      ${langs.length > 1 ? `
        <div class="region-pills" role="group" aria-labelledby="lid-langs" aria-describedby="lid-note">
          ${langs.map((l) => `<button type="button" aria-pressed="${chosen.has(l.code)}" data-lid-lang="${escapeHtml(l.code)}"${off ? " disabled" : ""}>${escapeHtml(l.name)}</button>`).join("")}
        </div>
      ` : ""}
      <p class="text-xs muted ui-prose" id="lid-note">${escapeHtml(detectNote(state, langs, chosen.size))}</p>
    </section>
  `;
}

export function wireAsrControls(root) {
  root.querySelectorAll("[data-asr-range]").forEach((el) => {
    el.addEventListener("change", () => {
      const key = el.dataset.asrRange;
      const v = key === "contextScore" ? Number(el.value) : parseInt(el.value, 10);
      pushAsr({ [key]: v });
    });
  });
  const flags = { "asr-lowcpu": "lowCpu", "asr-tinylid": "enableTinylid", "asr-follow": "followLanguage", "asr-tinypar": "enableTinypar" };
  root.querySelectorAll("[data-asr-switch]").forEach((el) => {
    el.addEventListener("click", () => {
      const key = flags[el.id];
      if (key) pushAsr({ [key]: el.getAttribute("aria-checked") !== "true" });
    });
  });
  root.querySelector("[data-asr-text]")?.addEventListener("change", (ev) => {
    pushAsr({ contextDescription: ev.target.value });
  });
  root.querySelectorAll("[data-lid-lang]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const s = store.getState();
      const code = btn.dataset.lidLang;
      const chosen = new Set(s.asr.lidCandidates);
      if (!chosen.delete(code)) chosen.add(code);
      // Only what is shown: a code from before that nobody sees could not be taken back
      pushAsr({ lidCandidates: detectableLanguages(s).map((o) => o.code).filter((c) => chosen.has(c)) });
    });
  });
  root.querySelector("[data-lid-clear]")?.addEventListener("click", () => {
    pushAsr({ lidCandidates: [] });
    // The button is gone now, and the focus would go with it
    document.querySelector("[data-lid-lang]")?.focus({ preventScroll: true });
  });
  root.querySelector("[data-asr-reset]")?.addEventListener("click", () => pushAsr({ ...ASR_DEFAULTS, lidCandidates: [] }));
  root.querySelector("[data-asr-inspect]")?.addEventListener("click", async () => {
    try {
      const res = await rpc("models.inspectLoaded", {});
      const list = res?.models || res?.loaded;
      if (Array.isArray(list)) store.update((s) => { s.models.loadedInfo = list; });
    } catch (err) {
      store.pushToast(failText("Inspect failed", err), "error");
    }
  });
}
