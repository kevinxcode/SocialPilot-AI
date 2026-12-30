// @vitest-environment jsdom
import { validateAccount } from '@/pages/SocialAccounts';

beforeAll(() => {
  document.documentElement.lang = 'en'; // the texts below are the English ones
});

test('Threads profile URL validation', () => {
  expect(validateAccount('threads', 'https://www.threads.com/@cuciqu.pro', '')).toBeNull();
  expect(validateAccount('threads', 'https://www.threads.net/@cuciqu.pro/', '')).toBeNull();
  expect(validateAccount('threads', 'https://www.threads.com/', '')).toMatch(/profile URL/);
  expect(validateAccount('threads', 'threads.com/@x', '')).toMatch(/https/);
});

test('Facebook Page URL requires page path and name', () => {
  expect(validateAccount('facebook', 'https://www.facebook.com/cuciqupro', 'CuciQu Pro')).toBeNull();
  expect(validateAccount('facebook', 'https://www.facebook.com/', 'CuciQu Pro')).toMatch(/Page URL/);
  expect(validateAccount('facebook', 'https://www.facebook.com/cuciqupro', ' ')).toMatch(/Page name/);
  expect(validateAccount('facebook', 'https://evil.example/cuciqupro', 'X')).toMatch(/facebook\.com/);
});

test('Facebook Group URL validation', async () => {
  const { validateGroupUrl } = await import('@/pages/GroupsCard');
  expect(validateGroupUrl('https://www.facebook.com/groups/pengusahalaundry')).toBeNull();
  expect(validateGroupUrl('https://www.facebook.com/groups/123456789/')).toBeNull();
  expect(validateGroupUrl('https://www.facebook.com/cuciqupro')).toMatch(/group URL/);
  expect(validateGroupUrl('https://example.com/groups/x')).toMatch(/facebook\.com/);
});
