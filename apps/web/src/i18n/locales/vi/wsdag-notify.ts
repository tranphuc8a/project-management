// Workspace DAG: thông báo theo node và khi run kết thúc (FB-D7b, docs/design/15 §6.6).
// Khóa `evt.*` là mã diễn đạt của sự kiện (contracts/notifications.ts), `notifications.target.*`
// là nhãn liên kết mở run/node.
export const wsdagNotify = {
  'evt.title.workspace_node_failed': 'Workspace {name}: node {node} thất bại',
  'evt.title.workspace_node_failed_unnamed': 'Node {node} của workspace thất bại',
  'evt.title.workspace_node_timed_out': 'Workspace {name}: node {node} quá thời gian',
  'evt.title.workspace_node_timed_out_unnamed': 'Node {node} của workspace quá thời gian',
  'evt.title.workspace_run_completed': 'Workspace {name} {operation} đã xong',
  'evt.title.workspace_run_completed_unnamed': 'Workspace {operation} đã xong',
  'evt.title.workspace_run_cancelled': 'Workspace {name} {operation} đã bị hủy',
  'evt.title.workspace_run_cancelled_unnamed': 'Workspace {operation} đã bị hủy',
  'evt.body.workspace_node_exit_code': 'Thoát với mã {code}.',
  'evt.body.workspace_node_timeout': 'Quá thời gian.',
  'evt.body.workspace_node_retries_exhausted': 'Đã thử {attempts} lần và vẫn lỗi.',
  'evt.body.workspace_run_first_node': 'Node lỗi đầu tiên: {node} ({reason})',
  'evt.body.workspace_run_first_node_more':
    'Node lỗi đầu tiên: {node} ({reason}); còn {more} node lỗi hoặc bị chặn khác.',
  'notifications.target.workspaceRun': 'Mở run',
  'notifications.target.workspaceNode': 'Mở run/node',
} as const;
