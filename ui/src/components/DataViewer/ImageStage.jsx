import {
  DataToHtml,
  DefaultInteractions,
  getLayerSizes,
  ResetZoomButton,
  SvgElement,
  TiledHeatmapMesh,
  TiledTooltipMesh,
  TilesApi,
  useCanvasEvent,
  VisCanvas,
} from '@h5web/lib';
import ndarray from 'ndarray';
import React, { useEffect, useMemo } from 'react';
import { Vector3 } from 'three';

import { dataApi } from './api';
import {
  dSpacing,
  fmtCounts,
  fmtD,
  ICE_RINGS,
  ringRadius,
  ringSet,
  twoThetaDeg,
} from './geometry';
import styles from './DataViewer.module.css';

const TILE = { width: 256, height: 256 };
const GAP_COLOR = '#0d1117'; // module gaps and masked pixels (NaN)

/**
 * Tiles of one frame (or sum of frames) at every zoom level, max-binned on the
 * server. h5web 9 renders each tile in its own Suspense boundary, so `get`
 * throws the pending request until the tile has arrived.
 */
class FrameTiles extends TilesApi {
  constructor(path, frame, count, base) {
    super(TILE, getLayerSizes(base, TILE));
    this.path = path;
    this.frame = frame;
    this.count = count;
    this.cache = new Map();
    this.abort = new AbortController(); // aborted when the frame changes
  }

  get(layer, offset) {
    const key = `${layer}:${offset.x}:${offset.y}`;
    const entry = this.cache.get(key);
    if (entry && entry.value) {
      return entry.value;
    }
    if (entry) {
      throw entry.promise;
    }
    const factor = 2 ** (this.baseLayerIndex - layer);
    const size = this.layerSizes[layer];
    const w = Math.min(TILE.width, size.width - offset.x);
    const h = Math.min(TILE.height, size.height - offset.y);
    const created = {};
    created.promise = dataApi
      .tile(
        this.path,
        this.frame,
        this.count,
        factor,
        offset.x,
        offset.y,
        w,
        h,
        this.abort.signal,
      )
      .then(
        (px) => {
          created.value = ndarray(px.data, [px.rows, px.cols]);
        },
        () => {
          // an unreadable tile is drawn as masked rather than breaking the view
          created.value = ndarray(new Float32Array(w * h).fill(Number.NaN), [
            h,
            w,
          ]);
        },
      );
    this.cache.set(key, created);
    throw created.promise;
  }
}

function Readout({ meta, x, y, v }) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= meta.nx || iy >= meta.ny) {
    return undefined;
  }
  const masked = !Number.isFinite(v);
  const over = !masked && v >= meta.saturation;
  return (
    <div className={styles.readout}>
      <div className={styles.readoutValue}>
        {masked ? 'masked' : fmtCounts(v)}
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

/** Click on the image: open the 3D view on the nearest spot, or on the click. */
function PickPeak({ meta, spots, onSelect }) {
  useCanvasEvent('click', (evt) => {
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
    onSelect(best);
  });
  return null;
}

function Overlays({ meta, prefs, spots, selection }) {
  const rings = useMemo(() => ringSet(meta), [meta]);
  const iceRadii = useMemo(
    () =>
      ICE_RINGS.map((d) => ringRadius(meta, d)).filter((r) => r !== undefined),
    [meta],
  );
  const centre = new Vector3(meta.beam_x, meta.beam_y, 0);
  const onePx = new Vector3(meta.beam_x + 1, meta.beam_y, 0); // screen scale
  const half = prefs.boxSize / 2;
  const box = selection
    ? [
        new Vector3(selection.x - half, selection.y - half, 0),
        new Vector3(selection.x + half, selection.y + half, 0),
      ]
    : [centre, centre];
  const spotPts = (spots || [])
    .slice(0, 400)
    .map((s) => new Vector3(s.x + 0.5, s.y + 0.5, 0));

  return (
    <DataToHtml points={[centre, onePx, box[0], box[1], ...spotPts]}>
      {(c, one, b0, b1, ...pts) => {
        const k = Math.abs(one.x - c.x); // screen px per detector px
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
            {selection && (
              <rect
                className={styles.pick}
                x={Math.min(b0.x, b1.x)}
                y={Math.min(b0.y, b1.y)}
                width={Math.abs(b1.x - b0.x)}
                height={Math.abs(b1.y - b0.y)}
              />
            )}
          </SvgElement>
        );
      }}
    </DataToHtml>
  );
}

export default function ImageStage(props) {
  const { meta, frame, count, domain, prefs, spots, selection, onSelect } =
    props;

  const tiles = useMemo(
    () =>
      new FrameTiles(meta.path, frame, count, {
        width: meta.nx,
        height: meta.ny,
      }),
    [meta.path, meta.nx, meta.ny, frame, count],
  );
  // drop the queued tiles of a frame as soon as another one is shown
  useEffect(() => () => tiles.abort.abort(), [tiles]);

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
        <DefaultInteractions />
        <ResetZoomButton />
        <group scale={[1, -1, 1]}>
          <TiledHeatmapMesh
            key={`${meta.path}#${frame}+${count}`}
            api={tiles}
            domain={domain}
            scaleType={prefs.scale}
            colorMap={prefs.colorMap}
            invertColorMap={prefs.invertColorMap}
            badColor={GAP_COLOR} // reaches each tile's HeatmapMesh
            displayLowerResolutions
          />
        </group>
        <TiledTooltipMesh
          renderTooltip={(x, y, v) => <Readout meta={meta} x={x} y={y} v={v} />}
        />
        <Overlays
          meta={meta}
          prefs={prefs}
          spots={prefs.showSpots ? spots : undefined}
          selection={selection}
        />
        <PickPeak meta={meta} spots={spots} onSelect={onSelect} />
      </VisCanvas>
    </div>
  );
}
