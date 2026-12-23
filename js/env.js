// เชื่อมกับ Owlbear Rodeo ถ้าเปิดหน้าเว็บตรง ๆ จะเป็น "โหมดทดลอง" เล่นคนเดียว
import OBR from '../vendor/obr-sdk.js';

export const CHANNEL = 'odb1/sync';
export const MODAL_ID = 'odb1/board';

export const pidOf = (id) => id.replace(/[^\w-]/g, '_').slice(0, 80);

/** ผู้รับ prop ได้ [[รหัส, ชื่อ]] รวมผู้เล่นที่เคยเข้าห้อง แม้ตอนนี้ไม่อยู่ */
export async function recipients(env, store) {
  const known = { ...store.players() };
  for (const p of env.obr ? await env.obr.party.getPlayers() : []) if (p.role !== 'GM') known[pidOf(p.id)] = p.name;
  return [['', 'ส่วนรวม (ทุกคน)'], ...Object.entries(known).map(([id, name]) => [id, `ส่วนตัว: ${name}`])];
}

export async function connect() {
  if (!OBR.isAvailable) {
    return {
      obr: null,
      room: 'local',
      playerId: 'local',
      pid: 'local',
      isGM: false,
      name: 'ผู้สืบสวน',
      color: '#9e2b25',
      broadcast: { send: async () => {}, on: () => () => {} },
    };
  }
  await new Promise((resolve) => OBR.onReady(resolve));
  const [name, color, role, playerId] = await Promise.all([OBR.player.getName(), OBR.player.getColor(), OBR.player.getRole(), OBR.player.getId()]);
  return {
    obr: OBR,
    room: OBR.room.id,
    playerId,
    pid: pidOf(playerId),
    isGM: role === 'GM',
    name,
    color,
    broadcast: {
      send: (data) => OBR.broadcast.sendMessage(CHANNEL, data),
      on: (cb) => OBR.broadcast.onMessage(CHANNEL, (ev) => cb(ev.data)),
    },
  };
}
