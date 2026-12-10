import { describe, expect, it } from "vitest";
import { signInNotice } from "../../src/shared/signin";

describe("telling the operator about sign-ins (D58)", () => {
  it("says who was refused, and who signed in for the first time", () => {
    expect(signInNotice("refused", "someone@example.com")).toEqual({
      title: "Sign-in refused",
      body: "someone@example.com tried to sign in to Bitebook. They're not on the allow list.",
    });
    expect(signInNotice("first", "friend@example.com").body).toBe("friend@example.com signed in to Bitebook for the first time.");
  });
});
