// Client for the Data tab endpoints (mxcubeweb/routes/dataviewer.py).
// /image returns the whole frame packed: uint32 stored by byte plane (all
// lowest bytes, then the next ones...), gzip-encoded so the browser inflates it,
// masked pixels 0xFFFFFFFF. /roi returns little-endian float32 with the layout
// in headers (X-Shape "rows,cols", X-Origin "x0,y0"); masked pixels are NaN.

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

// Each request waits on the server for a decoding worker, so a burst of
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

const MASKED = 0xff_ff_ff_ff;

/** Rebuild the pixel values of a packed image; masked pixels become NaN. */
/* eslint-disable no-bitwise */
function unpack(bytes, n) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const v =
      (bytes[i] |
        (bytes[n + i] << 8) |
        (bytes[2 * n + i] << 16) |
        (bytes[3 * n + i] << 24)) >>>
      0;
    out[i] = v === MASKED ? Number.NaN : v;
  }
  return out;
}
/* eslint-enable no-bitwise */

/** The whole frame; `ahead` lets the server prepare the next frames meanwhile. */
async function image(path, frame, count, ahead) {
  const res = await request('image', {
    path,
    frame,
    count,
    ahead: ahead ? undefined : 0,
  });
  let body;
  try {
    body = await res.arrayBuffer(); // already inflated (Content-Encoding)
  } finally {
    release();
  }
  const [rows, cols] = (res.headers.get('X-Shape') || '0,0')
    .split(',')
    .map(Number);
  return { data: unpack(new Uint8Array(body), rows * cols), rows, cols };
}

export const dataApi = {
  meta: (path) => json('meta', { path }),
  histogram: (path, frame, count) => json('histogram', { path, frame, count }),
  spots: (path, frame, count) => json('spots', { path, frame, count }),
  datasets: (directory) => json('datasets', { directory }),
  live: () => json('live'),
  image,
  roi: (path, frame, count, x, y, w, h, signal) =>
    pixels('roi', { path, frame, count, x, y, w, h }, signal),
};
