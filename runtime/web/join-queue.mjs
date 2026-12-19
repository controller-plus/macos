// Shared by the studio and core. A reserved, disconnected seat is not a waiting phone.
export const waitingPhones = rows => rows.filter(p => p.approved === false && p.connected);

export function createJoinQueue() {
  const waiting = new Map(), folded = new Set();
  let selected = null;
  return {
    update(rows) {
      const live = new Map(waitingPhones(rows).map(p => [p.id, p]));
      for (const id of waiting.keys()) if (!live.has(id)) { waiting.delete(id); folded.delete(id); }
      for (const [id, p] of live) waiting.set(id, p);
      if (!waiting.has(selected) || folded.has(selected)) selected = null;
      selected ??= [...waiting.keys()].find(id => !folded.has(id)) ?? null;
    },
    later() {
      if (selected) folded.add(selected);
      selected = [...waiting.keys()].find(id => !folded.has(id)) ?? null;
    },
    open(id) { if (waiting.has(id)) { folded.delete(id); selected = id; } },
    current() {
      const rows = [...waiting.values()];
      return { phone: waiting.get(selected) || null, waiting: rows, position: rows.findIndex(p => p.id === selected) + 1, total: rows.length };
    },
  };
}

// Attention is an edge, not a repeated status notification. The other line lets shells keep
// the title current and stop attention if all requests resolve before the owner opens the app.
export function createJoinAttention(write) {
  let previous = new Set(), last = '';
  return rows => {
    const phones = waitingPhones(rows).map(({ id, name }) => ({ id, name }));
    const key = JSON.stringify(phones);
    if (key !== last) { write(JSON.stringify({ type: 'join-requests', phones }) + '\n'); last = key; }
    for (const p of phones) if (!previous.has(p.id))
      write(JSON.stringify({ type: 'attention', reason: 'join', playerId: p.id }) + '\n');
    previous = new Set(phones.map(p => p.id));
  };
}
