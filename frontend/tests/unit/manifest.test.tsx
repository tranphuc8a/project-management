import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MODULE_MANIFEST } from "../../src/modules/manifest";
import { PlaceholderScreen } from "../../src/modules/PlaceholderScreen";

describe("module manifest", () => {
  it("defines all 11 product modules", () => {
    expect(MODULE_MANIFEST).toHaveLength(11);
    const ids = MODULE_MANIFEST.map((m) => m.id);
    expect(new Set(ids).size).toBe(11); // no duplicate routes/ids
  });

  it.each(MODULE_MANIFEST)("renders a labeled placeholder for $label", (module) => {
    render(<PlaceholderScreen module={module} />);
    expect(screen.getByText(module.label)).toBeInTheDocument();
    expect(screen.getByText(/not yet implemented/i)).toBeInTheDocument();
  });
});
