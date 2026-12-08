"use client";

import type { ButtonHTMLAttributes } from "react";
import type { SettingsPageId } from "@/lib/client/settings-nav";
import { openSettings } from "./store";

/** A link to a settings page from anywhere in the app: it opens Settings over the page it is on. */
export function SettingsLink({ page, highlight, onClick, ...rest }: { page: SettingsPageId; highlight?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        openSettings({ page, highlight });
      }}
    />
  );
}
