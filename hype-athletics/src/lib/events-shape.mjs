// The "Next at HYPE" reply shape lives in server/events-shape.mjs, the one copy that both the page and the Worker use
// (the Worker upload ships server/ modules only; deploy/deploy-preview.py). This file only points the page there.
export * from '../../server/events-shape.mjs';
