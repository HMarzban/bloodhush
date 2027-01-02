/**
 * The receipt: what was measured while a text was made (History), and what the app uses on this computer (Settings).
 * Every number comes from the app, as it was measured. A value that was not measured has no row: no dash, no zero.
 * What is copied is made from the same rows: no word of the text, no names of files, apps or profiles.
 */
import { announce } from "./announce.js";
import { BRAND } from "./brand.js";
import { icon } from "./icons.js";
import { rpc } from "./ipc.js";
import { langNames, langsOf } from "./language-parts.js";
import { lengthWords, placeIn } from "./recordings.js";
import { CORE_MODELS, escapeHtml, formatBytes, plainName, store } from "./store.js";

/** Words are counted by the spaces between them, and these languages write without. */
const WITHOUT_SPACES = new Set(["zh", "yue", "ja", "th", "km", "lo", "my"]);

/** 312 -> "0.31 s", 40 -> "40 ms", 12400 -> "12.4 s", 130000 -> "2 min 10 s" */
function timeWords(ms) {
  if (ms < 100) return `${ms} ms`;
  return ms < 10_000 ? `${(ms / 1000).toFixed(2)} s` : lengthWords(ms, true);
}

/** How many times faster than playing it: "250×", "5.6×". */
function speedWords(lengthMs, workedMs) {
  const times = lengthMs / workedMs;
  return `${times < 10 ? times.toFixed(1) : Math.round(times).toLocaleString("en")}×`;
}

const WAIT_LABELS = { pasted: "From stop to paste", copied: "From stop to clipboard", text: "From stop to text" };
const WAIT_TITLES = {
  pasted: "From letting go of the key, or pressing Stop, until the text was pasted.",
  copied: "From letting go of the key, or pressing Stop, until the text was on the clipboard.",
  text: "From letting go of the key, or pressing Stop, until the text was ready.",
};

const isRecording = (item) => item.source === "file";

function wordsOf(item) {
  if (!item.wordCount || langsOf(item).some((code) => WITHOUT_SPACES.has(code.split("-")[0]))) return "";
  return item.wordCount.toLocaleString("en");
}

/** What the closed line says, and the row that leads: the wait for a dictation, the speed for a recording. */
function speedOf({ durationMs, receipt: r }) {
  return r?.writtenMs && durationMs && !r.lostMs && !r.readToMs ? speedWords(durationMs, r.writtenMs) : "";
}

const SENT = ["Sent to other computers", "Nothing", "", `By ${BRAND.name}. The app you pasted into may send the text on.`];

/** Rows as [label, value, title, note], those without a value left out. A note is always seen: what a promise does not cover
 *  must not wait for a mouse. */
const known = (rows) => rows.filter(([, value]) => value);

function rowsOf(item) {
  const r = item.receipt;
  const length = ["Length", item.durationMs > 0 && lengthWords(item.durationMs, true)];
  const words = ["Words", wordsOf(item)];
  const languages = ["Languages", langNames(langsOf(item))];
  if (!r) return known([["Not finished", item.unfinishedFile && (item.cleanedText ? `Text up to ${placeIn(item.durationMs)}` : "Nothing was written")], !item.unfinishedFile && length, languages, words].filter(Boolean));
  const speed = speedOf(item);
  return known([
    [WAIT_LABELS[r.put], r.waitMs !== undefined && timeWords(r.waitMs), WAIT_TITLES[r.put]],
    ["Written in", r.writtenMs && lengthWords(r.writtenMs, true), "The work itself, without pauses."],
    ["Speed", speed && `${speed} playback speed`],
    length,
    ["Missing", r.lostMs && lengthWords(r.lostMs)],
    ["Could be read up to", r.readToMs && placeIn(r.readToMs)],
    words,
    languages,
    SENT,
    ["Given to a program on this computer", r.givenTo, "", `For Local Rewrite. ${BRAND.name} cannot see what that program does with the text.`],
  ]);
}

