const readButton = document.querySelector("#read");
const playPauseButton = document.querySelector("#play-pause");
const stopButton = document.querySelector("#stop");
const voiceSelect = document.querySelector("#voice");
const speedSelect = document.querySelector("#speed");
const speedValue = document.querySelector("#speed-value");
const highlightModeSelect = document.querySelector("#highlight-mode");
const readingSourceSelect = document.querySelector("#reading-source");
const syncOffsetSelect = document.querySelector("#sync-offset");
const statusText = document.querySelector("#status");
const stateDot = document.querySelector("#state-dot");

let currentState = { status: "idle", message: "Ready", playing: false, hasAudio: false };

function send(message) {
  return chrome.runtime.sendMessage(message);
}

function render(state) {
  currentState = { ...currentState, ...state };
  if (state.syncOffset !== undefined) syncOffsetSelect.value = String(state.syncOffset);
  statusText.textContent = currentState.message || currentState.status;
  statusText.classList.toggle("error", currentState.status === "error");
  stateDot.classList.toggle("active", currentState.playing);
  readButton.disabled = ["extracting", "generating"].includes(currentState.status);
  playPauseButton.disabled = !currentState.hasAudio;
  stopButton.disabled = !currentState.hasAudio && currentState.status === "idle";
  playPauseButton.textContent = currentState.playing ? "Pause" : "Play";
}

function updateReadLabel() {
  readButton.textContent = readingSourceSelect.value === "selection"
    ? "Read selected text"
    : "Read main article";
}

function updateSpeedLabel() {
  speedValue.value = `${Number(speedSelect.value).toFixed(2)}x`;
}

readingSourceSelect.addEventListener("change", updateReadLabel);
speedSelect.addEventListener("input", updateSpeedLabel);
syncOffsetSelect.addEventListener("change", () => {
  send({ type: "SET_SYNC_OFFSET", syncOffset: Number(syncOffsetSelect.value) });
});

readButton.addEventListener("click", async () => {
  render({ status: "extracting", message: "Extracting readable text..." });
  const response = await send({
    type: "START_READING",
    voice: voiceSelect.value,
    speed: Number(speedSelect.value),
    highlightMode: highlightModeSelect.value,
    readingSource: readingSourceSelect.value,
    syncOffset: Number(syncOffsetSelect.value),
  });
  if (response?.error) render({ status: "error", message: response.error });
});

playPauseButton.addEventListener("click", () => {
  send({ type: currentState.playing ? "PAUSE_AUDIO" : "PLAY_AUDIO" });
});

stopButton.addEventListener("click", () => send({ type: "STOP_READING" }));

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "READER_STATE") render(message.state);
});

send({ type: "GET_STATE" }).then((response) => response?.state && render(response.state));
updateReadLabel();
updateSpeedLabel();
