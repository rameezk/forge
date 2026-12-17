const LOCKFILE_OR_GENERATED =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|go\.sum|[^/]*\.lock)$|\.min\.(js|css)$|\.generated\.|(^|\/)generated\/|\.pb\.go$|_pb2\.py$/;

export const isLockfileOrGenerated = (filename: string): boolean => LOCKFILE_OR_GENERATED.test(filename);
