import {
  DataToHtml,
  DefaultInteractions,
  HeatmapMesh,
  MouseButton,
  Pan,
  ResetZoomButton,
  SelectionTool,
  SvgElement,
  SvgRect,
  TooltipMesh,
  useCanvasEvent,
  VisCanvas,
} from '@h5web/lib';
import ndarray from 'ndarray';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Vector3 } from 'three';

import { dataApi } from './api';
import styles from './DataViewer.module.css';
import {
  dSpacing,
  fmtCounts,
  fmtD,
  ICE_RINGS,
  ringRadius,
  ringSet,
  twoThetaDeg,
} from './geometry';

const GAP_COLOR = '#0d1117'; // module gaps and masked pixels (NaN)
const AREA_MIN = 3; // px a side: a smaller drag is a click
export const AREA_MAX = 256; // px a side: the 3D view stays fluid

/** An area in detector pixels, whole, inside the detector, AREA_MIN..AREA_MAX a side. */
export function clampArea(a, meta) {
  const w = Math.min(AREA_MAX, Math.max(AREA_MIN, Math.round(a.w)));
  const h = Math.min(AREA_MAX, Math.max(AREA_MIN, Math.round(a.h)));
  return {
    x: Math.min(meta.nx - w, Math.max(0, Math.round(a.x))),
    y: Math.min(meta.ny - h, Math.max(0, Math.round(a.y))),
    w,
    h,
  };
}

function frameLabel(frame, count) {
  return count > 1 ? `#${frame}–${frame + count - 1}` : `#${frame}`;
}

/**
 * The whole frame (or sum) at full resolution, loaded in one request. The
 * image on screen stays until the next one has fully arrived. One request runs
 * at a time; frames asked for meanwhile (scrubbing, live follow) are skipped
 * for the latest one, which loads next.
 */
function useFrameImage(path, frame, count, ahead) {
  const [shown, setShown] = useState(null);
  const [loading, setLoading] = useState(null);
  const [error, setError] = useState(null);
  const job = useRef({ busy: false, wanted: null, mounted: true });
  job.current.ahead = ahead;

  useEffect(() => {
    const j = job.current;
    j.mounted = true;
    return () => {
      j.mounted = false;
    };
  }, []);

  useEffect(() => {
    const j = job.current;
    j.wanted = { path, frame, count, key: `${path}#${frame}+${count}` };
    if (j.busy) {
      return;
    }
    async function load() {
      const want = j.wanted;
      j.busy = true;
      setLoading(want);
      try {
        const img = await dataApi.image(
          want.path,
          want.frame,
          want.count,
          j.ahead,
        );
        if (j.mounted) {
          setShown({
            ...want,
            ...img,
            values: ndarray(img.data, [img.rows, img.cols]),
          });
          setError(null);
        }
      } catch (error_) {
        if (j.mounted) {
          setError(`${frameLabel(want.frame, want.count)}: ${error_.message}`);
        }
      }
      j.busy = false;
      if (!j.mounted) {
        return;
      }
      if (j.wanted.key === want.key) {
        setLoading(null);
      } else {
        load();
      }
    }
    load();
  }, [path, frame, count]);

  return { shown, loading, error };
}

function Readout({ meta, x, y, v }) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= meta.nx || iy >= meta.ny) {
    return undefined;
  }
  const masked = v !== undefined && !Number.isFinite(v);
  const over = !masked && v >= meta.saturation;
  let value = '…';
  if (masked) {
    value = 'masked';
  } else if (v !== undefined) {
    value = fmtCounts(v);
  }
  return (
    <div className={styles.readout}>
      <div className={styles.readoutValue}>
        {value}
        {over && <span className={styles.tagWarn}>overload</span>}
      </div>
      <div className={styles.readoutGrid}>
        <span>x, y</span>
        <b>
          {ix}, {iy}
        </b>
        <span>d</span>
        <b>{fmtD(dSpacing(meta, ix + 0.5, iy + 0.5))} Å</b>
        <span>2θ</span>
        <b>{twoThetaDeg(meta, ix + 0.5, iy + 0.5).toFixed(2)}°</b>
      </div>
    </div>
  );
}

const CLICK_SLOP = 4; // screen px a click may move; more is a drag

