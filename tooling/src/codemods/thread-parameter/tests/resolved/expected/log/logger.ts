export function getLog(logger?: Logger): Logger {
  return logger ?? root;
}
