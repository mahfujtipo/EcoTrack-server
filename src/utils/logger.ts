const write = (level: "info" | "warn" | "error", message: string) => {
  if (process.env.NODE_ENV !== "test") console[level](`[${level}] ${message}`);
};
export const logger = {
  info: (m: string) => write("info", m),
  warn: (m: string) => write("warn", m),
  error: (m: string) => write("error", m),
};
