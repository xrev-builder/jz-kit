// The /join/ flow rules live in server/join-flow.mjs, the one copy that both the page and the Worker use (the Worker
// upload ships server/ modules only; deploy/deploy-preview.py). This file only points the page and the tests there.
export * from '../../server/join-flow.mjs';
