import {create, step} from './games/bumper-circuit/racer.mjs';
import {PALETTE} from './games/bumper-circuit/common.mjs';

// Only approved bridge seats enter this adapter. The race never reads an OS device,
// opens a connection, or changes the phone's saved mode/profile.
export function createPlayNow(seed = Date.now()) {
  const game = create([], seed);
  const seatsById = new Map();
  game.public.studioControls = true;
  game.public.countdown = 1;
  function add(player, index) {
    const fresh = create([player], seed).public;
    const car = fresh.cars[0];
    car.x -= index % 2 * 38;
    car.y += Math.floor(index / 2) * 33;
    car.lapStart = game.public.time;
    game.public.players.push(fresh.players[0]);
    game.public.cars.push(car);
    return car;
  }
  function remove(id) {
    game.public.players = game.public.players.filter(p => p.id !== id);
    game.public.cars = game.public.cars.filter(p => p.id !== id);
    delete game.secret.held?.[id];
    seatsById.delete(id);
  }
  function sync(seats) {
    const allowed = seats.filter(p => p.approved && !p.kicked).slice(0, 8);
    for (const [id, seat] of seatsById) if (!allowed.includes(seat)) remove(id);
    for (const seat of allowed) {
      if (!seatsById.has(seat.id)) {
        add({id: seat.id, name: seat.name, color: PALETTE[seat.slot % 8]}, seat.slot);
        seatsById.set(seat.id, seat);
      }
    }
    // Two CPU opponents make the first solo race a race. Humans replace CPUs.
    const bots = Math.max(0, 3 - allowed.length);
    for (const p of [...game.public.cars]) if (p.bot && Number(p.id.slice(3)) >= bots) remove(p.id);
    for (let i = 0; i < bots; i++) if (!game.public.cars.some(p => p.id === 'cpu' + i))
      add({id: 'cpu' + i, name: ['Comet CPU', 'Bolt CPU'][i], bot: true, color: PALETTE[6 + i]}, allowed.length + i);
    for (const car of game.public.cars) {
      if (car.bot) continue;
      const seat = seatsById.get(car.id);
      car.name = seat.name;
      car.connected = !!seat.ws && !seat.neutral;
      car.connection = {state: car.connected ? 'connected' : 'reconnecting', pingMs: seat.pingMs ?? null};
    }
  }
  return {
    game,
    sync,
    tick(seats, dt) {
      sync(seats);
      const inputs = {};
      for (const [id, seat] of seatsById) {
        const raw = seat.input;
        // Automatic gas, fixed physical Boost button, and no profile remapping.
        // The D-pad remains an alternative to the left stick.
        inputs[id] = {axes: raw.axes, buttons: Array.from({length: 16}, (_, i) =>
          i === 7 ? 1 : i === 0 || i >= 12 ? raw.buttons[i] : 0)};
      }
      step(game, inputs, Math.min(.05, Math.max(0, dt)));
      return game.public;
    },
    feedback() { return game.secret.feedback?.splice(0) || []; },
    view() {
      return {kind: 'gamepad', title: 'Bumper Circuit', desktop: true, labels: 'standard', feedback: ['rumble', 'sound'],
        modes: ['gamepad'], completeControls: true,
        faceLabels: {'face.south': 'A', 'face.east': 'B', 'face.west': 'X', 'face.north': 'Y'},
        captions: {'stick.left': 'Steer', 'face.south': 'Boost'},
        hint: 'Steer with the left stick. A boosts. Your car speeds up by itself.',
        instruments: {lcd: ['BUMPER CIRCUIT', 'LEFT STICK TO STEER', 'A TO BOOST']}};
    },
  };
}

export function isFirstPress(input) {
  return input.buttons.some(n => n > .5) || input.axes.some(n => Math.abs(n) > .18);
}
