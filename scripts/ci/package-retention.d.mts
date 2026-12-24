type VersionResponse = {
  id: number;
  name: string;
  created_at: string;
  updated_at: string;
  metadata: { container: { tags: string[] } };
};
type Version = {
  id: number;
  digest: string;
  tags: string[];
  created: number;
  updated: number;
};
type RetentionPlan = { versions: Version[]; candidates: Version[] };

type Role = "frontend" | "backend";
type Packages = Record<Role, Set<string>>;
export declare function protectedPackages(
  input: string,
  resolveManifest: (pin: {
    release: string;
    manifestDigest: string;
  }) => Record<Role, { image: string; platforms: Record<string, string> }>,
  legacy?: string,
): Packages;
export declare function planRetention(
  rawVersions: VersionResponse[],
  protectedDigests: Set<string>,
  now?: number,
): RetentionPlan;
export declare function parseProtectedDigests(input?: string): Set<string>;
export declare function parseReviewedVersions(input?: string): {
  role: Role;
  reviewed: Map<number, string>;
};
export declare function assertReleaseIndex(bytes: Buffer, digest: string): Map<string, string>;
export declare function applyReviewed(options: {
  role: Role;
  plans: Record<Role, RetentionPlan>;
  packages: Packages;
  reviewed: Map<number, string>;
  confirmation: string;
  currentVersion: (id: number) => Promise<VersionResponse>;
  inspectIndex: (digest: string) => Promise<Buffer>;
  deleteVersion: (id: number) => Promise<void>;
}): Promise<void>;
