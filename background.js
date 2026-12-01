import { buildStops, phaseForRow, safeFilename } from "./geometry.js";
import { pageAction } from "./page-action.js";

const COMMAND = "capture-full-page";
const DEFAULT_SHORTCUT = "Ctrl+Shift+U";
const MAX_SHOTS = 300;

let running = false;

function isOwnExtensionPage(url = "") {
  return url.startsWith(chrome.runtime.getURL(""));
}

function isCapturable(url = "") {
  return /^(https?:|file:)/i.test(url);
}

function blockedPageMessage(url = "") {
  if (!url) return "";
  if (
    isOwnExtensionPage(url)
    || /^(chrome|chrome-untrusted|chrome-extension|edge|about|devtools|view-source|brave|opera|vivaldi):/i.test(url)
  ) {
    return "지금 화면은 브라우저 내부 페이지라서 캡처할 수 없습니다. 뉴스나 블로그 같은 일반 웹사이트를 연 다음 실행해 주세요.";
  }
  if (!isCapturable(url)) {
    return "이 페이지는 브라우저가 캡처를 허용하지 않습니다. 일반 웹사이트에서 실행해 주세요.";
  }
  return "";
}

function toUserMessage(error) {
  const raw = error?.message || String(error || "");
  if (/chrome:\/\/|edge:\/\/|cannot access a chrome|cannot access a edge/i.test(raw)) {
    return "지금 화면은 브라우저 내부 페이지라서 캡처할 수 없습니다. 뉴스나 블로그 같은 일반 웹사이트를 연 다음 실행해 주세요.";
  }
  if (/[\uac00-\ud7a3]/.test(raw)) return raw;
  if (/file url|file:\/\//i.test(raw)) {
    return "파일 페이지는 확장 프로그램 세부정보에서 ‘파일 URL에 대한 액세스 허용’을 켠 뒤 캡처할 수 있습니다.";
  }
  if (/activeTab|<all_urls>|cannot access contents|gallery|cannot be scripted/i.test(raw)) {
    return "이 페이지는 캡처할 수 없습니다. 일반 웹사이트 탭에서 다시 시도해 주세요.";
  }
  if (/not active|not visible|cannot capture|being captured/i.test(raw)) {
    return "보이는 웹페이지에서만 캡처할 수 있습니다. 창을 연 상태로 다시 시도해 주세요.";
  }
  return "전체 화면 캡처에 실패했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.";
}

async function runPage(tabId, action, payload = null) {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    func: pageAction,
    args: [action, payload]
  });
  return injection?.result;
}

async function ensureOffscreen() {
  const hasDocument = typeof chrome.offscreen.hasDocument === "function"
    ? await chrome.offscreen.hasDocument()
    : false;
  if (!hasDocument) {
    try {
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["BLOBS", "CLIPBOARD"],
        justification: "전체 화면 캡처 이미지를 이어 붙이고 클립보드에 복사합니다."
      });
    } catch (error) {
      const message = error?.message || "";
      if (!/single offscreen|already exists/i.test(message)) throw error;
    }
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const response = await chrome.runtime.sendMessage({ target: "offscreen", type: "ping" });
      if (response?.ok) return;
    } catch {
      /* listener not ready yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("캡처 화면을 준비하지 못했습니다.");
}

async function sendOffscreen(message) {
  const response = await chrome.runtime.sendMessage({ target: "offscreen", ...message });
  if (!response?.ok) throw new Error(response?.error || "캡처 이미지를 만들지 못했습니다.");
  return response;
}

async function activeShortcut() {
  const stored = await chrome.storage.local.get({ shortcut: DEFAULT_SHORTCUT });
  try {
    const commands = await chrome.commands.getAll();
    const command = commands.find((item) => item.name === COMMAND);
    if (command?.shortcut) return command.shortcut;
  } catch {
    /* command list is optional */
  }
  return stored.shortcut || DEFAULT_SHORTCUT;
}

