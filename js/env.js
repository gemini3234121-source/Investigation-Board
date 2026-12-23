// เชื่อมกับ Owlbear Rodeo ถ้าเปิดหน้าเว็บตรง ๆ จะเป็น "โหมดทดลอง" เล่นคนเดียว
import OBR from '../vendor/obr-sdk.js';

export const CHANNEL = 'odb1/sync';
export const MODAL_ID = 'odb1/board';

export async function connect() {
  if (!OBR.isAvailable) {
    return {
      obr: null,
      room: 'local',
      name: 'ผู้สืบสวน',
      color: '#9e2b25',
      broadcast: { send: async () => {}, on: () => () => {} },
    };
  }
  await new Promise((resolve) => OBR.onReady(resolve));
  const [name, color] = await Promise.all([OBR.player.getName(), OBR.player.getColor()]);
  return {
    obr: OBR,
    room: OBR.room.id,
    name,
    color,
    broadcast: {
      send: (data) => OBR.broadcast.sendMessage(CHANNEL, data),
      on: (cb) => OBR.broadcast.onMessage(CHANNEL, (ev) => cb(ev.data)),
    },
  };
}
