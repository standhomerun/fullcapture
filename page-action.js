export async function pageAction(action, payload) {
  const PHASE_STYLE = `
    html[data-fcap-capturing] [data-fcap-sticky] {
      position: relative !important;
      inset: auto !important;
    }
    html[data-fcap-phase="middle"] [data-fcap-role],
    html[data-fcap-phase="top"] [data-fcap-role="footer"],
    html[data-fcap-phase="bottom"] [data-fcap-role="header"] {
      visibility: hidden !important;
    }
    html[data-fcap-capturing], html[data-fcap-capturing] * {
      scrollbar-width: none !important;
    }
    html[data-fcap-capturing]::-webkit-scrollbar,
    html[data-fcap-capturing] *::-webkit-scrollbar {
      display: none !important;
      width: 0 !important;
      height: 0 !important;
    }
  `;

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(resolve));
  }

  function rootNode() {
    return document.scrollingElement || document.documentElement;
  }

  function findTarget() {
    const marked = document.querySelector("[data-fcap-target]");
    if (marked) return marked;
    const selector = document.documentElement.getAttribute("data-fcap-selector");
    if (!selector) return null;
    try {
      const found = document.querySelector(selector);
      if (found) found.setAttribute("data-fcap-target", "1");
      return found;
    } catch {
      return null;
    }
  }

  function cssPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.body && node !== document.documentElement) {
      if (node.id) {
        const id = CSS.escape(node.id);
        if (document.querySelectorAll(`#${id}`).length === 1) {
          parts.unshift(`#${id}`);
          break;
        }
      }
      const parent = node.parentElement;
      if (!parent) break;
      const sameTag = [...parent.children].filter((child) => child.tagName === node.tagName);
      const index = sameTag.indexOf(node) + 1;
      parts.unshift(`${node.tagName.toLowerCase()}:nth-of-type(${index})`);
      node = parent;
    }
    return parts.join(" > ");
  }

  function contentBox(el) {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      x: rect.left + (parseFloat(style.borderLeftWidth) || 0),
      y: rect.top + (parseFloat(style.borderTopWidth) || 0),
      width: Math.max(1, el.clientWidth),
      height: Math.max(1, el.clientHeight)
    };
  }

  function addStyle(doc) {
    if (!doc?.documentElement || doc.getElementById("fcap-style")) return;
    const style = doc.createElement("style");
    style.id = "fcap-style";
    style.textContent = `html, body, * { scroll-behavior: auto !important; scroll-snap-type: none !important; overflow-anchor: none !important; } ${PHASE_STYLE}`;
    (doc.head || doc.documentElement).appendChild(style);
  }

  function relatedDocs() {
    const docs = [document];
    const target = findTarget();
    if (target?.tagName === "IFRAME") {
      try {
        if (target.contentDocument) docs.push(target.contentDocument);
      } catch {
        /* cross-origin frame */
      }
    }
    return docs;
  }

  function clearPins(doc) {
    doc.querySelectorAll("[data-fcap-role]").forEach((el) => el.removeAttribute("data-fcap-role"));
    doc.querySelectorAll("[data-fcap-sticky]").forEach((el) => el.removeAttribute("data-fcap-sticky"));
    doc.querySelectorAll("[data-fcap-loading]").forEach((img) => {
      img.loading = "lazy";
      img.removeAttribute("data-fcap-loading");
    });
    doc.getElementById("fcap-style")?.remove();
    doc.documentElement?.removeAttribute("data-fcap-phase");
    doc.documentElement?.removeAttribute("data-fcap-capturing");
  }

  function restoreNow() {
    const html = document.documentElement;
    const mode = html.getAttribute("data-fcap-mode");
    const target = findTarget();
    const docs = relatedDocs();
    if (target) {
      const x = Number(target.getAttribute("data-fcap-saved-x") || 0);
      const y = Number(target.getAttribute("data-fcap-saved-y") || 0);
      try {
        if (target.tagName === "IFRAME" && target.contentWindow) {
          target.contentWindow.scrollTo(x, y);
        } else if (mode === "box") {
          target.scrollTo(x, y);
        }
      } catch {
        /* ignore restore failure */
      }
      target.removeAttribute("data-fcap-saved-x");
      target.removeAttribute("data-fcap-saved-y");
      target.removeAttribute("data-fcap-target");
    }
    docs.forEach(clearPins);
    const x = Number(html.getAttribute("data-fcap-x") || 0);
    const y = Number(html.getAttribute("data-fcap-y") || 0);
    html.removeAttribute("data-fcap-mode");
    html.removeAttribute("data-fcap-x");
    html.removeAttribute("data-fcap-y");
    html.removeAttribute("data-fcap-selector");
    html.removeAttribute("data-fcap-phase");
    html.removeAttribute("data-fcap-capturing");
    window.scrollTo(x, y);
  }

  function intersects(rect, box) {
    return rect.bottom > box.top && rect.top < box.bottom && rect.right > box.left && rect.left < box.right;
  }

  function promoteLazyImages(doc, box) {
    const images = doc.images ? [...doc.images] : [];
    for (const img of images) {
      if (img.loading !== "lazy" || img.hasAttribute("data-fcap-loading")) continue;
      const rect = img.getBoundingClientRect();
      if (!intersects(rect, box)) continue;
      img.setAttribute("data-fcap-loading", "1");
      img.loading = "eager";
    }
  }

  async function settle(doc, box, first) {
    await nextFrame();
    await nextFrame();
    promoteLazyImages(doc, box);
    await wait(first ? 240 : 120);
    const images = (doc.images ? [...doc.images] : []).filter((img) => {
      if (img.complete) return false;
      return intersects(img.getBoundingClientRect(), box);
    });
    if (images.length) {
      await Promise.race([
        Promise.all(
          images.map(
            (img) =>
              new Promise((resolve) => {
                img.addEventListener("load", resolve, { once: true });
                img.addEventListener("error", resolve, { once: true });
              })
          )
        ),
        wait(700)
      ]);
      await nextFrame();
    }
  }

  function markOverlay(root) {
    const start = root.body || root.documentElement || root;
    if (!start?.querySelectorAll) return;
    const nodes = start.querySelectorAll("*");
    const limit = Math.min(nodes.length, 12000);
    for (let i = 0; i < limit; i += 1) {
      const el = nodes[i];
      if (el.shadowRoot) markOverlay(el.shadowRoot);
      if (el.hasAttribute("data-fcap-target")) continue;
      let style;
      try {
        style = getComputedStyle(el);
      } catch {
        continue;
      }
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
      if (style.position === "sticky") {
        el.setAttribute("data-fcap-sticky", "1");
        continue;
      }
      if (style.position !== "fixed" || el.hasAttribute("data-fcap-role")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      const middle = rect.top + rect.height / 2;
      el.setAttribute("data-fcap-role", middle < window.innerHeight / 2 ? "header" : "footer");
    }
  }

  function setPhase(phase) {
    for (const doc of relatedDocs()) {
      addStyle(doc);
      doc.documentElement?.setAttribute("data-fcap-capturing", "1");
      doc.documentElement?.setAttribute("data-fcap-phase", phase);
    }
  }

  function canScroll(styleValue) {
    return styleValue === "auto" || styleValue === "scroll" || styleValue === "overlay";
  }

  function considerBox(candidate, score) {
    if (!candidate || score <= 0) return;
    if (!considerBox.best || score > considerBox.best.score) {
      considerBox.best = { ...candidate, score };
    }
  }
  considerBox.best = null;

  function findBox() {
    const viewW = window.innerWidth;
    const viewH = window.innerHeight;
    const minArea = viewW * viewH * 0.45;
    const nodes = document.body ? document.body.querySelectorAll("*") : [];
    const limit = Math.min(nodes.length, 12000);

    for (let i = 0; i < limit; i += 1) {
      const el = nodes[i];
      if (el.tagName === "IFRAME" || el.tagName === "HTML" || el.tagName === "BODY") continue;
      const extraY = el.scrollHeight - el.clientHeight;
      const extraX = el.scrollWidth - el.clientWidth;
      if (extraY < 16 && extraX < 16) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 80) continue;
      if (rect.top < -4 || rect.left < -4 || rect.bottom > viewH + 4 || rect.right > viewW + 4) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
      const scrollY = canScroll(style.overflowY) && extraY >= 16;
      const scrollX = canScroll(style.overflowX) && extraX >= 16;
      if (!scrollY && !scrollX) continue;
      const visibleW = Math.min(rect.right, viewW) - Math.max(rect.left, 0);
      const visibleH = Math.min(rect.bottom, viewH) - Math.max(rect.top, 0);
      if (visibleW * visibleH < minArea) continue;
      const box = contentBox(el);
      considerBox(
        {
          el,
          kind: "element",
          fullWidth: Math.round(scrollX ? el.scrollWidth : el.clientWidth),
          fullHeight: Math.round(scrollY ? el.scrollHeight : el.clientHeight),
          stepWidth: Math.max(1, Math.round(box.width)),
          stepHeight: Math.max(1, Math.round(box.height)),
          crop: box
        },
        visibleW * visibleH * Math.max(el.scrollHeight / Math.max(1, el.clientHeight), el.scrollWidth / Math.max(1, el.clientWidth))
      );
    }

    for (const frame of document.querySelectorAll("iframe")) {
      const rect = frame.getBoundingClientRect();
      if (rect.top < -4 || rect.left < -4 || rect.bottom > viewH + 4 || rect.right > viewW + 4) continue;
      const visibleW = Math.min(rect.right, viewW) - Math.max(rect.left, 0);
      const visibleH = Math.min(rect.bottom, viewH) - Math.max(rect.top, 0);
      if (visibleW * visibleH < minArea) continue;
      let scroller;
      try {
        scroller = frame.contentDocument?.scrollingElement || frame.contentDocument?.documentElement;
      } catch {
        continue;
      }
      if (!scroller) continue;
      const extraY = scroller.scrollHeight - frame.clientHeight;
      const extraX = scroller.scrollWidth - frame.clientWidth;
      if (extraY < 16 && extraX < 16) continue;
      const box = contentBox(frame);
      considerBox(
        {
          el: frame,
          kind: "frame",
          fullWidth: Math.round(Math.max(frame.clientWidth, extraX >= 16 ? scroller.scrollWidth : frame.clientWidth)),
          fullHeight: Math.round(Math.max(frame.clientHeight, extraY >= 16 ? scroller.scrollHeight : frame.clientHeight)),
          stepWidth: Math.max(1, Math.round(box.width)),
          stepHeight: Math.max(1, Math.round(box.height)),
          crop: box
        },
        visibleW * visibleH * Math.max(scroller.scrollHeight / Math.max(1, frame.clientHeight), 1)
      );
    }

    return considerBox.best;
  }

  function currentCrop() {
    const html = document.documentElement;
    if (html.getAttribute("data-fcap-mode") !== "box") {
      return {
        x: 0,
        y: 0,
        width: Math.max(1, Math.round(window.innerWidth)),
        height: Math.max(1, Math.round(window.innerHeight))
      };
    }
    const target = findTarget();
    if (!target) {
      throw new Error("스크롤 영역을 찾지 못했습니다.");
    }
    return contentBox(target);
  }

  function scrollTarget(x, y) {
    const target = findTarget();
    const html = document.documentElement;
    if (html.getAttribute("data-fcap-mode") === "box" && target) {
      if (target.tagName === "IFRAME") {
        target.contentWindow?.scrollTo(x, y);
        const scroller = target.contentDocument?.scrollingElement || target.contentDocument?.documentElement;
        return {
          x: scroller?.scrollLeft || 0,
          y: scroller?.scrollTop || 0,
          doc: target.contentDocument || document
        };
      }
      target.scrollTo(x, y);
      return { x: target.scrollLeft, y: target.scrollTop, doc: document };
    }
    window.scrollTo(x, y);
    return { x: window.scrollX, y: window.scrollY, doc: document };
  }

  if (action === "restore") {
    restoreNow();
    return { ok: true };
  }

  if (action === "phase") {
    setPhase(payload || "single");
    await nextFrame();
    return { ok: true };
  }

  if (action === "scroll") {
    const moved = scrollTarget(payload.x, payload.y);
    const crop = currentCrop();
    await settle(moved.doc || document, crop, Boolean(payload.first));
    const after = scrollTarget(payload.x, payload.y);
    return { x: after.x, y: after.y, crop: currentCrop() };
  }

  if (action === "copy") {
    const response = await fetch(payload.dataUrl);
    const source = await response.blob();
    let png = source;
    if (source.type !== "image/png") {
      const bitmap = await createImageBitmap(source);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0);
      bitmap.close?.();
      png = await new Promise((resolve, reject) => {
        canvas.toBlob((result) => {
          if (result) resolve(result);
          else reject(new Error("캡처 이미지를 복사하지 못했습니다."));
        }, "image/png");
      });
    }
    if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
      throw new Error("이 브라우저는 이미지 복사를 지원하지 않습니다.");
    }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    return { copied: true };
  }

  if (action === "toast") {
    document.getElementById("full-page-capture-toast")?.remove();
    const host = document.createElement("div");
    host.id = "full-page-capture-toast";
    host.setAttribute("role", "status");
    host.style.cssText = [
      "position: fixed",
      "right: 18px",
      "bottom: 18px",
      "z-index: 2147483647",
      "pointer-events: none"
    ].join(" !important; ") + " !important;";
    const shadow = host.attachShadow({ mode: "open" });
    const wrap = document.createElement("div");
    wrap.textContent = "";
    const style = document.createElement("style");
    style.textContent = `
      .card {
        max-width: 340px;
        padding: 14px 16px;
        border-radius: 14px;
        background: #17211c;
        color: #f6f4ef;
        font: 13px/1.45 "Segoe UI", "Malgun Gothic", sans-serif;
        box-shadow: 0 12px 40px rgba(23, 33, 28, 0.28);
        border: 1px solid ${payload.ok ? "#1f8f7e" : "#c45b3e"};
      }
      strong { display: block; font-size: 13px; font-weight: 650; }
      span { display: block; margin-top: 4px; color: #d5ddd8; word-break: break-all; }
    `;
    const card = document.createElement("div");
    card.className = "card";
    const title = document.createElement("strong");
    title.textContent = payload.message;
    card.append(title);
    if (payload.detail) {
      const detail = document.createElement("span");
      detail.textContent = payload.detail;
      card.append(detail);
    }
    shadow.append(style, card);
    (document.body || document.documentElement).appendChild(host);
    setTimeout(() => host.remove(), 5200);
    return { ok: true };
  }

  if (action !== "prepare") {
    throw new Error("알 수 없는 캡처 동작입니다.");
  }

  if (document.documentElement.hasAttribute("data-fcap-mode")) restoreNow();
  if (document.fonts?.ready) {
    await Promise.race([document.fonts.ready, wait(1200)]);
  }

  const html = document.documentElement;
  html.setAttribute("data-fcap-x", String(window.scrollX || 0));
  html.setAttribute("data-fcap-y", String(window.scrollY || 0));
  html.setAttribute("data-fcap-capturing", "1");
  addStyle(document);
  await nextFrame();
  await nextFrame();

  const doc = rootNode();
  const stepWidth = Math.max(1, Math.round(window.innerWidth));
  const stepHeight = Math.max(1, Math.round(window.innerHeight));
  const winExtraX = doc.scrollWidth - window.innerWidth;
  const winExtraY = doc.scrollHeight - window.innerHeight;
  let mode = "window";
  let fullWidth = Math.max(stepWidth, Math.round(doc.scrollWidth));
  let fullHeight = Math.max(stepHeight, Math.round(doc.scrollHeight));
  let crop = { x: 0, y: 0, width: stepWidth, height: stepHeight };
  let tileWidth = stepWidth;
  let tileHeight = stepHeight;

  if (winExtraX <= 16 && winExtraY <= 16) {
    const box = findBox();
    if (box) {
      mode = "box";
      box.el.setAttribute("data-fcap-target", "1");
      html.setAttribute("data-fcap-selector", cssPath(box.el));
      const savedX = box.kind === "frame"
        ? box.el.contentDocument?.scrollingElement?.scrollLeft || box.el.contentDocument?.documentElement?.scrollLeft || 0
        : box.el.scrollLeft;
      const savedY = box.kind === "frame"
        ? box.el.contentDocument?.scrollingElement?.scrollTop || box.el.contentDocument?.documentElement?.scrollTop || 0
        : box.el.scrollTop;
      box.el.setAttribute("data-fcap-saved-x", String(savedX));
      box.el.setAttribute("data-fcap-saved-y", String(savedY));
      if (box.kind === "frame" && box.el.contentDocument) addStyle(box.el.contentDocument);
      fullWidth = Math.max(box.stepWidth, box.fullWidth);
      fullHeight = Math.max(box.stepHeight, box.fullHeight);
      tileWidth = box.stepWidth;
      tileHeight = box.stepHeight;
      crop = box.crop;
    }
  }

  if (mode === "window") {
    if (fullWidth - stepWidth <= 16) fullWidth = stepWidth;
    if (fullHeight - stepHeight <= 16) fullHeight = stepHeight;
  }

  html.setAttribute("data-fcap-mode", mode);
  window.scrollTo(0, 0);
  if (mode === "box") scrollTarget(0, 0);

  if (!Number.isFinite(fullWidth) || !Number.isFinite(fullHeight) || fullWidth > 2000000 || fullHeight > 2000000) {
    restoreNow();
    throw new Error("페이지가 너무 커서 캡처할 수 없습니다.");
  }

  markOverlay(document);
  const target = findTarget();
  if (target?.tagName === "IFRAME" && target.contentDocument) markOverlay(target.contentDocument);

  return {
    mode,
    title: document.title || "page",
    viewportWidth: stepWidth,
    viewportHeight: stepHeight,
    fullWidth,
    fullHeight,
    stepWidth: tileWidth,
    stepHeight: tileHeight,
    crop
  };
}
