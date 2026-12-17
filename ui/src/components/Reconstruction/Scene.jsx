import { Canvas, extend, useFrame, useThree } from '@react-three/fiber';
import React, { useEffect, useMemo, useRef } from 'react';
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  ShaderMaterial,
  Vector3,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';

import { CLASSES } from './model';

extend({ OrbitControls });

const DISTANCE = 5000; // µm, the camera from the reference point

// Each voxel is a square facing the camera, as big as the voxel, lit as the
// surface it is on. The camera is orthographic, as the microscope is
const VERTEX = `
  attribute vec3 look; // probability, grey, size
  uniform float scale; // pixels per µm
  varying float light;
  varying vec2 seen;
  void main() {
    vec3 n = normalMatrix * normal;
    float facing = length(n) > 0.1 ? abs(normalize(n).z) : 0.6;
    float side = length(n) > 0.1 ? normalize(n).y : 0.0;
    light = 0.35 + 0.55 * facing + 0.12 * side;
    seen = look.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = max(1.0, 1.5 * look.z * scale);
  }
`;
const FRAGMENT = `
  uniform vec3 color;
  uniform float opacity;
  uniform float least;
  uniform bool grey;
  varying float light;
  varying vec2 seen;
  void main() {
    if (seen.x < least) discard;
    vec3 base = grey ? vec3(seen.y) : color * light;
    gl_FragColor = vec4(base, opacity);
  }
`;

function Part({ name, part, opacity, least, grey }) {
  const { camera, gl } = useThree();
  const geometry = useMemo(() => {
    const g = new BufferGeometry();
    ['position', 'normal', 'look'].forEach((key) => {
      g.setAttribute(key, new Float32BufferAttribute(part[key], 3));
    });
    return g;
  }, [part]);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          scale: { value: 1 },
          color: { value: new Color(CLASSES[name].color) },
          opacity: { value: 1 },
          least: { value: 0 },
          grey: { value: false },
        },
      }),
    [name],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    const solid = opacity >= 1;
    material.uniforms.opacity.value = opacity;
    material.uniforms.least.value = least;
    material.uniforms.grey.value = grey;
    material.transparent = !solid;
    material.depthWrite = solid;
    material.needsUpdate = true;
  }, [material, opacity, least, grey]);
  useFrame(() => {
    material.uniforms.scale.value = camera.zoom * gl.getPixelRatio();
  });
  return (
    <points
      geometry={geometry}
      material={material}
      renderOrder={opacity >= 1 ? 0 : 1}
      frustumCulled={false}
    />
  );
}

/** The omega axis, with a cross at the reference point. */
function Axis({ length }) {
  const geometry = useMemo(() => {
    const g = new BufferGeometry();
    const r = 12;
    // prettier-ignore
    const ends = [
      -length, 0, 0, length, 0, 0,
      0, -r, 0, 0, r, 0,
      0, 0, -r, 0, 0, r,
    ];
    g.setAttribute('position', new Float32BufferAttribute(ends, 3));
    return g;
  }, [length]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry} renderOrder={2}>
      <lineBasicMaterial color="#e6eaf0" depthTest={false} transparent />
    </lineSegments>
  );
}

function Controls({ follow, fit, resetKey, onScale }) {
  const { camera, gl, size } = useThree();
  const ref = useRef();
  const shown = useRef(0);
  // Before the first picture, and when the view is asked again
  useEffect(() => {
    camera.zoom = size.width / fit;
    if (follow) {
      camera.position.set(0, 0, DISTANCE);
    } else {
      camera.position.copy(
        new Vector3(0.25, 0.35, 1).normalize().multiplyScalar(DISTANCE),
      );
    }
    camera.up.set(0, 1, 0);
    camera.updateProjectionMatrix();
    ref.current.target.set(0, 0, 0);
    ref.current.update();
    // The size of the window does not change the view
  }, [camera, follow, fit, resetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame(() => {
    ref.current.update();
    if (camera.zoom !== shown.current) {
      shown.current = camera.zoom;
      onScale(camera.zoom);
    }
  });
  return (
    <orbitControls
      ref={ref}
      args={[camera, gl.domElement]}
      enableRotate={!follow}
    />
  );
}

export default function Scene({ model, shown, least, grey, omega, ...view }) {
  const { header, parts } = model;
  const turn = (omega * Math.PI) / 180;
  return (
    <Canvas
      orthographic
      dpr={[1, 2]}
      camera={{ near: 1, far: 2 * DISTANCE, position: [0, 0, DISTANCE] }}
    >
      <group rotation={[turn, 0, 0]}>
        {header.classes.map(
          (name) =>
            CLASSES[name] &&
            shown[name] > 0 &&
            parts[name].position.length > 0 && (
              <Part
                key={name}
                name={name}
                part={parts[name]}
                opacity={shown[name]}
                least={least}
                grey={grey}
              />
            ),
        )}
        <Axis length={1200} />
      </group>
      <Controls {...view} />
    </Canvas>
  );
}