async function ensureShortcut() {
  const stored = await chrome.storage.local.get({ shortcut: "" });
  const shortcut = stored.shortcut || DEFAULT_SHORTCUT;
  if (!stored.shortcut) await chrome.storage.local.set({ shortcut });
  try {
    if (typeof chrome.commands.update === "function") {
      const commands = await chrome.commands.getAll();
      const command = commands.find((item) => item.name === COMMAND);
      if (command && !command.shortcut) {
        await chrome.commands.update({ name: COMMAND, shortcut });
      }
    }
  } catch {
    /* the page-level shortcut still works */
  }
}

async function injectOpenTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map(async (tab) => {
    if (!tab.id || !isCapturable(tab.url || "")) return;
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: ["shortcut.js"]
      });
    } catch {
      /* restricted pages have no shortcut listener */
    }
  }));
}

async function syncActionTitle() {
  try {
    const shortcut = await activeShortcut();
    await chrome.action.setTitle({ title: `전체 화면 캡처 (${shortcut})` });
  } catch {
    /* title is optional */
  }
}

async function setupContextMenu() {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: "admin",
    title: "관리자 모드",
    contexts: ["action"]
  });
}

async function setBadge(tabId, text) {
  try {
    await chrome.action.setBadgeBackgroundColor({
      color: text === "!" ? "#8A3A24" : "#0C6E62",
      tabId
    });
    await chrome.action.setBadgeText({ text, tabId });
  } catch {
    /* tab may have closed */
  }
}

function resultCopy(result, filename, shrunk) {
  const detail = filename;
  if (result.downloaded && result.copied) {
    return {
      ok: true,
      message: shrunk
        ? "화면이 너무 넓어 가로만 조금 줄여 저장했습니다. 클립보드에도 복사했습니다."
        : "전체 화면을 클립보드에 복사했고, 다운로드 폴더에 저장했습니다.",
      detail
    };
  }
  if (result.downloaded) {
    return {
      ok: true,
      message: "다운로드 폴더에 저장했습니다. 클립보드 복사는 되지 않았습니다.",
      detail
    };
  }
  if (result.copied) {
    return {
      ok: false,
      message: "클립보드에 복사했습니다. 파일 저장은 되지 않았습니다.",
      detail: result.downloadError || detail
    };
  }
  return {
    ok: false,
    message: "캡처 이미지를 복사하거나 저장하지 못했습니다.",
    detail: result.downloadError || result.copyError || ""
  };
}

async function notify(outcome) {
  try {
    await chrome.notifications.create({
      type: "basic",
      iconUrl: "icons/128.png",
      title: "전체 화면 캡처",
      message: outcome.detail ? `${outcome.message} ${outcome.detail}` : outcome.message
    });
  } catch {
    /* notification is the last resort */
  }
}

async function showOutcome(tabId, outcome, pageUrl = "") {
  if (!blockedPageMessage(pageUrl)) {
    try {
      await runPage(tabId, "toast", outcome);
      return;
    } catch {
      /* the page cannot show a toast */
    }
  }
  await notify(outcome);
}

function workerCanCopyImage() {
  return typeof navigator.clipboard?.write === "function"
    && typeof ClipboardItem === "function"
    && typeof OffscreenCanvas === "function"
    && typeof createImageBitmap === "function";
}

async function pngBlobFromImage(blob) {
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("캡처 이미지를 복사할 공간이 부족합니다.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    const png = await canvas.convertToBlob({ type: "image/png" });
    if (!png) throw new Error("캡처 이미지를 복사하지 못했습니다.");
    return png;
  } finally {
    bitmap.close();
  }
}

async function copyFromPage(tabId, dataUrl) {
  const tab = await chrome.tabs.get(tabId);
  await chrome.windows.update(tab.windowId, { focused: true });
  await chrome.tabs.update(tabId, { active: true });
  await runPage(tabId, "copy", { dataUrl });
}

