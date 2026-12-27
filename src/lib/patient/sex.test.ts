import { expect, it } from "vitest";
import { sexCode } from "./sex";
it("reads every stored form, and never guesses a missing one", () => {
  expect(["F", "female", "FEMALE", "m", "Male", "OTHER", "x", "", null, undefined].map(sexCode)).toEqual(["FEMALE", "FEMALE", "FEMALE", "MALE", "MALE", "OTHER", "OTHER", null, null, null]);
});
