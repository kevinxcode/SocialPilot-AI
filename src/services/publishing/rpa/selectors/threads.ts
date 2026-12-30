import type { PlatformSelectors } from './types';

/**
 * Threads (threads.com / threads.net) web UI selectors, English + Indonesian.
 * Update SELECTORS_VERSION whenever you change anything here and re-run the dry-run test.
 */
export const THREADS: PlatformSelectors = {
  platform: 'threads',
  version: '2026-12-20.1',
  loggedOut: [
    { css: 'a[href^="/login"]' },
    { css: 'a[role="link"], div[role="button"]', text: '^(log in|masuk|log in with instagram|lanjutkan dengan instagram)$' },
  ],
  ownProfileProof: [{ css: 'div[role="button"], a[role="link"], button', text: '^(edit profile|edit profil)$' }],
  composerOpen: [
    { css: 'div[role="button"], a[role="link"], a, button', label: '^(create|buat|new thread|thread baru|utas baru|buat utas|create post|buat postingan)$' },
    { css: 'div[role="button"]', text: "^(what's new\\?|apa yang baru\\?|start a thread|mulai utas)" },
  ],
  composerDialog: [{ css: 'div[role="dialog"]' }],
  textbox: [{ css: 'div[contenteditable="true"][role="textbox"]' }, { css: 'div[contenteditable="true"]' }],
  mediaButton: [{ css: 'div[role="button"], button', label: '^(attach media|lampirkan media)$' }],
  fileInput: [{ css: 'input[type="file"]' }],
  mediaPreview: [{ css: 'img[src^="blob:"]' }, { css: 'video' }],
  topicField: [
    // 2026-12: the topic row is a search input with placeholder "Tag" next to the account name.
    { css: 'input[placeholder="Tag" i], input[placeholder="Topik" i]' },
    { css: 'input, [contenteditable="true"]', label: 'community or topic|add a topic|topic|topik|komunitas' },
    { css: 'span, div[role="button"], div', text: '^(community or topic|add a topic|komunitas atau topik|tambahkan topik)$' },
  ],
  topicOption: [{ css: '[role="option"]' }, { css: '[role="listbox"] [role="button"], [role="menu"] [role="menuitem"]' }],
  postButton: [{ css: 'div[role="button"], button', text: '^(post|posting|kirim)$' }],
  postContainer: 'div[data-pressable-container="true"]',
  permalink: '/@[^/]+/post/[A-Za-z0-9_-]+',
};
