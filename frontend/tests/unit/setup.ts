import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// @testing-library/react's own auto-cleanup only registers itself when it
// detects test-framework globals; this project runs Vitest without
// `test.globals: true`, so cleanup is wired explicitly instead.
afterEach(() => {
  cleanup();
});
