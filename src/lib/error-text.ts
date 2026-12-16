/**
 * A failure's reason, safe to store in a log or print: the database driver's
 * own message (err.cause) or the first line of the error. Never the whole
 * message, because a failed query's message ends with its parameters, which
 * can hold transcripts, phone numbers and patient details.
 */
export function errorText(err: unknown): string {
  if (err instanceof Error) {
    if (err.cause instanceof Error) return err.cause.message.slice(0, 300);
    return err.message.split("\n")[0]!.slice(0, 300);
  }
  return String(err).slice(0, 300);
}
