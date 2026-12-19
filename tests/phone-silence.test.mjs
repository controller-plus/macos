// A phone is dropped after five seconds of silence while this computer runs, not for the time this
// computer itself was held up (asleep, suspended or starved of CPU): the replies phones sent then
// are still waiting to be read. Before, the first check after such a stall dropped every phone,
// which is how the GitHub runners lost the studio test's phones.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {setup, pause} from './support/desktop-review-fixture.mjs';

// Its own wait: each desktop's fixture waits a different time.
async function waitFor(fn, label, ms) { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw Error('Timed out: ' + label); await pause(20); } }

test('a computer that was held up keeps its phones; a silent phone goes five seconds later', {timeout:40000}, async t => {
  const c = await setup(t, {ask:false});
  const answers = await c.phone({name:'Answers'}), silent = await c.phone({name:'Silent'});
  const here = p => !!c.app.seats.get(p.id)?.ws;
  // The silent phone stops answering this computer's pings.
  silent.ws.removeAllListeners('message');
  // This computer is held up for six seconds: nothing in this process runs, as on a starved runner.
  const end = Date.now() + 6000;
  while (Date.now() < end);
  await pause(700);
  assert.equal(here(answers), true, 'the phone that answers is still here');
  assert.equal(here(silent), true, 'the silent phone gets five seconds too');
  // Five seconds of this computer running without a word from it, and the silent phone goes.
  const resumed = Date.now();
  await waitFor(() => !here(silent), 'the silent phone is dropped', 9000);
  assert(Date.now() - resumed >= 3500, 'not before its five seconds');
  assert.equal(here(answers), true, 'the phone that answers stays');
});
