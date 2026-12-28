// Every export runs inside the page through CDPClient.callInPage, so each one
// must be self-contained: no imports and no references to module scope.

export function auditLayout(tolerancePx) {
  const root = document.documentElement;
  // On mobile, innerWidth grows to fit overflowing content; clientWidth does not.
  const viewportWidth = root.clientWidth;
  const horizontalOverflowPx = Math.max(0, root.scrollWidth - viewportWidth);
  const overflowingElements = [];
  if (horizontalOverflowPx > tolerancePx) {
    for (const el of document.querySelectorAll("body *")) {
      const rect = el.getBoundingClientRect();
      const right = rect.right + window.scrollX;
      if (rect.width === 0 || right <= viewportWidth + tolerancePx) continue;
      overflowingElements.push({
        tag: el.tagName.toLowerCase(),
        id: el.id,
        className: (el.getAttribute("class") ?? "").slice(0, 100),
        right: Math.round(right),
        width: Math.round(rect.width),
        viewportWidth,
      });
      if (overflowingElements.length >= 12) break;
    }
  }
  return { horizontalOverflowPx, overflowingElements };
}

export function auditContent() {
  const root = document.documentElement;
  const bodyText = (document.body?.innerText ?? "").trim();
  const brokenImages = [...document.images]
    .filter((img) => img.complete && img.naturalWidth === 0 && img.getAttribute("src")?.trim())
    .map((img) => ({ src: img.getAttribute("src"), alt: img.alt }));
  return {
    title: document.title,
    url: location.href,
    viewport: { width: innerWidth, height: innerHeight },
    documentSize: { scrollWidth: root.scrollWidth, scrollHeight: root.scrollHeight },
    brokenImages,
    declaresFavicon: document.querySelector('link[rel~="icon"]') !== null,
    hasCaptchaWidget:
      document.querySelector(
        'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"]'
      ) !== null,
    hasChallengeText: /verify you are human|checking your browser/i.test(bodyText),
    textExcerpt: bodyText.slice(0, 1000),
  };
}

export function findErrorOverlays() {
  // Next.js keeps its portal mounted for the dev tools badge, so look for an error inside it.
  const nextError =
    '[data-nextjs-dialog], [data-nextjs-dialog-overlay], [data-next-badge][data-error="true"]';
  const known = [
    ["vite-error-overlay", "Vite Error Overlay"],
    ["nextjs-portal", "Next.js Error Overlay", nextError],
    ["#webpack-dev-server-client-overlay", "Webpack Dev Server Overlay"],
    ["#react-refresh-overlay", "React Error Overlay"],
  ];
  const visibleText = (node) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const parts = [];
    while (walker.nextNode()) {
      if (!walker.currentNode.parentElement?.closest("style, script")) {
        parts.push(walker.currentNode.data);
      }
    }
    return parts.join("").trim().slice(0, 800);
  };
  const overlays = [];
  for (const [selector, type, errorSelector] of known) {
    for (const host of document.querySelectorAll(selector)) {
      const content = host.shadowRoot ?? host;
      const error = errorSelector ? content.querySelector(errorSelector) : content;
      if (error) overlays.push({ type, selector, text: visibleText(error) });
    }
  }
  return overlays;
}

export function inspectElement(selector) {
  const el = document.querySelector(selector);
  if (!el) return { found: false, selector };
  const rect = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const properties = [
    "display", "position", "visibility", "opacity", "color",
    "backgroundColor", "fontSize", "zIndex", "overflow",
  ];
  const size = { width: Math.round(rect.width), height: Math.round(rect.height) };
  return {
    found: true,
    selector,
    tag: el.tagName.toLowerCase(),
    text: (el.innerText ?? "").trim().slice(0, 300),
    htmlSnippet: el.outerHTML.slice(0, 600),
    rect: { x: Math.round(rect.x), y: Math.round(rect.y), ...size },
    documentRect: { x: Math.round(rect.x + scrollX), y: Math.round(rect.y + scrollY), ...size },
    styles: Object.fromEntries(properties.map((name) => [name, style[name]])),
  };
}
