import type { OutputEntryDto, OutputStreamDto } from '@dwp/contracts';

/** Most rows the output viewer ever renders; older rows stay reachable through the log download. */
export const RENDER_LIMIT = 2000;
/** Most entries kept in memory per execution (older ones are evicted and counted). */
export const BUFFER_LIMIT = 5000;

export type OutputState = {
  /** Ascending by `seq`, no duplicates. */
  entries: OutputEntryDto[];
  /** Highest seq merged so far (the `afterSeq` cursor for catch-up requests). */
  lastSeq: number;
  /** Entries evicted from the in-memory buffer. */
  evicted: number;
  /** The server reported that earlier output was rotated out of the retained log. */
  truncated: boolean;
};

export const emptyOutput: OutputState = { entries: [], lastSeq: 0, evicted: 0, truncated: false };

export type MergeOptions = {
  /**
   * `ws`: live batches must be contiguous with what we hold, otherwise they are rejected and the
   * caller must fetch `afterSeq=lastSeq` over REST. `rest`: responses are authoritative.
   */
  source: 'ws' | 'rest';
  truncated?: boolean;
  bufferLimit?: number;
};

export type MergeResult = {
  state: OutputState;
  /** A live batch skipped seqs: nothing was merged and a REST catch-up is required. */
  gap: boolean;
  added: number;
};

/** Merges a batch of entries by seq: drops duplicates, keeps order, bounds the buffer. */
export function mergeOutput(
  state: OutputState,
  incoming: readonly OutputEntryDto[],
  options: MergeOptions,
): MergeResult {
  const truncated = state.truncated || options.truncated === true;
  const seen = new Set<number>();
  const fresh = incoming
    .filter((entry) => {
      if (entry.seq <= state.lastSeq || seen.has(entry.seq)) return false;
      seen.add(entry.seq);
      return true;
    })
    .sort((left, right) => left.seq - right.seq);

  if (fresh.length === 0) {
    return {
      state: truncated === state.truncated ? state : { ...state, truncated },
      gap: false,
      added: 0,
    };
  }

  if (options.source === 'ws') {
    let expected = state.lastSeq + 1;
    for (const entry of fresh) {
      if (entry.seq !== expected) return { state, gap: true, added: 0 };
      expected += 1;
    }
  }

  const limit = options.bufferLimit ?? BUFFER_LIMIT;
  let entries = state.entries.concat(fresh);
  let evicted = state.evicted;
  if (entries.length > limit) {
    evicted += entries.length - limit;
    entries = entries.slice(entries.length - limit);
  }
  return {
    state: { entries, lastSeq: fresh[fresh.length - 1]!.seq, evicted, truncated },
    gap: false,
    added: fresh.length,
  };
}

export type OutputChannelFilter = 'all' | OutputStreamDto;

export type OutputView = {
  rows: OutputEntryDto[];
  /** Older rows not rendered (render window plus evicted entries when unfiltered). */
  hidden: number;
  /** Buffer entries evicted by the memory bound, regardless of the filter. */
  evicted: number;
  counts: Record<OutputStreamDto, number>;
};

/** Applies the channel filter and keeps only the last `renderLimit` rows. */
export function viewOutput(
  state: OutputState,
  filter: OutputChannelFilter,
  renderLimit: number = RENDER_LIMIT,
): OutputView {
  const counts: Record<OutputStreamDto, number> = { stdout: 0, stderr: 0 };
  for (const entry of state.entries) counts[entry.stream] += 1;
  const filtered =
    filter === 'all' ? state.entries : state.entries.filter((entry) => entry.stream === filter);
  const sliced = Math.max(0, filtered.length - renderLimit);
  return {
    rows: sliced > 0 ? filtered.slice(sliced) : filtered,
    hidden: sliced + (filter === 'all' ? state.evicted : 0),
    evicted: state.evicted,
    counts,
  };
}

/** Text of a chunk without its trailing newline so each entry renders as one row. */
export function entryText(entry: OutputEntryDto): string {
  return entry.text.replace(/\r?\n$/, '');
}
