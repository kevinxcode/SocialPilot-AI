import { isAwake, release, shareTab } from '@/services/whatsapp/awake';

function browser(surface: string | Error) {
  const track = { stop: vi.fn(), getSettings: () => ({ displaySurface: surface }) };
  const stream = { active: true, getTracks: () => [track], getVideoTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia: async () => { if (surface instanceof Error) throw surface; return stream; } } });
  return track;
}
afterEach(() => { release(); vi.unstubAllGlobals(); });

test('a shared tab stays shared until released', async () => {
  const track = browser('browser');
  expect(await shareTab()).toBe(true);
  expect(isAwake()).toBe(true);
  release();
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(isAwake()).toBe(false);
});

test('a whole window or a cancelled dialog is not kept', async () => {
  const track = browser('window');
  expect(await shareTab()).toBe(false);
  expect(track.stop).toHaveBeenCalledTimes(1);
  browser(new Error('NotAllowedError'));
  expect(await shareTab()).toBe(false);
  expect(isAwake()).toBe(false);
});
