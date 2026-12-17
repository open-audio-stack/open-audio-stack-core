export interface InstallProgress {
  slug: string;
  version: string;
  stage: 'download' | 'verify' | 'install';
  // Bytes received so far and the size listed by the registry, for the download stage only.
  received?: number;
  total?: number;
}

export type InstallProgressCallback = (progress: InstallProgress) => void;
