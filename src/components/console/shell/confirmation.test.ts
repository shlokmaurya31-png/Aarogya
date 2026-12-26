import { afterEach, describe, expect, it, vi } from "vitest";
import { clearConfirmation, currentConfirmation, showConfirmation, subscribeConfirmation } from "./confirmation";

afterEach(() => clearConfirmation());

describe("console confirmation", () => {
  it("stays until it is dismissed", () => {
    showConfirmation({ path: "/console/spine", text: "Retry: Done." });
    expect(currentConfirmation()).toEqual({ path: "/console/spine", text: "Retry: Done." });
    clearConfirmation();
    expect(currentConfirmation()).toBeNull();
  });

  it("is replaced by the next one, and tells its listeners each time", () => {
    const heard = vi.fn();
    const stop = subscribeConfirmation(heard);
    showConfirmation({ path: "/console/spine", text: "Retry: Done." });
    showConfirmation({ path: "/console/approvals", text: "Approve: Done." });
    expect(currentConfirmation()?.text).toBe("Approve: Done.");
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    clearConfirmation();
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
