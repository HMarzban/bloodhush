/**
 * The rows of Dictate > Files: one for each recording, from waiting to done.
 * A row is changed in place, so a selection, the focus and the bar stay while the work goes on.
 */
import { icon } from "./icons.js";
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

/** The work on top, then those that wait in their order, then what has ended, the newest first. */
function inOrder(jobs) {
  const open = jobs.filter((j) => !hasEnded(j)).reverse();
  const isAtWork = (j) => j.status !== "queued";
  return [...open.filter(isAtWork), ...open.filter((j) => !isAtWork(j)), ...jobs.filter(hasEnded)];
}

function stateWords(job) {
  if (job.status === "done") return job.readToMs ? "Done, end missing" : "Done";
  if (ENDED[job.status]) return ENDED[job.status];
  if (job.status === "queued") return "Waiting";
  if (job.status === "paused") return "Paused while you dictate";
  const pct = percent(job);
  if (!pct) return "Starting…";
  return job.minutesLeft ? `${pct}% · About ${job.minutesLeft} min left` : `${pct}%`;
}

/** 100 is said by "Done" alone. */
const percent = (job) => Math.min(99, Math.floor((job.progress || 0) * 100));

/** The name without its middle when there is no room: the ending tells recordings apart. */
function nameHtml(name) {
  const at = Math.max(0, name.length - 10);
  return `<span class="file-job-name" title="${escapeHtml(name)}"><span class="ltr-isolate"><span>${escapeHtml(name.slice(0, at))}</span><span>${escapeHtml(name.slice(at))}</span></span></span>`;
}

/** The language file that this recording needs and that is not here. */
const packToInstall = (job, state) => job.missing && state.models.packs.find((p) => p.languages?.includes(job.missing.lang) && p.status !== "installed");

function missingHtml(job, state) {
  const { missing } = job;
  if (!missing) return "";
  const why = job.status === "done"
    ? `<div class="text-xs ui-prose">Some speech between ${lengthWords(missing.fromMs)} and ${lengthWords(missing.toMs)} sounds like ${escapeHtml(missing.name)}, which is not installed. Those words may be wrong.</div>`
    : "";
  const pack = packToInstall(job, state);
  if (!pack) return why;
  return why + (["downloading", "verifying"].includes(pack.status)
    ? `<div class="text-xs muted ui-prose">Installing ${escapeHtml(missing.name)}… ${Math.round((pack.progress || 0) * 100)}%</div>`
    : `<div class="row"><button type="button" class="btn btn-sm" data-job-install="${escapeHtml(pack.id)}">${icon("download", { size: 13 })} Install ${escapeHtml(missing.name)}</button></div>`);
}

