export declare function runDocker(args: string[], cwd?: string): void;
export declare function composeBaseArgs(envFiles: string[]): string[];
export declare function loadMergedEnv(envFiles: string[]): Record<string, string>;
export declare function parseFlags(argv: string[]): {
  envFiles: string[];
  options: Record<string, string | boolean | undefined>;
  passthrough: string[];
};
export declare function executeRollback(
  envFiles: string[],
  options: {
    envFile?: string;
    image?: string;
    skipCertCheck?: boolean;
    requireDigest?: boolean;
  },
  dockerRunner?: (args: string[], cwd?: string) => void,
): void;