const moreOf = ({ receipt: r }) => known([
  ["Processor time", r.processorMs && timeWords(r.processorMs), "All cores added up. Can be longer than the time you waited."],
  ["Highest memory reading", r.memoryBytes && formatBytes(r.memoryBytes), "The highest of the readings taken while this text was written."],
  ["Models", r.models?.join(", ")],
  ["Paused for dictation", r.pausedMs && lengthWords(r.pausedMs)],
  ["Measured on", r.processor],
  [BRAND.name, r.version],
]);

const factHtml = (rowClass) => ([label, value, title, note]) => `
  <div${rowClass ? ` class="${rowClass}"` : ""}${title ? ` title="${escapeHtml(title)}"` : ""}><dt class="ui-prose">${escapeHtml(label)}${note ? `<small>${escapeHtml(note)}</small>` : ""}</dt><dd><span class="ltr-isolate">${escapeHtml(value)}</span></dd></div>`;

const factsHtml = (rows) => `<dl class="facts">${rows.map(factHtml("")).join("")}</dl>`;

const copyButton = (hook) => `<button type="button" class="btn btn-sm" ${hook}>${icon("copy", { size: 13 })} Copy Receipt</button>`;

const RECEIPT_ID = "history-receipt";

/** The receipt of one text, closed at first: below the text in History. */
export function receiptHtml(item) {
  const r = item.receipt;
  const lead = r && (r.waitMs !== undefined ? timeWords(r.waitMs) : speedOf(item));
  const body = r
    ? `${copyButton(`data-copy-receipt="${escapeHtml(item.id)}"`)}
       <details class="disclosure-compact" id="${RECEIPT_ID}-more">
         <summary id="${RECEIPT_ID}-more-line">More ${icon("chevron-down", { size: 13, className: "disclosure-chevron" })}</summary>
         <div class="disclosure-body">${factsHtml(moreOf(item))}</div>
       </details>`
    : `<p class="text-xs muted ui-prose">${item.unfinishedFile ? "The times of a text that is not finished are not kept." : "Written before version 1.2. The times were not measured."}</p>`;
  return `
    <details class="disclosure-compact" id="${RECEIPT_ID}">
      <summary id="${RECEIPT_ID}-line">Receipt${lead ? ` <span class="mono receipt-lead ltr-isolate">${lead}</span>` : ""} ${icon("chevron-down", { size: 13, className: "disclosure-chevron" })}</summary>
      <div class="disclosure-body">${factsHtml(rowsOf(item))}${body}</div>
    </details>`;
}

/** Opens the receipt of the text that History shows, and brings the keyboard to it. */
export function openReceipt() {
  const details = document.getElementById(RECEIPT_ID);
  if (!details) return;
  details.open = true;
  const line = details.querySelector("summary");
  line.focus({ preventScroll: true });
  details.scrollIntoView({ block: "nearest" });
}

const dayOf = (ms) => new Intl.DateTimeFormat("en-GB", { dateStyle: "long" }).format(ms);

const signature = ({ version, processor, ms }) => `Measured by ${BRAND.name} ${version}${processor ? ` on ${processor}` : ""}, ${dayOf(ms)}`;

const linesOf = (lines) => lines.filter(Boolean).join("\n");

