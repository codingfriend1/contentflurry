// A theme that builds on another one can import the file it replaces (D-174). Only the site knows where
// that is, so a code editor takes it as it comes.
declare module "*.original.tsx";
declare module "*.original.ts";
