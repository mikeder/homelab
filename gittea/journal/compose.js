"use strict";

// Must be served from the same origin as Gitea; see the homelab README.
const REPO_API = "/api/v1/repos/mikeder/journal/contents/";
const BRANCH = "main";
const TIMEZONE = "America/New_York";
const TOKEN_KEY = "journal.token";
const DRAFT_KEY = "journal.draft";

const $ = (id) => document.getElementById(id);

function dateParts(date) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  return Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
}

function longDate(date) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE, weekday: "long", month: "long", day: "numeric", year: "numeric",
  }).format(date);
}

function encode(text) {
  let binary = "";
  for (const b of new TextEncoder().encode(text)) binary += String.fromCharCode(b);
  return btoa(binary);
}

function decode(b64) {
  const binary = atob(b64.replace(/\s/g, ""));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

async function api(path, options = {}) {
  return fetch(REPO_API + path, {
    ...options,
    cache: "no-store",
    credentials: "omit",
    headers: {
      Authorization: `token ${localStorage.getItem(TOKEN_KEY)}`,
      "Content-Type": "application/json",
    },
  });
}

async function fail(res) {
  if (res.status === 401 || res.status === 403) {
    throw new Error("Gitea rejected the token. Forget it and enter a new one.");
  }
  throw new Error(`Gitea ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function appendEntry(text, date) {
  const p = dateParts(date);
  const path = `journal/${p.year}/${p.month}-${p.day}.md`;
  const time = `${p.hour}:${p.minute}`;
  const block = `## ${time}\n${text.trim()}\n`;

  // If the file changes between read and write, Gitea refuses the write: re-read and retry.
  for (let attempt = 1; ; attempt++) {
    const current = await api(`${path}?ref=${BRANCH}`);
    if (!current.ok && current.status !== 404) await fail(current);
    const file = current.ok ? await current.json() : null;
    const content = file
      ? `${decode(file.content).trimEnd()}\n\n${block}`
      : `# ${longDate(date)}\n\n${block}`;

    const res = await api(path, {
      method: file ? "PUT" : "POST",
      body: JSON.stringify({
        content: encode(content),
        message: `journal: ${time} entry`,
        branch: BRANCH,
        ...(file && { sha: file.sha }),
      }),
    });
    if (res.ok) return time;
    if (attempt === 3 || (res.status !== 409 && res.status !== 422)) await fail(res);
  }
}

// Replace a range the way typing would, so undo and the draft keep working.
function replaceRange(start, end, text, selStart, selEnd = selStart) {
  const box = $("text");
  box.focus();
  box.setSelectionRange(start, end);
  const done = text
    ? document.execCommand("insertText", false, text)
    : start === end || document.execCommand("delete");
  if (!done) {
    box.setRangeText(text);
    box.dispatchEvent(new Event("input"));
  }
  box.setSelectionRange(selStart, selEnd);
}

function toggleWrap(mark) {
  const { value, selectionStart: start, selectionEnd: end } = $("text");
  const n = mark.length;
  const selected = value.slice(start, end);
  if (start >= n && value.slice(start - n, start) === mark && value.slice(end, end + n) === mark) {
    replaceRange(start - n, end + n, selected, start - n, end - n);
  } else {
    replaceRange(start, end, mark + selected + mark, start + n, end + n);
  }
}

const LINE_PREFIX = /^(- \[[ xX]\] |- |> )/;

function toggleLines(prefix) {
  const { value, selectionStart, selectionEnd } = $("text");
  const start = value.lastIndexOf("\n", selectionStart - 1) + 1;
  const next = value.indexOf("\n", selectionEnd);
  const end = next === -1 ? value.length : next;
  const lines = value.slice(start, end).split("\n");
  const prefixOf = (line) => line.match(LINE_PREFIX)?.[0] ?? "";
  const filled = lines.filter((line) => line.trim());
  const remove = filled.length > 0 && filled.every((line) => prefixOf(line) === prefix);
  const text = lines.map((line) => {
    if (!line.trim() && lines.length > 1) return line;
    return (remove ? "" : prefix) + line.slice(prefixOf(line).length);
  }).join("\n");
  const caret = start + text.length;
  replaceRange(start, end, text, lines.length > 1 ? start : caret, caret);
}

function insertLink() {
  const { value, selectionStart: start, selectionEnd: end } = $("text");
  const selected = value.slice(start, end);
  if (/^https?:\/\/\S+$/.test(selected)) {
    replaceRange(start, end, `[](${selected})`, start + 1);
  } else {
    const url = start + selected.length + 3;
    replaceRange(start, end, `[${selected}](url)`, url, url + 3);
  }
}

const FORMATS = {
  bold: () => toggleWrap("**"),
  italic: () => toggleWrap("_"),
  list: () => toggleLines("- "),
  tasks: () => toggleLines("- [ ] "),
  quote: () => toggleLines("> "),
  link: insertLink,
};

// Enter continues a list or quote; Enter on an empty item ends it.
function continueList(event) {
  const { value, selectionStart: caret, selectionEnd } = $("text");
  if (event.inputType !== "insertLineBreak" || caret !== selectionEnd) return;
  const start = value.lastIndexOf("\n", caret - 1) + 1;
  const prefix = value.slice(start, caret).match(LINE_PREFIX)?.[0];
  if (!prefix) return;
  event.preventDefault();
  const next = value.indexOf("\n", caret);
  const line = value.slice(start, next === -1 ? value.length : next);
  if (line.slice(prefix.length).trim()) {
    const text = `\n${prefix.replace(/\[[xX]\]/, "[ ]")}`;
    replaceRange(caret, caret, text, caret + text.length);
  } else {
    replaceRange(start, start + line.length, "", start);
  }
}

function render() {
  const ready = Boolean(localStorage.getItem(TOKEN_KEY));
  $("setup").hidden = ready;
  $("composer").hidden = !ready;
  $("today").textContent = longDate(new Date());
  $(ready ? "text" : "token").focus();
}

$("setup").addEventListener("submit", (event) => {
  event.preventDefault();
  localStorage.setItem(TOKEN_KEY, $("token").value.trim());
  $("token").value = "";
  $("status").textContent = "";
  render();
});

$("forget").addEventListener("click", () => {
  localStorage.removeItem(TOKEN_KEY);
  render();
});

$("text").addEventListener("input", () => {
  localStorage.setItem(DRAFT_KEY, $("text").value);
  $("status").textContent = "";
});

$("text").addEventListener("beforeinput", continueList);

// Keep focus in the text box, so phones don't close the keyboard.
$("toolbar").addEventListener("mousedown", (event) => event.preventDefault());

$("toolbar").addEventListener("click", (event) => {
  const format = event.target.closest("button")?.dataset.format;
  if (format && !$("text").readOnly) FORMATS[format]();
});

$("text").addEventListener("keydown", (event) => {
  const shortcut = { b: "bold", i: "italic", k: "link" }[event.key.toLowerCase()];
  if (shortcut && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    if (!$("text").readOnly) FORMATS[shortcut]();
    return;
  }
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    $("composer").requestSubmit();
  }
});

$("composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = $("text").value;
  if (!text.trim() || $("save").disabled) return;
  $("save").disabled = $("forget").disabled = $("text").readOnly = true;
  $("status").textContent = "Saving…";
  try {
    const time = await appendEntry(text, new Date());
    $("text").value = "";
    localStorage.removeItem(DRAFT_KEY);
    $("status").textContent = `Saved at ${time}`;
  } catch (err) {
    $("status").textContent = `Not saved. ${err.message}`;
  } finally {
    $("save").disabled = $("forget").disabled = $("text").readOnly = false;
    $("text").focus();
  }
});

$("text").value = localStorage.getItem(DRAFT_KEY) ?? "";
render();
