(function () {
  'use strict';

  const colors = [
    ['126,201,234', '159,137,231'],
    ['186,158,243', '116,186,225'],
    ['240,164,189', '186,150,235'],
    ['236,207,148', '232,154,186'],
    ['130,220,196', '124,174,233']
  ];
  const appearTime = .23;
  const burstTime = .38;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const tint = (color, opacity) => 'rgba(' + color + ',' + opacity + ')';

  function sprite([rim, shade]) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 192;
    const ctx = canvas.getContext('2d');
    ctx.translate(96, 96);
    ctx.beginPath();
    ctx.arc(0, 0, 78, 0, Math.PI * 2);

    const sheen = ctx.createRadialGradient(-24, -31, 4, 0, 0, 80);
    sheen.addColorStop(0, tint(rim, .46));
    sheen.addColorStop(.30, tint(rim, .16));
    sheen.addColorStop(.62, tint(shade, .12));
    sheen.addColorStop(.90, tint(shade, .27));
    sheen.addColorStop(1, tint(rim, .64));
    ctx.fillStyle = sheen;
    ctx.fill();
    const edge = ctx.createLinearGradient(-62, -67, 62, 71);
    edge.addColorStop(0, tint(rim, .92));
    edge.addColorStop(.48, tint(shade, .36));
    edge.addColorStop(1, tint(rim, .66));
    ctx.strokeStyle = edge;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.ellipse(-3, 1, 67, 68, -.27, 3.49, 4.51);
    ctx.strokeStyle = 'rgba(234,248,255,.67)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(3, -1, 67, .63, 1.47);
    ctx.strokeStyle = tint(rim, .48);
    ctx.lineWidth = 2.5;
    ctx.stroke();
    return canvas;
  }

  window.createBubbles = function (canvas) {
    const ctx = canvas.getContext('2d', { alpha: false });
    const sprites = colors.map(sprite);
    let background, width, height, unit;
    let bubble = null, burst = null, previousPosition = null;
    let sincePop = Infinity;
    let nextColor = 0;

    function render(intensity) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);
      if (bubble) {
        const progress = bubble.age / appearTime;
        const ease = 1 - (1 - progress) ** 2;
        const size = bubble.radius * 192 / 78 * (.90 + ease * .10);
        ctx.globalAlpha = clamp(intensity * (.66 + ease * .28), 0, 1);
        ctx.drawImage(sprites[bubble.color], bubble.x - size / 2, bubble.y - size / 2, size, size);
      }

      if (burst) {
        const t = burst.age / burstTime;
        const spread = burst.radius * (.82 + t * .73);
        ctx.globalAlpha = Math.min(intensity, 1) * (1 - t) * .69;
        ctx.strokeStyle = tint(colors[burst.color][0], .78);
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(burst.x, burst.y, spread, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = tint(colors[burst.color][0], .9);
        for (let i = 0; i < 6; i++) {
          const angle = i * Math.PI / 3 + burst.angle;
          ctx.beginPath();
          ctx.arc(burst.x + Math.cos(angle) * spread * 1.17,
            burst.y + Math.sin(angle) * spread * 1.17, 2.2 - t, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }

    function resize(w, h) {
      width = w;
      height = h;
      unit = Math.min(w, h);
      const scale = Math.min(window.devicePixelRatio || 1, 1.5, 1440 / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
      background = ctx.createRadialGradient(w * .46, h * .42, 0, w * .46, h * .42, Math.hypot(w, h) * .61);
      background.addColorStop(0, '#152434');
      background.addColorStop(.66, '#101b29');
      background.addColorStop(1, '#0b131e');
      bubble = null;
      burst = null;
      sincePop = Infinity;
      render(1);
    }

    function spawn() {
      const radius = Math.min(unit * .18, clamp(unit * (.083 + Math.random() * .021), 27, 66));
      const margin = Math.min(unit * .32, radius + Math.max(unit * .035, 12));
      let x, y;
      for (let attempt = 0; attempt < 8; attempt++) {
        x = margin + Math.random() * (width - margin * 2);
        y = margin + Math.random() * (height - margin * 2);
        if (!previousPosition || Math.hypot(x - previousPosition.x * width,
          y - previousPosition.y * height) >= unit * .27) break;
      }
      previousPosition = { x: x / width, y: y / height };
      bubble = { x, y, radius, age: 0, color: nextColor++ % colors.length };
    }

    function pop() {
      burst = { ...bubble, angle: Math.random() * Math.PI * 2, age: 0 };
      bubble = null;
      sincePop = 0;
      return burst.color;
    }

    function hit(x, y) {
      return (x - bubble.x) ** 2 + (y - bubble.y) ** 2 <= (bubble.radius + 5) ** 2;
    }

    function tap(x, y) {
      return bubble && hit(x * width, y * height) ? pop() : null;
    }

    function swipe(fromX, fromY, x, y) {
      if (!bubble) return null;
      fromX *= width;
      fromY *= height;
      const dx = x * width - fromX;
      const dy = y * height - fromY;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared < 9) return null;

      const t = clamp(((bubble.x - fromX) * dx + (bubble.y - fromY) * dy) / distanceSquared, 0, 1);
      return hit(fromX + t * dx, fromY + t * dy) ? pop() : null;
    }

    function frame(dt, settings, redraw) {
      if (bubble) {
        if (bubble.age >= appearTime) {
          if (redraw) render(settings.intensity);
          return false;
        }
        bubble.age = Math.min(appearTime, bubble.age + dt);
        render(settings.intensity);
        return bubble.age < appearTime;
      }

      sincePop += dt;
      const hadBurst = Boolean(burst);
      if (burst) {
        burst.age += dt;
        if (burst.age >= burstTime) burst = null;
      }
      if (sincePop >= settings.bubbleDelay) spawn();
      if (bubble || hadBurst) render(settings.intensity);
      return true;
    }

    return { resize, frame, tap, swipe };
  };
})();
