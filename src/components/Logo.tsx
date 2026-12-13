import { CITIES } from "@/cities";
import { BostonMark } from "@/cities/boston/Logo";
import { MilanMark } from "@/cities/milan/Logo";
import { NycMark } from "@/cities/nyc/Logo";
import { DEFAULT_THEME, themeOf } from "@/cities/theme";

type MarkProps = { size?: number; tile?: boolean };

/** Cities with their own mark. Plain SVG, so each renders in the app and in the PNG icons alike. */
const MARKS: Record<string, (p: MarkProps) => React.ReactElement> = { boston: BostonMark, nyc: NycMark, milan: MilanMark };

/**
 * A city's mark: its own when it has one, else a plain pulse line in its colors. Without a
 * city it's the City Pulse app mark (the installed icon).
 */
export function LogoMark({ cityId, ...props }: MarkProps & { cityId?: string }) {
  const Mark = cityId ? MARKS[cityId] : undefined;
  if (Mark) return <Mark {...props} />;
  const theme = cityId && CITIES[cityId] ? themeOf(CITIES[cityId]) : DEFAULT_THEME;
  return <PulseMark {...props} brand={theme.brand} line={theme.dark.accent} />;
}

function PulseMark({ size = 32, tile = true, brand, line }: MarkProps & { brand: string; line: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {tile && <rect width="64" height="64" rx="15" fill={brand} />}
      <path
        d="M6 38 H18 L22 31 L26 38 H29 L33 14 L37 48 L40.5 38 H45 L48 33 L51 38 H58"
        fill="none"
        stroke={line}
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
