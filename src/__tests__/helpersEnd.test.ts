// @vitest-environment jsdom
// until and untilAdvanced stop when their test's signal aborts: vitest aborts
// it when a test is cut off at its limit. Otherwise the loop would turn on
// through the rest of the file, and untilAdvanced would move a later test's
// fake clock. Each test hands waitFor a signal of its own and aborts it, as
// vitest does to a test cut off; nothing waits on a limit.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clockStep, waitFor } from './helpers';

afterEach(() => {
  vi.useRealTimers();
});

describe('a wait whose test ended', () => {
  it('stops when the signal aborts', async () => {
    const ac = new AbortController();
    const wait = waitFor(() => false, 'nothing', ac.signal);
    ac.abort();
    await expect(wait).rejects.toThrow('stopped waiting for nothing: its test ended');
  });

  it('moves no fake clock once the signal aborts', async () => {
    vi.useFakeTimers({ now: 0 });
    const ac = new AbortController();
    // The abort lands during the first step's turn of the event loop, before
    // the step would move the clock.
    const wait = waitFor(() => false, 'nothing on the clock', ac.signal, clockStep(1000));
    ac.abort();
    await expect(wait).rejects.toThrow('stopped waiting for nothing on the clock: its test ended');
    expect(Date.now()).toBe(0);
  });

  it('ends at once when the check holds', async () => {
    const ac = new AbortController();
    await waitFor(() => true, 'something', ac.signal);
  });
});
