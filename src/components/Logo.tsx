import { city } from "@/cities";
import { BostonMark } from "@/cities/boston/Logo";
import { theme } from "@/cities/theme";

type MarkProps = { size?: number; tile?: boolean };

/** Cities with their own mark. Plain SVG, so each renders in the app and in the PNG icons alike. */
const MARKS: Record<string, (p: MarkProps) => React.ReactElement> = { boston: BostonMark };

/** The app's mark: the city's own when it has one, else a plain pulse line in the city's colors. */
export function LogoMark(props: MarkProps) {
  const Mark = MARKS[city.id] ?? PulseMark;
  return <Mark {...props} />;
}

function PulseMark({ size = 32, tile = true }: MarkProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {tile && <rect width="64" height="64" rx="15" fill={theme.brand} />}
      <path
        d="M6 38 H18 L22 31 L26 38 H29 L33 14 L37 48 L40.5 38 H45 L48 33 L51 38 H58"
        fill="none"
        stroke={theme.dark.accent}
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
