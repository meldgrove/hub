import type { ReactNode } from "react";
import { UpdatesProvider } from "@meldgrove/ui/updates";
import { updateTransport } from "@/lib/update-transport";

export { UpdateButton } from "@meldgrove/ui/updates";

/** The Hub's updates, for superadmins: loaded only for them. */
export function Updates(props: { appName: string; personId: string; children: ReactNode }) {
  return (
    <UpdatesProvider
      appName={props.appName}
      project="hub"
      transport={updateTransport}
      storageKey={"meldgrove.updates.hub." + props.personId}
      guideUrl="https://github.com/meldgrove/hub/blob/main/docs/deployment.md#automatic-updates"
    >
      {props.children}
    </UpdatesProvider>
  );
}
