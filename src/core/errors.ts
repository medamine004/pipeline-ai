/** A refusal the caller can act on: a code for programs, a sentence for people, an HTTP status and the field at fault. */
export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly field?: string;
  constructor(code: string, message: string, status = 400, field?: string) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    if (field) this.field = field;
  }
}

export const notFound = (what = "Record") => new AppError("not_found", `${what} not found.`, 404);
export const forbidden = (message = "Your role does not allow this.") => new AppError("forbidden", message, 403);
export const conflict = (message: string) => new AppError("version_conflict", message, 409);
