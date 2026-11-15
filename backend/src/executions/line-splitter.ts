/**
 * Turns a process's raw output chunks into whole lines. A chunk boundary can
 * fall anywhere — mid-line, or between the \r and \n of a CRLF — so the
 * trailing partial line is carried into the next chunk and flushed on exit.
 */
export class LineSplitter {
  private partial = "";

  constructor(private readonly onLine: (line: string) => void) {}

  push(chunk: string): void {
    const text = this.partial + chunk;
    const lines = text.split("\n");
    this.partial = lines.pop() ?? "";
    for (const line of lines) this.onLine(stripTrailingCr(line));
  }

  flush(): void {
    if (this.partial) {
      this.onLine(stripTrailingCr(this.partial));
      this.partial = "";
    }
  }
}

function stripTrailingCr(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}
