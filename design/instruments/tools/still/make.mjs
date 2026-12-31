/* Reads the words off the live page, tab by tab, and writes them as plain HTML for readers without scripts. Nothing is typed by hand here
   that the page says itself, so the two cannot drift apart. It also keeps the comparison in website/llms.txt in step.
   After any change to the words of the page:  PLAYWRIGHT=<playwright-core> node tools/still/make.mjs && python3 tools/still/apply.py && python3 tools/bundle.py */
import { createRequire } from "node:module"; import { pathToFileURL, fileURLToPath } from "node:url"; import { dirname, resolve } from "node:path"; import { readFileSync, writeFileSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright-core");
const OUT = dirname(fileURLToPath(import.meta.url)), HERE = resolve(OUT, "../.."), LLMS = resolve(HERE, "../../website/llms.txt");
const b = await chromium.launch(), c = await b.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US", reducedMotion: "reduce" }), t = await c.newPage(), wrong = [];
t.on("pageerror", (e) => wrong.push(e.message)); await t.goto(pathToFileURL(resolve(HERE, "landing.html")).href); await t.evaluate(() => document.fonts.ready); await t.waitForTimeout(400);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"), upper = (s) => s.replace(/(^|[ (|])([a-z])/g, (_, a, x) => a + x.toUpperCase());
const row = (cells, tag = "td") => "<tr>" + cells.map((x, i) => (i ? `<${tag}>${x}</${tag}>` : `<th scope="${tag === "th" ? "col" : "row"}">${x}</th>`)).join("") + "</tr>";
const head = (cells) => "<tr>" + cells.map((x) => `<th scope="col">${x}</th>`).join("") + "</tr>";
const table = (cap, cols, rows, cls = "") => `<table${cls && ` class="${cls}"`}>\n${cap ? `<caption>${cap}</caption>\n` : ""}<thead>${head(cols)}</thead>\n<tbody>\n${rows.map((r) => row(r)).join("\n")}\n</tbody></table>`;
const save = (name, html) => { writeFileSync(resolve(OUT, name + ".html"), `<div data-still>\n${html}\n</div>\n`); console.log(name.padEnd(12), html.length); };
const clean = (s) => s.replace(/<b>[^<]*<\/b>/g, "").trim();
/** clicks through the tabs of a list and reads what each shows */
const tabs = async (sel, read) => { const out = {}; for (const v of await t.locator(`${sel} [role=tab]`).evaluateAll((l) => l.map((x) => x.dataset.v))) { await t.locator(`${sel} [data-v="${v}"]`).evaluate((n) => n.click()); await t.waitForTimeout(60); out[v] = await t.evaluate(read); } return out; };

/* the ways to get it. at the top only the first one, the way the live box opens */
const box = async (n) => { const out = {}; for (const v of ["mac", "linux", "source"]) { await t.locator("[data-install]").nth(n).locator(`[data-v=${v}]`).evaluate((x) => x.click()); out[v] = await t.locator("[data-install]").nth(n).locator("> div:last-child").innerHTML(); } return out; };
const still = (s) => s.replace(/<button[^>]*data-copy[^>]*>.*?<\/button>/g, ""), top = await box(0);
const PLACE = { mac: "for Mac", linux: "for Linux", source: "from source" };
save("install-top", still(top.mac));
save("install-get", ["mac", "linux", "source"].map((k) => `<h3>${PLACE[k]}</h3>\n${still(k === "mac" ? top[k].replace(/<p class="offer-note">.*?<\/p>/, "") : top[k]).replace(/>download</, ">download for Mac<").replace(/>see the release</, ">see the release for Linux<")}`).join("\n"));

/* what the engine wrote while it heard a sentence */
const hear = await t.evaluate(() => ({ steps: TAKE.steps, final: TAKE.final, pairs: [...document.querySelectorAll("#hearing .vo-pairs button")].map((n) => [n.querySelector("s")?.textContent, n.querySelector("b")?.textContent]).filter((p) => p[0]) }));
const said = (s) => [...hear.final.slice(0, s[1]), s[2]].join(" ").trim(), pick = [960, 1440, 1760, 3840, 4160, 6720, 7040].map((ms) => hear.steps.find((s) => s[0] === ms)).filter(Boolean), last = hear.steps.at(-1);
if (hear.pairs.length !== 6) wrong.push("corrections: " + hear.pairs.length);
const tail = (s) => { const w = said(s); return w.length > 62 ? "… " + w.slice(w.indexOf(" ", w.length - 60) + 1) : w; };
save("hearing", `<p class="cap">a real run on a computer voice. what it wrote after each moment:</p>\n${table("", ["sound heard", "what it had written"], [...pick.map((s) => [(s[0] / 1000).toFixed(1) + " s", esc(tail(s))]), [(last[0] / 1000).toFixed(1) + " s, final", `<b>${esc(hear.final.join(" "))}</b>`]])}
<p>it took back six guesses:</p>\n<ul class="row">${hear.pairs.map(([a, x]) => `<li><s>${esc(a)}</s> became <b>${esc(x)}</b></li>`).join("")}</ul>
<p>the same engine runs in this page, for English, Russian and Ukrainian. it is 36 MB and needs JavaScript. nothing you say leaves this page.</p>`);

/* languages, by part of the world. two of them are written in two ways and count twice: 75 */
const AREA = { europe: "Europe", mena: "Middle East", central_asia: "Central Asia", east_se_asia: "East Asia", south_africa: "South Asia, Africa" };
const lang = await t.evaluate(() => LANGS.packs.map(([, bytes, l, area]) => [bytes / 1e6, area, l.map((x) => (/^(no-|ku-)/.test(x) ? LANGS.names[x][0] : LANGS.names[x][0].replace(/ \(.*/, "")))]));
const seen = new Set(), byArea = Object.keys(AREA).map((a) => { const p = lang.filter((x) => x[1] === a), names = [...new Set(p.flatMap((x) => x[2]))].filter((n) => !seen.has(n)); names.forEach((n) => seen.add(n)); return [AREA[a], upper(names.join(", ")), p.length + (p.length > 1 ? " packs" : " pack")]; });
if (seen.size !== 75 || lang.length !== 38) wrong.push(`languages ${seen.size}, packs ${lang.length}`);
save("skyline", table("the 75 languages it can write, in 38 packs", ["where", "languages", "download"], byArea));

/* figures */
const fig = await tabs("#which", () => [...document.querySelectorAll("#figures > div:not(.axis)")].map((d) => [d.children[0].textContent, d.querySelector("i").style.getPropertyValue("--at"), d.children[2].textContent]));
const bars = (rows) => rows.map(([n, at, v]) => [n, `<span class="meter" aria-hidden="true"><i style="--at:${at}"></i></span>`, v]);
const sized = fig.size.map(([n, at, v]) => [n === "English, Russian, Ukrainian" || /^english/i.test(n) ? "English, Russian, Ukrainian" : n, at, v]);
save("figures", [["how long it takes to write down speech", "speech", "red is the time to write it down", "time", fig.speed], ["how many words it got wrong, in English", "text", "red is the words it got wrong", "wrong words", fig.mistakes], ["what a Mac downloads for English, Russian and Ukrainian", "part", "red is the share of the download", "size", sized]].map(([cap, a, x, z, r]) => table(cap, [a, x, z], bars(r), "bars")).join("\n"));

/* one sentence, five places */
const spoken = await t.textContent("#spoken"), places = {}; for (const [v, name] of await t.locator("#where [role=tab]").evaluateAll((l) => l.map((x) => [x.dataset.v, x.textContent]))) { await t.locator(`#where [data-v="${v}"]`).evaluate((n) => n.click()); await t.waitForTimeout(60); places[v] = [name, await t.evaluate(() => [...document.querySelectorAll("#typed .tok:not(.cut)")].map((n) => n.textContent).join("").trim()), await t.textContent("#rule")]; }
save("places", `<p>you say: <b>${esc(spoken)}</b></p>\n${table("", ["where", "it writes", "why"], Object.values(places).map(([n, w, r]) => [n, `<b>${esc(w)}</b>`, r]))}`);

/* Blood, printed. the quotes come from the source of the piece, so a cut is a cut */
const cords = await t.evaluate((src) => new Function(src + "; return PACKS")(), (() => { const s = readFileSync(resolve(HERE, "kit/cords.js"), "utf8"), a = s.indexOf("const pkg ="), z = s.indexOf("\n  ];", a); return s.slice(a, z) + "\n  ];"; })());
const files = cords.flatMap((k) => k.code.map((q) => ({ ...q, path: `packages/${k.dir}/${q.file}` })));
save("cords", cords.map((k) => { const [p, f] = k.code; return `<h3>${k.tab}</h3>\n<p>${clean(k.cap)} ${k.says}</p>\n<pre class="code"><code>// packages/${k.dir}/${p.file}\n${esc(p.text)}\n\n// packages/${k.dir}/${f.file}:${f.line}\n${esc(f.text)}</code></pre>`; }).join("\n") + `\n<p>${(await t.locator("#cords .cd-read p").last().textContent()).trim()}</p>`);

/* what leaves the app, and the first open */

writeFileSync(resolve(OUT, "name.html"), (await t.innerHTML("#name")).replace("<svg", "<svg data-still") + "\n");

/* beside the others: the three tabs of the live band in one table */
const peers = await t.evaluate(() => { const v = LANDING.beside.views; return { rows: v.asks.table.slice(1).map(([id, ...r]) => { const a = PEERS.apps.find((x) => x.id === id); return [a.name, a.url, v.app.says(id), v.language.says(id), ...r]; }), asks: v.asks.table[0].slice(1), better: [...document.querySelectorAll("#peers dl > div")].map((d) => [d.children[0].textContent, d.children[1].textContent]), last: document.querySelector("#peers .bs-better > p:last-child").innerHTML }; });
save("beside", `${table("six ways to dictate on a Mac", ["app", "Mac download", "with English", ...peers.asks], peers.rows.map(([n, url, ...r]) => [n === "Bloodhush" ? n : `<a href="${url}">${n}</a>`, ...r.map(esc)]), "wide")}\n<h3>what they do better</h3>\n<ul>\n${peers.better.map(([a, x]) => `<li><b>${esc(a)}</b> ${esc(x)}</li>`).join("\n")}\n</ul>\n<p>${peers.last}</p>`);

/* the tests and the gaps */
const src = readFileSync(resolve(HERE, "kit/proof.js"), "utf8"), a0 = src.indexOf("const ROWS = ["), ROWS = new Function(src.slice(a0, src.indexOf("\n  ];", a0) + 5) + "; return ROWS")();
const of = (s) => ROWS.filter((r) => r[1] === s), gap = ([, , what, more]) => `<li><b>${esc(what)}</b>${more ? " " + esc(more) : ""}</li>`, first = (l) => [...l.filter((r) => r[4]).sort((x, y) => x[4] - y[4]), ...l.filter((r) => !r[4])], unheard = of(0).filter((r) => /nobody here has measured/.test(r[3]));
const pass = of(1).length; if (!(await t.textContent("#checks .cap")).startsWith(pass + " tests")) wrong.push("tests: " + pass);
const names = await t.locator("#checks .names span").evaluateAll((l) => l.map((x) => [x.firstChild.textContent, x.querySelector("i").textContent]));
save("checks", `<p class="cap"><b>${pass} tests, all passed on a Mac.</b></p>\n<h3>nobody has tried</h3>\n<ul>\n${first(of(0).filter((r) => !unheard.includes(r))).map(gap).join("\n")}\n<li><b>${unheard.length} of the 38 language packs.</b> ${esc(unheard[0][3])}</li>\n</ul>\n<h3>known to fail</h3>\n<ul>\n${first(of(2)).map(gap).join("\n")}\n</ul>`);

/* the same comparison for language models. "we" is Bloodhush there, because the file is read alone */
const own = (x) => x.replace(/\bwe need\b/g, "Bloodhush needs").replace(/\bwe have\b/g, "Bloodhush has").replace(/\. ours\b/g, ". Bloodhush").replace(/\bours\b/g, "Bloodhush"), said2 = readFileSync(LLMS, "utf8"), from = said2.indexOf("| App |"), to = said2.indexOf("\n### ", from);
if (from < 0 || to < 0) wrong.push("llms.txt: no comparison to replace"); else writeFileSync(LLMS, said2.slice(0, from) + [["App", "Mac download", "With English", "An account", "Without internet", "A year without a word limit"], Array(6).fill("---"), ...peers.rows.map(([n, , ...r]) => [n, ...r])].map((r) => `| ${r.join(" | ")} |`).join("\n") + "\n\nWhat they do better:\n\n" + peers.better.map(([a, x]) => `- ${a} ${own(x)}`).join("\n").replace(/\. b/g, ". B") + "\n\nNames belong to their owners. None of them made or checked this page. [Every source](https://github.com/HMarzban/bloodhush/raw/main/docs/benchmarks/peers.md)\n" + said2.slice(to));
if (/\b(we|ours?)\b/.test(own(peers.better.flat().join(" ")))) wrong.push("llms.txt: a sentence says we");
console.log(names.map((n) => n.join(" ")).join(" | ")); console.log(wrong.length ? "WRONG " + wrong.join("; ") : "fine"); await b.close(); process.exit(wrong.length ? 1 : 0);
