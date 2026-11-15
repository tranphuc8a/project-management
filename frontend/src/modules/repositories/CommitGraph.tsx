import type { GraphRow } from "../../lib/graph-lanes";

export const GRAPH_ROW_HEIGHT = 28;
const LANE_WIDTH = 12;
const LANE_COLORS = ["text-accent", "text-status-success", "text-status-warning", "text-status-info", "text-status-danger"];

const x = (lane: number) => lane * LANE_WIDTH + LANE_WIDTH / 2;

/** One row of the branch graph: the commit's dot and the lines through the row (lib/graph-lanes.ts). */
export function CommitGraphCell({ row, width }: { row: GraphRow; width: number }) {
  const mid = GRAPH_ROW_HEIGHT / 2;
  return (
    <svg width={Math.max(width, 1) * LANE_WIDTH} height={GRAPH_ROW_HEIGHT} aria-hidden="true" className="shrink-0">
      {row.segments.map((segment, i) => {
        const lane = segment.from ?? segment.to ?? row.lane;
        const [x1, y1] = segment.from === null ? [x(row.lane), mid] : [x(segment.from), 0];
        const [x2, y2] = segment.to === null ? [x(row.lane), mid] : [x(segment.to), GRAPH_ROW_HEIGHT];
        return (
          <g key={i} className={LANE_COLORS[lane % LANE_COLORS.length]}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth={1.5} />
          </g>
        );
      })}
      <g className={LANE_COLORS[row.lane % LANE_COLORS.length]}>
        <circle cx={x(row.lane)} cy={mid} r={4} fill="currentColor" />
      </g>
    </svg>
  );
}
