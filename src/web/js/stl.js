
var textDecoder = new TextDecoder;
function makeGeometry(positions, triangles) {
  const normals = new Float32Array(triangles.length * 9);
  for (let i = 0;i < triangles.length; i += 3) {
    const a = triangles[i] * 3;
    const b = triangles[i + 1] * 3;
    const c = triangles[i + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    for (let v = 0;v < 3; v++) {
      normals[i * 3 + v * 3] = nx;
      normals[i * 3 + v * 3 + 1] = ny;
      normals[i * 3 + v * 3 + 2] = nz;
    }
  }
  return finalize(positions, normals, triangles.length / 3);
}
function finalize(positions, normals, triangleCount) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0;i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < minX)
      minX = x;
    if (y < minY)
      minY = y;
    if (z < minZ)
      minZ = z;
    if (x > maxX)
      maxX = x;
    if (y > maxY)
      maxY = y;
    if (z > maxZ)
      maxZ = z;
  }
  const center = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  const size = [maxX - minX, maxY - minY, maxZ - minZ];
  const maxDim = Math.max(size[0], size[1], size[2]) || 1;
  return {
    positions: positions instanceof Float32Array ? positions : new Float32Array(positions),
    normals: normals instanceof Float32Array ? normals : new Float32Array(normals),
    triangleCount,
    bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ], center, size, maxDim }
  };
}
function parseStl(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 84)
    throw new Error("STL file is too small.");
  const count = view.getUint32(80, true);
  const expected = 84 + count * 50;
  const isBinary = count > 0 && Math.abs(buffer.byteLength - expected) <= 4;
  if (isBinary) {
    if (count > 4000000)
      throw new Error("Model has too many triangles to preview.");
    const positions = new Float32Array(count * 9);
    const triangles = new Uint32Array(count * 3);
    for (let i = 0;i < count; i++) {
      const base = 84 + i * 50 + 12;
      for (let v = 0;v < 9; v++)
        positions[i * 9 + v] = view.getFloat32(base + v * 4, true);
      triangles[i * 3] = i * 3;
      triangles[i * 3 + 1] = i * 3 + 1;
      triangles[i * 3 + 2] = i * 3 + 2;
    }
    return makeGeometry(positions, triangles);
  }
  const text = textDecoder.decode(buffer);
  if (!/facet/i.test(text))
    throw new Error("STL is neither binary nor ASCII.");
  const positions = [];
  const regex = /vertex\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)/g;
  let match;
  while ((match = regex.exec(text))) {
    positions.push(Number(match[1]), Number(match[2]), Number(match[3]));
    if (positions.length > 12000000)
      throw new Error("Model is too detailed to preview.");
  }
  const triangles = new Uint32Array(positions.length / 3);
  for (let i = 0;i < triangles.length; i++)
    triangles[i] = i;
  return makeGeometry(new Float32Array(positions), triangles);
}
function parseObj(text) {
  const vertices = [];
  const positions = [];
  const regexV = /^v\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)/gm;
  let match;
  while ((match = regexV.exec(text)))
    vertices.push(Number(match[1]), Number(match[2]), Number(match[3]));
  const faceRegex = /^f\s+(.+)$/gm;
  let faces = 0;
  while ((match = faceRegex.exec(text))) {
    const parts = match[1].trim().split(/\s+/);
    if (parts.length < 3)
      continue;
    const indices = parts.map((part) => {
      const raw = parseInt(part.split("/")[0], 10);
      return raw < 0 ? vertices.length / 3 + raw : raw - 1;
    });
    for (let i = 1;i < indices.length - 1; i++) {
      const a = indices[0];
      const b = indices[i];
      const c = indices[i + 1];
      if (a == null || b == null || c == null)
        continue;
      positions.push(vertices[a * 3], vertices[a * 3 + 1], vertices[a * 3 + 2], vertices[b * 3], vertices[b * 3 + 1], vertices[b * 3 + 2], vertices[c * 3], vertices[c * 3 + 1], vertices[c * 3 + 2]);
      faces += 1;
    }
  }
  if (!faces)
    throw new Error("OBJ file has no faces.");
  const triangles = new Uint32Array(faces * 3);
  for (let i = 0;i < triangles.length; i++)
    triangles[i] = i;
  return makeGeometry(new Float32Array(positions), triangles);
}
async function inflateRaw(bytes) {
  if (typeof DecompressionStream === "undefined")
    throw new Error("This browser cannot unpack 3MF files.");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}
