/* WebGL2 stable fluids: advection, vorticity confinement and pressure projection. */
(function () {
  'use strict';

  const vertex = `#version 300 es
  layout(location=0) in vec2 position;
  out vec2 uv;
  void main() {
    uv = position * .5 + .5;
    gl_Position = vec4(position, 0, 1);
  }`;

  const header = `#version 300 es
  precision highp float;
  in vec2 uv;
  out vec4 result;
  uniform sampler2D field, velocity, auxiliary;
  uniform vec2 texel, geometry;
  uniform float dt, decay, light;
  uniform int style, stampCount;
  uniform vec4 stamps[20];
  uniform vec3 values[20];

  vec3 sampleLinear(sampler2D source, vec2 p) {
    vec2 size = vec2(textureSize(source, 0));
    vec2 center = p * size - .5;
    vec2 base = (floor(center) + .5) / size;
    vec2 f = fract(center), stepSize = 1. / size;
    vec3 bottom = mix(texture(source, base).rgb,
                      texture(source, base + vec2(stepSize.x, 0)).rgb, f.x);
    vec3 top = mix(texture(source, base + vec2(0, stepSize.y)).rgb,
                   texture(source, base + stepSize).rgb, f.x);
    return mix(bottom, top, f.y);
  }`;

  const shaders = {
    stamp: `void main() {
      vec3 change = vec3(0);
      for (int i = 0; i < stampCount; i++) {
        vec2 delta = (uv - stamps[i].xy) * geometry;
        float weight = exp(-dot(delta, delta) / .00105);
        vec2 spread = delta * stamps[i].z;
        change += weight * (values[i] + vec3(spread, 0));
      }
      result = vec4(clamp(texture(field, uv).rgb + change, -2., 3.5), 1);
    }`,
    advect: `void main() {
      vec2 flow = texture(velocity, uv).xy / geometry;
      result = vec4(sampleLinear(field, uv - flow * dt) * decay, 1);
    }`,
    curl: `void main() {
      float l = texture(velocity, uv - vec2(texel.x, 0)).y;
      float r = texture(velocity, uv + vec2(texel.x, 0)).y;
      float b = texture(velocity, uv - vec2(0, texel.y)).x;
      float t = texture(velocity, uv + vec2(0, texel.y)).x;
      result = vec4(.5 * (r - l - t + b), 0, 0, 1);
    }`,
    vorticity: `void main() {
      float l = abs(texture(auxiliary, uv - vec2(texel.x, 0)).x);
      float r = abs(texture(auxiliary, uv + vec2(texel.x, 0)).x);
      float b = abs(texture(auxiliary, uv - vec2(0, texel.y)).x);
      float t = abs(texture(auxiliary, uv + vec2(0, texel.y)).x);
      vec2 direction = vec2(t - b, l - r);
      direction /= length(direction) + .00001;
      vec2 flow = texture(velocity, uv).xy;
      flow += direction * texture(auxiliary, uv).x * dt * 16.;
      result = vec4(clamp(flow, -1.7, 1.7), 0, 1);
    }`,
    divergence: `void main() {
      vec2 flow = texture(velocity, uv).xy;
      float l = uv.x < texel.x ? -flow.x : texture(velocity, uv - vec2(texel.x, 0)).x;
      float r = uv.x > 1. - texel.x ? -flow.x : texture(velocity, uv + vec2(texel.x, 0)).x;
      float b = uv.y < texel.y ? -flow.y : texture(velocity, uv - vec2(0, texel.y)).y;
      float t = uv.y > 1. - texel.y ? -flow.y : texture(velocity, uv + vec2(0, texel.y)).y;
      result = vec4(.5 * (r - l + t - b), 0, 0, 1);
    }`,
    pressure: `void main() {
      float l = texture(field, uv - vec2(texel.x, 0)).x;
      float r = texture(field, uv + vec2(texel.x, 0)).x;
      float b = texture(field, uv - vec2(0, texel.y)).x;
      float t = texture(field, uv + vec2(0, texel.y)).x;
      result = vec4(.25 * (l + r + t + b - texture(auxiliary, uv).x), 0, 0, 1);
    }`,
    project: `void main() {
      float l = texture(field, uv - vec2(texel.x, 0)).x;
      float r = texture(field, uv + vec2(texel.x, 0)).x;
      float b = texture(field, uv - vec2(0, texel.y)).x;
      float t = texture(field, uv + vec2(0, texel.y)).x;
      vec2 flow = texture(velocity, uv).xy - .5 * vec2(r - l, t - b);
      if (uv.x < texel.x || uv.x > 1. - texel.x) flow.x = 0.;
      if (uv.y < texel.y || uv.y > 1. - texel.y) flow.y = 0.;
      result = vec4(flow, 0, 1);
    }`,
    display: `void main() {
      vec3 dye = max(vec3(0), sampleLinear(field, uv));
      vec3 color = vec3(.039, .047, .082) + (1. - exp(-dye * light)) * .87;
      float density = dot(dye, vec3(.333333));
      if (style == 1) {
        vec3 pigment = max(vec3(0), vec3(density * 2.3) - dye);
        color = vec3(.953, .929, .878) * exp(-pigment * light * 2.9);
      } else if (style == 2) {
        float dx = length(sampleLinear(field, uv + vec2(texel.x, 0)))
                 - length(sampleLinear(field, uv - vec2(texel.x, 0)));
        float dy = length(sampleLinear(field, uv + vec2(0, texel.y)))
                 - length(sampleLinear(field, uv - vec2(0, texel.y)));
        vec3 normal = normalize(vec3(-dx * 5., -dy * 5., 1.));
        float sheen = pow(max(0., dot(normal, normalize(vec3(-.4, .6, 1.)))), 14.);
        float angle = normal.x * .65 + normal.y * .35 + density * .2;
        vec3 metal = .36 + .24 * cos(6.283 * (angle + vec3(0, .22, .44))) + sheen * .34;
        color = mix(vec3(.047, .052, .080), metal, 1. - exp(-density * light * 4.));
      } else if (style == 3) {
        float h = 1. - exp(-density * light * 2.3);
        color = mix(vec3(.035, .035, .092), vec3(.22, .15, .64), smoothstep(0., .26, h));
        color = mix(color, vec3(.76, .09, .39), smoothstep(.18, .51, h));
        color = mix(color, vec3(.98, .46, .12), smoothstep(.42, .76, h));
        color = mix(color, vec3(.99, .88, .55), smoothstep(.73, 1., h));
      }
      result = vec4(clamp(color, 0., 1.), 1);
    }`
  };

  window.createGpuLiquid = function (canvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false
    });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
      throw new Error('WebGL2 floating point buffers unavailable');
    }

    const programs = {};
    const buffer = gl.createBuffer();
    const positions = new Float32Array(80);
    const values = new Float32Array(60);
    let targets = [];
    let flow, dye, pressure, curl, divergence, geometry, texel;
    let checkFrame = true;

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const error = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(error);
      }
      return shader;
    }

    const vs = compile(gl.VERTEX_SHADER, vertex);
    try {
      for (const name of Object.keys(shaders)) {
        const fs = compile(gl.FRAGMENT_SHADER, header + shaders[name]);
        const program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          const error = gl.getProgramInfoLog(program);
          gl.deleteProgram(program);
          throw new Error(error);
        }
        const uniforms = {};
        for (const key of ['field', 'velocity', 'auxiliary', 'texel', 'geometry',
          'dt', 'decay', 'light', 'style', 'stampCount', 'stamps[0]', 'values[0]']) {
          uniforms[key] = gl.getUniformLocation(program, key);
        }
        programs[name] = { program, uniforms };
      }
    } catch (error) {
      dispose();
      throw error;
    } finally {
      gl.deleteShader(vs);
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.clearColor(0, 0, 0, 0);

    function freeTargets() {
      for (const target of targets) {
        gl.deleteTexture(target.texture);
        gl.deleteFramebuffer(target.framebuffer);
      }
      targets = [];
    }

    function dispose() {
      freeTargets();
      for (const name of Object.keys(programs)) gl.deleteProgram(programs[name].program);
      gl.deleteBuffer(buffer);
    }

    function target(width, height, format, channels) {
      const texture = gl.createTexture();
      const framebuffer = gl.createFramebuffer();
      const result = { texture, framebuffer, width, height };
      targets.push(result);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, channels, gl.HALF_FLOAT, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error('Incomplete fluid framebuffer');
      }
      gl.clear(gl.COLOR_BUFFER_BIT);
      return result;
    }

    function pair(width, height, format, channels) {
      return {
        read: target(width, height, format, channels),
        write: target(width, height, format, channels),
        swap() {
          const old = this.read;
          this.read = this.write;
          this.write = old;
        }
      };
    }

    function pass(name, output, inputs) {
      const { program, uniforms } = programs[name];
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, output ? output.framebuffer : null);
      gl.viewport(0, 0, output ? output.width : canvas.width, output ? output.height : canvas.height);
      let unit = 0;
      for (const key of Object.keys(inputs)) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, inputs[key].texture);
        gl.uniform1i(uniforms[key], unit++);
      }
      return uniforms;
    }

    function draw() {
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function resize(width, height) {
      freeTargets();
      const short = Math.min(width, height);
      geometry = [width / short, height / short];
      const scale = Math.min(1.25, window.devicePixelRatio || 1, 1440 / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const cells = Math.min(84, 224 / Math.max(...geometry));
      const cols = Math.max(4, Math.round(cells * geometry[0]));
      const rows = Math.max(4, Math.round(cells * geometry[1]));
      const ink = Math.min(184, 440 / Math.max(...geometry));
      texel = [1 / cols, 1 / rows];
      flow = pair(cols, rows, gl.RG16F, gl.RG);
      pressure = pair(cols, rows, gl.R16F, gl.RED);
      curl = target(cols, rows, gl.R16F, gl.RED);
      divergence = target(cols, rows, gl.R16F, gl.RED);
      dye = pair(Math.max(4, Math.round(ink * geometry[0])),
        Math.max(4, Math.round(ink * geometry[1])), gl.RGBA16F, gl.RGBA);
      checkFrame = true;
    }

    function stamp(pair, stamps, isFlow) {
      let index = 0;
      for (const item of stamps) {
        positions.set([item.x, 1 - item.y, isFlow ? item.spread : 0, 0], index * 4);
        values.set(isFlow ? [item.vx, -item.vy, 0] :
          item.color.map(channel => channel * item.amount), index * 3);
        index++;
      }
      const u = pass('stamp', pair.write, { field: pair.read });
      gl.uniform2fv(u.geometry, geometry);
      gl.uniform1i(u.stampCount, index);
      gl.uniform4fv(u['stamps[0]'], positions);
      gl.uniform3fv(u['values[0]'], values);
      draw();
      pair.swap();
    }

    function advect(pair, dt, decay) {
      const u = pass('advect', pair.write, { field: pair.read, velocity: flow.read });
      gl.uniform2fv(u.geometry, geometry);
      gl.uniform1f(u.dt, dt);
      gl.uniform1f(u.decay, decay);
      draw();
      pair.swap();
    }

    function stencil(name, output, inputs) {
      const u = pass(name, output, inputs);
      gl.uniform2fv(u.texel, texel);
      return u;
    }

    function step(dt, stamps, decay) {
      if (stamps.length) {
        stamp(flow, stamps, true);
        stamp(dye, stamps, false);
      }
      advect(flow, dt, Math.pow(.977, dt * 60));
      stencil('curl', curl, { velocity: flow.read });
      draw();
      const u = stencil('vorticity', flow.write, { velocity: flow.read, auxiliary: curl });
      gl.uniform1f(u.dt, dt);
      draw();
      flow.swap();
      stencil('divergence', divergence, { velocity: flow.read });
      draw();
      for (let i = 0; i < 10; i++) {
        stencil('pressure', pressure.write, { field: pressure.read, auxiliary: divergence });
        draw();
        pressure.swap();
      }
      stencil('project', flow.write, { field: pressure.read, velocity: flow.read });
      draw();
      flow.swap();
      advect(dye, dt, decay);
    }

    function render(settings) {
      const u = pass('display', null, { field: dye.read });
      gl.uniform2f(u.texel, 1 / dye.read.width, 1 / dye.read.height);
      gl.uniform1f(u.light, settings.intensity);
      gl.uniform1i(u.style, settings.style);
      draw();
      if (checkFrame) {
        checkFrame = false;
        const error = gl.getError();
        if (error !== gl.NO_ERROR) throw new Error('WebGL error ' + error);
      }
    }

    return { resize, step, render, dispose };
  };
})();
