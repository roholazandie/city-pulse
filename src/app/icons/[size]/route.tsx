import { ImageResponse } from "next/og";
import { DEFAULT_THEME } from "@/cities/theme";
import { LogoMark } from "@/components/Logo";

const SIZES = new Set([180, 192, 512]);

export async function GET(_req: Request, ctx: RouteContext<"/icons/[size]">) {
  const size = Number((await ctx.params).size.replace(/\.png$/, ""));
  if (!SIZES.has(size)) return new Response("not found", { status: 404 });
  // The City Pulse app mark, full bleed; iOS and Android apply their own corner masks.
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: DEFAULT_THEME.brand }}>
        <LogoMark size={Math.round(size * 0.86)} tile={false} />
      </div>
    ),
    { width: size, height: size },
  );
}