async function parse3mf(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22;i >= Math.max(0, bytes.length - 66000); i--) {
    if (view.getUint32(i, true) === 101010256) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0)
    throw new Error("3MF container is invalid.");
  const entries = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  let modelEntry = null;
  let largest = 0;
  for (let i = 0;i < entries; i++) {
    if (view.getUint32(offset, true) !== 33639248)
      break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = textDecoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    if (name.endsWith(".model") && name.toLowerCase().includes("3dmodel")) {
      modelEntry = { method, compressedSize, localOffset, name };
      break;
    }
    if (name.endsWith(".model"))
      modelEntry = { method, compressedSize, localOffset, name };
    offset += 46 + nameLength + extraLength + commentLength;
  }
  if (!modelEntry)
    throw new Error("3MF does not contain a 3D model.");
  const local = modelEntry.localOffset;
  if (view.getUint32(local, true) !== 67324752)
    throw new Error("3MF entry is corrupt.");
  const nameLength = view.getUint16(local + 26, true);
  const extraLength = view.getUint16(local + 28, true);
  const dataStart = local + 30 + nameLength + extraLength;
  const raw = bytes.subarray(dataStart, dataStart + modelEntry.compressedSize);
  const xmlBytes = modelEntry.method === 0 ? raw : await inflateRaw(raw);
  const xml = textDecoder.decode(xmlBytes);
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const vertexNodes = [...doc.getElementsByTagName("vertex")];
  const triangleNodes = [...doc.getElementsByTagName("triangle")];
  if (!vertexNodes.length || !triangleNodes.length)
    throw new Error("3MF mesh is empty.");
  const vertices = new Float32Array(vertexNodes.length * 3);
  vertexNodes.forEach((node, i) => {
    vertices[i * 3] = Number(node.getAttribute("x")) || 0;
    vertices[i * 3 + 1] = Number(node.getAttribute("y")) || 0;
    vertices[i * 3 + 2] = Number(node.getAttribute("z")) || 0;
  });
  const positions = new Float32Array(triangleNodes.length * 9);
  triangleNodes.forEach((node, i) => {
    for (let v = 0;v < 3; v++) {
      const idx = Number(node.getAttribute(`v${v + 1}`)) || 0;
      positions[i * 9 + v * 3] = vertices[idx * 3] || 0;
      positions[i * 9 + v * 3 + 1] = vertices[idx * 3 + 1] || 0;
      positions[i * 9 + v * 3 + 2] = vertices[idx * 3 + 2] || 0;
    }
  });
  const triangles = new Uint32Array(positions.length / 3);
  for (let i = 0;i < triangles.length; i++)
    triangles[i] = i;
  return makeGeometry(positions, triangles);
}
async function loadModel(url, name) {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok)
    throw new Error("The model file could not be loaded.");
  const buffer = await res.arrayBuffer();
  const ext = (name || url).split(".").pop().toLowerCase();
  if (ext === "stl")
    return parseStl(buffer);
  if (ext === "obj")
    return parseObj(textDecoder.decode(buffer));
  if (ext === "3mf")
    return parse3mf(buffer);
  throw new Error("Preview is available for STL, OBJ and 3MF files.");
}
var VERTEX_SHADER = `
attribute vec3 aPosition;
attribute vec3 aNormal;
uniform mat4 uMvp;
uniform mat3 uNormalMatrix;
varying vec3 vNormal;
void main() {
  vNormal = normalize(uNormalMatrix * aNormal);
  gl_Position = uMvp * vec4(aPosition, 1.0);
}`;
var FRAGMENT_SHADER = `
precision mediump float;
varying vec3 vNormal;
uniform vec3 uColor;
void main() {
  vec3 n = normalize(vNormal);
  vec3 light1 = normalize(vec3(0.45, 0.75, 0.9));
  vec3 light2 = normalize(vec3(-0.6, -0.3, -0.4));
  float diffuse = max(dot(n, light1), 0.0) * 0.75 + max(dot(n, light2), 0.0) * 0.25;
  float ambient = 0.3;
  float rim = pow(1.0 - abs(n.z), 3.0) * 0.18;
  vec3 color = uColor * (ambient + diffuse) + vec3(0.25, 0.5, 0.4) * rim;
  gl_FragColor = vec4(color, 1.0);
}`;
function mat4Identity() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}
function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let row = 0;row < 4; row++) {
    for (let col = 0;col < 4; col++) {
      out[col * 4 + row] = a[row] * b[col * 4] + a[4 + row] * b[col * 4 + 1] + a[8 + row] * b[col * 4 + 2] + a[12 + row] * b[col * 4 + 3];
    }
  }
  return out;
}
function mat4Perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = 2 * far * near / (near - far);
  return out;
}
function mat4Translate(x, y, z) {
  const out = mat4Identity();
  out[12] = x;
  out[13] = y;
  out[14] = z;
  return out;
}
function mat4Scale(s) {
  const out = mat4Identity();
  out[0] = out[5] = out[10] = s;
  return out;
}
function mat4RotateX(angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const out = mat4Identity();
  out[5] = c;
  out[6] = s;
  out[9] = -s;
  out[10] = c;
  return out;
}
function mat4RotateY(angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const out = mat4Identity();
  out[0] = c;
  out[2] = -s;
  out[8] = s;
  out[10] = c;
  return out;
}
function mat3FromMat4(m) {
  return new Float32Array([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]);
}