/**
 * Click on the image: a box on the nearest spot, or on the click. The browser
 * also sends a click at the end of a drag (a new area, a pan, a box moved),
 * so a click counts only if the pointer stayed where it was pressed.
 */
// eslint-disable-next-line react/no-multi-comp
function PickPeak({ meta, spots, boxSize, press, onSelect }) {
  useCanvasEvent('pointerdown', (evt) => {
    const { clientX, clientY } = evt.sourceEvent;
    // eslint-disable-next-line no-param-reassign -- a ref shared with the box
    press.current = { x: clientX, y: clientY };
  });
  useCanvasEvent('click', (evt) => {
    const p = press.current;
    // eslint-disable-next-line no-param-reassign -- a ref shared with the box
    press.current = null;
    const { clientX, clientY } = evt.sourceEvent;
    if (
      !p ||
      p.onBox ||
      Math.hypot(clientX - p.x, clientY - p.y) > CLICK_SLOP
    ) {
      return;
    }
    if (evt.sourceEvent.detail > 1) {
      return; // second click of a double-click
    }
    const { x, y } = evt.dataPt;
    if (x < 0 || y < 0 || x >= meta.nx || y >= meta.ny) {
      return;
    }
    let best = { x: Math.floor(x), y: Math.floor(y) };
    let bestDist = 12; // px: snap radius
    (spots || []).forEach((s) => {
      const dist = Math.hypot(s.x - x, s.y - y);
      if (dist < bestDist) {
        bestDist = dist;
        best = { x: s.x, y: s.y };
      }
    });
    onSelect(
      clampArea(
        {
          x: best.x - boxSize / 2,
          y: best.y - boxSize / 2,
          w: boxSize,
          h: boxSize,
        },
        meta,
      ),
    );
  });
  return null;
}

/** A drawn selection as an area in detector pixels. */
function toArea(sel) {
  const [p0, p1] = sel.data;
  return {
    x: Math.min(p0.x, p1.x),
    y: Math.min(p0.y, p1.y),
    w: Math.abs(p1.x - p0.x),
    h: Math.abs(p1.y - p0.y),
  };
}

/** Plain drag on the image: draw a new area for the 3D view. */
// eslint-disable-next-line react/no-multi-comp
function DrawArea({ meta, onSelect }) {
  return (
    <SelectionTool
      id="PeakArea"
      validate={(sel) => {
        const a = toArea(sel);
        return a.w >= AREA_MIN && a.h >= AREA_MIN;
      }}
      onValidSelection={(sel) => onSelect(clampArea(toArea(sel), meta))}
    >
      {(sel, _raw, isValid) => {
        const a = clampArea(toArea(sel), meta);
        const [h0, h1] = sel.html;
        return (
          <SvgElement>
            <SvgRect coords={sel.html} className={styles.pickDraft} />
            {isValid && (
              <text
                className={styles.pickLabel}
                x={Math.min(h0.x, h1.x)}
                y={Math.min(h0.y, h1.y) - 6}
              >
                {a.w}×{a.h}
                {(a.w === AREA_MAX || a.h === AREA_MAX) && ' (max)'}
              </text>
            )}
          </SvgElement>
        );
      }}
    </SelectionTool>
  );
}

const CORNERS = [
  ['x0y0', 'nwse-resize'],
  ['x1y0', 'nesw-resize'],
  ['x0y1', 'nesw-resize'],
  ['x1y1', 'nwse-resize'],
];

/** Move (drag inside) or resize (drag a corner) an area, in detector pixels. */
function moved(start, role, dx, dy) {
  if (role === 'move') {
    return { ...start, x: start.x + dx, y: start.y + dy };
  }
  let x0 = start.x;
  let y0 = start.y;
  let x1 = start.x + start.w;
  let y1 = start.y + start.h;
  if (role.includes('x0')) {
    x0 += dx;
  } else {
    x1 += dx;
  }
  if (role.includes('y0')) {
    y0 += dy;
  } else {
    y1 += dy;
  }
  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.abs(x1 - x0),
    h: Math.abs(y1 - y0),
  };
}

/**
 * The chosen area, with a body to drag it and corner handles to reshape it.
 * h5web listens for pointers on its canvas area natively, so these listeners
 * are native too and stop the event before it starts a new area or a pan.
 */
