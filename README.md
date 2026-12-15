# MARS Brain

![MARS Brain demo](docs/images/demo.gif)

A real-time 3D visualization of the Qwen4-35B-A3B language model running locally. The model is rendered as a city: 40 layer districts in a serpentine grid, a CN-tower-style entrance (tokenizer mast + embedding ring), glowing balls for the tokens, and light that runs through all 40 layers.

**The city is a visual story, not a readout of real neuron activations.** It is driven by live server stats: llama-server's `/slots` and `/metrics`, and `nvidia-smi`.

## What you see

- **The city**: 40 districts, one per transformer layer. Every token shown lights all 40, in order: the district brightens, 8 random expert towers and the pink shared expert flash, and so does the attention building. Which experts light up is for show; the real choice is not captured.
- **The entrance**: a tall mast (tokenizer) with a concentric ring (embedding) at 2/3 height. Your message is read in parallel: its tokens wait above the ring, drop through it together, turn from white (a token) to gold (the token as 2,048 numbers), and enter layer 1 side by side.
- **The output wall**: 240 bars after layer 40, standing for slices of the vocabulary. One flashes gold now and then while the model writes. The bars are chosen at random, for effect.
- **Words and balls**: cyan words (your message) fall from the sky onto the chat panel. Writing goes one token at a time: the chosen token flashes at the output wall and splits in two. One copy becomes magenta text (Qwen4's reply), flies to the chat panel and rises into space. The other stays a white ball, arcs back to the embedding ring, turns gold and drops into layer 1. A token may be a whole word or a piece of one. The words are made up, never real chat text, and one token shown stands for many.

## Screenshots

![City view](docs/images/city.png)
*The full city: 40 layer districts in serpentine order, with the entrance tower on the left.*

![Ball motion](docs/images/ball.png)
*Writing: the chosen token goes two ways, as magenta text to the chat panel and as a white ball back to the embedding ring.*

![Entrance](docs/images/entrance.png)
*The CN-tower-style entrance: tokenizer mast, embedding ring, and chat panel.*

## Run it

1. Start llama-server with Qwen4-35B-A3B on port 8090:
   ```bash
   llama-server -m Qwen4-35B-A3B-Q4_K_M.gguf --port 8090 --metrics
   ```
   llama-server needs `--metrics` to serve the `/metrics` stats.

2. Start the bridge (serves the view + polls llama-server):
   ```bash
   python3 bridge.py
   ```
   It prints: `MARS Brain: http://127.0.0.1:7880/?token=<random>`

3. Open that URL in a browser, or run the kiosk script for a fullscreen display:
   ```bash
   ./mars-brain-kiosk.sh
   ```

## Keys

- **W** — guided walkthrough (10 steps, just under 2 minutes), with large captions and arrows: words arrive from space, tokenizer, embedding, three layers picked at random each time, output wall, the token's two ways, and the next pass
- **T** — demo the word journey: cyan words in, white token ball back to the ring, magenta token text out
- **D** — debug overlay (fps, errors, ball counts)
- **[ ]** — smaller / bigger balls
- **Esc** (hold 2 s) — exit kiosk

## Layout

```
www/           the visualization (Three.js, no build step)
  brain.js       main app: city, pulse sweep, key handlers
  journey.js     wires entrance/balls/stream/flow together
  entrance.js    CN-tower entrance geometry + shared constants
  balls.js       ball sprite pool, bursts, trails
  stream.js      token balls: down the mast, through the ring, into layer 1
  flow.js        output wall
  wordjourney.js falling words, return ball, rising words
  wordsprites.js the made-up words, drawn as glowing text
  framing.js     camera distance that keeps the journey in view
  road.js        40 district waypoints, timing
  walkthrough.js W-key scripted tour
  tourcaption.js the tour's large captions and arrows
bridge.py      local proxy: serves www/ + /state, polls llama-server
structure.py   extracts model architecture from GGUF → brain.json
mars-brain-kiosk.sh  start/stop/status for fullscreen kiosk
docs/          screenshots
```

## Privacy

The bridge binds to **127.0.0.1 only**. It never stores or transmits prompt or completion text — numbers only (token counts, GPU stats). If llama-server's `/slots` endpoint ever carries text fields, the bridge stops reading it entirely.

## How it was built

MARS Brain started in Claude Code. Most of it was then built by Qwen4-35B-A3B, running locally on a home server with an RTX 3090 and an RTX 3060, through the Cline and Kilo Code agents in VS Code. Claude Code helped again with setup, debugging and the public release.

## License

MIT — see [LICENSE](LICENSE).
