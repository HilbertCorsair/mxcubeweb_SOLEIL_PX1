// Diffraction geometry for a flat detector normal to the beam.

/** d-spacing (Å) of detector pixel (x, y); Infinity at the beam centre. */
export function dSpacing(meta, x, y) {
  const r = Math.hypot(x - meta.beam_x, y - meta.beam_y) * meta.pixel_size; // mm
  const twoTheta = Math.atan2(r, meta.distance);
  return twoTheta === 0
    ? Infinity
    : meta.wavelength / (2 * Math.sin(twoTheta / 2));
}

export function twoThetaDeg(meta, x, y) {
  const r = Math.hypot(x - meta.beam_x, y - meta.beam_y) * meta.pixel_size;
  return (Math.atan2(r, meta.distance) * 180) / Math.PI;
}

/** Radius in pixels of the ring at resolution d (Å), or undefined if unreachable. */
export function ringRadius(meta, d) {
  const s = meta.wavelength / (2 * d);
  if (s >= 1) {
    return undefined;
  }
  const twoTheta = 2 * Math.asin(s);
  if (twoTheta >= Math.PI / 2) {
    return undefined;
  }
  return (meta.distance * Math.tan(twoTheta)) / meta.pixel_size;
}

/** Resolution at the detector edge closest to the beam (what the whole detector covers). */
export function edgeResolution(meta) {
  const r = Math.min(
    meta.beam_x,
    meta.beam_y,
    meta.nx - meta.beam_x,
    meta.ny - meta.beam_y,
  );
  return dSpacing(meta, meta.beam_x + r, meta.beam_y);
}

/** Ring set from the beam out to the corners: nice d values that fit on the detector. */
export function ringSet(meta) {
  const candidates = [
    20, 10, 6, 4, 3, 2.5, 2, 1.7, 1.5, 1.3, 1.2, 1.1, 1, 0.9, 0.8,
  ];
  const corner = Math.max(
    Math.hypot(meta.beam_x, meta.beam_y),
    Math.hypot(meta.nx - meta.beam_x, meta.ny - meta.beam_y),
  );
  return candidates
    .map((d) => ({ d, r: ringRadius(meta, d) }))
    .filter((x) => x.r !== undefined && x.r > 40 && x.r < corner);
}

export const ICE_RINGS = [
  3.897, 3.669, 3.441, 2.671, 2.249, 2.07, 1.95, 1.92, 1.88, 1.72,
];

export function fmtD(d) {
  if (!Number.isFinite(d)) {
    return '∞';
  }
  return d >= 10 ? d.toFixed(1) : d.toFixed(2);
}

export function fmtCounts(v) {
  if (!Number.isFinite(v)) {
    return '—';
  }
  if (Math.abs(v) >= 1e5) {
    return v.toExponential(2);
  }
  return Number.isInteger(v) ? v.toLocaleString('en-US') : v.toFixed(1);
}
