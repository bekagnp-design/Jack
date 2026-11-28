// Bot driver. Owned by the AI builder.
//
// TODO(ai): smart deterministic bots: racing line (use track.curv to brake/lift before
// corners: throttle < 1), overtaking (avoid karts ahead), item usage (fire rocket when a
// target is ahead in range, drop oil/bomb when someone is close behind, turbo on straights,
// shield when a rocket is incoming), rubber-banding kept subtle and deterministic,
// per-bot personality from kart.botSkill. Use ONLY state + kart (never render data) and
// state.rng (or a fork) for any randomness. Must return the same input for the same state.
//
// The placeholder below follows the centerline with a speed-dependent look-ahead.

import { angleDiff, atan2, clamp } from './math.js';
import { sampleAt } from './track.js';

/**
 * Compute a bot's input for this tick.
 * @param {import('./race.js').RaceState} state
 * @param {import('./kart.js').Kart} kart
 * @returns {import('./race.js').Input}
 */
export function botInput(state, kart) {
  const track = state.track;
  const look = 6 + Math.abs(kart.speed) * 0.55;
  const c = sampleAt(track, kart.s + look);
  // small per-bot lateral preference so they do not stack on one line
  const lane = ((kart.id % 3) - 1) * 0.25 * c.w;
  const tx = c.x + c.nx * lane;
  const tz = c.z + c.nz * lane;
  const want = atan2(tz - kart.z, tx - kart.x);
  const err = angleDiff(kart.heading, want);
  const steer = clamp(err * 2.2, -1, 1);
  const useItem = kart.item != null && kart.itemCooldown === 0 && (state.tick + kart.id * 17) % 240 === 0;
  return { left: steer < -0.15, right: steer > 0.15, steer, throttle: 0.88 + 0.12 * kart.botSkill, useItem };
}
