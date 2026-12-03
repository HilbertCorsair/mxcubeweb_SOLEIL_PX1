// Client for the Data tab endpoints (mxcubeweb/routes/dataviewer.py).
// Pixel endpoints return raw little-endian float32 with the layout in headers
// (X-Shape "rows,cols", X-Origin "x0,y0"); masked pixels are NaN.

const BASE = '/mxcube/api/v0.1/dataviewer';

function url(path, params) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null) {
      query.set(k, String(v));
    }
  });
  return `${BASE}/${path}?${query}`;
}

async function check(res) {
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch {
      // not JSON (e.g. a login redirect)
    }
    throw new Error(`${res.status}: ${detail}`);
  }
  return res;
}

async function json(path, params = {}, signal = undefined) {
  const res = await check(
    await fetch(url(path, params), { credentials: 'include', signal }),
  );
  return res.json();
}

async function pixels(path, params, signal = undefined) {
  const res = await check(
    await fetch(url(path, params), { credentials: 'include', signal }),
  );
  const [rows, cols] = (res.headers.get('X-Shape') || '0,0')
    .split(',')
    .map(Number);
  const [x0, y0] = (res.headers.get('X-Origin') || '0,0')
    .split(',')
    .map(Number);
  return {
    data: new Float32Array(await res.arrayBuffer()),
    rows,
    cols,
    x0,
    y0,
  };
}

export const dataApi = {
  meta: (path) => json('meta', { path }),
  histogram: (path, frame, count) => json('histogram', { path, frame, count }),
  spots: (path, frame, count) => json('spots', { path, frame, count }),
  datasets: (directory) => json('datasets', { directory }),
  live: () => json('live'),
  tile: (path, frame, count, factor, x, y, w, h) =>
    pixels('tile', { path, frame, count, factor, x, y, w, h }),
  roi: (path, frame, count, x, y, w, h, signal) =>
    pixels('roi', { path, frame, count, x, y, w, h }, signal),
};
