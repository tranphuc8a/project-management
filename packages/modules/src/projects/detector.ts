import { detectProject, type ProjectDetection } from '@dwp/core';

export type ExistingProjectPathReader = () => readonly string[] | Promise<readonly string[]>;

export class ProjectDetector {
  private readonly readExistingProjectPaths: ExistingProjectPathReader;

  constructor(readExistingProjectPaths: ExistingProjectPathReader) {
    this.readExistingProjectPaths = readExistingProjectPaths;
  }

  async detect(path: string): Promise<ProjectDetection> {
    const existingProjectPaths = await this.readExistingProjectPaths();
    return detectProject(path, { existingProjectPaths });
  }
}
