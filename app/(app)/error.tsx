"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { startTransition, useEffect, useRef } from "react";
import { buttonClass } from "@/components/ui/button";

/**
 * A page that failed to render. This boundary sits under the `(app)` layout, so
 * the shell, the sidebar, the tabs and every store stay mounted and the user
 * can go somewhere else; `app/error.tsx` is left for a failure of the shell
 * itself. Next clears it when the path changes; a change of the query alone
 * (another triage tab, another open tab on the same page) clears it here.
 */
export default function PageError({ error, reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  const at = `${usePathname()}?${useSearchParams().toString()}`;
  const failedAt = useRef(at);
  useEffect(() => {
    if (at !== failedAt.current) reset();
  }, [at, reset]);
  // The page's server part may be what failed (a busy database): fetch it
  // again, not only render the client part again.
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
  return (
    <div role="alert" data-page-error className="grid min-h-0 flex-1 place-items-center overflow-auto p-6 text-center">
      <div className="max-w-md">
        <h1 className="text-dlg font-semibold tracking-tight">This page could not be shown</h1>
        <p className="mt-2 break-words text-muted">{error.message}</p>
        <button type="button" onClick={retry} className={buttonClass("primary", "md", "mt-5")}>
          Try again
        </button>
      </div>
    </div>
  );
}
