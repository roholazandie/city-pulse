import { ImageResponse } from "next/og";

const SIZES = new Set([180, 192, 512]);

export async function GET(_req: Request, ctx: RouteContext<"/icons/[size]">) {
  const size = Number((await ctx.params).size.replace(/\.png$/, ""));
  if (!SIZES.has(size)) return new Response("not found", { status: 404 });
  const ring = (scale: number, opacity: number) => (
    <div
      style={{
        position: "absolute",
        width: size * scale,
        height: size * scale,
        borderRadius: "50%",
        border: `${Math.max(2, size * 0.035)}px solid rgba(255,122,69,${opacity})`,
      }}
    />
  );
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#12151c",
          position: "relative",
        }}
      >
        {ring(0.78, 0.25)}
        {ring(0.54, 0.55)}
        <div style={{ width: size * 0.26, height: size * 0.26, borderRadius: "50%", background: "#ff7a45" }} />
      </div>
    ),
    { width: size, height: size },
  );
}
