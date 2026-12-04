import { ScaleType } from '@h5web/lib';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

// What is shown lives in the URL (?path=&frame=&sum=&peak=x,y,w,h) so MXCuBE can
// link to a frame and a reload keeps the view; how it is shown is a per-browser
// preference in localStorage.

export const DEFAULT_SUM = 10; // frames summed unless the user picks another sum
const OLD_PEAK_BOX = 32; // links from before areas: a box centred on x,y

/** The 3D area of ?peak=x,y,w,h (top-left corner and size, detector pixels). */
function parsePeak(text) {
  const n = (text || '').split(',').map(Number);
  if (n.length === 4 && n.every(Number.isInteger) && n[2] > 0 && n[3] > 0) {
    return n;
  }
  if (n.length === 2 && n.every(Number.isInteger)) {
    const half = OLD_PEAK_BOX / 2;
    return [n[0] - half, n[1] - half, OLD_PEAK_BOX, OLD_PEAK_BOX];
  }
  return null;
}

export function useViewParams() {
  const [params, setParams] = useSearchParams();
  const path = params.get('path');
  const frame = Math.max(1, Number(params.get('frame')) || 1);
  const count = Math.max(1, Number(params.get('sum')) || DEFAULT_SUM);
  const peak = params.get('peak');
  const selection = useMemo(() => {
    const p = parsePeak(peak);
    return p && { x: p[0], y: p[1], w: p[2], h: p[3] };
  }, [peak]);

  const update = useCallback(
    (patch) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          function set(key, value, isDefault) {
            if (value === null || value === undefined || isDefault) {
              next.delete(key);
            } else {
              next.set(key, String(value));
            }
          }
          if ('path' in patch) {
            set('path', patch.path, !patch.path);
            next.delete('peak');
            next.delete('frame');
          }
          if ('frame' in patch) {
            set('frame', patch.frame, patch.frame === 1);
          }
          if ('count' in patch) {
            set('sum', patch.count, patch.count === DEFAULT_SUM);
          }
          if ('selection' in patch) {
            const s = patch.selection;
            set('peak', s && `${s.x},${s.y},${s.w},${s.h}`, !s);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  return { path, frame, count, selection, update };
}

const PREFS_KEY = 'mxcube:dataviewer';
const DEFAULT_PREFS = {
  colorMap: 'Inferno',
  invertColorMap: false,
  scale: ScaleType.Sqrt,
  autoLevel: 'p999',
  showRings: true,
  showIce: false,
  showBeam: true,
  showSpots: false, // ~2 s per 16M frame: on request
  boxSize: 32,
  peakMode: 'surface',
  peakLog: false,
  follow: true,
  theme: 'dark',
};

export function usePrefs() {
  const [prefs, setPrefs] = useState(() => {
    try {
      return {
        ...DEFAULT_PREFS,
        ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'),
      };
    } catch {
      return DEFAULT_PREFS;
    }
  });
  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);
  const set = useCallback((patch) => setPrefs((p) => ({ ...p, ...patch })), []);
  return [prefs, set];
}

/** Run `load` when `deps` change; ignore results of superseded runs. */
export function useAsync(load, deps) {
  const [state, setState] = useState({
    data: undefined,
    error: undefined,
    loading: false,
  });
  useEffect(() => {
    if (!load) {
      setState({ data: undefined, error: undefined, loading: false });
      return undefined;
    }
    let live = true;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    (async () => {
      try {
        const data = await load();
        if (live) {
          setState({ data, error: undefined, loading: false });
        }
      } catch (error) {
        if (live) {
          setState({ data: undefined, error, loading: false });
        }
      }
    })();
    return () => {
      live = false;
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}
