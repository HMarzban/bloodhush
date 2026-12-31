import { BRAND } from "./brand.js";
import { initIpc } from "./ipc.js";
import { mountHud } from "./presets.js";

document.title = `${BRAND.name} HUD`;
document.documentElement.setAttribute("data-accent", BRAND.defaultAccent);
const mountEl = document.getElementById("hud-mount");
mountHud(mountEl, { isPreview: false });
initIpc();
