/**
 * New York's mark: a heartbeat whose main spike is the Empire State Building (its setbacks,
 * crown and mast), with the Chrysler Building's needle as the small beat before it, the
 * skyline's towers as thin lines behind, and the mast's light in taxi yellow.
 * Plain SVG so it renders in the app and in the generated PNG icons alike.
 */
const TOWERS: [x: number, top: number][] = [
  [9, 36],
  [19.5, 31],
  [22.5, 27],
  [42, 30],
  [45, 25.5],
  [48, 33],
  [51, 37.5],
  [54, 35],
];
const PULSE =
  "M6 44 H11.5 L13.5 40 L14.2 35 L14.9 40 L16.9 44 H25.2 V37.5 H26.8 V31 H28.4 V21 H29.8 V17 L31.2 15 L32 6.5 L32.8 15 L34.2 17 V21 H35.6 V31 H37.2 V37.5 H38.8 V44 L41.2 48.5 L43.4 44 H58";

export function NycMark({ size = 32, tile = true }: { size?: number; tile?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {tile && <rect width="64" height="64" rx="15" fill="#111111" />}
      {TOWERS.map(([x, top]) => (
        <line key={x} x1={x} y1={44} x2={x} y2={top} stroke="#8a93a0" strokeWidth="1.1" strokeOpacity="0.5" strokeLinecap="round" />
      ))}
      <path d={PULSE} fill="none" stroke="#f2f2ee" strokeWidth="2.9" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="32" cy="6" r="2.4" fill="#fccc0a" />
    </svg>
  );
}
