// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { CopyButton } from './Icons';

describe('CopyButton', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('copies the given markdown source to the clipboard', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText } });
    const md = '**Bold** and `code`\n\n- item';
    const div = document.createElement('div');
    document.body.appendChild(div);
    const root = createRoot(div);
    act(() => root.render(<CopyButton text={md} />));
    const btn = div.querySelector('button')!;
    await act(async () => {
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(writeText).toHaveBeenCalledWith(md);
    root.unmount();
  });

  it('shows the copied label after a click', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn(() => Promise.resolve()) } });
    const div = document.createElement('div');
    document.body.appendChild(div);
    const root = createRoot(div);
    act(() => root.render(<CopyButton text="x" copiedLabel="Copied" />));
    const btn = div.querySelector('button')!;
    await act(async () => {
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(div.textContent).toContain('Copied');
    root.unmount();
  });
});
