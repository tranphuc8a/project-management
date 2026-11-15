import { describe, expect, it } from "vitest";
import { parseNetstat } from "../../src/host/windows/netstat.js";
import { parseCimOutput, parseCimRecord } from "../../src/host/windows/cim-session.js";
import { parseCmdline, parseStat } from "../../src/host/linux/procfs.js";
import { parseProcNetTcp } from "../../src/host/linux/proc-net.js";

describe("netstat (Windows)", () => {
  const english = [
    "",
    "Active Connections",
    "",
    "  Proto  Local Address          Foreign Address        State           PID",
    "  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1108",
    "  TCP    127.0.0.1:4317         0.0.0.0:0              LISTENING       7188",
    "  TCP    127.0.0.1:4317         127.0.0.1:53211        ESTABLISHED     7188",
    "  TCP    192.168.1.5:50123      52.1.2.3:443           TIME_WAIT       0",
  ].join("\r\n");

  it("keeps listening sockets only, with address, port and PID", () => {
    expect(parseNetstat(english)).toEqual([
      { protocol: "tcp", family: 4, address: "0.0.0.0", port: 135, pid: 1108 },
      { protocol: "tcp", family: 4, address: "127.0.0.1", port: 4317, pid: 7188 },
    ]);
  });

  it("does not depend on the translated state column", () => {
    const german = [
      "Aktive Verbindungen",
      "  Proto  Lokale Adresse         Remoteadresse          Status           PID",
      "  TCP    0.0.0.0:3000           0.0.0.0:0              ABHÖREN          4242",
      "  TCP    10.0.0.2:51000         10.0.0.9:443           HERGESTELLT      4242",
    ].join("\r\n");
    expect(parseNetstat(german)).toEqual([{ protocol: "tcp", family: 4, address: "0.0.0.0", port: 3000, pid: 4242 }]);
  });

  it("parses IPv6 endpoints, including zone ids", () => {
    const v6 = [
      "  TCP    [::]:135               [::]:0                 LISTENING       1108",
      "  TCP    [fe80::1%5]:49670      [::]:0                 LISTENING       2244",
      "  TCP    [::1]:5173             [::1]:60000            ESTABLISHED     9000",
    ].join("\r\n");
    expect(parseNetstat(v6)).toEqual([
      { protocol: "tcp", family: 6, address: "::", port: 135, pid: 1108 },
      { protocol: "tcp", family: 6, address: "fe80::1%5", port: 49670, pid: 2244 },
    ]);
  });
});

describe("Win32_Process records (Windows)", () => {
  it("parses a record, converting 100 ns CPU units to milliseconds", () => {
    const line = ["1234", "1000", "1731650000123", "156250", "312500", "52428800", "node.exe", '"C:\\node.exe" -e x'].join("\t");
    expect(parseCimRecord(line)).toEqual({
      pid: 1234,
      ppid: 1000,
      pgid: null,
      name: "node.exe",
      commandLine: '"C:\\node.exe" -e x',
      startedAt: 1731650000123,
      cpuTimeMs: 46.875,
      memoryBytes: 52428800,
    });
  });

  it("treats a missing command line as unknown, and ignores anything that is not a record", () => {
    const output = parseCimOutput(["", "PS C:\\>", ["4", "0", "0", "", "", "", "System", ""].join("\t")]);
    expect(output).toHaveLength(1);
    expect(output[0]).toMatchObject({ pid: 4, name: "System", commandLine: null });
  });

  it("turns a failed query into an error", () => {
    expect(() => parseCimOutput(["__DWP_FAILED__ Access denied"])).toThrow("Access denied");
  });
});

describe("/proc (Linux)", () => {
  const constants = { clockTicksPerSecond: 100, pageSize: 4096, bootTimeMs: 1_700_000_000_000 };

  it("parses /proc/<pid>/stat, even when the command name contains spaces and parentheses", () => {
    const stat =
      "1234 (node (worker) x) S 1000 1234 1234 0 -1 4194560 1000 0 0 0 150 50 0 0 20 0 11 0 360000 1000000000 25000 18446744073709551615";
    expect(parseStat(stat, constants)).toEqual({
      pid: 1234,
      ppid: 1000,
      pgid: 1234,
      name: "node (worker) x",
      startedAt: 1_700_000_000_000 + 3_600_000,
      cpuTimeMs: 2_000,
      memoryBytes: 25_000 * 4096,
    });
  });

  it("joins /proc/<pid>/cmdline arguments and reports kernel threads as having none", () => {
    expect(parseCmdline("node\0server.js\0--port\x003000\0")).toBe("node server.js --port 3000");
    expect(parseCmdline("")).toBeNull();
  });

  it("parses listening sockets from /proc/net/tcp", () => {
    const tcp = [
      "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
      "   0: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 31264 1 0000000000000000 100 0 0 10 0",
      "   1: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 12345 1 0000000000000000 100 0 0 10 0",
      "   2: 0100007F:1F90 0100007F:D2F0 01 00000000:00000000 00:00000000 00000000  1000        0 99999 1 0000000000000000 20 4 30 10 -1",
    ].join("\n");
    expect(parseProcNetTcp(tcp, 4)).toEqual([
      { address: "127.0.0.1", port: 8080, inode: "31264" },
      { address: "0.0.0.0", port: 22, inode: "12345" },
    ]);
  });

  it("parses IPv6 addresses from /proc/net/tcp6 (little-endian words)", () => {
    const zero = "00000000000000000000000000000000";
    const tcp6 = [
      "  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
      `   0: ${zero}:1F90 ${zero}:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 41000 1 0000000000000000 100 0 0 10 0`,
      `   1: 00000000000000000000000001000000:0BB8 ${zero}:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 41001 1 0000000000000000 100 0 0 10 0`,
      `   2: 000080FE000000000000000001000000:1388 ${zero}:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 41002 1 0000000000000000 100 0 0 10 0`,
    ].join("\n");
    expect(parseProcNetTcp(tcp6, 6)).toEqual([
      { address: "::", port: 8080, inode: "41000" },
      { address: "::1", port: 3000, inode: "41001" },
      { address: "fe80::1", port: 5000, inode: "41002" },
    ]);
  });
});
