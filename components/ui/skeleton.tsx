import type { CSSProperties } from "react";

// A place holding a row's shape while the real thing loads (UI pass §5). It
// stays out of sight for `--skeleton-delay` (`.anim-skeleton`, globals.css), so
// a load that is quick shows no placeholder at all; after that it pulses.
export function Skeleton({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return <span aria-hidden data-skeleton style={style} className={`anim-skeleton block rounded-control bg-sunken ${className}`} />;
}

/** Rows of a list: a dot, a title line and a right-hand count, each as tall as a real row (`--row-h`). */
export function SkeletonRows({ count = 6, className = "" }: { count?: number; className?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className={className}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} data-skeleton-row className="flex h-[var(--row-h)] items-center gap-3 px-4" style={{ opacity: 1 - i * 0.1 }}>
          <Skeleton className="size-3.5 shrink-0 rounded-full" />
          <Skeleton className="h-3" style={{ width: `${52 - i * 4}%` }} />
          <span className="flex-1" />
          <Skeleton className="h-2.5 w-10 shrink-0" />
        </div>
      ))}
    </div>
  );
}
