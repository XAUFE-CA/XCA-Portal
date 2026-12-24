import type { composeBaseArgs, parseFlags } from "../deploy.mjs";

import type * as database from "./database.mjs";
import type * as release from "./release.mjs";

interface Deployment {
  id: string;
  status: string;
  exitCode: number;
  error?: string;
  activeDigest?: string;
  activePortalDigest?: string;
  manifestDigest?: string;
  portalRelease?: string;
  portalChanged?: boolean;
  apiChanged?: boolean;
  previousDigest: string | null;
  targetDigest: string | null;
  previousSchema: number | null;
  targetSchema: number | null;
  upgradeTo?: number;
  plan?: { pending: string[]; maintenance: boolean; backupPath: string | null; risk: string };
  snapshot?: string;
  backup: database.Backup | null;
  rollbackStatus: string;
  requiresRecovery: boolean;
  history?: Deployment[];
  unfinished?: string[];
  databaseError?: string;
  stages: { name: string; status: string; durationMs?: number }[];
}
interface Services {
  tty?: boolean;
  log?(message: string): void;
  ask?(prompt: string): Promise<string>;
  run?(
    file: string,
    args: string[],
    options?: { timeout?: number; env?: Record<string, string> },
  ): string;
  fetch?(url: URL, options: RequestInit): Promise<Response>;
  pause?(ms: number): Promise<void>;
  runArchive?: database.ArchiveRunner;
  db?: Pick<
    typeof database,
    "MAX_SCHEMA" | "readSchema" | "checkDatabase" | "checkMigration" | "backup"
  >;
  release?: Partial<typeof release>;
  portal?: Omit<typeof import("./portal-runtime.mjs"), "probePortal">;
}
export declare function runDeployment(
  command: string,
  flags: ReturnType<typeof parseFlags>,
  compose: typeof composeBaseArgs,
  services?: Services,
): Promise<Deployment>;
