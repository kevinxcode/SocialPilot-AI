/**
 * Keeps the WhatsApp tab working while it is covered or behind another tab: Chrome treats a tab that is being shared as
 * visible. The user picks the tab in Chrome's own dialog. The picture goes nowhere: it is neither shown, stored nor sent.
 */
let stream: MediaStream | undefined;
export const isAwake = () => !!stream?.active;

export function release() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = undefined;
}

/** Must follow a click. False when the user cancelled or picked something other than a tab. */
export async function shareTab(): Promise<boolean> {
  if (isAwake()) return true;
  try {
    const controller = 'CaptureController' in globalThis ? new (globalThis as unknown as { CaptureController: new () => { setFocusBehavior(b: string): void } }).CaptureController() : undefined;
    const picked = navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 1, width: 320 }, audio: false, controller, selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude',
    } as DisplayMediaStreamOptions);
    stream = await picked;
    try { controller?.setFocusBehavior('no-focus-change'); } catch { /* only allowed for tabs, and only right away */ }
    if (stream.getVideoTracks()[0]?.getSettings().displaySurface === 'browser') return true;
  } catch { /* cancelled */ }
  release();
  return false;
}
