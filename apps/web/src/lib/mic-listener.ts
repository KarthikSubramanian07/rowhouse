import { type Capture, startMicCapture } from './sync-capture';

export interface ListenOptions {
  onChunk: (chunk: Float32Array, sampleRate: number) => void;
  /** Give up, release the microphone and call `onTimeout` after this long. */
  timeoutMs: number;
  onTimeout: () => void;
}

/**
 * Owns the microphone for one player. At most one capture is open at a time, and
 * once `stop` returns no chunk or timeout from an earlier one is delivered, even
 * if the browser's permission prompt was still open.
 */
export function createMicListener(
  startCapture: (onChunk: ListenOptions['onChunk']) => Promise<Capture> = startMicCapture,
) {
  let release: (() => void) | null = null;

  function stop() {
    release?.();
    release = null;
  }

  async function start({ onChunk, timeoutMs, onTimeout }: ListenOptions): Promise<void> {
    stop();
    let active = true;
    let capture: Capture | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    release = () => {
      active = false;
      clearTimeout(timer);
      capture?.stop();
    };
    const opened = await startCapture((chunk, sampleRate) => {
      if (active) onChunk(chunk, sampleRate);
    });
    if (!active) {
      opened.stop();
      return;
    }
    capture = opened;
    timer = setTimeout(() => {
      stop();
      onTimeout();
    }, timeoutMs);
  }

  return { start, stop };
}
