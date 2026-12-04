import "server-only";

import { XelionClient } from "@/integrations/xelion/client";

/** One Xelion client per web-server process, so its session is reused between requests. */
const holder = globalThis as unknown as { __pmcXelionWeb?: XelionClient };

export function webXelionClient(): XelionClient {
  holder.__pmcXelionWeb ??= new XelionClient("web");
  return holder.__pmcXelionWeb;
}
