/** A problem to report to the user, as opposed to a bug. */
export class CliError extends Error {
  constructor(
    message: string,
    /** 1 for a failed operation, 2 for misuse of the command line. */
    readonly exitCode: 1 | 2 = 1,
  ) {
    super(message);
    this.name = "CliError";
  }
}