// eslint-disable-next-line react/no-multi-comp
function AreaBox({ corners, scale, area, meta, press, onDraft, onCommit }) {
  const ref = useRef(null);
  const latest = useRef();
  latest.current = { scale, area, meta, onDraft, onCommit };

  useEffect(() => {
    const g = ref.current;
    if (!g) {
      return undefined;
    }
    function down(e) {
      const { role } = e.target.dataset;
      if (!role || e.button !== 0) {
        return;
      }
      e.stopPropagation();
      e.preventDefault();
      // the click that follows is not a pick
      // eslint-disable-next-line no-param-reassign -- a ref shared with PickPeak
      press.current = { onBox: true };
      const start = { ...latest.current.area };
      const { clientX, clientY } = e;
      let last = start;
      function move(ev) {
        const { scale: k, meta: m } = latest.current;
        last = clampArea(
          moved(
            start,
            role,
            (ev.clientX - clientX) / k.x,
            (ev.clientY - clientY) / k.y,
          ),
          m,
        );
        latest.current.onDraft(last);
      }
      function up() {
        globalThis.removeEventListener('pointermove', move);
        globalThis.removeEventListener('pointerup', up);
        latest.current.onDraft(null);
        latest.current.onCommit(last);
      }
      globalThis.addEventListener('pointermove', move);
      globalThis.addEventListener('pointerup', up);
    }
    g.addEventListener('pointerdown', down);
    return () => g.removeEventListener('pointerdown', down);
  }, [press]);

  const [b0, b1] = corners;
  const x0 = Math.min(b0.x, b1.x);
  const x1 = Math.max(b0.x, b1.x);
  const y0 = Math.min(b0.y, b1.y);
  const y1 = Math.max(b0.y, b1.y);
  // corner of the area in detector pixels -> corner on screen
  const at = {
    x0: scale.x > 0 ? x0 : x1,
    x1: scale.x > 0 ? x1 : x0,
    y0: scale.y > 0 ? y0 : y1,
    y1: scale.y > 0 ? y1 : y0,
  };
  return (
    <g ref={ref} className={styles.area}>
      <rect
        data-role="move"
        className={styles.pick}
        x={x0}
        y={y0}
        width={x1 - x0}
        height={y1 - y0}
      />
      <text className={styles.pickLabel} x={x0} y={y0 - 6}>
        {area.w}×{area.h}
      </text>
      {CORNERS.map(([role, cursor]) => (
        <rect
          key={role}
          data-role={role}
          className={styles.handle}
          style={{ cursor }}
          x={at[role.slice(0, 2)] - 4.5}
          y={at[role.slice(2)] - 4.5}
          width={9}
          height={9}
        />
      ))}
    </g>
  );
}

// eslint-disable-next-line react/no-multi-comp
function Overlays({ meta, prefs, spots, area, press, onDraft, onCommit }) {
  const rings = useMemo(() => ringSet(meta), [meta]);
  const iceRadii = useMemo(
    () =>
      ICE_RINGS.map((d) => ringRadius(meta, d)).filter((r) => r !== undefined),
    [meta],
  );
  const centre = new Vector3(meta.beam_x, meta.beam_y, 0);
  const onePxX = new Vector3(meta.beam_x + 1, meta.beam_y, 0); // screen scale
  const onePxY = new Vector3(meta.beam_x, meta.beam_y + 1, 0);
  const box = area
    ? [
        new Vector3(area.x, area.y, 0),
        new Vector3(area.x + area.w, area.y + area.h, 0),
      ]
    : [centre, centre];
  const spotPts = (spots || [])
    .slice(0, 400)
    .map((s) => new Vector3(s.x + 0.5, s.y + 0.5, 0));

  return (
    <DataToHtml points={[centre, onePxX, onePxY, box[0], box[1], ...spotPts]}>
      {(c, oneX, oneY, b0, b1, ...pts) => {
        // screen px per detector px, signed (the y axis points down the screen)
        const scale = { x: oneX.x - c.x, y: oneY.y - c.y };
        const k = Math.abs(scale.x);
        return (
          <SvgElement>
            {prefs.showRings &&
              rings.map(({ d, r }) => (
                <g key={d} className={styles.ring}>
                  <circle cx={c.x} cy={c.y} r={r * k} />
                  <text
                    x={c.x + r * k * 0.7071 + 4}
                    y={c.y - r * k * 0.7071 - 4}
                  >
                    {fmtD(d)} Å
                  </text>
                </g>
              ))}
            {prefs.showIce &&
              iceRadii.map((r) => (
                <circle
                  key={r}
                  className={styles.ringIce}
                  cx={c.x}
                  cy={c.y}
                  r={r * k}
                />
              ))}
            {prefs.showBeam && (
              <g className={styles.beam}>
                <line x1={c.x - 9} x2={c.x + 9} y1={c.y} y2={c.y} />
                <line x1={c.x} x2={c.x} y1={c.y - 9} y2={c.y + 9} />
              </g>
            )}
            {pts.map((p) => (
              <circle
                key={`${p.x},${p.y}`}
                className={styles.spot}
                cx={p.x}
                cy={p.y}
                r={Math.max(4.5, 2.5 * k)}
              />
            ))}
            {area && (
              <AreaBox
                corners={[b0, b1]}
                scale={scale}
                area={area}
                meta={meta}
                press={press}
                onDraft={onDraft}
                onCommit={onCommit}
              />
            )}
          </SvgElement>
        );
      }}
    </DataToHtml>
  );
}

