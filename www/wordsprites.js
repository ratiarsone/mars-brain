// Glowing words: what language looks like before the tokenizer and after the output wall.
// Cyan = coming in (your message), magenta = going out (Qwen4's reply).
// The words are made up (a fixed list below). Real chat text never reaches this page.
// Each word is drawn once into a canvas texture; a fixed pool of sprites shares those textures.

import * as THREE from 'three';

export const FAKE_WORDS = ['the', 'fed', 'cat', 'sun', 'and', 'blue', 'rain', 'went', 'home', 'small'];
// The reply comes out token by token, and a token is often only a piece of a word. Also made up.
export const FAKE_PIECES = ['gar', 'den', 'the', 'sun', 'ny', 'cat', 's', 'play', 'ing', 'and', 'un', 'der'];
export const WORD_IN = '#2FE6FF';       // cyan: your message
export const WORD_OUT = '#FF3DF2';      // magenta: Qwen4's reply
export const WORD_HEIGHT = 32;          // sprite height in city units; the letters fill about half, as tall as the tower

const W = 512, H = 256;

function makeWordTexture(text) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  const draw = () => {
    g.clearRect(0, 0, W, H);
    g.font = '400 136px "MB Sans", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#ffffff';
    g.shadowColor = 'rgba(255,255,255,0.9)';       // drawn white; each sprite tints it cyan or magenta
    g.shadowBlur = 40; g.fillText(text, W / 2, H / 2);     // the glow
    g.shadowBlur = 10; g.fillText(text, W / 2, H / 2);      // a crisp pass on top
    tex.needsUpdate = true;
  };
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);   // again once the font is in
  return tex;
}

// Each word is drawn once, whoever asks for it.
const drawn = new Map();
function textureOf(text) {
  if (!drawn.has(text)) drawn.set(text, makeWordTexture(text));
  return drawn.get(text);
}

// A pool of `size` word sprites. setWord() gives a sprite its colour and
// its text (the next fake word, or piece of one for the reply, if none is named); the caller moves and fades it.
export function makeWordPool(scene, size) {
  const lists = { [WORD_IN]: FAKE_WORDS.map(textureOf), [WORD_OUT]: FAKE_PIECES.map(textureOf) };
  const next = { [WORD_IN]: 0, [WORD_OUT]: 0 };
  const pool = Array.from({ length: size }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: lists[WORD_IN][0], transparent: true, depthWrite: false, depthTest: false, fog: false, opacity: 0,
    }));
    sprite.renderOrder = 20;            // drawn after the city and the balls
    sprite.visible = false;
    scene.add(sprite);
    return sprite;
  });
  function setWord(sprite, color, text) {
    sprite.material.map = text ? textureOf(text) : lists[color][next[color]++ % lists[color].length];
    sprite.material.color.set(color);
  }
  function setScale(sprite, k) { sprite.scale.set(WORD_HEIGHT * (W / H) * k, WORD_HEIGHT * k, 1); }
  return { pool, setWord, setScale };
}
