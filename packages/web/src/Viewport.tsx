import { Edges, Grid, OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import type { TypeRef } from "@space-model/core";
import { useState } from "react";
import type { PartView, Spot } from "./scene.js";

interface Props {
  parts: readonly PartView[];
  spots: readonly Spot[];
  /** Keys of spots where the part would make more than one connection. */
  snug: ReadonlySet<string>;
  colourOf: (type: TypeRef) => string;
  /** Parts drawn see-through, such as where a part would go. */
  ghosts: readonly PartView[];
  highlight: string | undefined;
  onHover: (spot: Spot | undefined) => void;
  onPick: (spot: Spot) => void;
}

/** Parts smaller than this (metres) get a marker, so they show at room scale. */
const TINY = 0.02;

function Part({
  part,
  colour,
  ghost = false,
  lit = false,
}: {
  part: PartView;
  colour: string;
  ghost?: boolean;
  lit?: boolean;
}) {
  const [x, y, z] = part.size;
  return (
    <group position={[...part.position]} rotation={[0, part.yaw, 0]}>
      <mesh position={[x / 2, y / 2, z / 2]} raycast={() => null}>
        <boxGeometry args={[x, y, z]} />
        <meshStandardMaterial
          color={colour}
          transparent={ghost}
          opacity={ghost ? 0.45 : 1}
          emissive={lit ? "#f5a623" : "#000000"}
          emissiveIntensity={lit ? 0.35 : 0}
        />
        <Edges color={ghost ? "#2f6fdf" : "#3a3a3a"} />
      </mesh>
      {Math.max(x, y, z) < TINY && (
        // Presentation only: a marker so millimetre parts such as pins can be seen.
        <mesh position={[x / 2, y / 2, z / 2]} raycast={() => null}>
          <sphereGeometry args={[0.007, 16, 12]} />
          <meshStandardMaterial
            color={lit ? "#f5a623" : "#4a5560"}
            transparent={ghost}
            opacity={ghost ? 0.45 : 1}
          />
        </mesh>
      )}
    </group>
  );
}

function SpotMarker({
  spot,
  snug,
  onHover,
  onPick,
}: {
  spot: Spot;
  snug: boolean;
  onHover: Props["onHover"];
  onPick: Props["onPick"];
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <group position={[...spot.position]}>
      {/* The pointer target: invisible and just under half the 32 mm hole pitch. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a three.js object, not a DOM element; pointer events come from raycasting */}
      <mesh
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          onHover(spot);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setHovered(false);
          onHover(undefined);
          document.body.style.cursor = "";
        }}
        onClick={(e) => {
          e.stopPropagation();
          document.body.style.cursor = "";
          onPick(spot);
        }}
      >
        <sphereGeometry args={[0.014, 8, 6]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {/* Drawn on top of the parts, so places behind a shelf or panel can be seen. */}
      <mesh
        scale={(hovered ? 1.8 : 1) * (snug ? 1.6 : 1)}
        raycast={() => null}
        renderOrder={10}
      >
        <sphereGeometry args={[0.005, 12, 8]} />
        <meshBasicMaterial
          color={hovered ? "#2f6fdf" : snug ? "#f08c00" : "#19a974"}
          depthTest={false}
          transparent
          opacity={hovered || snug ? 1 : 0.8}
        />
      </mesh>
    </group>
  );
}

/** The 3D view: parts as boxes from their envelopes, and spots to click. */
export function Viewport(props: Props) {
  return (
    <Canvas
      camera={{ position: [1.3, 1.0, -1.45], fov: 40, near: 0.01, far: 50 }}
    >
      <color attach="background" args={["#f4f4f2"]} />
      <ambientLight intensity={0.7} />
      <directionalLight position={[2, 3, 2]} intensity={1.6} />
      <directionalLight position={[-2, 1, -1]} intensity={0.4} />
      <Grid
        position={[0, -0.0005, 0]}
        args={[4, 4]}
        cellSize={0.032}
        sectionSize={0.32}
        cellColor="#dddddd"
        sectionColor="#bbbbbb"
        fadeDistance={4}
        infiniteGrid
      />
      {props.parts.map((p) => (
        <Part
          key={p.id}
          part={p}
          colour={props.colourOf(p.type)}
          lit={p.id === props.highlight}
        />
      ))}
      {props.ghosts.map((p) => (
        <Part
          key={`ghost-${p.id}`}
          part={p}
          colour={props.colourOf(p.type)}
          ghost
        />
      ))}
      {props.spots.map((s) => (
        <SpotMarker
          key={s.key}
          spot={s}
          snug={props.snug.has(s.key)}
          onHover={props.onHover}
          onPick={props.onPick}
        />
      ))}
      <OrbitControls target={[0.32, 0.36, 0.14]} makeDefault />
    </Canvas>
  );
}
