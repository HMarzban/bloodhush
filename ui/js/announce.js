/** Says something to a screen reader, wherever the person is in the app. Each news is a node of its own, so two that come
 *  together are both read. */
export function announce(text) {
  let host = document.getElementById("app-news");
  if (!host) {
    host = Object.assign(document.createElement("div"), { id: "app-news", className: "sr-only" });
    host.setAttribute("role", "status");
    host.setAttribute("aria-atomic", "false");
    document.body.append(host);
  }
  // The region has to be there before its words are
  setTimeout(() => {
    host.append(Object.assign(document.createElement("div"), { textContent: text }));
    while (host.childElementCount > 5) host.firstElementChild.remove();
  }, 50);
}
