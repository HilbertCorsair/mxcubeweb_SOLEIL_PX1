import { ScaleType } from '@h5web/lib';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

// What is shown lives in the URL (?path=&frame=&sum=&peak=x,y) so MXCuBE can
// link to a frame and a reload keeps the view; how it is shown is a per-browser
// preference in localStorage.

export function useViewParams() {
  const [params, setParams] = useSearchParams();
  const path = params.get('path');
  const frame = Math.max(1, Number(params.get('frame')) || 1);
  const count = Math.max(1, Number(params.get('sum')) || 1);
  const peakMatch = (params.get('peak') || '').match(/^(\d+),(\d+)$/u);
  const peakX = peakMatch ? Number(peakMatch[1]) : null;
  const peakY = peakMatch ? Number(peakMatch[2]) : null;
  const selection = useMemo(
    () => (peakX === null ? null : { x: peakX, y: peakY }),
    [peakX, peakY],
  );

  const update = useCallback(
    (patch) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const set = (key, value, isDefault) => {
            if (value === null || value === undefined || isDefault) {
              next.delete(key);
            } else {
              next.set(key, String(value));
            }
          };
          if ('path' in patch) {
            set('path', patch.path, !patch.path);
            next.delete('peak');
            next.delete('frame');
          }
          if ('frame' in patch) {
            set('frame', patch.frame, patch.frame === 1);
          }
          if ('count' in patch) {
            set('sum', patch.count, patch.count === 1);
          }
          if ('selection' in patch) {
            const s = patch.selection;
            set('peak', s && `${s.x},${s.y}`, !s);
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
    load().then(
      (data) => live && setState({ data, error: undefined, loading: false }),
      (error) => live && setState({ data: undefined, error, loading: false }),
    );
    return () => {
      live = false;
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}
