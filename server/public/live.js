// The live connection. If it drops, it comes back by itself and asks for
// every ball after the last one we have, so nothing is missed or repeated.

const FIRST_WAIT_MS = 1000;
const MAX_WAIT_MS = 15000;
const SILENCE_MS = 10000; // balls come every 2 seconds, so 10 quiet seconds means trouble

export function connectLive({ matchId, since, onMessage, onState }) {
  let lastSeq = since;
  let attempts = 0;
  let ws = null;
  let retryTimer = null;
  let silenceTimer = null;

  function open() {
    clearTimeout(retryTimer);
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${protocol}://${location.host}/ws?matchId=${matchId}&since=${lastSeq}`);
    ws = socket;
    waitForMessage();

    socket.onmessage = (event) => {
      if (socket !== ws) return; // from an old connection
      waitForMessage();
      if (attempts !== 0 || lastState !== 'live') {
        attempts = 0;
        setState('live');
      }
      const msg = JSON.parse(event.data);
      if (msg.type === 'ball') {
        if (msg.seq <= lastSeq) return; // we already have this ball
        lastSeq = msg.seq;
      }
      onMessage(msg);
    };
    socket.onclose = () => { if (socket === ws) retry(); };
  }

  // Wait 1s, 2s, 4s, 8s, then 15s. The random part stops thousands of fans
  // from all reconnecting in the same moment after a server restart.
  function retry() {
    clearTimeout(silenceTimer);
    ws = null;
    setState('offline');
    const wait = Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** attempts) * (0.5 + Math.random() / 2);
    attempts += 1;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(open, wait);
  }

  // A phone that loses signal often gets no "closed" event, so we time it out.
  function waitForMessage() {
    clearTimeout(silenceTimer);
    const socket = ws;
    silenceTimer = setTimeout(() => {
      if (socket !== ws) return;
      socket.close();
      retry();
    }, SILENCE_MS);
  }

  let lastState = null;
  function setState(state) {
    if (state === lastState) return;
    lastState = state;
    onState(state);
  }

  // Don't make people wait when they come back to the page or get signal again.
  const retryNow = () => {
    if (!ws && document.visibilityState === 'visible') open();
  };
  window.addEventListener('online', retryNow);
  document.addEventListener('visibilitychange', retryNow);

  open();
}
