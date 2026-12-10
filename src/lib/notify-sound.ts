// New-mail chime: two owl calls cut from one CC0 recording.
// "Owl Hooting" by howebzar — https://freesound.org/people/howebzar/sounds/415153 (CC0 1.0).
// The full take has the call twice; the two halves live in public/sounds.
const SOURCES = ["/sounds/owl-1.mp3", "/sounds/owl-2.mp3"];

const VOLUME = 0.55;
/// Never chime twice within this window, whatever the number of synced accounts.
const MIN_GAP_MS = 8000;

let players: HTMLAudioElement[] | null = null;
let lastIndex = -1;
let lastPlayedAt = 0;
let primed = false;

function pool(): HTMLAudioElement[] {
  if (!players) {
    players = SOURCES.map((src) => {
      const audio = new Audio(src);
      audio.preload = "auto";
      audio.volume = VOLUME;
      return audio;
    });
  }
  return players;
}

/** Plays one of the owl calls, never the same one twice in a row. */
export function playNewMailSound(): void {
  const now = Date.now();
  if (now - lastPlayedAt < MIN_GAP_MS) return;
  lastPlayedAt = now;

  const items = pool();
  let index = Math.floor(Math.random() * items.length);
  if (items.length > 1 && index === lastIndex) {
    index = (index + 1) % items.length;
  }
  lastIndex = index;

  const audio = items[index];
  try {
    audio.currentTime = 0;
  } catch {
    // Not seekable yet — play() will still start it from the top.
  }
  void audio.play().catch(() => undefined);
}

/**
 * Web views block sound until the user interacts with the document once.
 * Called from the first click or key press so later chimes are not swallowed.
 * Everything is muted (`muted`, not just volume 0), so priming is inaudible.
 */
export function primeNewMailSound(): void {
  if (primed) return;
  primed = true;
  for (const audio of pool()) {
    audio.muted = true;
    void audio
      .play()
      .then(() => {
        audio.pause();
        audio.currentTime = 0;
      })
      .catch(() => undefined)
      .finally(() => {
        audio.muted = false;
      });
  }
}
