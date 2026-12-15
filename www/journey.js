// The journey stations, wired together. This file owns nothing itself: it works out where the stations stand,
// loads the four small modules in dependency order, and hands each of them one shared context so they can reach
// one another's handles. brain.js calls init(deps) once the city is built; nothing here imports brain.js, so
// there is no circular import. Any failure lands in the D debug overlay instead of being swallowed.
//
//   entrance.js - laser (tokenizer) and ring (embedding), just before layer 1, plus shared geometry constants
//   balls.js    - the ball pool and the embedding dot burst
//   stream.js   - token balls from the tokenizer into layer 1, and the tour anchors
//   flow.js     - output wall
//   wordjourney.js - words falling in, and the two ways of each new token: out as text, back in as a ball (wordsprites.js draws them)
//
// Unified visual language: a token is a glowing white ball. The mast cuts your text into tokens, the ring turns
// each one into 2,048 numbers (the dot burst) and the ball gold, light carries them through all 40 layers, and
// outside the model a token is a word: cyan coming in (your message), magenta going out (the reply). Cost limits: fixed pools, no lights, no post-processing.

import * as journeyEntrance from './entrance.js';
import * as journeyBalls from './balls.js';
import * as journeyStream from './stream.js';
import * as journeyFlow from './flow.js';
import * as journeyWords from './wordjourney.js';

// Optional: walkthrough.js may not be installed yet. Wrap in try/catch so a missing or broken file never stops
// the rest of journey.js from loading. If it fails, W shows "walkthrough not installed".
let journeyWalkthrough = null;
try {
  journeyWalkthrough = await import('./walkthrough.js');
} catch (e) {
  console.warn('[MARS] walkthrough.js not loaded:', e.message);
}

export function init(deps) {
  const layout = journeyEntrance.makeLayout(deps);

  // One shared context for every module. Each handle is added as its module comes up, so a module can only
  // use the ones built before it - which is also the order they are listed above.
  const ctx = { ...deps, layout };
  ctx.entrance = journeyEntrance.init(ctx);
  ctx.balls = journeyBalls.init(ctx);
  ctx.flow = journeyFlow.init(ctx);
  ctx.stream = journeyStream.init(ctx);
  ctx.words = journeyWords.init(ctx);

  // The W-key walkthrough. It is built last because it reaches into balls (bursts, trails) and words (the
  // two flight paths), and it needs the caption hooks brain.js exposes through deps so its captions replace the auto ones.
  // While the tour runs, step() below returns early: the live view is paused and the tour owns the frame.
  ctx.showCaption = (title, detail) => { if (deps.showCaption) deps.showCaption(title, detail); };
  ctx.hideCaption = () => { if (deps.hideCaption) deps.hideCaption(); };
  ctx.lightBuilding = (layerIx, v) => { if (deps.lightBuilding) deps.lightBuilding(layerIx, v); };
  ctx.pulseSweep = (v) => { if (deps.pulseSweep) deps.pulseSweep(v); };
  
  // Walkthrough is optional: only init it if the module loaded successfully.
  if (journeyWalkthrough && journeyWalkthrough.init) {
    ctx.walkthrough = journeyWalkthrough.init(ctx);
  } else {
    ctx.walkthrough = null;   // W key will show "walkthrough not installed" in brain.js
  }

  // Per-frame update, called by brain.js at the capped 30 fps.
  function step(dt, now) {
    // The walkthrough owns the frame while it runs: no live motion, no auto captions, just the tour.
    if (ctx.walkthrough && ctx.walkthrough.isActive()) {
      ctx.walkthrough.step(dt, now);
      ctx.words.finish(dt);          // whatever was in the air when W was pressed
      ctx.stream.stepReading(dt);
      return;
    }

    const reading = deps.live.busy && deps.live.prompt;

    ctx.entrance.step(dt, reading ? 1 : 0);
    ctx.words.step(dt);            // words in, return balls, words out
    ctx.stream.stepReading(dt);    // token balls, tokenizer -> layer 1
    ctx.balls.stepBursts(dt);
    ctx.flow.stepWall(dt, now);
  }

  // What is in flight, for the D overlay.
  function ballCounts() { return { entrance: ctx.stream.entranceCount(), ...ctx.words.counts() }; }

  // The whole journey object, so brain.js can reach flow.js (T key), the ball counters and the walkthrough (W key).
  return { step, balls: ctx.balls, words: ctx.words, ballCounts, road: ctx.stream.road,
           walkthrough: ctx.walkthrough };
}
