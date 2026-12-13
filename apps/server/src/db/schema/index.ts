// The core tables. Each module keeps its own in `modules/<id>/schema.ts`
// (drizzle.config.ts reads both).
export * from "./auth";
export * from "./app";
export * from "./knowledge";
export * from "./agents";
export * from "../switcher-pairs";
