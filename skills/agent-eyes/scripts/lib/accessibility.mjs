// Both exports run inside the page, so they must not reference module scope.

export function auditLabels(limit) {
  const issues = [];
  const isVisible = (el) => el.getClientRects().length > 0 && !el.closest('[aria-hidden="true"]');
  const hasAriaName = (el) =>
    ["aria-label", "aria-labelledby", "title"].some((name) => el.getAttribute(name)?.trim());
  const report = (rule, el, detail) => {
    if (isVisible(el)) issues.push({ rule, element: el.cloneNode(false).outerHTML.slice(0, 160), detail });
  };

  for (const img of document.querySelectorAll("img:not([alt]):not([role=presentation]):not([role=none])")) {
    if (!hasAriaName(img)) report("image-alt", img, "Image has no alt attribute");
  }

  const unlabelled = ["hidden", "submit", "button", "reset", "image"];
  for (const field of document.querySelectorAll("input, select, textarea")) {
    if (unlabelled.includes(field.type) || field.labels?.length || hasAriaName(field)) continue;
    report("input-label", field, "Form field has no label");
  }

  for (const control of document.querySelectorAll("button, a[href], [role=button]")) {
    const imageName = control.querySelector("img[alt]:not([alt='']), svg title, [aria-label]");
    if (control.textContent.trim() || imageName || hasAriaName(control)) continue;
    report("control-name", control, "Button or link has no accessible name");
  }
  return issues.slice(0, limit);
}

export function auditContrast(limit) {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const parsed = new Map();
  // Drawing the colour lets the browser handle every CSS colour syntax.
  const toRgba = (color) => {
    if (!parsed.has(color)) {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      parsed.set(color, [r, g, b, a / 255]);
    }
    return parsed.get(color);
  };
  const blend = ([r, g, b, a], under) => [r, g, b].map((c, i) => c * a + under[i] * (1 - a));
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map((c) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  // Images, gradients and opacity make the real background unknowable from CSS alone.
  const backgroundOf = (el) => {
    const layers = [];
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== "none" || style.opacity !== "1") return null;
      const color = toRgba(style.backgroundColor);
      if (color[3] > 0) layers.push(color);
      if (color[3] === 1) break;
    }
    return layers.reduceRight((under, layer) => blend(layer, under), [255, 255, 255]);
  };

  const issues = [];
  for (const el of document.querySelectorAll("body, body *")) {
    if (issues.length >= limit) break;
    const text = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.data).join("").trim();
    if (!text || el.matches("script, style, noscript, option, svg *")) continue;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (rect.width <= 1 || rect.height <= 1 || style.visibility !== "visible") continue;
    if (el.closest(':disabled, [aria-disabled="true"], [aria-hidden="true"]')) continue;
    const color = toRgba(style.color);
    const background = backgroundOf(el);
    if (!background || color[3] === 0) continue;

    const [light, dark] = [luminance(blend(color, background)), luminance(background)].sort((a, b) => b - a);
    const ratio = (light + 0.05) / (dark + 0.05);
    const size = parseFloat(style.fontSize);
    const isLarge = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    const required = isLarge ? 3 : 4.5;
    if (ratio >= required) continue;
    issues.push({
      rule: "contrast",
      element: el.cloneNode(false).outerHTML.slice(0, 160),
      detail: `"${text.slice(0, 60)}" has contrast ${ratio.toFixed(2)}:1, needs ${required}:1`,
    });
  }
  return issues;
}
