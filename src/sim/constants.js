// Shared simulation constants. Units: metres, seconds, radians, ticks (1 tick = 1/60 s).

export const TICK_RATE = 60;
export const DT = 1 / 60;
export const KART_COUNT = 8;
export const BOT_COUNT = 7;
export const LAPS = 3;
/** Race-length option `laps` (deterministic, carried in the replay header): allowed range and
 *  the one-lap KartCoin quick race. A missing / invalid value means the track default (3). */
export const MIN_LAPS = 1;
export const MAX_LAPS = 9;
export const QUICK_LAPS = 1;
export const COUNTDOWN_TICKS = 3 * TICK_RATE; // "3, 2, 1, GO" then racing
/** After the player finishes, the race ends when all karts finish or this many ticks pass. */
export const FINISH_GRACE_TICKS = 12 * TICK_RATE;
/** Hard cap on race length (safety for replay verification). */
export const MAX_RACE_TICKS = 6 * 60 * TICK_RATE;

export const ITEM_TYPES = /** @type {const} */ (['rocket', 'oil', 'turbo', 'shield', 'bomb', 'ball']);
/** Wire / hash codes of the held item (append only). */
export const ITEM_CODE = Object.freeze({ rocket: 1, oil: 2, turbo: 3, shield: 4, bomb: 5, ball: 6 });

/** Item box respawn delay after pickup. */
export const BOX_RESPAWN_TICKS = Math.round(4.5 * TICK_RATE); // items.js BOX_RESPAWN is authoritative
export const BOX_RADIUS = 1.6;
export const KART_RADIUS = 1.0; // collision circle radius (kart ~1.9 m long, ~1.3 m wide)

/** Effect durations (ticks). Item builders may tune. */
export const SHIELD_TICKS = 6 * TICK_RATE;
export const TURBO_TICKS = Math.round(1.6 * TICK_RATE);
export const SPIN_TICKS = Math.round(1.2 * TICK_RATE);
export const HIT_SPIN_TICKS = Math.round(1.6 * TICK_RATE);
export const ITEM_COOLDOWN_TICKS = Math.round(0.5 * TICK_RATE);

/** Event types emitted in state.events (consumed by audio/fx/ui, never read back by sim). */
export const EVENT_TYPES = /** @type {const} */ ([
  'countdown', // {n: 3|2|1|0}  0 = GO
  'item_pickup', // {kartId, item}
  'rocket_fire', // {kartId, targetId}
  'oil_drop', // {kartId, x, z}
  'bomb_drop', // {kartId, x, z}
  'turbo', // {kartId}  ("to the moon")
  'shield_on', // {kartId}
  'hit', // {kartId, by, cause:'rocket'|'bomb'}
  'oil_spin', // {kartId}
  'bomb_explode', // {x, z, owner}
  'boost', // {kartId}
  'shield_block', // {kartId, cause}
  'lap', // {kartId, lap}
  'finish', // {kartId, rank, tick}
  'collide', // {a, b, impulse}  kart-kart, or {a, b:-1, impulse} kart-wall
  'surface', // {kartId, surface} when a kart's surface type changes (tyre/grass sfx)
  // ---- round 3 (ROUND3.md) ----
  'reset_start', // {kartId, reason, auto, fromX, fromY, fromZ, x, y, z}  kart lifted + teleported above the road
  'reset_lift', // {kartId, reason, auto, x, y, z}  same tick as reset_start: the OLD place (hook / balloon pop)
  'reset_drop', // {kartId, x, y, z}  same tick: the NEW place, y = road + 4 m (parachute opens)
  'reset_land', // {kartId, x, z}  touchdown
  'skill_ready', // {kartId}
  'skill_use', // {kartId, skill, hero, archetype, variant, targetId}
  'skill_hit', // {kartId (victim), by, skill}   plus the usual hit {cause:'skill'|'trap'}
  'skill_end', // {kartId, skill}
  'skill_land', // {kartId, x, z}   bounce touchdown
  'skill_steal', // {kartId, from, item}
  'item_pop', // {item, x, z}   world item removed by a push skill / bomb blast
  'trap_drop', // {kartId, x, z, skin, item}
  'hop', // {kartId}
  'drift_end', // {kartId, ticks}
  'ball_throw', // {kartId, backward, item}
  'ball_bounce', // {item, x, z}
  'ball_hit', // {kartId (victim), by, item, x, z}   plus hit {cause:'ball'} when it lands
  'brake_skid', // {kartId, speed}  hard pedal braking at speed (edge + every 20 ticks while held)
  'reverse', // {kartId, on}
]);
