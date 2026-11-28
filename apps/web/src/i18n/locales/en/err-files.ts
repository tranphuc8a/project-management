import type { Dictionary } from '../../types';
import type { errFiles as viErrFiles } from '../vi/err-files';

export const errFiles: Dictionary<typeof viErrFiles> = {
  'err.files.FILE_BINARY.title': 'Binary or non-UTF-8 file',
  'err.files.FILE_BINARY.desc':
    'The portal only views and edits UTF-8 text files. Open this file in an external editor if needed.',
  'err.files.FILE_TOO_LARGE.title': 'The file is too large to open in the portal',
  'err.files.FILE_TOO_LARGE.desc': 'The limit is 2 MiB. Open the file in an external editor.',
  'err.files.PAYLOAD_TOO_LARGE.title': 'The content is too large to save',
  'err.files.PAYLOAD_TOO_LARGE.desc':
    'The content exceeds the portal’s 2 MiB limit; nothing was written.',
  'err.files.INVALID_PATH.title': 'Invalid path',
  'err.files.INVALID_PATH.desc':
    'The path must be relative to the project: not absolute, no “..”, no unusual characters.',
  'err.files.PATH_NOT_ALLOWED.title': 'Path blocked',
  'err.files.PATH_NOT_ALLOWED.desc':
    'The path is outside the project, goes through a symlink that leaves the project, or is protected portal data.',
  'err.files.PROTECTED_PATH.title': 'Protected path',
  'err.files.PROTECTED_PATH.desc':
    'The .git folder is read-only, and the portal’s internal data cannot be edited here.',
  'err.files.NOT_A_REGULAR_FILE.title': 'Not a regular file',
  'err.files.NOT_A_REGULAR_FILE.desc': 'Devices, sockets and other special types cannot be opened.',
  'err.files.FILE_NOT_FOUND.title': 'File or folder not found',
  'err.files.FILE_NOT_FOUND.desc': 'It was deleted or renamed. Refresh the folder list.',
  'err.files.BACKUP_NOT_FOUND.title': 'The recovery copy is gone',
  'err.files.BACKUP_NOT_FOUND.desc': 'This copy was cleaned up. Refresh the list of copies.',
  'err.files.NOT_A_DIRECTORY.title': 'This is not a folder',
  'err.files.NOT_A_DIRECTORY.desc': 'This entry is a file; open it in the editor.',
  'err.files.FILE_CONFLICT.title': 'The file changed on disk',
  'err.files.FILE_CONFLICT.desc':
    'Nothing was written. Look at the version on disk, then decide whether to reload or overwrite.',
  'err.files.EDITOR_UNAVAILABLE.title': 'This editor is unavailable',
  'err.files.EDITOR_UNAVAILABLE.desc':
    '{reasonText} The portal does not switch to another editor by itself; pick another editor or fix the editor configuration.',
  'err.files.OUTSIDE_ACCESS_DENIED.title': 'Not allowed to open a file outside the project',
  'err.files.OUTSIDE_ACCESS_DENIED.desc':
    '{lead}Confirm and grant access again for that exact file.',
};
