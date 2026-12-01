// What the window may ask the operating system for. Notifications and a
// sanitized clipboard write are fine; media is the microphone only, audio and
// never the camera (Ramble records audio, item 13).
import type { Session } from "electron";

const ALLOWED = new Set(["notifications", "clipboard-sanitized-write"]);

/**
 * SPEC §2.3: one media permission, audio only. A page that asks for audio and
 * video at once gets neither, so a request can never turn the camera on with
 * the microphone.
 */
export function permissionAllowed(permission: string, mediaTypes?: readonly string[]): boolean {
  if (permission === "media") return mediaTypes?.length === 1 && mediaTypes[0] === "audio";
  return ALLOWED.has(permission);
}

/** The one permission installation, used for both the request and the check. */
export function installPermissions(ses: Session): void {
  ses.setPermissionRequestHandler((_wc, permission, cb, details) =>
    cb(permissionAllowed(permission, "mediaTypes" in details ? details.mediaTypes : undefined)),
  );
  ses.setPermissionCheckHandler((_wc, permission, _origin, details) =>
    permissionAllowed(permission, details.mediaType ? [details.mediaType] : undefined),
  );
}
