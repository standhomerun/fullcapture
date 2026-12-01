if (!globalThis.__fullCaptureShortcutInstalled) {
  globalThis.__fullCaptureShortcutInstalled = true;

  const DEFAULT_SHORTCUT = "Ctrl+Shift+U";
  let shortcut = DEFAULT_SHORTCUT;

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

  function matches(event) {
    if (event.repeat) return false;
    const parts = String(shortcut || "").split("+").filter(Boolean);
    if (parts.length < 2) return false;
    const key = parts[parts.length - 1];
    const modifiers = new Set(parts.slice(0, -1));
    const ctrl = modifiers.has("Ctrl") || modifiers.has("MacCtrl");
    const alt = modifiers.has("Alt");
    const shift = modifiers.has("Shift");
    const meta = modifiers.has("Command");
    if (event.ctrlKey !== ctrl || event.altKey !== alt || event.shiftKey !== shift || event.metaKey !== meta) {
      return false;
    }
    return tokenFromCode(event.code) === key;
  }

  window.addEventListener("keydown", (event) => {
    if (!matches(event)) return;
    event.preventDefault();
    event.stopPropagation();
    chrome.runtime.sendMessage({ target: "background", type: "capture-shortcut" });
  }, true);

  chrome.storage.local.get({ shortcut: DEFAULT_SHORTCUT }).then((data) => {
    shortcut = data.shortcut || DEFAULT_SHORTCUT;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && Object.prototype.hasOwnProperty.call(changes, "shortcut")) {
      shortcut = changes.shortcut.newValue || DEFAULT_SHORTCUT;
    }
  });
}
