import { INTERPOLATORS, ScaleType } from '@h5web/lib';
import { useRef } from 'react';

import styles from './DataViewer.module.css';
import { edgeResolution, fmtCounts, fmtD } from './geometry';

const MAPS = [
  'Inferno',
  'Viridis',
  'Magma',
  'Greys',
  'Turbo',
  'Cividis',
  'YlOrRd',
  'RdBu',
];
const SCALES = [
  [ScaleType.Linear, 'Lin'],
  [ScaleType.Sqrt, '√'],
  [ScaleType.Log, 'Log'],
  [ScaleType.SymLog, 'SymLog'],
];
const AUTO_LEVELS = [
  ['p90', 'Auto 90%'],
  ['p99', 'Auto 99%'],
  ['p999', 'Auto 99.9%'],
];

function gradient(map, invert) {
  const f = INTERPOLATORS[map];
  const stops = Array.from({ length: 9 }, (_, i) =>
    f(invert ? 1 - i / 8 : i / 8),
  );
  return `linear-gradient(90deg, ${stops.join(',')})`;
}

/** Log-x histogram of the frame with two draggable colour limits. */
function LevelHistogram({ hist, domain, onChange }) {
  const ref = useRef(null);
  const { edges, counts } = hist;
  if (edges.length === 0) {
    return <div className={styles.muted}>No signal in this frame.</div>;
  }
  const lo = Math.log10(edges[0]);
  const hi = Math.log10(edges[edges.length - 1]);
  const W = 260;
  const H = 70;
  function xOf(v) {
    return ((Math.log10(Math.max(v, edges[0])) - lo) / (hi - lo)) * W;
  }
  function vOf(x) {
    return 10 ** (lo + (Math.min(W, Math.max(0, x)) / W) * (hi - lo));
  }
  const maxC = Math.log10(Math.max(...counts) + 1);
  const bw = W / counts.length;

  function drag(which) {
    return (e) => {
      const svg = ref.current;
      if (!svg) {
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      function move(ev) {
        const box = svg.getBoundingClientRect();
        const v = vOf(((ev.clientX - box.left) / box.width) * W);
        onChange(
          which === 0
            ? [Math.min(v, domain[1] * 0.99), domain[1]]
            : [domain[0], Math.max(v, domain[0] * 1.01)],
        );
      }
      function up() {
        globalThis.removeEventListener('pointermove', move);
        globalThis.removeEventListener('pointerup', up);
      }
      globalThis.addEventListener('pointermove', move);
      globalThis.addEventListener('pointerup', up);
    };
  }

  return (
    <svg
      ref={ref}
      className={styles.hist}
      viewBox={`0 0 ${W} ${H + 14}`}
      aria-label="Pixel value histogram"
    >
      <rect
        x={xOf(domain[0])}
        width={Math.max(1, xOf(domain[1]) - xOf(domain[0]))}
        y={0}
        height={H}
        className={styles.histWin}
      />
      {counts.map((c, i) => {
        const h = (Math.log10(c + 1) / maxC) * (H - 4);
        return (
          <rect
            key={edges[i]}
            x={i * bw}
            y={H - h}
            width={Math.max(0.5, bw - 0.4)}
            height={h}
            className={styles.histBar}
          />
        );
      })}
      {[0, 1].map((k) => (
        <g
          key={k}
          className={styles.histHandle}
          transform={`translate(${xOf(domain[k])},0)`}
          onPointerDown={drag(k)}
        >
          <line y1={0} y2={H} />
          <rect x={-6} y={H - 2} width={12} height={14} rx={3} />
        </g>
      ))}
    </svg>
  );
}

// eslint-disable-next-line react/no-multi-comp
function Toggle({ label, on, onChange }) {
  return (
    <label className={styles.toggle}>
      <input
        type="checkbox"
        aria-label={label}
        checked={on}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className={styles.switch} aria-hidden />
      {label}
    </label>
  );
}

// eslint-disable-next-line react/no-multi-comp
export default function Inspector(props) {
  const { meta, hist, domain, customDomain, setCustomDomain, prefs, setPrefs } =
    props;
  function setDomain(d) {
    setCustomDomain([Math.round(d[0]), Math.round(d[1])]);
  }

  return (
    <>
      <section className={styles.panel}>
        <h3>Levels</h3>
        {hist && (
          <LevelHistogram hist={hist} domain={domain} onChange={setDomain} />
        )}
        <div className={styles.levelsRow}>
          <label>
            <span>min</span>
            <input
              type="number"
              aria-label="Colour scale minimum"
              value={Math.round(domain[0])}
              onChange={(e) => setDomain([Number(e.target.value), domain[1]])}
            />
          </label>
          <label>
            <span>max</span>
            <input
              type="number"
              aria-label="Colour scale maximum"
              value={Math.round(domain[1])}
              onChange={(e) => setDomain([domain[0], Number(e.target.value)])}
            />
          </label>
        </div>
        <div
          className={`${styles.seg} ${styles.segWide}`}
          aria-label="Colour limits"
        >
          {AUTO_LEVELS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={
                !customDomain && prefs.autoLevel === value
                  ? styles.on
                  : undefined
              }
              onClick={() => {
                setPrefs({ autoLevel: value });
                setCustomDomain(null);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className={styles.panel}>
        <h3>Scale</h3>
        <div
          className={`${styles.seg} ${styles.segWide}`}
          aria-label="Colour scale"
        >
          {SCALES.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={prefs.scale === value ? styles.on : undefined}
              onClick={() => setPrefs({ scale: value })}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className={styles.panel}>
        <h3>
          Colour map
          <button
            type="button"
            className={`${styles.chip} ${
              prefs.invertColorMap ? styles.on : ''
            }`}
            onClick={() => setPrefs({ invertColorMap: !prefs.invertColorMap })}
          >
            invert
          </button>
        </h3>
        <div className={styles.maps}>
          {MAPS.map((m) => (
            <button
              key={m}
              type="button"
              title={m}
              className={`${styles.map} ${
                prefs.colorMap === m ? styles.on : ''
              }`}
              style={{ backgroundImage: gradient(m, prefs.invertColorMap) }}
              onClick={() => setPrefs({ colorMap: m })}
            >
              <span>{m}</span>
            </button>
          ))}
        </div>
      </section>

      <section className={styles.panel}>
        <h3>Overlays</h3>
        <Toggle
          label="Resolution rings"
          on={prefs.showRings}
          onChange={(b) => setPrefs({ showRings: b })}
        />
        <Toggle
          label="Ice rings"
          on={prefs.showIce}
          onChange={(b) => setPrefs({ showIce: b })}
        />
        <Toggle
          label="Beam centre"
          on={prefs.showBeam}
          onChange={(b) => setPrefs({ showBeam: b })}
        />
        <Toggle
          label="Spots (display only)"
          on={prefs.showSpots}
          onChange={(b) => setPrefs({ showSpots: b })}
        />
        <label className={styles.slider}>
          <span title="Size of the area a click picks for the 3D view">
            Click box
          </span>
          <input
            type="range"
            aria-label="Click box size"
            min={12}
            max={64}
            step={4}
            value={prefs.boxSize}
            onChange={(e) => setPrefs({ boxSize: Number(e.target.value) })}
          />
          <b>{prefs.boxSize} px</b>
        </label>
      </section>

      <section className={`${styles.panel} ${styles.facts}`}>
        <h3>Dataset</h3>
        <dl>
          <dt>Detector</dt>
          <dd>{meta.detector || '–'}</dd>
          <dt>Size</dt>
          <dd>
            {meta.nx} × {meta.ny}
          </dd>
          <dt>Frames</dt>
          <dd>{meta.nframes}</dd>
          <dt>λ</dt>
          <dd>{meta.wavelength.toFixed(4)} Å</dd>
          <dt>Distance</dt>
          <dd>{meta.distance.toFixed(1)} mm</dd>
          <dt>Beam</dt>
          <dd>
            {meta.beam_x.toFixed(1)}, {meta.beam_y.toFixed(1)}
          </dd>
          <dt>Edge</dt>
          <dd>{fmtD(edgeResolution(meta))} Å</dd>
          {meta.omega_step !== null && (
            <>
              <dt>Δω</dt>
              <dd>{meta.omega_step.toFixed(2)}°</dd>
            </>
          )}
          {meta.exposure !== null && (
            <>
              <dt>Exposure</dt>
              <dd>{(meta.exposure * 1000).toFixed(1)} ms</dd>
            </>
          )}
          <dt>Overload</dt>
          <dd>{fmtCounts(meta.saturation)}</dd>
        </dl>
      </section>
    </>
  );
}