/** To paste anywhere. The address of the program for Local Rewrite stays out: it may say something about the computer. */
export function receiptText(item) {
  const r = item.receipt;
  const kind = isRecording(item) ? "Recording" : item.source === "meeting" ? "Meeting" : "Dictation";
  const words = wordsOf(item);
  const speed = speedOf(item);
  const more = Object.fromEntries(moreOf(item));
  return linesOf([
    `${BRAND.name} receipt`,
    `${kind} of ${lengthWords(item.durationMs, true)}${words ? `, ${words} ${words === "1" ? "word" : "words"}` : ""}`,
    r.waitMs !== undefined && `${WAIT_LABELS[r.put]}: ${timeWords(r.waitMs)}`,
    r.writtenMs && `Written in ${lengthWords(r.writtenMs, true)}${speed ? `, ${speed} playback speed` : ""}`,
    r.pausedMs && `Paused for dictation: ${more["Paused for dictation"]}`,
    r.lostMs && `Missing: ${lengthWords(r.lostMs)}`,
    r.readToMs && `Could be read up to: ${placeIn(r.readToMs)}`,
    `Languages: ${langNames(langsOf(item))}`,
    `Sent to other computers by ${BRAND.name}: nothing`,
    r.givenTo && "Given to another program on the same computer: yes (Local Rewrite)",
    more["Processor time"] && `Processor time: ${more["Processor time"]}`,
    more["Highest memory reading"] && `Highest memory reading: ${more["Highest memory reading"]}`,
    signature({ ...r, ms: item.createdAtMs }),
  ]);
}

/* ==========================================================================
   The whole app: Settings > Receipt
   ========================================================================== */
const clockTime = (ms) => new Intl.DateTimeFormat(undefined, { timeStyle: "medium" }).format(ms);
const shortDay = (ms) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(ms);

const NOT_READ = "The numbers could not be read.";

/** Asks the app for its numbers now. With `tell` a screen reader hears that they are new. */
export async function readAppReceipt(tell) {
  const app = await rpc("receipt.read").catch(() => null);
  if (!app?.measuredAtMs) {
    announce(NOT_READ);
    return { failed: true };
  }
  if (tell) announce(`Measured at ${clockTime(app.measuredAtMs)}`);
  return app;
}