// eslint-disable-next-line react/no-multi-comp
export default function ImageStage(props) {
  const { meta, frame, count, following, domain, prefs, spots } = props;
  const { selection, onSelect } = props;
  // following a collection, the next frames are not written yet: no look-ahead
  const { shown, loading, error } = useFrameImage(
    meta.path,
    frame,
    count,
    !following,
  );
  const [draft, setDraft] = useState(null); // area while it is moved or resized
  const press = useRef(null); // where the pointer went down, to tell clicks from drags
  const image = shown && shown.path === meta.path ? shown : null;

  return (
    <div className={styles.stage}>
      <VisCanvas
        abscissaConfig={{ visDomain: [0, meta.nx], isIndexAxis: true }}
        ordinateConfig={{
          visDomain: [0, meta.ny],
          isIndexAxis: true,
          flip: true,
        }}
        aspect="equal"
        showAxes={false}
      >
        <DefaultInteractions pan={false} />
        <Pan id="PanShift" modifierKey="Shift" />
        <Pan id="PanMiddle" button={MouseButton.Middle} />
        <ResetZoomButton />
        {image && (
          <group scale={[1, -1, 1]}>
            <HeatmapMesh
              values={image.values}
              domain={domain}
              scaleType={prefs.scale}
              colorMap={prefs.colorMap}
              invertColorMap={prefs.invertColorMap}
              badColor={GAP_COLOR}
            />
          </group>
        )}
        <TooltipMesh
          renderTooltip={(x, y) => {
            const ix = Math.floor(x);
            const iy = Math.floor(y);
            const v =
              image && ix >= 0 && iy >= 0 && ix < image.cols && iy < image.rows
                ? image.data[iy * image.cols + ix]
                : undefined;
            return <Readout meta={meta} x={x} y={y} v={v} />;
          }}
        />
        <Overlays
          meta={meta}
          prefs={prefs}
          spots={prefs.showSpots ? spots : undefined}
          area={draft || selection}
          press={press}
          onDraft={setDraft}
          onCommit={onSelect}
        />
        <DrawArea meta={meta} onSelect={onSelect} />
        <PickPeak
          meta={meta}
          spots={spots}
          boxSize={prefs.boxSize}
          press={press}
          onSelect={onSelect}
        />
      </VisCanvas>
      {!image && !error && (
        <div className={styles.stageCover}>
          <div className={styles.loader} />
          {loading && (
            <span>Loading {frameLabel(loading.frame, loading.count)}…</span>
          )}
        </div>
      )}
      <div className={styles.stageStatus}>
        {image && loading && (
          <span className={styles.badge}>
            <i className={styles.spinner} />
            Loading {frameLabel(loading.frame, loading.count)}…
          </span>
        )}
        {error && (
          <span className={`${styles.badge} ${styles.badgeBad}`}>{error}</span>
        )}
      </div>
      <div className={styles.stageHint}>
        drag: select area · shift-drag or middle button: pan · wheel: zoom ·
        ctrl-drag: zoom to box
      </div>
    </div>
  );
}
