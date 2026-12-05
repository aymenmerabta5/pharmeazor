/**
 * Narrow an unknown JSON value to a plain record.
 *
 * Arrays and null are not records: a payload that arrives as `[]` must not be
 * treated as an object whose properties can be read.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
