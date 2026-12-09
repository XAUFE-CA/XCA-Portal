export interface OciPlatformSummary {
  digest: string;
  configDigest: string;
  diffIds: string[];
}

export interface OciLayoutSummary {
  indexDigest: string;
  indexMediaType: string;
  platforms: Record<string, OciPlatformSummary>;
  attestationCount: number;
  attestations: Array<{ digest: string; subjectDigest: string }>;
}

export declare function verifyOciLayout(
  layoutDir: string,
  options?: {
    expectedIndexDigest?: string;
    requiredPlatforms?: string[];
    requireAttestations?: boolean;
  },
): OciLayoutSummary;

export declare function verifyLoadedImage(
  layoutDir: string,
  platform: string,
  imageRef: string,
  inspectFn?: (imageRef: string) => { RootFS?: { Layers?: string[] } },
): { platform: string; imageRef: string; manifestDigest: string; layerCount: number };

export declare function verifyPublishedDigest(options: {
  expectedDigest: string;
  digestFile: string;
  remoteManifestFile?: string;
}): { verifiedDigest: string };
