/**
 * The Boston Pulse mark: a heartbeat whose main spike is a Zakim Bridge tower,
 * with its cable stays fanning down to the deck and a gold tip for the State House dome.
 * Plain SVG so it renders in the app and in the generated PNG icons alike.
 */
export const MARK = {
  viewBox: "0 0 64 64",
  cables: [
    [32, 15, 12, 42],
    [32, 15, 18, 42],
    [32, 15, 24, 42],
    [32, 15, 40, 42],
    [32, 15, 46, 42],
    [32, 15, 52, 42],
  ],
  pulse: "M6 42 H17 L20 37.5 L23 42 H28.5 L32 12 L35.6 47 L38.4 42 H43 L46.5 36.5 L50 42 H58",
  dome: { cx: 32, cy: 10.5, r: 3 },
} as const;

export function LogoMark({ size = 32, tile = true }: { size?: number; tile?: boolean }) {
  return (
    <svg width={size} height={size} viewBox={MARK.viewBox} aria-hidden="true">
      {tile && <rect width="64" height="64" rx="15" fill="#0f1b2a" />}
      {MARK.cables.map(([x1, y1, x2, y2]) => (
        <line key={`${x2}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#8fa3bb" strokeWidth="1.1" strokeOpacity="0.55" />
      ))}
      <path
        d={MARK.pulse}
        fill="none"
        stroke="#e8664c"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle {...MARK.dome} fill="#e3b84a" />
    </svg>
  );
}
