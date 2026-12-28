// What the Ramble dialog says and keeps. Pure, so it's unit-tested without React.

/** Why the recording did not start: `getUserMedia` names the cause, and only a refusal is fixed in System Settings. */
export function microphoneProblem(e: unknown): string {
  const name = (e as { name?: unknown } | null)?.name;
  if (name === "NotAllowedError") return "Microphone access was denied. Allow Deska to use the microphone in System Settings, then try again. You can also type the tasks below.";
  if (name === "NotFoundError") return "No microphone was found. Connect one, then try again. You can also type the tasks below.";
  return "The recording could not start. Another app may be using the microphone. Try again, or type the tasks below.";
}

/**
 * The transcript once a recording was read. Text the user typed stays, with the
 * recording after it; an untouched earlier recording (`last`) is replaced.
 */
export function withRecording(transcript: string, last: string, spoken: string): string {
  const typed = transcript.trim();
  return typed && typed !== last.trim() ? `${typed}\n${spoken}` : spoken;
}
