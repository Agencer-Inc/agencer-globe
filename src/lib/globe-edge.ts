import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import type { WornLook } from './look';

/**
 * THE GLOBE'S EDGE in a look of the table (lib/look.ts): the soft light on the
 * sphere and what lies round it. Written for the Mac app's reading room, with
 * the numbers of the globe in the orb, so the two are one globe.
 *
 *  - on a dark look: the rim's light along the edge and a faint glow round it;
 *  - on a light one: a soft shadow, without which a white globe on a white page
 *    has no edge. Never a black one;
 *  - on paper: one pencil line.
 *
 * MapLibre paints nothing round a globe (its sky shader goes clear there,
 * maplibre-gl-dev.mjs:16589-16606), so all of this lies straight on the page's
 * own ground. One quad over the view; for each pixel the shader asks how near
 * its line of sight passes the globe's centre. `mainMatrix` maps the unit
 * sphere to the screen (maplibre-gl-dev.mjs:13070-13085), so 1 is the edge.
 */
export const GLOBE_EDGE = 'globe-edge';

/** Past the overview the edge is out of sight and the streets keep the table's plain colours. */
const FADE_FROM = 4.5;
const FADE_TO = 6;

/** Whether a colour is a light one, by its weight for the eye. */
export function isLight(hex: string): boolean {
  const [r, g, b] = rgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b > 0.5;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];

type Vec3 = [number, number, number];
export type Sight = { eye: Vec3; ahead: Vec3; right: Vec3; up: Vec3 };

/** The inverse of a 4x4 matrix, columns first as WebGL has it; null when it has none. */
function invert(m: ArrayLike<number>): number[] | null {
  const a = Array.from({ length: 4 }, (_, r) => [...Array.from({ length: 4 }, (_, c) => m[c * 4 + r]), ...Array.from({ length: 4 }, (_, c) => (c === r ? 1 : 0))]);
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (!(Math.abs(a[p][c]) > 0)) return null;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c];
    for (let k = 0; k < 8; k++) a[c][k] /= d;
    for (let r = 0; r < 4; r++) {
      if (r === c) continue;
      const f = a[r][c];
      for (let k = 0; k < 8; k++) a[r][k] -= f * a[c][k];
    }
  }
  return Array.from({ length: 16 }, (_, i) => a[i % 4][4 + Math.floor(i / 4)]);
}

/**
 * Where the eye stands, in radii from the globe's centre, and the line of sight
 * through a point x, y of the screen (-1..1): `ahead + x * right + y * up`.
 */
export function sightOf(matrix: ArrayLike<number>): Sight | null {
  const inv = invert(matrix);
  if (!inv) return null;
  const column = (c: number) => inv.slice(c * 4, c * 4 + 4);
  // The eye is the one point the matrix sends to x = y = w = 0.
  const [ex, ey, ez, ew] = column(2);
  if (!ew) return null;
  const eye: Vec3 = [ex / ew, ey / ew, ez / ew];
  const from = (v: number[]) => [0, 1, 2].map((i) => v[i] - eye[i] * v[3]) as Vec3;
  const far = column(3).map((v, i) => v + column(2)[i]);
  const ahead = from(far);
  // The globe lies in front of the eye: the sign is the one that looks at it.
  const s = ahead[0] * eye[0] + ahead[1] * eye[1] + ahead[2] * eye[2] > 0 ? -1 : 1;
  const signed = (v: Vec3) => v.map((n) => n * s) as Vec3;
  return { eye, ahead: signed(ahead), right: signed(from(column(0))), up: signed(from(column(1))) };
}

