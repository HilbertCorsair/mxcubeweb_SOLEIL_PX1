// The 3D model of the sample, as mxcubeweb/routes/reconstruction.py sends it.

const URL = '/mxcube/api/v0.1/reconstruction/model';

// The three things in the loop have hues told apart by everybody; what holds
// it, and the ice, are greys
export const CLASSES = {
  crystal: { label: 'Crystal', color: '#00a888', opacity: 1 },
  wire: { label: 'Loop wire', color: '#e76624', opacity: 0.35 },
  liquid: { label: 'Frozen liquid', color: '#338ced', opacity: 0.12 },
  ice: { label: 'Ice', color: '#f2f4f8', opacity: 0.8 },
  stem: { label: 'Stem', color: '#8a94a6', opacity: 1 },
  base: { label: 'Base', color: '#4e586a', opacity: 1 },
};

/**
 * Parse the body of /model. Positions are in µm from the reference point, the
 * point of the omega axis on the beam, as the camera sees them at omega 0: x
 * along its rows, y up. Turned by omega around x, they are as seen at omega.
 */
export function parseModel(buffer) {
  const size = new DataView(buffer).getUint32(0, true);
  const text = new TextDecoder().decode(new Uint8Array(buffer, 4, size));
  const header = JSON.parse(text);
  const n = header.count;
  const start = 4 + size;
  // An int16 view must start on an even byte, which the header may not end on
  const places = new Int16Array(buffer.slice(start, start + 6 * n));
  const looks = new Uint8Array(buffer, start + 6 * n, 4 * n);
  const normals = new Int8Array(buffer, start + 10 * n, 4 * n);
  const [x0, u0, v0] = header.reference;

  const counts = header.classes.map(() => 0);
  for (let i = 0; i < n; i += 1) {
    counts[looks[4 * i]] += 1;
  }
  const parts = {};
  header.classes.forEach((name, c) => {
    const part = {
      position: new Float32Array(3 * counts[c]),
      normal: new Float32Array(3 * counts[c]),
      look: new Float32Array(3 * counts[c]), // probability, grey, size in µm
    };
    let k = 0;
    for (let i = 0; i < n; i += 1) {
      if (looks[4 * i] === c) {
        part.position[k] = 1000 * (places[3 * i] * header.unit - x0);
        part.position[k + 1] = -1000 * (places[3 * i + 1] * header.unit - u0);
        part.position[k + 2] = -1000 * (places[3 * i + 2] * header.unit - v0);
        part.normal[k] = normals[4 * i] / 127;
        part.normal[k + 1] = -normals[4 * i + 1] / 127;
        part.normal[k + 2] = -normals[4 * i + 2] / 127;
        part.look[k] = looks[4 * i + 1] / 255;
        part.look[k + 1] = looks[4 * i + 2] / 255;
        part.look[k + 2] = 1000 * header.sizes[looks[4 * i + 3]];
        k += 3;
      }
    }
    parts[name] = part;
  });
  return { header, parts };
}

/** The model, null while there is none. Throws when it cannot be read. */
export async function fetchModel(signal) {
  const res = await fetch(URL, { credentials: 'include', signal });
  if (res.status === 204) {
    return null;
  }
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch {
      // not JSON
    }
    throw new Error(detail);
  }
  return parseModel(await res.arrayBuffer());
}
