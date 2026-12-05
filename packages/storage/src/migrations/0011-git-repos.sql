-- Git repositories registered with the portal, independent of projects.
--
-- A row is only a bookmark for a directory: unregistering deletes the row and never touches files.
-- There is deliberately NO foreign key to `projects`: a project and a repository may point at the
-- same directory (they are linked by equal `path` / `projects.repo_path`) but neither owns the other.
-- `path` is stored after realpath, so one directory can be registered only once.

CREATE TABLE git_repos (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  path TEXT NOT NULL CHECK (length(path) > 0),
  -- Whether the directory was a Git working-tree root when last checked (registration or refresh).
  is_git INTEGER NOT NULL DEFAULT 0 CHECK (is_git IN (0, 1)),
  tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json)),
  description TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_checked_at INTEGER
) STRICT;

CREATE UNIQUE INDEX git_repos_path_unique ON git_repos(path);
CREATE INDEX git_repos_name ON git_repos(name COLLATE NOCASE);
