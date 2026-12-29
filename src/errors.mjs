// An expected stop. `status` is what the report shows; `code` is stable for tooling.
export class RelayError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const blocked = (code, message) => new RelayError("BLOCKED", code, message);
export const failed = (code, message) => new RelayError("ERROR", code, message);
export const invalid = (code, message) => new RelayError("INVALID", code, message);
