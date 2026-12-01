// Hinweis + Knopf "App installieren". Auf Android/Chrome installiert ein Klick die App mit eigenem Icon.
import { h, fill } from '../dom.js';

export function installBanner(ctx) {
  const { installer, toast } = ctx;
  const box = h('div', { class: 'install-banner', role: 'region', 'aria-label': 'App installieren' });
  if (!installer) return box;

  function render() {
    if (installer.installed) { box.hidden = true; return; }
    box.hidden = false;
    if (installer.available) {
      const btn = h('button', { class: 'btn btn-primary btn-install', type: 'button', text: '⬇ App installieren' });
      btn.addEventListener('click', async () => {
        const outcome = await installer.install();
        if (outcome === 'accepted') toast('Die App wird installiert – du findest sie gleich auf deinem Startbildschirm.');
      });
      fill(box,
        h('img', { src: 'icons/icon-192.png', alt: '', width: '44', height: '44' }),
        h('div', { class: 'install-text' }, h('strong', { text: 'MTG Sammlung als App' }), h('span', { class: 'small muted', text: 'Mit einem Klick aufs Handy – startet wie eine normale App, auch offline.' })),
        btn);
    } else if (installer.isAndroid) {
      fill(box,
        h('img', { src: 'icons/icon-192.png', alt: '', width: '44', height: '44' }),
        h('div', { class: 'install-text' }, h('strong', { text: 'Als App installieren' }),
          h('span', { class: 'small muted', text: 'In Chrome oben rechts auf ⋮ tippen → „App installieren“.' })));
    } else {
      box.hidden = true;
    }
  }
  render();
  installer.onChange(render);
  return box;
}
