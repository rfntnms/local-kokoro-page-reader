const BACKEND_URL = "http://localhost:8000";

let state = {
  status: "idle",
  message: "Ready",
  playing: false,
  hasAudio: false,
  tabId: null,
  segments: [],
  activeIndex: -1,
  syncOffset: 0,
};

function publicState() {
  const { segments, ...visible } = state;
  return visible;
}

function updateState(patch) {
  state = { ...state, ...patch };
  chrome.runtime.sendMessage({ type: "READER_STATE", state: publicState() }).catch(() => {});
}

async function sendToTab(message) {
  if (!state.tabId) return;
  try {
    await chrome.tabs.sendMessage(state.tabId, message);
  } catch (_error) {
    // The active tab may have navigated or closed.
  }
}

function isMissingContentScript(error) {
  return /Receiving end does not exist|Could not establish connection/i.test(error?.message || "");
}

async function prepareReader(tabId, highlightMode, readingSource) {
  const message = { type: "PREPARE_READER", highlightMode, readingSource };
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    if (!isMissingContentScript(error)) throw error;

    await chrome.scripting.insertCSS({ target: { tabId }, files: ["styles.css"] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

async function ensureOffscreenDocument() {
  if (!chrome.offscreen) throw new Error("This browser does not support extension offscreen audio.");
  const url = chrome.runtime.getURL("offscreen.html");
  const contexts = chrome.runtime.getContexts
    ? await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] })
    : [];
  if (contexts.length) return;

  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["AUDIO_PLAYBACK"],
    justification: "Play local TTS while the popup is closed",
  });
}

async function stopReading(cleanup = true) {
  try {
    await chrome.runtime.sendMessage({ target: "offscreen", type: "STOP_AUDIO" });
  } catch (_error) {}
  if (cleanup) await sendToTab({ type: "CLEANUP_READER" });
  updateState({
    status: "idle",
    message: "Stopped",
    playing: false,
    hasAudio: false,
    segments: [],
    activeIndex: -1,
  });
}

async function startReading(options) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:/.test(tab.url || "")) {
    throw new Error("Open a regular website or article before starting the reader.");
  }

  if (state.hasAudio || state.tabId) await stopReading(true);
  state.tabId = tab.id;
  state.syncOffset = Number(options.syncOffset) || 0;
  updateState({ status: "extracting", message: "Extracting readable text..." });

  const extraction = await prepareReader(tab.id, options.highlightMode, options.readingSource || "article");
  if (!extraction?.text || !extraction.sourceSegments?.length) {
    throw new Error(extraction?.error || "No readable article text was found on this page.");
  }

  updateState({ status: "generating", message: `Generating audio for ${extraction.sourceSegments.length} segments...` });
  const response = await fetch(`${BACKEND_URL}/api/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: extraction.text,
      voice: options.voice,
      speed: options.speed,
      highlight_mode: options.highlightMode,
      source_segments: extraction.sourceSegments,
    }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail || `Backend returned HTTP ${response.status}.`);
  }

  const result = await response.json();
  state.segments = result.segments;
  await sendToTab({ type: "SET_SEGMENTS", segments: result.segments });
  await ensureOffscreenDocument();
  updateState({
    status: "loading",
    message: `Loading audio (${result.alignment_strategy} alignment)...`,
    hasAudio: true,
    activeIndex: -1,
  });
  const playback = await chrome.runtime.sendMessage({
    target: "offscreen",
    type: "LOAD_AUDIO",
    audioUrl: result.audio_url,
  });
  if (playback?.ok === false) throw new Error(playback.error || "Audio playback failed.");
}

function segmentIndexAt(time) {
  const segments = state.segments;
  let low = 0;
  let high = segments.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const segment = segments[middle];
    if (time < segment.start) high = middle - 1;
    else if (time >= segment.end) low = middle + 1;
    else return segment.index;
  }
  return Math.max(-1, Math.min(segments.length - 1, high));
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "GET_STATE") {
    sendResponse({ state: publicState() });
    return false;
  }

  if (message.type === "START_READING") {
    startReading(message).catch(async (error) => {
      await sendToTab({ type: "CLEANUP_READER" });
      updateState({ status: "error", message: error.message, playing: false, hasAudio: false, segments: [] });
    });
    sendResponse({ ok: true });
    return false;
  }

  if (["PLAY_AUDIO", "PAUSE_AUDIO"].includes(message.type)) {
    chrome.runtime.sendMessage({ target: "offscreen", type: message.type }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "STOP_READING") {
    stopReading(true);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "SEEK_TO_SEGMENT") {
    const segment = state.segments[message.index];
    if (segment) chrome.runtime.sendMessage({ target: "offscreen", type: "SEEK_AUDIO", time: segment.start });
    sendResponse({ ok: Boolean(segment) });
    return false;
  }

  if (message.type === "SET_SYNC_OFFSET") {
    state.syncOffset = Math.max(-1, Math.min(1, Number(message.syncOffset) || 0));
    updateState({ syncOffset: state.syncOffset });
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "AUDIO_EVENT" && sender.url?.endsWith("offscreen.html")) {
    if (message.event === "timeupdate") {
      const activeIndex = segmentIndexAt(Math.max(0, message.currentTime + state.syncOffset));
      if (activeIndex !== state.activeIndex) {
        state.activeIndex = activeIndex;
        sendToTab({ type: "HIGHLIGHT_INDEX", index: activeIndex });
      }
    } else if (message.event === "playing") {
      updateState({ status: "playing", message: "Playing on this page", playing: true, hasAudio: true });
    } else if (message.event === "paused") {
      updateState({ status: "paused", message: "Paused", playing: false });
    } else if (message.event === "ended") {
      sendToTab({ type: "HIGHLIGHT_INDEX", index: state.segments.length });
      updateState({ status: "ended", message: "Finished", playing: false, hasAudio: true });
    } else if (message.event === "error") {
      updateState({ status: "error", message: message.message || "Audio playback failed.", playing: false });
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === state.tabId) stopReading(false);
});
