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

// Each request waits on the server for a decoding worker, so a burst of tile
// requests must not reach it at once: a few at a time, and requests whose
// frame is no longer shown are dropped from the queue when their signal aborts.
const MAX_IN_FLIGHT = 4;
let inFlight = 0;
const waiting = [];

function acquire(signal) {
  if (signal && signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  if (inFlight < MAX_IN_FLIGHT) {
    inFlight += 1;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const entry = { resolve };
    waiting.push(entry);
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          const i = waiting.indexOf(entry);
          if (i !== -1) {
            waiting.splice(i, 1);
            reject(new DOMException('Aborted', 'AbortError'));
          }
        },
        { once: true },
      );
    }
  });
}

function release() {
  const next = waiting.shift();
  if (next) {
    next.resolve(); // hands the slot over
  } else {
    inFlight -= 1;
  }
}

async function request(path, params, signal) {
  await acquire(signal);
  try {
    const res = await fetch(url(path, params), {
      credentials: 'include',
      signal,
    });
    await check(res);
    return res;
  } catch (error) {
    release();
    throw error;
  }
}

async function json(path, params = {}, signal = undefined) {
  const res = await request(path, params, signal);
  try {
    return await res.json();
  } finally {
    release();
  }
}

async function pixels(path, params, signal = undefined) {
  const res = await request(path, params, signal);
  let body;
  try {
    body = await res.arrayBuffer();
  } finally {
    release();
  }
  const [rows, cols] = (res.headers.get('X-Shape') || '0,0')
    .split(',')
    .map(Number);
  const [x0, y0] = (res.headers.get('X-Origin') || '0,0')
    .split(',')
    .map(Number);
  return {
    data: new Float32Array(body),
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
  tile: (path, frame, count, factor, x, y, w, h, signal) =>
    pixels('tile', { path, frame, count, factor, x, y, w, h }, signal),
  roi: (path, frame, count, x, y, w, h, signal) =>
    pixels('roi', { path, frame, count, x, y, w, h }, signal),
};
