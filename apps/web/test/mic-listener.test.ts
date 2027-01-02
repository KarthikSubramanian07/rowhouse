import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMicListener } from '../src/lib/mic-listener';

/** Stands in for the browser: counts open microphones and lets tests speak into them. */
function fakeMic() {
  const captures: { open: boolean; speak: () => void }[] = [];
  const grants: (() => void)[] = [];
  return {
    captures,
    openCount: () => captures.filter((c) => c.open).length,
    grant: () => grants.shift()?.(),
    start: (onChunk: (chunk: Float32Array, sampleRate: number) => void) =>
      new Promise<{ sampleRate: number; stop: () => void }>((resolve) => {
        grants.push(() => {
          const capture = { open: true, speak: () => onChunk(new Float32Array(1), 48_000) };
          captures.push(capture);
          resolve({
            sampleRate: 48_000,
            stop: () => {
              capture.open = false;
            },
          });
        });
      }),
  };
}

describe('createMicListener', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const mic = fakeMic();
    const onChunk = vi.fn();
    const onTimeout = vi.fn();
    const listener = createMicListener(mic.start);
    const listen = () => listener.start({ onChunk, timeoutMs: 1000, onTimeout });
    return { mic, onChunk, onTimeout, listener, listen };
  }

  it('closes the first capture when listening is started again', async () => {
    const { mic, onChunk, listen } = setup();
    for (let i = 0; i < 2; i++) {
      const started = listen();
      mic.grant();
      await started;
    }
    expect(mic.openCount()).toBe(1);
    mic.captures[0]?.speak();
    expect(onChunk).not.toHaveBeenCalled();
    mic.captures[1]?.speak();
    expect(onChunk).toHaveBeenCalledTimes(1);
  });

  it('does not keep a microphone that was granted after stop', async () => {
    const { mic, listener, listen, onTimeout } = setup();
    const started = listen();
    listener.stop();
    mic.grant();
    await started;
    expect(mic.openCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('releases the microphone when nothing was found in time', async () => {
    const { mic, listen, onTimeout } = setup();
    const started = listen();
    mic.grant();
    await started;
    vi.advanceTimersByTime(1000);
    expect(mic.openCount()).toBe(0);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });
});
