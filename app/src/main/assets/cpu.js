/* Smaller stable-fluids grid for devices without a usable GPU renderer. */
(function () {
  'use strict';

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const heatStops = [
    [.035, .035, .092], [.22, .15, .64], [.76, .09, .39], [.98, .46, .12], [.99, .88, .55]
  ];

  window.createCpuLiquid = function (canvas) {
    const ctx = canvas.getContext('2d', { alpha: false });
    let width, height, short, image;
    const fields = {};
    const names = ['u', 'v', 'r', 'g', 'b', 'nextU', 'nextV', 'nextR', 'nextG', 'nextB', 'p', 'div'];

    function resize(viewWidth, viewHeight) {
      short = Math.min(54, 140 * Math.min(viewWidth, viewHeight) / Math.max(viewWidth, viewHeight));
      width = Math.max(4, Math.round(short * viewWidth / Math.min(viewWidth, viewHeight)));
      height = Math.max(4, Math.round(short * viewHeight / Math.min(viewWidth, viewHeight)));
      canvas.width = width;
      canvas.height = height;
      image = ctx.createImageData(width, height);
      for (const name of names) fields[name] = new Float32Array(width * height);
    }

    function sample(field, x, y) {
      x = clamp(x, 0, width - 1.001);
      y = clamp(y, 0, height - 1.001);
      const i = x | 0;
      const j = y | 0;
      const base = j * width + i;
      const dx = x - i;
      const dy = y - j;
      const top = field[base] + (field[base + 1] - field[base]) * dx;
      const bottom = field[base + width] + (field[base + width + 1] - field[base + width]) * dx;
      return top + (bottom - top) * dy;
    }

    function stamp(item) {
      const { u, v, r, g, b } = fields;
      const x = item.x * (width - 1);
      const y = item.y * (height - 1);
      const radiusSquared = short * short * .00105;
      const reach = Math.max(2, Math.ceil(Math.sqrt(radiusSquared) * 3));
      const [red, green, blue] = item.color;
      for (let j = Math.max(0, Math.floor(y - reach)); j < Math.min(height, y + reach); j++) {
        for (let i = Math.max(0, Math.floor(x - reach)); i < Math.min(width, x + reach); i++) {
          const dx = i - x;
          const dy = j - y;
          const weight = Math.exp(-(dx * dx + dy * dy) / radiusSquared);
          const at = j * width + i;
          u[at] = clamp(u[at] + weight * (item.vx + dx * item.spread / short), -1.7, 1.7);
          v[at] = clamp(v[at] + weight * (item.vy + dy * item.spread / short), -1.7, 1.7);
          r[at] = Math.min(3.5, r[at] + weight * red * item.amount);
          g[at] = Math.min(3.5, g[at] + weight * green * item.amount);
          b[at] = Math.min(3.5, b[at] + weight * blue * item.amount);
        }
      }
    }

    function swap(name, next) {
      const old = fields[name];
      fields[name] = fields[next];
      fields[next] = old;
    }

    function step(dt, stamps, decay) {
      for (const item of stamps) stamp(item);
      const { u, v, r, g, b, nextU, nextV, nextR, nextG, nextB, p, div } = fields;
      const momentum = Math.pow(.974, dt * 60);
      const distance = dt * short;
      for (let y = 0, at = 0; y < height; y++) {
        for (let x = 0; x < width; x++, at++) {
          const sx = x - u[at] * distance;
          const sy = y - v[at] * distance;
          nextU[at] = x === 0 || x === width - 1 ? 0 : sample(u, sx, sy) * momentum;
          nextV[at] = y === 0 || y === height - 1 ? 0 : sample(v, sx, sy) * momentum;
        }
      }

      p.fill(0);
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1, at = y * width + 1; x < width - 1; x++, at++) {
          div[at] = -.5 * (nextU[at + 1] - nextU[at - 1] + nextV[at + width] - nextV[at - width]);
        }
      }
      for (let iteration = 0; iteration < 7; iteration++) {
        for (let y = 1; y < height - 1; y++) {
          for (let x = 1, at = y * width + 1; x < width - 1; x++, at++) {
            p[at] = (div[at] + p[at + 1] + p[at - 1] + p[at + width] + p[at - width]) * .25;
          }
        }
      }
      for (let y = 0, at = 0; y < height; y++) {
        for (let x = 0; x < width; x++, at++) {
          if (x > 0 && x < width - 1) nextU[at] -= .5 * (p[at + 1] - p[at - 1]);
          if (y > 0 && y < height - 1) nextV[at] -= .5 * (p[at + width] - p[at - width]);
          const sx = x - nextU[at] * distance;
          const sy = y - nextV[at] * distance;
          nextR[at] = sample(r, sx, sy) * decay;
          nextG[at] = sample(g, sx, sy) * decay;
          nextB[at] = sample(b, sx, sy) * decay;
        }
      }
      swap('u', 'nextU');
      swap('v', 'nextV');
      swap('r', 'nextR');
      swap('g', 'nextG');
      swap('b', 'nextB');
    }

    function render({ style, intensity }) {
      const { r, g, b } = fields;
      const pixels = image.data;
      for (let at = 0, pixel = 0; at < r.length; at++, pixel += 4) {
        const density = (r[at] + g[at] + b[at]) / 3;
        let red, green, blue;
        if (style === 1) {
          red = .953 * Math.exp(-Math.max(0, density * 2.3 - r[at]) * intensity * 2.9);
          green = .929 * Math.exp(-Math.max(0, density * 2.3 - g[at]) * intensity * 2.9);
          blue = .878 * Math.exp(-Math.max(0, density * 2.3 - b[at]) * intensity * 2.9);
        } else if (style === 2) {
          const left = Math.max(0, at - 1);
          const right = Math.min(r.length - 1, at + 1);
          const top = Math.max(0, at - width);
          const bottom = Math.min(r.length - 1, at + width);
          const dx = (r[right] + g[right] + b[right] - r[left] - g[left] - b[left]) * 1.4;
          const dy = (r[bottom] + g[bottom] + b[bottom] - r[top] - g[top] - b[top]) * 1.4;
          const length = Math.hypot(dx, dy, 1);
          const angle = (dx * -.65 + dy * .35) / length + density * .2;
          const coverage = 1 - Math.exp(-density * intensity * 4);
          const sheen = .34 * Math.pow(clamp((.4 * dx + .6 * dy + 1) / (1.23 * length), 0, 1), 14);
          red = .047 + coverage * (.313 + sheen + .24 * Math.cos(6.283 * angle));
          green = .052 + coverage * (.308 + sheen + .24 * Math.cos(6.283 * (angle + .22)));
          blue = .080 + coverage * (.280 + sheen + .24 * Math.cos(6.283 * (angle + .44)));
        } else if (style === 3) {
          const h = (1 - Math.exp(-density * intensity * 2.3)) * 4;
          const segment = Math.min(3, Math.floor(h));
          const from = heatStops[segment];
          const to = heatStops[segment + 1];
          const f = h - segment;
          const smooth = f * f * (3 - 2 * f);
          red = from[0] + (to[0] - from[0]) * smooth;
          green = from[1] + (to[1] - from[1]) * smooth;
          blue = from[2] + (to[2] - from[2]) * smooth;
        } else {
          red = .039 + (1 - Math.exp(-r[at] * intensity)) * .87;
          green = .047 + (1 - Math.exp(-g[at] * intensity)) * .87;
          blue = .082 + (1 - Math.exp(-b[at] * intensity)) * .87;
        }
        pixels[pixel] = red * 255;
        pixels[pixel + 1] = green * 255;
        pixels[pixel + 2] = blue * 255;
        pixels[pixel + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
    }

    return { resize, step, render };
  };
})();
