/* eslint-disable react/no-unknown-property -- three.js elements (react-three-fiber) take three.js props */
import { INTERPOLATORS } from '@h5web/lib';
import { Canvas, extend, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Object3D,
  PlaneGeometry,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';

import { dataApi } from './api';
import styles from './DataViewer.module.css';
import { dSpacing, fmtCounts, fmtD } from './geometry';

extend({ OrbitControls });

const SIDE = 10; // world units across the box
const HEIGHT = 5.5; // world units for the tallest pixel
const MODES = [
  ['surface', 'Surface'],
  ['wire', 'Mesh'],
  ['bars', 'Bars'],
];

function boxStats(px) {
  const finite = [...px.data].filter(Number.isFinite);
  finite.sort((a, b) => a - b);
  const background =
    finite.length > 0 ? finite[Math.floor(finite.length * 0.3)] : 0;
  let peak = -Infinity;
  let sum = 0;
  let mx = 0;
  let my = 0;
  let mxx = 0;
  let myy = 0;
  for (let r = 0; r < px.rows; r += 1) {
    for (let c = 0; c < px.cols; c += 1) {
      const raw = px.data[r * px.cols + c];
      if (Number.isFinite(raw)) {
        peak = Math.max(peak, raw);
        const w = Math.max(0, raw - background);
        sum += w;
        mx += w * c;
        my += w * r;
        mxx += w * c * c;
        myy += w * r * r;
      }
    }
  }
  let fwhm;
  if (sum > 0) {
    const vx = mxx / sum - (mx / sum) ** 2;
    const vy = myy / sum - (my / sum) ** 2;
    fwhm = 2.3548 * Math.sqrt(Math.max(0, (vx + vy) / 2));
  }
  return { peak, background, integrated: sum, fwhm };
}

/** Height (0..1) of a count, linear or log, against the box range. */
function heightFn(lo, hi, log) {
  if (log) {
    const l0 = Math.log1p(Math.max(0, lo));
    const l1 = Math.log1p(Math.max(0, hi));
    return (v) => (l1 > l0 ? (Math.log1p(Math.max(0, v)) - l0) / (l1 - l0) : 0);
  }
  return (v) => (hi > lo ? (v - lo) / (hi - lo) : 0);
}

function Controls({ resetKey }) {
  const { camera, gl } = useThree();
  const ref = useRef();
  useFrame(() => ref.current && ref.current.update());
  useEffect(() => {
    camera.position.set(11, 10.5, 14);
    if (ref.current) {
      ref.current.target.set(0, 1.2, 0);
      ref.current.update();
    }
  }, [camera, resetKey]);
  return (
    <orbitControls
      ref={ref}
      args={[camera, gl.domElement]}
      enableDamping
      maxPolarAngle={Math.PI / 2.05}
    />
  );
}

// eslint-disable-next-line react/no-multi-comp
function Surface({ px, mode, log, colorMap, invert }) {
  const { rows, cols, data } = px;
  const geometry = useMemo(
    () => new PlaneGeometry(SIDE, (SIDE * rows) / cols, cols - 1, rows - 1),
    [rows, cols],
  );
  const bars = useRef();

  const [lo, hi] = useMemo(() => {
    let a = Infinity;
    let b = -Infinity;
    data.forEach((v) => {
      if (Number.isFinite(v)) {
        a = Math.min(a, v);
        b = Math.max(b, v);
      }
    });
    return [Number.isFinite(a) ? a : 0, Number.isFinite(b) ? b : 1];
  }, [data]);

  const colours = useMemo(() => {
    const interp = INTERPOLATORS[colorMap];
    const h = heightFn(lo, hi, log);
    const out = new Float32Array(rows * cols * 3);
    const col = new Color();
    for (let i = 0; i < rows * cols; i += 1) {
      const t = Number.isFinite(data[i]) ? h(data[i]) : 0;
      col.setStyle(interp(invert ? 1 - t : 0.08 + 0.92 * t));
      col.toArray(out, i * 3);
    }
    return out;
  }, [data, rows, cols, lo, hi, log, colorMap, invert]);

  // plane vertices are laid out row by row from the top edge, like the data
  useLayoutEffect(() => {
    if (mode === 'bars') {
      return;
    }
    const h = heightFn(lo, hi, log);
    const pos = geometry.attributes.position;
    for (let i = 0; i < rows * cols; i += 1) {
      pos.setZ(i, Number.isFinite(data[i]) ? h(data[i]) * HEIGHT : 0);
    }
    pos.needsUpdate = true;
    geometry.setAttribute('color', new BufferAttribute(colours, 3));
    geometry.computeVertexNormals();
  }, [geometry, data, rows, cols, lo, hi, log, colours, mode]);

  useLayoutEffect(() => {
    if (mode !== 'bars' || !bars.current) {
      return;
    }
    const h = heightFn(lo, hi, log);
    const dummy = new Object3D();
    const cell = SIDE / cols;
    const col = new Color();
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const i = r * cols + c;
        const z = Math.max(
          0.02,
          (Number.isFinite(data[i]) ? h(data[i]) : 0) * HEIGHT,
        );
        dummy.position.set(
          (c - (cols - 1) / 2) * cell,
          ((rows - 1) / 2 - r) * cell,
          z / 2,
        );
        dummy.scale.set(cell * 0.86, cell * 0.86, z);
        dummy.updateMatrix();
        bars.current.setMatrixAt(i, dummy.matrix);
        bars.current.setColorAt(i, col.fromArray(colours, i * 3));
      }
    }
    bars.current.instanceMatrix.needsUpdate = true;
    if (bars.current.instanceColor) {
      bars.current.instanceColor.needsUpdate = true;
    }
  }, [mode, data, rows, cols, lo, hi, log, colours]);

  const outline = useMemo(() => {
    const hx = SIDE / 2;
    const hy = (SIDE * rows) / cols / 2;
    const g = new BufferGeometry();
    g.setAttribute(
      'position',
      new Float32BufferAttribute(
        [-hx, -hy, 0, hx, -hy, 0, hx, hy, 0, -hx, hy, 0],
        3,
      ),
    );
    return g;
  }, [rows, cols]);

  return (
    <group rotation={[-Math.PI / 2, 0, 0]}>
      {mode === 'bars' ? (
        <instancedMesh
          key={`${rows}x${cols}`}
          ref={bars}
          args={[null, null, rows * cols]}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial roughness={0.55} metalness={0.05} />
        </instancedMesh>
      ) : (
        <mesh geometry={geometry}>
          <meshStandardMaterial
            vertexColors
            wireframe={mode === 'wire'}
            roughness={0.5}
            metalness={0.05}
            side={2}
          />
        </mesh>
      )}
      {/* footprint of the box on the detector plane */}
      <lineLoop geometry={outline}>
        <lineBasicMaterial color="#4cc9f0" transparent opacity={0.6} />
      </lineLoop>
      <gridHelper
        args={[SIDE * 1.6, 16, '#2c3644', '#1c232d']}
        rotation={[Math.PI / 2, 0, 0]}
        position={[0, 0, -0.01]}
      />
    </group>
  );
}

