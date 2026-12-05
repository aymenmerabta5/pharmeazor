/**
 * Argument cursor for the offline retrieval workers.
 *
 * Every worker owns its flag table and option shape; this only removes the
 * repeated bounds check, the `--flag value` pairing rule, and the bookkeeping
 * that keeps `index` in step with the loop. A flag whose value is missing or
 * is itself another flag is rejected here, so no worker can silently accept a
 * truncated command line.
 */
export interface CliCursor {
  readonly done: boolean;
  /** The flag under the cursor. Only valid while `done` is false. */
  readonly flag: string;
  /** Consume the value after the current flag. */
  value(): string;
  /** Move past the current flag (and any value already consumed). */
  advance(): void;
}

export function cliCursor(args: readonly string[]): CliCursor {
  let index = 0;
  return {
    get done() {
      return index >= args.length;
    },
    get flag() {
      return args[index]!;
    },
    value() {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`Missing value for ${args[index]}`);
      }
      index += 1;
      return value;
    },
    advance() {
      index += 1;
    },
  };
}
