import { useEffect, useState } from "react";

import { listOpenApps, type OpenAppView } from "./api.js";
import { CAN_LIST_OPEN_APPS } from "./self-service.js";

export type OpenApps = "loading" | "unknown" | readonly OpenAppView[];

export function useOpenApps(): OpenApps {
  const [state, setState] = useState<OpenApps>(CAN_LIST_OPEN_APPS ? "loading" : "unknown");

  useEffect(() => {
    if (!CAN_LIST_OPEN_APPS) return;
    let live = true;
    void listOpenApps().then(
      (apps) => {
        if (live) setState(apps);
      },
      () => {
        if (live) setState("unknown");
      },
    );
    return () => {
      live = false;
    };
  }, []);

  return state;
}
