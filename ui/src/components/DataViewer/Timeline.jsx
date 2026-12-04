import { useEffect, useRef, useState } from 'react';

import styles from './DataViewer.module.css';

const SUMS = [1, 2, 5, 10, 20];

/** Frame scrubber with play, keyboard stepping and the number of frames summed. */
export default function Timeline(props) {
  const { meta, frame, count, setFrame, setCount, live, follow, setFollow } =
    props;
  const [playing, setPlaying] = useState(false);
  const last = meta.nframes;
  const frameRef = useRef(frame);
  frameRef.current = frame;

  useEffect(() => {
    if (!playing) {
      return undefined;
    }
    const t = globalThis.setInterval(() => {
      const f = frameRef.current;
      setFrame(f + count > last ? 1 : f + count);
    }, 600);
    return () => globalThis.clearInterval(t);
  }, [playing, count, last, setFrame]);

  useEffect(() => {
    function key(e) {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) {
        return;
      }
      const f = frameRef.current;
      const step = e.shiftKey ? 10 : 1;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        setFrame(Math.min(last, f + step));
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        setFrame(Math.max(1, f - step));
      }
    }
    globalThis.addEventListener('keydown', key);
    return () => globalThis.removeEventListener('keydown', key);
  }, [last, setFrame]);

  const omega =
    meta.omega_start !== null && meta.omega_step !== null
      ? meta.omega_start + (frame - 1) * meta.omega_step
      : null;
  const written = live ? Math.min(last, live.last) : last;

  return (
    <footer className={styles.timeline}>
      <div className={styles.transport}>
        <button
          type="button"
          className={styles.iconBtn}
          title="Previous (←)"
          onClick={() => setFrame(Math.max(1, frame - 1))}
        >
          ‹
        </button>
        <button
          type="button"
          className={styles.play}
          title="Play"
          onClick={() => setPlaying(!playing)}
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <button
          type="button"
          className={styles.iconBtn}
          title="Next (→)"
          onClick={() => setFrame(Math.min(last, frame + 1))}
        >
          ›
        </button>
      </div>

      <div className={styles.scrub}>
        <div className={styles.track} aria-hidden>
          <div
            className={styles.trackWritten}
            style={{ width: `${(100 * written) / last}%` }}
          />
        </div>
        <input
          type="range"
          min={1}
          max={last}
          value={frame}
          aria-label="Frame"
          onChange={(e) => setFrame(Number(e.target.value))}
        />
      </div>

      <div className={styles.frameReadout}>
        <div className={styles.frameNum}>
          <input
            type="number"
            min={1}
            max={last}
            value={frame}
            aria-label="Frame number"
            onChange={(e) =>
              setFrame(Math.min(last, Math.max(1, Number(e.target.value) || 1)))
            }
          />
          <span>/ {last}</span>
        </div>
        <div className={styles.frameSub}>
          {omega !== null ? `ω ${omega.toFixed(2)}°` : ' '}
        </div>
      </div>

      <label className={styles.sum}>
        <span>Sum</span>
        <select
          value={count}
          onChange={(e) => setCount(Number(e.target.value))}
        >
          {SUMS.filter((s) => s <= last).map((s) => (
            <option key={s} value={s}>
              {s === 1 ? '1 frame' : `${s} frames`}
            </option>
          ))}
        </select>
      </label>

      <button
        type="button"
        className={`${styles.liveBtn} ${follow ? styles.on : ''}`}
        title="Jump to each new frame the detector writes"
        onClick={() => setFollow(!follow)}
      >
        <span
          className={styles.liveDot}
          data-active={live ? true : undefined}
        />
        Follow live
      </button>
    </footer>
  );
}
