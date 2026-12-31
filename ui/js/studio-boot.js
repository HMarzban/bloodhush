import { BRAND } from "./brand.js";
import { initIpc } from "./ipc.js";
import { mountStudio } from "./views.js";

document.title = `${BRAND.name} — Offline Voice Dictation Studio`;
document.documentElement.setAttribute("data-accent", BRAND.defaultAccent);
const appEl = document.getElementById("app");
mountStudio(appEl);
initIpc();
