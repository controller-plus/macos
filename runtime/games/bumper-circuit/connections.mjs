import { NEUTRAL } from '../../sdk/src/controls.mjs';

// Orbit Crew and Bumper Circuit keep the round running while one phone is away. Attach once
// after creating a game, and detach when the round ends. IDs, scores and positions survive resume.
export function bindConnections(g, api, inputs, entities) {
  const subscriptions = [];
  const on = (type, callback) => {
    const off = api.on(type, callback);
    subscriptions.push(typeof off === 'function' ? off : () => api.off(type, callback));
  };
  const update = (id, connection, reservedUntil = null) => {
    for (const list of [g.public.players, g.public[entities]]) {
      const p = list.find(p => p.id === id);
      if (p) Object.assign(p, { connection: { ...connection }, reservedUntil });
    }
    if (connection.state !== 'connected') inputs[id] = NEUTRAL();
    g.revision++;
  };
  const current = id => api.players.get(id)?.connection;
  for (const [id, p] of api.players) if (p.connection) update(id, p.connection, p.reservedUntil);
  on('player-connection', ({ playerId, connection }) => update(playerId, connection, api.players.get(playerId)?.reservedUntil));
  on('disconnect', ({ playerId, reservedUntil }) => update(playerId, { ...current(playerId), state: 'reconnecting', pingMs: null }, reservedUntil));
  on('join', ({ playerId }) => { const connection = current(playerId); if (connection) update(playerId, connection); });
  on('removed', ({ playerId }) => {
    delete inputs[playerId];
    g.public.players = g.public.players.filter(p => p.id !== playerId);
    g.public[entities] = g.public[entities].filter(p => p.id !== playerId);
    g.revision++;
  });
  return () => { for (const off of subscriptions) off(); };
}
