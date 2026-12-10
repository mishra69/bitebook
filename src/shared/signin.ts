// What the operator's push says about a sign-in (D58).
export type Outcome = "refused" | "first";

export function signInNotice(outcome: Outcome, email: string) {
  return outcome === "refused"
    ? { title: "Sign-in refused", body: `${email} tried to sign in to Bitebook. They're not on the allow list.` }
    : { title: "New user", body: `${email} signed in to Bitebook for the first time.` };
}
