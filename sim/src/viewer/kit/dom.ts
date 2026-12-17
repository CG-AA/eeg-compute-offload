// Small DOM helpers shared by the rendering components. Browser only.

type Attrs = Record<string, string | number | boolean | undefined | null>;

/**
 * Creates an element. Attribute keys: "class" sets className, "text" sets textContent, "testid" sets
 * data-testid, "data-*" and anything else set attributes. `false`, `null` and `undefined` are skipped.
 */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") e.className = String(v);
    else if (k === "text") e.textContent = String(v);
    else if (k === "testid") e.setAttribute("data-testid", String(v));
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) e.append(typeof c === "string" ? document.createTextNode(c) : c);
  return e;
}

/** Removes every child of `node`. */
export function clear(node: Element): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/** Observes the element's size; returns a disposer. Falls back to window resize where ResizeObserver is absent. */
export function watchSize(node: Element, cb: () => void): () => void {
  if (typeof ResizeObserver !== "undefined") {
    // The callback runs in the next animation frame: resizing inside the observer's own callback would change
    // the observed box again and trip the browser's "ResizeObserver loop" error.
    let raf = 0;
    const ro = new ResizeObserver(() => {
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          cb();
        });
    });
    ro.observe(node);
    return () => {
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
}
