// This optional entry point only opens the assistant. Reading requires a separate dashboard click.
const id = 'socialpilot-whatsapp-assistant';
if (location.origin === 'https://web.whatsapp.com' && !document.getElementById(id)) {
  const host = document.createElement('div');
  host.id = id;
  host.style.cssText = 'position:fixed;right:16px;bottom:88px;z-index:10000';
  const root = host.attachShadow({ mode: 'closed' });
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '✦ SocialPilot AI';
  button.title = 'Buka asisten WhatsApp di SocialPilot AI';
  button.style.cssText = 'cursor:pointer;font:600 13px system-ui;padding:10px 14px;background:#075e54;color:white;border:1px solid #ffffff60;border-radius:24px;box-shadow:0 2px 8px #0003';
  button.addEventListener('click', (event) => {
    if (event.isTrusted) void chrome.runtime.sendMessage({ type: 'open-whatsapp-assistant' });
  });
  root.append(button);
  document.body.append(host);
}
export {};
