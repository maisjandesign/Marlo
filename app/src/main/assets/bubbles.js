(function () {
  'use strict';

  const colors = [
    ['126,201,234', '159,137,231'],
    ['186,158,243', '116,186,225'],
    ['240,164,189', '186,150,235'],
    ['236,207,148', '232,154,186'],
    ['130,220,196', '124,174,233']
  ];
  const maxBubbles = 18;
  const maxBursts = 24;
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
    const bubbles = [];
    const bursts = [];
    let background, width, height, unit;
    let nextColor = 0;

    function render(intensity) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);
      for (const bubble of bubbles) {
        const size = bubble.radius * 192 / 78;
        const fade = Math.min(1, (bubble.life - bubble.age) / 1.4);
        ctx.globalAlpha = clamp(intensity * .94 * fade, 0, 1);
        ctx.drawImage(sprites[bubble.color], bubble.x - size / 2, bubble.y - size / 2, size, size);
      }

      for (const burst of bursts) {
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
      bubbles.length = 0;
      bursts.length = 0;
      render(1);
    }

    function spawn(x, y) {
      const color = nextColor++ % colors.length;
      const radius = Math.min(unit * .22, clamp(unit * (.058 + Math.random() * .025), 22, 56));
      const phase = Math.random() * Math.PI * 2;
      bubbles.push({
        color, radius, phase,
        x: clamp(x, radius, width - radius),
        y: clamp(y, radius, height - radius),
        age: 0,
        lift: unit * (.045 + Math.random() * .014),
        life: 12 + Math.random() * 3,
      });
    }

    function pop(index) {
      const [bubble] = bubbles.splice(index, 1);
      if (bursts.length === maxBursts) bursts.shift();
      bursts.push({ x: bubble.x, y: bubble.y, radius: bubble.radius,
        color: bubble.color, angle: bubble.phase, age: 0 });
      return bubble.color;
    }

    function hit(x, y, bubble) {
      return (x - bubble.x) ** 2 + (y - bubble.y) ** 2 <= (bubble.radius + 5) ** 2;
    }

    function tap(x, y) {
      x *= width;
      y *= height;
      for (let i = bubbles.length - 1; i >= 0; i--) {
        if (hit(x, y, bubbles[i])) return pop(i);
      }
      if (bubbles.length === maxBubbles) bubbles.shift();
      spawn(x, y);
      return null;
    }

    function swipe(fromX, fromY, x, y) {
      fromX *= width;
      fromY *= height;
      const dx = x * width - fromX;
      const dy = y * height - fromY;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared < 9) return null;

      let lastPop = null;
      for (let i = bubbles.length - 1; i >= 0; i--) {
        const bubble = bubbles[i];
        const t = clamp(((bubble.x - fromX) * dx + (bubble.y - fromY) * dy) / distanceSquared, 0, 1);
        if (hit(fromX + t * dx, fromY + t * dy, bubble)) lastPop = pop(i);
      }
      return lastPop;
    }

    function frame(dt, touches, settings) {
      const hadMotion = bubbles.length || bursts.length;
      const speed = settings.bubbleSpeed;
      const interval = .62 / speed;

      for (const touch of touches) {
        touch.hold += dt;
        if (touch.hold >= interval) {
          touch.hold -= interval;
          if (bubbles.length < maxBubbles) {
            const offset = (nextColor % 3 - 1) * unit * .073;
            spawn(touch.x * width + offset, touch.y * height);
          }
        }
      }

      for (let i = bubbles.length - 1; i >= 0; i--) {
        const bubble = bubbles[i];
        bubble.age += dt;
        if (bubble.age >= bubble.life || bubble.y < -bubble.radius - 4) {
          bubbles.splice(i, 1);
          continue;
        }
        bubble.x = clamp(bubble.x + Math.sin(bubble.phase + bubble.age * 1.4) * unit * .028 * dt,
          bubble.radius, width - bubble.radius);
        bubble.y -= bubble.lift * dt * speed;
      }

      for (let i = bursts.length - 1; i >= 0; i--) {
        bursts[i].age += dt;
        if (bursts[i].age >= burstTime) bursts.splice(i, 1);
      }

      const active = bubbles.length > 0 || bursts.length > 0;
      if (active || hadMotion) render(settings.intensity);
      return active;
    }

    return { resize, frame, tap, swipe };
  };
})();
