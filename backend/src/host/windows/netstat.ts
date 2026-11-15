import { execFile } from "node:child_process";
import type { ListeningSocket } from "../types.js";

/**
 * Listening TCP sockets from `netstat -ano` (research.md "Ports"). It ships
 * with Windows, answers in about a tenth of a second, and shows owning PIDs
 * without admin rights.
 */
export async function listListeningSockets(netstatPath: string): Promise<ListeningSocket[]> {
  const [v4, v6] = await Promise.all([run(netstatPath, "TCP"), run(netstatPath, "TCPv6")]);
  return [...parseNetstat(v4), ...parseNetstat(v6)];
}

function run(netstatPath: string, protocol: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      netstatPath,
      ["-ano", "-p", protocol],
      { windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}

/**
 * A socket is listening when it has no remote end (`0.0.0.0:0` / `[::]:0`).
 * The state column is deliberately ignored: netstat translates it ("LISTENING",
 * "ABHÖREN", …) on non-English Windows. The PID is the last column.
 */
export function parseNetstat(output: string): ListeningSocket[] {
  const sockets: ListeningSocket[] = [];
  for (const line of output.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 4 || fields[0].toUpperCase() !== "TCP") continue;
    if (fields[2] !== "0.0.0.0:0" && fields[2] !== "[::]:0") continue;
    const local = splitEndpoint(fields[1]);
    const pid = Number(fields[fields.length - 1]);
    if (!local || !Number.isInteger(pid)) continue;
    sockets.push({
      protocol: "tcp",
      family: local.address.includes(":") ? 6 : 4,
      address: local.address,
      port: local.port,
      pid: pid > 0 ? pid : null,
    });
  }
  return sockets;
}

/** `127.0.0.1:3000`, `[::]:135`, `[fe80::1%5]:49670` → address and port. */
function splitEndpoint(endpoint: string): { address: string; port: number } | null {
  const colon = endpoint.lastIndexOf(":");
  if (colon <= 0) return null;
  const port = Number(endpoint.slice(colon + 1));
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  let address = endpoint.slice(0, colon);
  if (address.startsWith("[") && address.endsWith("]")) address = address.slice(1, -1);
  return { address, port };
}
