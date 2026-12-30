export interface ReleaseContext {
  env: Record<string, string>;
  run(
    file: string,
    args: string[],
    opts?: { timeout?: number; env?: Record<string, string>; raw?: boolean },
  ): string;
  pause(ms: number): Promise<void>;
}

export interface ReleaseTarget {
  release: string;
  digest: string;
}

export interface ReleaseArtifact extends ReleaseTarget {
  role?: "frontend" | "backend";
  image: string;
  revision: string;
  migrations: string[];
  blobs: string[];
}

export function checkRegistry(ctx: ReleaseContext): void;
export function listReleases(ctx: ReleaseContext): ReleaseTarget[];
export function verifyRelease(ctx: ReleaseContext, target: Partial<ReleaseTarget>): ReleaseArtifact;
export function verifyImageName(
  ctx: ReleaseContext,
  image: string,
  role?: "frontend" | "backend",
): string;

interface ManifestImage {
  readonly image: string;
  readonly revision: string;
  readonly platforms: Readonly<Record<"linux/amd64" | "linux/arm64", string>>;
}

export interface ReleaseManifest {
  readonly version: 1;
  readonly revision: string;
  readonly minCli: 1;
  readonly schema: 22 | 23 | 24 | 25;
  readonly compatibility: string;
  readonly frontend: ManifestImage;
  readonly backend: ManifestImage;
  readonly manifestDigest: string;
  readonly release: string;
}

export function resolveManifest(
  ctx: ReleaseContext,
  selector?: { release?: string; manifestDigest?: string },
): ReleaseManifest;
export function verifyCandidateImages(
  ctx: ReleaseContext,
  manifest: Omit<ReleaseManifest, "manifestDigest" | "release">,
  label: "target",
): { frontend: ReleaseArtifact; backend: ReleaseArtifact };
export function verifyCombination(
  ctx: ReleaseContext,
  manifest: ReleaseManifest,
  label: "current" | "target",
): { frontend: ReleaseArtifact; backend: ReleaseArtifact };
export function pullRelease(ctx: ReleaseContext, artifact: ReleaseArtifact): Promise<string>;