class ModelViewer {
  constructor(canvas, geometry, { color = [0.42, 0.78, 0.62] } = {}) {
    this.canvas = canvas;
    this.geometry = geometry;
    this.color = color;
    this.rotationX = -0.25;
    this.rotationY = 0.65;
    this.distance = 3;
    this.autoRotate = true;
    this.disposed = false;
    this.gl = canvas.getContext("webgl", { antialias: true, alpha: true, preserveDrawingBuffer: true });
    if (!this.gl)
      throw new Error("WebGL is not available in this browser.");
    this._initGL();
    this._initControls();
    this._resize();
    this._ro = new ResizeObserver(() => this._resize());
    this._ro.observe(canvas);
    this._last = performance.now();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }
  _initGL() {
    const gl = this.gl;
    const vert = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vert, VERTEX_SHADER);
    gl.compileShader(vert);
    const frag = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(frag, FRAGMENT_SHADER);
    gl.compileShader(frag);
    this.program = gl.createProgram();
    gl.attachShader(this.program, vert);
    gl.attachShader(this.program, frag);
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
      throw new Error("Could not start the 3D renderer.");
    }
    gl.useProgram(this.program);
    this.positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.geometry.positions, gl.STATIC_DRAW);
    this.normalBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.normalBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.geometry.normals, gl.STATIC_DRAW);
    this.aPosition = gl.getAttribLocation(this.program, "aPosition");
    this.aNormal = gl.getAttribLocation(this.program, "aNormal");
    this.uMvp = gl.getUniformLocation(this.program, "uMvp");
    this.uNormalMatrix = gl.getUniformLocation(this.program, "uNormalMatrix");
    this.uColor = gl.getUniformLocation(this.program, "uColor");
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.clearColor(0, 0, 0, 0);
  }
  _initControls() {
    const canvas = this.canvas;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const down = (event) => {
      dragging = true;
      this.autoRotate = false;
      lastX = event.clientX;
      lastY = event.clientY;
      canvas.setPointerCapture?.(event.pointerId);
    };
    const move = (event) => {
      if (!dragging)
        return;
      this.rotationY += (event.clientX - lastX) * 0.01;
      this.rotationX += (event.clientY - lastY) * 0.01;
      this.rotationX = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.rotationX));
      lastX = event.clientX;
      lastY = event.clientY;
    };
    const up = () => {
      dragging = false;
    };
    const wheel = (event) => {
      event.preventDefault();
      this.autoRotate = false;
      this.distance = Math.max(1.4, Math.min(9, this.distance + Math.sign(event.deltaY) * 0.25));
    };
    this._handlers = { down, move, up, wheel };
    canvas.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
  }
  _resize() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = this.canvas.clientWidth || 400;
    const height = this.canvas.clientHeight || 300;
    if (this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)) {
      this.canvas.width = Math.round(width * ratio);
      this.canvas.height = Math.round(height * ratio);
      this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }
  }
  _loop(now) {
    if (this.disposed)
      return;
    const dt = Math.min(0.05, (now - this._last) / 1000);
    this._last = now;
    if (this.autoRotate)
      this.rotationY += dt * 0.35;
    this._draw();
    requestAnimationFrame(this._loop);
  }
  _draw() {
    const gl = this.gl;
    const { gl: _gl, geometry, canvas } = this;
    const aspect = canvas.width / Math.max(1, canvas.height);
    const projection = mat4Perspective(45 * Math.PI / 180, aspect, 0.1, 100);
    const view = mat4Multiply(mat4Translate(0, 0, -this.distance), mat4Multiply(mat4RotateX(this.rotationX), mat4RotateY(this.rotationY)));
    const scale = 2.1 / (geometry.bounds.maxDim || 1);
    const center = geometry.bounds.center;
    const model = mat4Multiply(mat4Scale(scale), mat4Multiply(mat4RotateX(-Math.PI / 2), mat4Translate(-center[0], -center[1], -center[2])));
    const mvp = mat4Multiply(projection, mat4Multiply(view, model));
    const normalMatrix = mat3FromMat4(mat4Multiply(view, model));
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.uMvp, false, mvp);
    gl.uniformMatrix3fv(this.uNormalMatrix, false, normalMatrix);
    gl.uniform3fv(this.uColor, new Float32Array(this.color));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    gl.enableVertexAttribArray(this.aPosition);
    gl.vertexAttribPointer(this.aPosition, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.normalBuffer);
    gl.enableVertexAttribArray(this.aNormal);
    gl.vertexAttribPointer(this.aNormal, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, geometry.triangleCount * 3);
  }
  reset() {
    this.rotationX = -0.25;
    this.rotationY = 0.65;
    this.distance = 3;
    this.autoRotate = true;
  }
  dispose() {
    this.disposed = true;
    this._ro?.disconnect();
    window.removeEventListener("pointermove", this._handlers.move);
    window.removeEventListener("pointerup", this._handlers.up);
    this.canvas.removeEventListener("pointerdown", this._handlers.down);
    this.canvas.removeEventListener("wheel", this._handlers.wheel);
    const ext = this.gl.getExtension("WEBGL_lose_context");
    ext?.loseContext();
  }
}

export { FRAGMENT_SHADER, ModelViewer, VERTEX_SHADER, finalize, inflateRaw, loadModel, makeGeometry, mat3FromMat4, mat4Identity, mat4Multiply, mat4Perspective, mat4RotateX, mat4RotateY, mat4Scale, mat4Translate, parse3mf, parseObj, parseStl, textDecoder };
