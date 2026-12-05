import { useCallback } from 'react';
import { App as AntdApp } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { RepoDto } from '@dwp/contracts';
import { translate } from '../../i18n';
import { gitKeys } from '../../api/git';
import { refreshRepo, repoKeys } from '../../api/repos';
import { describeRepoError } from './repo-model';

/** Refetch everything that shows a repository after its record or its Git state changed. */
export function useInvalidateRepos() {
  const queryClient = useQueryClient();
  return useCallback(
    async (id?: string) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: repoKeys.lists }),
        id ? queryClient.invalidateQueries({ queryKey: repoKeys.detail(id) }) : undefined,
        id
          ? queryClient.invalidateQueries({ queryKey: gitKeys.target({ kind: 'repo', id }) })
          : undefined,
      ]);
    },
    [queryClient],
  );
}

/** "Làm mới trạng thái": re-checks `isGit` and whether the folder exists. */
export function useRefreshRepo() {
  const { message } = AntdApp.useApp();
  const invalidate = useInvalidateRepos();
  return useMutation({
    mutationFn: (repo: Pick<RepoDto, 'id' | 'name'>) => refreshRepo(repo.id),
    onSuccess: async (repo) => {
      await invalidate(repo.id);
      void message.success(
        translate(
          repo.exists ? (repo.isGit ? 'rr.refresh.git' : 'rr.refresh.plain') : 'rr.refresh.missing',
          { name: repo.name },
        ),
      );
    },
    onError: (error) => void message.error(describeRepoError(error).description),
  });
}