/** "http://127.0.0.1:11434/v1" -> "127.0.0.1:11434" */
const addressOf = (endpoint) => String(endpoint || "").replace(/^http:\/\//, "").split("/")[0];

const ENDS = [["done", "done"], ["failed", "failed"], ["cancelled", "cancelled"]];

function countOf(downloads) {
  if (!downloads.length) return "None";
  return ENDS.map(([end, word]) => [downloads.filter((d) => d.end === end).length, word]).filter(([n]) => n).map(([n, word]) => `${n} ${word}`).join(", ");
}

const serversOf = (downloads) => [...new Set(downloads.flatMap((d) => d.servers))].join(", ");

const packName = (id) => plainName(store.getState().models.packs.find((p) => p.id === id)?.nameEn || CORE_MODELS.find((c) => c.id === id)?.name) || id;

const diskWords = (bytes) => bytes !== undefined && (bytes ? formatBytes(bytes) : "None");

const diskRows = (app) => known([
  ["Languages on disk", diskWords(app.languagesBytes), "The files of the languages and their helpers, as they are on the disk."],
  ["History on disk", diskWords(app.historyBytes)],
  ["App on disk", diskWords(app.appBytes)],
]);

function downloadHtml(d) {
  const end = { failed: "Failed", cancelled: "Cancelled" }[d.end];
  return `
    <li>
      <span class="ui-prose">${escapeHtml(packName(d.packId))}</span>
      <span class="text-xs muted">${[end, `<span class="ltr-isolate">${formatBytes(d.bytes)}</span>`, `<bdi>${escapeHtml(shortDay(d.atMs))}</bdi>`].filter(Boolean).join(" · ")}</span>
      ${d.servers.length ? `<span class="text-xs muted"><span class="ltr-isolate">from ${escapeHtml(d.servers.join(", "))}</span></span>` : ""}
    </li>`;
}

const section = (label, rows, more = "") => `
  <section>
    <h2 class="group-label ui-prose">${label}</h2>
    <dl class="inset-group">${rows.map(factHtml("inset-row")).join("")}</dl>
    ${more}
  </section>`;

const note = (text) => `<p class="text-xs muted ui-prose facts-note">${text}</p>`;

/** True as long as tests/ui/receipt.mjs finds the same in the package files. */
const HOW_BUILT = [
  `The inside of ${BRAND.name} is made of eight parts in the language Blood. Each part has to say what it may touch: files, the clock, the network. If its code touches anything else, the app cannot be built at all.`,
  "Four of the eight may touch nothing. They look after the keys, clean up your text, know the languages, and hold the messages between the parts. None of the eight may use the network. So the code that cleans and saves your text cannot send it anywhere by itself. None of them switches off the checks that guard the memory.",
  "Listening, recognising speech, pasting, downloads and Local Rewrite are done by another part, written in Rust. These limits do not cover it. Its code is open to read: github.com/HMarzban/bloodhush",
];

export function appReceiptHtml(state, app, disclosure) {
  const rewrite = state.rewriteConfig;
  const downloads = app?.downloads;
  const speech = section("Your speech", [
    ["Speech and text sent to other computers", "Nothing", "", `By ${BRAND.name}. The apps you paste into may send the text on.`],
    ["Sound of your dictations", "Not kept"],
    ["Local Rewrite", rewrite.enabled ? `On, ${addressOf(rewrite.endpoint)}` : "Off, except with its shortcut", "", "Gives the text to a program on this computer. It may have a server of its own."],
  ], note(`${BRAND.name} goes online only to download languages and their helper files. The server then sees your internet address and the name of the file, never your speech or text.`));

  const isEmpty = !app?.measuredAtMs;
  const empty = (labels) => labels.map((label) => [label, "\u00a0"]);
  const numbers = app?.failed ? `<p class="ui-prose">${NOT_READ}</p>` : `
    ${isEmpty || downloads ? section("Downloads", isEmpty ? empty(["Downloads", "From"]) : known([["Downloads", countOf(downloads)], ["From", serversOf(downloads)]]), `
      ${app?.olderDownloads ? note("Counted since version 1.2.") : ""}
      ${downloads?.length ? disclosure("receipt-downloads", "All Downloads", `<ul class="download-list">${downloads.map(downloadHtml).join("")}</ul>`) : ""}`) : ""}
    ${section("This computer", isEmpty ? empty(["Memory now", "Languages on disk", "History on disk", "App on disk"]) : known([
      ["Memory now", app.memoryBytes && formatBytes(app.memoryBytes), "", "Without the part of the system that draws this window."],
      ...diskRows(app),
    ]))}`;

  const off = state.connectionMode === "offline" ? " disabled" : "";
  return `
    <div class="receipt-app" aria-busy="${Boolean(app?.isReading && isEmpty)}">
      ${speech}
      ${numbers}
      <div class="row-between row-wrap">
        <span class="text-xs muted ui-prose">${isEmpty ? "" : `Measured at <bdi>${escapeHtml(clockTime(app.measuredAtMs))}</bdi>`}</span>
        <div class="row">
          <button type="button" class="btn btn-sm btn-ghost" data-action="measure-again"${off}>Measure Again</button>
          ${copyButton(`data-action="copy-app-receipt"${isEmpty ? " disabled" : off}`)}
        </div>
      </div>
      ${disclosure("receipt-built", "How It Is Built", HOW_BUILT.map((p) => `<p class="ui-prose">${p}</p>`).join(""))}
    </div>`;
}

export function appReceiptText(app) {
  const disk = diskRows(app).map(([label, value]) => `${label.split(" ")[0].toLowerCase()} ${value === "None" ? "none" : value}`).join(", ");
  const from = app.downloads && serversOf(app.downloads);
  return linesOf([
    `${BRAND.name} receipt`,
    `Speech and text sent to other computers by ${BRAND.name}: nothing`,
    app.downloads && `Downloads since version 1.2: ${app.downloads.length ? countOf(app.downloads) : "none"}${from ? `, from ${from}` : ""}`,
    app.memoryBytes && `Memory: ${formatBytes(app.memoryBytes)}, without the window`,
    disk && `On disk: ${disk}`,
    signature({ ...app, ms: app.measuredAtMs }),
  ]);
}