function rowHtml(job, state) {
  const ended = hasEnded(job);
  const name = job.filename || job.id;
  const entry = job.status === "done" && job.transcriptId ? state.history.find((h) => h.id === job.transcriptId) : null;
  const text = (entry?.cleanedText || job.text || "").slice(0, BEGINNING);
  const langs = job.langs?.length ? job.langs : job.detectedLang ? [job.detectedLang] : [];
  // In the browser of a developer the copy of the recording is gone after the work
  const again = ended && state.connectionMode !== "http" && (job.status !== "done" || job.missing) && !packToInstall(job, state);
  const atWork = !ended && job.status !== "queued";
  const silent = job.status === "done" && !job.transcriptId && !text;
  const speed = job.status === "done" && !silent && job.lengthMs && job.workedMs
    ? `${lengthWords(job.lengthMs)} recording, written in ${lengthWords(job.workedMs, true)}${job.wasPaused ? ", paused for dictation" : ""}` : "";
  return `
    <div class="inset-row-col file-job" data-job="${escapeHtml(job.id)}" data-job-status="${escapeHtml(job.status)}">
      <div class="file-job-head">
        ${nameHtml(name)}
        <span class="row text-xs muted file-job-state">
          ${langs.length ? `<span class="mono ltr-isolate">${escapeHtml(langs.map((l) => l.toUpperCase()).join(", "))}</span>` : ""}
          <span class="ui-prose" data-job-state>${stateWords(job)}</span>
          ${ended ? "" : `<button type="button" class="btn btn-sm btn-ghost btn-icon" data-job-cancel aria-label="Cancel ${escapeHtml(name)}" title="Cancel">${icon("x", { size: 13 })}</button>`}
        </span>
      </div>
      ${atWork ? `<div class="progress-track" role="progressbar" aria-label="${escapeHtml(name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent(job)}"><div class="progress-fill" style="inline-size:${percent(job)}%"></div></div>` : ""}
      ${job.status === "error" && job.error ? `<div class="text-xs pack-error ui-prose">${escapeHtml(job.error)}</div>` : ""}
      ${speed ? `<div class="text-xs muted ui-prose" data-job-speed>${speed}</div>` : ""}
      ${job.readToMs ? `<div class="text-xs ui-prose">The recording could be read up to ${lengthWords(job.readToMs)}.</div>` : ""}
      ${missingHtml(job, state)}
      ${text || atWork ? `<div class="bidi-text file-job-text${atWork ? " is-steady" : ""}" dir="auto">${escapeHtml(text)}</div>` : ""}
      ${silent ? `<div class="text-xs muted ui-prose">No words were heard</div>` : ""}
      ${entry || again ? `
        <div class="row-wrap">
          ${entry ? `<button type="button" class="btn btn-sm" data-job-copy aria-label="Copy the text of ${escapeHtml(name)}">${icon("copy", { size: 13 })} Copy</button>
          <button type="button" class="btn btn-sm btn-ghost" data-job-open aria-label="Open ${escapeHtml(name)} in History">Open in History</button>` : ""}
          ${again ? `<button type="button" class="btn btn-sm${entry ? " btn-ghost" : ""}" data-job-again aria-label="Transcribe ${escapeHtml(name)} again">${icon("rotate-ccw", { size: 13 })} Transcribe Again</button>` : ""}
        </div>` : ""}
    </div>`;
}

export const recordingsHtml = (state) => inOrder(state.fileJobs).map((job) => rowHtml(job, state)).join("");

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
  let before = list.firstElementChild;
  for (const node of [...fresh.content.children]) {
    const old = rows.get(node.dataset.job);
    rows.delete(node.dataset.job);
    if (old) change(old, node);
    if (old && old === before) before = old.nextElementSibling;
    else list.insertBefore(old || node, before);
  }
  rows.forEach((el) => el.remove());
  // A row that moved, or whose button is gone, keeps the focus in it
  if (active && document.activeElement !== active) {
    (active.isConnected ? active : row?.isConnected ? row.querySelector("button") : list.querySelector("button"))?.focus({ preventScroll: true });
  }
}

/** One listener for all rows: they come and go. */
export function wireRecordings(list, { cancel, again, install, copy, open }) {
  list.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    const job = store.getState().fileJobs.find((j) => j.id === btn?.closest("[data-job]")?.dataset.job);
    if (!job) return;
    if (btn.hasAttribute("data-job-cancel")) cancel(job);
    else if (btn.hasAttribute("data-job-again")) again(job);
    else if (btn.hasAttribute("data-job-copy")) copy(job);
    else if (btn.hasAttribute("data-job-open")) open(job);
    else if (btn.dataset.jobInstall) install(btn.dataset.jobInstall);
  });
}

/** Says the end of a recording once, wherever the person is in the app. */
export function tellEnd(job) {
  let host = document.getElementById("recording-news");
  if (!host) {
    host = Object.assign(document.createElement("div"), { id: "recording-news", className: "sr-only" });
    host.setAttribute("role", "status");
    document.body.append(host);
  }
  const how = { done: "is done", error: "failed", cancelled: "was cancelled" }[job.status];
  // The region has to be there before its words are
  setTimeout(() => { host.textContent = `${job.filename || "The recording"} ${how}`; }, 50);
}
