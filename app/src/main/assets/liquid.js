(function () {
  'use strict';

  const colors = [[.18, .46, 1], [.67, .21, .94], [1, .18, .44], [1, .61, .13], [.12, .84, .69]];
  const notes = [261.63, 329.63, 392, 440, 523.25];
  const corners = new Set();
  const touches = new Map();
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const settings = { style: 0, intensity: 1, fade: .983, sound: false, vibration: false, bubbleDelay: .95 };
  const native = window.MarloNative;
  const query = new URLSearchParams(location.search);
  const bubbleMode = query.get('mode') === 'bubbles';
  let canvas = document.querySelector('canvas');
  let engine, bubbles, paused = Boolean(native), width = 1, height = 1;
  let trail = [], frameId = 0, cornerStarted = -1, lastFrame = -1;
  let idleSeconds = 0, dirty = true, ink = false, sequence = 0;
  let audio, lastNote = -Infinity;

  function schedule() {
    if (!frameId && !paused && !document.hidden) frameId = requestAnimationFrame(frame);
  }

  function clearTouches() {
    touches.clear();
    trail = [];
    cornerStarted = -1;
  }

  function resize() {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    if (bubbleMode) {
      bubbles.resize(width, height);
      schedule();
      return;
    }
    try {
      engine.resize(width, height);
      engine.render(settings);
    } catch (error) {
      if (canvas.dataset.renderer === 'cpu') throw error;
      useCpu(error);
    }
    ink = false;
    dirty = true;
    schedule();
  }

  function useCpu(reason) {
    if (reason) console.warn('Liquid switched to Canvas 2D:', reason);
    if (engine && engine.dispose) engine.dispose();
    const replacement = canvas.cloneNode(false);
    canvas.replaceWith(replacement);
    canvas = replacement;
    canvas.dataset.renderer = 'cpu';
    engine = window.createCpuLiquid(canvas);
    clearTouches();
    bindCanvas();
    resize();
  }

  function tone(index, pop = false) {
    const now = performance.now();
    if (!settings.sound || now - lastNote < 160) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!audio) audio = new Audio();
      if (audio.state !== 'running') audio.resume().catch(() => {});
      const oscillator = audio.createOscillator();
      const volume = audio.createGain();
      const start = audio.currentTime;
      const end = start + (pop ? .16 : .31);
      oscillator.frequency.setValueAtTime(notes[index], start);
      if (pop) oscillator.frequency.exponentialRampToValueAtTime(notes[index] * .65, end);
      volume.gain.setValueAtTime(.0001, start);
      volume.gain.exponentialRampToValueAtTime(pop ? .018 : .026, start + (pop ? .017 : .042));
      volume.gain.exponentialRampToValueAtTime(.0001, end);
      oscillator.connect(volume);
      volume.connect(audio.destination);
      oscillator.onended = () => {
        oscillator.disconnect();
        volume.disconnect();
      };
      oscillator.start(start);
      oscillator.stop(end + .01);
      lastNote = now;
    } catch (error) {
      console.debug('Audio unavailable:', error);
    }
  }

  function popFeedback(color) {
    if (color === null) return;
    tone(color, true);
    if (settings.vibration && native) native.feedback();
  }

  function point(event) {
    return {
      x: clamp(event.clientX / width, 0, 1),
      y: clamp(event.clientY / height, 0, 1)
    };
  }

  function cornerPair() {
    corners.clear();
    for (const touch of touches.values()) {
      const x = touch.x < .11 ? 0 : touch.x > .89 ? 1 : -1;
      const y = touch.y < .15 ? 0 : touch.y > .85 ? 1 : -1;
      if (x >= 0 && y >= 0) corners.add(y * 2 + x);
    }
    return (corners.has(0) && corners.has(3)) || (corners.has(1) && corners.has(2));
  }

  function stamp(x, y, color, amount, vx, vy, spread, initial) {
    return { x, y, color, amount, vx, vy, spread, initial };
  }

  function enqueue(item) {
    if (trail.length === 48) {
      const oldMove = trail.findIndex(sample => !sample.initial);
      trail.splice(oldMove < 0 ? 0 : oldMove, 1);
    }
    trail.push(item);
  }

  function release(event) {
    touches.delete(event.pointerId);
    if (!cornerPair()) cornerStarted = -1;
  }

  function bindCanvas() {
    canvas.oncontextmenu = event => event.preventDefault();
    canvas.onpointerdown = event => {
      if (paused || event.button !== 0 || touches.size >= 12) return;
      canvas.setPointerCapture(event.pointerId);
      const { x, y } = point(event);
      if (bubbleMode) {
        popFeedback(bubbles.tap(x, y));
        touches.set(event.pointerId, { x, y });
        schedule();
        return;
      }
      const index = sequence++ % colors.length;
      const color = colors[index];
      touches.set(event.pointerId, { x, y, color, time: event.timeStamp });
      enqueue(stamp(x, y, color, .79, 0, 0, 6.2, true));
      tone(index);
      if (settings.vibration && native) native.feedback();
      schedule();
    };

    canvas.onpointermove = event => {
      const touch = touches.get(event.pointerId);
      if (!touch || paused) return;
      const { x, y } = point(event);
      if (bubbleMode) {
        popFeedback(bubbles.swipe(touch.x, touch.y, x, y));
        touch.x = x;
        touch.y = y;
        if (!cornerPair()) cornerStarted = -1;
        schedule();
        return;
      }
      const short = Math.min(width, height);
      const dx = x - touch.x;
      const dy = y - touch.y;
      const distance = Math.hypot(dx * width, dy * height) / short;
      if (distance < .002) return;
      const duration = clamp((event.timeStamp - touch.time) / 1000, .008, .09);
      const speed = Math.min(.82, distance / duration * .25);
      const vx = dx * width / short / distance * speed;
      const vy = dy * height / short / distance * speed;
      const samples = Math.min(8, Math.max(1, Math.ceil(distance / .031)));
      for (let i = 1; i <= samples; i++) {
        enqueue(stamp(touch.x + dx * i / samples, touch.y + dy * i / samples,
          touch.color, .29, vx / Math.sqrt(samples), vy / Math.sqrt(samples), 0, false));
      }
      touch.x = x;
      touch.y = y;
      touch.time = event.timeStamp;
      if (!cornerPair()) cornerStarted = -1;
      schedule();
    };

    canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = release;
  }

  function frame(now) {
    frameId = 0;
    const dt = lastFrame < 0 ? 1 / 60 : clamp((now - lastFrame) / 1000, 1 / 240, .05);
    lastFrame = now;

    if (native && cornerPair()) {
      if (cornerStarted < 0) cornerStarted = now;
      if (now - cornerStarted >= 3000) {
        clearTouches();
        native.settings();
        return;
      }
    } else {
      cornerStarted = -1;
    }

    if (bubbleMode) {
      const active = bubbles.frame(dt, settings, dirty);
      dirty = false;
      if (active || touches.size) schedule();
      else lastFrame = -1;
      return;
    }

    const batch = [];
    const initial = trail.filter(item => item.initial);
    const moves = trail.filter(item => !item.initial);
    batch.push(...initial.slice(-12));
    for (const touch of touches.values()) {
      if (batch.length === 20) break;
      batch.push(stamp(touch.x, touch.y, touch.color, dt * 2.7, 0, 0, dt * 35, false));
    }
    const room = 20 - batch.length;
    for (let i = 0; i < Math.min(room, moves.length); i++) {
      batch.push(moves[Math.floor((i + .5) * moves.length / room)]);
    }
    trail = [];

    if (batch.length) {
      idleSeconds = 0;
      ink = true;
    } else {
      idleSeconds += dt;
    }

    try {
      if (ink && idleSeconds >= Math.log(.0005) / (60 * Math.log(settings.fade))) {
        resize();
      } else if (ink) {
        engine.step(dt, batch, Math.pow(settings.fade, dt * 60));
      }
      if (ink || dirty) {
        engine.render(settings);
        dirty = false;
      }
    } catch (error) {
      if (canvas.dataset.renderer === 'cpu') throw error;
      useCpu(error);
    }
    if (ink || touches.size || dirty) schedule();
    else lastFrame = -1;
  }

  function stopInput() {
    clearTouches();
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
    lastFrame = -1;
    if (audio) audio.suspend().catch(() => {});
  }

  window.marlo = {
    configure(values) {
      if (typeof values.style === 'number') settings.style = Math.round(clamp(values.style, 0, 3));
      if (typeof values.intensity === 'number') settings.intensity = clamp(values.intensity, .25, 1.35);
      if (typeof values.fade === 'number') settings.fade = clamp(values.fade, .955, .992);
      if (typeof values.bubbleDelay === 'number') settings.bubbleDelay = clamp(values.bubbleDelay, .42, .95);
      settings.sound = values.sound === true;
      settings.vibration = values.vibration === true;
      dirty = true;
      schedule();
    },
    pause(value) {
      paused = value;
      if (paused) stopInput();
      else schedule();
    },
    clear() {
      clearTouches();
      resize();
    }
  };

  if (bubbleMode) {
    document.title = 'Marlo · Пузыри';
    canvas.setAttribute('aria-label', 'Пузыри');
    canvas.dataset.renderer = 'bubbles';
    bubbles = window.createBubbles(canvas);
    bindCanvas();
    resize();
  } else if (query.get('renderer') === 'cpu') {
    useCpu();
  } else {
    try {
      engine = window.createGpuLiquid(canvas);
      canvas.dataset.renderer = 'gpu';
      canvas.addEventListener('webglcontextlost', event => {
        event.preventDefault();
        useCpu('WebGL context lost');
      }, { once: true });
      bindCanvas();
      resize();
    } catch (error) {
      useCpu(error);
    }
  }

  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopInput();
    else schedule();
  });
})();
