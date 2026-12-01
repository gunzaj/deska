"use client";

import { useSessionExpired } from "@/lib/client/session";
import { buttonClass } from "../ui/button";

export function Loading({ viewer, error, retry }: { viewer: string; error: string | null; retry: () => void }) {
  const expired = useSessionExpired();
  return (
    <div className="grid h-dvh place-items-center p-6 text-center">
      <div className="anim-fade">
        <svg viewBox="0 0 24 24" width={36} height={36} aria-hidden className="mx-auto">
          <rect width="24" height="24" rx="7" fill="var(--brand)" />
          <path d="M8 6.5h4.2a5.5 5.5 0 0 1 0 11H8z" fill="none" stroke="var(--brand-on)" strokeWidth="2.4" strokeLinejoin="round" />
        </svg>
        {expired ? (
          <>
            <p className="mt-4 text-[14px] font-semibold">GitHub is disconnected</p>
            <p className="mt-1 max-w-sm text-muted">Connect GitHub again to keep using Deska.</p>
            <a href="/onboarding" className={`mt-4 ${buttonClass("primary", "md")}`}>
              Connect GitHub
            </a>
          </>
        ) : error ? (
          <>
            <p className="mt-4 text-[14px] font-semibold">Could not load issues</p>
            <p className="mt-1 max-w-sm text-muted">{error}</p>
            <button type="button" onClick={retry} className={`mt-4 ${buttonClass("primary", "md")}`}>
              Try again
            </button>
          </>
        ) : (
          <p className="mt-4 animate-pulse text-muted" role="status">
            Loading issues for {viewer}…
          </p>
        )}
      </div>
    </div>
  );
}
