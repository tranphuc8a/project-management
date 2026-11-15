export interface DetectionCandidate {
  ecosystem: string;
  projectType: string;
  language: string | null;
  framework: string | null;
}

export type Detector = (dir: string) => DetectionCandidate | null;
