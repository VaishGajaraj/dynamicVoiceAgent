/**
 * Signal names shared between the workflow and external signalers (the
 * LiveKit agent worker). Kept in a dependency-free module so the agent
 * never imports workflow code.
 */
export const COMMITTED_SIGNAL_NAME = 'committed';
