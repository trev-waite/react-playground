/**
 * Copies one screen of the page into a canvas, word by word at the places the browser laid them
 * out, so the bent sheet starts as an exact copy of the page it replaces. Draws the page's ground, its text,
 * and the hairlines of elements marked `data-rule`; the frame's rounded corners are left to the shader.
 * `top` is the screen's offset into the page. Call it when the layout or fonts change, never per frame.
 */
export function paintSheet(context: CanvasRenderingContext2D, page: HTMLElement, top: number, width: number, height: number, dpr: number) {
  const canvas = context.canvas;
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, height);
  context.fillStyle = getComputedStyle(page).backgroundColor;
  context.fillRect(0, 0, width, height);

  // Client boxes come out scaled when a host shrinks the card to fit, so measure in the page's own pixels.
  const origin = page.getBoundingClientRect();
  const scale = origin.width / Math.max(1, page.offsetWidth) || 1;
  const place = (box: DOMRect) => ({
    x: (box.left - origin.left) / scale,
    y: (box.top - origin.top) / scale - top,
    width: box.width / scale,
    height: box.height / scale,
  });
  const onScreen = (spot: { y: number; height: number }) => spot.y + spot.height >= 0 && spot.y <= height;

  for (const rule of Array.from(page.querySelectorAll<HTMLElement>("[data-rule]"))) {
    const spot = place(rule.getBoundingClientRect());
    if (!onScreen(spot)) continue;
    context.fillStyle = getComputedStyle(rule).backgroundColor;
    context.fillRect(spot.x, spot.y, spot.width, spot.height);
  }

  const range = document.createRange();
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  let fontOf: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    const parent = node.parentElement;
    if (!parent || !text.trim()) continue;
    if (parent !== fontOf) {
      fontOf = parent;
      const style = getComputedStyle(parent);
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      context.fillStyle = style.color;
      context.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
      context.textBaseline = "alphabetic";
    }
    for (const match of text.matchAll(/\S+/g)) {
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const spot = place(range.getBoundingClientRect());
      if (!onScreen(spot) || spot.width === 0) continue;
      const ascent = context.measureText(match[0]).fontBoundingBoxAscent;
      context.fillText(match[0], spot.x, spot.y + ascent);
    }
  }
  range.detach();
}
