// Errors of the target model. Recognise them by `name === "TargetError"` and `code`.

export type TargetErrorCode =
  | "bad-table"
  | "bad-frequency"
  | "unsupported-delay-model"
  | "readout-not-voltage"
  | "spm-delay-not-converged"
  | "spm-delay-not-finite";

export class TargetError extends Error {
  readonly code: TargetErrorCode;
  constructor(code: TargetErrorCode, message: string) {
    super(message);
    this.name = "TargetError";
    this.code = code;
  }
}
