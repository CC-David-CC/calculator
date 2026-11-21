import { mount } from './index.mjs';

// A local HTML document can start a worker from its own bytes. WebOS uses
// its ordinary same-origin worker URL. Both launch the same calculator and engine.
const source = document.getElementById('math-worker');
const workerURL = URL.createObjectURL(new Blob([source.textContent], { type: 'text/javascript' }));
source.remove();
const app = mount({}, workerURL);
document.getElementById('app').append(app.element);
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  app.dispose();
  URL.revokeObjectURL(workerURL);
});
