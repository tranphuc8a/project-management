import type { ServerEvent } from "../ws/hub.js";
import { CpuTracker } from "./cpu.js";
import { flatten } from "./tree.js";
import { toDto, type ProcessService, type ProcessView } from "./service.js";

export const MONITOR_TOPICS = ["processes", "ports"] as const;
export type MonitorTopic = (typeof MONITOR_TOPICS)[number];

export interface MonitorSamplerDependencies {
  processes: Pick<ProcessService, "inspect">;
  /** The ports snapshot, built from the same process view so both agree (US3). */
  ports?: (view: ProcessView) => Promise<unknown[]>;
  send: (connectionId: string, event: ServerEvent) => boolean;
  intervalMs?: number;
  log?: (message: string, error: unknown) => void;
}

/**
 * Live process and port views (FR-004, SC-010): while at least one connection
 * is subscribed, one snapshot every few seconds is shared by all of them; with
 * no subscribers nothing is sampled at all.
 */
export class MonitorSampler {
  private readonly subscriptions = new Map<string, Set<MonitorTopic>>();
  private readonly cpu = new CpuTracker();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ticking = false;
  private rerun = false;
  private stopped = false;

  constructor(private readonly deps: MonitorSamplerDependencies) {}

  subscribe(connectionId: string, topics: MonitorTopic[]): void {
    if (topics.length === 0 || this.stopped) return;
    const current = this.subscriptions.get(connectionId) ?? new Set<MonitorTopic>();
    for (const topic of topics) current.add(topic);
    this.subscriptions.set(connectionId, current);
    // A new subscriber gets a snapshot now rather than at the next interval.
    this.sampleNow();
  }

  unsubscribe(connectionId: string, topics: MonitorTopic[]): void {
    const current = this.subscriptions.get(connectionId);
    if (!current) return;
    for (const topic of topics) current.delete(topic);
    if (current.size === 0) this.connectionDropped(connectionId);
  }

  connectionDropped(connectionId: string): void {
    this.subscriptions.delete(connectionId);
    if (this.subscriptions.size === 0 && this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  stop(): void {
    this.stopped = true;
    this.subscriptions.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Whether anything is subscribed — and therefore being sampled. */
  get active(): boolean {
    return this.subscriptions.size > 0;
  }

  private sampleNow(): void {
    if (this.ticking) {
      this.rerun = true;
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    void this.tick();
  }

  private async tick(): Promise<void> {
    this.ticking = true;
    try {
      const wanted = this.topicsInUse();
      if (wanted.size === 0) return;
      let view: ProcessView;
      try {
        view = await this.deps.processes.inspect();
      } catch (error) {
        for (const topic of wanted) this.publish(topic, monitorError(topic, error));
        return;
      }
      if (wanted.has("processes")) {
        const cpu = this.cpu.sample(view.trees.flatMap(flatten).map((node) => node.info), view.sampledAt);
        this.publish("processes", {
          type: "processes.snapshot",
          sampledAt: view.sampledAt,
          processes: view.trees.map((tree) => toDto(tree, cpu)),
        });
      }
      if (wanted.has("ports") && this.deps.ports) {
        try {
          this.publish("ports", { type: "ports.snapshot", sampledAt: view.sampledAt, ports: await this.deps.ports(view) });
        } catch (error) {
          this.publish("ports", monitorError("ports", error));
        }
      }
    } catch (error) {
      this.deps.log?.("Process monitor sample failed", error);
    } finally {
      this.ticking = false;
      if (!this.stopped && this.subscriptions.size > 0) {
        const delay = this.rerun ? 0 : (this.deps.intervalMs ?? 3_000);
        this.rerun = false;
        this.timer = setTimeout(() => {
          this.timer = null;
          void this.tick();
        }, delay);
      }
    }
  }

  private topicsInUse(): Set<MonitorTopic> {
    const topics = new Set<MonitorTopic>();
    for (const subscribed of this.subscriptions.values()) for (const topic of subscribed) topics.add(topic);
    return topics;
  }

  private publish(topic: MonitorTopic, event: ServerEvent): void {
    for (const [connectionId, topics] of this.subscriptions) {
      if (topics.has(topic)) this.deps.send(connectionId, event);
    }
  }
}

function monitorError(topic: MonitorTopic, error: unknown): ServerEvent {
  return {
    type: "monitor.error",
    topic,
    message: `${topic === "ports" ? "Port" : "Process"} information is unavailable: ${(error as Error).message}`,
  };
}
