const COMMAND = "capture-full-page";
const DEFAULT_SHORTCUT = "Ctrl+Shift+U";

const shortcutEl = document.querySelector("#shortcut");
const recordButton = document.querySelector("#record");
const resetButton = document.querySelector("#reset");
const statusEl = document.querySelector("#status");
const browserShortcutsButton = document.querySelector("#browser-shortcuts");

let listening = false;
let currentShortcut = "";

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
}

function labelFor(part) {
  const labels = {
    Ctrl: "Ctrl",
    Alt: "Alt",
    Shift: "Shift",
    Command: "⌘",
    MacCtrl: "Control",
    Period: ".",
    Comma: ",",
    Space: "Space",
    Up: "↑",
    Down: "↓",
    Left: "←",
    Right: "→"
  };
  return labels[part] || part;
}

function renderShortcut(shortcut, listeningNow = false) {
  shortcutEl.classList.toggle("listening", listeningNow);
  shortcutEl.replaceChildren();
  if (listeningNow) {
    shortcutEl.textContent = "지정할 키를 누르세요";
    return;
  }
  if (!shortcut) {
    shortcutEl.textContent = "지정 안 됨";
    return;
  }
  const parts = shortcut.split("+");
  parts.forEach((part, index) => {
    if (index > 0) {
      const plus = document.createElement("span");
      plus.className = "plus";
      plus.textContent = "+";
      shortcutEl.append(plus);
    }
    const key = document.createElement("kbd");
    key.textContent = labelFor(part);
    shortcutEl.append(key);
  });
}

function tokenFromCode(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  const map = {
    Comma: "Comma",
    Period: "Period",
    Space: "Space",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
    Insert: "Insert",
    Delete: "Delete",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right"
  };
  return map[code] || null;
}

function isMac() {
  return /Mac/i.test(navigator.platform);
}

function eventToShortcut(event) {
  const key = tokenFromCode(event.code);
  if (!key) {
    return { error: "문자, 숫자, 방향키, 기능키 조합을 사용해 주세요." };
  }
  const parts = [];
  if (event.metaKey && isMac()) parts.push("Command");
  if (event.ctrlKey) parts.push(isMac() ? "MacCtrl" : "Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  const hasPrimary = parts.some((part) => ["Ctrl", "Alt", "Command", "MacCtrl"].includes(part));
  if (!hasPrimary) return { error: "Ctrl 또는 Alt를 함께 눌러 주세요." };
  parts.push(key);
  return { shortcut: parts.join("+") };
}

async function browserShortcut() {
  try {
    const commands = await chrome.commands.getAll();
    return commands.find((item) => item.name === COMMAND)?.shortcut || "";
  } catch {
    return "";
  }
}

async function readCurrentShortcut() {
  const stored = await chrome.storage.local.get({ shortcut: DEFAULT_SHORTCUT });
  const commandShortcut = await browserShortcut();
  currentShortcut = commandShortcut || stored.shortcut || DEFAULT_SHORTCUT;
  if (!stored.shortcut) await chrome.storage.local.set({ shortcut: currentShortcut });
  renderShortcut(currentShortcut);
  setStatus(commandShortcut
    ? "웹페이지에서 이 키를 누르면 바로 캡처됩니다."
    : "웹페이지에서 이 키를 누르면 바로 캡처됩니다. 주소창에 커서가 있을 때는 동작하지 않습니다.");
}

async function saveShortcut(shortcut) {
  recordButton.disabled = true;
  resetButton.disabled = true;
  try {
    await chrome.storage.local.set({ shortcut });
    let bound = false;
    if (typeof chrome.commands.update === "function") {
      try {
        await chrome.commands.update({ name: COMMAND, shortcut });
        bound = (await browserShortcut()) === shortcut;
      } catch {
        bound = false;
      }
    }
    currentShortcut = shortcut;
    listening = false;
    renderShortcut(currentShortcut);
    recordButton.textContent = "단축키 지정";
    setStatus(bound
      ? "단축키를 저장했습니다."
      : "단축키를 저장했습니다. 웹페이지에서 누르면 캡처됩니다.");
    chrome.runtime.sendMessage({ target: "background", type: "shortcut-changed" }).catch(() => {});
  } catch (error) {
    setStatus(error?.message || "이 단축키는 지정할 수 없습니다.", true);
  } finally {
    recordButton.disabled = false;
    resetButton.disabled = false;
  }
}

function startRecording() {
  listening = true;
  recordButton.textContent = "취소";
  renderShortcut("", true);
  setStatus("예: Ctrl + Shift + U");
}

function stopRecording(message = "지정을 취소했습니다.") {
  listening = false;
  recordButton.textContent = "단축키 지정";
  renderShortcut(currentShortcut);
  setStatus(message);
}

recordButton.addEventListener("click", () => {
  if (listening) stopRecording();
  else startRecording();
});

resetButton.addEventListener("click", async () => {
  if (listening) stopRecording("");
  await saveShortcut(DEFAULT_SHORTCUT);
});

browserShortcutsButton.addEventListener("click", () => {
  const url = navigator.userAgent.includes("Edg/")
    ? "edge://extensions/shortcuts"
    : "chrome://extensions/shortcuts";
  chrome.tabs.create({ url });
});

document.addEventListener("keydown", (event) => {
  if (!listening) return;
  event.preventDefault();
  event.stopPropagation();
  if (["Control", "Alt", "Shift", "Meta"].includes(event.key)) return;
  if (event.key === "Escape") {
    stopRecording();
    return;
  }
  const result = eventToShortcut(event);
  if (result.error) {
    setStatus(result.error, true);
    return;
  }
  saveShortcut(result.shortcut);
}, true);

window.addEventListener("blur", () => {
  if (listening) stopRecording("창을 벗어나 지정을 취소했습니다.");
});

if (!globalThis.chrome?.commands) {
  renderShortcut("");
  setStatus("확장 프로그램을 설치한 뒤 이 페이지를 열어 주세요.", true);
  recordButton.disabled = true;
  resetButton.disabled = true;
} else {
  readCurrentShortcut().catch((error) => {
    renderShortcut("");
    setStatus(error?.message || "단축키를 불러오지 못했습니다.", true);
  });
  chrome.commands.onChanged?.addListener((change) => {
    if (change.name !== COMMAND || listening) return;
    currentShortcut = change.newShortcut || "";
    renderShortcut(currentShortcut);
  });
}
