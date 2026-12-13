/**
 * Milan's mark: the Duomo's façade, its gable and needle spires (each topped by a statue)
 * as thin marble lines, with the heartbeat rising into the main spire and the golden
 * Madonnina at the top. Plain SVG so it renders in the app and in the generated PNG icons alike.
 */
const SPIRES: [x: number, top: number][] = [
  [10.5, 35],
  [14.5, 31],
  [18.5, 27.5],
  [23, 24],
  [41, 24],
  [45.5, 27.5],
  [49.5, 31],
  [53.5, 35],
];
const MARBLE = "#d8cbbb";
const PULSE = "M6 45 H16.5 L19 40.5 L21.5 45 H28.6 L32 12.5 L35.5 49.5 L37.8 45 H42.5 L45 40.5 L47.5 45 H58";

export function MilanMark({ size = 32, tile = true }: { size?: number; tile?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {tile && <rect width="64" height="64" rx="15" fill="#1f1a17" />}
      <path d="M8 45 V41 L32 22 L56 41 V45" fill="none" stroke={MARBLE} strokeWidth="1" strokeOpacity="0.3" strokeLinejoin="round" />
      {SPIRES.map(([x, top]) => (
        <g key={x}>
          <line x1={x} y1={45} x2={x} y2={top} stroke={MARBLE} strokeWidth="1.1" strokeOpacity="0.5" strokeLinecap="round" />
          <circle cx={x} cy={top - 1.4} r="1.05" fill={MARBLE} fillOpacity="0.65" />
        </g>
      ))}
      <path d={PULSE} fill="none" stroke="#ef5b5b" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="32" cy="10" r="2.7" fill="#e6c35c" />
    </svg>
  );
}
