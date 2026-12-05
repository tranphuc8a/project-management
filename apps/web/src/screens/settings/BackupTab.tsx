import { useState } from 'react';
import { BackupList } from './BackupList';
import { ExportPanel } from './ExportPanel';
import { RestorePanel, type IncomingSnapshot } from './RestorePanel';

/** Export, import/validate/restore and the backup list, as one flow on one page. */
export function BackupTab() {
  const [incoming, setIncoming] = useState<IncomingSnapshot | null>(null);
  return (
    <div className="dwp-projects-screen">
      <ExportPanel />
      <RestorePanel incoming={incoming} />
      <BackupList
        onRestoreFrom={(label, snapshot) =>
          setIncoming((current) => ({ label, snapshot, nonce: (current?.nonce ?? 0) + 1 }))
        }
      />
    </div>
  );
}
