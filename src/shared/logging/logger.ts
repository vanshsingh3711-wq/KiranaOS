import pino from "pino";

const level = process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info");

export const logger = pino({
  level,
  redact: {
    paths: [
      "password",
      "passwordHash",
      "token",
      "tokenHash",
      "sessionSecret",
      "cookie",
      "authorization",
      "otpCode",
      "otpHash",
      "passbookToken",
      "*.password",
      "*.passwordHash",
      "*.token",
      "*.tokenHash",
      "*.cookie",
      "*.authorization",
      "*.otpCode",
      "*.otpHash",
      "*.passbookToken",
      "req.headers.cookie",
      "req.headers.authorization",
    ],
    censor: "[REDACTED]",
  },
  base: {
    app: process.env.NEXT_PUBLIC_APP_NAME ?? "KiranaOS",
  },
});