// eslint-disable-next-line react/no-multi-comp
export default function PeakView(props) {
  const { meta, frame, count, selection, prefs, setPrefs, onClose } = props;
  const [rock, setRock] = useState(0); // frame offset for rocking through the peak
  const [px, setPx] = useState(null);
  const [error, setError] = useState(null);
  const [resetKey, setResetKey] = useState(0);

  useEffect(() => setRock(0), [selection, frame]);

  const shownFrame = Math.min(meta.nframes, Math.max(1, frame + rock));
  useEffect(() => {
    if (!selection) {
      return undefined;
    }
    const ctrl = new AbortController();
    const { x, y, w, h } = selection;
    (async () => {
      try {
        const p = await dataApi.roi(
          meta.path,
          shownFrame,
          count,
          x,
          y,
          w,
          h,
          ctrl.signal,
        );
        setPx(p);
        setError(null);
      } catch (error_) {
        if (error_.name !== 'AbortError') {
          setError(error_.message);
        }
      }
    })();
    return () => ctrl.abort();
  }, [meta.path, shownFrame, count, selection]);

  const stats = useMemo(() => (px ? boxStats(px) : null), [px]);

  if (!selection) {
    return (
      <section className={`${styles.panel} ${styles.peakEmpty}`}>
        <div className={styles.emptyTitle}>3D peak view</div>
        <p>
          Drag over the image to choose an area, or click a spot, to see its
          intensities in 3D.
        </p>
      </section>
    );
  }

  const d = dSpacing(
    meta,
    selection.x + selection.w / 2,
    selection.y + selection.h / 2,
  );
  return (
    <section className={styles.peak}>
      <header className={styles.peakHead}>
        <div>
          <div className={styles.peakTitle}>
            Area at{' '}
            <b>
              {selection.x}, {selection.y}
            </b>
          </div>
          <div className={styles.peakSub}>
            {fmtD(d)} Å · #{shownFrame}
            {count > 1 ? `–${shownFrame + count - 1}` : ''} · {selection.w}×
            {selection.h} px
          </div>
        </div>
        <div className={styles.peakActions}>
          <div className={styles.seg} aria-label="3D style">
            {MODES.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={prefs.peakMode === value ? styles.on : undefined}
                onClick={() => setPrefs({ peakMode: value })}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`${styles.chip} ${prefs.peakLog ? styles.on : ''}`}
            onClick={() => setPrefs({ peakLog: !prefs.peakLog })}
          >
            log
          </button>
          <span className={styles.spacer} />
          <button
            type="button"
            className={styles.iconBtn}
            title="Reset view"
            onClick={() => setResetKey((k) => k + 1)}
          >
            ⟲
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            title="Close"
            onClick={onClose}
          >
            ✕
          </button>
        </div>
      </header>

      <div className={styles.peakCanvas}>
        {px && (
          <Canvas camera={{ position: [11, 10.5, 14], fov: 36 }} dpr={[1, 2]}>
            <color attach="background" args={['#07090c']} />
            <hemisphereLight args={['#dfe9ff', '#1a1208', 0.9]} />
            <directionalLight position={[6, 12, 4]} intensity={1.6} />
            <Surface
              px={px}
              mode={prefs.peakMode}
              log={prefs.peakLog}
              colorMap={prefs.colorMap}
              invert={prefs.invertColorMap}
            />
            <Controls resetKey={resetKey} />
          </Canvas>
        )}
        {error && <div className={styles.peakError}>{error}</div>}
      </div>

      {stats && (
        <dl className={styles.stats4}>
          <div>
            <dt>Peak</dt>
            <dd>{fmtCounts(stats.peak)}</dd>
          </div>
          <div>
            <dt>Background</dt>
            <dd>{fmtCounts(stats.background)}</dd>
          </div>
          <div>
            <dt>Integrated</dt>
            <dd>{fmtCounts(Math.round(stats.integrated))}</dd>
          </div>
          <div>
            <dt>FWHM</dt>
            <dd>{stats.fwhm ? `${stats.fwhm.toFixed(1)} px` : '—'}</dd>
          </div>
        </dl>
      )}

      <label className={styles.rock}>
        <span>Rocking</span>
        <input
          type="range"
          aria-label="Rocking: frames before or after"
          min={-Math.min(5, frame - 1)}
          max={Math.min(5, meta.nframes - frame)}
          value={rock}
          onChange={(e) => setRock(Number(e.target.value))}
        />
        <b>{rock > 0 ? `+${rock}` : rock}</b>
      </label>
    </section>
  );
}