const VERT = `#version 300 es
in vec2 a_corner;
out vec2 v_at;
void main() { v_at = a_corner; gl_Position = vec4(a_corner, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
in vec2 v_at;
uniform vec3 u_eye, u_ahead, u_right, u_up, u_rim;
uniform float u_kind;      // 0 dark, 1 light, 2 paper
uniform float u_strength;
out vec4 color;            // premultiplied
void main() {
  vec3 d = normalize(u_ahead + v_at.x * u_right + v_at.y * u_up);
  float along = -dot(u_eye, d);
  vec3 near = u_eye + along * d;
  float r = length(near);
  float px = max(fwidth(r), 1e-6);
  float outside = smoothstep(1.0 - px, 1.0, r);

  if (u_kind > 1.5) {
    float line = smoothstep(1.0 - 3.0 * px, 1.0 - 0.6 * px, r) * (1.0 - smoothstep(1.0, 1.0 + px, r)) * 0.7;
    color = vec4(u_rim, 1.0) * line * u_strength;
    return;
  }

  bool light = u_kind > 0.5;
  float over = max(r - 1.0, 0.0);
  float glow = exp(-over * (light ? 15.0 : 11.0)) * (light ? 0.16 : 0.34) * (1.0 - smoothstep(1.02, 1.16, r));
  vec4 around = vec4(light ? vec3(0.35, 0.42, 0.55) : u_rim, 1.0) * glow;

  // The light falls from the upper left, seen from where the eye stands.
  float z = sqrt(max(1.0 - r * r, 0.0));
  vec3 at = near - z * d;
  vec3 back = normalize(u_eye);
  vec3 right = normalize(u_right - dot(u_right, back) * back);
  float l = dot(vec3(dot(at, right), dot(at, cross(back, right)), dot(at, back)), normalize(vec3(-0.42, 0.52, 0.74)));
  float edge = pow(1.0 - z, 3.0);
  float keep = light
    ? mix(0.86, 1.0, smoothstep(-0.1, 0.8, l)) * (1.0 - 0.14 * edge * 0.8)
    : mix(0.50, 1.0, smoothstep(-0.2, 0.85, l));
  vec3 lit = light ? vec3(0.0) : u_rim * edge * 0.42 * (0.35 + 0.65 * smoothstep(-0.4, 0.7, l));
  color = mix(vec4(lit, 1.0 - keep), around, outside) * u_strength;
}`;

/** The edge as a layer of the map. `wear` puts another look's edge on it from the next frame. */
export function createGlobeEdge(first: WornLook): CustomLayerInterface & { wear(worn: WornLook): void } {
  let worn = first;
  let map: MapLibreMap | null = null;
  let program: WebGLProgram | null = null;
  let quad: WebGLBuffer | null = null;

  return {
    id: GLOBE_EDGE,
    type: 'custom',
    wear(next) {
      worn = next;
      map?.triggerRepaint();
    },
    onAdd(m, gl) {
      map = m;
      const compile = (type: number, source: string) => {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        return shader;
      };
      const made = gl.createProgram()!;
      gl.attachShader(made, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(made, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(made);
      // The map is whole without its edge, so a machine that refuses the shader only loses that.
      if (!gl.getProgramParameter(made, gl.LINK_STATUS)) {
        console.warn('[OSIRIS] the globe has no edge:', gl.getProgramInfoLog(made));
        gl.deleteProgram(made);
        return;
      }
      program = made;
      quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    },
    onRemove(_map, gl) {
      if (program) gl.deleteProgram(program);
      if (quad) gl.deleteBuffer(quad);
      program = null;
      quad = null;
      map = null;
    },
    render(gl, args: CustomRenderMethodInput) {
      const globe = args.defaultProjectionData;
      const zoom = map?.getZoom() ?? 0;
      const strength = globe.projectionTransition * Math.min(1, Math.max(0, (FADE_TO - zoom) / (FADE_TO - FADE_FROM)));
      if (!program || !(strength > 0)) return;
      const sight = sightOf(globe.mainMatrix as ArrayLike<number>);
      if (!sight) return;
      const at = (name: string) => gl.getUniformLocation(program!, name);
      gl.useProgram(program);
      gl.uniform3fv(at('u_eye'), sight.eye);
      gl.uniform3fv(at('u_ahead'), sight.ahead);
      gl.uniform3fv(at('u_right'), sight.right);
      gl.uniform3fv(at('u_up'), sight.up);
      gl.uniform3fv(at('u_rim'), rgb(worn.rim));
      gl.uniform1f(at('u_kind'), worn.paper ? 2 : isLight(worn.land) ? 1 : 0);
      gl.uniform1f(at('u_strength'), strength);
      const corner = gl.getAttribLocation(program, 'a_corner');
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.enableVertexAttribArray(corner);
      gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}