async function releaseCaptureCanvas() {
  try {
    await sendOffscreen({ type: "release" });
  } catch {
    /* the capture canvas may already be gone */
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("이미지를 변환하지 못했습니다."));
    reader.readAsDataURL(blob);
  });
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function readCaptureFile() {
  const meta = await sendOffscreen({ type: "finish" });
  if (!meta?.byteLength) throw new Error("캡처 이미지를 저장하지 못했습니다.");
  const parts = [];
  const size = 512 * 1024;
  for (let offset = 0; offset < meta.byteLength; offset += size) {
    const piece = await sendOffscreen({
      type: "chunk",
      offset,
      length: Math.min(size, meta.byteLength - offset)
    });
    parts.push(base64ToBytes(piece.data));
  }
  return new Blob(parts, { type: meta.mime || "image/png" });
}

async function downloadBlob(blob, filename) {
  if (typeof URL.createObjectURL !== "function") {
    await requestDownload(await blobToDataUrl(blob), filename);
    return;
  }
  const url = URL.createObjectURL(blob);
  try {
    const id = await requestDownload(url, filename);
    const finished = async () => {
      const items = await chrome.downloads.search({ id });
      const state = items?.[0]?.state;
      return state === "complete" || state === "interrupted";
    };
    if (!(await finished())) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 120000);
        const onChange = async (delta) => {
          if (delta.id !== id) return;
          if (await finished()) {
            clearTimeout(timer);
            chrome.downloads.onChanged.removeListener(onChange);
            resolve();
          }
        };
        chrome.downloads.onChanged.addListener(onChange);
      });
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function copyImageBlob(blob, tabId) {
  if (!blob) throw new Error("캡처 이미지를 복사하지 못했습니다.");
  if (navigator.clipboard?.write && typeof ClipboardItem === "function") {
    try {
      const png = blob.type === "image/png" || !workerCanCopyImage() ? blob : await pngBlobFromImage(blob);
      if (png.type !== "image/png") throw new Error("캡처 이미지를 복사하지 못했습니다.");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      return;
    } catch (error) {
      if (blob.size > 12_000_000) throw error;
    }
  }
  await copyFromPage(tabId, await blobToDataUrl(blob));
}

function requestDownload(url, filename) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      {
        url,
        filename,
        saveAs: false,
        conflictAction: "uniquify"
      },
      (id) => {
        const error = chrome.runtime.lastError;
        if (error || id == null) reject(new Error(error?.message || "파일 저장에 실패했습니다."));
        else resolve(id);
      }
    );
  });
}

