"use client";

import { useSessionExpired } from "@/lib/client/session";
import { Logo } from "../icons";
import { buttonClass } from "../ui/button";
import { Skeleton, SkeletonRows } from "../ui/skeleton";

/**
 * The first load (UI pass §5): the frame the app is about to draw, with the
 * sidebar, the header and skeleton rows, so a reload reads as instant instead
 * of as a splash. The error and expired states live in the panel, where the
 * app's content would be, not over the whole window.
 */
export function Loading({ viewer, error, retry }: { viewer: string; error: string | null; retry: () => void }) {
  const expired = useSessionExpired();
  return (
    <div className="flex h-dvh overflow-hidden">
      <aside className="hidden w-[232px] shrink-0 flex-col px-2.5 pb-2.5 pt-3 md:flex">
        <div className="flex items-center gap-2 px-1.5">
          <Logo size={22} />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-2.5 w-16" />
          </div>
        </div>
        <Skeleton className="mt-3 h-8 w-full rounded-lg" />
        <div className="mt-4 space-y-1">
          {Array.from({ length: 9 }, (_, i) => (
            <div key={i} className="flex h-7 items-center gap-2 px-1.5" style={{ opacity: 1 - i * 0.06 }}>
              <Skeleton className="size-3 shrink-0" />
              <Skeleton className="h-2.5" style={{ width: `${62 - (i % 4) * 9}%` }} />
            </div>
          ))}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col md:py-2 md:pr-2">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3 md:hidden">
          <Skeleton className="size-8" />
          <Logo size={20} />
          <Skeleton className="h-3 w-16" />
        </div>
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface md:rounded-card md:border md:border-line md:shadow-raised">
          {expired || error ? (
            <div className="grid min-h-0 flex-1 place-items-center p-6 text-center">
              <div className="anim-fade">
                {expired ? (
                  <>
                    <p className="text-dmd font-semibold">GitHub is disconnected</p>
                    <p className="mt-1 max-w-sm text-muted">Connect GitHub again to keep using Deska.</p>
                    <a href="/onboarding" className={`mt-4 ${buttonClass("primary", "md")}`}>
                      Connect GitHub
                    </a>
                  </>
                ) : (
                  <>
                    <p className="text-dmd font-semibold">Could not load issues</p>
                    <p className="mt-1 max-w-sm text-muted">{error}</p>
                    <button type="button" onClick={retry} className={`mt-4 ${buttonClass("primary", "md")}`}>
                      Try again
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="anim-fade min-h-0 flex-1" data-loading-shell>
              <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-4">
                <div className="space-y-2">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-2.5 w-20" />
                </div>
                <Skeleton className="h-7 w-24 rounded-lg" />
              </div>
              <p className="sr-only" role="status">
                Loading issues for {viewer}…
              </p>
              <SkeletonRows count={9} className="pt-2" />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
