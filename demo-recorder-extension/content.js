// This runs only in the Raahat tab. It deliberately does not hide the real UI or
// fabricate application data: it only adds a visible presentation cursor and
// guides the viewer's eye through the existing page.
(() => {
  if (window.__raahatDemoRecorderLoaded) return;
  window.__raahatDemoRecorderLoaded = true;

  let runId = 0;
  let cursor;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  function ensureCursor() {
    if (cursor) return cursor;
    cursor = document.createElement('div');
    cursor.id = 'raahat-demo-presentation-cursor';
    cursor.setAttribute('aria-hidden', 'true');
    cursor.innerHTML = `<svg viewBox="0 0 30 36" xmlns="http://www.w3.org/2000/svg"><path d="M3 2v27l7-7 5 12 5-2-5-12h10L3 2z" fill="white" stroke="#0b1220" stroke-width="2.8" stroke-linejoin="round"/></svg><i></i>`;
    Object.assign(cursor.style, {
      position: 'fixed', left: '50vw', top: '50vh', width: '31px', height: '37px',
      zIndex: '2147483647', pointerEvents: 'none', transition: 'left .06s linear, top .06s linear',
      filter: 'drop-shadow(0 2px 2px rgba(0,0,0,.6))', display: 'block',
    });
    const dot = cursor.querySelector('i');
    Object.assign(dot.style, {
      position: 'absolute', right: '-5px', bottom: '-4px', width: '10px', height: '10px',
      borderRadius: '50%', background: '#fb6b3a', border: '2px solid white', opacity: '.95',
    });
    document.documentElement.appendChild(cursor);
    document.addEventListener('mousemove', event => place(event.clientX, event.clientY));
    return cursor;
  }

  function place(x, y) {
    ensureCursor();
    cursor.style.left = `${Math.round(x)}px`;
    cursor.style.top = `${Math.round(y)}px`;
  }

  function rectCenter(element) {
    const rect = element.getBoundingClientRect();
    return { x: rect.left + Math.min(rect.width / 2, Math.max(22, rect.width - 22)), y: rect.top + Math.min(rect.height / 2, Math.max(18, rect.height - 18)) };
  }

  async function focus(element, hold = 900, current = runId) {
    if (!element || current !== runId) return;
    element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    await wait(650);
    if (current !== runId) return;
    const { x, y } = rectCenter(element);
    place(x, y);
    element.animate([
      { outline: '0 solid rgba(125,211,252,0)', outlineOffset: '2px' },
      { outline: '3px solid rgba(125,211,252,.95)', outlineOffset: '5px' },
      { outline: '0 solid rgba(125,211,252,0)', outlineOffset: '7px' },
    ], { duration: 720, easing: 'ease-out' });
    await wait(hold);
  }

  function findText(text, selector = 'button, [role="button"], h1, h2, h3, p, span, div') {
    const wanted = text.toLowerCase();
    return [...document.querySelectorAll(selector)].find(element => {
      const ownText = [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join(' ').trim().toLowerCase();
      return (ownText || element.textContent.trim().toLowerCase()) === wanted;
    });
  }

  function topNeed() { return document.querySelector('article.need-card'); }

  function setInput(input, value) {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setValue.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function hook(current) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await wait(600);
    await focus(document.querySelector('.hero-title'), 1000, current);
    await focus(document.querySelector('.hero-top-pills .glass-pill'), 900, current);
    await focus(document.querySelector('.route-pin.start'), 650, current);
    await focus(document.querySelector('.route-pin.end'), 1000, current);
  }

  async function priority(current) {
    const section = document.querySelector('.open-requests-section');
    if (!section) return;
    await focus(section.querySelector('h2'), 500, current);
    const need = topNeed();
    await focus(need?.querySelector('.high'), 800, current);
    await focus(need?.querySelector('.need-meta-row'), 1200, current);
  }

  async function matching(current) {
    const need = topNeed();
    if (!need) return;
    await focus(need.querySelector('.need-best-match'), 1200, current);
    await focus(need.querySelector('.route-map-card'), 1200, current);
    await focus(need.querySelector('.claim-bar'), 1000, current);
  }

  async function claim(current) {
    const need = topNeed();
    const input = need?.querySelector('.qty-box');
    const button = need?.querySelector('.claim-bar button');
    if (!input || !button) return;
    await focus(input, 650, current);
    setInput(input, 20);
    await wait(500);
    if (current !== runId) return;
    await focus(button, 500, current);
    button.click();
    await wait(1200);
    await focus(document.querySelector('section .live-run, .stack .card, [class*="run-card"]'), 1000, current);
  }

  async function pickup(current) {
    const button = findText('Picked up', 'button');
    if (!button) return;
    await focus(button, 750, current);
    button.click();
    await wait(1100);
    await focus(document.querySelector('.route-map-card'), 1100, current);
    const otpHint = findText('Ask shelter staff for their 4-digit arrival OTP when handing over supplies.', 'p, div');
    await focus(otpHint, 900, current);
  }

  async function impact(current) {
    // The desktop app renders the navigation as a mobile dock too; clicking it is
    // safe and changes the same React state used by the visible interface.
    const activityButton = [...document.querySelectorAll('.mobile-dock button')].find(button => /activity/i.test(button.textContent));
    activityButton?.click();
    await wait(600);
    await focus(findText('Live activity', 'h1,h2,h3'), 1000, current);
    await focus(document.querySelector('.feed-row'), 900, current);
    const deskButton = document.querySelector('.mobile-dock button');
    deskButton?.click();
    await wait(600);
    await focus(document.querySelector('.hero-metrics'), 1200, current);
  }

  const scripts = { hook, priority, matching, claim, pickup, impact };
  chrome.runtime.onMessage.addListener(message => {
    if (message.type !== 'PLAY_SEGMENT' || !scripts[message.segment]) return;
    const current = ++runId;
    ensureCursor();
    scripts[message.segment](current).catch(error => console.warn('Raahat demo segment failed:', error));
  });
})();
