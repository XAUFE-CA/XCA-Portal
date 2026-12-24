type Artifact = { image: string; digest: string; revision: string; release: string };
type Settings = Record<string, string>;
type Portal = {
  id: string;
  imageId: string;
  image: string;
  digest: string | null;
  status: string;
  health: string;
};
export function portalExists(ctx: unknown): boolean;
export function inspectPortal(
  ctx: unknown,
  artifact: null,
  settings: Settings,
): Promise<Portal | { status: "absent"; digest: null }>;
export function inspectPortal(
  ctx: unknown,
  artifact: Artifact,
  settings: Settings,
  options?: { publicOrigin?: boolean },
): Promise<Portal>;
export function preparePortal(
  ctx: unknown,
  artifact: Artifact,
  settings: Settings,
  imageId: string,
): Promise<void>;
export function startPortal(ctx: unknown, artifact: Artifact, settings: Settings): Promise<void>;
export function removePortal(ctx: unknown, artifact: Artifact, settings: Settings): Promise<void>;
export function probePortal(
  request: typeof fetch,
  origin: string,
  revision: string,
  noindex: boolean,
  local: boolean,
): Promise<void>;
