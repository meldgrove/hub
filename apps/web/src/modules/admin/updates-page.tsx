import { UpdatesSettingsCard } from "@meldgrove/ui/updates";
import { Page, PageHeader } from "@meldgrove/ui/page";

/** Administration → Updates. */
export function UpdatesPage() {
  return (
    <Page className="max-w-3xl">
      <PageHeader title="Updates" />
      <UpdatesSettingsCard repairCommand="sudo ./meldgrove repair hub" />
    </Page>
  );
}
