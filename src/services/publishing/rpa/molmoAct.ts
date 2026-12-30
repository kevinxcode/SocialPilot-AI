/** Content-script side of the MolmoWeb fallback: executes one vetted action at CSS-pixel coordinates. */
import { click, typeText } from './dom';
import type { MolmoExec } from './molmoweb';

function editable(el: Element | null): HTMLElement | null {
  const h = el as HTMLElement | null;
  if (!h) return null;
  if (h instanceof HTMLTextAreaElement || h instanceof HTMLInputElement) return h;
  return (h.closest?.('[contenteditable="true"], [role="textbox"]') as HTMLElement | null) ?? (h.isContentEditable ? h : null);
}

export function viewport(): { width: number; height: number } {
  return { width: window.innerWidth, height: window.innerHeight };
}

export async function runMolmoAct(a: MolmoExec): Promise<{ ok: boolean; reason?: string }> {
  switch (a.kind) {
    case 'click': {
      const el = document.elementFromPoint(a.x, a.y);
      if (!el) return { ok: false, reason: `nothing at (${a.x}, ${a.y})` };
      // The clickable ancestor, so React handlers on the button receive the event.
      const target = el.closest('button, a, [role="button"], [role="textbox"], [contenteditable="true"], input, textarea') ?? el;
      click(target);
      editable(target)?.focus();
      return { ok: true };
    }
    case 'scroll': {
      window.scrollBy({ left: a.deltaX, top: a.deltaY });
      return { ok: true };
    }
    case 'type': {
      const box = editable(document.activeElement);
      if (!box) return { ok: false, reason: 'no text box is focused' };
      return (await typeText(box, a.text)) ? { ok: true } : { ok: false, reason: 'text could not be entered exactly' };
    }
    case 'key': {
      const t = (document.activeElement as HTMLElement | null) ?? document.body;
      for (const type of ['keydown', 'keyup'] as const) t.dispatchEvent(new KeyboardEvent(type, { key: a.key, bubbles: true, cancelable: true }));
      return { ok: true };
    }
  }
}
