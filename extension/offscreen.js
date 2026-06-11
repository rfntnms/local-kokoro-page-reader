const audio = new Audio();
let lastBroadcastAt = 0;

function broadcast(event, extra = {}) {
  chrome.runtime.sendMessage({
    type: "AUDIO_EVENT",
    event,
    currentTime: audio.currentTime || 0,
    duration: Number.isFinite(audio.duration) ? audio.duration : 0,
    ...extra,
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.target !== "offscreen") return false;

  if (message.type === "LOAD_AUDIO") {
    audio.src = message.audioUrl;
    audio.playbackRate = 1;
    audio.load();
    audio.play().then(() => sendResponse({ ok: true })).catch((error) => {
      broadcast("error", { message: error.message });
      sendResponse({ ok: false, error: error.message });
    });
    return true;
  }
  if (message.type === "PLAY_AUDIO") audio.play().catch((error) => broadcast("error", { message: error.message }));
  if (message.type === "PAUSE_AUDIO") audio.pause();
  if (message.type === "STOP_AUDIO") {
    audio.pause();
    audio.currentTime = 0;
    audio.removeAttribute("src");
    audio.load();
    broadcast("stopped");
  }
  if (message.type === "SEEK_AUDIO") audio.currentTime = Math.max(0, message.time || 0);
  sendResponse({ ok: true });
  return false;
});

audio.addEventListener("playing", () => broadcast("playing"));
audio.addEventListener("pause", () => audio.src && broadcast("paused"));
audio.addEventListener("ended", () => broadcast("ended"));
audio.addEventListener("error", () => broadcast("error", { message: "Audio playback failed." }));
audio.addEventListener("timeupdate", () => {
  const now = performance.now();
  if (now - lastBroadcastAt >= 100) {
    lastBroadcastAt = now;
    broadcast("timeupdate");
  }
});
