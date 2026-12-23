// หน้าเล็กที่เด้งจากปุ่มของ extension: เปิดกระดานเต็มจอ
import { connect, MODAL_ID } from './env.js';
import { createStore } from './store.js';

const env = await connect();
const store = createStore(env.room);
const refresh = () => {
  for (const name of ['shared', 'mine']) document.getElementById(`n-${name}`).textContent = store.items(name).length;
};
store.onChange(refresh);
refresh();

const button = document.getElementById('open');
button.disabled = false;
button.addEventListener('click', async () => {
  if (!env.obr) return location.assign('board.html');
  await env.obr.modal.open({ id: MODAL_ID, url: new URL('board.html', location.href).href, fullScreen: true });
  await env.obr.action.setBadgeText(undefined);
  await env.obr.action.close();
});
