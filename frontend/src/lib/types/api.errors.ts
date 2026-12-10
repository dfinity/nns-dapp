export class ApiErrorKey extends Error {}

/**
 * An error after the IC accepted an update call that is not an answer of the
 * IC or of the canister. For example, the agent cannot decode the reply. The
 * canister can have executed the call.
 */
export class AcceptedCallError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}
