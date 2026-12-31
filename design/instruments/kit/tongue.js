/* The visitor's language. Sample sentences follow the browser, or the choice made in a list. Needs languages.js.
   Tongue.now, Tongue.on(fn), Tongue.set(id), Tongue.picker(select), Tongue.asked, Tongue.pack(id) */
(() => {
  // The same plain sentence in every language: the meeting is tomorrow at ten in the office. Words are listed one by one.
  // `solid` scripts are written without spaces. Written for this page, never output of the engine.
  const SAY = {
    en: "The meeting is tomorrow at ten in the office.", es: "La reunión es mañana a las diez en la oficina.", pt: "A reunião é amanhã às dez no escritório.",
    fr: "La réunion a lieu demain à dix heures au bureau.", de: "Die Besprechung ist morgen um zehn im Büro.", it: "La riunione è domani alle dieci in ufficio.",
    nl: "De vergadering is morgen om tien uur op kantoor.", sv: "Mötet är i morgon klockan tio på kontoret.", da: "Mødet er i morgen klokken ti på kontoret.", no: "Møtet er i morgen klokken ti på kontoret.",
    fi: "Kokous on huomenna kymmeneltä toimistolla.", pl: "Spotkanie jest jutro o dziesiątej w biurze.", cs: "Schůzka je zítra v deset v kanceláři.", hu: "A megbeszélés holnap tízkor lesz az irodában.",
    ro: "Ședința este mâine la ora zece la birou.", el: "Η συνάντηση είναι αύριο στις δέκα στο γραφείο.", bg: "Срещата е утре в десет в офиса.", ru: "Встреча пройдёт завтра в десять утра в офисе.", uk: "Зустріч відбудеться завтра о десятій ранку в офісі.",
    tr: "Toplantı yarın saat onda ofiste.", ar: "الاجتماع غدًا في الساعة العاشرة في المكتب.", he: "הפגישה מחר בעשר במשרד.", fa: "جلسه فردا ساعت ده صبح در دفتر برگزار می‌شود.", ur: "میٹنگ کل صبح دس بجے دفتر میں ہے۔",
    hi: "बैठक कल सुबह दस बजे दफ़्तर में है।", bn: "সভা আগামীকাল সকাল দশটায় অফিসে হবে।", th: "การประชุม จะมีขึ้น พรุ่งนี้ ตอน สิบโมงเช้า ที่ สำนักงาน", vi: "Cuộc họp diễn ra lúc mười giờ sáng mai tại văn phòng.", id: "Rapat diadakan besok pukul sepuluh di kantor.",
    zh: "会议 明天 上午 十点 在 办公室 举行。", "zh-Hant": "會議 明天 上午 十點 在 辦公室 舉行。", ja: "会議は 明日の 朝 十時に オフィスで 行われます。", ko: "회의는 내일 오전 열 시에 사무실에서 열립니다.",
  };
  const RTL = ["ar", "he", "fa", "ur"], SOLID = ["zh", "zh-Hant", "ja", "th"], KEY = "bloodhush.tongue";
  const SAME = { nb: "no", nn: "no", iw: "he", in: "id", fil: "tl", ckb: "ku", kmr: "ku" };
  const title = (tag, inside = "en") => { try { return new Intl.DisplayNames([inside], { type: "language" }).of(tag).toLowerCase(); } catch { return tag; } };
  const split = (tag) => {
    const [first, ...rest] = String(tag).split("-"), low = first.toLowerCase(), base = SAME[low] || low;
    return base === "zh" && rest.some((r) => /^(hant|tw|hk|mo)$/i.test(r)) ? "zh-Hant" : base;
  };
  const make = (id) => {
    const words = SAY[id].split(" "), names = { "zh-Hant": ["chinese, traditional", "中文 繁體"], zh: ["chinese, simplified", "中文 简体"] }[id];
    return { id, words, rtl: RTL.includes(id), solid: SOLID.includes(id), text: words.join(SOLID.includes(id) ? "" : " "), name: names?.[0] || LANGS.names[id]?.[0].replace(/ \(.*/, "") || title(id), native: names?.[1] || LANGS.names[id]?.[1].replace(/ الفصحى| \(.*/, "") || { no: "Norsk" }[id] };
  };
  const list = Object.keys(SAY).map(make), get = (id) => list.find((t) => t.id === id);

  /* the first pack that has a language, never the old one */
  const pack = (tag) => { const id = split(tag), fit = (l) => l === id || l.split(/[-_]/)[0] === id; return LANGS.packs.find((p) => !p[4] && p[2].some(fit)); };

  const wants = navigator.languages?.length ? [...navigator.languages] : [navigator.language || "en"];
  let kept = null; try { kept = localStorage.getItem(KEY); } catch { /* a closed frame has no memory */ }
  const asked = wants.map(split).find(get);
  let now = get(kept) || get(asked) || get("en"), byHand = !!get(kept);
  const ears = [];
  const set = (id, { tell = true } = {}) => {
    if (!get(id) || (id === now.id && byHand)) return;
    now = get(id); byHand = true;
    try { localStorage.setItem(KEY, id); } catch { /* same */ }
    if (tell && window.parent !== window) window.parent.postMessage({ inkTongue: id }, "*");
    ears.forEach((f) => f(now));
  };
  addEventListener("message", (e) => { if (e.source === window.parent && window.parent !== window && get(e.data?.inkTongue)) set(e.data.inkTongue, { tell: false }); });
  const picker = (el) => {
    el.replaceChildren(...[...list].sort((a, b) => a.name.localeCompare(b.name)).map((t) => { const o = new Option(t.id === "en" ? t.name : `${t.name}, ${t.native}`, t.id); return o; }));
    const show = () => { el.value = now.id; };
    el.addEventListener("change", () => set(el.value)); ears.push(show); show();
  };
  /* how this language was found, in one short sentence */
  const why = () => byHand ? "you chose it." : get(asked) ? "your browser asks for it." : `your browser asks for ${title(wants[0])}, and there is no sample in it here.`;
  window.Tongue = { list, get, set, picker, pack, split, why, wants, on: (f) => ears.push(f), get now() { return now; }, get byHand() { return byHand; } };
})();
