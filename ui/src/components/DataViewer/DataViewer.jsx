import '@h5web/lib/styles.css';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { serverIO } from '../../serverIO';
import { dataApi } from './api';
import DatasetRail from './DatasetRail';
import styles from './DataViewer.module.css';
import ImageStage from './ImageStage';
import Inspector from './Inspector';
import PeakView from './PeakView';
import { useAsync, usePrefs, useViewParams } from './state';
import Timeline from './Timeline';

const LIVE_MIN_INTERVAL = 500; // ms between jumps while following the detector

/** Follow the server's "new data file" announcements during collections. */
function useLive() {
  const [live, setLive] = useState(null);
  useEffect(() => {
    let mounted = true;
    // the last announcement only marks the dataset being written; a page
    // opened on a given frame must not jump until the detector writes again
    (async () => {
      try {
        const ann = await dataApi.live();
        if (mounted && ann) {
          setLive({ ...ann, stale: true });
        }
      } catch {
        // no announcement yet: nothing to follow
      }
    })();
    const socket = serverIO.hwrSocket;
    function onLive(ann) {
      setLive(ann);
    }
    if (socket) {
      socket.on('data_viewer_live', onLive);
    }
    return () => {
      mounted = false;
      if (socket) {
        socket.off('data_viewer_live', onLive);
      }
    };
  }, []);
  return live;
}

// eslint-disable-next-line complexity -- one layout with its empty and error states
export default function DataViewer() {
  const { path, frame, count, selection, update } = useViewParams();
  const [searchParams] = useSearchParams();
  const root = searchParams.get('root');
  const [prefs, setPrefs] = usePrefs();
  const [customDomain, setCustomDomain] = useState(null);
  const live = useLive();
  const [railRefresh, setRailRefresh] = useState(0);

  const meta = useAsync(path ? () => dataApi.meta(path) : null, [path]);
  const hist = useAsync(
    path ? () => dataApi.histogram(path, frame, count) : null,
    [path, frame, count],
  );
  const spots = useAsync(
    path && prefs.showSpots ? () => dataApi.spots(path, frame, count) : null,
    [path, frame, count, prefs.showSpots],
  );

  useEffect(() => setCustomDomain(null), [path]);

  // follow the collection: open the dataset being written and its newest frame
  const lastJump = useRef(0);
  const seenMasters = useRef(new Set());
  useEffect(() => {
    if (!live) {
      return undefined;
    }
    if (!seenMasters.current.has(live.master)) {
      seenMasters.current.add(live.master);
      setRailRefresh((n) => n + 1);
    }
    if (!prefs.follow || live.stale) {
      return undefined;
    }
    function jump() {
      lastJump.current = Date.now();
      // a sum of frames ends on the newest one: the next ones are not written yet
      const newest = Math.max(live.first || 1, live.last - count + 1);
      update(
        live.master === path
          ? { frame: newest }
          : { path: live.master, frame: newest },
      );
    }
    const wait = LIVE_MIN_INTERVAL - (Date.now() - lastJump.current);
    if (wait <= 0) {
      jump();
      return undefined;
    }
    const t = globalThis.setTimeout(jump, wait);
    return () => globalThis.clearTimeout(t);
  }, [live, prefs.follow]); // eslint-disable-line react-hooks/exhaustive-deps

  // colour limits: the user's, else from this frame's histogram percentiles
  const domain = useMemo(() => {
    const p = hist.data && hist.data.p;
    const autoMax =
      p && p[prefs.autoLevel] ? Math.max(p[prefs.autoLevel], 2) : 100;
    const lo = customDomain ? customDomain[0] : 0;
    const hi = customDomain ? customDomain[1] : autoMax;
    return [lo, Math.max(hi, lo + 1)];
  }, [hist.data, customDomain, prefs.autoLevel]);

  const setFrame = useCallback((f) => update({ frame: f }), [update]);
  const setCount = useCallback((c) => update({ count: c }), [update]);
  const select = useCallback((s) => update({ selection: s }), [update]);
  const open = useCallback((p) => update({ path: p }), [update]);

  const name = path
    ? path
        .split('/')
        .pop()
        .replace(/_master\.h5$/u, '')
    : null;
  const m = meta.data;
  const liveHere = live && m && live.master === m.path ? live : null;

  let stage;
  if (m) {
    stage = (
      <ImageStage
        meta={m}
        frame={Math.min(frame, m.nframes)}
        count={count}
        following={Boolean(
          prefs.follow && live && !live.stale && live.master === m.path,
        )}
        domain={domain}
        prefs={prefs}
        spots={spots.data}
        selection={selection}
        onSelect={select}
      />
    );
  } else if (meta.loading) {
    stage = (
      <div className={`${styles.stage} ${styles.stageEmpty}`}>
        <div className={styles.loader} />
      </div>
    );
  } else {
    stage = (
      <div className={`${styles.stage} ${styles.stageEmpty}`}>
        <div className={styles.empty}>
          <div className={styles.emptyTitle}>
            {meta.error ? 'Cannot open this dataset' : 'Choose a dataset'}
          </div>
          <p>
            {meta.error
              ? meta.error.message
              : 'Pick a dataset on the left. While a collection runs, “Follow live” shows each new frame.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.app} data-theme={prefs.theme}>
      <header className={styles.topbar}>
        <div className={styles.crumbs} title={path || ''}>
          {name ? (
            <>
              <b>{name}</b>
              <span className={styles.muted}>
                {path.split('/').slice(-3, -1).join(' / ')}
              </span>
            </>
          ) : (
            <span className={styles.muted}>No dataset open</span>
          )}
        </div>
        <div className={styles.topActions}>
          {m && (
            <span className={styles.pill}>
              {m.nframes} frames · {m.nx}×{m.ny}
            </span>
          )}
          <button
            type="button"
            className={styles.iconBtn}
            title="Theme"
            onClick={() =>
              setPrefs({ theme: prefs.theme === 'dark' ? 'light' : 'dark' })
            }
          >
            {prefs.theme === 'dark' ? '☀' : '☾'}
          </button>
        </div>
      </header>

      <DatasetRail
        root={root}
        path={path}
        livePath={live && live.master}
        refresh={railRefresh}
        onOpen={open}
      />

      <main className={styles.centre}>
        {stage}
        {m && (
          <Timeline
            meta={m}
            frame={Math.min(frame, m.nframes)}
            count={count}
            setFrame={setFrame}
            setCount={setCount}
            live={liveHere}
            follow={prefs.follow}
            setFollow={(b) => setPrefs({ follow: b })}
          />
        )}
      </main>

      {m && (
        <aside className={styles.side}>
          <PeakView
            meta={m}
            frame={Math.min(frame, m.nframes)}
            count={count}
            selection={selection}
            prefs={prefs}
            setPrefs={setPrefs}
            onClose={() => select(null)}
          />
          <Inspector
            meta={m}
            hist={hist.data}
            domain={domain}
            customDomain={customDomain}
            setCustomDomain={setCustomDomain}
            prefs={prefs}
            setPrefs={setPrefs}
          />
        </aside>
      )}
    </div>
  );
}
