/** A sales rule or request problem with a stable code. The message is safe to show and holds no private data. */
export class SalesError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "SalesError";
  }
}

export const notConfigured = (what: string) => new SalesError(503, "NOT_CONFIGURED", `${what} is not configured on this Command Center.`);
export const notFound = (what: string) => new SalesError(404, "NOT_FOUND", `${what} was not found.`);
export const versionConflict = () => new SalesError(409, "VERSION_CONFLICT", "This lead changed since you opened it. Refresh and try again.");
export const salesPaused = () => new SalesError(409, "SALES_PAUSED", "The Sales Agent is paused. Nothing was saved; offer a follow-up from a person.");
