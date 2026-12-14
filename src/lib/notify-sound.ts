// New-mail chime: two owl calls cut from one CC0 recording.
// "Owl Hooting" by howebzar — https://freesound.org/people/howebzar/sounds/415153 (CC0 1.0).
//
// Playback goes through Web Audio, not <audio>: priming is then a silent
// `AudioContext.resume()`, with no risk of both files leaking a sound at once.
const SOURCES = ["/sounds/owl-1.mp3", "/sounds/owl-2.mp3"];

const VOLUME = 0.55;
/// Never chime twice within this window, whatever the number of synced accounts.
const MIN_GAP_MS = 8000;

let context: AudioContext | null = null;
let buffers: AudioBuffer[] = [];
let loading: Promise<void> | null = null;
let lastIndex = -1;
let lastPlayedAt = 0;
let primed = false;
let playing = 0;

function audioContext(): AudioContext {
  if (!context) context = new AudioContext();
  return context;
}

/** Keep the audio graph asleep between chimes instead of burning CPU forever. */
function suspendWhenIdle(): void {
  if (playing === 0 && context && context.state === "running") {
    void context.suspend().catch(() => undefined);
  }
}

function loadBuffers(): Promise<void> {
  if (buffers.length === SOURCES.length) return Promise.resolve();
  if (loading) return loading;

  const ctx = audioContext();
  loading = Promise.all(
    SOURCES.map(async (src) => {
      const response = await fetch(src);
      const data = await response.arrayBuffer();
      return ctx.decodeAudioData(data);
    }),
  )
    .then((decoded) => {
      buffers = decoded;
    })
    .catch(() => {
      buffers = [];
    });

  return loading;
}

/** Calls back once the audio graph is ready. Runs only on a user gesture. */
export function primeNewMailSound(): void {
  if (primed) return;
  try {
    if (localStorage.getItem("noct.sound") === "off") return;
  } catch {
    // private mode: fall through and prime anyway
  }
  primed = true;
  const ctx = audioContext();
  void ctx
    .resume()
    .then(() => loadBuffers())
    .then(() => {
      // Decoding is done; no reason to keep the graph running in the background.
      if (playing === 0) void ctx.suspend().catch(() => undefined);
    })
    .catch(() => undefined);
}

export function playNewMailSound(force = false): void {
  const now = Date.now();
  if (!force && now - lastPlayedAt < MIN_GAP_MS) return;
  lastPlayedAt = now;

  void (async () => {
    await loadBuffers();
    if (buffers.length === 0) return;

    const ctx = audioContext();
    playing += 1;
    try {
      await ctx.resume().catch(() => undefined);
    } catch {
      // fall through: createBufferSource below still guards against bad state
    }

    let index = Math.floor(Math.random() * buffers.length);
    if (buffers.length > 1 && index === lastIndex) {
      index = (index + 1) % buffers.length;
    }
    lastIndex = index;

    const source = ctx.createBufferSource();
    source.buffer = buffers[index];
    const gain = ctx.createGain();
    gain.gain.value = VOLUME;
    source.connect(gain);
    gain.connect(ctx.destination);
    source.onended = () => {
      playing = Math.max(0, playing - 1);
      suspendWhenIdle();
    };
    source.start();
  })();
}
