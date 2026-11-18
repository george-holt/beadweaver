/**
 * The data placement table lives in src/backend/dataPlacement.ts, because BdBackend routes journal keys by it (bw-puau) and
 * the backend may not import dispatch. Re-exported here so dispatch code and docs keep their path.
 */
export * from '../backend/dataPlacement';
