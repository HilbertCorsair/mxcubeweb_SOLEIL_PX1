import React, { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';

import { serverIO } from '../../serverIO';
import { CLASSES, fetchModel } from './model';
import Scene from './Scene';
import styles from './Reconstruction.module.css';

const BARS = [1, 2, 5, 10, 20, 50, 100, 200, 500]; // µm

/** The last version of the model, fetched again each time there is a new one. */
function useModel() {
  const [state, setState] = useState({ model: null, error: null, busy: true });
  useEffect(() => {
    const abort = new AbortController();
    let running = false;
    let again = false;
    async function load() {
      if (running) {
        again = true; // the newest one only, once this one is here
        return;
      }
      running = true;
      try {
        const model = await fetchModel(abort.signal);
        setState({ model, error: null, busy: false });
      } catch (error) {
        if (!abort.signal.aborted) {
          setState((last) => ({ ...last, error: error.message, busy: false }));
        }
      }
      running = false;
      if (again && !abort.signal.aborted) {
        again = false;
        load();
      }
    }
    load();
    const socket = serverIO.hwrSocket;
    socket?.on('reconstruction_changed', load);
    socket?.on('connect', load);
    return () => {
      abort.abort();
      socket?.off('reconstruction_changed', load);
      socket?.off('connect', load);
    };
  }, []);
  return state;
}

function fixed(value, digits = 1) {
  return Number.isFinite(value) ? value.toFixed(digits) : '–';
}

function ScaleBar({ scale }) {
  const length = BARS.filter((um) => um * scale < 160).pop() || BARS[0];
  return (
    <div className={styles.scale}>
      <span style={{ width: length * scale }} />
      {length} µm
    </div>
  );
}

const COLUMNS = [
  ['Zoom', 'The zoom the turn was made at', (f) => f.zoom || '–'],
  ['Voxel', 'µm, the size of a voxel', (f) => fixed(f.voxel_um)],
  [
    'Sharp',
    'µm, the width of the sharpest edges: what the optics tell apart',
    (f) => fixed(f.sharpness_um),
  ],
  [
    'Circle',
    'µm, the radius of the circle the crystal described during the turn',
    (f) => fixed(f.circle_um),
  ],
  [
    'kbit',
    'The information the turn added to the model',
    (f) => fixed(f.bits_gained / 1000, 0),
  ],
  [
    'Sure',
    'The voxels whose class is more than 90 % probable',
    (f) => `${fixed(100 * f.known, 0)} %`,
  ],
];

function Figures({ figures }) {
  return (
    <table className={styles.figures}>
      <thead>
        <tr>
          {COLUMNS.map(([name, title]) => (
            <th key={name} title={title}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {figures.map((f, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <tr key={i}>
            {COLUMNS.map(([name, , value]) => (
              <td key={name}>{value(f)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Reconstruction() {
  const { model, error, busy } = useModel();
  const omega = useSelector(
    (state) => state.beamline.hardwareObjects['diffractometer.phi']?.value,
  );
  const [shown, setShown] = useState(() =>
    Object.fromEntries(
      Object.entries(CLASSES).map(([name, { opacity }]) => [name, opacity]),
    ),
  );
  const [least, setLeast] = useState(0.5);
  const [grey, setGrey] = useState(false);
  const [follow, setFollow] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [scale, setScale] = useState(1);
  const header = model?.header;
  // The view fits the loop and its crystal; it does not jump at each version
  const fit = useRef(800);

  const counts = {};
  header?.classes.forEach((name) => {
    counts[name] = model.parts[name].position.length / 3;
  });

  return (
    <div className={`${styles.app} fill-viewport`}>
      <div className={styles.stage}>
        {model ? (
          <>
            <Scene
              model={model}
              shown={shown}
              least={least}
              grey={grey}
              omega={follow ? Number(omega) || 0 : 0}
              follow={follow}
              fit={fit.current}
              resetKey={resetKey}
              onScale={setScale}
            />
            <ScaleBar scale={scale} />
          </>
        ) : (
          <p className={styles.empty}>
            {busy
              ? 'Loading the model…'
              : error ||
                'No model yet. It is drawn from the first turn of the next automatic centring.'}
          </p>
        )}
      </div>
      <aside className={styles.side}>
        <h2>{header?.sample || 'Mounted sample'}</h2>
        {model && error && <p className={styles.warning}>{error}</p>}

        <section>
          <h3>What is drawn</h3>
          {Object.entries(CLASSES).map(([name, { label, color }]) => (
            <label key={name} className={styles.part}>
              <i style={{ background: color }} />
              <span>{label}</span>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={shown[name]}
                aria-label={`Opacity of: ${label}`}
                onChange={(evt) =>
                  setShown({ ...shown, [name]: Number(evt.target.value) })
                }
              />
              <output>{(counts[name] || 0).toLocaleString('en')}</output>
            </label>
          ))}
          <label className={styles.part}>
            <i />
            <span>At least sure by</span>
            <input
              type="range"
              min="0.2"
              max="0.95"
              step="0.05"
              value={least}
              onChange={(evt) => setLeast(Number(evt.target.value))}
            />
            <output>{Math.round(100 * least)} %</output>
          </label>
        </section>

        <section className={styles.buttons}>
          <button
            type="button"
            aria-pressed={grey}
            onClick={() => setGrey(!grey)}
          >
            Camera greys
          </button>
          <button
            type="button"
            aria-pressed={follow}
            onClick={() => setFollow(!follow)}
          >
            As the camera sees it
          </button>
          <button type="button" onClick={() => setResetKey(resetKey + 1)}>
            Reset view
          </button>
        </section>
        {follow && (
          <p className={styles.note}>
            Turning with omega: {fixed(Number(omega))}°
          </p>
        )}

        {header && (
          <section>
            <h3>What each turn told</h3>
            <Figures figures={header.figures} />
            <p className={styles.note}>
              {header.crystal
                ? `Crystal known within ${fixed(
                    1000 * header.crystal.error,
                  )} µm.`
                : 'No crystal told apart yet.'}{' '}
              The line is the omega axis, the cross the reference point.
            </p>
          </section>
        )}
      </aside>
    </div>
  );
}
