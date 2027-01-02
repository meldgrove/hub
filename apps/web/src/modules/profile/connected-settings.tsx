import { useConnectResult } from "@/modules/connections";
import { SettingsPage } from "./settings-page";

/** My settings, which also says how connecting an account ended when a provider sent the person back. */
export function ConnectedSettingsPage(props: {
  result: Parameters<typeof useConnectResult>[0];
  onShown: () => void;
}) {
  useConnectResult(props.result, props.onShown);
  return <SettingsPage />;
}
