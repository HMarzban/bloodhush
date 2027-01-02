/**
 * The rows of Dictate > Files: one for each recording, from waiting to done.
 * A row is changed in place, so a selection, the focus and the bar stay while the work goes on.
 */
import { announce } from "./announce.js";
import { icon } from "./icons.js";
import { langMark, langNames, partsHtml } from "./language-parts.js";
import { store, escapeHtml } from "./store.js";

const ENDED = { done: "Done", error: "Failed", cancelled: "Cancelled" };
/** Only the beginning; all of the text is in History */
const BEGINNING = 600;

export const hasEnded = (job) => Boolean(ENDED[job.status]);

/** 264000 -> "4 min 24 s". Below a minute with a tenth, if `exact`. */
export function lengthWords(ms, exact = false) {
  if (exact && ms < 59_950) return `${Math.max(0.1, ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  const [h, min] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
  if (h) return `${h} h${min ? ` ${min} min` : ""}`;
  return [min ? `${min} min` : "", s % 60 || !min ? `${s % 60} s` : ""].filter(Boolean).join(" ");
}

/** A place in a recording as a player shows it: 760000 -> "12:40", 4360000 -> "1:12:40". */
export function placeIn(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  const [h, min, sec] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0"));
  return Number(h) ? `${Number(h)}:${min}:${sec}` : `${Number(min)}:${sec}`;
}

const placeHtml = (ms) => `<span class="ltr-isolate">${placeIn(ms)}</span>`;

/** The work on top, then those that wait in their order, then what has ended, the newest first. */
function inOrder(jobs) {
  const open = jobs.filter((j) => !hasEnded(j)).reverse();
  const isAtWork = (j) => j.status !== "queued";
  return [...open.filter(isAtWork), ...open.filter((j) => !isAtWork(j)), ...jobs.filter(hasEnded)];
}

const isSilent = (job) => job.status === "done" && !job.transcriptId && !job.text;

/** What the end of the work left out: "end missing", "25 s missing". */
const gapWords = (job) => [job.lost && `${lengthWords(job.lost.ms)} missing`, job.readToMs && "end missing"].filter(Boolean).join(", ");

function stateWords(job) {
  if (job.status === "done") return ["Done", gapWords(job)].filter(Boolean).join(", ");
  if (ENDED[job.status]) return ENDED[job.status];
  if (job.status === "queued") return "Waiting";
  if (job.status === "paused") return "Paused while you dictate";
  const pct = percent(job);
  if (!pct) return "Starting…";
  return job.minutesLeft ? `${pct}% · About ${job.minutesLeft} min left` : `${pct}%`;
}

/** 100 is said by "Done" alone. */
const percent = (job) => Math.min(99, Math.floor((job.progress || 0) * 100));

/** The name without its middle when there is no room: the ending tells recordings apart, and begins at a letter. */
function nameHtml(name) {
  let at = name.length > 24 ? name.length - 10 : 0;
  while (at > 0 && at < name.length - 5 && /[\s,._-]/.test(name[at])) at += 1;
  return `<span class="file-job-name" title="${escapeHtml(name)}"><span class="sr-only">${escapeHtml(name)}</span><span class="ltr-isolate" aria-hidden="true"><span>${escapeHtml(name.slice(0, at))}</span><span>${escapeHtml(name.slice(at))}</span></span></span>`;
}

const packOf = (job, state) => job.missing && state.models.packs.find((p) => p.languages?.includes(job.missing.lang));

const warning = (html) => `<div class="text-xs file-job-warning">${icon("alert", { size: 13 })}<span class="ui-prose">${html}</span></div>`;

/** A language that this recording needs and that was not here. */
function missingHtml(job, state) {
  const { missing } = job;
  if (!missing) return "";
  const pack = packOf(job, state);
  const name = escapeHtml(missing.name);
  const isHere = pack?.status === "installed";
  const where = `Some speech between ${placeHtml(missing.fromMs)} and ${placeHtml(missing.toMs)} sounds like ${name}, which`;
  const why = job.status !== "done" ? ""
    : warning(isHere ? `${where} was not installed. Transcribe again to correct it.` : `${where} is not installed. Those words may be wrong.`);
  if (isHere) return job.status === "done" ? why : `<div class="text-xs ui-prose">${name} is installed now. Transcribe this recording again.</div>`;
  const comes = pack && ["downloading", "verifying"].includes(pack.status);
  return why + (comes ? `<div class="text-xs muted ui-prose">Installing ${name}… ${Math.round((pack.progress || 0) * 100)}%</div>` : "");
}

/** The beginning of the text, each language in its own direction. */
function beginningHtml({ text, parts }) {
  if (!(parts?.length > 1)) return escapeHtml((text || "").slice(0, BEGINNING));
  let room = BEGINNING;
  const shown = [];
  for (const p of parts) {
    if (room <= 0) break;
    shown.push({ ...p, text: p.text.slice(0, room) });
    room -= p.text.length;
  }
  return partsHtml(shown);
}

function rowHtml(job, state) {
  const ended = hasEnded(job);
  const id = escapeHtml(job.id);
  const name = job.filename || job.id;
  const said = escapeHtml(name);
  const entry = ended && job.transcriptId ? state.history.find((h) => h.id === job.transcriptId) : null;
  const atWork = !ended && job.status !== "queued";
  // Without an entry there is nothing to open or to copy, so its beginning would only promise a text
  const text = entry ? beginningHtml({ text: entry.cleanedText, parts: entry.parts }) : atWork || job.transcriptId ? beginningHtml(job) : "";
  const langs = job.langs?.length ? job.langs : job.detectedLang ? [job.detectedLang] : [];
  const pack = packOf(job, state);
  const canInstall = pack && !["installed", "downloading", "verifying"].includes(pack.status);
  // In the browser of a developer the copy of the recording is gone after the work
  const again = ended && state.connectionMode !== "http" && (job.status !== "done" || job.missing || job.lost) && !(pack && pack.status !== "installed");
  const inLangs = langs.length > 2 ? ` ${langNames(langs)}` : "";
  const speed = job.status === "done" && !isSilent(job) && job.lengthMs && job.workedMs
    ? `${lengthWords(job.lengthMs)} recording, written in ${lengthWords(job.workedMs, true)}${job.wasPaused ? ", paused for dictation" : ""}${inLangs && `.${escapeHtml(inLangs)}`}` : "";
  const quiet = entry ? " btn-ghost" : "";
  const actions = [
    entry && `<button type="button" class="btn btn-sm" data-job-copy="${id}" aria-label="Copy, ${said}">${icon("copy", { size: 13 })} Copy</button>`,
    entry && `<button type="button" class="btn btn-sm btn-ghost" data-job-open="${id}" aria-label="Open in History, ${said}">Open in History</button>`,
    entry?.receipt && `<button type="button" class="btn btn-sm btn-ghost" data-job-receipt="${id}" aria-label="Receipt, ${said}">Receipt</button>`,
    again && `<button type="button" class="btn btn-sm${quiet}" data-job-again="${id}" aria-label="Transcribe Again, ${said}">${icon("rotate-ccw", { size: 13 })} Transcribe Again</button>`,
    canInstall && `<button type="button" class="btn btn-sm${quiet}" data-job-install="${id}" aria-label="Install ${escapeHtml(job.missing.name)}, for ${said}">${icon("download", { size: 13 })} Install ${escapeHtml(job.missing.name)}</button>`,
  ].filter(Boolean);
  const isPart = job.lost && job.lost.ms >= job.lost.toMs - job.lost.fromMs;
  return `
    <div class="inset-row-col file-job" data-job="${id}" data-job-status="${escapeHtml(job.status)}" role="group" tabindex="-1" aria-label="${said}, ${escapeHtml(ended ? stateWords(job) : job.status === "queued" ? "Waiting" : "At work")}">
      <div class="file-job-head">
        ${nameHtml(name)}
        <span class="row text-xs muted file-job-state">
          ${langs.length ? `<span class="ltr-isolate" title="${escapeHtml(langNames(langs))}" aria-hidden="true">${escapeHtml(langMark(langs))}</span><span aria-hidden="true">·</span><span class="sr-only">${escapeHtml(langNames(langs))}</span>` : ""}
          <span class="ui-prose" data-job-state>${stateWords(job)}</span>
          ${ended
            ? `<button type="button" class="btn btn-sm btn-ghost btn-icon file-job-x" data-job-remove="${id}" aria-label="Remove ${said}" title="Remove from this list">${icon("x", { size: 13 })}</button>`
            : `<button type="button" class="btn btn-sm btn-ghost btn-icon file-job-x" data-job-cancel="${id}" aria-label="Cancel ${said}" title="Cancel">${icon("x", { size: 13 })}</button>`}
        </span>
      </div>
      ${atWork ? `<div class="progress-track" role="progressbar" aria-label="${said}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent(job)}"><div class="progress-fill" style="--p:${percent(job)}"></div></div>` : ""}
      ${job.status === "error" && job.error && !(pack?.status === "installed") ? `<div class="text-xs pack-error ui-prose">${escapeHtml(job.error)}</div>` : ""}
      ${speed ? `<div class="text-xs muted ui-prose" data-job-speed>${speed}</div>` : ""}
      ${job.keptToMs ? `<div class="text-xs ui-prose">The text up to ${placeHtml(job.keptToMs)} is in History.</div>` : ""}
      ${job.readToMs ? warning(`The recording could be read up to ${placeHtml(job.readToMs)}.`) : ""}
      ${job.lost ? warning(`${isPart ? "The part" : "Parts"} between ${placeHtml(job.lost.fromMs)} and ${placeHtml(job.lost.toMs)} could not be transcribed.`) : ""}
      ${missingHtml(job, state)}
      ${text || atWork ? `<div class="bidi-text file-job-text${atWork ? " is-steady" : ""}" dir="auto">${text}</div>` : ""}
      ${isSilent(job) ? `<div class="text-xs muted ui-prose">No words were heard</div>` : ""}
      ${actions.length ? `<div class="row-wrap">${actions.join("")}</div>` : ""}
    </div>`;
}

const recordingsHtml = (state) => inOrder(state.fileJobs).map((job) => rowHtml(job, state)).join("");

/** Gives `old` the attributes and the children of `fresh`; whatever is the same is left alone. */
function change(old, fresh) {
  for (const { name } of [...old.attributes]) if (!fresh.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of fresh.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  const next = [...fresh.childNodes];
  const now = [...old.childNodes];
  next.forEach((node, i) => {
    const at = now[i];
    if (!at) old.append(node);
    else if (at.isEqualNode(node)) return;
    else if (at.nodeType === 3 && node.nodeType === 3) at.data = node.data;
    else if (at.nodeType === 1 && at.nodeName === node.nodeName && at.nodeName !== "BUTTON") change(at, node);
    else at.replaceWith(node);
  });
  now.slice(next.length).forEach((node) => node.remove());
}

const drawn = new WeakMap();

/** Brings the list up to date. Each row stays the same element for as long as it is there. */
export function patchRecordings(list, state) {
  const html = recordingsHtml(state);
  if (drawn.get(list) === html) return;
  drawn.set(list, html);
  const active = list.contains(document.activeElement) ? document.activeElement : null;
  const row = active?.closest("[data-job]");
  const fresh = document.createElement("template");
  fresh.innerHTML = html;
  const rows = new Map([...list.children].map((el) => [el.dataset.job, el]));
  const at = [...list.children].indexOf(row);
  let before = list.firstElementChild;
  for (const node of [...fresh.content.children]) {
    const old = rows.get(node.dataset.job);
    rows.delete(node.dataset.job);
    if (old) change(old, node);
    if (old && old === before) before = old.nextElementSibling;
    else list.insertBefore(old || node, before);
  }
  rows.forEach((el) => el.remove());
  // Never to a button: a second press of the same key would do something else there
  if (active && document.activeElement !== active) {
    const next = active.isConnected ? active : row?.isConnected ? row : list.children[Math.min(at, list.childElementCount - 1)];
    next?.focus({ preventScroll: true });
  }
}

export const focusRecording = (list, id) => [...(list?.children || [])].find((el) => el.dataset.job === id)?.focus();

/** One listener for all rows: they come and go. `actions` are named like the hooks of the buttons. */
export function wireRecordings(list, actions) {
  list.addEventListener("click", (ev) => {
    const data = ev.target.closest("button")?.dataset || {};
    const hook = Object.keys(data).find((key) => key.startsWith("job"));
    const job = hook && store.getState().fileJobs.find((j) => j.id === data[hook]);
    if (job) actions[hook.slice(3).toLowerCase()](job);
  });
}

/** Says the end of a recording once, wherever the person is in the app. */
export function tellEnd(job) {
  const name = job.filename || "The recording";
  if (job.status === "cancelled") return announce(`${name} was cancelled`);
  if (job.status === "error") return announce(`${name} failed. ${job.error || ""}`.trim());
  const gap = gapWords(job);
  const more = isSilent(job) ? ". No words were heard" : job.missing ? ". Some words may be wrong" : "";
  announce(`${name} is done${gap ? `, ${gap}` : ""}${more}`);
}
