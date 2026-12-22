import { locks } from "node:worker_threads";
import { onTestFinished } from "vitest";

// jsdom's navigator has no Web Locks. Node's stand in, so a page under test takes its turn as in a browser.
if (!("locks" in navigator)) Object.defineProperty(navigator, "locks", { value: locks });

/** Takes the turn as another tab of this browser does. The function it answers with lets go, as the test's end does. */
export function holdTheTurn(): Promise<() => Promise<void>> {
  return new Promise((resolve, reject) => {
    const otherTab = navigator.locks.request(
      "ward-session",
      () =>
        new Promise<void>((done) => {
          const letGo = async (): Promise<void> => {
            done();
            await otherTab;
          };
          onTestFinished(letGo);
          resolve(letGo);
        }),
    );
    otherTab.catch(reject);
  });
}
