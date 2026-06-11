(() => {
  if (globalThis.__localKokoroReaderLoaded) return;
  globalThis.__localKokoroReaderLoaded = true;

  const WRAPPER_CLASS = "local-kokoro-reader-segment";
  const ACTIVE_CLASS = "local-kokoro-reader-active";
  const READ_CLASS = "local-kokoro-reader-read";
  const EXCLUDED_SELECTOR = [
    "script", "style", "noscript", "template", "svg", "canvas", "video", "audio",
    "nav", "header", "footer", "aside", "button", "input", "select", "textarea",
    "[role='navigation']", "[role='banner']", "[role='contentinfo']", "[aria-hidden='true']",
    ".ad", ".ads", ".advertisement", ".sidebar", ".social-share", ".newsletter",
  ].join(",");

  let wrappers = [];
  let segments = [];
  let currentIndex = -1;
  let lastScrolledIndex = -1;

  function isVisible(element) {
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    return element.getClientRects().length > 0;
  }

  function candidateRoot() {
    const candidates = [...document.querySelectorAll("article, main, [role='main']")].filter(isVisible);
    if (!candidates.length) return document.body;
    return candidates.sort((a, b) => (b.innerText?.length || 0) - (a.innerText?.length || 0))[0];
  }

  function readableTextNodes(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || !node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
        if (parent.closest(EXCLUDED_SELECTOR)) return NodeFilter.FILTER_REJECT;
        if (parent.closest(`.${WRAPPER_CLASS}`) || !isVisible(parent)) return NodeFilter.FILTER_REJECT;
        const text = node.nodeValue.trim();
        return text.length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  }

  function piecesFor(text, mode) {
    const pattern = mode === "sentence"
      ? /[^.!?]+(?:[.!?]+(?:['"\u2019\u201d)]*)|$)/g
      : /\S+/g;
    return [...text.matchAll(pattern)].filter((match) => match[0].trim());
  }

  function wrapNode(node, mode, sourceSegments, intervals = [{ start: 0, end: node.nodeValue.length }]) {
    const text = node.nodeValue;
    const fragment = document.createDocumentFragment();
    let cursor = 0;

    for (const interval of intervals) {
      const start = Math.max(cursor, interval.start);
      const end = Math.min(text.length, interval.end);
      if (end <= start) continue;
      if (start > cursor) fragment.append(document.createTextNode(text.slice(cursor, start)));

      let selectionCursor = start;
      for (const match of piecesFor(text.slice(start, end), mode)) {
        const matchStart = start + match.index;
        if (matchStart > selectionCursor) {
          fragment.append(document.createTextNode(text.slice(selectionCursor, matchStart)));
        }
        const span = document.createElement("span");
        span.className = WRAPPER_CLASS;
        span.dataset.readerIndex = String(sourceSegments.length);
        span.textContent = match[0];
        span.addEventListener("click", onSegmentClick);
        fragment.append(span);
        wrappers.push(span);
        sourceSegments.push(match[0].trim());
        selectionCursor = matchStart + match[0].length;
      }
      if (selectionCursor < end) fragment.append(document.createTextNode(text.slice(selectionCursor, end)));
      cursor = end;
    }
    if (cursor < text.length) fragment.append(document.createTextNode(text.slice(cursor)));
    node.replaceWith(fragment);
  }

  function selectedNodeIntervals() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.toString().trim()) return new Map();

    const intervals = new Map();
    for (let rangeIndex = 0; rangeIndex < selection.rangeCount; rangeIndex += 1) {
      const range = selection.getRangeAt(rangeIndex);
      for (const node of readableTextNodes(document.body)) {
        if (!range.intersectsNode(node)) continue;
        const start = node === range.startContainer ? range.startOffset : 0;
        const end = node === range.endContainer ? range.endOffset : node.nodeValue.length;
        if (end <= start) continue;
        const existing = intervals.get(node) || [];
        existing.push({ start, end });
        intervals.set(node, existing);
      }
    }
    return intervals;
  }

  function onSegmentClick(event) {
    const index = Number(event.currentTarget.dataset.readerIndex);
    chrome.runtime.sendMessage({ type: "SEEK_TO_SEGMENT", index });
  }

  function cleanup() {
    const touchedParents = new Set();
    for (const wrapper of wrappers) {
      if (!wrapper.isConnected) continue;
      wrapper.removeEventListener("click", onSegmentClick);
      if (wrapper.parentNode) touchedParents.add(wrapper.parentNode);
      wrapper.replaceWith(document.createTextNode(wrapper.textContent));
    }
    for (const parent of touchedParents) parent.normalize();
    wrappers = [];
    segments = [];
    currentIndex = -1;
    lastScrolledIndex = -1;
  }

  function prepare(mode, readingSource) {
    const selectedIntervals = readingSource === "selection" ? selectedNodeIntervals() : null;
    cleanup();
    const sourceSegments = [];

    if (readingSource === "selection") {
      if (!selectedIntervals.size) {
        throw new Error("Select some visible text on the page first, then try again.");
      }
      for (const [node, intervals] of selectedIntervals) {
        if (node.isConnected) {
          intervals.sort((left, right) => left.start - right.start);
          wrapNode(node, mode, sourceSegments, intervals);
        }
      }
    } else {
      const root = candidateRoot();
      for (const node of readableTextNodes(root)) wrapNode(node, mode, sourceSegments);
    }

    if (!sourceSegments.length) throw new Error("No readable text was found for the selected source.");
    return { text: sourceSegments.join(" "), sourceSegments };
  }

  function highlight(index) {
    if (index === currentIndex) return;
    currentIndex = index;
    for (const wrapper of wrappers) {
      const wrapperIndex = Number(wrapper.dataset.readerIndex);
      wrapper.classList.toggle(ACTIVE_CLASS, wrapperIndex === index);
      wrapper.classList.toggle(READ_CLASS, wrapperIndex < index);
    }

    const active = wrappers.find((wrapper) => Number(wrapper.dataset.readerIndex) === index);
    if (active && index !== lastScrolledIndex) {
      lastScrolledIndex = index;
      const rect = active.getBoundingClientRect();
      const viewportPadding = window.innerHeight * 0.2;
      if (rect.top < viewportPadding || rect.bottom > window.innerHeight - viewportPadding) {
        active.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      }
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "PREPARE_READER") {
      try {
        sendResponse(prepare(message.highlightMode || "word", message.readingSource || "article"));
      } catch (error) {
        sendResponse({ error: error.message });
      }
      return false;
    }
    if (message.type === "SET_SEGMENTS") {
      segments = message.segments || [];
      sendResponse({ ok: true, count: segments.length });
      return false;
    }
    if (message.type === "HIGHLIGHT_INDEX") {
      highlight(message.index);
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === "CLEANUP_READER") {
      cleanup();
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });
})();