async function captureViewport(windowId) {
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const elapsed = Date.now() - captureViewport.lastAt;
    const gap = Math.max(0, 700 - elapsed);
    if (gap) await new Promise((resolve) => setTimeout(resolve, gap));
    try {
      const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
      captureViewport.lastAt = Date.now();
      return dataUrl;
    } catch (error) {
      lastError = error;
      captureViewport.lastAt = Date.now();
      if (!/MAX_CAPTURE_VISIBLE_TAB|quota/i.test(error?.message || "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw lastError || new Error("화면을 캡처하지 못했습니다.");
}
captureViewport.lastAt = 0;

async function activeTabStill(tab) {
  const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (!active || active.id !== tab.id) {
    throw new Error("캡처 중에 다른 탭으로 이동해서 중단했습니다.");
  }
}

async function captureActiveTab(givenTab) {
  if (running) return;
  running = true;
  let tabId = null;
  let pageUrl = "";
  let prepared = false;
  let outcome = null;

  try {
    let tab = givenTab;
    if (!tab?.id) {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      tab = active;
    }
    if (!tab?.id) throw new Error("캡처할 탭을 찾지 못했습니다.");
    try {
      tab = await chrome.tabs.get(tab.id);
    } catch {
      /* keep the tab we already have */
    }
    tabId = tab.id;
    pageUrl = tab.url || "";
    const blocked = blockedPageMessage(pageUrl);
    if (blocked) throw new Error(blocked);

    await setBadge(tabId, "...");
    const metrics = await runPage(tabId, "prepare", null);
    prepared = true;
    if (!metrics?.fullWidth || !metrics?.fullHeight) {
      throw new Error("페이지 크기를 읽지 못했습니다.");
    }

    const xStops = buildStops(metrics.fullWidth, metrics.stepWidth);
    const yStops = buildStops(metrics.fullHeight, metrics.stepHeight);
    const total = xStops.length * yStops.length;
    if (total > MAX_SHOTS) {
      throw new Error("페이지가 너무 커서 캡처를 중단했습니다.");
    }

    await ensureOffscreen();
    let started = false;
    let shrunk = false;
    let shot = 0;

    for (let yi = 0; yi < yStops.length; yi += 1) {
      await runPage(tabId, "phase", phaseForRow(yi, yStops.length));
      for (let xi = 0; xi < xStops.length; xi += 1) {
        await activeTabStill(tab);
        const pos = await runPage(tabId, "scroll", {
          x: xStops[xi],
          y: yStops[yi],
          first: shot === 0
        });
        const slice = {
          dataUrl: await captureViewport(tab.windowId),
          viewportWidth: metrics.viewportWidth,
          viewportHeight: metrics.viewportHeight,
          outputCssWidth: metrics.fullWidth,
          outputCssHeight: metrics.fullHeight,
          crop: pos?.crop || metrics.crop,
          destX: pos?.x || 0,
          destY: pos?.y || 0,
          stableY: xi === xStops.length - 1
            ? (yi + 1 < yStops.length ? yStops[yi + 1] : metrics.fullHeight)
            : null
        };
        if (!started) {
          const created = await sendOffscreen({
            type: "begin",
            ...slice,
            stepHeight: metrics.stepHeight
          });
          shrunk = Boolean(created.shrunk);
          started = true;
        } else {
          await sendOffscreen({ type: "draw", ...slice });
        }
        shot += 1;
        await setBadge(tabId, String(Math.min(99, Math.round((shot / total) * 100))));
      }
    }

    const blob = await readCaptureFile();
    const filename = safeFilename(metrics.title);
    let copied = false;
    let copyError = "";
    let downloaded = false;
    let downloadError = "";
    const [downloadResult, copyResult] = await Promise.allSettled([
      downloadBlob(blob, filename),
      copyImageBlob(blob, tabId)
    ]);
    if (downloadResult.status === "fulfilled") downloaded = true;
    else downloadError = downloadResult.reason?.message || String(downloadResult.reason);
    if (copyResult.status === "fulfilled") copied = true;
    else copyError = copyResult.reason?.message || String(copyResult.reason);
    await releaseCaptureCanvas();
    outcome = resultCopy({ copied, downloaded, copyError, downloadError }, filename, shrunk);
  } catch (error) {
    const message = toUserMessage(error);
    outcome = { ok: false, message, detail: "" };
    if (!/내부 페이지|허용하지 않습니다|웹사이트를 연/.test(message)) {
      console.error("full capture failed", error);
    }
  } finally {
    if (tabId != null && prepared) {
      try {
        await runPage(tabId, "restore", null);
      } catch {
        /* page may already be gone */
      }
    }
    if (tabId != null && outcome) {
      await showOutcome(tabId, outcome, pageUrl);
      await setBadge(tabId, outcome.ok ? "OK" : "!");
      const doneTab = tabId;
      setTimeout(() => {
        chrome.action.setBadgeText({ text: "", tabId: doneTab }).catch(() => {});
      }, 2800);
    }
    running = false;
  }
  return outcome;
}

chrome.commands.onCommand.addListener((command) => {
  if (command === COMMAND) return captureActiveTab();
  return undefined;
});

chrome.action.onClicked.addListener((tab) => captureActiveTab(tab));

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === "admin") chrome.runtime.openOptionsPage();
});

chrome.runtime.onInstalled.addListener(async (details) => {
  await setupContextMenu();
  await syncActionTitle();
  if (details.reason === "install") chrome.runtime.openOptionsPage();
});

chrome.commands.onChanged?.addListener(() => {
  syncActionTitle();
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.target !== "background") return undefined;
  if (message.type === "shortcut-changed") {
    syncActionTitle();
    return undefined;
  }
  if (message.type === "capture-shortcut") return captureActiveTab(sender.tab);
  return undefined;
});

ensureShortcut().finally(() => {
  syncActionTitle();
  injectOpenTabs();
});
