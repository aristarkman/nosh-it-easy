import { code128Widths } from "@/lib/code128";

// Scanners need blank space ("quiet zone") either side: 10 modules minimum.
const QUIET = 10;

export function GiftCardBarcode({ value, className }: { value: string; className?: string }) {
  const widths = code128Widths(value);
  const total = widths.reduce((a, b) => a + b, 0) + QUIET * 2;
  let x = QUIET;
  const bars: { x: number; w: number }[] = [];
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars.push({ x, w });
    x += w;
  });
  return (
    <svg
      viewBox={`0 0 ${total} 40`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      role="img"
      aria-label={`Barcode for gift card ${value}`}
      className={className}
    >
      <rect width={total} height="40" fill="#fff" />
      {bars.map((b) => (
        <rect key={b.x} x={b.x} y="0" width={b.w} height="40" fill="#000" />
      ))}
    </svg>
  );
}
